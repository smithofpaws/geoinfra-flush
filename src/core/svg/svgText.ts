// A leitura de um `text` do SVG: o espaço em branco (`xml:space`), os trechos por estilo, a cor, as listas `x`, `y`, `dx` e `dy`, os pedaços (chunks) e o teto de caracteres.
// Sem fontes: o que depende delas (avanços, linha de base, a fonte de cada trecho) é da colocação (`svgTextPlacement.ts`). Puro e determinístico: nada lança, o que recebe não muda (salvo o
// `memo`, que é da leitura) e nada recursa além da profundidade do XML. Regra, tetos e diferenças contra o Chromium
import type { Matrix } from '../affine';
import { toColor, type Rgba } from '../color';
import { attributeOf, XML_NS, type XmlElement } from '../xml';
import type { ClipRegion } from './svgClip';
import { readLength, resolveLength, type Viewport } from './svgGeometry';
import type { SvgNoteKind } from './svgImport';
import type { SvgFontFamily, SvgPaint, SvgStyle } from './svgStyle';

/** Os caracteres de todos os `text` de uma leitura (depois do espaço em branco, contando cada releitura por `use`): o `text` que passaria disto não entra. */
export const SVG_TEXT_CHARACTER_LIMIT = 100_000;

/** Caracteres seguidos de um `text` com o mesmo estilo (sem '\r' nem '\n'). */
export interface SvgTextSpan {
  readonly characters: string;
  readonly families: readonly SvgFontFamily[];
  /** `font-size` em px do usuário (≥ 0). */
  readonly size: number;
  /** `font-weight` ≥ 600. */
  readonly bold: boolean;
  readonly italic: boolean;
  /** `toColor` com o alfa do D5 (alfa 0 = ocupa lugar sem pintar). */
  readonly color: string;
  /** Em px do usuário. */
  readonly letterSpacing: number;
  readonly kerning: boolean;
  /** O `text-anchor` do elemento que tem os caracteres. */
  readonly anchor: 'start' | 'middle' | 'end';
}

/** A posição dada a um caractere: o índice UTF-16 dele no texto inteiro (os trechos juntos); valores em px do usuário. */
export interface SvgCharPosition {
  readonly index: number;
  readonly x?: number;
  readonly y?: number;
  readonly dx?: number;
  readonly dy?: number;
}

export interface SvgText {
  /** O espaço do usuário do `text` (com o `transform` dele) para o documento da conversão. */
  readonly ctm: Matrix;
  readonly spans: readonly SvgTextSpan[];
  /** Crescente por `index`, só os caracteres com algum valor. */
  readonly positions: readonly SvgCharPosition[];
  /** Os pedaços (≥ 1). O peso do item no teto de expansão é `positions.length + 1` (os campos que pode dar), não este número. */
  readonly chunks: number;
  /** Os recortes dos ancestrais em vigor (só para a nota `textClip` da colocação). */
  readonly clips: readonly ClipRegion[];
}

export interface SvgTextInput {
  /** O estilo computado do próprio `text`. */
  readonly style: SvgStyle;
  readonly ctm: Matrix;
  readonly viewport: Viewport;
  /** A cadeia das `opacity`, com a do próprio `text`. */
  readonly opacity: number;
  readonly clips: readonly ClipRegion[];
  /** `xml:space` herdado dos ancestrais do `text` no XML (o do próprio `text` e o dos `tspan` são lidos aqui). */
  readonly preserve: boolean;
  /** `computeStyle` com a folha e o `ignored` da leitura; `quiet` = sem as notas de propriedade ignorada (a leitura do espaço em branco só quer o `display`). */
  readonly styleOf: (child: XmlElement, parent: SvgStyle, quiet?: boolean) => SvgStyle;
  /** A cor sólida de uma pintura (o gradiente pela média da rampa); null = não pinta. */
  readonly paint: (paint: SvgPaint, fillOpacity: number, chain: number) => Rgba | null;
  /** `count` (padrão 1) é quantas vezes: as notas do fluxo saem somadas por tipo, nunca uma chamada por elemento. */
  readonly note: (kind: SvgNoteKind, detail?: string, count?: number) => void;
  /** O que ainda cabe de SVG_TEXT_CHARACTER_LIMIT. */
  readonly characters: number;
  /** Releitura: o que resta do teto de trabalho repetido (null = primeira leitura, grátis). */
  readonly budget: number | null;
  /** O texto depois do espaço em branco por elemento (a forma interna é deste módulo). */
  readonly memo: Map<XmlElement, unknown>;
}

export interface SvgTextRead {
  readonly text: SvgText | null;
  /** Quantos caracteres a leitura gastou do teto. */
  readonly characters: number;
  /** Quanto gastou do teto de trabalho repetido (um por `tspan` ou `a` lido, só na releitura). */
  readonly spent: number;
  /** Qual teto parou o `text` (quem chama dá a nota `textLimit` ou `repeat`). */
  readonly over: 'characters' | 'repeat' | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const isSvg = (el: XmlElement): boolean => el.ns === null || el.ns === SVG_NS;
const TRANSPARENT = toColor({ r: 0, g: 0, b: 0, a: 0 });

// ---- O texto depois do espaço em branco (D2, D3) ----

/** Os caracteres de um nó de texto já tratados (mutável só enquanto o fluxo se monta). */
interface FlowText {
  chars: string;
}
/** O `text`, um `tspan` ou um `a` com o que tem dentro, na ordem. */
interface FlowNode {
  readonly el: XmlElement;
  readonly items: (FlowText | FlowNode)[];
  /** Os pontos de código da subárvore (par substituto conta um). */
  count: number;
}
/** O que só depende do XML: guardado por `text`, a releitura por `use` não percorre o texto cru de novo. */
interface Flow {
  readonly root: FlowNode;
  /** Os `tspan` e `a` que ficaram (os `display: none` não entram). */
  readonly elements: number;
  readonly characters: number;
  /** Passou do teto de caracteres no meio (a montagem parou). */
  readonly over: boolean;
  /** As notas dos elementos que não entram, somadas por tipo e detalhe na ordem da 1ª aparição (no máximo 7 entradas): a releitura as repassa sem custo por elemento. */
  readonly notes: readonly (readonly [SvgNoteKind, string | undefined, number])[];
}

/** Os pontos de código de um texto. */
function codePoints(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

/** O `xml:space` do elemento: true = preserve, false = default, undefined = não tem (ou o valor não é nenhum dos dois). */
function spaceOf(el: XmlElement): boolean | undefined {
  const value = attributeOf(el, 'space', XML_NS)?.trim();
  return value === 'preserve' ? true : value === 'default' ? false : undefined;
}

function buildFlow(text: XmlElement, input: SvgTextInput): Flow {
  const limit = input.characters;
  const notes: [SvgNoteKind, string | undefined, number][] = [];
  const note = (detail: string): void => {
    const had = notes.find((n) => n[1] === detail);
    if (had) had[2]++;
    else notes.push(['element', detail, 1]);
  };
  let elements = 0;
  let total = 0;
  let over = false;
  let stopped = false;
  /** O próximo espaço do modo `default` some (o começo do texto, ou logo depois de um espaço). */
  let collapsing = true;
  /** O nó de texto cujo último caractere é um espaço do modo `default` que foi o último que saiu: some no fim. */
  const end: { trailing: FlowText | null } = { trailing: null };

  const emit = (node: FlowNode, raw: string, preserve: boolean): void => {
    const holder: FlowText = { chars: '' };
    let out = '';
    let endsWithCollapsible = false;
    for (let i = 0; i < raw.length; i++) {
      let c = raw.charCodeAt(i);
      // CR LF conta como um fim de linha só.
      if (c === 13 && raw.charCodeAt(i + 1) === 10) {
        i++;
        c = 10;
      }
      let piece: string;
      if (c === 32 || c === 9 || c === 10 || c === 13) {
        // Os dois modos trocam fim de linha e tabulação por espaço; só o `default` junta os espaços e tira os do começo.
        if (!preserve && collapsing) continue;
        piece = ' ';
        collapsing = !preserve;
        endsWithCollapsible = !preserve;
      } else {
        collapsing = false;
        endsWithCollapsible = false;
        if (c >= 0xd800 && c <= 0xdbff && i + 1 < raw.length) {
          const d = raw.charCodeAt(i + 1);
          if (d >= 0xdc00 && d <= 0xdfff) {
            piece = raw[i]! + raw[i + 1]!;
            i++;
          } else piece = raw[i]!;
        } else piece = raw[i]!;
      }
      if (++total > limit) {
        over = true;
        return;
      }
      out += piece;
    }
    if (out === '') return;
    holder.chars = out;
    node.items.push(holder);
    end.trailing = endsWithCollapsible ? holder : null;
  };

  const visit = (node: FlowNode, style: SvgStyle, preserve: boolean): void => {
    for (const child of node.el.children) {
      if (stopped || over) return;
      if (child.kind === 'text') {
        emit(node, child.text, preserve);
        continue;
      }
      if (!isSvg(child)) continue;
      const name = child.local;
      if (name === 'tspan' || name === 'a') {
        const inner = input.styleOf(child, style, true);
        // `display: none`: os caracteres não existem (nem nas listas, nem na conta do espaço em branco).
        if (!inner.display) continue;
        const kid: FlowNode = { el: child, items: [], count: 0 };
        elements++;
        node.items.push(kid);
        visit(kid, inner, spaceOf(child) ?? preserve);
      } else if (name === 'textPath') {
        // A posição vem do caminho: nem o conteúdo nem os caracteres do mesmo `text` depois dele entram.
        note('textPath');
        stopped = true;
      } else if (name === 'tref' || name === 'altGlyph' || name === 'animate' || name === 'animateMotion' || name === 'animateTransform' || name === 'set') note(name);
    }
  };

  const root: FlowNode = { el: text, items: [], count: 0 };
  visit(root, input.style, spaceOf(text) ?? input.preserve);
  // O espaço do `default` que fecha o texto some.
  if (!over && end.trailing !== null) {
    end.trailing.chars = end.trailing.chars.slice(0, -1);
    total--;
  }
  const count = (node: FlowNode): number => {
    let n = 0;
    for (const item of node.items) n += 'chars' in item ? codePoints(item.chars) : count(item);
    node.count = n;
    return n;
  };
  if (!over) count(root);
  return { root, elements, characters: over ? limit + 1 : total, over, notes };
}

// ---- As listas de posição (D6) ----

// Os mesmos caracteres de `isSeparator`. Com `\s` (Unicode), o NBSP e afins não eram separador e também não casavam com o token: o `exec` do sticky devolvia null. Assim ficam dentro do token, que `readLength` recusa.
const TOKEN = /[^ \t\n\r\f,]+/y;
const isSeparator = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === ',';

/**
 * Os comprimentos de uma lista (`x="10 20, 30"`) em px, só os primeiros `limit`: o resto do atributo nem é percorrido. `em` é o `font-size` do elemento; a `%` é do viewport. Um valor
 * inválido (dentro do que foi lido) invalida a lista inteira: null.
 */
function readList(text: string, limit: number, em: number, axis: 'x' | 'y', viewport: Viewport): number[] | null {
  const out: number[] = [];
  let at = 0;
  while (out.length < limit) {
    while (at < text.length && isSeparator(text[at])) at++;
    if (at >= text.length) break;
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(text)![0];
    at = TOKEN.lastIndex;
    const length = readLength(token, em);
    if (length === null) return null;
    const value = resolveLength(length, axis, viewport);
    if (!Number.isFinite(value)) return null;
    out.push(value);
  }
  return out;
}

const LISTS = [
  ['x', 'x'],
  ['y', 'y'],
  ['dx', 'x'],
  ['dy', 'y'],
] as const;
type PositionKey = (typeof LISTS)[number][0];
type Sparse = Partial<Record<PositionKey, number>>;

const sameFamilies = (a: readonly SvgFontFamily[], b: readonly SvgFontFamily[]): boolean => a === b || (a.length === b.length && a.every((f, i) => f.name === b[i]!.name && f.generic === b[i]!.generic));
const sameLook = (a: SvgTextSpan, b: Omit<SvgTextSpan, 'characters'>): boolean =>
  a.size === b.size && a.bold === b.bold && a.italic === b.italic && a.color === b.color && a.letterSpacing === b.letterSpacing && a.kerning === b.kerning && a.anchor === b.anchor && sameFamilies(a.families, b.families);

/**
 * Lê um `text` (D2, D3, D5, D6, D7): o espaço em branco, os trechos por estilo e cor, as posições e os pedaços; as notas de `rotate`, `textLength`, traço e `verticalText`. Devolve quantos
 * caracteres e quanto do teto de trabalho repetido gastou e, quando um teto parou o `text`, qual (`text` null). Texto sem caractere, só de espaços ou só de tamanho 0: `text` null, sem nota.
 */
export function readSvgText(el: XmlElement, input: SvgTextInput): SvgTextRead {
  let flow = input.memo.get(el) as Flow | undefined;
  if (!flow) {
    flow = buildFlow(el, input);
    input.memo.set(el, flow);
  }
  if (flow.over || flow.characters > input.characters) return { text: null, characters: 0, spent: 0, over: 'characters' };
  // A releitura (por `use`) custa 1 por `tspan` ou `a` além do 1 da visita; sem teto, o `text` não entra.
  if (input.budget !== null && flow.elements > input.budget) return { text: null, characters: 0, spent: 0, over: 'repeat' };
  const spent = input.budget === null ? 0 : flow.elements;
  for (const [kind, detail, count] of flow.notes) input.note(kind, detail, count);
  if (input.style.vertical) {
    input.note('verticalText');
    return { text: null, characters: 0, spent, over: null };
  }

  const spans: SvgTextSpan[] = [];
  const sparse = new Map<number, Sparse>();
  let stroked = false;

  const colorOf = (style: SvgStyle, chain: number): string => {
    if (!style.visible) return TRANSPARENT;
    const rgba = input.paint(style.fill, style.fillOpacity, chain);
    return rgba ? toColor(rgba) : TRANSPARENT;
  };

  const walk = (node: FlowNode, parent: SvgStyle | null, chainOfParent: number, start: number): void => {
    const style = parent === null ? input.style : input.styleOf(node.el, parent);
    const chain = parent === null ? input.opacity : chainOfParent * style.opacity;
    // `rotate` com algum ângulo diferente de 0 gira letras que o campo não gira: a nota (a lista inválida é ignorada, como o Chromium).
    const rotate = attributeOf(node.el, 'rotate');
    if (rotate !== undefined && readList(rotate, node.count, 16, 'x', input.viewport)?.some((v) => v !== 0)) input.note('property', 'rotate');
    if (attributeOf(node.el, 'textLength') !== undefined) input.note('property', 'textLength');
    // Cada lista dá ao i-ésimo caractere do elemento (e dos descendentes) o valor dela; o de dentro, lido depois, vence.
    for (const [name, axis] of LISTS) {
      const text = node.count > 0 ? attributeOf(node.el, name) : undefined;
      if (text === undefined) continue;
      const values = readList(text, node.count, style.fontSize, axis, input.viewport);
      if (values === null) continue;
      values.forEach((value, i) => {
        const at = start + i;
        const had = sparse.get(at);
        if (had) had[name] = value;
        else sparse.set(at, { [name]: value });
      });
    }
    let color: string | null = null;
    let at = start;
    for (const item of node.items) {
      if (!('chars' in item)) {
        walk(item, style, chain, at);
        at += item.count;
        continue;
      }
      // O espaço que fechava o texto saiu do nó: um nó que ficou vazio não faz trecho.
      if (item.chars === '') continue;
      color ??= colorOf(style, chain);
      if (!stroked && style.stroke.kind !== 'none' && style.strokeWidth > 0) {
        stroked = true;
        input.note('textStroke');
      }
      const look: Omit<SvgTextSpan, 'characters'> = { families: style.fontFamily, size: style.fontSize, bold: style.fontWeight >= 600, italic: style.italic, color, letterSpacing: style.letterSpacing, kerning: style.kerning, anchor: style.textAnchor };
      const last = spans[spans.length - 1];
      if (last && sameLook(last, look)) spans[spans.length - 1] = { ...last, characters: last.characters + item.chars };
      else spans.push({ characters: item.chars, ...look });
      at += codePoints(item.chars);
    }
  };
  walk(flow.root, null, 1, 0);

  const all = spans.map((s) => s.characters).join('');
  const empty = all === '' || !/[^ ]/.test(all) || spans.every((s) => s.size === 0);
  if (empty) return { text: null, characters: flow.characters, spent, over: null };

  // A posição de cada caractere com valor, pelo índice UTF-16 (o índice das listas conta pontos de código), e os pedaços: o 1º caractere e cada um com `x` ou `y` absoluto começam um.
  const keys = [...sparse.keys()].sort((a, b) => a - b);
  const positions: SvgCharPosition[] = [];
  let chunks = 1;
  let [cp, u, k] = [0, 0, 0];
  while (k < keys.length && u < all.length) {
    if (cp === keys[k]) {
      const value = sparse.get(cp)!;
      positions.push({ index: u, ...value });
      if (cp > 0 && (value.x !== undefined || value.y !== undefined)) chunks++;
      k++;
    }
    const c = all.charCodeAt(u);
    u += c >= 0xd800 && c <= 0xdbff && u + 1 < all.length && all.charCodeAt(u + 1) >= 0xdc00 && all.charCodeAt(u + 1) <= 0xdfff ? 2 : 1;
    cp++;
  }
  return { text: { ctm: input.ctm, spans, positions, chunks, clips: input.clips }, characters: flow.characters, spent, over: null };
}
