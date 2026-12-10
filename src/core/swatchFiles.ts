// Arquivos de cores do Swatches: .clr (arquivo de objetos do MFC, o que o Save Colors do original grava), .act (tabela de
// cores) e a paleta global de um.gif. O formato do.clr vem dos arquivos gravados pelo original; nada aqui é cópia de código dele.
// Puro e total: ler nunca lança (qualquer erro vira null) e nada recebido é mudado.

import { ArchiveReader, FlaReadError } from './fla/archive';
import type { FlaGradient } from './fla/elements';
import { gradientFromFla } from './fla/shapes';
import { gridMatrix } from './fixedMatrix';
import type { Gradient } from './gradient';
import { swatchHsl, type IncomingSwatches, type SwatchList } from './swatches';

export type SwatchFileKind = 'clr' | 'act' | 'gif';
/** O que um arquivo traz: o .clr as duas partes; .act e .gif só as cores (gradients ausente). */
export type SwatchFileContent = IncomingSwatches;

// ---------- .clr ----------

const CLASS_LIST = 'CColorList';
const CLASS_DEF = 'CColorDef';
/** Marcas de classe já vistas: CColorList = 1, CColorDef = 3 (cada classe nova ocupa dois índices: ela e o 1º objeto). */
const REF_LIST = 0x8001;
const REF_DEF = 0x8003;
const ITEM_SOLID = 0;
const ITEM_LINEAR = 0x10;
const ITEM_RADIAL = 0x12;
const ITEM_VERSION = 4;
const OVERFLOWS = ['extend', 'reflect', 'repeat'] as const;

function readItem(r: ArchiveReader, wantClass: string): { color: string } | { gradient: Gradient } {
  const tag = r.objectTag();
  if (tag.kind !== 'new' || tag.className !== wantClass) throw new FlaReadError(`Esperado um ${wantClass}`, r.pos);
  const at = r.pos;
  const version = r.u8();
  if (version !== 3 && version !== 4) throw new FlaReadError(`Versão ${version} do item desconhecida`, at);
  const color = r.color();
  const typeAt = r.pos;
  const type = r.u16();
  if (type === ITEM_SOLID) {
    r.skip(6); // H, S, L guardados: o original não os usa ao abrir
    return { color };
  }
  if (type !== ITEM_LINEAR && type !== ITEM_RADIAL) throw new FlaReadError(`Item do tipo ${type} desconhecido`, typeAt);
  const matrix = r.matrix();
  const nAt = r.pos;
  const n = r.u8();
  if (n < 2 || n > 15) throw new FlaReadError(`Gradiente com ${n} ponteiros`, nAt);
  // A versão 4 traz oito bytes de opções (foco i32 + marcas u32, como no .fla); a 3 não os tem.
  let focalPoint = 0;
  let marks = 0;
  if (version >= 4) {
    const focalAt = r.pos;
    focalPoint = r.i32();
    if (focalPoint < -255 || focalPoint > 255) throw new FlaReadError(`Foco ${focalPoint} fora de -255 a 255`, focalAt);
    marks = r.u32();
  }
  const overflow = OVERFLOWS[(marks >> 2) & 3];
  if (!overflow) throw new FlaReadError('Overflow 3 desconhecido', r.pos);
  const stops: { position: number; color: string }[] = [];
  for (let i = 0; i < n; i++) {
    const position = r.u8();
    if (i > 0 && position < stops[i - 1]!.position) throw new FlaReadError('Ponteiros em ordem decrescente', r.pos - 1);
    stops.push({ position, color: r.color() });
  }
  r.skip(6); // H, S, L da 1ª parada: também não são usados
  const fla: FlaGradient = { kind: type === ITEM_LINEAR ? 'linear' : 'radial', matrix, stops, focalPoint, linearRGB: (marks & 1) !== 0, overflow };
  return { gradient: gradientFromFla(fla) };
}

function readList(r: ArchiveReader): (ReturnType<typeof readItem>)[] {
  const tag = r.objectTag();
  if (tag.kind !== 'new' || tag.className !== CLASS_LIST) throw new FlaReadError(`Esperado um ${CLASS_LIST}`, r.pos);
  const count = r.u16();
  const items: ReturnType<typeof readItem>[] = [];
  for (let i = 0; i < count; i++) items.push(readItem(r, CLASS_DEF));
  return items;
}

/** Lê um .clr (versões 4 e 3). Qualquer erro (marca errada, fim antes da hora, item desconhecido, sobra no fim) devolve null: tudo ou nada, como o original. */
export function readClr(bytes: Uint8Array): SwatchList | null {
  try {
    const r = new ArchiveReader(bytes);
    const solids = readList(r);
    // A versão 4 põe uma palavra 1 depois de cada lista; a 3 vai direto para a lista dos gradientes.
    const word = r.peek(2);
    if (word.length === 2 && word[0] === 1 && word[1] === 0) r.skip(2);
    const grads = readList(r);
    if (r.remaining === 2) r.expect(1, 0);
    if (r.remaining !== 0) return null;
    const colors: string[] = [];
    for (const s of solids) {
      if (!('color' in s)) return null;
      colors.push(s.color);
    }
    const gradients: Gradient[] = [];
    for (const g of grads) {
      if (!('gradient' in g)) return null;
      gradients.push(g.gradient);
    }
    return { colors, gradients };
  } catch (e) {
    if (e instanceof FlaReadError || e instanceof RangeError) return null;
    throw e;
  }
}

class Writer {
  private chunks: number[] = [];
  u8(v: number): void {
    this.chunks.push(v & 0xff);
  }
  u16(v: number): void {
    this.u8(v);
    this.u8(v >> 8);
  }
  i32(v: number): void {
    this.u16(v);
    this.u16(v >> 16);
  }
  ascii(text: string): void {
    for (let i = 0; i < text.length; i++) this.u8(text.charCodeAt(i));
  }
  /** Classe nova: 0xFFFF, esquema 0, tamanho e nome. */
  newClass(name: string): void {
    this.u16(0xffff);
    this.u16(0);
    this.u16(name.length);
    this.ascii(name);
  }
  rgba(color: string): void {
    const hex = color.slice(1);
    for (let i = 0; i < 4; i++) this.u8(i === 3 && hex.length === 6 ? 255 : parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  }
  done(): Uint8Array {
    return Uint8Array.from(this.chunks);
  }
}

function writeGradient(w: Writer, g: Gradient): void {
  w.u8(ITEM_VERSION);
  w.rgba('#000000'); // o original grava a cor sólida da barra do momento; ele não a usa ao abrir
  w.u16(g.kind === 'linear' ? ITEM_LINEAR : ITEM_RADIAL);
  const m = gridMatrix(g.matrix);
  for (const v of [m.a, m.b, m.c, m.d]) w.i32(Math.round(v * 65536));
  w.i32(Math.round(m.tx * 20));
  w.i32(Math.round(m.ty * 20));
  w.u8(g.stops.length);
  w.i32(g.focalPoint ?? 0);
  w.i32((g.linearRGB ? 1 : 0) | (OVERFLOWS.indexOf(g.overflow) << 2));
  for (const s of g.stops) {
    w.u8(s.position);
    w.rgba(s.color);
  }
  for (let i = 0; i < 6; i++) w.u8(0);
}

/** O .clr que o Save Colors grava: versão 4, H/S/L calculados pelo RGB e cada gradiente com RGBA #000000 e cauda zerada (como os de fábrica). */
export function writeClr(list: SwatchList): Uint8Array {
  const w = new Writer();
  w.newClass(CLASS_LIST);
  w.u16(list.colors.length);
  list.colors.forEach((color, i) => {
    if (i === 0) w.newClass(CLASS_DEF);
    else w.u16(REF_DEF);
    w.u8(ITEM_VERSION);
    w.rgba(color);
    w.u16(ITEM_SOLID);
    for (const v of swatchHsl(color)) w.u16(v);
  });
  w.u16(1);
  w.u16(REF_LIST);
  w.u16(list.gradients.length);
  for (const g of list.gradients) {
    w.u16(REF_DEF);
    writeGradient(w, g);
  }
  w.u16(1);
  return w.done();
}

// ---------- .act ----------

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

/** O arquivo inteiro como trios RGB, sem olhar contagem; o resto de menos de 3 bytes é ignorado. */
export function readAct(bytes: Uint8Array): string[] {
  const out: string[] = [];
  for (let i = 0; i + 3 <= bytes.length; i += 3) out.push(`#${hex2(bytes[i]!)}${hex2(bytes[i + 1]!)}${hex2(bytes[i + 2]!)}`);
  return out;
}

/** O RGB de cada cor sólida na ordem, sem alfa e sem gradientes; com menos de 256 cores, zeros até 768 bytes; acima disso, sem limite e sem contagem. */
export function writeAct(list: SwatchList): Uint8Array {
  const out = new Uint8Array(Math.max(768, list.colors.length * 3));
  list.colors.forEach((c, i) => {
    out[i * 3] = parseInt(c.slice(1, 3), 16);
    out[i * 3 + 1] = parseInt(c.slice(3, 5), 16);
    out[i * 3 + 2] = parseInt(c.slice(5, 7), 16);
  });
  return out;
}

// ---------- .gif ----------

/** GIF87a/89a com tabela global: as 2^(n+1) entradas inteiras (as de enchimento também); sem tabela global ou cortado, null (o original trava; o Flush não muda nada). */
export function readGifPalette(bytes: Uint8Array): string[] | null {
  if (bytes.length < 13) return null;
  const magic = String.fromCharCode(...bytes.subarray(0, 6));
  if (magic !== 'GIF87a' && magic !== 'GIF89a') return null;
  const packed = bytes[10]!;
  if ((packed & 0x80) === 0) return null;
  const entries = 2 << (packed & 7);
  if (13 + entries * 3 > bytes.length) return null;
  return readAct(bytes.subarray(13, 13 + entries * 3));
}

// ---------- Pelo nome e pelos tipos ----------

const extensionOf = (path: string): string => /\.([^\\/.]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';

function sniff(bytes: Uint8Array): SwatchFileKind {
  if (bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === 'GIF8') return 'gif';
  if (bytes.length >= 16 && bytes[0] === 0xff && bytes[1] === 0xff && String.fromCharCode(...bytes.subarray(6, 16)) === CLASS_LIST) return 'clr';
  return 'act';
}

/** Pelo nome (.clr/.act/.gif, sem diferenciar maiúsculas); outra extensão: GIF pelo cabeçalho, .clr pela marca CColorList, senão .act. null = inválido. */
export function readSwatchFile(bytes: Uint8Array, path: string): SwatchFileContent | null {
  const ext = extensionOf(path);
  const kind: SwatchFileKind = ext === 'clr' || ext === 'act' || ext === 'gif' ? ext : sniff(bytes);
  if (kind === 'act') return { colors: readAct(bytes) };
  if (kind === 'gif') {
    const colors = readGifPalette(bytes);
    return colors ? { colors } : null;
  }
  return readClr(bytes);
}

/** Save Colors: .act pela extensão, qualquer outra = .clr; o caminho sem extensão ganha ".clr". */
export function swatchSaveTarget(path: string): { path: string; kind: 'clr' | 'act' } {
  const ext = extensionOf(path);
  if (ext === 'act') return { path, kind: 'act' };
  return { path: ext === '' ? `${path}.clr` : path, kind: 'clr' };
}

interface FileFilter {
  readonly name: string;
  readonly extensions: readonly string[];
}
// O rótulo do .clr sem a marca do original; os outros como no original.
export const SWATCH_OPEN_FILTERS: readonly FileFilter[] = [
  { name: 'All Formats', extensions: ['clr', 'act', 'gif'] },
  { name: 'Color Set (*.clr)', extensions: ['clr'] },
  { name: 'Color Table (*.act)', extensions: ['act'] },
  { name: 'Gif (*.gif)', extensions: ['gif'] },
  { name: 'All Files', extensions: ['*'] },
];
export const SWATCH_SAVE_FILTERS: readonly FileFilter[] = [
  { name: 'Color Set (*.clr)', extensions: ['clr'] },
  { name: 'Color Table (*.act)', extensions: ['act'] },
];
