// Registros dos elementos de um quadro: dados de forma (preenchimentos com gradiente, traços com os 10 bytes de
// estilo, arestas em coordenadas absolutas, trechos cúbicos), grupos e Drawing Objects com matriz, ponto e trava, primitivos,
// instâncias, bitmaps e textos. Ler VALIDA: valor fora do que foi visto é FlaReadError
// (exceção: o fim de 18/30 bytes do CPicRect e do CPicOval é lido sem validar, nem a versão: não muda o desenho).
import type { Filter } from '../filters';
import type { GradientOverflow } from '../gradient';
import { ROUGH_LISTS, type HatchedParams, type RaggedParams, type RoughKind, type StippleParams } from '../roughParams';
import type { CapType, JoinType, StrokeScale } from '../shape';
import { ArchiveReader, FlaReadError, type ObjectTag } from './archive';
import { readFilterList } from './filterRecord';
import { BASE_RECORD, INSTANCE_BLOCK, INSTANCE_RECORD, PIC_VIDEO_CLASS, SHAPE_RECORD, type ShapeDataLayout } from './recordVersions';
import { readTextRecord } from './textRecord';
import { type FlaScreenRecord, readScreenRecord, skipCompiledClipRecord } from './screens';

/** Ponto em 1/256 de twip, a menor unidade das arestas (meio twip = 128, twip = 256). */
export type FlaUnits = readonly [x: number, y: number];
/** Ponto em twips inteiros (trechos cúbicos e ponto de transformação). */
export type FlaTwips = readonly [x: number, y: number];
/** O que ArchiveReader.matrix() devolve: a, b, c, d já divididos por 65536; tx, ty em twips inteiros. */
export type FlaMatrix = readonly [a: number, b: number, c: number, d: number, tx: number, ty: number];

export interface FlaGradient {
  readonly kind: 'linear' | 'radial'; // 0x10, 0x12
  readonly matrix: FlaMatrix;
  /** 2 a 15, posições 0-255 não decrescentes; cor canônica (#rrggbb ou #rrggbbaa). */
  readonly stops: readonly { readonly position: number; readonly color: string }[];
  readonly focalPoint: number; // -255..255
  readonly linearRGB: boolean;
  readonly overflow: GradientOverflow;
}
/** O preenchimento de bitmap. `media` = o `n` do bitmap (0 = item ausente); a..d em 1/20 px por pixel do bitmap (20 = 1:1) e tx/ty em twips. */
export interface FlaBitmapFill {
  readonly media: number;
  readonly matrix: FlaMatrix;
  readonly clipped: boolean;
  /** O bit 2 do tipo (o item não tinha Allow smoothing ao gravar). Ausente = suavizado ou não lido; o desenho usa o Allow smoothing do item. */
  readonly unsmoothed?: true;
}
export interface FlaFill {
  /** A cor antes do tipo: a do sólido; num gradiente, a cor sólida lembrada (não desenhada). */
  readonly color: string;
  readonly gradient: FlaGradient | null;
  /** .fla do original e XFL; o bit de suavização do tipo não é guardado: o desenho usa o Allow smoothing do item. */
  readonly bitmap?: FlaBitmapFill;
}

export type FlaStrokePattern =
  | { readonly kind: 'solid' }
  | { readonly kind: 'dashed'; readonly dash: number; readonly gap: number } // twips; dash > 0, gap >= 0
  | { readonly kind: 'dotted'; readonly space: number } // twips, os 13 bits de W >> 3
  | ({ readonly kind: 'ragged' } & RaggedParams)
  | ({ readonly kind: 'stipple' } & StippleParams)
  | ({ readonly kind: 'hatched' } & HatchedParams);

export interface FlaStrokeStyle {
  readonly pattern: FlaStrokePattern;
  readonly sharpCorners: boolean; // bit 15 de W
  readonly hinting: boolean; // byte 4 diferente de 0
  readonly scale: StrokeScale; // byte 5
  readonly cap: CapType; // byte 6
  readonly join: JoinType; // byte 7
  readonly miter: number; // bytes 8-9 / 256
}
export interface FlaStroke {
  readonly color: string;
  readonly thickness: number; // twips
  readonly style: FlaStrokeStyle;
  readonly fill: FlaFill;
}

export interface FlaEdge {
  /** Coordenadas absolutas do conteúdo, em 1/256 twip. */
  readonly from: FlaUnits;
  readonly control: FlaUnits | null; // null = reta
  readonly to: FlaUnits;
  /** Índices a partir de 1 (0 = nenhum), já herdados da anterior (código 0) e sem o bit 15. */
  readonly stroke: number;
  readonly left: number;
  readonly right: number;
}

export interface FlaCubicRun {
  readonly cubic: readonly [FlaTwips, FlaTwips, FlaTwips, FlaTwips];
  /** A cadeia das quadráticas: pontos na curva e controles, na ordem do arquivo. */
  readonly chain: readonly { readonly point: FlaTwips; readonly control: boolean }[];
  readonly freeStart: FlaTwips | null; // marca bit 0
  readonly freeEnd: FlaTwips | null; // marca bit 1
}

export interface FlaGeometry {
  readonly edgeCount: number;
  readonly fills: readonly FlaFill[];
  readonly strokes: readonly FlaStroke[];
  readonly edges: readonly FlaEdge[];
  /** Todos os do arquivo, menos os de cadeia com marca desconhecida (descartados ao ler). */
  readonly cubicRuns: readonly FlaCubicRun[];
}

/** O Color Effect como o arquivo o guarda: estilo (0 None, 1 Brightness, 2 Tint, 3 Advanced, 4 Alpha), o valor do estilo, a cor do Tint e os oito números (multiplicador em 256 avos e soma; ordem do arquivo: alfa, vermelho, verde, azul). */
export interface FlaColorEffect {
  readonly style: 0 | 1 | 2 | 3 | 4;
  readonly value: number;
  readonly tint: string;
  readonly mult: readonly [number, number, number, number];
  readonly add: readonly [number, number, number, number];
}

/** Caixa em twips no espaço do conteúdo do primitivo. */
export interface FlaBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
/** Raios dos cantos em twips (negativo = côncavo). */
export interface FlaCornerRadii {
  readonly topLeft: number;
  readonly topRight: number;
  readonly bottomLeft: number;
  readonly bottomRight: number;
}
/** As medidas do primitivo. No .fla do original o retângulo não guarda a caixa (box null; o desenho vem das arestas). Ângulos em graus, raio interno em %. */
export type FlaPrimitiveMeasures =
  | { readonly kind: 'rectangle'; readonly box: FlaBox | null; readonly radii: FlaCornerRadii; readonly lockFlag: boolean }
  | { readonly kind: 'oval'; readonly box: FlaBox; readonly startAngle: number; readonly endAngle: number; readonly innerRadius: number; readonly closePath: boolean };
/** Rectangle Primitive ou Oval Primitive como o arquivo o guarda. */
export interface FlaPrimitive {
  readonly kind: 'rectanglePrimitive' | 'ovalPrimitive';
  /** .fla do original: os dados de forma com as arestas prontas (o desenho), no espaço do conteúdo. XFL: só os estilos (fills e strokes de 0 ou 1 item, edges []). */
  readonly data: FlaGeometry;
  readonly measures: FlaPrimitiveMeasures;
  /** De onde vem o desenho: as arestas de `data` (.fla do original) ou as medidas (XFL). */
  readonly drawing: 'edges' | 'measures';
  /** Absoluta, como a do CPicShape: leva o conteúdo ao palco do keyframe (ou ao espaço do símbolo). */
  readonly matrix: FlaMatrix;
  /** Ponto de transformação no palco, em twips (null = nunca definido). O convertido não o leva. */
  readonly point: FlaTwips | null;
  readonly locked: boolean;
}

export type FlaElement =
  | {
      readonly kind: 'shape';
      readonly data: FlaGeometry;
      /** A matriz do quadro que leva as arestas ao palco (translação em twips); ausente = identidade (o caso comum). */
      readonly matrix?: FlaMatrix;
    }
  | {
      readonly kind: 'group' | 'drawingObject';
      readonly data: FlaGeometry;
      readonly children: readonly FlaElement[];
      /** Absoluta: leva o conteúdo ao palco do keyframe, já composta com a dos de fora. */
      readonly matrix: FlaMatrix;
      /** Ponto de transformação no palco, em twips; null = nunca definido (0x80000000). */
      readonly point: FlaTwips | null;
      readonly locked: boolean; // flags bit 2
    }
  | FlaPrimitive
  | {
      /** A classe do arquivo, não o tipo do símbolo: uma instância de Movie Clip pode ser Graphic. */
      readonly kind: 'graphic' | 'movieClip' | 'button';
      /** O `n` da página `S n` do símbolo. */
      readonly libraryItem: number;
      readonly matrix: FlaMatrix;
      readonly point: FlaTwips | null;
      readonly locked: boolean;
      /** First a partir de 0 e o modo: 0 Loop, 1 Play Once, 2 Single Frame. */
      readonly loop: { readonly first: number; readonly mode: 0 | 1 | 2 };
      readonly color: FlaColorEffect;
      readonly filters: readonly Filter[];
      /** 0 (instância que nunca teve Blending, comum no Graphic), 1 Normal, 2 Layer, 3 Multiply... 14 Hard Light. */
      readonly blend: number;
      readonly cacheAsBitmap: boolean;
      readonly name?: string;
      readonly tracking?: 'menuItem';
    }
  | { readonly kind: 'screen'; readonly screen: FlaScreenRecord }
  /** O clipe compilado de um componente (CPicSwf): lido até o fim e fora do Doc (ActionScript); conta no aviso pela Library. */
  | { readonly kind: 'compiledClip'; readonly point: FlaTwips | null; readonly locked: boolean }
  | { readonly kind: 'bitmap'; readonly media: number; readonly matrix: FlaMatrix; readonly point: FlaTwips | null; readonly locked: boolean }
  /** O vídeo embutido (CPicVideoStream): a mídia pelo `n`, a matriz e a caixa em twips (esquerda, direita, cima, baixo) com o tamanho do vídeo. */
  | {
      readonly kind: 'video';
      readonly media: number;
      readonly matrix: FlaMatrix;
      readonly box: readonly [left: number, right: number, top: number, bottom: number];
      readonly name: string;
      readonly point: FlaTwips | null;
      readonly locked: boolean;
    }
  | {
      readonly kind: 'text';
      readonly textType: 'static' | 'dynamic' | 'input';
      /** Letras do primeiro trecho (flaDom e realFiles usam). */
      readonly length: number;
      readonly name?: string;
      readonly record: FlaText;
      readonly point: FlaTwips | null;
      readonly locked: boolean;
    };

/** O começo comum de todo objeto de página: versão, flags, filhos, ponto de transformação e flags2. */
export interface FlaBase<C> {
  readonly flags: number;
  readonly children: C[];
  readonly point: FlaTwips | null;
  readonly flags2: number;
}

const NEVER = -0x80000000;

export function readBase<C>(r: ArchiveReader, readChild: (tag: ObjectTag & { kind: 'new' | 'ref' }) => C): FlaBase<C> {
  const record = BASE_RECORD[r.version('base do objeto', Object.keys(BASE_RECORD).map(Number))]!;
  const flags = r.u8();
  const children = r.list(readChild);
  const [x, y] = [r.i32(), r.i32()]; // ponto de transformação no palco (0x80000000 = não definido)
  const flags2 = record.flags2 ? r.u16() : 0;
  return { flags, children, point: x === NEVER || y === NEVER ? null : [x, y], flags2 };
}

// ---- Dados de forma ----

function readGradient(r: ArchiveReader, kind: 'linear' | 'radial', layout: ShapeDataLayout): FlaGradient {
  const matrix = r.matrix();
  const at = r.pos;
  const n = r.u8();
  if (n < 2 || n > 15) throw new FlaReadError(`Gradiente com ${n} ponteiros`, at);
  // Sem o foco e as marcas (o formato de antes do CS3): foco 0, linearRGB desligado e overflow Extend.
  const focalAt = r.pos;
  const focalPoint = layout.gradientFocal ? r.i32() : 0;
  if (focalPoint < -255 || focalPoint > 255) throw new FlaReadError(`Foco ${focalPoint} fora de -255 a 255`, focalAt);
  const marksAt = r.pos;
  const marks = layout.gradientFocal ? r.u32() : 0;
  const overflow = (['extend', 'reflect', 'repeat'] as const)[(marks >> 2) & 3];
  if (!overflow) throw new FlaReadError('Overflow 3 desconhecido', marksAt);
  const stops: { position: number; color: string }[] = [];
  for (let i = 0; i < n; i++) {
    const position = r.u8();
    if (i > 0 && position < stops[i - 1]!.position) throw new FlaReadError('Ponteiros em ordem decrescente', r.pos - 1);
    stops.push({ position, color: r.color() });
  }
  return { kind, matrix, stops, focalPoint, linearRGB: (marks & 1) !== 0, overflow };
}

function readFill(r: ArchiveReader, layout: ShapeDataLayout): FlaFill {
  const color = r.color();
  const at = r.pos;
  // O tipo é o byte baixo do u16. O alto traz lixo nos arquivos mais antigos (0x66, 0x99, 0xcc...) e o original o ignora; os atuais o gravam 0.
  const type = r.u16() & 0xff;
  if (type === 0) return { color, gradient: null };
  if (type === 0x10 || type === 0x12) return { color, gradient: readGradient(r, type === 0x10 ? 'linear' : 'radial', layout) };
  if (type >= 0x40 && type <= 0x43) {
    // O bit 1 do tipo (sem suavização) é lido mas o desenho usa o Allow smoothing do item.
    const matrix = r.matrix();
    return { color, gradient: null, bitmap: { matrix, clipped: (type & 1) !== 0, media: r.u16(), ...((type & 2) !== 0 ? { unsmoothed: true as const } : {}) } };
  }
  throw new FlaReadError(`Preenchimento do tipo ${type} desconhecido`, at);
}

/** O id do item `index` do campo `field` do estilo `kind` (a ordem das listas da janela Stroke Style). */
const pick = (kind: RoughKind, field: string, index: number): string => ROUGH_LISTS[kind].find((l) => l.field === field)!.items[index]!.id;

function strokePattern(w: number, dash1: number, at: number): FlaStrokePattern {
  if (dash1 !== 0) return { kind: 'dashed', dash: dash1, gap: w & 0x7fff };
  const two = (shift: number) => (w >> shift) & 3;
  switch (w & 7) {
    case 0:
      return { kind: 'solid' };
    case 2:
      return { kind: 'dotted', space: w >> 3 };
    case 3: {
      const pattern = (w >> 3) & 7;
      if (pattern > 6) throw new FlaReadError(`Pattern ${pattern} do Ragged desconhecido`, at);
      return {
        kind: 'ragged',
        pattern: pick('ragged', 'pattern', pattern) as RaggedParams['pattern'],
        waveHeight: pick('ragged', 'waveHeight', two(6)) as RaggedParams['waveHeight'],
        waveLength: pick('ragged', 'waveLength', two(8)) as RaggedParams['waveLength'],
      };
    }
    case 4:
      return {
        kind: 'stipple',
        dotSize: pick('stipple', 'dotSize', two(3)) as StippleParams['dotSize'],
        variation: pick('stipple', 'variation', two(5)) as StippleParams['variation'],
        density: pick('stipple', 'density', two(7)) as StippleParams['density'],
      };
    case 5:
      return {
        kind: 'hatched',
        hatchThickness: pick('hatched', 'hatchThickness', two(3)) as HatchedParams['hatchThickness'],
        space: pick('hatched', 'space', two(5)) as HatchedParams['space'],
        rotate: pick('hatched', 'rotate', two(7)) as HatchedParams['rotate'],
        jiggle: pick('hatched', 'jiggle', two(9)) as HatchedParams['jiggle'],
        curve: pick('hatched', 'curve', two(11)) as HatchedParams['curve'],
        length: pick('hatched', 'length', two(13)) as HatchedParams['length'],
      };
    default:
      throw new FlaReadError(`Tipo de traço ${w & 7} desconhecido`, at);
  }
}

/** Os 10 bytes de estilo do traço (tabela). */
function readStrokeStyle(r: ArchiveReader): FlaStrokeStyle {
  const at = r.pos;
  const b = r.bytes(10);
  const dash1 = b[0]! | (b[1]! << 8);
  const w = b[2]! | (b[3]! << 8);
  const scale = (['normal', 'horizontal', 'vertical', 'none'] as const)[b[5]!];
  const cap = (['none', 'round', 'square'] as const)[b[6]!];
  const join = (['miter', 'round', 'bevel'] as const)[b[7]!];
  if (!scale) throw new FlaReadError(`Scale ${b[5]} desconhecido`, at + 5);
  if (!cap) throw new FlaReadError(`Cap ${b[6]} desconhecido`, at + 6);
  if (!join) throw new FlaReadError(`Join ${b[7]} desconhecido`, at + 7);
  return {
    pattern: strokePattern(w, dash1, at + 2),
    sharpCorners: (w & 0x8000) !== 0,
    hinting: b[4] !== 0,
    scale,
    cap,
    join,
    miter: (b[8]! | (b[9]! << 8)) / 256,
  };
}

/**
 * O traço curto (esquema 2): só o u16 de traço e o de padrão. Ponta, junção, hinting e escala voltam ao que o original mostra ao abrir (redondas,
 * normal, sem hinting) e o preenchimento do traço é a cor sólida dele.
 */
function readShortStrokeStyle(r: ArchiveReader): FlaStrokeStyle {
  const at = r.pos;
  const dash1 = r.u16();
  const w = r.u16();
  return { pattern: strokePattern(w, dash1, at + 2), sharpCorners: (w & 0x8000) !== 0, hinting: false, scale: 'normal', cap: 'round', join: 'round', miter: 3 };
}

function readStroke(r: ArchiveReader, layout: ShapeDataLayout): FlaStroke {
  const color = r.color();
  const thickness = r.u16();
  if (layout.strokeStyle === 'short') return { color, thickness, style: readShortStrokeStyle(r), fill: { color, gradient: null } };
  return { color, thickness, style: readStrokeStyle(r), fill: readFill(r, layout) };
}

/** Uma coordenada em 1/256 de twip: código 1 = int16, 2 = int32 (1/256 twip), 3 = int16 em meio twip; 0 = ausente. */
function readPoint(r: ArchiveReader, code: number): FlaUnits | null {
  if (code === 0) return null;
  if (code === 1) return [r.i16(), r.i16()];
  if (code === 2) return [r.i32(), r.i32()];
  return [r.i16() * 128, r.i16() * 128];
}

/** Lê as arestas: moveto relativo ao ponto corrente, controle e ponta relativos ao começo; estilos herdados da anterior. */
function readEdges(r: ArchiveReader, count: number, fills: number, strokes: number, straightEdgeByte: boolean): FlaEdge[] {
  const edges: FlaEdge[] = [];
  let cur: FlaUnits = [0, 0];
  let styles: readonly [number, number, number] = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const at = r.pos;
    const code = r.u8();
    const [mv, ct, en, st] = [code & 3, (code >> 2) & 3, (code >> 4) & 3, (code >> 6) & 3];
    if (st === 3) styles = [r.u8(), r.u8(), r.u8()];
    else if (st === 1) styles = [r.u16() & 0x7fff, r.u16() & 0x7fff, r.u16() & 0x7fff];
    else if (st !== 0) throw new FlaReadError(`Código de estilo ${st} desconhecido`, at);
    if (st !== 0 && (styles[0] > strokes || styles[1] > fills || styles[2] > fills)) throw new FlaReadError('Índice de estilo além da lista', at);
    const move = readPoint(r, mv);
    const control = readPoint(r, ct);
    const end = readPoint(r, en);
    if (ct === 0 && straightEdgeByte) r.u8(); // reta: um byte a mais (não no CPicShape 0x03)
    if (!end) throw new FlaReadError('Aresta sem ponta', at);
    const from: FlaUnits = move ? [cur[0] + move[0], cur[1] + move[1]] : cur;
    const to: FlaUnits = [from[0] + end[0], from[1] + end[1]];
    edges.push({ from, control: control ? [from[0] + control[0], from[1] + control[1]] : null, to, stroke: styles[0], left: styles[1], right: styles[2] });
    cur = to;
  }
  return edges;
}

/** Lê os dados de forma: 05, arestas, preenchimentos, traços, arestas e o fim (lista de trechos cúbicos), no layout do CPicShape (SHAPE_RECORD; o padrão é o 0x06). */
export function readShapeData(r: ArchiveReader, layout: ShapeDataLayout = SHAPE_RECORD[0x06]!): FlaGeometry {
  r.expect(0x05);
  const edgeCount = r.u32();
  const fills = Array.from({ length: r.u16() }, () => readFill(r, layout));
  const strokes = Array.from({ length: r.u16() }, () => readStroke(r, layout));
  if (edgeCount > r.remaining) throw new FlaReadError(`Número de arestas absurdo: ${edgeCount}`, r.pos);
  const edges = readEdges(r, edgeCount, fills.length, strokes.length, layout.straightEdgeByte);
  const cubicRuns = readCubicRuns(r, layout);
  return { edgeCount, fills, strokes, edges, cubicRuns };
}

const twips = (r: ArchiveReader): FlaTwips => [r.i32(), r.i32()];

/**
 * Fim da forma: u8 e u32 número de trechos cúbicos; cada trecho tem 4 pontos (int32 x, y em twips), u8 número de pontos da aproximação
 * quadrática, cada um com o ponto e um u16 (0 = na curva, 1 = controle) e um byte de marcas: o bit 0 traz mais um ponto (a alça livre do
 * começo do trecho) e o bit 1 outro (a do fim). Trecho com marca de ponto diferente de 0 e 1 é lido e descartado.
 */
function readCubicRuns(r: ArchiveReader, layout: ShapeDataLayout): FlaCubicRun[] {
  const from = r.pos;
  r.u8();
  const n = r.u32();
  if (n > r.remaining) throw new FlaReadError(`Número de trechos cúbicos absurdo: ${n}`, from);
  // CPicShape 0x03 (CS3): cada trecho são só os 4 pontos, sem a aproximação nem as marcas (conferido nos arquivos reais: n trechos de 32 bytes e o fim do quadro); lidos e descartados.
  if (layout.cubicRuns === 'points') {
    r.skip(32 * n);
    return [];
  }
  const runs: FlaCubicRun[] = [];
  for (let i = 0; i < n; i++) {
    const cubic: [FlaTwips, FlaTwips, FlaTwips, FlaTwips] = [twips(r), twips(r), twips(r), twips(r)];
    const m = r.u8();
    const chain: { point: FlaTwips; control: boolean }[] = [];
    let known = true;
    for (let k = 0; k < m; k++) {
      const point = twips(r);
      const mark = r.u16();
      if (mark > 1) known = false;
      chain.push({ point, control: mark === 1 });
    }
    const marks = r.u8();
    const freeStart = marks & 1 ? twips(r) : null;
    const freeEnd = marks & 2 ? twips(r) : null;
    if (known) runs.push({ cubic, chain, freeStart, freeEnd });
  }
  return runs;
}

// ---- Instâncias ----

function readColorEffect(r: ArchiveReader): FlaColorEffect {
  const raw = Array.from({ length: 8 }, () => r.i16()) as [number, number, number, number, number, number, number, number];
  const style = r.u8();
  if (style > 4) throw new FlaReadError(`Estilo de cor ${style} desconhecido`, r.pos - 1);
  r.skip(1);
  const value = r.i16();
  const tint = r.color();
  const [ma, aa, mr, ar, mg, ag, mb, ab] = raw;
  return { style: style as FlaColorEffect['style'], value, tint, mult: [ma, mr, mg, mb], add: [aa, ar, ag, ab] };
}

export interface SymbolPart {
  readonly libraryItem: number;
  readonly matrix: FlaMatrix;
  readonly loop: { readonly first: number; readonly mode: 0 | 1 | 2 };
  readonly color: FlaColorEffect;
  readonly filters: readonly Filter[];
  readonly blend: number;
}

export function readSymbolPart(r: ArchiveReader): SymbolPart {
  const record = INSTANCE_RECORD[r.version('instância', Object.keys(INSTANCE_RECORD).map(Number))]!;
  const matrix = r.matrix();
  const first = r.u16();
  const modeAt = r.pos;
  const mode = r.u16();
  if (mode > 2) throw new FlaReadError(`Modo de Looping ${mode} desconhecido`, modeAt);
  r.skip(1);
  const color = readColorEffect(r);
  r.cstring();
  const libraryItem = r.u32();
  r.skip(3);
  if (!record.filters) return { libraryItem, matrix, loop: { first, mode: mode as 0 | 1 | 2 }, color, filters: [], blend: 0 };
  const filters = readFilterList(r);
  const blendAt = r.pos;
  const blend = r.u8();
  if (blend > 14) throw new FlaReadError(`Blending ${blend} desconhecido`, blendAt);
  r.skip(record.tail);
  return { libraryItem, matrix, loop: { first, mode: mode as 0 | 1 | 2 }, color, filters, blend };
}

/** O bloco depois do byte de marca da instância: u32 de versão e o resto, pela tabela (as versões diferem). */
export function skipInstanceBlock(r: ArchiveReader): void {
  const at = r.pos;
  const version = r.u32();
  const block = INSTANCE_BLOCK[version];
  if (!block) throw new FlaReadError(`Bloco da instância: versão ${version} desconhecida`, at);
  r.skip(block.rest);
}

const placement = (base: FlaBase<unknown>): { point: FlaTwips | null; locked: boolean } => ({ point: base.point, locked: (base.flags & 4) !== 0 });

function readPlain(r: ArchiveReader, kind: 'graphic' | 'movieClip' | 'button', base: FlaBase<unknown>): FlaElement {
  const part = readSymbolPart(r);
  let name: string | undefined;
  let tracking: 'menuItem' | undefined;
  if (kind === 'movieClip') {
    r.expect(0x08);
    skipInstanceBlock(r);
    r.cstring();
    name = r.cstring();
    r.skip(22);
    r.cstring();
  } else if (kind === 'button') {
    r.expect(0x0b);
    skipInstanceBlock(r);
    r.cstring();
    if (r.u8() === 1) tracking = 'menuItem';
    name = r.cstring();
    r.skip(4);
  }
  return {
    kind,
    ...part,
    ...placement(base),
    // Cache as bitmap é o bit 0x100 do flags2 (clipe_um tem 0x100; o bit 0 é do Drawing Object, só no CPicShape).
    cacheAsBitmap: (base.flags2 & 0x100) !== 0,
    ...(name ? { name } : {}),
    ...(tracking ? { tracking } : {}),
  };
}

// ---- Texto ----

/** Um trecho como o arquivo guarda (tabela "Trechos"). Medidas em twips. */
export interface FlaTextRun {
  readonly characters: string; // UTF-16 como veio ('\r' = parágrafo); '' no bloco do campo vazio
  readonly sizeTwips: number;
  readonly face: string;
  readonly postScript: string;
  readonly fontKind: number; // u32: 0x40000000 ou 1 (a interface do original grava 1 em toda família escolhida); só ida e volta, não muda o desenho
  readonly color: string; // canônica (#rrggbb ou #rrggbbaa)
  readonly pitchFamily: number; // u8 "pitch and family"
  /** U8 logo depois do pitch and family: o conjunto de caracteres do Windows da fonte (lfCharSet). 0 latinas, 1 texto colado de outro programa
   *  (com o pitch 0), 2 símbolos, 128/129/134 japonesa, coreana, chinesa. Livre: qualquer valor de 0 a 255 abre igual no original e não muda o desenho. */
  readonly charSet: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly autoKern: boolean;
  readonly position: 0 | 1 | 2; // normal, sobrescrito, subscrito
  readonly align: 0 | 1 | 2 | 3; // esquerda, direita, centro, justificado
  readonly lineSpacing: number; // i16
  readonly indent: number;
  readonly leftMargin: number;
  readonly rightMargin: number;
  readonly letterSpacing: number;
  readonly url: string;
  readonly vertical: boolean;
  readonly rightToLeft: boolean;
  readonly rotate: boolean;
  readonly bitmapText: boolean;
  readonly target: string;
  readonly mode: 0 | 1 | 2; // 1 readability, 2 Custom, 0 os outros
  readonly thickness: number; // f32
  readonly sharpness: number; // f32
  readonly url2: string; // a segunda CString de link (igual ao link no acervo)
}

export interface FlaText {
  readonly matrix: FlaMatrix;
  /** A área do texto em twips nas coordenadas do campo: esquerda, direita, cima, baixo. */
  readonly area: readonly [left: number, right: number, top: number, bottom: number];
  readonly autoExpand: boolean;
  readonly marks: number; // u16 como no arquivo
  readonly marks2: number; // u8: bit 0 Selectable do Static, bit 1 Use device fonts
  readonly maxChars: number;
  readonly variable: string;
  readonly embeddedChars: string | null; // só com 0x2000
  /** Com 0x4000: o bloco de atributos do campo vazio (characters ''); runs fica []. */
  readonly emptyStyle: FlaTextRun | null;
  readonly runs: readonly FlaTextRun[];
  readonly name: string;
  readonly accessibility: {
    readonly silent: boolean;
    readonly name: string;
    readonly description: string;
    readonly shortcut: string;
    readonly tabIndex: string;
  } | null;
  readonly scrollable: boolean;
  readonly ranges: string; // CString das faixas ("1|3", "6")
  /** A lista de filtros do campo, no formato da instância (fl-static.fla); [] sem filtro. O campo não grava Blending. */
  readonly filters: readonly Filter[];
}

function readText(r: ArchiveReader, base: FlaBase<unknown>): FlaElement {
  const record = readTextRecord(r);
  const textType = (record.marks & 1) === 0 ? 'static' : (record.marks & 2) !== 0 ? 'dynamic' : 'input';
  return {
    kind: 'text',
    textType,
    length: record.runs[0]?.characters.length ?? 0,
    ...(record.name ? { name: record.name } : {}),
    record,
    ...placement(base),
  };
}

// ---- Elemento ----

const readElementTag =
  (r: ArchiveReader) =>
  (tag: ObjectTag & { kind: 'new' | 'ref' }): FlaElement => {
    if (tag.kind === 'ref') throw new FlaReadError('Referência no lugar de um elemento', r.pos - 2);
    const el = readElement(r, tag.className);
    r.bind(tag.index, el);
    return el;
  };

const viewOf = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Os 18 bytes do CPicRect: versão, cadeado, quatro raios i32 (cima-esq., baixo-esq., cima-dir., baixo-dir.). */
function rectangleMeasures(b: Uint8Array): FlaPrimitiveMeasures {
  const v = viewOf(b);
  return {
    kind: 'rectangle',
    box: null,
    radii: { topLeft: v.getInt32(2, true), bottomLeft: v.getInt32(6, true), topRight: v.getInt32(10, true), bottomRight: v.getInt32(14, true) },
    lockFlag: b[1] !== 0,
  };
}

/** Os 30 bytes do CPicOval: versão, Close path, caixa i32 (esquerda, direita, cima, baixo) e f32 Start, End, Inner radius. */
function ovalMeasures(b: Uint8Array): FlaPrimitiveMeasures {
  const v = viewOf(b);
  return {
    kind: 'oval',
    box: { left: v.getInt32(2, true), right: v.getInt32(6, true), top: v.getInt32(10, true), bottom: v.getInt32(14, true) },
    startAngle: v.getFloat32(18, true),
    endAngle: v.getFloat32(22, true),
    innerRadius: v.getFloat32(26, true),
    closePath: b[1] !== 0,
  };
}

/** Lê o corpo de um elemento cuja marca já foi lida. Classe sem leitor ou variante desconhecida: FlaReadError. */
export function readElement(r: ArchiveReader, className: string): FlaElement {
  switch (className) {
    case 'CPicShape':
    case 'CPicRect':
    case 'CPicOval': {
      const base = readBase(r, readElementTag(r));
      const shape = SHAPE_RECORD[r.version('CPicShape', Object.keys(SHAPE_RECORD).map(Number))]!;
      const matrix = r.matrix();
      const data = readShapeData(r, shape);
      if (className === 'CPicRect' || className === 'CPicOval') {
        // O fim (18 ou 30 bytes) são as medidas; não é validado (nem a versão): não muda o desenho e antes era pulado.
        const measures = className === 'CPicRect' ? rectangleMeasures(r.bytes(18)) : ovalMeasures(r.bytes(30));
        return {
          kind: className === 'CPicRect' ? 'rectanglePrimitive' : 'ovalPrimitive',
          data,
          measures,
          drawing: 'edges',
          matrix,
          point: base.point,
          locked: (base.flags & 4) !== 0,
        };
      }
      return { kind: base.flags2 & 1 ? 'drawingObject' : 'group', data, children: base.children, matrix, point: base.point, locked: (base.flags & 4) !== 0 };
    }
    case 'CPicSymbol':
      return readPlain(r, 'graphic', readBase(r, readElementTag(r)));
    case 'CPicSprite':
      return readPlain(r, 'movieClip', readBase(r, readElementTag(r)));
    case 'CPicButton':
      return readPlain(r, 'button', readBase(r, readElementTag(r)));
    case 'CPicScreen': {
      readBase(r, readElementTag(r));
      return { kind: 'screen', screen: readScreenRecord(r) };
    }
    case 'CPicSwf': {
      const base = readBase(r, readElementTag(r));
      skipCompiledClipRecord(r);
      return { kind: 'compiledClip', ...placement(base) };
    }
    case 'CPicBitmap': {
      const base = readBase(r, readElementTag(r));
      r.expect(0x02);
      const matrix = r.matrix();
      const media = r.u16();
      r.skip(1);
      return { kind: 'bitmap', media, matrix, ...placement(base) };
    }
    case PIC_VIDEO_CLASS: {
      const base = readBase(r, readElementTag(r));
      r.expect(0x04);
      const matrix = r.matrix();
      const box: [number, number, number, number] = [r.i32(), r.i32(), r.i32(), r.i32()];
      // Caixa sem área não é vídeo que se desenhe: o leitor da página trata o erro como registro que não lê.
      if (box[1] <= box[0] || box[3] <= box[2]) throw new FlaReadError(`Caixa do vídeo invertida (${box.join(', ')})`, r.pos - 16);
      r.skip(1);
      r.cstring();
      const name = r.cstring();
      r.skip(4);
      const media = r.u16();
      return { kind: 'video', media, matrix, box, name, ...placement(base) };
    }
    case 'CPicText':
      return readText(r, readBase(r, readElementTag(r)));
    default:
      throw new FlaReadError(`Classe "${className}" sem leitor`, r.pos);
  }
}
