// A colocação do texto do DXF: o que a leitura (`dxfImport.ts`) entregou de cada TEXT e MTEXT vira um campo Static do Flush. A fonte de cada trecho vem do catálogo (o arquivo TrueType pelo nome,
// a família do estilo ou do `\f`, e a que falta vai para a Font Mapping), o tamanho sai da altura de maiúscula da face, os avanços e as linhas vêm do `layoutText` (por isso o ambiente de fontes já
// com as faces lidas) e a matriz põe o ponto do alinhamento no ponto do arquivo, com o giro, a largura, a inclinação e o espelho. O que o campo não desenha (sublinhado, sobrelinha e tachado)
// vira traços finos num grupo com ele. Puro e determinístico: nada lança e o que recebe não muda.
import { compose, translation, type Matrix } from '../affine';
import type { GroupElement } from '../document';
import { gridApply, gridMatrix } from '../fixedMatrix';
import { lineSeg, samePoint, type Point } from '../geometry';
import { splitSelfCrossings } from '../planar';
import { emptyShape, HAIRLINE_THICKNESS, mergeShapes, type Edge } from '../shape';
import { indexCatalog, runFontIn, type FontIndex } from '../svg/svgTextPlacement';
import type { TextField, TextRun } from '../text/field';
import { cjkFallbackFace, faceKey, isCjk, resolveFace, type FontEnvironment } from '../text/fonts';
import { layoutText, lineMetricsOf } from '../text/layout';
import type { FontFaceInfo, FontFile } from '../text/sfnt';
import { clampFontSize, clampParagraph, FONT_SIZE_RANGE } from '../text/textProps';
import { TEXT_TOOL_FACTORY } from '../text/textTool';
import { DXF_COORD_LIMIT, floor20, mergeDxfNotes, type DxfNote, type DxfText } from './dxfImport';
import type { DxfFontRef } from './dxfText';

const DEG = Math.PI / 180;
/** A razão em/altura de maiúscula do original (Arial: 2048 / 1466): o tamanho da fonte que falta e a reserva sem as medidas da face. */
const FALLBACK_K = 1.4;
/** O passo entre as linhas do MTEXT, em alturas de maiúscula, com o fator de entrelinha 1 (o "exato" do formato). */
const LINE_PITCH = 1.667;
/** A inclinação a partir da qual o texto fica deitado: o `51` acima disso conta 0. */
const OBLIQUE_LIMIT = 85;
const TRUETYPE = new Set(['ttf', 'ttc', 'otf']);

// ---- A fonte de um trecho ----

/** A fonte escolhida para um trecho; `missing` = o nome que vai para a Font Mapping (a que falta, o `.shx`), null quando a face existe. */
export interface DxfRunFont {
  readonly face: string;
  readonly postScript: string;
  readonly fontKind: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly missing: string | null;
}

interface CatalogIndex {
  /** O nome de arquivo (minúsculo, sem diretórios) → a face de índice 0 dele. */
  readonly byFile: ReadonlyMap<string, FontFaceInfo>;
  readonly byFamily: FontIndex;
}
const indexes = new WeakMap<readonly FontFaceInfo[], CatalogIndex>();

const fileName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1).toLowerCase();

function catalogIndex(catalog: readonly FontFaceInfo[]): CatalogIndex {
  let hit = indexes.get(catalog);
  if (!hit) {
    const byFile = new Map<string, FontFaceInfo>();
    for (const face of catalog) {
      const name = fileName(face.file);
      if (face.index === 0 && !byFile.has(name)) byFile.set(name, face);
    }
    indexes.set(catalog, (hit = { byFile, byFamily: indexCatalog(catalog) }));
  }
  return hit;
}

const fontMemo = new WeakMap<object, Map<string, DxfRunFont>>();

/**
 * A fonte de uma referência (D2): o arquivo TrueType (`.ttf`, `.ttc`, `.otf`) pelo nome, sem os diretórios e sem diferenciar maiúsculas, dá a face exata (a família dela pode ter outro nome); sem
 * arquivo achado, a família do estilo ou do `\f` com o negrito e o itálico pedidos; sem nenhuma, a fonte falta: o nome (a família, senão o arquivo como está escrito, senão `txt`) vai como face e
 * PostScript para a Font Mapping, que a desenha pelo mapeamento lembrado ou pelo padrão. Quem diz se faltou é o `resolveFace`: um nome sem extensão igual a uma família instalada desenha nela.
 */
export function dxfRunFont(ref: DxfFontRef, env: Omit<FontEnvironment, 'files'>): DxfRunFont {
  let byRef = fontMemo.get(env);
  if (!byRef) fontMemo.set(env, (byRef = new Map()));
  const key = `${ref.file}\u0000${ref.family}\u0000${Number(ref.bold)}${Number(ref.italic)}`;
  let hit = byRef.get(key);
  if (!hit) byRef.set(key, (hit = pickFont(ref, env)));
  return hit;
}

function pickFont(ref: DxfFontRef, env: Omit<FontEnvironment, 'files'>): DxfRunFont {
  const index = catalogIndex(env.catalog);
  const dot = ref.file.lastIndexOf('.');
  if (dot >= 0 && TRUETYPE.has(ref.file.slice(dot + 1).toLowerCase())) {
    const face = index.byFile.get(ref.file.toLowerCase());
    if (face) return { face: face.family, postScript: face.postScript, fontKind: 0x40000000, bold: face.bold, italic: face.italic, missing: null };
  }
  if (ref.family !== '') {
    const found = runFontIn(index.byFamily, [{ name: ref.family, generic: false }], ref.bold, ref.italic);
    if (found.missing === null) return { face: found.face, postScript: found.postScript, fontKind: found.fontKind, bold: ref.bold, italic: ref.italic, missing: null };
  }
  const name = ref.family !== '' ? ref.family : ref.file !== '' ? ref.file : 'txt';
  const resolved = resolveFace({ face: name, postScript: name, bold: ref.bold, italic: ref.italic }, env);
  return { face: name, postScript: name, fontKind: 0x40000000, bold: ref.bold, italic: ref.italic, missing: resolved && !resolved.missing ? null : name };
}

// ---- As medidas da face ----

/** As medidas que o DXF usa, em unidades da fonte (y para cima), pela caixa dos pontos do contorno. */
export interface DxfFontMeasures {
  readonly unitsPerEm: number;
  /** O fundo do `x`: a linha de que o desenho conta a altura. */
  readonly base: number;
  /** O topo do `A` acima da base. */
  readonly cap: number;
  /** O topo do `x` acima da base. */
  readonly x: number;
  /** A base acima do fundo do `p`. */
  readonly descender: number;
}

/** As medidas da reserva (sem a face): em unidades de 1 em. */
const RESERVE: DxfFontMeasures = { unitsPerEm: 1, base: 0, cap: 1 / FALLBACK_K, x: 0.52, descender: 0.21 };

const measured = new WeakMap<FontFile, DxfFontMeasures | null>();

/** O menor e o maior y dos pontos do contorno do `code`; null se a face não o tem ou ele é vazio. */
function yRange(font: FontFile, code: number): readonly [number, number] | null {
  const glyph = font.glyphOf(code);
  if (glyph === 0) return null;
  let [low, high] = [Infinity, -Infinity];
  for (const command of font.outlineOf(glyph)) {
    for (let i = 2; i < command.length; i += 2) {
      const y = command[i] as number;
      if (y < low) low = y;
      if (y > high) high = y;
    }
  }
  return high >= low ? [low, high] : null;
}

/** As medidas da D4 pelo contorno de `A`, `x` e `p` (como a ezdxf); null sem a face ou com algum desses glifos vazio (vale a reserva). */
export function dxfFontMeasures(font: FontFile | null): DxfFontMeasures | null {
  if (!font) return null;
  if (measured.has(font)) return measured.get(font)!;
  const [upper, small, tail] = [yRange(font, 0x41), yRange(font, 0x78), yRange(font, 0x70)];
  const result = upper && small && tail && font.metrics.unitsPerEm > 0 && upper[1] - small[0] > 0 ? { unitsPerEm: font.metrics.unitsPerEm, base: small[0], cap: upper[1] - small[0], x: small[1] - small[0], descender: small[0] - tail[0] } : null;
  measured.set(font, result);
  return result;
}

// ---- Um texto em campo ----

/** Tudo que um trecho precisa da face que o desenha. */
interface RunFace {
  readonly font: DxfRunFont;
  readonly file: FontFile | null;
  readonly measures: DxfFontMeasures;
  /** unitsPerEm / maiúscula quando a fonte está instalada; 1,4 quando falta (o original). */
  readonly k: number;
  /** (ascent − descent) / em: a altura de uma linha em ems. */
  readonly lineEm: number;
}

function runFace(ref: DxfFontRef, env: FontEnvironment, memo: Map<DxfFontRef, RunFace>): RunFace {
  let hit = memo.get(ref);
  if (!hit) {
    const font = dxfRunFont(ref, env);
    const resolved = resolveFace({ face: font.face, postScript: font.postScript, bold: font.bold, italic: font.italic }, env);
    const file = resolved ? (env.files.get(faceKey(resolved.info)) ?? null) : null;
    const measures = dxfFontMeasures(file);
    const lineEm = file && file.metrics.unitsPerEm > 0 ? (file.metrics.ascender - file.metrics.descender) / file.metrics.unitsPerEm : 1.1;
    memo.set(ref, (hit = { font, file, measures: measures ?? RESERVE, k: font.missing === null && measures ? measures.unitsPerEm / measures.cap : FALLBACK_K, lineEm }));
  }
  return hit;
}

const fieldOf = (runs: readonly TextRun[], width: number): TextField => ({
  textType: 'static',
  area: { minX: 0, minY: 0, maxX: width, maxY: 0 },
  autoExpand: width === 0,
  orientation: 'horizontal',
  lineType: TEXT_TOOL_FACTORY.lineType,
  renderingMode: 'standard',
  antiAliasThickness: 0,
  antiAliasSharpness: 0,
  selectable: false,
  renderAsHTML: false,
  border: false,
  scrollable: false,
  name: '',
  variableName: '',
  maxCharacters: 0,
  embedRanges: [],
  embeddedCharacters: '',
  runs,
});

/** Um trecho que entra no campo: o tamanho já na grade e a altura de maiúscula que esse tamanho dá (em px do campo). */
interface Kept {
  readonly source: DxfText['runs'][number];
  readonly face: RunFace;
  readonly size: number;
  readonly cap: number;
}

/** O resultado de pôr um texto: o elemento (null = não entra), se algum trecho usa fonte que falta e se saiu do alcance. */
interface Placement {
  readonly element: GroupElement | null;
  readonly missing: boolean;
  readonly range: boolean;
}
const NOT_PLACED: Placement = { element: null, missing: false, range: false };
const OUT_OF_RANGE: Placement = { element: null, missing: false, range: true };

const placements = new WeakMap<FontEnvironment, WeakMap<DxfText, Placement>>();

/** Quanto a largura que cresce passa da maior linha (4 twips de folga do layout). */
const GROWTH_MARGIN = 4 / 20;
/** A maior largura do campo de caixa fixa, em px (um fator de largura minúsculo a levaria ao infinito); nenhuma linha de 100 000 letras no tamanho máximo chega lá. */
const BOX_FIELD_LIMIT = 1e9;

function place(text: DxfText, env: FontEnvironment): Placement {
  let byText = placements.get(env);
  if (!byText) placements.set(env, (byText = new WeakMap()));
  let hit = byText.get(text);
  if (!hit) byText.set(text, (hit = placeNow(text, env)));
  return hit;
}

function placeNow(text: DxfText, env: FontEnvironment): Placement {
  const faces = new Map<DxfFontRef, RunFace>();
  const wanted = text.runs.map((run) => {
    const face = runFace(run.font, env, faces);
    return { run, face, raw: floor20(run.cap * face.k) };
  });
  let biggest = 0;
  for (const w of wanted) if (w.raw > biggest) biggest = w.raw;
  if (!Number.isFinite(biggest)) return OUT_OF_RANGE;
  if (!(biggest > 0)) return NOT_PLACED;
  // Acima do maior tamanho do original, todos os trechos encolhem pelo mesmo fator e a matriz o devolve.
  const factor = biggest > FONT_SIZE_RANGE[1] ? FONT_SIZE_RANGE[1] / biggest : 1;
  const kept: Kept[] = [];
  for (const w of wanted) {
    const size = clampFontSize(floor20(w.raw * factor));
    if (size === null || !(size > 0)) continue;
    kept.push({ source: w.run, face: w.face, size, cap: size / w.face.k });
  }
  if (kept.length === 0 || !kept.some((r) => r.source.characters.trim() !== '')) return NOT_PLACED;

  const mtext = text.entity === 'MTEXT';
  const runs: TextRun[] = kept.map((r) => ({
    characters: r.source.characters,
    face: r.face.font.face,
    postScript: r.face.font.postScript,
    fontKind: r.face.font.fontKind,
    pitchFamily: 0,
    size: r.size,
    bold: r.face.font.bold,
    italic: r.face.font.italic,
    fillColor: r.source.color,
    letterSpacing: 0,
    // O passo entre as linhas do MTEXT é 1,667 alturas de maiúscula vezes o fator; o layout soma a altura da linha da face ao pedido, então o pedido é a diferença.
    lineSpacing: mtext ? (clampParagraph('lineSpacing', LINE_PITCH * r.cap * text.lineSpacing - r.face.lineEm * r.size) ?? 0) : TEXT_TOOL_FACTORY.lineSpacing,
    alignment: mtext ? text.halign : 'left',
    indent: 0,
    leftMargin: 0,
    rightMargin: 0,
    autoKern: false,
    characterPosition: 'normal',
    rotation: false,
    url: '',
    target: '',
  }));
  const boxed = mtext && text.boxWidth > 0;
  // A caixa vale depois da matriz, que escala o campo em x pelo fator de largura do estilo: o campo quebra na caixa dividida por ele (a fator 0,5 as linhas enchem a caixa de 120 depois de encolher).
  const boxField = boxed ? Math.min((text.boxWidth * factor) / (text.widthFactor > 0 ? text.widthFactor : 1), BOX_FIELD_LIMIT) : 0;
  const draft = fieldOf(runs, boxed ? Math.round(boxField * 20) / 20 : 0);
  const layout = layoutText(draft, env);
  const [firstLine, lastLine] = [layout.lines[0], layout.lines[layout.lines.length - 1]];
  if (!firstLine || !lastLine) return NOT_PLACED;
  const area = layout.area;

  // O ponto do alinhamento no campo (D13): a borda esquerda, o meio ou a borda direita da largura; a linha de base, a base, o meio ou o topo.
  const width = boxed ? area.maxX - area.minX : Math.max(0, area.maxX - area.minX - GROWTH_MARGIN);
  const px = area.minX + (text.halign === 'center' ? width / 2 : text.halign === 'right' ? width : 0);
  // A linha de base do TEXT é a do original: o campo sobe o ascent exato (sem o arredondamento do layout) acima do ponto; a do MTEXT é a do layout, que dá as linhas seguintes.
  let b0 = firstLine.baseline / 20;
  const bn = lastLine.baseline / 20;
  if (!mtext) {
    let ascent = 0;
    for (const run of runs) ascent = Math.max(ascent, lineMetricsOf(run, env).ascentExact);
    b0 = ascent / 20;
  }
  const head = kept[0]!;
  const per = head.size / head.face.measures.unitsPerEm;
  let py: number;
  // A distância do ponto do alinhamento à linha de base da 1ª linha (para baixo): a inclinação gira em torno da linha de base, como a letra inclinada, e não do ponto.
  let below: number;
  if (mtext) {
    // O topo do bloco é o topo da maiúscula mais alta da 1ª linha (um trecho maior que o primeiro sobe acima dele).
    let tallest = 0;
    for (let g = firstLine.first; g < firstLine.first + firstLine.count; g++) tallest = Math.max(tallest, kept[layout.glyphs[g]!.run]!.cap);
    const top = b0 - (tallest > 0 ? tallest : head.cap);
    const height = bn - top;
    py = top + (text.valign === 'middle' ? height / 2 : text.valign === 'bottom' ? height : 0);
    below = b0 - py;
  } else {
    const m = head.face.measures;
    const up = text.valign === 'bottom' ? -m.descender * per : text.valign === 'middle' ? head.cap / 2 : text.valign === 'top' ? head.cap : text.valign === 'xmiddle' ? (m.x * per) / 2 : 0;
    py = b0 - m.base * per - up;
    below = up;
  }

  // M = T(âncora) · J · R(giro) · E(espelho) · K(largura e inclinação, em torno da linha de base) · S(1/fator) · T(−P), no sistema do símbolo (y para baixo).
  const inverse = 1 / factor;
  let [sx, sy] = [text.widthFactor, 1];
  if (text.fit) {
    const natural = width * inverse;
    [sx, sy] = natural > 0 && text.fit.length > 0 ? [text.fit.length / natural, text.fit.uniform ? text.fit.length / natural : 1] : [1, 1];
  }
  const slant = Math.abs(text.oblique) >= OBLIQUE_LIMIT ? 0 : Math.tan(text.oblique * DEG);
  const [cos, sin] = [Math.cos(text.rotation * DEG), Math.sin(text.rotation * DEG)];
  let m: Matrix = translation(-px, -py);
  for (const step of [
    { a: inverse, b: 0, c: 0, d: inverse, tx: 0, ty: 0 },
    { a: sx, b: 0, c: -slant * sy, d: sy, tx: slant * sy * below * inverse, ty: 0 },
    { a: text.mirrorX ? -1 : 1, b: 0, c: 0, d: text.mirrorY ? -1 : 1, tx: 0, ty: 0 },
    { a: cos, b: -sin, c: sin, d: cos, tx: 0, ty: 0 },
    text.frame,
    translation(text.anchor[0], text.anchor[1]),
  ]) {
    m = compose(step, m);
  }
  const matrix = gridMatrix(m);
  const linear = [matrix.a, matrix.b, matrix.c, matrix.d];
  if (!linear.every((v) => Number.isFinite(v) && Math.abs(v) < 32768) || !(Math.abs(matrix.tx) <= DXF_COORD_LIMIT) || !(Math.abs(matrix.ty) <= DXF_COORD_LIMIT)) return OUT_OF_RANGE;

  const field: GroupElement = { kind: 'group', shape: emptyShape(), elements: [], text: { ...draft, area }, matrix };
  const missing = kept.some((r) => r.face.font.missing !== null);

  // Sublinhado, sobrelinha e tachado: traços finos por trecho contíguo de letras marcadas numa linha, levados pela matriz do campo (as medidas do desenho da ezdxf).
  const edges: Edge[] = [];
  const offsetOf = { underline: 0.2, overline: -1.2, strike: -0.5 } as const;
  for (const kind of ['underline', 'overline', 'strike'] as const) {
    if (!kept.some((r) => r.source[kind])) continue;
    for (const line of layout.lines) {
      let open: { readonly run: number; readonly x0: number; x1: number } | null = null;
      const close = (): void => {
        if (!open) return;
        const r = kept[open.run]!;
        const y = line.baseline / 20 + offsetOf[kind] * r.cap;
        const [a, b]: [Point, Point] = [gridApply(matrix, [open.x0, y]), gridApply(matrix, [open.x1, y])];
        if (!samePoint(a, b)) edges.push({ seg: lineSeg(a, b), left: null, right: null, stroke: { color: r.source.color, thickness: HAIRLINE_THICKNESS } });
        open = null;
      };
      for (let g = line.first; g < line.first + line.count; g++) {
        const glyph = layout.glyphs[g]!;
        if (!kept[glyph.run]!.source[kind]) {
          close();
          continue;
        }
        if (open && open.run !== glyph.run) close();
        if (open) open.x1 = (glyph.x + glyph.advance) / 20;
        else open = { run: glyph.run, x0: glyph.x / 20, x1: (glyph.x + glyph.advance) / 20 };
      }
      close();
    }
  }
  if (edges.length === 0) return { element: field, missing, range: false };
  return { element: { kind: 'group', shape: mergeShapes(emptyShape(), splitSelfCrossings({ edges })), elements: [field] }, missing, range: false };
}

/** O elemento de um texto: o campo, ou o grupo com o campo e as linhas (D10); null = não entra (sem tamanho, sem letra ou fora do alcance). */
export function dxfTextElement(text: DxfText, env: FontEnvironment): GroupElement | null {
  return place(text, env).element;
}

/** As notas da colocação (`missingFont`, `textRange`), uma por texto, somadas por tipo na ordem do arquivo. */
export function dxfPlacementNotes(texts: readonly DxfText[], env: FontEnvironment): readonly DxfNote[] {
  const notes: DxfNote[] = [];
  for (const text of texts) {
    const placed = place(text, env);
    if (placed.range) notes.push({ kind: 'textRange', type: text.entity, count: 1 });
    else if (placed.element && placed.missing) notes.push({ kind: 'missingFont', type: text.entity, count: 1 });
  }
  return mergeDxfNotes([notes]);
}

const hasCjk = (characters: string): boolean => {
  for (const ch of characters) if (isCjk(ch.codePointAt(0)!)) return true;
  return false;
};

/** As faces que o layout dos textos pede (a de cada trecho pelo PostScript escolhido, a substituta da que falta e o fallback CJK quando alguma letra o pede), sem repetir. */
export function dxfFaces(texts: readonly DxfText[], env: FontEnvironment): readonly FontFaceInfo[] {
  const out = new Map<string, FontFaceInfo>();
  let cjk: FontFaceInfo | null | undefined;
  for (const text of texts) {
    for (const run of text.runs) {
      const font = dxfRunFont(run.font, env);
      const face = resolveFace({ face: font.face, postScript: font.postScript, bold: font.bold, italic: font.italic }, env);
      if (face) out.set(faceKey(face.info), face.info);
      if (hasCjk(run.characters)) {
        cjk ??= cjkFallbackFace(env.catalog);
        if (cjk) out.set(faceKey(cjk), cjk);
      }
    }
  }
  return [...out.values()];
}
