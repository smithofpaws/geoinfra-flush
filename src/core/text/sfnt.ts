// Leitura dos arquivos de fonte (TrueType, OpenType com contornos TrueType ou CFF, coleções .ttc) pela especificação pública
// OpenType. Puro sobre bytes: o processo principal passa uma leitura posicional (lê só o diretório e as tabelas pequenas), os testes e
// o renderer passam o arquivo inteiro. Nada daqui é do original.
import { cffOutlines, type CffOutlines } from './cff';
import { symbolCode } from './symbolCharset';

/** Leitura posicional (o main lê do disco sem carregar o arquivo inteiro; os testes e o renderer passam bytes). */
export type FontBytesReader = (offset: number, length: number) => Uint8Array;

export interface FontFaceInfo {
  readonly file: string;
  readonly index: number; // na coleção .ttc; 0 nos outros
  readonly family: string; // name ID 1 (a família do GDI, a que o original mostra), Windows inglês
  readonly style: string; // name ID 2
  readonly postScript: string; // name ID 6
  readonly fullName: string; // name ID 4
  readonly bold: boolean; // OS/2 fsSelection (ou head.macStyle)
  readonly italic: boolean;
  readonly outlines: 'truetype' | 'cff';
  /** Name ID 16 (inglês); ausente quando a fonte não tem. */
  readonly typographicFamily?: string;
  /** Name ID 17 (inglês); o estilo dentro da família tipográfica. */
  readonly typographicStyle?: string;
  /** Name ID 1 numa língua que não é o inglês (o primeiro registro Windows achado); ausente sem nome local. */
  readonly localFamily?: string;
  /** Name ID 16 local. */
  readonly localTypographicFamily?: string;
  /** OS/2 ulCodePageRange1; ausente sem OS/2 versão 1 ou maior. */
  readonly codePages?: number;
  /** OS/2 sFamilyClass (u16: a classe no byte alto, a subclasse no baixo); ausente sem OS/2 que o traga. */
  readonly familyClass?: number;
  /** PANOSE bSerifStyle (o 2º byte do PANOSE do OS/2); ausente sem OS/2 que o traga. */
  readonly serifStyle?: number;
}

/** Comandos em unidades da fonte, y para cima. */
export type GlyphCommand =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number];

export interface FontMetrics {
  readonly unitsPerEm: number;
  readonly ascender: number; // hhea
  readonly descender: number; // hhea (negativo)
  readonly lineGap: number;
  readonly underlinePosition: number; // post
  readonly underlineThickness: number;
  /** OS/2 usWinAscent e usWinDescent (positivos): as medidas da linha no Windows. Sem OS/2, ou com os dois em 0, os da hhea (ascender, −descender). */
  readonly winAscent: number;
  readonly winDescent: number;
}

export interface FontFile {
  readonly info: FontFaceInfo;
  readonly metrics: FontMetrics;
  /** A tabela escolhida é a de símbolo (3,0) e não há Unicode: `glyphOf` procura `symbolCode(code)` e devolve 0 quando ele é null. */
  readonly symbol: boolean;
  /** cmap (formatos 4 e 12, Windows Unicode ou de símbolo); 0 = .notdef (o retângulo vazio). */
  glyphOf(code: number): number;
  advanceOf(glyph: number): number;
  /** Tabela kern formato 0 (o que o GDI usa); 0 sem par. */
  kerningOf(left: number, right: number): number;
  /** glyf (compostos resolvidos) ou CFF (Type 2): contornos fechados. */
  outlineOf(glyph: number): readonly GlyphCommand[];
  /** VDMX no ppem (registro da razão 1:1 ou o geral): yMax e yMin em pixels do ppem; null fora da faixa ou sem VDMX. */
  vdmxAt(ppem: number): { readonly yMax: number; readonly yMin: number } | null;
  /** Name ID 0 (Windows, inglês); '' sem. Vai no DefineFontName do SWF. */
  readonly copyright: string;
  /** A tabela kern formato 0 inteira: [glifo esquerdo, glifo direito, valor em unidades da fonte]. */
  kerningPairs(): readonly (readonly [number, number, number])[];
}

const u16 = (b: Uint8Array, o: number): number => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const i16 = (b: Uint8Array, o: number): number => (u16(b, o) << 16) >> 16;
const u32 = (b: Uint8Array, o: number): number => (u16(b, o) * 65536) + u16(b, o + 2);
const tag = (b: Uint8Array, o: number): string => String.fromCharCode(b[o] ?? 0, b[o + 1] ?? 0, b[o + 2] ?? 0, b[o + 3] ?? 0);

interface Sfnt {
  readonly cff: boolean;
  /** Os bytes da tabela (lidos uma vez), ou null. */
  table(name: string): Uint8Array | null;
  /** As tags das tabelas, na ordem do diretório. */
  tags(): readonly string[];
  /** Os 12 bytes do cabeçalho da face (versão, contagem e dicas de busca). */
  readonly header: Uint8Array;
}

/** Abre a face `index`: lê o diretório de tabelas. null se não é TrueType/OpenType/.ttc ou o diretório não cabe no arquivo. */
function openSfnt(read: FontBytesReader, size: number, index: number): Sfnt | null {
  try {
    if (size < 12) return null;
    let base = 0;
    let head = read(0, 12);
    if (tag(head, 0) === 'ttcf') {
      const count = u32(head, 8);
      if (index < 0 || index >= count || count > 4096) return null;
      base = u32(read(12 + index * 4, 4), 0);
      if (base + 12 > size) return null;
      head = read(base, 12);
    } else if (index !== 0) return null;
    const version = tag(head, 0);
    const cff = version === 'OTTO';
    if (!cff && u32(head, 0) !== 0x00010000 && version !== 'true') return null;
    const n = u16(head, 4);
    if (n === 0 || n > 512 || base + 12 + n * 16 > size) return null;
    const dir = read(base + 12, n * 16);
    const entries = new Map<string, readonly [number, number]>();
    for (let i = 0; i < n; i++) {
      const o = i * 16;
      const off = u32(dir, o + 8);
      const len = u32(dir, o + 12);
      if (off + len <= size) entries.set(tag(dir, o), [off, len]);
    }
    const cache = new Map<string, Uint8Array | null>();
    return {
      cff,
      header: head,
      tags: () => [...entries.keys()],
      table(name) {
        if (cache.has(name)) return cache.get(name)!;
        const e = entries.get(name);
        const bytes = e ? read(e[0], e[1]) : null;
        cache.set(name, bytes);
        return bytes;
      },
    };
  } catch {
    return null;
  }
}

function decodeName(b: Uint8Array, o: number, len: number, utf16: boolean): string {
  if (!utf16) return String.fromCharCode(...b.subarray(o, o + len));
  let s = '';
  for (let i = 0; i + 1 < len; i += 2) s += String.fromCharCode(u16(b, o + i));
  return s;
}

/** Os nomes 1, 2, 4, 6, 16 e 17 do `name`: Windows (inglês dos EUA primeiro), senão Macintosh; `locals` = o primeiro registro Windows de língua não inglesa dos IDs 1 e 16. */
function readNames(t: Uint8Array | null): { readonly names: ReadonlyMap<number, string>; readonly locals: ReadonlyMap<number, string> } {
  const out = new Map<number, string>();
  const locals = new Map<number, string>();
  if (!t || t.length < 6) return { names: out, locals };
  const count = u16(t, 2);
  const strings = u16(t, 4);
  const rank = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 12;
    const platform = u16(t, o);
    const language = u16(t, o + 4);
    const id = u16(t, o + 6);
    if (id !== 0 && id !== 1 && id !== 2 && id !== 4 && id !== 6 && id !== 16 && id !== 17) continue;
    const len = u16(t, o + 8);
    const off = strings + u16(t, o + 10);
    if (off + len > t.length) continue;
    // Nome local: Windows numa língua que não é o inglês (o primeiro registro vence).
    if ((id === 1 || id === 16) && platform === 3 && (language & 0xff) !== 0x09 && !locals.has(id)) locals.set(id, decodeName(t, off, len, true));
    const score = platform === 3 ? (language === 0x409 ? 3 : 1) : platform === 1 && language === 0 ? 2 : platform === 0 ? 1 : 0;
    if (score === 0 || score <= (rank.get(id) ?? 0)) continue;
    out.set(id, decodeName(t, off, len, platform !== 1));
    rank.set(id, score);
  }
  return { names: out, locals };
}

function faceInfo(s: Sfnt, file: string, index: number): FontFaceInfo {
  const { names, locals } = readNames(s.table('name'));
  const os2 = s.table('OS/2');
  const head = s.table('head');
  const mac = head && head.length >= 46 ? u16(head, 44) : 0;
  // fsSelection: bit 0 itálico, bit 5 negrito; sem OS/2, head.macStyle (bit 0 negrito, bit 1 itálico).
  const sel = os2 && os2.length >= 64 ? u16(os2, 62) : null;
  const italic = sel !== null ? (sel & 1) !== 0 : (mac & 2) !== 0;
  const bold = sel !== null ? (sel & 32) !== 0 : (mac & 1) !== 0;
  return {
    file,
    index,
    family: names.get(1) ?? '',
    style: names.get(2) ?? '',
    postScript: names.get(6) ?? '',
    fullName: names.get(4) ?? '',
    bold,
    italic,
    outlines: s.cff ? 'cff' : 'truetype',
    ...(names.has(16) ? { typographicFamily: names.get(16)! } : {}),
    ...(names.has(17) ? { typographicStyle: names.get(17)! } : {}),
    ...(locals.has(1) ? { localFamily: locals.get(1)! } : {}),
    ...(locals.has(16) ? { localTypographicFamily: locals.get(16)! } : {}),
    ...(os2 && os2.length >= 86 && u16(os2, 0) >= 1 ? { codePages: u32(os2, 78) } : {}),
    ...(os2 && os2.length >= 42 ? { familyClass: u16(os2, 30), serifStyle: os2[33]! } : {}),
  };
}

/** As faces de um arquivo (uma por fonte da coleção); [] se não é TrueType/OpenType/.ttc (os .fon ficam de fora). Nunca lança. */
export function readFontFaces(read: FontBytesReader, size: number, file: string): FontFaceInfo[] {
  try {
    if (size < 12) return [];
    const head = read(0, 12);
    const count = tag(head, 0) === 'ttcf' ? Math.min(u32(head, 8), 64) : 1;
    const out: FontFaceInfo[] = [];
    for (let i = 0; i < count; i++) {
      const s = openSfnt(read, size, i);
      if (!s) continue;
      const info = faceInfo(s, file, i);
      if (info.family !== '' || info.postScript !== '') out.push(info);
    }
    return out;
  } catch {
    return [];
  }
}

// ---- cmap ----

/** A tabela de caracteres da fonte: `symbol` quando só há a subtabela de símbolo (3,0). */
function cmapLookup(t: Uint8Array | null): { readonly lookup: (code: number) => number; readonly symbol: boolean } {
  const none = { lookup: () => 0, symbol: false };
  if (!t || t.length < 4) return none;
  const n = u16(t, 2);
  let best: { offset: number; format: number } | null = null;
  let bestScore = 0;
  for (let i = 0; i < n; i++) {
    const platform = u16(t, 4 + i * 8);
    const encoding = u16(t, 6 + i * 8);
    const offset = u32(t, 8 + i * 8);
    const format = u16(t, offset);
    if (format !== 4 && format !== 12) continue;
    // Windows UCS-4 (3,10) vale mais que Windows BMP (3,1), que vale mais que Unicode, que vale mais que a de símbolo (3,0).
    const score = platform === 3 && encoding === 10 ? 4 : platform === 3 && encoding === 1 ? 3 : platform === 0 ? 2 : platform === 3 && encoding === 0 ? 1 : 0;
    if (score > bestScore) {
      best = { offset, format };
      bestScore = score;
    }
  }
  if (!best) return none;
  const o = best.offset;
  const symbol = bestScore === 1;
  if (best.format === 12) {
    const groups = u32(t, o + 12);
    const lookup = (code: number): number => {
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = o + 16 + mid * 12;
        const start = u32(t, g);
        const end = u32(t, g + 4);
        if (code < start) hi = mid - 1;
        else if (code > end) lo = mid + 1;
        else return u32(t, g + 8) + (code - start);
      }
      return 0;
    };
    return { lookup, symbol };
  }
  const segX2 = u16(t, o + 6);
  const ends = o + 14;
  const starts = ends + segX2 + 2;
  const deltas = starts + segX2;
  const ranges = deltas + segX2;
  const lookup = (code: number): number => {
    if (code > 0xffff) return 0;
    for (let s = 0; s < segX2; s += 2) {
      if (code > u16(t, ends + s)) continue;
      const start = u16(t, starts + s);
      if (code < start) return 0;
      const range = u16(t, ranges + s);
      if (range === 0) return (code + u16(t, deltas + s)) & 0xffff;
      const g = u16(t, ranges + s + range + (code - start) * 2);
      return g === 0 ? 0 : (g + u16(t, deltas + s)) & 0xffff;
    }
    return 0;
  };
  return { lookup, symbol };
}

// ---- kern (formato 0) ----

function kernTable(t: Uint8Array | null): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  if (!t || t.length < 4 || u16(t, 0) !== 0) return out;
  let o = 4;
  for (let k = 0; k < u16(t, 2) && o + 14 <= t.length; k++) {
    const len = u16(t, o + 2);
    const coverage = u16(t, o + 4);
    // formato 0 (byte alto da cobertura), horizontal (bit 0), sem o bit de valores mínimos (bit 1).
    if (coverage >> 8 === 0 && (coverage & 1) !== 0 && (coverage & 2) === 0) {
      const pairs = u16(t, o + 6);
      for (let i = 0; i < pairs; i++) {
        const p = o + 14 + i * 6;
        if (p + 6 > t.length) break;
        const key = u16(t, p) * 65536 + u16(t, p + 2);
        out.set(key, (out.get(key) ?? 0) + i16(t, p + 4));
      }
    }
    o += len || 1;
  }
  return out;
}

// ---- VDMX ----

function vdmx(t: Uint8Array | null, ppem: number): { yMax: number; yMin: number } | null {
  if (!t || t.length < 6) return null;
  const ratios = u16(t, 4);
  for (let i = 0; i < ratios; i++) {
    const r = 6 + i * 4;
    // Só os registros do conjunto 1 valem (a Tahoma tem o dela com 0 e o original a mede pela hhea).
    if ((t[r] ?? 0) !== 1) continue;
    const x = t[r + 1] ?? 0;
    const y0 = t[r + 2] ?? 0;
    const y1 = t[r + 3] ?? 0;
    // O registro da razão 1:1 (ou o geral, 0/0/0).
    if (!((x === 0 && y0 === 0 && y1 === 0) || (y0 <= x && x <= y1))) continue;
    const g = u16(t, 6 + ratios * 4 + i * 2);
    const recs = u16(t, g);
    for (let k = 0; k < recs; k++) {
      const e = g + 4 + k * 6;
      if (u16(t, e) === ppem) return { yMax: i16(t, e + 2), yMin: i16(t, e + 4) };
    }
    return null;
  }
  return null;
}

// ---- glyf ----

type Pt = { x: number; y: number; on: boolean };

function contoursToCommands(contours: readonly (readonly Pt[])[]): GlyphCommand[] {
  const out: GlyphCommand[] = [];
  for (const pts of contours) {
    const n = pts.length;
    if (n === 0) continue;
    // O ponto de partida é o 1º ponto sobre a curva; sem nenhum, o meio entre os dois primeiros.
    let first = pts.findIndex((p) => p.on);
    let start: Pt;
    let order: Pt[];
    if (first >= 0) {
      start = pts[first]!;
      order = [...pts.slice(first + 1), ...pts.slice(0, first)];
    } else {
      first = 0;
      start = { x: (pts[0]!.x + pts[n - 1]!.x) / 2, y: (pts[0]!.y + pts[n - 1]!.y) / 2, on: true };
      order = [...pts];
    }
    out.push(['M', start.x, start.y]);
    let ctrl: Pt | null = null;
    const to = (p: Pt) => {
      if (ctrl) out.push(['Q', ctrl.x, ctrl.y, p.x, p.y]);
      else out.push(['L', p.x, p.y]);
      ctrl = null;
    };
    for (const p of order) {
      if (p.on) to(p);
      else {
        if (ctrl) to({ x: (ctrl.x + p.x) / 2, y: (ctrl.y + p.y) / 2, on: true });
        ctrl = p;
      }
    }
    to(start);
  }
  return out;
}

/**
 * `lsbOf` = a margem esquerda da hmtx do glifo (ou null): o rasterizador do TrueType põe o glifo de modo que a margem esquerda do avanço (xMin − lsb)
 * fique na origem, então o contorno sobe o deslocamento lsb − xMin. É zero nas fontes bem feitas; no Symbol, de xMin 0, passa de 900 unidades.
 */
function glyfOutlines(glyf: Uint8Array, loca: Uint8Array, longLoca: boolean, count: number, lsbOf: (glyph: number) => number | null): (glyph: number, depth?: number) => GlyphCommand[] {
  const at = (g: number): [number, number] => (longLoca ? [u32(loca, g * 4), u32(loca, g * 4 + 4)] : [u16(loca, g * 2) * 2, u16(loca, g * 2 + 2) * 2]);
  const points = (g: number, depth: number): Pt[][] => {
    if (g < 0 || g >= count || depth > 8) return [];
    const [a, b] = at(g);
    if (b <= a || b > glyf.length) return [];
    const nc = i16(glyf, a);
    let p = a + 10;
    if (nc >= 0) {
      const ends: number[] = [];
      for (let i = 0; i < nc; i++, p += 2) ends.push(u16(glyf, p));
      const total = nc === 0 ? 0 : ends[nc - 1]! + 1;
      p += 2 + u16(glyf, p);
      const flags: number[] = [];
      while (flags.length < total && p < b) {
        const f = glyf[p++]!;
        flags.push(f);
        if (f & 8) for (let r = glyf[p++]!; r > 0 && flags.length < total; r--) flags.push(f);
      }
      const xs: number[] = [];
      let v = 0;
      for (const f of flags) {
        if (f & 2) v += f & 16 ? glyf[p++]! : -glyf[p++]!;
        else if (!(f & 16)) {
          v += i16(glyf, p);
          p += 2;
        }
        xs.push(v);
      }
      const ys: number[] = [];
      v = 0;
      for (const f of flags) {
        if (f & 4) v += f & 32 ? glyf[p++]! : -glyf[p++]!;
        else if (!(f & 32)) {
          v += i16(glyf, p);
          p += 2;
        }
        ys.push(v);
      }
      const contours: Pt[][] = [];
      let s = 0;
      for (const e of ends) {
        const c: Pt[] = [];
        for (let i = s; i <= e; i++) c.push({ x: xs[i] ?? 0, y: ys[i] ?? 0, on: ((flags[i] ?? 0) & 1) !== 0 });
        contours.push(c);
        s = e + 1;
      }
      return contours;
    }
    // Composto: cada componente com a sua matriz e deslocamento.
    const out: Pt[][] = [];
    for (let more = true; more && p + 4 <= b; ) {
      const flags = u16(glyf, p);
      const child = u16(glyf, p + 2);
      p += 4;
      let dx = 0;
      let dy = 0;
      if (flags & 1) {
        if (flags & 2) {
          dx = i16(glyf, p);
          dy = i16(glyf, p + 2);
        }
        p += 4;
      } else {
        if (flags & 2) {
          dx = (glyf[p]! << 24) >> 24;
          dy = (glyf[p + 1]! << 24) >> 24;
        }
        p += 2;
      }
      let xx = 1;
      let xy = 0;
      let yx = 0;
      let yy = 1;
      const f2 = (o: number) => i16(glyf, o) / 16384;
      if (flags & 8) {
        xx = yy = f2(p);
        p += 2;
      } else if (flags & 0x40) {
        xx = f2(p);
        yy = f2(p + 2);
        p += 4;
      } else if (flags & 0x80) {
        xx = f2(p);
        xy = f2(p + 2);
        yx = f2(p + 4);
        yy = f2(p + 6);
        p += 8;
      }
      for (const c of points(child, depth + 1)) out.push(c.map((q) => ({ on: q.on, x: q.x * xx + q.y * yx + dx, y: q.x * xy + q.y * yy + dy })));
      more = (flags & 0x20) !== 0;
    }
    return out;
  };
  return (glyph) => {
    const contours = points(glyph, 0);
    const lsb = lsbOf(glyph);
    if (lsb === null || glyph < 0 || glyph >= count) return contoursToCommands(contours);
    const a = longLoca ? u32(loca, glyph * 4) : u16(loca, glyph * 2) * 2;
    const dx = lsb - i16(glyf, a + 2);
    return contoursToCommands(dx === 0 ? contours : contours.map((c) => c.map((q) => ({ ...q, x: q.x + dx }))));
  };
}

/** null se os bytes não são uma fonte legível. Imutável; os bytes não são copiados nem mudados. */
export function parseFontFile(bytes: Uint8Array, index: number, file: string): FontFile | null {
  const read: FontBytesReader = (offset, length) => bytes.subarray(offset, offset + length);
  const s = openSfnt(read, bytes.length, index);
  if (!s) return null;
  const head = s.table('head');
  const hhea = s.table('hhea');
  const hmtx = s.table('hmtx');
  if (!head || head.length < 54 || !hhea || hhea.length < 36 || !hmtx) return null;
  const upem = u16(head, 18);
  if (upem === 0) return null;
  const post = s.table('post');
  const os2 = s.table('OS/2');
  // As medidas da linha no Windows: usWinAscent e usWinDescent (OS/2); os dois em 0 (ou sem OS/2 que os traga) valem a hhea.
  const winA = os2 && os2.length >= 78 ? u16(os2, 74) : 0;
  const winD = os2 && os2.length >= 78 ? u16(os2, 76) : 0;
  const hasWin = winA !== 0 || winD !== 0;
  const metrics: FontMetrics = {
    unitsPerEm: upem,
    ascender: i16(hhea, 4),
    descender: i16(hhea, 6),
    lineGap: i16(hhea, 8),
    underlinePosition: post && post.length >= 12 ? i16(post, 8) : -upem / 10,
    underlineThickness: post && post.length >= 12 ? i16(post, 10) : upem / 20,
    winAscent: hasWin ? winA : i16(hhea, 4),
    winDescent: hasWin ? winD : -i16(hhea, 6),
  };
  const numH = u16(hhea, 34);
  const { lookup, symbol } = cmapLookup(s.table('cmap'));
  let kern: ReadonlyMap<number, number> | null = null;
  let outline: ((g: number) => readonly GlyphCommand[]) | null = null;
  let cff: CffOutlines | null = null;
  const cache = new Map<number, readonly GlyphCommand[]>();
  const info = faceInfo(s, file, index);
  return {
    info,
    metrics,
    symbol,
    // A fonte de símbolo só procura os códigos que `symbolCode` diz (0x20 a 0x7E em F000 + código e F020 a F0FF); o resto não tem glifo nela.
    glyphOf: symbol
      ? (code) => {
          const searched = symbolCode(code);
          return searched === null ? 0 : lookup(searched);
        }
      : lookup,
    advanceOf(glyph) {
      if (numH === 0) return 0;
      return u16(hmtx, Math.min(glyph, numH - 1) * 4);
    },
    kerningOf(left, right) {
      kern ??= kernTable(s.table('kern'));
      return kern.get(left * 65536 + right) ?? 0;
    },
    outlineOf(glyph) {
      const hit = cache.get(glyph);
      if (hit) return hit;
      if (!outline) {
        if (s.cff) {
          const table = s.table('CFF ');
          cff = table ? cffOutlines(table) : null;
          outline = (g) => cff?.outlineOf(g) ?? [];
        } else {
          const glyf = s.table('glyf');
          const loca = s.table('loca');
          const count = u16(s.table('maxp') ?? new Uint8Array(6), 4);
          const lsbOf = (g: number): number | null => {
            const at = g < numH ? g * 4 + 2 : numH * 4 + (g - numH) * 2;
            return numH > 0 && at + 2 <= hmtx.length ? i16(hmtx, at) : null;
          };
          outline = glyf && loca ? glyfOutlines(glyf, loca, i16(head, 50) !== 0, count, lsbOf) : () => [];
        }
      }
      const out = outline(glyph);
      cache.set(glyph, out);
      return out;
    },
    vdmxAt: (ppem) => vdmx(s.table('VDMX'), ppem),
    copyright: readNames(s.table('name')).names.get(0) ?? '',
    kerningPairs() {
      kern ??= kernTable(s.table('kern'));
      return [...kern].map(([key, value]) => [Math.floor(key / 65536), key % 65536, value] as const);
    },
  };
}

const checksum = (b: Uint8Array): number => {
  let sum = 0;
  for (let i = 0; i < b.length; i += 4) sum = (sum + (((b[i] ?? 0) << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0))) >>> 0;
  return sum >>> 0;
};

/**
 * A face `index` de um .ttc/.otc como arquivo sfnt sozinho (diretório novo, tabelas copiadas, offsets e checksums refeitos). O próprio arquivo
 * (a mesma referência) quando não é coleção e index = 0; null se não lê. Puro: não muda `bytes`.
 */
export function singleFaceFont(bytes: Uint8Array, index: number): Uint8Array | null {
  const read: FontBytesReader = (offset, length) => bytes.subarray(offset, offset + length);
  const s = openSfnt(read, bytes.length, index);
  if (!s) return null;
  if (tag(bytes, 0) !== 'ttcf') return bytes;
  const tags = s.tags();
  const tables = tags.map((t) => s.table(t)!);
  const dirSize = 12 + tags.length * 16;
  const padded = (n: number): number => (n + 3) & ~3;
  const total = tables.reduce((n, t) => n + padded(t.length), dirSize);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(s.header.subarray(0, 12), 0);
  let at = dirSize;
  let headAt = -1;
  tags.forEach((t, i) => {
    const data = tables[i]!;
    out.set(data, at);
    if (t === 'head') headAt = at;
    const rec = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[rec + k] = t.charCodeAt(k);
    view.setUint32(rec + 8, at);
    view.setUint32(rec + 12, data.length);
    at += padded(data.length);
  });
  // O checkSumAdjustment da head entra zerado no checksum da tabela e do arquivo.
  if (headAt >= 0) view.setUint32(headAt + 8, 0);
  tags.forEach((_t, i) => {
    const rec = 12 + i * 16;
    const start = view.getUint32(rec + 8);
    view.setUint32(rec + 4, checksum(out.subarray(start, start + padded(tables[i]!.length))));
  });
  if (headAt >= 0) view.setUint32(headAt + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}
