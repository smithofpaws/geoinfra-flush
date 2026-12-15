// Arquivos de fonte montados byte a byte para os testes (e só para eles): um TrueType pequeno (4 glifos) e uma tabela CFF.
const w16 = (v: number): number[] => [(v >> 8) & 255, v & 255];
const w32 = (v: number): number[] => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];
const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const utf16 = (s: string): number[] => [...s].flatMap((c) => w16(c.charCodeAt(0)));
const pad4 = (a: number[]): number[] => {
  const out = [...a];
  while (out.length % 4) out.push(0);
  return out;
};

function simpleGlyph(points: readonly (readonly [number, number, boolean])[]): number[] {
  const out = [...w16(1), ...w16(0), ...w16(0), ...w16(1000), ...w16(1000), ...w16(points.length - 1), ...w16(0)];
  for (const p of points) out.push(p[2] ? 1 : 0);
  let px = 0;
  for (const p of points) (out.push(...w16(p[0] - px)), (px = p[0]));
  let py = 0;
  for (const p of points) (out.push(...w16(p[1] - py)), (py = p[1]));
  return out.length % 2 ? [...out, 0] : out;
}

export interface BuildOptions {
  readonly cmap12?: boolean;
  /** Número de faces numa coleção .ttc (0 = arquivo simples). */
  readonly collection?: number;
  /** Família (ID 1), estilo (ID 2) e PostScript (ID 6) no lugar dos de "Montada". */
  readonly family?: string;
  readonly style?: string;
  readonly postScript?: string;
  /** Name ID 16 e 17 (inglês). */
  readonly typographic?: readonly [family: string, style: string];
  /** Nomes Windows numa língua que não é o inglês (0x411 japonês): ID 1 e ID 16. */
  readonly local?: { readonly family?: string; readonly typographic?: string };
  /** OS/2 versão 1 com ulCodePageRange1. */
  readonly codePages?: number;
  /** OS/2 fsSelection (bit 0 itálico, bit 5 negrito); padrão 33 (negrito e itálico, como a "Montada"). */
  readonly selection?: number;
  /** Name ID 0 (direitos autorais). */
  readonly copyright?: string;
  /** cmap só com a subtabela de símbolo (3,0): os glifos 1 a 3 em F041 a F043. */
  readonly symbol?: boolean;
  /** Com `symbol`: também a subtabela Unicode (3,1) (A e B nos glifos 1 e 2); a fonte usa a Unicode e não é de símbolo. */
  readonly unicodeToo?: boolean;
  /** OS/2 sFamilyClass (u16) e bSerifStyle do PANOSE. */
  readonly familyClass?: number;
  readonly serifStyle?: number;
  /** OS/2 usWinAscent e usWinDescent. */
  readonly win?: readonly [ascent: number, descent: number];
  /** hmtx: a margem esquerda do glifo 1 (o retângulo de xMin 0); sem ela 0, como nas fontes bem feitas. */
  readonly leftBearing?: number;
}

/** Glifos: 0 .notdef vazio; 1 retângulo 500 × 700; 2 quadrado só com pontos fora da curva; 3 composto do 1 deslocado em (100, 50). */
export function buildTrueType(opts: BuildOptions = {}): Uint8Array {
  const glyphs: number[][] = [
    [],
    simpleGlyph([[0, 0, true], [0, 700, true], [500, 700, true], [500, 0, true]]),
    simpleGlyph([[0, 0, false], [0, 500, false], [500, 500, false], [500, 0, false]]),
    [...w16(0xffff), ...w16(0), ...w16(0), ...w16(1000), ...w16(1000), ...w16(3), ...w16(1), ...w16(100), ...w16(50)],
  ];
  const glyf: number[] = [];
  const loca: number[] = [];
  for (const g of glyphs) {
    loca.push(...w16(glyf.length / 2));
    glyf.push(...g);
  }
  loca.push(...w16(glyf.length / 2));
  const cmap4 = [...w16(4), ...w16(32), ...w16(0), ...w16(4), ...w16(4), ...w16(1), ...w16(0), ...w16(66), ...w16(0xffff), ...w16(0), ...w16(65), ...w16(0xffff), ...w16((1 - 65) & 0xffff), ...w16(1), ...w16(0), ...w16(0)];
  const cmap12 = [...w16(12), ...w16(0), ...w32(16 + 24), ...w32(0), ...w32(2), ...w32(65), ...w32(65), ...w32(1), ...w32(0x1f600), ...w32(0x1f600), ...w32(2)];
  // Símbolo: o segmento F041 a F043 (glifos 1 a 3), como as fontes de símbolo do Windows.
  const cmap4Symbol = [...w16(4), ...w16(32), ...w16(0), ...w16(4), ...w16(4), ...w16(1), ...w16(0), ...w16(0xf043), ...w16(0xffff), ...w16(0), ...w16(0xf041), ...w16(0xffff), ...w16((1 - 0xf041) & 0xffff), ...w16(1), ...w16(0), ...w16(0)];
  const sub = opts.symbol ? cmap4Symbol : opts.cmap12 ? cmap12 : cmap4;
  const cmap = opts.symbol && opts.unicodeToo
    ? [...w16(0), ...w16(2), ...w16(3), ...w16(0), ...w32(20), ...w16(3), ...w16(1), ...w32(20 + cmap4Symbol.length), ...cmap4Symbol, ...cmap4]
    : [...w16(0), ...w16(1), ...w16(3), ...w16(opts.symbol ? 0 : opts.cmap12 ? 10 : 1), ...w32(12), ...sub];
  const nameStrings: [number, string, number][] = [[1, opts.family ?? 'Montada', 0x409], [2, opts.style ?? 'Bold Italic', 0x409], [4, `${opts.family ?? 'Montada'} ${opts.style ?? 'Bold Italic'}`, 0x409], [6, opts.postScript ?? 'Montada-BoldItalic', 0x409]];
  if (opts.copyright) nameStrings.push([0, opts.copyright, 0x409]);
  if (opts.typographic) nameStrings.push([16, opts.typographic[0], 0x409], [17, opts.typographic[1], 0x409]);
  if (opts.local?.family) nameStrings.push([1, opts.local.family, 0x411]);
  if (opts.local?.typographic) nameStrings.push([16, opts.local.typographic, 0x411]);
  const nameData: number[] = [];
  const nameRecs: number[] = [];
  for (const [id, s, lang] of nameStrings) {
    const bytes = utf16(s);
    nameRecs.push(...w16(3), ...w16(1), ...w16(lang), ...w16(id), ...w16(bytes.length), ...w16(nameData.length));
    nameData.push(...bytes);
  }
  const name = [...w16(0), ...w16(nameStrings.length), ...w16(6 + nameRecs.length), ...nameRecs, ...nameData];
  const head = [...w32(0x10000), ...w32(0x10000), ...w32(0), ...w32(0x5f0f3cf5), ...w16(0), ...w16(1000), ...new Array(16).fill(0), ...w16(0), ...w16(0), ...w16(1000), ...w16(1000), ...w16(3), ...w16(8), ...w16(2), ...w16(0), ...w16(0)];
  const hhea = [...w32(0x10000), ...w16(800), ...w16(-200 & 0xffff), ...w16(0), ...new Array(24).fill(0), ...w16(4)];
  const maxp = [...w32(0x10000), ...w16(4)];
  const hmtx = [500, 600, 500, 600].flatMap((a, i) => [...w16(a), ...w16(i === 1 ? (opts.leftBearing ?? 0) : 0)]);
  const os2 = opts.codePages === undefined ? [...new Array(62).fill(0), ...w16(opts.selection ?? 33), ...new Array(16).fill(0)] : [...w16(1), ...new Array(60).fill(0), ...w16(opts.selection ?? 33), ...new Array(14).fill(0), ...w32(opts.codePages), ...w32(0)];
  const patch16 = (at: number, v: number): void => {
    os2[at] = (v >> 8) & 255;
    os2[at + 1] = v & 255;
  };
  if (opts.familyClass !== undefined) patch16(30, opts.familyClass);
  if (opts.serifStyle !== undefined) os2[33] = opts.serifStyle;
  if (opts.win) (patch16(74, opts.win[0]), patch16(76, opts.win[1]));
  const post = [...w32(0x30000), ...w32(0), ...w16(-100 & 0xffff), ...w16(50), ...new Array(20).fill(0)];
  const kern = [...w16(0), ...w16(1), ...w16(0), ...w16(20), ...w16(1), ...w16(1), ...w16(6), ...w16(0), ...w16(0), ...w16(1), ...w16(2), ...w16(-50 & 0xffff)];
  const vdmx = [...w16(1), ...w16(1), ...w16(1), 1, 1, 1, 1, ...w16(12), ...w16(1), 8, 255, ...w16(240), ...w16(215), ...w16(-52 & 0xffff)];
  const tables: [string, number[]][] = [['OS/2', os2], ['VDMX', vdmx], ['cmap', cmap], ['glyf', glyf], ['head', head], ['hhea', hhea], ['hmtx', hmtx], ['kern', kern], ['loca', loca], ['maxp', maxp], ['name', name], ['post', post]];
  const faces = opts.collection || 1;
  const dirSize = 12 + tables.length * 16;
  const headerSize = opts.collection ? 12 + 4 * faces : 0;
  let dataAt = headerSize + dirSize * faces;
  const placed = tables.map(([tag, bytes]) => {
    const padded = pad4(bytes);
    const at = dataAt;
    dataAt += padded.length;
    return { tag, at, len: bytes.length, padded };
  });
  const out: number[] = [];
  if (opts.collection) {
    out.push(...ascii('ttcf'), ...w32(0x10000), ...w32(faces));
    for (let f = 0; f < faces; f++) out.push(...w32(headerSize + f * dirSize));
  }
  for (let f = 0; f < faces; f++) {
    out.push(...w32(0x10000), ...w16(tables.length), ...w16(0), ...w16(0), ...w16(0));
    for (const t of placed) out.push(...ascii(t.tag), ...w32(0), ...w32(t.at), ...w32(t.len));
  }
  for (const t of placed) out.push(...t.padded);
  return new Uint8Array(out);
}

const index = (objects: readonly number[][]): number[] => {
  if (objects.length === 0) return w16(0);
  const out = [...w16(objects.length), 1];
  let at = 1;
  out.push(at);
  for (const o of objects) out.push((at += o.length));
  for (const o of objects) out.push(...o);
  return out;
};

/** Uma tabela CFF com 2 glifos: .notdef vazio e um com rmoveto (largura na frente), rlineto, subrotina local, rrcurveto e vlineto. */
export function cffTable(): Uint8Array {
  const subr = index([[248, 136, 139, 5, 11]]);
  const glyph1 = [189, 239, 139, 21, 139, 249, 80, 5, 32, 10, 139, 239, 189, 189, 139, 189, 8, 239, 7, 14];
  const charStrings = index([[14], glyph1]);
  const head = [1, 0, 4, 1];
  const names = index([ascii('Test')]);
  const topLength = 17;
  const topIndexLength = 2 + 1 + 2 + topLength;
  const csOffset = head.length + names.length + topIndexLength + 2 + 2;
  const privOffset = csOffset + charStrings.length;
  const top = [29, ...w32(csOffset), 17, 29, ...w32(6), 29, ...w32(privOffset), 18];
  const priv = [29, ...w32(6), 19];
  return new Uint8Array([...head, ...names, ...index([top]), ...w16(0), ...w16(0), ...charStrings, ...priv, ...subr]);
}
