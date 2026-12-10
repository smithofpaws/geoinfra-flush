// A lista de filtros de uma instância ou de um campo de texto, lida e escrita pelo mesmo código ("Filtros") e
// Ler VALIDA: valor fora do que foi visto é FlaReadError.
import type { BevelType, Filter, FilterQuality } from '../filters';
import { ArchiveReader, FlaReadError } from './archive';
import { ArchiveWriter, FlaWriteError } from './write/archiveWriter';

const RAD_TO_DEG = 180 / Math.PI;
/** O original passa o ângulo a radianos em float de 32 bits (graus / 180 × π, cada passo arredondado): 225° dá d2 53 7b 40, e não d1 como a conta em double. */
const radians = (deg: number): number => Math.fround(Math.fround(deg / 180) * Math.fround(Math.PI));
const QUALITY: readonly FilterQuality[] = ['low', 'medium', 'high'];

/** O ângulo em graus, sem o ruído do float de 32 bits (200° volta como 199,999995 no original, e como 200 aqui). */
const degrees = (rad: number): number => Math.round(rad * RAD_TO_DEG * 1e4) / 1e4;

/** Os bytes que abrem cada tipo de filtro, antes do byte "ligado". */
export const FILTER_PREFIX: Readonly<Record<number, readonly number[]>> = {
  0: [0x04, 0x01],
  1: [0x03, 0x04, 0x01],
  2: [0x03, 0x04, 0x01],
  3: [0x03, 0x04, 0x01],
  4: [0x01, 0x04, 0x01],
  6: [0x01, 0x01],
  7: [0x01, 0x01, 0x04, 0x01],
};

/**
 * Um filtro: u8 tipo (0 Drop Shadow, 1 Blur, 2 Glow, 3 Bevel, 4 Gradient Glow, 6 Adjust Color, 7 Gradient Bevel), bytes próprios do tipo
 * até o `04 01` e o byte do ligado (no Adjust Color, `01 01` e o ligado), três bytes, e então os campos: cor, distância, Blur X, Blur Y
 * e ângulo (floats; ângulo em radianos), inner, knockout, qualidade (1 a 3), força (u32) e o que é próprio do tipo.
 */
function readFilter(r: ArchiveReader): Filter {
  const at = r.pos;
  const type = r.u8();
  const head = FILTER_PREFIX[type];
  if (!head) throw new FlaReadError(`Filtro do tipo ${type} desconhecido`, at);
  r.expect(...head);
  const enabled = r.u8() === 1;
  r.skip(3);
  if (type === 6) return { name: 'adjustColor', enabled, brightness: r.f32(), contrast: r.f32(), saturation: r.f32(), hue: r.f32() };
  const color = r.color();
  const distance = r.f32();
  const blurX = r.f32();
  const blurY = r.f32();
  const angle = degrees(r.f32());
  const inner = r.u32() === 1;
  const knockout = r.u32() === 1;
  const qualityAt = r.pos;
  const quality = QUALITY[r.u32() - 1];
  if (!quality) throw new FlaReadError('Qualidade de filtro desconhecida', qualityAt);
  const strength = r.u32();
  const extra = r.u32();
  switch (type) {
    case 0:
      return { name: 'dropShadow', enabled, blurX, blurY, strength, quality, angle, distance, knockout, inner, hideObject: extra === 1, color };
    case 1:
      return { name: 'blur', enabled, blurX, blurY, quality };
    case 2:
      return { name: 'glow', enabled, blurX, blurY, strength, quality, color, knockout, inner };
    case 3: {
      const highlightColor = r.color();
      const full = r.u32() === 1;
      const bevelType: BevelType = inner ? 'inner' : full ? 'full' : 'outer';
      return { name: 'bevel', enabled, blurX, blurY, strength, quality, shadowColor: color, highlightColor, angle, distance, knockout, type: bevelType };
    }
    default: {
      const countAt = r.pos;
      const count = r.u32();
      if (count < 2 || count > 15) throw new FlaReadError(`Gradiente de filtro com ${count} ponteiros`, countAt);
      r.u32();
      const full = r.u32() === 1;
      const stops: { color: string; position: number }[] = [];
      for (let i = 0; i < count; i++) {
        const position = r.u32();
        stops.push({ position, color: r.color() });
      }
      const gradientType: BevelType = inner ? 'inner' : full ? 'full' : 'outer';
      return { name: type === 4 ? 'gradientGlow' : 'gradientBevel', enabled, blurX, blurY, strength, quality, angle, distance, knockout, type: gradientType, stops };
    }
  }
}

/** A lista de filtros de uma instância ou de um campo de texto: u8 0 (sem lista) ou 1, u32 quantos e cada filtro. */
export function readFilterList(r: ArchiveReader): Filter[] {
  const filters: Filter[] = [];
  const presence = r.u8();
  if (presence === 1) {
    const countAt = r.pos;
    const count = r.u32();
    if (count > 64) throw new FlaReadError(`${count} filtros`, countAt);
    for (let i = 0; i < count; i++) filters.push(readFilter(r));
  } else if (presence !== 0) throw new FlaReadError('Marca de filtros desconhecida', r.pos - 1);
  return filters;
}

// ---- Gravar ----

const TYPE_CODE: Readonly<Record<Filter['name'], number>> = { dropShadow: 0, blur: 1, glow: 2, bevel: 3, gradientGlow: 4, adjustColor: 6, gradientBevel: 7 };

/** Os campos que o modelo não tem para o tipo, como o original os grava (varredura de 490 filtros). */
const UNUSED = { color: '#ffffffff', distance: 5, angle: Math.PI / 4, inner: 0, knockout: 0, strength: 100 } as const;

const u32Flag = (on: boolean): number => (on ? 1 : 0);

/**
 * [] grava u8 0 (o original grava 0 numa instância sem filtro). Campos sem uso (os que o modelo do tipo não tem): os do original (Blur: cor ffffffff, distância 5, ângulo π/4, inner e
 * knockout 0, força 100; Glow: distância 5 e ângulo π/4; gradientes: cor preta); bytes pulados pelo leitor 0; ângulo = graus / 180 × π em float de 32 bits; qualidade low/medium/high = 1/2/3.
 */
export function writeFilterList(w: ArchiveWriter, filters: readonly Filter[]): void {
  if (filters.length === 0) {
    w.u8(0);
    return;
  }
  if (filters.length > 64) throw new FlaWriteError(`${filters.length} filtros: o arquivo guarda até 64.`);
  w.u8(1);
  w.u32(filters.length);
  for (const f of filters) {
    w.u8(TYPE_CODE[f.name]);
    w.bytes(FILTER_PREFIX[TYPE_CODE[f.name]]!);
    w.u8(f.enabled ? 1 : 0);
    w.fill(3);
    if (f.name === 'adjustColor') {
      for (const v of [f.brightness, f.contrast, f.saturation, f.hue]) w.f32(v);
      continue;
    }
    const quality = QUALITY.indexOf(f.quality) + 1;
    if (quality < 1) throw new FlaWriteError(`Qualidade de filtro "${f.quality}" desconhecida.`);
    let color: string = UNUSED.color;
    let distance: number = UNUSED.distance;
    let angle: number = UNUSED.angle;
    let inner = 0;
    let knockout = 0;
    let strength = 100;
    let extra = 0;
    switch (f.name) {
      case 'dropShadow':
        ({ color, distance } = f);
        angle = radians(f.angle);
        inner = u32Flag(f.inner);
        knockout = u32Flag(f.knockout);
        ({ strength } = f);
        extra = u32Flag(f.hideObject);
        break;
      case 'glow':
        ({ color, strength } = f);
        inner = u32Flag(f.inner);
        knockout = u32Flag(f.knockout);
        break;
      case 'bevel':
        color = f.shadowColor;
        ({ distance, strength } = f);
        angle = radians(f.angle);
        inner = u32Flag(f.type === 'inner');
        knockout = u32Flag(f.knockout);
        break;
      case 'gradientGlow':
      case 'gradientBevel':
        color = '#000000'; // doc-color: o campo de cor sem uso dos gradientes, preto no original
        ({ distance, strength } = f);
        angle = radians(f.angle);
        inner = u32Flag(f.type === 'inner');
        knockout = u32Flag(f.knockout);
        break;
      case 'blur':
        break;
    }
    w.color(color);
    w.f32(distance);
    w.f32(f.blurX);
    w.f32(f.blurY);
    w.f32(angle);
    w.u32(inner);
    w.u32(knockout);
    w.u32(quality);
    w.u32(strength);
    w.u32(extra);
    if (f.name === 'bevel') {
      w.color(f.highlightColor);
      w.u32(u32Flag(f.type === 'full'));
    } else if (f.name === 'gradientGlow' || f.name === 'gradientBevel') {
      if (f.stops.length < 2 || f.stops.length > 15) throw new FlaWriteError(`Gradiente de filtro com ${f.stops.length} ponteiros.`);
      w.u32(f.stops.length);
      w.u32(0);
      w.u32(u32Flag(f.type === 'full'));
      for (const s of f.stops) {
        w.u32(s.position);
        w.color(s.color);
      }
    }
  }
}

/** A ida e volta do codec (floats em 32 bits, ângulo na grade de 1e-4 grau do leitor): a forma que o arquivo devolve. */
export function filtersAsFla(filters: readonly Filter[]): readonly Filter[] {
  if (filters.length === 0) return filters;
  const w = new ArchiveWriter();
  writeFilterList(w, filters);
  return readFilterList(new ArchiveReader(w.finish()));
}
