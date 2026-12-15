// O layout do campo de texto em twips, igual ao que o original grava no SWF (DefineText): linhas, quebra, alinhamento, justificado,
// kerning, espaçamento, margens, recuo, sub e sobrescrito, links e a área recalculada do Static.
// Puro e determinístico.
import type { Doc } from '../document';
import { resolveInstances } from '../symbol';
import type { Box } from '../geometry';
import { drawModeOf, drawsInFirstFamily, type TextField, type TextRun } from './field';
import { cjkFallbackFace, faceKey, isCjk, resolveFace, resolveInFirstFamily, symbolSubstituteFace, type FontEnvironment } from './fonts';
import type { FontFile } from './sfnt';
import { symbolCode } from './symbolCharset';
import { mapTexts } from './walk';

/** Uma letra posta, em twips nas coordenadas do campo (x da origem, y da linha de base). */
export interface PlacedGlyph {
  readonly face: string; // faceKey
  readonly glyph: number;
  readonly code: number; // a unidade UTF-16 (o emoji são duas, cada uma .notdef)
  readonly x: number;
  readonly y: number;
  readonly size: number; // twips (sub/sobrescrito já a 0,65)
  readonly color: string;
  readonly syntheticBold: boolean;
  readonly syntheticItalic: boolean;
  readonly rotated: boolean; // vertical com Rotate
  /** O índice do trecho (field.runs) da letra: o desenho escolhe o modo de cada trecho. */
  readonly run: number;
  /** A posição UTF-16 da letra em textOf(field) (a senha conta como a letra de verdade). */
  readonly index: number;
  /** O avanço da letra em twips (com o kerning do par e o Letter spacing), para o cursor e o trecho. */
  readonly advance: number;
  /** A família de quem desenha quando a letra saiu de uma fonte de símbolo (a substituta, ou o CJK achado a partir dela); ausente nos outros casos. */
  readonly substitute?: string;
}

/** Uma linha do layout. */
export interface TextLine {
  /** A linha de base (twips) e o intervalo de glyphs da linha (os testes comparam com os registros do DefineText). */
  readonly baseline: number;
  readonly first: number;
  readonly count: number;
  /** [start, end) em textOf(field): o end não inclui o '\r' do parágrafo; linha vazia tem start === end. */
  readonly start: number;
  readonly end: number;
  /** Twips acima e abaixo da linha de base (lineSides da linha: VDMX ou hhea), para o cursor e o trecho. */
  readonly ascent: number;
  readonly descent: number;
  /** Twips: onde a linha começa (margem, recuo e alinhamento já contados), também a vazia. */
  readonly x: number;
}

export interface LayoutOptions {
  /**
   * O campo em edição: texto que termina em '\r' ganha a linha vazia de baixo (o cursor vai para ela e a área cresce), o campo
   * vazio ganha a linha do 1º trecho, e o campo vazio que cresce tem área de 6 px + 4 twips (caixa de 10,2 em Arial 24).
   */
  readonly editing?: boolean;
}

export interface TextLayout {
  readonly glyphs: readonly PlacedGlyph[];
  /** Sublinhado dos links (twips): post.underlinePosition/Thickness da face. */
  readonly underlines: readonly { readonly x0: number; readonly x1: number; readonly y: number; readonly thickness: number; readonly color: string; readonly run: number }[];
  readonly lines: readonly TextLine[];
  /** Static horizontal: a área com a altura recalculada (n × h + (n − 1) × entrelinha; h do VDMX ou da hhea) e, se cresce, a largura (maior linha + 4 twips). Os outros: a gravada. px. */
  readonly area: Box;
}

const SUB_SUPER_SCALE = 0.65;
const SUBSCRIPT_DROP = 0.075;
/** O meio pixel sobe: arredonda para cima. */
const roundHalfUp = (v: number): number => Math.floor(v + 0.5);
const twips = (px: number): number => Math.round(px * 20);

/** Uma letra preparada: a face, o glifo e o avanço em twips (com o kerning do par seguinte e o Letter spacing). */
interface Item {
  readonly run: TextRun;
  readonly runIndex: number;
  readonly code: number;
  readonly font: FontFile;
  readonly key: string;
  readonly glyph: number;
  readonly size: number; // twips (o do desenho: sub e sobrescrito a 0,65)
  /** O tamanho cheio do trecho em twips: as medidas da linha (ascent, passo, altura) o usam, como o SWF. */
  readonly lineSize: number;
  adv: number;
  readonly syntheticBold: boolean;
  readonly syntheticItalic: boolean;
  readonly space: boolean;
  readonly index: number;
  readonly substitute?: string;
}

interface Paragraph {
  readonly items: Item[];
  /** O trecho que dá os atributos do parágrafo (alinhamento, recuo, margens): o do primeiro caractere (ou do '\r'). */
  readonly run: TextRun;
  /** [start, end) do parágrafo em textOf(field); o end é a posição do '\r' (ou o fim do texto). */
  readonly start: number;
  end: number;
}

const em = (font: FontFile, size: number): number => size / font.metrics.unitsPerEm;
/**
 * O ascent e o descent da linha em twips inteiros: o VDMX no ppem (= tamanho em twips) quando cobre, senão cada lado do OS/2 do Windows (a hhea quando a fonte
 * não o traz) arredondado (Arial 24: 435 + 102 = 537; só a soma arredondada daria 536). Uma linha com tamanhos misturados soma o maior de cada lado (r-runs-inherit).
 */
function lineSides(font: FontFile, size: number): { ascent: number; descent: number } {
  const v = font.vdmxAt(size);
  if (v) return { ascent: v.yMax, descent: -v.yMin };
  return { ascent: Math.round(font.metrics.winAscent * em(font, size)), descent: Math.round(font.metrics.winDescent * em(font, size)) };
}
const ascentTwips = (font: FontFile, size: number): number => font.metrics.winAscent * em(font, size);
/** O passo entre as linhas, em pixels, sem arredondar: (ascent + descent) × tamanho + entrelinha. */
const pitchPx = (font: FontFile, size: number, lineSpacing: number): number => ((font.metrics.winAscent + font.metrics.winDescent) * em(font, size)) / 20 + lineSpacing;

interface PickedFont {
  readonly font: FontFile;
  readonly key: string;
  readonly sb: boolean;
  readonly si: boolean;
}

function buildParagraphs(field: TextField, env: FontEnvironment, editing: boolean): Paragraph[] {
  const html = drawsInFirstFamily(field);
  const password = field.lineType === 'password';
  const paragraphs: Paragraph[] = [];
  let current: Paragraph | null = null;
  // A escolha só muda com o trecho: o que a busca no catálogo devolve fica guardado (por trecho e trecho da família; por fonte de símbolo, negrito e itálico), e a letra só consulta.
  const fileCache = new Map<TextRun, Map<TextRun | null, PickedFont | null>>();
  const fileOf = (run: TextRun, familyOf: TextRun | null): PickedFont | null => {
    let byFamily = fileCache.get(run);
    if (!byFamily) fileCache.set(run, (byFamily = new Map()));
    const cached = byFamily.get(familyOf);
    if (cached !== undefined) return cached;
    // Static com link e Dynamic com Render as HTML: só o primeiro trecho de cada parágrafo leva a família; os seguintes desenham nela.
    const face = familyOf ? resolveInFirstFamily(field, run, familyOf, env) : resolveFace(run, env);
    const font = face && env.files.get(faceKey(face.info));
    const picked = face && font ? { font, key: faceKey(face.info), sb: face.syntheticBold, si: face.syntheticItalic } : null;
    byFamily.set(familyOf, picked);
    return picked;
  };
  const substituteCache = new Map<string, PickedFont | null>();
  /** A fonte de símbolo só procura parte dos códigos (symbolCode): a letra que ela não procura sai da substituta (a face da família que a classe dela escolhe), com o estilo do trecho. */
  const substituteOf = (pick: PickedFont, run: TextRun, code: number): PickedFont | null => {
    if (!pick.font.symbol || symbolCode(code) !== null) return null;
    const cacheKey = `${pick.key}|${run.bold ? 1 : 0}${run.italic ? 1 : 0}`;
    let substitute = substituteCache.get(cacheKey);
    if (substitute === undefined) {
      const face = symbolSubstituteFace(pick.font.info, run.bold, run.italic, env.catalog);
      const font = face && env.files.get(faceKey(face.info));
      substitute = face && font ? { font, key: faceKey(face.info), sb: face.syntheticBold, si: face.syntheticItalic } : null;
      substituteCache.set(cacheKey, substitute);
    }
    return substitute;
  };
  let base = 0;
  field.runs.forEach((run, runIndex) => {
    for (let k = 0; k < run.characters.length; k++) {
      const unit = run.characters.charCodeAt(k);
      if (!current) current = { items: [], run, start: base + k, end: base + k };
      if (unit === 13) {
        current.end = base + k;
        paragraphs.push(current);
        current = null;
        continue;
      }
      const familyOf = html && current.items.length > 0 && current.items[0]!.runIndex !== runIndex ? current.items[0]!.run : null;
      const picked = fileOf(run, familyOf);
      if (!picked) continue;
      const code = password ? 42 : unit;
      // A letra que a fonte de símbolo do próprio trecho não procura vai para a substituta mesmo na família do 1º trecho; senão a fonte da família (ou a própria) e, se ela é de símbolo, a substituta dela.
      const own = familyOf ? fileOf(run, null) : picked;
      const ownSubstitute = own ? substituteOf(own, run, code) : null;
      const familySubstitute = ownSubstitute || !familyOf ? null : substituteOf(picked, run, code);
      const chosen = ownSubstitute ?? familySubstitute ?? picked;
      let { font, key } = chosen;
      let glyph = font.glyphOf(code);
      // No Static com link só as letras usadas são embutidas: a que a família do 1º trecho não tem não aparece nem ocupa lugar (a que vem da substituta do próprio trecho nunca é pulada). O Dynamic é texto de dispositivo: a letra sem glifo desenha o retângulo da fonte, com o avanço dele.
      if (glyph === 0 && familyOf && !ownSubstitute && field.textType === 'static') continue;
      // Quem desenha a letra que saiu de uma fonte de símbolo: a substituta, ou o CJK que se acha a partir dela.
      const leftSymbol = ownSubstitute !== null || familySubstitute !== null || (picked.font.symbol && symbolCode(code) === null);
      let substitute = ownSubstitute || familySubstitute ? font.info.family : undefined;
      if (glyph === 0 && isCjk(code)) {
        const fb = cjkFallbackFace(env.catalog);
        const fbFont = fb && env.files.get(faceKey(fb));
        if (fb && fbFont && fbFont.glyphOf(code) !== 0) {
          font = fbFont;
          key = faceKey(fb);
          glyph = fbFont.glyphOf(code);
          if (leftSymbol) substitute = fb.family;
        }
      }
      const size = run.characterPosition === 'normal' ? twips(run.size) : Math.round(twips(run.size) * SUB_SUPER_SCALE);
      // Bitmap text: avanço em pixel inteiro e sem kerning (r-*-bmp).
      const bitmap = drawModeOf(field, run) === 'bitmap';
      const raw = font.advanceOf(glyph) * em(font, size);
      const adv = (bitmap ? Math.round(raw / 20) * 20 : Math.round(raw)) + (chosen.sb ? Math.max(1, Math.round(size / 480)) : 0);
      current.items.push({ run, runIndex, code, font, key, glyph, size, lineSize: twips(run.size), adv: adv + twips(run.letterSpacing), syntheticBold: chosen.sb, syntheticItalic: chosen.si, space: unit === 32, index: base + k, ...(substitute === undefined ? {} : { substitute }) });
    }
    base += run.characters.length;
  });
  const total = base;
  if (current) {
    (current as Paragraph).end = total;
    paragraphs.push(current);
  } else if (editing) {
    // O cursor mora na linha de baixo depois de um '\r' final, e o campo vazio tem a linha do 1º trecho.
    const last = [...field.runs].reverse().find((r) => r.characters !== '') ?? field.runs[0]!;
    paragraphs.push({ items: [], run: last, start: total, end: total });
  }
  // O kerning do par entra no avanço da letra de antes (o SWF o grava assim); só entre letras do mesmo trecho e da mesma face.
  for (const p of paragraphs) {
    for (let i = 1; i < p.items.length; i++) {
      const a = p.items[i - 1]!;
      const b = p.items[i]!;
      if (a.runIndex === b.runIndex && a.key === b.key && a.run.autoKern && drawModeOf(field, a.run) !== 'bitmap') a.adv += Math.round(a.font.kerningOf(a.glyph, b.glyph) * em(a.font, a.size));
    }
  }
  return paragraphs;
}

/** As quebras: [início, fim) de cada linha. Guloso por palavra; palavra maior que a linha é cortada na letra; os espaços ficam no fim da linha. */
function breakLines(items: readonly Item[], first: number, rest: number): [number, number][] {
  const lines: [number, number][] = [];
  let start = 0;
  let width = 0;
  const avail = () => (lines.length === 0 ? first : rest);
  const newLine = (at: number) => {
    lines.push([start, at]);
    start = at;
    width = 0;
  };
  let i = 0;
  while (i < items.length) {
    if (items[i]!.space) {
      width += items[i]!.adv;
      i++;
      continue;
    }
    let j = i;
    let wordW = 0;
    while (j < items.length && !items[j]!.space) wordW += items[j++]!.adv;
    if (width > 0 && width + wordW > avail()) newLine(i);
    for (let k = i; k < j; k++) {
      if (k > start && width + items[k]!.adv > avail()) newLine(k);
      width += items[k]!.adv;
    }
    i = j;
  }
  lines.push([start, items.length]);
  return lines;
}

/** As medidas da linha de um trecho sozinho (twips): o ascent (o ponto da linha de base do clique), os lados da linha e a 1ª linha de base. */
export function lineMetricsOf(run: TextRun, env: FontEnvironment): { readonly ascentExact: number; readonly ascent: number; readonly descent: number; readonly firstBaseline: number } {
  const size = twips(run.size);
  const face = resolveFace(run, env);
  const font = face && env.files.get(faceKey(face.info));
  const ascentExact = Math.round(font ? ascentTwips(font, size) : size * 0.9);
  const sides = font ? lineSides(font, size) : { ascent: Math.round(size * 0.9), descent: Math.round(size * 0.2) };
  return { ascentExact, ascent: sides.ascent, descent: sides.descent, firstBaseline: roundHalfUp(ascentExact / 20) * 20 };
}

/**
 * O maior valor de `value` sobre a lista (-Infinity se vazia, como o Math.max sem argumentos). Um laço, não `Math.max(...lista)`: a lista de uma linha cresce com o texto e o
 * spread estoura a pilha a partir de ~200.000 caracteres numa linha (a Text da interface, ao colar, e o .fla passam pelo mesmo caminho).
 */
function maxOver<T>(items: readonly T[], value: (item: T) => number): number {
  let best = -Infinity;
  for (const item of items) {
    const v = value(item);
    if (v > best) best = v;
  }
  return best;
}

export function layoutText(field: TextField, env: FontEnvironment, opts: LayoutOptions = {}): TextLayout {
  const editing = opts.editing === true;
  const paragraphs = buildParagraphs(field, env, editing);
  const vertical = field.orientation !== 'horizontal';
  const growing = field.textType === 'static' && field.autoExpand;
  const wraps = !growing && (field.lineType === 'multiline' || field.textType === 'static') && field.lineType !== 'multilineNoWrap';
  const areaW = twips(field.area.maxX - field.area.minX);
  const originX = twips(field.area.minX);
  const originY = twips(field.area.minY);
  const textLength = field.runs.reduce((a, r) => a + r.characters.length, 0);

  const glyphs: PlacedGlyph[] = [];
  const underlines: { x0: number; x1: number; y: number; thickness: number; color: string; run: number }[] = [];
  const lines: TextLine[] = [];
  let widest = 0;
  let totalHeight = 0;
  let lineCount = 0;
  let exactPx = 0; // linha de base exata da linha corrente, em pixels, sem o arredondamento por linha
  const leadings: number[] = [];

  for (const p of paragraphs) {
    const left = twips(p.run.leftMargin);
    const right = twips(p.run.rightMargin);
    const indent = twips(p.run.indent);
    const firstAvail = wraps && !vertical ? areaW - left - right - indent : Infinity;
    const restAvail = wraps && !vertical ? areaW - left - right : Infinity;
    const ranges: [number, number][] = p.items.length === 0 ? [[0, 0]] : breakLines(p.items, firstAvail, restAvail);
    ranges.forEach(([s, e], li) => {
      const slice = p.items.slice(s, e);
      // Linha vazia (só o '\r'): as medidas do trecho do parágrafo, com a face dele quando existe.
      const probe = slice[0] ?? p.items[0];
      const ref = probe ?? null;
      const emptyMetrics = editing && !ref ? lineMetricsOf(p.run, env) : null;
      const size = ref ? Math.max(maxOver(slice, (it) => it.lineSize), ref.lineSize) : twips(p.run.size);
      const fontOf = (it: Item) => it.font;
      const ascent = slice.length ? maxOver(slice, (it) => ascentTwips(fontOf(it), it.lineSize)) : ref ? ascentTwips(ref.font, ref.lineSize) : emptyMetrics ? emptyMetrics.ascentExact : size * 0.9;
      const pitch = slice.length || ref ? maxOver(slice.length ? slice : [ref!], (it) => pitchPx(it.font, it.lineSize, p.run.lineSpacing)) : size / 20 + p.run.lineSpacing;
      const sides = (slice.length ? slice : ref ? [ref] : []).map((it) => lineSides(it.font, it.lineSize));
      const sideAscent = sides.length ? maxOver(sides, (x) => x.ascent) : emptyMetrics ? emptyMetrics.ascent : Math.round(size * 0.9);
      const sideDescent = sides.length ? maxOver(sides, (x) => x.descent) : emptyMetrics ? emptyMetrics.descent : Math.round(size * 0.2);
      const heightTwips = sides.length || emptyMetrics ? sideAscent + sideDescent : size;
      if (lineCount === 0) exactPx = roundHalfUp(Math.round(ascent) / 20);
      else exactPx += pitch;
      const baselinePx = lineCount === 0 ? exactPx : Math.floor(exactPx);
      leadings.push(twips(p.run.lineSpacing));
      totalHeight += heightTwips;

      const trailing = (() => {
        let t = 0;
        while (t < slice.length && slice[slice.length - 1 - t]!.space) t++;
        return t;
      })();
      const lineW = slice.reduce((a, it) => a + it.adv, 0);
      const trimmedW = slice.slice(0, slice.length - trailing).reduce((a, it) => a + it.adv, 0);
      const first = li === 0;
      const avail = (first ? firstAvail : restAvail);
      let offset = left + (first ? indent : 0);
      const lastOfParagraph = li === ranges.length - 1;
      let extraPerSpace = 0;
      if (Number.isFinite(avail)) {
        const spare = avail - trimmedW;
        if (p.run.alignment === 'center') offset += twips(roundHalfUp(spare / 20 / 2));
        else if (p.run.alignment === 'right') offset += twips(roundHalfUp(spare / 20));
        else if (p.run.alignment === 'justify' && !lastOfParagraph) {
          const spaces = slice.slice(0, slice.length - trailing).filter((it) => it.space).length;
          if (spaces > 0 && spare > 0) extraPerSpace = Math.floor(spare / spaces);
        }
      }
      widest = Math.max(widest, left + (first ? indent : 0) + lineW + right);

      const firstGlyph = glyphs.length;
      const baseline = originY + baselinePx * 20;
      let x = originX + offset;
      let underline: { x0: number; run: TextRun; font: FontFile; size: number } | null = null;
      const closeUnderline = (atX: number) => {
        if (!underline) return;
        const { font, size: s } = underline;
        underlines.push({ x0: underline.x0, x1: atX, y: baseline - font.metrics.underlinePosition * em(font, s), thickness: Math.max(1, Math.round(font.metrics.underlineThickness * em(font, s))), color: underline.run.fillColor, run: Math.max(0, field.runs.indexOf(underline.run)) });
        underline = null;
      };
      slice.forEach((it, idx) => {
        // Sobrescrito: o topo do ascent no topo do da linha; subscrito um pouco abaixo da linha de base.
        const lift = it.run.characterPosition === 'superscript' ? Math.round(ascentTwips(it.font, it.lineSize) - ascentTwips(it.font, it.size)) : it.run.characterPosition === 'subscript' ? -Math.round(SUBSCRIPT_DROP * twips(it.run.size)) : 0;
        if (vertical) {
          // Aproximação (não isolada): as letras descem pela coluna de cada parágrafo.
          glyphs.push({ face: it.key, glyph: it.glyph, code: it.code, x: originX + areaW - (lineCount + 1) * Math.round(pitch * 20) + left, y: originY + (idx + 1) * it.size, size: it.size, color: it.run.fillColor, syntheticBold: it.syntheticBold, syntheticItalic: it.syntheticItalic, rotated: it.run.rotation, run: it.runIndex, index: it.index, advance: it.adv, ...(it.substitute === undefined ? {} : { substitute: it.substitute }) });
        } else {
          glyphs.push({ face: it.key, glyph: it.glyph, code: it.code, x, y: baseline - lift, size: it.size, color: it.run.fillColor, syntheticBold: it.syntheticBold, syntheticItalic: it.syntheticItalic, rotated: false, run: it.runIndex, index: it.index, advance: it.adv, ...(it.substitute === undefined ? {} : { substitute: it.substitute }) });
          if (it.run.url !== '' && !(underline && underline.run === it.run)) {
            closeUnderline(x);
            underline = { x0: x, run: it.run, font: it.font, size: it.size };
          } else if (it.run.url === '' || (underline && underline.run !== it.run)) {
            closeUnderline(x);
          }
        }
        x += it.adv + (it.space && idx < slice.length - trailing ? extraPerSpace : 0);
      });
      closeUnderline(x);
      const lineEnd = li === ranges.length - 1 || !p.items[e] ? p.end : p.items[e]!.index;
      const lineStart = li === 0 || !p.items[s] ? p.start : p.items[s]!.index;
      lines.push({ baseline: vertical ? originY : baseline, first: firstGlyph, count: glyphs.length - firstGlyph, start: lineStart, end: lineEnd, ascent: sideAscent, descent: sideDescent, x: originX + offset });
      lineCount++;
    });
  }

  let area = field.area;
  let placed = glyphs;
  let placedUnderlines = underlines;
  let shiftedLines: readonly TextLine[] = lines;
  if (field.textType === 'static' && !vertical && lineCount > 0) {
    // n × h + a entrelinha de cada linha menos a última (a de cada uma fica embaixo dela).
    const height = totalHeight + leadings.slice(0, -1).reduce((a, b) => a + b, 0);
    const maxY = field.area.minY + height / 20;
    let minX = field.area.minX;
    let maxX = field.area.maxX;
    if (growing) {
      // A largura que cresce prende a borda do alinhamento do 1º parágrafo: esquerda fica onde está, a direita fica na direita e o centro no
      // centro da caixa guardada (um arquivo real do acervo: o texto da fonte que falta tem outra largura, e o original o centra na caixa de antes).
      // Editando, o campo vazio tem 6 px de largura mínima (o cursor e a alça cabem).
      const newW = (editing && textLength === 0 ? Math.max(widest, 120) : widest) + 4;
      const align = paragraphs[0]?.run.alignment;
      const oldMin = twips(minX);
      const oldMax = twips(maxX);
      const newMin = align === 'center' ? Math.round((oldMin + oldMax) / 2 - newW / 2) : align === 'right' ? oldMax - newW : oldMin;
      if (newMin !== oldMin) minX = newMin / 20;
      maxX = minX + newW / 20;
      const shift = newMin - oldMin;
      if (shift !== 0) {
        placed = glyphs.map((g) => ({ ...g, x: g.x + shift }));
        shiftedLines = lines.map((l) => ({ ...l, x: l.x + shift }));
        placedUnderlines = underlines.map((u) => ({ ...u, x0: u.x0 + shift, x1: u.x1 + shift }));
      }
    }
    area = { minX, minY: field.area.minY, maxX, maxY };
  }
  if (field.scrollable && field.textType !== 'static' && !vertical) {
    // O campo rolável mostra as linhas que cabem na altura da área (corta pela linha inteira); a 1ª sempre aparece. A linha cortada fica na lista
    // (o cursor a conhece) com count 0.
    const limit = originY + twips(field.area.maxY - field.area.minY);
    const kept: PlacedGlyph[] = [];
    const lines2 = shiftedLines.map((l, i) => {
      const fits = i === 0 || l.baseline + l.descent <= limit;
      const first = kept.length;
      if (fits) kept.push(...placed.slice(l.first, l.first + l.count));
      return { ...l, first, count: fits ? l.count : 0 };
    });
    placedUnderlines = placedUnderlines.filter((u) => u.y <= limit);
    return { glyphs: kept, underlines: placedUnderlines, lines: lines2, area };
  }
  return { glyphs: placed, underlines: placedUnderlines, lines: shiftedLines, area };
}

/**
 * Ao abrir (e depois da Font Mapping): a área de cada Static horizontal vira a de layoutText (cenas, símbolos, grupos), depois
 * resolveInstances. Não é passo de Desfazer nem marca o documento.
 */
export function resolveTexts(doc: Doc, env: FontEnvironment): Doc {
  const next = mapTexts(doc, (e) => {
    const t = e.text!;
    if (t.textType !== 'static' || t.orientation !== 'horizontal') return e;
    const { area } = layoutText(t, env);
    const same = area.minX === t.area.minX && area.minY === t.area.minY && area.maxX === t.area.maxX && area.maxY === t.area.maxY;
    return same ? e : { ...e, text: { ...t, area } };
  });
  return next === doc ? doc : resolveInstances(next);
}
