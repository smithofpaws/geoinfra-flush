// Leitor de SWF puro: o inverso do swfWriter e o que lê o SWF que o original grava. Formato: especificação pública do SWF 10.
// Devolve o cabeçalho, as tags de controle, cada definição (formas com estilos e registros em twips, morphs, sprites, botões) e, por quadro da raiz e de
// cada sprite, as operações da lista de exibição e a lista resultante. Os dados têm o mesmo formato (os swf-*.swf.json).

export type SwfMatrix = readonly [number, number, number, number, number, number];
export interface SwfCxform { readonly mult?: readonly number[]; readonly add?: readonly number[] }

export interface ReadFill {
  readonly type: 'solid' | 'linear' | 'radial' | 'focal' | 'bitmap';
  readonly color?: string;
  readonly matrix?: SwfMatrix;
  readonly spread?: string;
  readonly interpolation?: string;
  readonly stops?: readonly (readonly [number, string])[];
  readonly focal?: number;
  readonly bitmapId?: number;
  /** Só no bitmap: o tipo do estilo (0x40 repetido suave, 0x41 recortado suave, 0x42 repetido duro, 0x43 recortado duro). */
  readonly kind?: number;
}
export interface ReadLine {
  readonly width: number;
  readonly color?: string;
  readonly fill?: ReadFill;
  readonly startCap?: string;
  readonly endCap?: string;
  readonly join?: string;
  readonly miter?: number;
  readonly noHScale?: boolean;
  readonly noVScale?: boolean;
  readonly pixelHinting?: boolean;
  readonly noClose?: boolean;
}
/** ['M', x, y], ['F0', i], ['F1', i], ['S', i], ['styles', n], ['L', x, y] e ['Q', cx, cy, x, y]: coordenadas absolutas em twips. */
export type ReadRecord = readonly ['M', number, number] | readonly ['F0', number] | readonly ['F1', number] | readonly ['S', number] | readonly ['styles', number] | readonly ['L', number, number] | readonly ['Q', number, number, number, number];
export interface ReadStyles { readonly fillStyles: readonly ReadFill[]; readonly lineStyles: readonly ReadLine[] }
export interface ReadShape extends ReadStyles {
  readonly kind: 'shape';
  readonly tag: string;
  readonly id: number;
  readonly bounds: readonly number[];
  readonly newStyles?: readonly ReadStyles[];
  readonly records: readonly ReadRecord[];
}
export interface ReadMorphFill {
  readonly type: 'solid' | 'linear' | 'radial' | 'focal' | 'bitmap';
  readonly start?: string;
  readonly end?: string;
  readonly startMatrix?: SwfMatrix;
  readonly endMatrix?: SwfMatrix;
  readonly spread?: string;
  readonly interpolation?: string;
  readonly stops?: readonly { readonly startRatio: number; readonly start: string; readonly endRatio: number; readonly end: string }[];
  readonly startFocal?: number;
  readonly endFocal?: number;
}
export interface ReadMorphLine {
  readonly startWidth: number;
  readonly endWidth: number;
  readonly start?: string;
  readonly end?: string;
  readonly fill?: ReadMorphFill;
  readonly startCap?: string;
  readonly endCap?: string;
  readonly join?: string;
  readonly miter?: number;
  readonly noHScale?: boolean;
  readonly noVScale?: boolean;
  readonly pixelHinting?: boolean;
}
export interface ReadMorph {
  readonly kind: 'morph';
  readonly tag: string;
  readonly id: number;
  readonly fills: readonly ReadMorphFill[];
  readonly lines: readonly ReadMorphLine[];
  /** Os registros da forma de partida e da de chegada (a chegada só tem M, L e Q; as trocas de estilo vão na partida). */
  readonly startRecords: readonly ReadRecord[];
  readonly endRecords: readonly ReadRecord[];
}
export interface ReadSprite {
  readonly kind: 'sprite';
  readonly id: number;
  readonly frameCount: number;
  readonly frames: readonly SwfDisplayList[];
}
export interface ReadButtonRecord {
  readonly states: readonly string[];
  readonly character: number;
  readonly depth: number;
  readonly matrix: SwfMatrix;
  readonly colorTransform: SwfCxform;
  readonly filters?: readonly SwfFilter[];
  readonly blendMode?: string;
}
export interface ReadButton { readonly kind: 'button'; readonly id: number; readonly trackAsMenu: boolean; readonly records: readonly ReadButtonRecord[] }
/** DefineFont2/3 (os contornos de cada letra, os códigos, o layout e o kerning), com as zonas (DefineFontAlignZones) e o nome (DefineFontName) que a citam. */
export interface ReadFont {
  readonly kind: 'font';
  readonly id: number;
  readonly tag: string;
  readonly name: string;
  readonly flags: { readonly hasLayout: boolean; readonly smallText: boolean; readonly wideCodes: boolean; readonly italic: boolean; readonly bold: boolean };
  readonly language: number;
  readonly glyphs: readonly { readonly code: number; readonly records: readonly ReadRecord[]; readonly advance?: number }[];
  readonly ascent?: number;
  readonly descent?: number;
  readonly leading?: number;
  readonly kerning?: readonly (readonly [number, number, number])[];
  readonly zones?: { readonly hint: number; readonly glyphs: readonly { readonly zones: readonly (readonly [number, number])[]; readonly maskX: boolean; readonly maskY: boolean }[] };
  readonly fontName?: { readonly name: string; readonly copyright: string };
}
export interface ReadCsm { readonly textRenderer: number; readonly gridFit: number; readonly thickness: number; readonly sharpness: number }
export interface ReadText {
  readonly kind: 'text';
  readonly id: number;
  readonly v2: boolean;
  readonly bounds: readonly [number, number, number, number];
  readonly matrix: SwfMatrix;
  readonly records: readonly { readonly font?: number; readonly color?: string; readonly x?: number; readonly y?: number; readonly height?: number; readonly glyphs: readonly (readonly [number, number])[] }[];
  readonly csm?: ReadCsm;
}
export interface ReadEditText {
  readonly kind: 'editText';
  readonly id: number;
  readonly bounds: readonly [number, number, number, number];
  readonly flags: Readonly<Record<'hasText' | 'wordWrap' | 'multiline' | 'password' | 'readOnly' | 'hasTextColor' | 'hasMaxLength' | 'hasFont' | 'hasFontClass' | 'autoSize' | 'hasLayout' | 'noSelect' | 'border' | 'wasStatic' | 'html' | 'useOutlines', boolean>>;
  readonly font?: number;
  readonly height?: number;
  readonly color?: string;
  readonly maxLength?: number;
  readonly layout?: { readonly align: number; readonly leftMargin: number; readonly rightMargin: number; readonly indent: number; readonly leading: number };
  readonly variableName: string;
  readonly text?: string;
  readonly csm?: ReadCsm;
}
export type SwfReadDefinition = ReadShape | ReadMorph | ReadSprite | ReadButton | ReadFont | ReadText | ReadEditText;

export interface SwfFilter { readonly type: string; readonly [k: string]: unknown }
/** Uma operação da lista de exibição (PlaceObject/2/3 ou RemoveObject/2). */
export interface SwfOp {
  readonly op: 'place' | 'remove';
  readonly depth: number;
  readonly move?: boolean;
  readonly character?: number;
  readonly matrix?: SwfMatrix;
  readonly colorTransform?: SwfCxform;
  readonly ratio?: number;
  readonly name?: string;
  readonly clipDepth?: number;
  readonly filters?: readonly SwfFilter[];
  readonly blendMode?: string;
  /** O byte de cache do PlaceObject3 (bit 2 das flags 2), como o grava. */
  readonly cacheAsBitmap?: number;
}
/** O estado de uma profundidade depois das operações de um quadro. */
export interface SwfDisplayItem {
  readonly depth: number;
  readonly character?: number;
  readonly matrix?: SwfMatrix;
  readonly colorTransform?: SwfCxform;
  readonly ratio?: number;
  readonly name?: string;
  readonly clipDepth?: number;
  readonly filters?: readonly SwfFilter[];
  readonly blendMode?: string;
  readonly cacheAsBitmap?: number;
}
export interface SwfDisplayList {
  readonly frame: number;
  readonly ops: readonly SwfOp[];
  readonly display: readonly SwfDisplayItem[];
  readonly label?: { readonly name: string; readonly anchor: boolean };
}

/** Uma definição de bitmap (DefineBits, DefineBitsJPEG2/3, DefineBitsLossless/2). */
export interface ReadBitmap {
  readonly tag: 'DefineBits' | 'DefineBitsJPEG2' | 'DefineBitsJPEG3' | 'DefineBitsLossless' | 'DefineBitsLossless2';
  readonly jpeg?: Uint8Array;
  /** O alfa do JPEG3 ou os dados do Lossless, como vieram (zlib). */
  readonly zlib?: Uint8Array;
  readonly format?: number;
  readonly width?: number;
  readonly height?: number;
}

export interface SwfFile {
  readonly signature: 'FWS' | 'CWS';
  readonly version: number;
  readonly fileLength: number;
  /** xmin, xmax, ymin, ymax em twips. */
  readonly frameSize: readonly [number, number, number, number];
  readonly frameRate: number;
  readonly frameCount: number;
  readonly fileAttributes: number | null;
  readonly metadata: string | null;
  readonly background: string | null;
  readonly protect: boolean;
  readonly scriptLimits: { readonly recursion: number; readonly timeout: number } | null;
  readonly scenes: readonly { readonly offset: number; readonly name: string }[];
  readonly labels: readonly { readonly frame: number; readonly name: string; readonly anchor: boolean }[];
  /** Os nomes das tags da raiz, na ordem. */
  readonly tags: readonly string[];
  readonly definitions: ReadonlyMap<number, SwfReadDefinition>;
  readonly frames: readonly SwfDisplayList[];
  /** Os bitmaps por id. */
  readonly bitmaps: ReadonlyMap<number, ReadBitmap>;
}

const NAMES: Record<number, string> = {
  0: 'End', 1: 'ShowFrame', 2: 'DefineShape', 4: 'PlaceObject', 5: 'RemoveObject', 9: 'SetBackgroundColor', 22: 'DefineShape2', 23: 'DefineButtonCxform', 24: 'Protect',
  14: 'DefineSound', 15: 'StartSound', 17: 'DefineButtonSound', 18: 'SoundStreamHead', 19: 'SoundStreamBlock', 45: 'SoundStreamHead2',
  26: 'PlaceObject2', 28: 'RemoveObject2', 32: 'DefineShape3', 34: 'DefineButton2', 39: 'DefineSprite', 41: 'ProductInfo', 43: 'FrameLabel', 46: 'DefineMorphShape',
  64: 'EnableDebugger2', 65: 'ScriptLimits', 69: 'FileAttributes', 70: 'PlaceObject3', 77: 'Metadata', 83: 'DefineShape4', 84: 'DefineMorphShape2',
  86: 'DefineSceneAndFrameLabelData', 10: 'DefineFont', 11: 'DefineText', 33: 'DefineText2', 37: 'DefineEditText', 48: 'DefineFont2', 73: 'DefineFontAlignZones', 74: 'CSMTextSettings', 75: 'DefineFont3', 88: 'DefineFontName',
  6: 'DefineBits', 8: 'JPEGTables', 20: 'DefineBitsLossless', 21: 'DefineBitsJPEG2', 35: 'DefineBitsJPEG3', 36: 'DefineBitsLossless2',
};
const SPREAD = ['pad', 'reflect', 'repeat', '?'];
const INTERP = ['normal', 'linearRGB', '?', '?'];
const CAPS = ['round', 'none', 'square', '?'];
const JOINS = ['round', 'bevel', 'miter', '?'];
export const SWF_BLEND_NAMES = ['normal', 'normal', 'layer', 'multiply', 'screen', 'lighten', 'darken', 'difference', 'add', 'subtract', 'invert', 'alpha', 'erase', 'overlay', 'hardlight'];

const hex = (r: number, g: number, b: number, a: number): string => {
  const h = (v: number) => v.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}${a === 255 ? '' : h(a)}`;
};

/** Leitor de bits e de campos de bytes; quando o arquivo acaba antes da hora, lança com a posição. */
class Reader {
  pos: number;
  bit = 0;
  private readonly view: DataView;
  constructor(readonly buf: Uint8Array, pos = 0) {
    this.pos = pos;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  private need(n: number): void {
    if (this.pos + n > this.buf.length) throw new Error(`SWF truncado na posição ${this.pos}`);
  }
  align(): void {
    if (this.bit) {
      this.bit = 0;
      this.pos++;
    }
  }
  ub(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      this.need(1);
      v = v * 2 + ((this.buf[this.pos]! >> (7 - this.bit)) & 1);
      if (++this.bit === 8) {
        this.bit = 0;
        this.pos++;
      }
    }
    return v;
  }
  sb(n: number): number {
    if (!n) return 0;
    const v = this.ub(n);
    return v >= 2 ** (n - 1) ? v - 2 ** n : v;
  }
  fb(n: number): number {
    return this.sb(n) / 65536;
  }
  u8(): number {
    this.align();
    this.need(1);
    return this.buf[this.pos++]!;
  }
  u16(): number {
    this.align();
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  s16(): number {
    this.align();
    this.need(2);
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32(): number {
    this.align();
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32(): number {
    this.align();
    this.need(4);
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  fixed(): number {
    this.align();
    this.need(4);
    const v = this.view.getInt32(this.pos, true) / 65536;
    this.pos += 4;
    return v;
  }
  encU32(): number {
    this.align();
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.u8();
      v += (b & 0x7f) * 2 ** (7 * i);
      if (!(b & 0x80)) break;
    }
    return v;
  }
  rect(): [number, number, number, number] {
    this.align();
    const n = this.ub(5);
    const r: [number, number, number, number] = [this.sb(n), this.sb(n), this.sb(n), this.sb(n)];
    this.align();
    return r;
  }
  rgb(): string {
    return hex(this.u8(), this.u8(), this.u8(), 255);
  }
  rgba(): string {
    const r = this.u8(), g = this.u8(), b = this.u8(), a = this.u8();
    return hex(r, g, b, a);
  }
  matrix(): SwfMatrix {
    this.align();
    const m = [1, 0, 0, 1, 0, 0];
    if (this.ub(1)) {
      const n = this.ub(5);
      m[0] = this.fb(n);
      m[3] = this.fb(n);
    }
    if (this.ub(1)) {
      const n = this.ub(5);
      m[1] = this.fb(n);
      m[2] = this.fb(n);
    }
    const n = this.ub(5);
    m[4] = this.sb(n);
    m[5] = this.sb(n);
    this.align();
    return m as unknown as SwfMatrix;
  }
  /** CXFORM e CXFORMWITHALPHA: multiplicadores em 1/256 e somas, na ordem r, g, b (, a). */
  cxform(alpha: boolean): SwfCxform {
    this.align();
    const hasAdd = this.ub(1), hasMult = this.ub(1), n = this.ub(4);
    const k = alpha ? 4 : 3;
    const out: { mult?: number[]; add?: number[] } = {};
    if (hasMult) {
      out.mult = [];
      for (let i = 0; i < k; i++) out.mult.push(this.sb(n));
    }
    if (hasAdd) {
      out.add = [];
      for (let i = 0; i < k; i++) out.add.push(this.sb(n));
    }
    this.align();
    return out;
  }
  string(): string {
    this.align();
    const s = this.pos;
    while (this.pos < this.buf.length && this.buf[this.pos]) this.pos++;
    this.need(1);
    const text = new TextDecoder().decode(this.buf.subarray(s, this.pos));
    this.pos++;
    return text;
  }
}

const count = (r: Reader): number => {
  const n = r.u8();
  return n === 0xff ? r.u16() : n;
};

function fillStyle(r: Reader, alpha: boolean): ReadFill {
  const type = r.u8();
  if (type === 0) return { type: 'solid', color: alpha ? r.rgba() : r.rgb() };
  if (type === 0x10 || type === 0x12 || type === 0x13) {
    const matrix = r.matrix();
    r.align();
    const spread = r.ub(2), interp = r.ub(2), n = r.ub(4);
    const stops: [number, string][] = [];
    for (let i = 0; i < n; i++) stops.push([r.u8(), alpha ? r.rgba() : r.rgb()]);
    const out = { type: type === 0x10 ? 'linear' : type === 0x12 ? 'radial' : 'focal', matrix, spread: SPREAD[spread]!, interpolation: INTERP[interp]!, stops } as ReadFill;
    return type === 0x13 ? { ...out, focal: r.s16() / 256 } : out;
  }
  if (type >= 0x40 && type <= 0x43) return { type: 'bitmap', kind: type, bitmapId: r.u16(), matrix: r.matrix() };
  throw new Error(`SWF: estilo de preenchimento desconhecido 0x${type.toString(16)}`);
}
const fillStyles = (r: Reader, alpha: boolean): ReadFill[] => Array.from({ length: count(r) }, () => fillStyle(r, alpha));

function lineStyles(r: Reader, version: number): ReadLine[] {
  const n = count(r);
  const out: ReadLine[] = [];
  for (let i = 0; i < n; i++) {
    const width = r.u16();
    if (version === 4) {
      const startCap = CAPS[r.ub(2)]!;
      const join = JOINS[r.ub(2)]!;
      const hasFill = r.ub(1);
      const noHScale = !!r.ub(1), noVScale = !!r.ub(1), pixelHinting = !!r.ub(1);
      r.ub(5);
      const noClose = !!r.ub(1);
      const endCap = CAPS[r.ub(2)]!;
      const miter = join === 'miter' ? r.u16() / 256 : undefined;
      const paint = hasFill ? { fill: fillStyle(r, true) } : { color: r.rgba() };
      out.push({ width, startCap, join, noHScale, noVScale, pixelHinting, noClose, endCap, ...(miter !== undefined ? { miter } : {}), ...paint });
    } else out.push({ width, color: version === 3 ? r.rgba() : r.rgb() });
  }
  return out;
}

/** Registros de uma forma em coordenadas absolutas; NewStyles só em DefineShape2 em diante. */
function shapeRecords(r: Reader, version: number, withStyles: boolean): { records: ReadRecord[]; newStyles: ReadStyles[] } {
  r.align();
  let fillBits = r.ub(4), lineBits = r.ub(4);
  const records: ReadRecord[] = [];
  const newStyles: ReadStyles[] = [];
  for (;;) {
    if (r.ub(1) === 0) {
      const ns = r.ub(1), ls = r.ub(1), f1 = r.ub(1), f0 = r.ub(1), mv = r.ub(1);
      if (!ns && !ls && !f1 && !f0 && !mv) break;
      if (mv) {
        const n = r.ub(5);
        const x = r.sb(n), y = r.sb(n);
        records.push(['M', x, y]);
      }
      if (f0) records.push(['F0', r.ub(fillBits)]);
      if (f1) records.push(['F1', r.ub(fillBits)]);
      if (ls) records.push(['S', r.ub(lineBits)]);
      if (ns) {
        if (!withStyles) throw new Error('SWF: NewStyles fora de DefineShape2 em diante');
        r.align();
        newStyles.push({ fillStyles: fillStyles(r, version >= 3), lineStyles: lineStyles(r, version) });
        records.push(['styles', newStyles.length]);
        fillBits = r.ub(4);
        lineBits = r.ub(4);
      }
    } else if (r.ub(1) === 1) {
      const n = r.ub(4) + 2;
      let dx = 0, dy = 0;
      if (r.ub(1)) {
        dx = r.sb(n);
        dy = r.sb(n);
      } else if (r.ub(1)) dy = r.sb(n);
      else dx = r.sb(n);
      const last = lastPoint(records);
      records.push(['L', last[0] + dx, last[1] + dy]);
    } else {
      const n = r.ub(4) + 2;
      const last = lastPoint(records);
      const cx = last[0] + r.sb(n), cy = last[1] + r.sb(n);
      records.push(['Q', cx, cy, cx + r.sb(n), cy + r.sb(n)]);
    }
  }
  r.align();
  return { records, newStyles };
}

/** O ponto atual depois dos registros (um 'M' absoluto, o fim de um 'L' ou de um 'Q'). */
function lastPoint(records: readonly ReadRecord[]): readonly [number, number] {
  for (let i = records.length - 1; i >= 0; i--) {
    const rec = records[i]!;
    if (rec[0] === 'M' || rec[0] === 'L') return [rec[1], rec[2]];
    if (rec[0] === 'Q') return [rec[3], rec[4]];
  }
  return [0, 0];
}

function defineShape(body: Uint8Array, code: number): ReadShape {
  const version = code === 2 ? 1 : code === 22 ? 2 : code === 32 ? 3 : 4;
  const r = new Reader(body);
  const id = r.u16();
  const bounds = r.rect();
  if (version === 4) {
    r.rect();
    r.u8();
  }
  const fills = fillStyles(r, version >= 3);
  const lines = lineStyles(r, version);
  const { records, newStyles } = shapeRecords(r, version, version >= 2);
  return { kind: 'shape', tag: NAMES[code]!, id, bounds, fillStyles: fills, lineStyles: lines, ...(newStyles.length ? { newStyles } : {}), records };
}

function filters(r: Reader): SwfFilter[] {
  const n = r.u8();
  const out: SwfFilter[] = [];
  const common = () => ({ blurX: r.fixed(), blurY: r.fixed() });
  for (let i = 0; i < n; i++) {
    const id = r.u8();
    if (id === 0) out.push({ type: 'dropShadow', color: r.rgba(), ...common(), angle: r.fixed(), distance: r.fixed(), strength: r.u16() / 256, flags: r.u8() });
    else if (id === 1) out.push({ type: 'blur', ...common(), passes: r.u8() >> 3 });
    else if (id === 2) out.push({ type: 'glow', color: r.rgba(), ...common(), strength: r.u16() / 256, flags: r.u8() });
    else if (id === 3) out.push({ type: 'bevel', shadow: r.rgba(), highlight: r.rgba(), ...common(), angle: r.fixed(), distance: r.fixed(), strength: r.u16() / 256, flags: r.u8() });
    else if (id === 4 || id === 7) {
      const k = r.u8();
      const colors = Array.from({ length: k }, () => r.rgba());
      const ratios = Array.from({ length: k }, () => r.u8());
      out.push({ type: id === 4 ? 'gradientGlow' : 'gradientBevel', colors, ratios, ...common(), angle: r.fixed(), distance: r.fixed(), strength: r.u16() / 256, flags: r.u8() });
    } else if (id === 5) {
      const mx = r.u8(), my = r.u8();
      const divisor = r.f32(), bias = r.f32();
      out.push({ type: 'convolution', divisor, bias, matrix: Array.from({ length: mx * my }, () => r.f32()), color: r.rgba(), flags: r.u8() });
    } else if (id === 6) out.push({ type: 'colorMatrix', matrix: Array.from({ length: 20 }, () => r.f32()) });
    else throw new Error(`SWF: filtro desconhecido ${id}`);
  }
  return out;
}

/** Meia precisão (float16) das zonas de alinhamento. */
function half(v: number): number {
  const sign = v >> 15 ? -1 : 1;
  const e = (v >> 10) & 0x1f;
  const m = v & 0x3ff;
  if (e === 0) return sign * m * 2 ** -24;
  if (e === 31) return m ? NaN : sign * Infinity;
  return sign * (1 + m / 1024) * 2 ** (e - 15);
}

/** DefineFont2 (código 48) e DefineFont3 (75): as zonas e o nome chegam em tags à parte e entram em `fontExtra`. */
function defineFont(body: Uint8Array, code: number): ReadFont {
  const r = new Reader(body);
  const id = r.u16();
  const f = r.u8();
  const flags = { hasLayout: !!(f & 0x80), smallText: !!(f & 0x20), wideCodes: !!(f & 0x04), italic: !!(f & 0x02), bold: !!(f & 0x01) };
  const wide = !!(f & 0x08);
  const language = r.u8();
  const nl = r.u8();
  const name = new TextDecoder().decode(body.subarray(r.pos, r.pos + nl)).replace(/\0+$/, '');
  r.pos += nl;
  const n = r.u16();
  const start = r.pos;
  const offsets: number[] = [];
  for (let i = 0; i < n; i++) offsets.push(wide ? r.u32() : r.u16());
  const codeOffset = n || r.pos + (wide ? 4 : 2) <= body.length ? (wide ? r.u32() : r.u16()) : 0;
  const shapes = offsets.map((o) => shapeRecords(new Reader(body, start + o), 1, false).records);
  r.pos = start + codeOffset;
  r.bit = 0;
  const codes = shapes.map(() => (flags.wideCodes ? r.u16() : r.u8()));
  const glyphs: { code: number; records: ReadRecord[]; advance?: number }[] = shapes.map((records, i) => ({ code: codes[i]!, records }));
  const out: { -readonly [K in keyof ReadFont]: ReadFont[K] } = { kind: 'font', id, tag: NAMES[code]!, name, flags, language, glyphs };
  if (flags.hasLayout) {
    out.ascent = r.u16();
    out.descent = r.u16();
    out.leading = r.s16();
    for (let i = 0; i < n; i++) glyphs[i]!.advance = r.s16();
    for (let i = 0; i < n; i++) r.rect();
    const k = r.u16();
    const kerning: [number, number, number][] = [];
    for (let i = 0; i < k; i++) kerning.push([flags.wideCodes ? r.u16() : r.u8(), flags.wideCodes ? r.u16() : r.u8(), r.s16()]);
    out.kerning = kerning;
  }
  return out;
}

type TextRecord = { font?: number; color?: string; x?: number; y?: number; height?: number; glyphs: [number, number][] };

function defineText(body: Uint8Array, code: number): ReadText {
  const r = new Reader(body);
  const id = r.u16();
  const bounds = r.rect();
  const matrix = r.matrix();
  const gb = r.u8();
  const ab = r.u8();
  const records: TextRecord[] = [];
  for (;;) {
    const head = r.u8();
    if (!head) break;
    const rec: TextRecord = { glyphs: [] };
    if (head & 8) rec.font = r.u16();
    if (head & 4) rec.color = code === 33 ? r.rgba() : r.rgb();
    if (head & 1) rec.x = r.s16();
    if (head & 2) rec.y = r.s16();
    if (head & 8) rec.height = r.u16();
    const n = r.u8();
    for (let i = 0; i < n; i++) rec.glyphs.push([r.ub(gb), r.sb(ab)]);
    r.align();
    records.push(rec);
  }
  return { kind: 'text', id, v2: code === 33, bounds, matrix, records };
}

function defineEditText(body: Uint8Array): ReadEditText {
  const r = new Reader(body);
  const id = r.u16();
  const bounds = r.rect();
  const a = r.u8();
  const b = r.u8();
  const flags = {
    hasText: !!(a & 0x80), wordWrap: !!(a & 0x40), multiline: !!(a & 0x20), password: !!(a & 0x10), readOnly: !!(a & 8), hasTextColor: !!(a & 4), hasMaxLength: !!(a & 2), hasFont: !!(a & 1),
    hasFontClass: !!(b & 0x80), autoSize: !!(b & 0x40), hasLayout: !!(b & 0x20), noSelect: !!(b & 0x10), border: !!(b & 8), wasStatic: !!(b & 4), html: !!(b & 2), useOutlines: !!(b & 1),
  };
  const out: { -readonly [K in keyof ReadEditText]: ReadEditText[K] } = { kind: 'editText', id, bounds, flags, variableName: '' };
  if (flags.hasFont) out.font = r.u16();
  if (flags.hasFontClass) r.string();
  if (flags.hasFont || flags.hasFontClass) out.height = r.u16();
  if (flags.hasTextColor) out.color = r.rgba();
  if (flags.hasMaxLength) out.maxLength = r.u16();
  if (flags.hasLayout) out.layout = { align: r.u8(), leftMargin: r.u16(), rightMargin: r.u16(), indent: r.u16(), leading: r.s16() };
  out.variableName = r.string();
  if (flags.hasText) out.text = r.string();
  return out;
}

/** DefineFontAlignZones (73), CSMTextSettings (74) e DefineFontName (88): presos à definição que citam. */
function fontExtra(body: Uint8Array, code: number, defs: Map<number, SwfReadDefinition>): void {
  const r = new Reader(body);
  const id = r.u16();
  const d = defs.get(id);
  if (code === 73 && d?.kind === 'font') {
    const hint = r.u8() >> 6;
    const glyphs: { zones: [number, number][]; maskX: boolean; maskY: boolean }[] = [];
    while (r.pos < body.length) {
      const nz = r.u8();
      const zones: [number, number][] = [];
      for (let i = 0; i < nz; i++) zones.push([half(r.u16()), half(r.u16())]);
      const mask = r.u8();
      glyphs.push({ zones, maskX: !!(mask & 1), maskY: !!(mask & 2) });
    }
    defs.set(id, { ...d, zones: { hint, glyphs } });
  } else if (code === 74 && (d?.kind === 'text' || d?.kind === 'editText')) {
    const f = r.u8();
    defs.set(id, { ...d, csm: { textRenderer: f >> 6, gridFit: (f >> 3) & 7, thickness: r.f32(), sharpness: r.f32() } });
  } else if (code === 88 && d?.kind === 'font') {
    defs.set(id, { ...d, fontName: { name: r.string(), copyright: r.string() } });
  }
}

function place(body: Uint8Array, code: number): SwfOp {
  const r = new Reader(body);
  if (code === 4) {
    const character = r.u16(), depth = r.u16(), matrix = r.matrix();
    return { op: 'place', depth, character, matrix, ...(r.pos < body.length ? { colorTransform: r.cxform(false) } : {}) };
  }
  const f = r.u8();
  const f2 = code === 70 ? r.u8() : 0;
  const depth = r.u16();
  const p: { -readonly [K in keyof SwfOp]: SwfOp[K] } = { op: 'place', depth, move: !!(f & 1) };
  if (code === 70 && (f2 & 8 || (f2 & 16 && f & 2))) r.string();
  if (f & 2) p.character = r.u16();
  if (f & 4) p.matrix = r.matrix();
  if (f & 8) p.colorTransform = r.cxform(true);
  if (f & 16) p.ratio = r.u16();
  if (f & 32) p.name = r.string();
  if (f & 64) p.clipDepth = r.u16();
  if (code === 70) {
    if (f2 & 1) p.filters = filters(r);
    if (f2 & 2) {
      const b = r.u8();
      p.blendMode = SWF_BLEND_NAMES[b] ?? String(b);
    }
    if (f2 & 4) p.cacheAsBitmap = r.u8();
  }
  return p;
}

function button2(body: Uint8Array): ReadButton {
  const r = new Reader(body);
  const id = r.u16();
  const trackAsMenu = !!(r.u8() & 1);
  r.u16();
  const records: ReadButtonRecord[] = [];
  for (;;) {
    const flags = r.u8();
    if (flags === 0) break;
    const states = (['up', 'over', 'down', 'hit'] as const).filter((_, i) => flags & (1 << i));
    const character = r.u16(), depth = r.u16(), matrix = r.matrix(), colorTransform = r.cxform(true);
    const fl = flags & 16 ? filters(r) : undefined;
    const blendMode = flags & 32 ? SWF_BLEND_NAMES[r.u8()] : undefined;
    records.push({ states, character, depth, matrix, colorTransform, ...(fl ? { filters: fl } : {}), ...(blendMode ? { blendMode } : {}) });
  }
  return { kind: 'button', id, trackAsMenu, records };
}

function morphFill(r: Reader): ReadMorphFill {
  const type = r.u8();
  if (type === 0) return { type: 'solid', start: r.rgba(), end: r.rgba() };
  if (type === 0x10 || type === 0x12 || type === 0x13) {
    const startMatrix = r.matrix(), endMatrix = r.matrix();
    const head = r.u8();
    const n = head & 0x0f;
    const stops = Array.from({ length: n }, () => ({ startRatio: r.u8(), start: r.rgba(), endRatio: r.u8(), end: r.rgba() }));
    const out: ReadMorphFill = { type: type === 0x10 ? 'linear' : type === 0x12 ? 'radial' : 'focal', startMatrix, endMatrix, spread: SPREAD[head >> 6]!, interpolation: INTERP[(head >> 4) & 3]!, stops };
    return type === 0x13 ? { ...out, startFocal: r.u16() / 256, endFocal: r.u16() / 256 } : out;
  }
  throw new Error(`SWF: estilo de preenchimento de morph desconhecido 0x${type.toString(16)}`);
}

function morph(body: Uint8Array, code: number): ReadMorph {
  const r = new Reader(body);
  const v2 = code === 84;
  const id = r.u16();
  r.rect();
  r.rect();
  if (v2) {
    r.rect();
    r.rect();
    r.u8();
  }
  const offset = r.u32();
  const endPos = r.pos + offset;
  const fills = Array.from({ length: count(r) }, () => morphFill(r));
  const nl = count(r);
  const lines: ReadMorphLine[] = [];
  for (let i = 0; i < nl; i++) {
    const startWidth = r.u16(), endWidth = r.u16();
    if (v2) {
      const startCap = CAPS[r.ub(2)]!;
      const join = JOINS[r.ub(2)]!;
      const hasFill = r.ub(1);
      const noHScale = !!r.ub(1), noVScale = !!r.ub(1), pixelHinting = !!r.ub(1);
      r.ub(5);
      r.ub(1);
      const endCap = CAPS[r.ub(2)]!;
      const miter = join === 'miter' ? r.u16() / 256 : undefined;
      const paint = hasFill ? { fill: morphFill(r) } : { start: r.rgba(), end: r.rgba() };
      lines.push({ startWidth, endWidth, startCap, endCap, join, noHScale, noVScale, pixelHinting, ...(miter !== undefined ? { miter } : {}), ...paint });
    } else lines.push({ startWidth, endWidth, start: r.rgba(), end: r.rgba() });
  }
  const startRecords = shapeRecords(r, 3, false).records;
  const endRecords = shapeRecords(new Reader(body, endPos), 3, false).records;
  return { kind: 'morph', tag: NAMES[code]!, id, fills, lines, startRecords, endRecords };
}

interface Misc {
  fileAttributes: number | null;
  metadata: string | null;
  background: string | null;
  protect: boolean;
  scriptLimits: { recursion: number; timeout: number } | null;
  scenes: { offset: number; name: string }[];
}

/** O corpo de uma tag de bitmap (depois do id): JPEG com ou sem alfa em zlib, ou os dados sem perda. */
function bitmapOf(code: number, body: Uint8Array, r: Reader): ReadBitmap {
  if (code === 6) return { tag: 'DefineBits', jpeg: body.subarray(r.pos) };
  if (code === 21) return { tag: 'DefineBitsJPEG2', jpeg: body.subarray(r.pos) };
  if (code === 35) {
    const size = r.u32();
    return { tag: 'DefineBitsJPEG3', jpeg: body.subarray(r.pos, r.pos + size), zlib: body.subarray(r.pos + size) };
  }
  const format = r.u8();
  const width = r.u16();
  const height = r.u16();
  if (format === 3) r.u8();
  return { tag: code === 20 ? 'DefineBitsLossless' : 'DefineBitsLossless2', format, width, height, zlib: body.subarray(r.pos) };
}

/** As tags de uma timeline (raiz ou sprite): as definições vão para `defs`; o resto vira quadros com as operações e a lista de exibição. */
function timeline(buf: Uint8Array, start: number, end: number, defs: Map<number, SwfReadDefinition>, tagNames: string[], misc: Misc | null, bitmaps: Map<number, ReadBitmap> = new Map()): { frames: SwfDisplayList[]; labels: { frame: number; name: string; anchor: boolean }[] } {
  const r = new Reader(buf, start);
  const frames: SwfDisplayList[] = [];
  const labels: { frame: number; name: string; anchor: boolean }[] = [];
  let ops: SwfOp[] = [];
  let label: { name: string; anchor: boolean } | null = null;
  const display = new Map<number, Record<string, unknown>>();
  while (r.pos < end) {
    const head = r.u16();
    const code = head >> 6;
    let len = head & 0x3f;
    if (len === 0x3f) len = r.u32();
    if (r.pos + len > buf.length) throw new Error(`SWF truncado na posição ${r.pos}`);
    const body = buf.subarray(r.pos, r.pos + len);
    r.pos += len;
    tagNames.push(NAMES[code] ?? `Tag${code}`);
    if (code === 0) break;
    if (code === 1) {
      const snap = [...display.entries()].sort((a, b) => a[0] - b[0]).map(([depth, s]) => ({ depth, ...s }) as SwfDisplayItem);
      frames.push({ frame: frames.length + 1, ops, display: snap, ...(label ? { label } : {}) });
      ops = [];
      label = null;
    } else if (code === 4 || code === 26 || code === 70) {
      const p = place(body, code);
      ops.push(p);
      const prev = display.get(p.depth);
      const cur: Record<string, unknown> = p.move && prev ? { ...prev } : {};
      if (p.character !== undefined) {
        cur.character = p.character;
        if (!p.move || !prev) for (const k of ['matrix', 'colorTransform', 'ratio']) delete cur[k];
      }
      for (const k of ['matrix', 'colorTransform', 'ratio', 'name', 'clipDepth', 'filters', 'blendMode', 'cacheAsBitmap'] as const) if (p[k] !== undefined) cur[k] = p[k];
      display.set(p.depth, cur);
    } else if (code === 5 || code === 28) {
      const rr = new Reader(body);
      if (code === 5) rr.u16();
      const depth = rr.u16();
      ops.push({ op: 'remove', depth });
      display.delete(depth);
    } else if (code === 43) {
      const rr = new Reader(body);
      const name = rr.string();
      label = { name, anchor: rr.pos < body.length && rr.u8() === 1 };
      labels.push({ frame: frames.length + 1, name, anchor: label.anchor });
    } else if (code === 39) {
      const rr = new Reader(body);
      const id = rr.u16();
      const frameCount = rr.u16();
      const t = timeline(body, rr.pos, body.length, defs, [], null, bitmaps);
      defs.set(id, { kind: 'sprite', id, frameCount, frames: t.frames });
    } else if (code === 2 || code === 22 || code === 32 || code === 83) {
      const s = defineShape(body, code);
      defs.set(s.id, s);
    } else if (code === 6 || code === 21 || code === 35 || code === 20 || code === 36) {
      const rr = new Reader(body);
      const id = rr.u16();
      bitmaps.set(id, bitmapOf(code, body, rr));
    } else if (code === 34) {
      const b = button2(body);
      defs.set(b.id, b);
    } else if (code === 46 || code === 84) {
      const m = morph(body, code);
      defs.set(m.id, m);
    } else if (code === 48 || code === 75) {
      const f = defineFont(body, code);
      defs.set(f.id, f);
    } else if (code === 11 || code === 33) {
      const t = defineText(body, code);
      defs.set(t.id, t);
    } else if (code === 37) {
      const t = defineEditText(body);
      defs.set(t.id, t);
    } else if (code === 73 || code === 74 || code === 88) {
      fontExtra(body, code, defs);
    } else if (misc) {
      const rr = new Reader(body);
      if (code === 9) misc.background = rr.rgb();
      else if (code === 69) misc.fileAttributes = rr.u32();
      else if (code === 77) misc.metadata = new TextDecoder().decode(body);
      else if (code === 65) misc.scriptLimits = { recursion: rr.u16(), timeout: rr.u16() };
      else if (code === 24) misc.protect = true;
      else if (code === 86) {
        const sc = rr.encU32();
        for (let i = 0; i < sc; i++) misc.scenes.push({ offset: rr.encU32(), name: rr.string() });
      }
    }
  }
  return { frames, labels };
}

/** Lê FWS e CWS (`inflate` = zlib). Erro com a posição se o arquivo está truncado. */
export function readSwf(bytes: Uint8Array, inflate: (data: Uint8Array) => Uint8Array): SwfFile {
  if (bytes.length < 8) throw new Error('SWF truncado na posição 0');
  const signature = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!);
  if (signature !== 'FWS' && signature !== 'CWS') throw new Error(`SWF não suportado: ${signature}`);
  let buf = bytes;
  if (signature === 'CWS') {
    const body = inflate(bytes.subarray(8));
    buf = new Uint8Array(8 + body.length);
    buf.set(bytes.subarray(0, 8), 0);
    buf.set(body, 8);
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const r = new Reader(buf, 8);
  const frameSize = r.rect();
  const frameRate = r.u16() / 256;
  const frameCount = r.u16();
  const misc: Misc = { fileAttributes: null, metadata: null, background: null, protect: false, scriptLimits: null, scenes: [] };
  const defs = new Map<number, SwfReadDefinition>();
  const tags: string[] = [];
  const bitmaps = new Map<number, ReadBitmap>();
  const t = timeline(buf, r.pos, buf.length, defs, tags, misc, bitmaps);
  return {
    signature,
    version: buf[3]!,
    fileLength: view.getUint32(4, true),
    frameSize,
    frameRate,
    frameCount,
    ...misc,
    labels: t.labels,
    tags,
    definitions: defs,
    frames: t.frames,
    bitmaps,
  };
}
