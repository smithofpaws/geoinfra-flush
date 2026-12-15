// A leitura do texto de um DXF: pares (código de grupo, valor) em uma passada, as extensões do cabeçalho, a versão e a página de código, o conteúdo dos blocos e as entidades que desenham
// (LINE, ARC, CIRCLE, POLYLINE com VERTEX, TEXT, INSERT com os ATTRIB e, além do original, MTEXT, LWPOLYLINE, ELLIPSE, SPLINE, HATCH sólido, SOLID, DIMENSION e LEADER, com a cor verdadeira e a
// transparência), mais os estilos de texto (a tabela STYLE), os de cota (a DIMSTYLE), o `$TEXTSIZE` e a página de código. Não há geometria aqui, só o que o arquivo diz. Como o original, o código
// ou o valor malformado só param a leitura (entra o que veio completo antes); ao contrário dele, o INSERT não corta a leitura e os blocos têm o conteúdo lido, uma vez por definição.
// O que não é lido (outros tipos, HATCH de padrão ou de gradiente) vira nota, para o Output. Puro: nunca lança e não muta nada.
import type { Point } from '../geometry';

/** Entidades desenháveis lidas (LINE, ARC, CIRCLE, POLYLINE, TEXT e as de curva e preenchimento); acima disso o arquivo é recusado (`entities`). O conteúdo dos blocos conta uma vez por definição. */
export const DXF_ENTITY_LIMIT = 20_000;
/** VERTEX, vértices de LWPOLYLINE e de contorno de HATCH, arestas de HATCH, pontos de controle e de ajuste de SPLINE, vértices de LEADER, somados; acima disso o arquivo é recusado (`segments`). */
export const DXF_SEGMENT_LIMIT = 10_000;
/** Letras de TEXT e MTEXT somadas (o valor cru de cada um); acima disso o arquivo é recusado (`characters`). */
export const DXF_TEXT_CHARACTER_LIMIT = 100_000;
/**
 * Caracteres guardados do nome de fonte de um estilo (o arquivo do `3` e a família do XDATA); o excedente é cortado. O nome é relido a cada texto e a cada trecho que o usa, então sem o limite
 * o custo seria o tamanho do nome vezes os textos (um nome de 4 MB e 2 000 TEXT levaram 17 s). Um nome de fonte real tem poucas dezenas de caracteres e um caminho cabe nos 260 do Windows.
 */
export const DXF_FONT_NAME_LIMIT = 260;
/** Grau máximo de SPLINE; acima disso a entidade não entra (nota `degree`). */
export const DXF_SPLINE_MAX_DEGREE = 15;
/** Tipos diferentes contados nas notas `unread`; os de depois somam na linha "other". */
export const DXF_NOTE_TYPE_LIMIT = 32;

export interface DxfExtents {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}
export interface DxfVertex {
  readonly x: number;
  readonly y: number;
  readonly bulge: number;
}
/** O `62` (inteiro, null sem ele), o `420` (0xRRGGBB) e o `440` (o inteiro do arquivo), os dois últimos só quando vieram. */
export interface DxfPaintCodes {
  readonly color: number | null;
  readonly rgb?: number;
  readonly transparency?: number;
}
/** O `210/220/230` quando veio e não é (0, 0, 1). */
export type DxfNormal = readonly [number, number, number];
export interface DxfSplineData {
  readonly degree: number;
  readonly closed: boolean;
  readonly periodic: boolean;
  readonly rational: boolean;
  readonly knots: readonly number[];
  readonly weights: readonly number[];
  readonly controls: readonly Point[];
  readonly fit: readonly Point[];
  readonly startTangent: Point | null;
  readonly endTangent: Point | null;
}
/** Uma aresta de contorno de HATCH. Os ângulos de `arc` e `ellipse` são os do arquivo, em graus; `ccw` falso: os ângulos gravados são os espelhados. */
export type DxfHatchEdge =
  | { readonly kind: 'line'; readonly a: Point; readonly b: Point }
  | { readonly kind: 'arc'; readonly center: Point; readonly radius: number; readonly start: number; readonly end: number; readonly ccw: boolean }
  | { readonly kind: 'ellipse'; readonly center: Point; readonly major: Point; readonly ratio: number; readonly start: number; readonly end: number; readonly ccw: boolean }
  | { readonly kind: 'spline'; readonly spline: DxfSplineData };
export type DxfHatchLoop =
  | { readonly kind: 'polyline'; readonly closed: boolean; readonly vertices: readonly DxfVertex[] }
  | { readonly kind: 'edges'; readonly edges: readonly DxfHatchEdge[] };
/** Um estilo de texto da tabela STYLE (as entradas de forma, `70` bit 1, não entram). */
export interface DxfTextStyle {
  /** O `3`, como veio ('' sem ele), nos últimos `DXF_FONT_NAME_LIMIT` caracteres. */
  readonly font: string;
  /** O XDATA ACAD (`1000`) ('' sem ele), nos primeiros `DXF_FONT_NAME_LIMIT` caracteres. */
  readonly family: string;
  /** O XDATA ACAD `1071` & 0x2000000. */
  readonly bold: boolean;
  /** O XDATA ACAD `1071` & 0x1000000. */
  readonly italic: boolean;
  /** O `40` (0 = não fixa). */
  readonly height: number;
  /** O `41` (> 0 e finito, senão 1). */
  readonly widthFactor: number;
  /** O `50`, em graus. */
  readonly oblique: number;
  /** O `70` bit 4. */
  readonly vertical: boolean;
}

/** O que o TEXT e o ATTRIB têm em comum (o formato é o mesmo; no ATTRIB a vertical vem do `74`). */
interface DxfTextFields extends DxfPaintCodes {
  /** O valor cru do `1` (a decodificação é da conversão). */
  readonly text: string;
  /** O `7` (o nome do estilo como veio; '' sem ele). */
  readonly style: string;
  readonly height: number;
  readonly insert: Point;
  /** O `11`/`21`; null sem nenhum dos dois. */
  readonly align: Point | null;
  readonly halign: number;
  readonly valign: number;
  readonly rotation: number;
  readonly widthFactor: number;
  /** O `51`, em graus. */
  readonly oblique: number;
  /** O `71`: bit 2 espelha em x, bit 4 em y. */
  readonly flags: number;
  readonly normal?: DxfNormal;
}
/** Um ATTRIB depois do INSERT: as coordenadas já são as do desenho (o programa que gravou já as transformou). `invisible` = o `70` bit 1; `multiline` = veio com o `101` (objeto embutido), e o que vem depois dele não vale. */
export interface DxfAttrib extends DxfTextFields {
  readonly invisible: boolean;
  readonly multiline: boolean;
}

/** O INSERT (e o MINSERT) com os ATTRIB que vêm depois dele. */
export type InsertEntity = {
  readonly kind: 'insert';
  /** O `2`, como veio. */
  readonly block: string;
  /** O `10`/`20`, no OCS. */
  readonly insert: Point;
  /** Os `41` e `42` (1 sem eles); o `43` não vale. */
  readonly scale: readonly [number, number];
  /** O `50`, em graus. */
  readonly rotation: number;
  readonly normal?: DxfNormal;
  /** MINSERT: os `70` (colunas) e `71` (linhas), inteiros de 1 em diante, e os `44` e `45` (espaços entre colunas e entre linhas). Sem eles, 1 × 1. */
  readonly columns: number;
  readonly rows: number;
  readonly columnSpacing: number;
  readonly rowSpacing: number;
  readonly attribs: readonly DxfAttrib[]
} & DxfPaintCodes;
/** A cota: o bloco anônimo dela com o desenho pronto. */
export type DimensionEntity = {
  readonly kind: 'dimension';
  readonly type: 'DIMENSION' | 'ARC_DIMENSION' | 'LARGE_RADIAL_DIMENSION';
  /** O `2`: o bloco anônimo com o desenho pronto. */
  readonly block: string;
  /** O `12`/`22` (0, 0 sem eles): o deslocamento do bloco. */
  readonly offset: Point
} & DxfPaintCodes;
/** O LEADER: o caminho, com ou sem seta. */
export type LeaderEntity = {
  readonly kind: 'leader';
  readonly vertices: readonly Point[];
  /** O `72` = 1: o caminho é uma spline por ajuste. */
  readonly spline: boolean;
  /** O `71` = 1: tem seta. */
  readonly arrow: boolean;
  /** O `3`, o estilo de cota (o nome como veio). */
  readonly dimstyle: string;
  readonly normal?: DxfNormal
} & DxfPaintCodes;

/** Coordenadas do desenho (Y para cima); ângulos de ARC em graus, como o arquivo; os de ELLIPSE em radianos (o parâmetro). */
export type DxfEntity =
  | ({ readonly kind: 'line'; readonly a: Point; readonly b: Point } & DxfPaintCodes)
  | ({ readonly kind: 'arc'; readonly center: Point; readonly radius: number; readonly start: number; readonly end: number } & DxfPaintCodes)
  | ({ readonly kind: 'circle'; readonly center: Point; readonly radius: number } & DxfPaintCodes)
  | ({ readonly kind: 'polyline'; readonly closed: boolean; readonly width: number; readonly vertices: readonly DxfVertex[] } & DxfPaintCodes)
  | ({ readonly kind: 'lwpolyline'; readonly closed: boolean; readonly width: number; readonly elevation: number; readonly normal?: DxfNormal; readonly vertices: readonly DxfVertex[] } & DxfPaintCodes)
  | ({ readonly kind: 'ellipse'; readonly center: Point; readonly major: Point; readonly ratio: number; readonly start: number; readonly end: number; readonly normal?: DxfNormal } & DxfPaintCodes)
  | ({ readonly kind: 'spline'; readonly spline: DxfSplineData } & DxfPaintCodes)
  | ({ readonly kind: 'hatch'; readonly style: 0 | 1 | 2; readonly elevation: number; readonly normal?: DxfNormal; readonly loops: readonly DxfHatchLoop[] } & DxfPaintCodes)
  | ({ readonly kind: 'solid'; readonly corners: readonly [Point, Point, Point, Point]; readonly elevation: number; readonly normal?: DxfNormal } & DxfPaintCodes)
  | ({ readonly kind: 'text' } & DxfTextFields)
  | InsertEntity
  | DimensionEntity
  | LeaderEntity
  | ({
      readonly kind: 'mtext';
      /** Os `3` na ordem e o `1` por último, crus. */
      readonly text: string;
      readonly style: string;
      readonly height: number;
      readonly insert: Point;
      /** O `41` (largura da caixa; 0 sem caixa). */
      readonly width: number;
      /** O `44` (1 sem ele). */
      readonly lineSpacing: number;
      /** O `71` fora do Embedded Object (1 sem ele). */
      readonly attachment: number;
      /** O `11`/`21`; null sem nenhum dos dois. */
      readonly direction: Point | null;
      /** O `50` antes de qualquer `75`, como veio. */
      readonly rotation: number;
      /** O `72`. */
      readonly drawingDirection: number;
      /** `75` ou o `71` do Embedded Object diferente de 0. */
      readonly columns: boolean;
      /** `90` com o bit 1, 2 ou 16. */
      readonly background: boolean;
      readonly normal?: DxfNormal;
    } & DxfPaintCodes);
/**
 * O que a leitura ou a conversão não desenhou, somado por tipo, na ordem da primeira aparição. `unread`: o tipo (maiúsculas, [A-Z0-9_*$], até 32 letras, senão "?"; além de
 * DXF_NOTE_TYPE_LIMIT tipos, "other"). Nos outros o tipo é o da entidade (HATCH, SPLINE, POLYLINE, INSERT, DIMENSION...).
 */
export type DxfNote =
  | { readonly kind: 'unread'; readonly type: string; readonly count: number }
  | {
      readonly kind:
        | 'hatchPattern'
        | 'hatchGradient'
        | 'hatchBoundary'
        | 'invalid'
        | 'degree'
        | 'mesh'
        | 'insertMissing'
        | 'insertScale'
        | 'insertRange'
        | 'blockCycle'
        | 'blockDepth'
        | 'blockLimit'
        | 'xref'
        | 'attribMultiline'
        | 'fillBudget'
        | 'missingFont'
        | 'textCode'
        | 'textVertical'
        | 'textColumns'
        | 'text3d'
        | 'textBackground'
        | 'textField'
        | 'textRange';
      readonly type: string;
      readonly count: number;
    };
/** Um `BLOCK`: o ponto base (`10`/`20`), as entidades dele e as notas da leitura delas (as dos tipos não lidos…), que só valem quando o bloco é alcançado. `xref`: `70` bit 4 ou 8, sem conteúdo. */
export interface DxfBlock {
  readonly name: string;
  readonly base: Point;
  readonly xref: boolean;
  readonly entities: readonly DxfEntity[];
  readonly notes: readonly DxfNote[];
}
/** O que o LEADER usa de um estilo de cota: o tamanho da seta (`41`) e a escala geral (`40`). */
export interface DxfDimStyle {
  readonly arrowSize: number;
  readonly scale: number;
}
export interface DxfParsed {
  /** null = ausentes, não finitas, mínimo acima do máximo em algum eixo, ou tamanho zero nos dois eixos. */
  readonly extents: DxfExtents | null;
  readonly entities: readonly DxfEntity[];
  readonly notes: readonly DxfNote[];
  /** Os estilos pelo nome em maiúsculas; o de nome repetido: o último vence. */
  readonly styles: ReadonlyMap<string, DxfTextStyle>;
  /** `$TEXTSIZE` (> 0 e finito), null sem ele. */
  readonly textSize: number | null;
  /** O rótulo do TextDecoder do `%%nnn`: o de `dxfHeaderEncoding`, com `utf-8` trocado por `windows-1252`. */
  readonly codepage: string;
  /** Os blocos pelo nome em maiúsculas; o de nome repetido: o último vence. Os de layout (`*MODEL_SPACE`, `*PAPER_SPACE`…) não entram. */
  readonly blocks: ReadonlyMap<string, DxfBlock>;
  /** Os estilos de cota pelo nome em maiúsculas (`DIMSTYLE`, só o `40` e o `41`); o de nome repetido: o último vence. */
  readonly dimStyles: ReadonlyMap<string, DxfDimStyle>;
  /** `$DIMASZ` e `$DIMSCALE` do cabeçalho, senão 2,5 e 1: o estilo de cota que falta. */
  readonly dimDefaults: DxfDimStyle;
}
export type DxfFailure =
  | { readonly kind: 'notDxf' }
  | { readonly kind: 'size' }
  | { readonly kind: 'entities' }
  | { readonly kind: 'segments' }
  | { readonly kind: 'crossings' }
  | { readonly kind: 'coordinates' }
  | { readonly kind: 'characters' };
export type DxfParse = { readonly ok: true; readonly parsed: DxfParsed } | { readonly ok: false; readonly failure: DxfFailure };

interface Pair {
  readonly code: number;
  readonly value: string;
}

const INTEGER = /^[+-]?\d+$/;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Os pares do texto, um de cada vez. Código que não é inteiro ou fim do texto: a leitura acaba (`next` e `peek` dão null). O `999` é comentário e some. */
class PairReader {
  private pos = 0;
  private held: Pair | null = null;
  private done = false;
  constructor(private readonly text: string) {}

  private line(): string | null {
    if (this.pos >= this.text.length) return null;
    const nl = this.text.indexOf('\n', this.pos);
    const end = nl < 0 ? this.text.length : nl;
    const line = this.text.charCodeAt(end - 1) === 13 && end > this.pos ? this.text.slice(this.pos, end - 1) : this.text.slice(this.pos, end);
    this.pos = nl < 0 ? this.text.length : nl + 1;
    return line;
  }

  private read(): Pair | null {
    for (;;) {
      if (this.done) return null;
      const codeLine = this.line();
      const code = codeLine === null ? '' : codeLine.trim();
      if (!INTEGER.test(code)) {
        this.done = true;
        return null;
      }
      const value = this.line();
      if (value === null) {
        this.done = true;
        return null;
      }
      const n = Number(code);
      if (n === 999) continue;
      return { code: n, value };
    }
  }

  next(): Pair | null {
    if (this.held) {
      const p = this.held;
      this.held = null;
      return p;
    }
    return this.read();
  }

  peek(): Pair | null {
    if (!this.held) this.held = this.read();
    return this.held;
  }

  /** Devolve à fila o par que acabou de sair de `next` (nada está na fila). */
  unread(pair: Pair): void {
    if (!this.done) this.held = pair;
  }

  /** A leitura acaba aqui (valor malformado): nada mais sai dela. */
  stop(): void {
    this.done = true;
    this.held = null;
  }
}

/** O número de um valor; null se não é número finito. */
function numberOf(value: string): number | null {
  const v = value.trim();
  if (!NUMBER.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const upper = (value: string): string => value.trim().toUpperCase();

/** O bloco de layout (o espaço do modelo e os do papel, `*` ou `$` na frente): não é bloco de desenho. */
export const isLayoutBlock = (name: string): boolean => /^[*$](?:MODEL|PAPER)_SPACE\d*$/i.test(name.trim());

/** A primeira versão do formato em UTF-8 (a de 2007); antes dela o texto é da página de código do cabeçalho. */
const UTF8_FROM_VERSION = 1021;

/**
 * O rótulo do TextDecoder do arquivo, pelo cabeçalho do texto lido como latin1: versão de 2007 em diante UTF-8; antes dela, a página de código do `$DWGCODEPAGE` (ANSI_874, ANSI_1250 a
 * ANSI_1258 e as quatro do leste asiático); sem ela ou com outra, windows-1252, o padrão do original. Só a seção HEADER conta; os valores são ASCII, então o latin1 basta para lê-los.
 */
export function dxfHeaderEncoding(latin: string): string {
  const reader = new PairReader(latin);
  let version = 0;
  let codepage = '';
  let inHeader = false;
  let name = '';
  for (let p = reader.next(); p; p = reader.next()) {
    if (p.code === 0) {
      const kind = upper(p.value);
      if (kind === 'EOF') break;
      if (kind === 'ENDSEC' && inHeader) break;
      if (kind === 'SECTION') {
        const section = reader.next();
        if (!section) break;
        inHeader = section.code === 2 && upper(section.value) === 'HEADER';
        name = '';
      }
      continue;
    }
    if (!inHeader) continue;
    if (p.code === 9) name = upper(p.value);
    else if (name === '$ACADVER' && p.code === 1) {
      const m = /^AC(\d{4})$/.exec(upper(p.value));
      version = m ? Number(m[1]) : 0;
    } else if (name === '$DWGCODEPAGE' && p.code === 3) codepage = upper(p.value);
  }
  return encodingLabel(version, codepage);
}

/** O rótulo do TextDecoder pela versão do formato (o número do cabeçalho, 1021 em diante é UTF-8) e a página de código (`ANSI_1252`, em maiúsculas) do cabeçalho. */
function encodingLabel(version: number, codepage: string): string {
  if (version >= UTF8_FROM_VERSION) return 'utf-8';
  const m = /^ANSI_(\d{3,4})$/.exec(codepage);
  if (!m) return 'windows-1252';
  const n = Number(m[1]);
  if (n === 874 || (n >= 1250 && n <= 1258)) return `windows-${n}`;
  if (n === 932) return 'shift_jis';
  if (n === 936) return 'gbk';
  if (n === 949) return 'euc-kr';
  if (n === 950) return 'big5';
  return 'windows-1252';
}

/** Os campos que a leitura guarda de uma entidade; cada código vale o que o tipo da entidade diz. */
interface Fields {
  color: number | null;
  rgb: number | undefined;
  transparency: number | undefined;
  text: string;
  x: number;
  y: number;
  x1: number;
  y1: number;
  r: number;
  scaleX: number;
  scaleY: number;
  widthFactor: number;
  start: number;
  end: number;
  flags: number;
  halign: number;
  bulge: number;
  name: string;
  /** O `30` (o Z do primeiro ponto) ou o `38` da LWPOLYLINE: a elevação do OCS. */
  z: number;
  nx: number;
  ny: number;
  nz: number;
}
const blankFields = (): Fields => ({
  color: null,
  rgb: undefined,
  transparency: undefined,
  text: '',
  x: 0,
  y: 0,
  x1: 0,
  y1: 0,
  r: 0,
  scaleX: 1,
  scaleY: 1,
  widthFactor: 1,
  start: 0,
  end: 0,
  flags: 0,
  halign: 0,
  bulge: 0,
  name: '',
  z: 0,
  nx: 0,
  ny: 0,
  nz: 1,
});

const paintOf = (f: Fields): DxfPaintCodes => ({ color: f.color, ...(f.rgb !== undefined ? { rgb: f.rgb } : {}), ...(f.transparency !== undefined ? { transparency: f.transparency } : {}) });
const normalOf = (f: Fields): { normal?: DxfNormal } => (f.nx === 0 && f.ny === 0 && f.nz === 1 ? {} : { normal: [f.nx, f.ny, f.nz] });

/** Os códigos que só aparecem dentro de um caminho do contorno do HATCH (vértices, arestas, origens). */
const PATH_CODES: ReadonlySet<number> = new Set([10, 20, 11, 21, 12, 22, 13, 23, 40, 41, 42, 50, 51, 72, 73, 74, 93, 94, 95, 96, 97, 330]);

/** Os pedaços de uma SPLINE que a leitura junta (solta ou aresta de HATCH); nós e pesos além do limite guardam um a mais que o possível, o que invalida a curva. */
interface SplineParts {
  degree: number;
  flags: number;
  knots: number[];
  weights: number[];
  controls: [number, number][];
  fit: [number, number][];
  startTangent: [number, number] | null;
  endTangent: [number, number] | null;
}
const blankSpline = (): SplineParts => ({ degree: 0, flags: 0, knots: [], weights: [], controls: [], fit: [], startTangent: null, endTangent: null });
/** Mais nós ou pesos que isto numa spline não cabem em nenhuma curva aceita (pontos de controle até o limite, mais o grau e um). */
const KNOT_LIMIT = DXF_SEGMENT_LIMIT + DXF_SPLINE_MAX_DEGREE + 1;

const splineData = (s: SplineParts, closed: boolean, periodic: boolean, rational: boolean): DxfSplineData => ({
  degree: s.degree,
  closed,
  periodic,
  rational,
  knots: s.knots,
  weights: s.weights,
  controls: s.controls,
  fit: s.fit,
  startTangent: s.startTangent,
  endTangent: s.endTangent,
});

/**
 * O texto de um DXF em entidades. O primeiro par (fora os `999`) tem de ser `0`/`SECTION`; senão `notDxf` (arquivo binário, vazio, lixo, texto qualquer ou entidades sem seção). Depois,
 * HEADER dá as extensões, BLOCKS os blocos com o conteúdo, TABLES os estilos de texto e de cota e ENTITIES as entidades; as outras seções são puladas. `0 EOF` ou o fim do texto encerram. Ver o cabeçalho do arquivo.
 */
export function parseDxf(text: string): DxfParse {
  const reader = new PairReader(text);
  const first = reader.next();
  if (!first || first.code !== 0 || upper(first.value) !== 'SECTION') return { ok: false, failure: { kind: 'notDxf' } };

  const blocks = new Map<string, DxfBlock>();
  const styles = new Map<string, DxfTextStyle>();
  const dimStyles = new Map<string, DxfDimStyle>();
  const entities: DxfEntity[] = [];
  const header: Record<'min' | 'max', { x: number; y: number }> = { min: { x: NaN, y: NaN }, max: { x: NaN, y: NaN } };
  /** As notas da leitura do que está sendo lido: as do ENTITIES e do resto do arquivo, ou as de um bloco (trocadas enquanto o bloco é lido). */
  let notes = new Map<string, DxfNote>();
  /** Para onde `add` põe as entidades: o ENTITIES ou o bloco em leitura. */
  let target: DxfEntity[] = entities;
  const unreadTypes = new Set<string>();
  let drawable = 0;
  let points = 0;
  let characters = 0;
  let textSize: number | null = null;
  let dimAsz: number | null = null;
  let dimScale: number | null = null;
  let version = 0;
  let codepageName = '';
  let eof = false;
  let failure: DxfFailure | null = null;

  const note = (kind: DxfNote['kind'], type: string): void => {
    const key = `${kind}|${type}`;
    const old = notes.get(key);
    notes.set(key, old ? { ...old, count: old.count + 1 } : ({ kind, type, count: 1 } as DxfNote));
  };
  const noteUnread = (name: string): void => {
    let type = upper(name);
    if (!/^[A-Z0-9_*$]{1,32}$/.test(type)) type = '?';
    if (!unreadTypes.has(type)) {
      if (unreadTypes.size >= DXF_NOTE_TYPE_LIMIT) type = 'other';
      else unreadTypes.add(type);
    }
    note('unread', type);
  };

  /** Os pares do corpo da entidade até o próximo `0` (que fica na fila). `visit` devolve false quando o valor é malformado: a leitura pára e o corpo acaba. */
  const body = (visit: (p: Pair) => boolean): boolean => {
    for (let p = reader.peek(); p && p.code !== 0; p = reader.peek()) {
      reader.next();
      if (!visit(p)) {
        reader.stop();
        return false;
      }
    }
    return true;
  };
  /** Código numérico: guarda `set(n)`; valor que não é número finito acaba a leitura. */
  const num = (p: Pair, set: (n: number) => void): boolean => {
    const n = numberOf(p.value);
    if (n === null) return false;
    set(n);
    return true;
  };
  /** Reserva um lugar entre as entidades lidas (o ATTRIB também conta); false = passou do limite e a recusa `entities` já está marcada. */
  const reserve = (): boolean => {
    if (++drawable <= DXF_ENTITY_LIMIT) return true;
    failure ??= { kind: 'entities' };
    return false;
  };
  const add = (entity: DxfEntity): void => {
    if (reserve()) target.push(entity);
  };
  /** Conta um ponto (vértice, aresta, controle, ajuste); passou do limite, a leitura acaba na hora com a recusa. */
  const count = (): boolean => {
    if (++points <= DXF_SEGMENT_LIMIT) return true;
    failure ??= { kind: 'segments' };
    return false;
  };
  /** O índice, a cor verdadeira e a transparência, em toda entidade que desenha; null = o código não é deles. */
  const paintCode = (f: Fields, p: Pair): boolean | null => {
    switch (p.code) {
      case 62:
        return num(p, (n) => (f.color = n));
      case 420:
        return num(p, (n) => (f.rgb = Math.trunc(n) & 0xffffff));
      case 440:
        return num(p, (n) => (f.transparency = Math.trunc(n)));
      default:
        return null;
    }
  };
  /** A extrusão `210/220/230`; null = o código não é dela. */
  const normalCode = (f: Fields, p: Pair): boolean | null => {
    switch (p.code) {
      case 210:
        return num(p, (n) => (f.nx = n));
      case 220:
        return num(p, (n) => (f.ny = n));
      case 230:
        return num(p, (n) => (f.nz = n));
      default:
        return null;
    }
  };
  /** Os códigos comuns às entidades que desenham: o 62, o 420, o 440 e o ponto 10/20 e 11/21. */
  const common = (f: Fields, p: Pair): boolean => {
    const paint = paintCode(f, p);
    if (paint !== null) return paint;
    switch (p.code) {
      case 10:
        return num(p, (n) => (f.x = n));
      case 20:
        return num(p, (n) => (f.y = n));
      case 11:
        return num(p, (n) => (f.x1 = n));
      case 21:
        return num(p, (n) => (f.y1 = n));
      case 40:
        return num(p, (n) => (f.r = n));
      case 50:
        return num(p, (n) => (f.start = n));
      case 51:
        return num(p, (n) => (f.end = n));
      default:
        return true;
    }
  };

  const polyline = (): void => {
    const f = blankFields();
    let bad = !body((p) => {
      switch (p.code) {
        case 70:
          return num(p, (n) => (f.flags = n));
        case 40:
          return num(p, (n) => (f.r = n));
        default:
          return paintCode(f, p) ?? true;
      }
    });
    const list: DxfVertex[] = [];
    while (!bad && !failure) {
      const q = reader.peek();
      if (!q || q.code !== 0) break;
      const kind = upper(q.value);
      if (kind === 'VERTEX') {
        reader.next();
        if (!count()) break;
        const v = blankFields();
        bad = !body((p) => (p.code === 10 ? num(p, (n) => (v.x = n)) : p.code === 20 ? num(p, (n) => (v.y = n)) : p.code === 42 ? num(p, (n) => (v.bulge = n)) : true));
        if (!bad) list.push({ x: v.x, y: v.y, bulge: v.bulge });
      } else if (kind === 'SEQEND') {
        reader.next();
        body(() => true);
        break;
      } else break;
    }
    if (bad || failure) return;
    // Malha (16) e polyface (64) não desenham; a 3D (8) desenha como 2D.
    if ((f.flags & 16) !== 0 || (f.flags & 64) !== 0) {
      note('mesh', 'POLYLINE');
      return;
    }
    add({ kind: 'polyline', ...paintOf(f), closed: (f.flags & 1) !== 0, width: f.r, vertices: list });
  };

  const lwpolyline = (): void => {
    const f = blankFields();
    const list: { x: number; y: number; bulge: number }[] = [];
    const ok = body((p) => {
      switch (p.code) {
        case 70:
          return num(p, (n) => (f.flags = n));
        case 43:
          return num(p, (n) => (f.r = n));
        case 38:
          return num(p, (n) => (f.z = n));
        case 10:
          return num(p, (n) => count() && list.push({ x: n, y: 0, bulge: 0 })) && !failure;
        case 20:
          return num(p, (n) => {
            if (list.length > 0) list[list.length - 1]!.y = n;
          });
        case 42:
          return num(p, (n) => {
            if (list.length > 0) list[list.length - 1]!.bulge = n;
          });
        // A largura de cada vértice é lida (um valor malformado ainda pára a leitura) e não vale.
        case 40:
        case 41:
          return num(p, () => undefined);
        default:
          return paintCode(f, p) ?? normalCode(f, p) ?? true;
      }
    });
    if (ok && !failure) add({ kind: 'lwpolyline', ...paintOf(f), closed: (f.flags & 1) !== 0, width: f.r, elevation: f.z, ...normalOf(f), vertices: list });
  };

  const ellipse = (): void => {
    const f = blankFields();
    f.end = 2 * Math.PI;
    const ok = body((p) => {
      switch (p.code) {
        case 41:
          return num(p, (n) => (f.start = n));
        case 42:
          return num(p, (n) => (f.end = n));
        default:
          return normalCode(f, p) ?? common(f, p);
      }
    });
    if (ok) add({ kind: 'ellipse', ...paintOf(f), center: [f.x, f.y], major: [f.x1, f.y1], ratio: f.r, start: f.start, end: f.end, ...normalOf(f) });
  };

  const solid = (): void => {
    const f = blankFields();
    const corners: [number, number][] = [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ];
    let fourth = false;
    const ok = body((p) => {
      switch (p.code) {
        case 10:
          return num(p, (n) => (corners[0]![0] = n));
        case 20:
          return num(p, (n) => (corners[0]![1] = n));
        case 11:
          return num(p, (n) => (corners[1]![0] = n));
        case 21:
          return num(p, (n) => (corners[1]![1] = n));
        case 12:
          return num(p, (n) => (corners[2]![0] = n));
        case 22:
          return num(p, (n) => (corners[2]![1] = n));
        case 13:
          fourth = true;
          return num(p, (n) => (corners[3]![0] = n));
        case 23:
          fourth = true;
          return num(p, (n) => (corners[3]![1] = n));
        case 30:
          return num(p, (n) => (f.z = n));
        default:
          return paintCode(f, p) ?? normalCode(f, p) ?? true;
      }
    });
    if (!ok) return;
    // Sem o quarto canto, o terceiro vale por ele: o triângulo.
    if (!fourth) corners[3] = [corners[2]![0], corners[2]![1]];
    add({ kind: 'solid', ...paintOf(f), corners: [corners[0]!, corners[1]!, corners[2]!, corners[3]!], elevation: f.z, ...normalOf(f) });
  };

  /**
   * Um código de SPLINE (solta ou de aresta de HATCH); false = valor malformado. Nós e pesos além do limite guardam um a mais que o possível e param. O peso é o `41` na SPLINE
   * solta e o `42` (depois do ponto de controle) na aresta do HATCH; na solta o `42`, o `43` e o `44` são as tolerâncias que o AutoCAD grava antes dos nós: lidas e descartadas.
   */
  const splineCode = (s: SplineParts, p: Pair, hatchEdge = false): boolean => {
    switch (p.code) {
      case 70:
        return num(p, (n) => (s.flags = n));
      case 71:
      case 94:
        return num(p, (n) => (s.degree = Math.trunc(n)));
      case 40:
        return num(p, (n) => {
          if (s.knots.length <= KNOT_LIMIT) s.knots.push(n);
        });
      case 41:
      case 42:
      case 43:
      case 44:
        return num(p, (n) => {
          if (p.code === (hatchEdge ? 42 : 41) && s.weights.length <= KNOT_LIMIT) s.weights.push(n);
        });
      case 10:
        return num(p, (n) => count() && s.controls.push([n, 0])) && !failure;
      case 20:
        return num(p, (n) => {
          if (s.controls.length > 0) s.controls[s.controls.length - 1]![1] = n;
        });
      case 11:
        return num(p, (n) => count() && s.fit.push([n, 0])) && !failure;
      case 21:
        return num(p, (n) => {
          if (s.fit.length > 0) s.fit[s.fit.length - 1]![1] = n;
        });
      case 12:
        return num(p, (n) => (s.startTangent = [n, s.startTangent?.[1] ?? 0]));
      case 22:
        return num(p, (n) => (s.startTangent = [s.startTangent?.[0] ?? 0, n]));
      case 13:
        return num(p, (n) => (s.endTangent = [n, s.endTangent?.[1] ?? 0]));
      case 23:
        return num(p, (n) => (s.endTangent = [s.endTangent?.[0] ?? 0, n]));
      default:
        return true;
    }
  };

  const spline = (): void => {
    const f = blankFields();
    const s = blankSpline();
    const ok = body((p) => paintCode(f, p) ?? splineCode(s, p));
    if (ok && !failure) add({ kind: 'spline', ...paintOf(f), spline: splineData(s, (s.flags & 1) !== 0, (s.flags & 2) !== 0, (s.flags & 4) !== 0) });
  };

  /**
   * O HATCH: o cabeçalho, os caminhos do contorno (a mesma `92` muda de sentido entre a polilinha e as arestas, e o `97` e o `73` entre a aresta e o caminho, por isso a leitura é
   * por estados) e o fim (estilo e gradiente; o padrão e as sementes são pulados). As contagens declaradas (`91`, `93`, `95`, `96`, `97`) não reservam nada: o que vale é o que chega, e
   * o que não bate com elas tira a entidade com a nota `hatchBoundary`. O padrão de linhas nem lê os caminhos.
   */
  const hatch = (): void => {
    const f = blankFields();
    let solid = true;
    let declared = -1;
    /** Valor malformado: a leitura toda pára, como em qualquer entidade. */
    let malformed = false;
    for (let p = reader.peek(); p && p.code !== 0 && p.code !== 91; p = reader.peek()) {
      reader.next();
      const ok = p.code === 70 ? num(p, (n) => (solid = n !== 0)) : p.code === 30 ? num(p, (n) => (f.z = n)) : (paintCode(f, p) ?? normalCode(f, p) ?? true);
      if (!ok) {
        reader.stop();
        return;
      }
    }
    const head = reader.peek();
    if (head && head.code === 91) {
      reader.next();
      const n = numberOf(head.value);
      if (n === null) {
        reader.stop();
        return;
      }
      declared = Math.trunc(n);
    }
    if (!solid) {
      if (!body(() => true)) return;
      note('hatchPattern', 'HATCH');
      return;
    }

    const loops: DxfHatchLoop[] = [];
    /** A contagem `97` de origens do caminho já lida dentro de uma aresta de spline (o caminho só confere as alças); -1 = ainda não lida. */
    let sources = -1;
    /** O inteiro do valor; null = malformado (a leitura pára). */
    const integer = (p: Pair): number | null => {
      const n = numberOf(p.value);
      if (n === null) malformed = true;
      return n === null ? null : Math.trunc(n);
    };
    const expect = (code: number): Pair | null => {
      const q = reader.peek();
      if (!q || q.code !== code) return null;
      reader.next();
      return q;
    };

    /** Uma aresta; null = a estrutura não bate (ou o valor é malformado: `malformed`). */
    const edge = (): DxfHatchEdge | null => {
      const head72 = expect(72);
      if (!head72) return null;
      const type = integer(head72);
      if (type === null) return null;
      const v: Record<number, number> = {};
      const read = (allowed: readonly number[]): boolean => {
        for (let q = reader.peek(); q && allowed.includes(q.code); q = reader.peek()) {
          reader.next();
          const n = numberOf(q.value);
          if (n === null) return (malformed = true), false;
          v[q.code] = n;
        }
        return true;
      };
      const at = (x: number, y: number): Point => [v[x] ?? 0, v[y] ?? 0];
      if (type === 1) {
        if (!read([10, 20, 11, 21]) || !count()) return null;
        return { kind: 'line', a: at(10, 20), b: at(11, 21) };
      }
      if (type === 2) {
        if (!read([10, 20, 40, 50, 51, 73]) || !count()) return null;
        return { kind: 'arc', center: at(10, 20), radius: v[40] ?? 0, start: v[50] ?? 0, end: v[51] ?? 360, ccw: (v[73] ?? 1) !== 0 };
      }
      if (type === 3) {
        if (!read([10, 20, 11, 21, 40, 50, 51, 73]) || !count()) return null;
        return { kind: 'ellipse', center: at(10, 20), major: at(11, 21), ratio: v[40] ?? 0, start: v[50] ?? 0, end: v[51] ?? 360, ccw: (v[73] ?? 1) !== 0 };
      }
      if (type !== 4 || !count()) return null;
      // Spline: os códigos 94 a 96 abrem; os nós, os controles (com o peso `42` de cada um) e os ajustes vêm na ordem. O `97` de dentro da aresta (pontos de ajuste) e o do caminho
      // (origens) são o mesmo código: quando vêm `330` depois dele, é o do caminho.
      const s = blankSpline();
      let periodic = false;
      let rational = false;
      let fitRead = false;
      for (let q = reader.peek(); q; q = reader.peek()) {
        if (q.code === 97) {
          if (fitRead) break;
          reader.next();
          const n = integer(q);
          if (n === null) return null;
          const after = reader.peek();
          if (n > 0 && after && after.code === 330) {
            sources = n;
            break;
          }
          fitRead = true;
          continue;
        }
        if (![73, 74, 94, 95, 96, 40, 10, 20, 42, 11, 21, 12, 22, 13, 23].includes(q.code)) break;
        reader.next();
        if (q.code === 73 || q.code === 74) {
          const n = integer(q);
          if (n === null) return null;
          if (q.code === 73) rational = n !== 0;
          else periodic = n !== 0;
        } else if (q.code === 95 || q.code === 96) {
          // As contagens de nós e de controles só conferem que o valor é número: o que vale é o que chega.
          if (integer(q) === null) return null;
        } else if (!splineCode(s, q, true)) return (malformed = true), null;
      }
      if (failure) return null;
      return { kind: 'spline', spline: splineData(s, false, periodic, rational) };
    };

    /** Um caminho; false = a estrutura não bate ou o valor é malformado. */
    const path = (): boolean => {
      const flags92 = expect(92);
      if (!flags92) return false;
      const flags = integer(flags92);
      if (flags === null) return false;
      sources = -1;
      if ((flags & 2) !== 0) {
        let hasBulge = false;
        let closed = false;
        for (let q = reader.peek(); q && (q.code === 72 || q.code === 73); q = reader.peek()) {
          reader.next();
          const n = integer(q);
          if (n === null) return false;
          if (q.code === 72) hasBulge = n !== 0;
          else closed = n !== 0;
        }
        const head93 = expect(93);
        if (!head93) return false;
        const total = integer(head93);
        if (total === null) return false;
        const vertices: DxfVertex[] = [];
        for (let i = 0; i < total; i++) {
          const px = expect(10);
          const py = px ? expect(20) : null;
          if (!px || !py) return false;
          const x = numberOf(px.value);
          const y = numberOf(py.value);
          if (x === null || y === null) return (malformed = true), false;
          let bulge = 0;
          const pb = hasBulge ? expect(42) : null;
          if (pb) {
            const b = numberOf(pb.value);
            if (b === null) return (malformed = true), false;
            bulge = b;
          }
          if (!count()) return false;
          vertices.push({ x, y, bulge });
        }
        loops.push({ kind: 'polyline', closed, vertices });
      } else {
        const head93 = expect(93);
        if (!head93) return false;
        const total = integer(head93);
        if (total === null) return false;
        const edges: DxfHatchEdge[] = [];
        for (let i = 0; i < total; i++) {
          const e = edge();
          if (!e) return false;
          edges.push(e);
        }
        loops.push({ kind: 'edges', edges });
      }
      // As origens do contorno associativo (`97` e as alças `330`): só conferidas, a geometria é a gravada no próprio HATCH.
      if (sources < 0) {
        const head97 = expect(97);
        if (head97) {
          const n = integer(head97);
          if (n === null) return false;
          sources = n;
        }
      }
      if (sources > 0) {
        let seen = 0;
        while (expect(330)) seen++;
        if (seen !== sources) return false;
      }
      return true;
    };

    let bad = declared < 0;
    for (let i = 0; !bad && i < declared; i++) bad = !path();
    // Depois do último caminho só vem o fim; um código de vértice ou de aresta ali é dado a mais do que as contagens declararam.
    const after = reader.peek();
    if (!bad && after && after.code !== 0 && PATH_CODES.has(after.code)) bad = true;
    if (malformed || failure) {
      reader.stop();
      return;
    }
    // O fim: o estilo (`75`) e o gradiente (`450`); o resto (padrão, sementes) é pulado.
    let style = 0;
    let gradient = false;
    const tail = body((p) => (p.code === 75 ? num(p, (n) => (style = n)) : p.code === 450 ? num(p, (n) => (gradient = n === 1)) : (paintCode(f, p) ?? true)));
    if (!tail) return;
    if (bad || loops.length === 0) note('hatchBoundary', 'HATCH');
    else if (gradient) note('hatchGradient', 'HATCH');
    else add({ kind: 'hatch', ...paintOf(f), style: style === 1 ? 1 : style === 2 ? 2 : 0, elevation: f.z, ...normalOf(f), loops });
  };

  /** Soma os caracteres crus de um TEXT ou MTEXT ao total; false = passou do limite (a recusa `characters` já está marcada). */
  const countCharacters = (length: number): boolean => {
    characters += length;
    if (characters <= DXF_TEXT_CHARACTER_LIMIT) return true;
    failure = { kind: 'characters' };
    return false;
  };

  /**
   * Os campos de um TEXT ou de um ATTRIB (o mesmo formato). No ATTRIB a vertical é o `74` (o `73` é o comprimento do campo), o `70` bit 1 é invisível e o `101` (objeto embutido, o ATTRIB de várias
   * linhas) abre códigos que são de outra entidade: o que vem depois dele não vale. null = valor malformado ou além do limite de letras (a recusa já está marcada).
   */
  const textFields = (attrib: boolean): DxfAttrib | null => {
    const f = blankFields();
    let style = '';
    let valign = 0;
    let oblique = 0;
    let alignSeen = false;
    let invisible = false;
    let multiline = false;
    const ok = body((q) => {
      if (multiline) return true;
      switch (q.code) {
        case 1:
          f.text = q.value;
          return true;
        case 7:
          style = q.value;
          return true;
        case 41:
          return num(q, (n) => (f.widthFactor = n));
        case 51:
          return num(q, (n) => (oblique = n));
        case 70:
          return attrib ? num(q, (n) => (invisible = (Math.trunc(n) & 1) !== 0)) : true;
        case 71:
          return num(q, (n) => (f.flags = Math.trunc(n)));
        case 72:
          return num(q, (n) => (f.halign = n));
        case 73:
          return attrib ? true : num(q, (n) => (valign = n));
        case 74:
          return attrib ? num(q, (n) => (valign = n)) : true;
        case 101:
          if (attrib) multiline = true;
          return true;
        case 11:
        case 21:
          alignSeen = true;
          return common(f, q);
        default:
          return normalCode(f, q) ?? common(f, q);
      }
    });
    if (!ok || !countCharacters(f.text.length)) return null;
    return {
      ...paintOf(f),
      text: f.text,
      style,
      height: f.r,
      insert: [f.x, f.y],
      align: alignSeen ? [f.x1, f.y1] : null,
      halign: f.halign,
      valign,
      rotation: f.start,
      widthFactor: f.widthFactor,
      oblique,
      flags: f.flags,
      ...normalOf(f),
      invisible,
      multiline,
    };
  };

  const textEntity = (): void => {
    const fields = textFields(false);
    if (!fields) return;
    // O TEXT não tem as marcas do ATTRIB.
    const { invisible: _invisible, multiline: _multiline, ...text } = fields;
    add({ kind: 'text', ...text });
  };

  const mtextEntity = (): void => {
    const f = blankFields();
    const chunks: string[] = [];
    let tail = '';
    let style = '';
    let width = 0;
    let lineSpacing = 1;
    let attachment = 1;
    let directionSeen = false;
    let drawingDirection = 1;
    let rotation = 0;
    let columns = false;
    let background = false;
    /** Depois do `75` o `50` é a altura de uma coluna, não o giro; depois do `101` só o `71` (tipo de coluna) conta. */
    let columnHeights = false;
    let embedded = false;
    const ok = body((q) => {
      if (embedded) return q.code === 71 ? num(q, (n) => void (n !== 0 && (columns = true))) : true;
      switch (q.code) {
        case 101:
          embedded = true;
          return true;
        case 1:
          tail = q.value;
          return true;
        case 3:
          chunks.push(q.value);
          return true;
        case 7:
          style = q.value;
          return true;
        case 41:
          return num(q, (n) => (width = n));
        case 44:
          return num(q, (n) => (lineSpacing = n));
        case 71:
          return num(q, (n) => (attachment = Math.trunc(n)));
        case 72:
          return num(q, (n) => (drawingDirection = Math.trunc(n)));
        case 75:
          columnHeights = true;
          return num(q, (n) => void (n !== 0 && (columns = true)));
        case 90:
          return num(q, (n) => (background = (Math.trunc(n) & 19) !== 0));
        case 50:
          return num(q, (n) => void (!columnHeights && (rotation = n)));
        case 11:
        case 21:
          directionSeen = true;
          return common(f, q);
        default:
          return normalCode(f, q) ?? common(f, q);
      }
    });
    const content = chunks.join('') + tail;
    if (!ok || !countCharacters(content.length)) return;
    add({
      kind: 'mtext',
      ...paintOf(f),
      text: content,
      style,
      height: f.r,
      insert: [f.x, f.y],
      width,
      lineSpacing,
      attachment,
      direction: directionSeen ? [f.x1, f.y1] : null,
      rotation,
      drawingDirection,
      columns,
      background,
      ...normalOf(f),
    });
  };

  /** Um `0 STYLE` da tabela STYLE (o corpo até o próximo `0`); valor malformado fica de fora sem parar a leitura, o estilo de forma (`70` bit 1) e o sem nome não entram. */
  const textStyle = (): void => {
    let name = '';
    let flags = 0;
    let font = '';
    let height = 0;
    let widthFactor = 1;
    let oblique = 0;
    let app = '';
    let family = '';
    let xdata = 0;
    body((q) => {
      switch (q.code) {
        case 2:
          name = q.value;
          break;
        case 3:
          font = q.value;
          break;
        case 70:
          flags = numberOf(q.value) ?? 0;
          break;
        case 40:
          height = numberOf(q.value) ?? 0;
          break;
        case 41:
          widthFactor = numberOf(q.value) ?? 1;
          break;
        case 50:
          oblique = numberOf(q.value) ?? 0;
          break;
        case 1001:
          app = upper(q.value);
          break;
        case 1000:
          if (app === 'ACAD') family = q.value;
          break;
        case 1071:
          if (app === 'ACAD') xdata = numberOf(q.value) ?? 0;
          break;
      }
      return true;
    });
    const key = upper(name);
    if (key === '' || (Math.trunc(flags) & 1) !== 0) return;
    const bits = Math.trunc(xdata);
    styles.set(key, {
      // O caminho do `3` perde o começo (o nome do arquivo é o fim dele); a família perde o fim.
      font: font.trim().slice(-DXF_FONT_NAME_LIMIT),
      family: family.trim().slice(0, DXF_FONT_NAME_LIMIT),
      bold: (bits & 0x2000000) !== 0,
      italic: (bits & 0x1000000) !== 0,
      height: height > 0 ? height : 0,
      widthFactor: widthFactor > 0 ? widthFactor : 1,
      oblique,
      vertical: (Math.trunc(flags) & 4) !== 0,
    });
  };

  /** O inteiro de 1 em diante de um valor (truncado); o que é menor que 1 vale 1. */
  const countOf = (n: number): number => Math.max(1, Math.trunc(n));

  /** O INSERT (e o MINSERT, que é o mesmo com `70`, `71`, `44` e `45`) com os ATTRIB que vêm depois dele e o SEQEND que os fecha. */
  const insertEntity = (): void => {
    const f = blankFields();
    let columns = 1;
    let rows = 1;
    let columnSpacing = 0;
    let rowSpacing = 0;
    const ok = body((p) => {
      switch (p.code) {
        case 2:
          f.name = p.value;
          return true;
        case 10:
          return num(p, (n) => (f.x = n));
        case 20:
          return num(p, (n) => (f.y = n));
        case 41:
          return num(p, (n) => (f.scaleX = n));
        case 42:
          return num(p, (n) => (f.scaleY = n));
        case 50:
          return num(p, (n) => (f.start = n));
        case 70:
          return num(p, (n) => (columns = countOf(n)));
        case 71:
          return num(p, (n) => (rows = countOf(n)));
        case 44:
          return num(p, (n) => (columnSpacing = n));
        case 45:
          return num(p, (n) => (rowSpacing = n));
        default:
          return paintCode(f, p) ?? normalCode(f, p) ?? true;
      }
    });
    if (!ok || failure) return;
    const attribs: DxfAttrib[] = [];
    for (let q = reader.peek(); q && q.code === 0 && upper(q.value) === 'ATTRIB'; q = reader.peek()) {
      reader.next();
      if (!reserve()) return;
      const attrib = textFields(true);
      if (!attrib) return;
      attribs.push(attrib);
    }
    const end = reader.peek();
    if (end && end.code === 0 && upper(end.value) === 'SEQEND') {
      reader.next();
      if (!body(() => true)) return;
    }
    add({ kind: 'insert', ...paintOf(f), block: f.name, insert: [f.x, f.y], scale: [f.scaleX, f.scaleY], rotation: f.start, ...normalOf(f), columns, rows, columnSpacing, rowSpacing, attribs });
  };

  /** DIMENSION, ARC_DIMENSION e LARGE_RADIAL_DIMENSION: o que se desenha é o bloco anônimo do `2`, deslocado pelo `12`/`22`. */
  const dimensionEntity = (type: 'DIMENSION' | 'ARC_DIMENSION' | 'LARGE_RADIAL_DIMENSION'): void => {
    const f = blankFields();
    let block = '';
    let offset: Point = [0, 0];
    const ok = body((p) => {
      switch (p.code) {
        case 2:
          block = p.value;
          return true;
        case 12:
          return num(p, (n) => (offset = [n, offset[1]]));
        case 22:
          return num(p, (n) => (offset = [offset[0], n]));
        default:
          return paintCode(f, p) ?? true;
      }
    });
    if (ok) add({ kind: 'dimension', type, ...paintOf(f), block, offset });
  };

  /** O LEADER: os vértices (`10`/`20` repetidos), o caminho (`72`), a seta (`71`) e o estilo de cota (`3`). Os vértices contam no limite de pontos. */
  const leaderEntity = (): void => {
    const f = blankFields();
    const vertices: [number, number][] = [];
    let spline = false;
    let arrow = false;
    let dimstyle = '';
    const ok = body((p) => {
      switch (p.code) {
        case 3:
          dimstyle = p.value;
          return true;
        case 71:
          return num(p, (n) => (arrow = n === 1));
        case 72:
          return num(p, (n) => (spline = n === 1));
        case 10:
          return num(p, (n) => count() && vertices.push([n, 0])) && !failure;
        case 20:
          return num(p, (n) => {
            if (vertices.length > 0) vertices[vertices.length - 1]![1] = n;
          });
        default:
          return paintCode(f, p) ?? normalCode(f, p) ?? true;
      }
    });
    if (ok && !failure) add({ kind: 'leader', ...paintOf(f), vertices, spline, arrow, dimstyle, ...normalOf(f) });
  };

  /**
   * As entidades até o fim da lista: `ENDSEC` ou `EOF` (no ENTITIES, que os consome) ou `ENDBLK` (num bloco, que o consome; o `ENDSEC`, o `EOF` e o `BLOCK` do bloco seguinte ficam na fila para quem
   * lê a seção). No bloco o ATTDEF é o molde dos atributos e não desenha, sem nota.
   */
  const readEntities = (inBlock: boolean): void => {
    let p = reader.next();
    while (p && !failure) {
      if (p.code === 0) {
        const kind = upper(p.value);
        if (kind === 'ENDSEC' || kind === 'EOF') {
          if (inBlock) reader.unread(p);
          else if (kind === 'EOF') eof = true;
          return;
        }
        if (inBlock && kind === 'ENDBLK') {
          body(() => true);
          return;
        }
        if (inBlock && kind === 'BLOCK') {
          reader.unread(p);
          return;
        }
        if (kind === 'LINE' || kind === 'CIRCLE' || kind === 'ARC') {
          const f = blankFields();
          if (body((q) => common(f, q))) {
            if (kind === 'LINE') add({ kind: 'line', ...paintOf(f), a: [f.x, f.y], b: [f.x1, f.y1] });
            else if (kind === 'CIRCLE') add({ kind: 'circle', ...paintOf(f), center: [f.x, f.y], radius: f.r });
            else add({ kind: 'arc', ...paintOf(f), center: [f.x, f.y], radius: f.r, start: f.start, end: f.end });
          }
        } else if (kind === 'TEXT') {
          textEntity();
        } else if (kind === 'MTEXT') {
          mtextEntity();
        } else if (kind === 'POLYLINE') {
          polyline();
        } else if (kind === 'LWPOLYLINE') {
          lwpolyline();
        } else if (kind === 'ELLIPSE') {
          ellipse();
        } else if (kind === 'SPLINE') {
          spline();
        } else if (kind === 'SOLID') {
          solid();
        } else if (kind === 'HATCH') {
          hatch();
        } else if (kind === 'INSERT') {
          insertEntity();
        } else if (kind === 'DIMENSION' || kind === 'ARC_DIMENSION' || kind === 'LARGE_RADIAL_DIMENSION') {
          dimensionEntity(kind);
        } else if (kind === 'LEADER') {
          leaderEntity();
        } else {
          // O SEQEND solto (o de um INSERT sem ATTRIB que o consumiu) fecha uma sequência, não é uma entidade; o ATTDEF de dentro do bloco é o molde.
          if (kind !== 'SEQEND' && !(inBlock && kind === 'ATTDEF')) noteUnread(p.value);
          body(() => true);
        }
      }
      p = reader.next();
    }
  };

  /** Pula o corpo de um bloco sem ler nada (de layout ou externo), até o `ENDBLK`; o `ENDSEC`, o `EOF` e o `BLOCK` seguinte ficam na fila. */
  const skipBlock = (): void => {
    for (let p = reader.next(); p; p = reader.next()) {
      if (p.code !== 0) continue;
      const kind = upper(p.value);
      if (kind === 'ENDBLK') {
        body(() => true);
        return;
      }
      if (kind === 'BLOCK' || kind === 'ENDSEC' || kind === 'EOF') {
        reader.unread(p);
        return;
      }
    }
  };

  /**
   * Um `0 BLOCK`: o cabeçalho (`2` nome, `70` marcas, `10`/`20` ponto base) e o conteúdo, lido como o ENTITIES mas guardado no bloco, com as notas da leitura dele à parte. O bloco de layout não é guardado e
   * o externo (`70` bit 4 ou 8) fica sem conteúdo. Nome repetido: o último vence.
   */
  const readBlock = (): void => {
    let name = '';
    let flags = 0;
    let base: Point = [0, 0];
    const ok = body((p) => {
      switch (p.code) {
        case 2:
          name = p.value;
          return true;
        case 70:
          return num(p, (n) => (flags = Math.trunc(n)));
        case 10:
          return num(p, (n) => (base = [n, base[1]]));
        case 20:
          return num(p, (n) => (base = [base[0], n]));
        default:
          return true;
      }
    });
    if (!ok) return;
    const xref = (flags & 12) !== 0;
    if (isLayoutBlock(name)) {
      skipBlock();
      return;
    }
    const key = upper(name);
    if (xref) {
      skipBlock();
      blocks.set(key, { name, base, xref: true, entities: [], notes: [] });
      return;
    }
    const content: DxfEntity[] = [];
    const [outerTarget, outerNotes] = [target, notes];
    target = content;
    notes = new Map();
    readEntities(true);
    const found = [...notes.values()];
    [target, notes] = [outerTarget, outerNotes];
    if (!failure) blocks.set(key, { name, base, xref: false, entities: content, notes: found });
  };

  /** A seção BLOCKS: cada `0 BLOCK` até o `ENDSEC`. */
  const readBlocks = (): void => {
    for (let p = reader.next(); p && !failure; p = reader.next()) {
      if (p.code !== 0) continue;
      const kind = upper(p.value);
      if (kind === 'ENDSEC') return;
      if (kind === 'EOF') {
        eof = true;
        return;
      }
      if (kind === 'BLOCK') readBlock();
    }
  };

  /** Um `0 DIMSTYLE` da tabela DIMSTYLE: o nome (`2`), a escala geral (`40`) e o tamanho da seta (`41`); o que falta vale o padrão do formato (1 e 0,18). */
  const dimStyle = (): void => {
    let name = '';
    let scale = 1;
    let size = 0.18;
    body((q) => {
      switch (q.code) {
        case 2:
          name = q.value;
          break;
        case 40:
          scale = numberOf(q.value) ?? scale;
          break;
        case 41:
          size = numberOf(q.value) ?? size;
          break;
      }
      return true;
    });
    const key = upper(name);
    if (key !== '') dimStyles.set(key, { arrowSize: size, scale });
  };

  /** A seção TABLES: só as tabelas STYLE e DIMSTYLE são lidas. */
  const readTables = (): void => {
    let table = '';
    let expectName = false;
    for (let p = reader.next(); p; p = reader.next()) {
      if (p.code !== 0) {
        if (expectName && p.code === 2) {
          table = upper(p.value);
          expectName = false;
        }
        continue;
      }
      const kind = upper(p.value);
      expectName = false;
      if (kind === 'ENDSEC') return;
      if (kind === 'EOF') {
        eof = true;
        return;
      }
      if (kind === 'TABLE') {
        table = '';
        expectName = true;
      } else if (kind === 'ENDTAB') table = '';
      else if (kind === 'STYLE' && table === 'STYLE') textStyle();
      else if (kind === 'DIMSTYLE' && table === 'DIMSTYLE') dimStyle();
    }
  };

  const readSection = (name: string): void => {
    if (name === 'ENTITIES') {
      readEntities(false);
      return;
    }
    if (name === 'TABLES') {
      readTables();
      return;
    }
    if (name === 'BLOCKS') {
      readBlocks();
      return;
    }
    let hereName = '';
    for (let p = reader.next(); p; p = reader.next()) {
      if (p.code === 0) {
        const kind = upper(p.value);
        if (kind === 'ENDSEC') return;
        if (kind === 'EOF') {
          eof = true;
          return;
        }
        // Os campos (FIELD) guardam o valor que o programa de origem calculou: só são contados.
        if (name === 'OBJECTS' && kind === 'FIELD') note('textField', 'FIELD');
        continue;
      }
      if (name === 'HEADER') {
        if (p.code === 9) hereName = upper(p.value);
        else if ((hereName === '$EXTMIN' || hereName === '$EXTMAX') && (p.code === 10 || p.code === 20)) {
          const target = hereName === '$EXTMIN' ? header.min : header.max;
          const n = numberOf(p.value);
          if (p.code === 10) target.x = n ?? NaN;
          else target.y = n ?? NaN;
        } else if (hereName === '$TEXTSIZE' && p.code === 40) {
          const n = numberOf(p.value);
          textSize = n !== null && n > 0 ? n : null;
        } else if (hereName === '$DIMASZ' && p.code === 40) {
          dimAsz = numberOf(p.value);
        } else if (hereName === '$DIMSCALE' && p.code === 40) {
          dimScale = numberOf(p.value);
        } else if (hereName === '$ACADVER' && p.code === 1) {
          const m = /^AC(\d{4})$/.exec(upper(p.value));
          version = m ? Number(m[1]) : 0;
        } else if (hereName === '$DWGCODEPAGE' && p.code === 3) codepageName = upper(p.value);
      }
    }
  };

  // As seções podem vir em qualquer ordem: quem usa os blocos (o INSERT, a cota) só os procura depois da leitura toda.
  let current: Pair | null = first;
  while (current && !eof && !failure) {
    if (current.code === 0) {
      const kind = upper(current.value);
      if (kind === 'EOF') break;
      if (kind === 'SECTION') {
        const name = reader.next();
        if (!name) break;
        if (name.code === 0) {
          current = name;
          continue;
        }
        readSection(name.code === 2 ? upper(name.value) : '');
      }
    }
    current = reader.next();
  }
  if (failure) return { ok: false, failure };

  const { min, max } = header;
  const finite = [min.x, min.y, max.x, max.y].every(Number.isFinite);
  const valid = finite && min.x <= max.x && min.y <= max.y && (max.x - min.x > 0 || max.y - min.y > 0);
  const label = encodingLabel(version, codepageName);
  return {
    ok: true,
    parsed: {
      extents: valid ? { minX: min.x, minY: min.y, maxX: max.x, maxY: max.y } : null,
      entities,
      notes: [...notes.values()],
      styles,
      textSize,
      codepage: label === 'utf-8' ? 'windows-1252' : label,
      blocks,
      dimStyles,
      dimDefaults: { arrowSize: dimAsz ?? 2.5, scale: dimScale ?? 1 },
    },
  };
}
