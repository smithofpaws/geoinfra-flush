// Arquivos DXF de texto montados para os testes (e só para eles): o cabeçalho com as extensões, os blocos e as entidades mais comuns. Nada daqui entra no app.

/** A versão do formato que o cabeçalho declara (a mais antiga com texto). */
export const ACAD_VERSION = 'AC' + '1009';
/** O texto de versão do cabeçalho de um número de formato (1015, 1018, 1021, 1024, 1027, 1032). */
export const acad = (number: number): string => `AC${number}`;

/** Um par: a linha do código de grupo e a do valor. */
export const pair = (code: number, value: string | number): string => `${code}\n${value}\n`;

/** A versão e a página de código do cabeçalho; `null` tira a variável (a versão padrão é a mais antiga com texto, sem página de código). */
export interface DxfHeaderVars {
  readonly version?: string | null;
  readonly codepage?: string;
  /** `$TEXTSIZE` do cabeçalho. */
  readonly textSize?: number | string;
  /** As entradas da tabela STYLE (`style(...)`); sem elas nem as do DIMSTYLE a seção TABLES não existe. */
  readonly styles?: readonly string[];
  /** As entradas da tabela DIMSTYLE (`dimstyle(...)`). */
  readonly dimStyles?: readonly string[];
  /** `$DIMASZ` e `$DIMSCALE` do cabeçalho: o tamanho da seta e a escala de cota de quem não tem estilo. */
  readonly dimasz?: number;
  readonly dimscale?: number;
  /** O corpo da seção OBJECTS (depois das entidades), por exemplo `pair(0, 'FIELD')`. */
  readonly objects?: string;
}

/**
 * O arquivo: HEADER com as extensões (ou sem, com `null`), TABLES com os estilos, BLOCKS (cada item é um nome, que vira um bloco de uma reta, ou um bloco pronto de `block(...)`),
 * ENTITIES com `entities`, OBJECTS e o EOF.
 */
export function dxfFile(entities: string, extents: readonly [number, number, number, number] | null = [0, 0, 100, 100], blocks: readonly string[] = [], vars: DxfHeaderVars = {}): string {
  let text = pair(0, 'SECTION') + pair(2, 'HEADER');
  const version = vars.version === undefined ? ACAD_VERSION : vars.version;
  if (version !== null) text += pair(9, '$ACADVER') + pair(1, version);
  if (vars.codepage !== undefined) text += pair(9, '$DWGCODEPAGE') + pair(3, vars.codepage);
  if (vars.textSize !== undefined) text += pair(9, '$TEXTSIZE') + pair(40, vars.textSize);
  if (vars.dimasz !== undefined) text += pair(9, '$DIMASZ') + pair(40, vars.dimasz);
  if (vars.dimscale !== undefined) text += pair(9, '$DIMSCALE') + pair(40, vars.dimscale);
  if (extents) text += pair(9, '$EXTMIN') + pair(10, extents[0]) + pair(20, extents[1]) + pair(9, '$EXTMAX') + pair(10, extents[2]) + pair(20, extents[3]);
  text += pair(0, 'ENDSEC');
  if (vars.styles || vars.dimStyles) {
    text += pair(0, 'SECTION') + pair(2, 'TABLES');
    if (vars.styles) text += pair(0, 'TABLE') + pair(2, 'STYLE') + pair(70, vars.styles.length) + vars.styles.join('') + pair(0, 'ENDTAB');
    if (vars.dimStyles) text += pair(0, 'TABLE') + pair(2, 'DIMSTYLE') + pair(70, vars.dimStyles.length) + vars.dimStyles.join('') + pair(0, 'ENDTAB');
    text += pair(0, 'ENDSEC');
  }
  if (blocks.length > 0) {
    text += pair(0, 'SECTION') + pair(2, 'BLOCKS');
    for (const item of blocks) text += item.startsWith(pair(0, 'BLOCK')) ? item : block(item, [0, 0], line(0, 0, 10, 0));
    text += pair(0, 'ENDSEC');
  }
  text += pair(0, 'SECTION') + pair(2, 'ENTITIES') + entities + pair(0, 'ENDSEC');
  if (vars.objects !== undefined) text += pair(0, 'SECTION') + pair(2, 'OBJECTS') + vars.objects + pair(0, 'ENDSEC');
  return text + pair(0, 'EOF');
}

const colored = (color: number | undefined): string => (color === undefined ? '' : pair(62, color));

export const line = (x1: number, y1: number, x2: number, y2: number, color?: number): string => pair(0, 'LINE') + pair(8, '0') + colored(color) + pair(10, x1) + pair(20, y1) + pair(11, x2) + pair(21, y2);
export const circle = (x: number, y: number, r: number, color?: number): string => pair(0, 'CIRCLE') + pair(8, '0') + colored(color) + pair(10, x) + pair(20, y) + pair(40, r);
export const arc = (x: number, y: number, r: number, start: number, end: number, color?: number): string => pair(0, 'ARC') + pair(8, '0') + colored(color) + pair(10, x) + pair(20, y) + pair(40, r) + pair(50, start) + pair(51, end);
/** Cada vértice é [x, y] ou [x, y, bulge]. */
export function polyline(vertices: readonly (readonly [number, number] | readonly [number, number, number])[], opts: { closed?: boolean; width?: number; color?: number } = {}): string {
  let text = pair(0, 'POLYLINE') + pair(8, '0') + colored(opts.color) + pair(66, 1) + pair(10, 0) + pair(20, 0) + (opts.width !== undefined ? pair(40, opts.width) + pair(41, opts.width) : '') + pair(70, opts.closed ? 1 : 0);
  for (const v of vertices) text += pair(0, 'VERTEX') + pair(8, '0') + pair(10, v[0]) + pair(20, v[1]) + (v[2] !== undefined ? pair(42, v[2]) : '') + pair(70, 0);
  return text + pair(0, 'SEQEND') + pair(8, '0');
}
/** O que o TEXT leva além do conteúdo, do ponto e da altura (os códigos `7`, `51`, `71`, `72`, `73`, `11`/`21`, `41`, `50` e a cor). */
export interface TextOptions {
  readonly halign?: number;
  readonly valign?: number;
  readonly align?: readonly [number, number];
  readonly rotation?: number;
  readonly widthFactor?: number;
  readonly oblique?: number;
  /** O `71`: 2 espelha em x, 4 em y. */
  readonly flags?: number;
  readonly style?: string;
  readonly color?: number;
  readonly rgb?: number;
  readonly transparency?: number;
  readonly normal?: readonly [number, number, number];
}
export function text(content: string, x: number, y: number, height: number, opts: TextOptions = {}): string {
  return (
    pair(0, 'TEXT') +
    pair(8, '0') +
    colored(opts.color) +
    (opts.rgb !== undefined ? pair(420, opts.rgb) : '') +
    (opts.transparency !== undefined ? pair(440, opts.transparency) : '') +
    (opts.normal ? pair(210, opts.normal[0]) + pair(220, opts.normal[1]) + pair(230, opts.normal[2]) : '') +
    pair(10, x) +
    pair(20, y) +
    pair(40, height) +
    pair(1, content) +
    (opts.rotation !== undefined ? pair(50, opts.rotation) : '') +
    (opts.widthFactor !== undefined ? pair(41, opts.widthFactor) : '') +
    (opts.oblique !== undefined ? pair(51, opts.oblique) : '') +
    (opts.style !== undefined ? pair(7, opts.style) : '') +
    (opts.flags !== undefined ? pair(71, opts.flags) : '') +
    (opts.halign !== undefined ? pair(72, opts.halign) : '') +
    (opts.valign !== undefined ? pair(73, opts.valign) : '') +
    (opts.align ? pair(11, opts.align[0]) + pair(21, opts.align[1]) : '')
  );
}

/** O que o MTEXT leva além do conteúdo, do ponto e da altura. */
export interface MtextOptions {
  /** O `41`, largura da caixa. */
  readonly width?: number;
  /** O `71`, ponto de anexo (1 a 9). */
  readonly attachment?: number;
  /** O `72`, direção do desenho (1 esquerda para a direita, 3 de cima para baixo). */
  readonly drawingDirection?: number;
  /** O `11`/`21`, direção do texto. */
  readonly direction?: readonly [number, number];
  /** O `50`, rotação (graus; a ezdxf e os arquivos lidos por ela a tratam assim). */
  readonly rotation?: number;
  /** O `44`, fator de entrelinha. */
  readonly lineSpacing?: number;
  readonly style?: string;
  readonly color?: number;
  readonly rgb?: number;
  readonly transparency?: number;
  readonly normal?: readonly [number, number, number];
  /** O `75` (tipo de altura de coluna) com o `50` que vem depois dele (altura de coluna, não giro). */
  readonly columns?: boolean;
  /** O `90` (propriedade do fundo). */
  readonly background?: number;
  /** Códigos soltos postos depois dos da entidade (por exemplo o bloco `101 Embedded Object`). */
  readonly extra?: string;
}
/** MTEXT: o conteúdo vai em pedaços de 250 caracteres nos `3` e o resto no `1`, como o AutoCAD grava. */
export function mtext(content: string, x: number, y: number, height: number, opts: MtextOptions = {}): string {
  let chunks = '';
  let rest = content;
  while (rest.length > 250) {
    chunks += pair(3, rest.slice(0, 250));
    rest = rest.slice(250);
  }
  return (
    pair(0, 'MTEXT') +
    pair(8, '0') +
    colored(opts.color) +
    (opts.rgb !== undefined ? pair(420, opts.rgb) : '') +
    (opts.transparency !== undefined ? pair(440, opts.transparency) : '') +
    pair(100, 'AcDbMText') +
    pair(10, x) +
    pair(20, y) +
    pair(30, 0) +
    pair(40, height) +
    (opts.width !== undefined ? pair(41, opts.width) : '') +
    (opts.attachment !== undefined ? pair(71, opts.attachment) : '') +
    (opts.drawingDirection !== undefined ? pair(72, opts.drawingDirection) : '') +
    chunks +
    pair(1, rest) +
    (opts.style !== undefined ? pair(7, opts.style) : '') +
    (opts.normal ? pair(210, opts.normal[0]) + pair(220, opts.normal[1]) + pair(230, opts.normal[2]) : '') +
    (opts.direction ? pair(11, opts.direction[0]) + pair(21, opts.direction[1]) + pair(31, 0) : '') +
    (opts.rotation !== undefined ? pair(50, opts.rotation) : '') +
    (opts.lineSpacing !== undefined ? pair(44, opts.lineSpacing) : '') +
    (opts.background !== undefined ? pair(90, opts.background) : '') +
    (opts.columns ? pair(75, 1) + pair(50, 2) + pair(50, 1) : '') +
    (opts.extra ?? '')
  );
}

/** O que uma entrada da tabela STYLE guarda: o arquivo da fonte (`3`), a família do XDATA (com negrito e itálico no `1071`), a altura fixa, a largura, a inclinação e as marcas. */
export interface StyleOptions {
  readonly font?: string;
  readonly bigFont?: string;
  readonly family?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly height?: number;
  readonly widthFactor?: number;
  readonly oblique?: number;
  /** O `70`: 1 estilo de forma, 4 vertical. */
  readonly flags?: number;
}
export function style(name: string, opts: StyleOptions = {}): string {
  const bits = (opts.bold ? 0x2000000 : 0) | (opts.italic ? 0x1000000 : 0);
  return (
    pair(0, 'STYLE') +
    pair(100, 'AcDbSymbolTableRecord') +
    pair(100, 'AcDbTextStyleTableRecord') +
    pair(2, name) +
    pair(70, opts.flags ?? 0) +
    pair(40, opts.height ?? 0) +
    pair(41, opts.widthFactor ?? 1) +
    pair(50, opts.oblique ?? 0) +
    pair(71, 0) +
    pair(42, 2.5) +
    pair(3, opts.font ?? '') +
    pair(4, opts.bigFont ?? '') +
    (opts.family !== undefined ? pair(1001, 'ACAD') + pair(1000, opts.family) + pair(1071, bits) : '')
  );
}
/** O que o INSERT leva além do nome do bloco: o ponto, as escalas (`scale` vale para as duas), o giro, a extrusão, a matriz do MINSERT, a pintura e os ATTRIB que vêm depois (com o SEQEND). */
export interface InsertOptions {
  readonly x?: number;
  readonly y?: number;
  readonly scale?: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly rotation?: number;
  readonly normal?: readonly [number, number, number];
  readonly columns?: number;
  readonly rows?: number;
  readonly columnSpacing?: number;
  readonly rowSpacing?: number;
  readonly color?: number;
  readonly rgb?: number;
  readonly transparency?: number;
  readonly attribs?: readonly string[];
}
export function insert(name: string, opts: InsertOptions = {}): string {
  const sx = opts.scaleX ?? opts.scale;
  const sy = opts.scaleY ?? opts.scale;
  return (
    pair(0, 'INSERT') +
    pair(8, '0') +
    colored(opts.color) +
    (opts.rgb !== undefined ? pair(420, opts.rgb) : '') +
    (opts.transparency !== undefined ? pair(440, opts.transparency) : '') +
    (opts.attribs ? pair(66, 1) : '') +
    pair(2, name) +
    pair(10, opts.x ?? 0) +
    pair(20, opts.y ?? 0) +
    (sx !== undefined ? pair(41, sx) : '') +
    (sy !== undefined ? pair(42, sy) : '') +
    (opts.rotation !== undefined ? pair(50, opts.rotation) : '') +
    (opts.columns !== undefined ? pair(70, opts.columns) : '') +
    (opts.rows !== undefined ? pair(71, opts.rows) : '') +
    (opts.columnSpacing !== undefined ? pair(44, opts.columnSpacing) : '') +
    (opts.rowSpacing !== undefined ? pair(45, opts.rowSpacing) : '') +
    (opts.normal ? pair(210, opts.normal[0]) + pair(220, opts.normal[1]) + pair(230, opts.normal[2]) : '') +
    (opts.attribs ? opts.attribs.join('') + seqend() : '')
  );
}
export const seqend = (): string => pair(0, 'SEQEND') + pair(8, '0');

/** O que as entidades que desenham levam além do índice: o `420` (0xRRGGBB), o `440` e a extrusão `210/220/230`. */
export interface DxfPaintOptions {
  readonly color?: number;
  readonly rgb?: number;
  readonly transparency?: number;
}

/** Põe o `62`, o `420` e o `440` logo depois da camada da entidade (o lugar em que os arquivos reais os trazem), antes dos códigos da própria entidade. */
export function withPaint(entity: string, paint: DxfPaintOptions): string {
  const codes = (paint.color !== undefined ? pair(62, paint.color) : '') + (paint.rgb !== undefined ? pair(420, paint.rgb) : '') + (paint.transparency !== undefined ? pair(440, paint.transparency) : '');
  return entity.replace(pair(8, '0'), pair(8, '0') + codes);
}

/** Põe a extrusão `210/220/230` logo depois da camada da entidade. */
export function withNormal(entity: string, normal: readonly [number, number, number]): string {
  return entity.replace(pair(8, '0'), pair(8, '0') + pair(210, normal[0]) + pair(220, normal[1]) + pair(230, normal[2]));
}

/** Cada vértice é [x, y] ou [x, y, bulge]; `vertexWidths` põe o `40`/`41` (início e fim) em todos. */
export function lwpolyline(
  vertices: readonly (readonly [number, number] | readonly [number, number, number])[],
  opts: { closed?: boolean; width?: number; elevation?: number; vertexWidths?: readonly [number, number] } = {},
): string {
  let text = pair(0, 'LWPOLYLINE') + pair(8, '0') + pair(100, 'AcDbPolyline') + pair(90, vertices.length) + pair(70, opts.closed ? 1 : 0);
  if (opts.width !== undefined) text += pair(43, opts.width);
  if (opts.elevation !== undefined) text += pair(38, opts.elevation);
  for (const v of vertices) {
    text += pair(10, v[0]) + pair(20, v[1]);
    if (opts.vertexWidths) text += pair(40, opts.vertexWidths[0]) + pair(41, opts.vertexWidths[1]);
    if (v[2] !== undefined) text += pair(42, v[2]);
  }
  return text;
}

/** Centro, ponta do eixo maior (relativa ao centro), razão dos eixos e o parâmetro de começo e de fim em radianos (a volta inteira por padrão). */
export const ellipse = (cx: number, cy: number, mx: number, my: number, ratio: number, start = 0, end = 2 * Math.PI): string =>
  pair(0, 'ELLIPSE') + pair(8, '0') + pair(10, cx) + pair(20, cy) + pair(30, 0) + pair(11, mx) + pair(21, my) + pair(31, 0) + pair(40, ratio) + pair(41, start) + pair(42, end);

export interface SplineOptions {
  readonly degree: number;
  readonly controls?: readonly (readonly [number, number])[];
  readonly fit?: readonly (readonly [number, number])[];
  readonly knots?: readonly number[];
  readonly weights?: readonly number[];
  readonly closed?: boolean;
  readonly periodic?: boolean;
  readonly rational?: boolean;
  readonly startTangent?: readonly [number, number];
  readonly endTangent?: readonly [number, number];
  /** As tolerâncias que o AutoCAD grava na SPLINE solta depois dos `74`: dos nós (`42`), dos pontos de controle (`43`) e, opcional, dos de ajuste (`44`). Não valem nada para a curva. */
  readonly tolerances?: readonly [number, number, number?];
}

/** Os códigos que descrevem a curva, sem o cabeçalho da entidade (a SPLINE solta e a aresta do HATCH usam códigos diferentes: ver `spline` e `hatchEdge`). */
export function spline(o: SplineOptions): string {
  const flags = (o.closed ? 1 : 0) | (o.periodic ? 2 : 0) | (o.rational ? 4 : 0);
  let text = pair(0, 'SPLINE') + pair(8, '0') + pair(210, 0) + pair(220, 0) + pair(230, 1) + pair(70, flags) + pair(71, o.degree) + pair(72, o.knots?.length ?? 0) + pair(73, o.controls?.length ?? 0) + pair(74, o.fit?.length ?? 0);
  if (o.tolerances) {
    text += pair(42, o.tolerances[0]) + pair(43, o.tolerances[1]);
    if (o.tolerances[2] !== undefined) text += pair(44, o.tolerances[2]);
  }
  for (const k of o.knots ?? []) text += pair(40, k);
  for (const w of o.weights ?? []) text += pair(41, w);
  for (const c of o.controls ?? []) text += pair(10, c[0]) + pair(20, c[1]) + pair(30, 0);
  if (o.startTangent) text += pair(12, o.startTangent[0]) + pair(22, o.startTangent[1]) + pair(32, 0);
  if (o.endTangent) text += pair(13, o.endTangent[0]) + pair(23, o.endTangent[1]) + pair(33, 0);
  for (const f of o.fit ?? []) text += pair(11, f[0]) + pair(21, f[1]) + pair(31, 0);
  return text;
}

/** SOLID: os quatro cantos na ordem do arquivo; sem o quarto, o terceiro vale por ele (triângulo). */
export const solid = (p1: readonly [number, number], p2: readonly [number, number], p3: readonly [number, number], p4?: readonly [number, number]): string =>
  pair(0, 'SOLID') + pair(8, '0') + pair(10, p1[0]) + pair(20, p1[1]) + pair(30, 0) + pair(11, p2[0]) + pair(21, p2[1]) + pair(31, 0) + pair(12, p3[0]) + pair(22, p3[1]) + pair(32, 0) + (p4 ? pair(13, p4[0]) + pair(23, p4[1]) + pair(33, 0) : '');

/** Uma aresta de contorno do HATCH: reta, arco, elipse (ângulos em graus, `ccw` anti-horário) ou spline (a mesma descrição da SPLINE solta). */
export type HatchEdgeSpec =
  | { readonly line: readonly [number, number, number, number] }
  | { readonly arc: { readonly cx: number; readonly cy: number; readonly r: number; readonly start: number; readonly end: number; readonly ccw?: boolean } }
  | { readonly ellipse: { readonly cx: number; readonly cy: number; readonly mx: number; readonly my: number; readonly ratio: number; readonly start: number; readonly end: number; readonly ccw?: boolean } }
  | { readonly spline: SplineOptions };

/** Um caminho do contorno: polilinha (vértices com bulge opcional; o bit 2 de `flags` entra sempre) ou arestas; `sources` são as alças `330` das entidades de origem (contorno associativo). */
export type HatchLoopSpec =
  | { readonly polyline: readonly (readonly [number, number] | readonly [number, number, number])[]; readonly closed?: boolean; readonly flags?: number; readonly sources?: readonly string[] }
  | { readonly edges: readonly HatchEdgeSpec[]; readonly flags?: number; readonly sources?: readonly string[] };

const flag = (v: boolean | undefined): number => (v === false ? 0 : 1);

function hatchEdge(e: HatchEdgeSpec): string {
  if ('line' in e) return pair(72, 1) + pair(10, e.line[0]) + pair(20, e.line[1]) + pair(11, e.line[2]) + pair(21, e.line[3]);
  if ('arc' in e) return pair(72, 2) + pair(10, e.arc.cx) + pair(20, e.arc.cy) + pair(40, e.arc.r) + pair(50, e.arc.start) + pair(51, e.arc.end) + pair(73, flag(e.arc.ccw));
  if ('ellipse' in e) {
    const x = e.ellipse;
    return pair(72, 3) + pair(10, x.cx) + pair(20, x.cy) + pair(11, x.mx) + pair(21, x.my) + pair(40, x.ratio) + pair(50, x.start) + pair(51, x.end) + pair(73, flag(x.ccw));
  }
  const s = e.spline;
  let text = pair(72, 4) + pair(94, s.degree) + pair(73, s.rational ? 1 : 0) + pair(74, s.periodic ? 1 : 0) + pair(95, s.knots?.length ?? 0) + pair(96, s.controls?.length ?? 0);
  for (const k of s.knots ?? []) text += pair(40, k);
  (s.controls ?? []).forEach((c, i) => (text += pair(10, c[0]) + pair(20, c[1]) + (s.weights ? pair(42, s.weights[i] ?? 1) : '')));
  // O AutoCAD grava a contagem de pontos de ajuste sempre (0 sem eles).
  text += pair(97, s.fit?.length ?? 0);
  for (const f of s.fit ?? []) text += pair(11, f[0]) + pair(21, f[1]);
  if (s.startTangent) text += pair(12, s.startTangent[0]) + pair(22, s.startTangent[1]);
  if (s.endTangent) text += pair(13, s.endTangent[0]) + pair(23, s.endTangent[1]);
  return text;
}

/**
 * HATCH sólido (ou de padrão com `solid: false`, ou de gradiente com `gradient: true`) com os caminhos dados. `style` é o `75` (0 normal, 1 outer, 2 ignore). Como o AutoCAD,
 * a polilinha leva `72` (tem bulge), `73` (fechada) e `93` (vértices); a aresta leva `93` (arestas) e o tipo `72`; cada caminho termina com `97` (origens) e as alças `330`.
 */
export function hatch(loops: readonly HatchLoopSpec[], opts: { style?: number; solid?: boolean; gradient?: boolean; elevation?: number; normal?: readonly [number, number, number] } = {}): string {
  const normal = opts.normal ?? [0, 0, 1];
  let text = pair(0, 'HATCH') + pair(8, '0') + pair(10, 0) + pair(20, 0) + pair(30, opts.elevation ?? 0) + pair(210, normal[0]) + pair(220, normal[1]) + pair(230, normal[2]);
  text += pair(2, opts.solid === false ? 'ANSI31' : 'SOLID') + pair(70, opts.solid === false ? 0 : 1) + pair(71, 0) + pair(91, loops.length);
  for (const loop of loops) {
    if ('polyline' in loop) {
      const bulge = loop.polyline.some((v) => v[2] !== undefined);
      text += pair(92, (loop.flags ?? 0) | 2) + pair(72, bulge ? 1 : 0) + pair(73, loop.closed === false ? 0 : 1) + pair(93, loop.polyline.length);
      for (const v of loop.polyline) text += pair(10, v[0]) + pair(20, v[1]) + (bulge ? pair(42, v[2] ?? 0) : '');
    } else {
      text += pair(92, loop.flags ?? 0) + pair(93, loop.edges.length);
      for (const e of loop.edges) text += hatchEdge(e);
    }
    const sources = loop.sources ?? [];
    text += pair(97, sources.length);
    for (const h of sources) text += pair(330, h);
  }
  text += pair(75, opts.style ?? 0) + pair(76, 1) + (opts.solid === false ? pair(52, 0) + pair(41, 1) + pair(77, 0) + pair(78, 1) + pair(53, 45) + pair(43, 0) + pair(44, 0) + pair(45, 0) + pair(46, 3) + pair(79, 0) : '') + pair(47, 1) + pair(98, 1) + pair(10, 5) + pair(20, 5);
  if (opts.gradient) text += pair(450, 1) + pair(451, 0) + pair(452, 0) + pair(453, 2) + pair(460, 0) + pair(461, 0) + pair(470, 'LINEAR');
  return text;
}

/** Um BLOCK com o ponto base, as entidades e o ENDBLK. `flags` é o `70` (1 anônimo, 4 e 8 XREF). */
export const block = (name: string, base: readonly [number, number], entities: string, flags = 0, extra = ''): string =>
  pair(0, 'BLOCK') + pair(8, '0') + pair(2, name) + pair(70, flags) + pair(10, base[0]) + pair(20, base[1]) + pair(30, 0) + pair(3, name) + extra + entities + pair(0, 'ENDBLK') + pair(8, '0');

/** O que o ATTRIB (e o ATTDEF) leva além do texto: o `70` (1 invisível), o `74`, o `101` do objeto embutido (várias linhas), a rotação e a pintura. */
export interface AttribOptions {
  readonly tag?: string;
  readonly flags?: number;
  readonly valign?: number;
  readonly rotation?: number;
  readonly multiline?: boolean;
  readonly color?: number;
  readonly rgb?: number;
  readonly transparency?: number;
}
const attribBody = (kind: 'ATTRIB' | 'ATTDEF', content: string, x: number, y: number, height: number, o: AttribOptions): string =>
  pair(0, kind) +
  pair(8, '0') +
  colored(o.color) +
  (o.rgb !== undefined ? pair(420, o.rgb) : '') +
  (o.transparency !== undefined ? pair(440, o.transparency) : '') +
  pair(10, x) +
  pair(20, y) +
  pair(40, height) +
  pair(1, content) +
  (o.rotation !== undefined ? pair(50, o.rotation) : '') +
  pair(2, o.tag ?? 'TAG') +
  pair(70, o.flags ?? 0) +
  (o.valign !== undefined ? pair(74, o.valign) : '') +
  (o.multiline ? pair(101, 'Embedded Object') + pair(10, 999) + pair(20, 999) : '');
/** O ATTRIB que vem depois do INSERT (as coordenadas já são as do desenho). */
export const attrib = (content: string, x: number, y: number, height: number, o: AttribOptions = {}): string => attribBody('ATTRIB', content, x, y, height, o);
/** O ATTDEF: o molde do atributo dentro do bloco (não desenha). */
export const attdef = (content: string, x: number, y: number, height: number, o: AttribOptions = {}): string => attribBody('ATTDEF', content, x, y, height, o);

/** A cota (`DIMENSION`, `ARC_DIMENSION` ou `LARGE_RADIAL_DIMENSION`): o bloco anônimo do `2`, o ponto de inserção do `12`/`22` e os pontos que o desenho não usa. */
export function dimension(blockName: string, opts: { offset?: readonly [number, number]; type?: 'DIMENSION' | 'ARC_DIMENSION' | 'LARGE_RADIAL_DIMENSION'; color?: number; rgb?: number; transparency?: number } = {}): string {
  return (
    pair(0, opts.type ?? 'DIMENSION') +
    pair(8, '0') +
    colored(opts.color) +
    (opts.rgb !== undefined ? pair(420, opts.rgb) : '') +
    (opts.transparency !== undefined ? pair(440, opts.transparency) : '') +
    pair(2, blockName) +
    pair(10, 3) +
    pair(20, 4) +
    pair(11, 5) +
    pair(21, 6) +
    (opts.offset ? pair(12, opts.offset[0]) + pair(22, opts.offset[1]) : '') +
    pair(70, 0) +
    pair(3, 'Standard')
  );
}

/** O LEADER: os vértices, o estilo de cota (`3`), com seta (`71`) e o caminho em spline (`72`). */
export function leader(vertices: readonly (readonly [number, number])[], opts: { dimstyle?: string; arrow?: boolean; spline?: boolean; color?: number; normal?: readonly [number, number, number] } = {}): string {
  let text = pair(0, 'LEADER') + pair(8, '0') + colored(opts.color) + pair(3, opts.dimstyle ?? 'Standard') + pair(71, opts.arrow === false ? 0 : 1) + pair(72, opts.spline ? 1 : 0) + pair(73, 3) + pair(74, 1) + pair(75, 0) + pair(76, vertices.length);
  for (const v of vertices) text += pair(10, v[0]) + pair(20, v[1]) + pair(30, 0);
  if (opts.normal) text += pair(210, opts.normal[0]) + pair(220, opts.normal[1]) + pair(230, opts.normal[2]);
  return text;
}

/** Uma entrada da tabela DIMSTYLE: o tamanho da seta (`41`) e a escala geral (`40`). */
export const dimstyle = (name: string, opts: { arrowSize?: number; scale?: number } = {}): string =>
  pair(0, 'DIMSTYLE') + pair(100, 'AcDbSymbolTableRecord') + pair(100, 'AcDbDimStyleTableRecord') + pair(2, name) + pair(70, 0) + (opts.scale !== undefined ? pair(40, opts.scale) : '') + (opts.arrowSize !== undefined ? pair(41, opts.arrowSize) : '');
