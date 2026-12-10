// O estilo do SVG: cores (hex, rgb(), hsl(), os nomes do CSS, currentColor), CSS (`style` inline, `<style>`, seletores simples), a cascata e a herança, que dão
// o estilo computado de cada elemento. Puro e sem DOM.
import type { Rgba } from '../color';
import { attributeOf, type XmlElement } from '../xml';
import { parseLength, readLength, type Viewport } from './svgGeometry';

/** A pintura de `fill` e `stroke`: nada, uma cor, ou uma referência `url(#id)` (gradiente, padrão ou referência quebrada) com a pintura de reserva. */
export type SvgPaint =
  | { readonly kind: 'none' }
  | { readonly kind: 'color'; readonly rgba: Rgba }
  | { readonly kind: 'server'; readonly id: string; readonly fallback: SvgPaint | null };

/** O valor de `clip-path` e de `mask`: nada, ou uma referência `url(#id)` (só o fragmento do próprio arquivo; as outras formas dão a nota `property`). */
export type SvgReference = { readonly kind: 'none' } | { readonly kind: 'url'; readonly id: string };
const NO_REFERENCE: SvgReference = { kind: 'none' };

/** O estilo computado de um elemento. */
export interface SvgStyle {
  readonly fill: SvgPaint;
  readonly fillOpacity: number;
  readonly fillRule: 'nonzero' | 'evenodd';
  readonly stroke: SvgPaint;
  readonly strokeOpacity: number;
  /** Em unidades de usuário (a porcentagem já resolvida pelo viewport de `computeStyle`). */
  readonly strokeWidth: number;
  readonly linecap: 'butt' | 'round' | 'square';
  readonly linejoin: 'miter' | 'round' | 'bevel';
  readonly miterlimit: number;
  /** `stroke-dasharray` com algum traço de comprimento positivo (só serve para a nota: o traço entra sólido). */
  readonly dashed: boolean;
  /** `vector-effect: non-scaling-stroke`. */
  readonly nonScaling: boolean;
  /** A `opacity` do próprio elemento (não herdada). */
  readonly opacity: number;
  readonly display: boolean;
  readonly visible: boolean;
  readonly color: Rgba;
  /** `stop-color` (não herdada, inicial preto; `currentColor` é a `color` do próprio elemento). O alfa da cor vem junto; quem monta a parada o multiplica pela `stop-opacity`. */
  readonly stopColor: Rgba;
  /** `stop-opacity` (não herdada, inicial 1, número ou %, presa em 0–1). */
  readonly stopOpacity: number;
  /** `color-interpolation` (herdada): `linearRGB` liga, `sRGB` e `auto` desligam. Só serve para a nota do gradiente (o Linear RGB do original não é ligado por ela). */
  readonly linearRGB: boolean;
  /** `clip-path` (não herdada). */
  readonly clipPath: SvgReference;
  /** `mask` (não herdada). */
  readonly mask: SvgReference;
  /** `clip-rule` (herdada, inicial nonzero): a regra de preenchimento dos filhos de um `clipPath`. */
  readonly clipRule: 'nonzero' | 'evenodd';
  /** `mask-type` (não herdada, inicial luminance). */
  readonly maskType: 'luminance' | 'alpha';
  /** `overflow` hidden, scroll ou clip (não herdada; o padrão é true em `svg` e `symbol`, a folha do navegador, e false nos outros): o viewport recorta. */
  readonly overflowClips: boolean;
  // O texto (todas herdadas).
  /** `font-family`: a lista na ordem do arquivo (genérica só sem aspas); inicial `serif`, a fonte padrão do Chromium. */
  readonly fontFamily: readonly SvgFontFamily[];
  /** `font-size` em px do usuário (`em` e `%` já resolvidos pelo pai); inicial 16. */
  readonly fontSize: number;
  /** `font-weight` de 1 a 1000 (`bolder` e `lighter` já resolvidos pelo pai); inicial 400. */
  readonly fontWeight: number;
  /** `font-style` italic ou oblique. */
  readonly italic: boolean;
  readonly textAnchor: 'start' | 'middle' | 'end';
  /** `letter-spacing` em px do usuário (`em` e `ex` pelo `font-size` do próprio elemento, computado e herdado assim). */
  readonly letterSpacing: number;
  /** `font-kerning`: `none` desliga. */
  readonly kerning: boolean;
  /** `writing-mode` vertical (o texto vertical não entra). */
  readonly vertical: boolean;
}

/** Uma família da lista de `font-family`; `generic` = palavra-chave sem aspas (`serif`, `sans-serif`, `monospace`…), o nome já em minúsculas. */
export interface SvgFontFamily {
  readonly name: string;
  readonly generic: boolean;
}

const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 255 };
export const INITIAL_SVG_STYLE: SvgStyle = {
  fill: { kind: 'color', rgba: BLACK },
  fillOpacity: 1,
  fillRule: 'nonzero',
  stroke: { kind: 'none' },
  strokeOpacity: 1,
  strokeWidth: 1,
  linecap: 'butt',
  linejoin: 'miter',
  miterlimit: 4,
  dashed: false,
  nonScaling: false,
  opacity: 1,
  display: true,
  visible: true,
  color: BLACK,
  stopColor: BLACK,
  stopOpacity: 1,
  linearRGB: false,
  clipPath: NO_REFERENCE,
  mask: NO_REFERENCE,
  clipRule: 'nonzero',
  maskType: 'luminance',
  overflowClips: false,
  fontFamily: [{ name: 'serif', generic: true }],
  fontSize: 16,
  fontWeight: 400,
  italic: false,
  textAnchor: 'start',
  letterSpacing: 0,
  kerning: true,
  vertical: false,
};

/**
 * A parte herdada do estilo como texto estável: quem herda do `use` só vê isto, então a mesma chave dá o mesmo conteúdo (a chave do Graphic de um `use`). Fora dela
 * ficam as propriedades que não herdam (opacity, display, stop-*, clip-path, mask, mask-type, overflow, vector-effect). com as oito do texto.
 */
export function inheritedStyleKey(style: SvgStyle): string {
  return JSON.stringify([
    style.fill, style.fillOpacity, style.fillRule, style.stroke, style.strokeOpacity, style.strokeWidth, style.linecap, style.linejoin, style.miterlimit, style.dashed, style.visible, style.color, style.linearRGB, style.clipRule,
    style.fontFamily, style.fontSize, style.fontWeight, style.italic, style.textAnchor, style.letterSpacing, style.kerning, style.vertical,
  ]);
}

// ---- Cores ----

/** Os 148 nomes de cor do CSS (as palavras-chave do SVG 1.1, com as variantes gray/grey, mais rebeccapurple), em RGB de 24 bits. */
export const CSS_COLORS: Readonly<Record<string, number>> = {
  aliceblue: 0xf0f8ff, antiquewhite: 0xfaebd7, aqua: 0x00ffff, aquamarine: 0x7fffd4, azure: 0xf0ffff, beige: 0xf5f5dc, bisque: 0xffe4c4, black: 0x000000,
  blanchedalmond: 0xffebcd, blue: 0x0000ff, blueviolet: 0x8a2be2, brown: 0xa52a2a, burlywood: 0xdeb887, cadetblue: 0x5f9ea0, chartreuse: 0x7fff00, chocolate: 0xd2691e,
  coral: 0xff7f50, cornflowerblue: 0x6495ed, cornsilk: 0xfff8dc, crimson: 0xdc143c, cyan: 0x00ffff, darkblue: 0x00008b, darkcyan: 0x008b8b, darkgoldenrod: 0xb8860b,
  darkgray: 0xa9a9a9, darkgreen: 0x006400, darkgrey: 0xa9a9a9, darkkhaki: 0xbdb76b, darkmagenta: 0x8b008b, darkolivegreen: 0x556b2f, darkorange: 0xff8c00, darkorchid: 0x9932cc,
  darkred: 0x8b0000, darksalmon: 0xe9967a, darkseagreen: 0x8fbc8f, darkslateblue: 0x483d8b, darkslategray: 0x2f4f4f, darkslategrey: 0x2f4f4f, darkturquoise: 0x00ced1, darkviolet: 0x9400d3,
  deeppink: 0xff1493, deepskyblue: 0x00bfff, dimgray: 0x696969, dimgrey: 0x696969, dodgerblue: 0x1e90ff, firebrick: 0xb22222, floralwhite: 0xfffaf0, forestgreen: 0x228b22,
  fuchsia: 0xff00ff, gainsboro: 0xdcdcdc, ghostwhite: 0xf8f8ff, gold: 0xffd700, goldenrod: 0xdaa520, gray: 0x808080, green: 0x008000, greenyellow: 0xadff2f,
  grey: 0x808080, honeydew: 0xf0fff0, hotpink: 0xff69b4, indianred: 0xcd5c5c, indigo: 0x4b0082, ivory: 0xfffff0, khaki: 0xf0e68c, lavender: 0xe6e6fa,
  lavenderblush: 0xfff0f5, lawngreen: 0x7cfc00, lemonchiffon: 0xfffacd, lightblue: 0xadd8e6, lightcoral: 0xf08080, lightcyan: 0xe0ffff, lightgoldenrodyellow: 0xfafad2, lightgray: 0xd3d3d3,
  lightgreen: 0x90ee90, lightgrey: 0xd3d3d3, lightpink: 0xffb6c1, lightsalmon: 0xffa07a, lightseagreen: 0x20b2aa, lightskyblue: 0x87cefa, lightslategray: 0x778899, lightslategrey: 0x778899,
  lightsteelblue: 0xb0c4de, lightyellow: 0xffffe0, lime: 0x00ff00, limegreen: 0x32cd32, linen: 0xfaf0e6, magenta: 0xff00ff, maroon: 0x800000, mediumaquamarine: 0x66cdaa,
  mediumblue: 0x0000cd, mediumorchid: 0xba55d3, mediumpurple: 0x9370db, mediumseagreen: 0x3cb371, mediumslateblue: 0x7b68ee, mediumspringgreen: 0x00fa9a, mediumturquoise: 0x48d1cc, mediumvioletred: 0xc71585,
  midnightblue: 0x191970, mintcream: 0xf5fffa, mistyrose: 0xffe4e1, moccasin: 0xffe4b5, navajowhite: 0xffdead, navy: 0x000080, oldlace: 0xfdf5e6, olive: 0x808000,
  olivedrab: 0x6b8e23, orange: 0xffa500, orangered: 0xff4500, orchid: 0xda70d6, palegoldenrod: 0xeee8aa, palegreen: 0x98fb98, paleturquoise: 0xafeeee, palevioletred: 0xdb7093,
  papayawhip: 0xffefd5, peachpuff: 0xffdab9, peru: 0xcd853f, pink: 0xffc0cb, plum: 0xdda0dd, powderblue: 0xb0e0e6, purple: 0x800080, rebeccapurple: 0x663399,
  red: 0xff0000, rosybrown: 0xbc8f8f, royalblue: 0x4169e1, saddlebrown: 0x8b4513, salmon: 0xfa8072, sandybrown: 0xf4a460, seagreen: 0x2e8b57, seashell: 0xfff5ee,
  sienna: 0xa0522d, silver: 0xc0c0c0, skyblue: 0x87ceeb, slateblue: 0x6a5acd, slategray: 0x708090, slategrey: 0x708090, snow: 0xfffafa, springgreen: 0x00ff7f,
  steelblue: 0x4682b4, tan: 0xd2b48c, teal: 0x008080, thistle: 0xd8bfd8, tomato: 0xff6347, turquoise: 0x40e0d0, violet: 0xee82ee, wheat: 0xf5deb3,
  white: 0xffffff, whitesmoke: 0xf5f5f5, yellow: 0xffff00, yellowgreen: 0x9acd32,
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
// Sem dois quantificadores de dígito seguidos (`\d+(?:\.\d*)?`, não `\d+\.?\d*`): um token como "1111…1x" seria tentado de todas as divisões e custaria o quadrado do tamanho.
const NUMBER_SOURCE = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const NUMBER_ONLY = new RegExp(`^${NUMBER_SOURCE}$`);
const PERCENT_ONLY = new RegExp(`^(${NUMBER_SOURCE})%$`);

/** Um número ou uma porcentagem (0–100 vira 0–1); null se não é nenhum dos dois. */
function fractionOf(token: string): number | null {
  if (NUMBER_ONLY.test(token)) return Number(token);
  const p = PERCENT_ONLY.exec(token);
  return p ? Number(p[1]) / 100 : null;
}

/** O ângulo do `hsl()` em graus: número, deg, rad, grad ou turn. */
function hueOf(token: string): number | null {
  const m = new RegExp(`^(${NUMBER_SOURCE})(deg|rad|grad|turn)?$`, 'i').exec(token);
  if (!m) return null;
  const v = Number(m[1]);
  const unit = m[2]?.toLowerCase();
  return unit === 'rad' ? (v * 180) / Math.PI : unit === 'grad' ? v * 0.9 : unit === 'turn' ? v * 360 : v;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    return u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
  };
  return [channel(hue + 1 / 3) * 255, channel(hue) * 255, channel(hue - 1 / 3) * 255];
}

/**
 * Tira o sufixo ` icc-color(...)` de um texto já aparado: espaço, `icc-color(`, o que não tem `)` e o `)` do fim. Sem regex de `\s+` na frente (cada espaço de uma fileira longa seria um
 * começo de tentativa, o quadrado do tamanho): acha o `icc-color(` por varredura, só depois do penúltimo `)`, e confere o espaço antes dele.
 */
function withoutIccColor(t: string): string {
  const close = t.length - 1;
  if (t[close] !== ')') return t;
  const icc = /icc-color\(/gi;
  icc.lastIndex = t.lastIndexOf(')', close - 1) + 1;
  for (let m = icc.exec(t); m !== null && m.index + m[0].length <= close; m = icc.exec(t)) {
    if (m.index > 0 && /\s/.test(t[m.index - 1]!)) return t.slice(0, m.index).trimEnd();
  }
  return t;
}

/**
 * Uma cor do CSS: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` e `rgba()` (números ou %, vírgulas ou espaços, `/ alfa`), `hsl()` e `hsla()`, os 148 nomes,
 * `transparent` e `currentColor` (= `current`). O sufixo `icc-color(...)` é ignorado. O alfa sai em 0–255 e pode ser fracionário (arredonda quem grava a cor). null = inválida.
 */
export function parseSvgColor(text: string, current: Rgba): Rgba | null {
  const t = withoutIccColor(text.trim());
  const lower = t.toLowerCase();
  if (lower === 'currentcolor') return current;
  if (lower === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (lower.startsWith('#')) {
    const digits = lower.slice(1);
    if (!/^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(digits)) return null;
    const full = digits.length <= 4 ? [...digits].map((c) => c + c).join('') : digits;
    const n = parseInt(full.slice(0, 6), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: full.length === 8 ? parseInt(full.slice(6), 16) : 255 };
  }
  const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(lower);
  if (fn) {
    const tokens = fn[2]!.split(/[\s,/]+/).filter((x) => x !== '');
    if (tokens.length !== 3 && tokens.length !== 4) return null;
    let alpha = 255;
    if (tokens.length === 4) {
      const f = fractionOf(tokens[3]!);
      if (f === null) return null;
      alpha = clamp(f, 0, 1) * 255;
    }
    if (fn[1]!.startsWith('rgb')) {
      const rgb: number[] = [];
      for (const token of tokens.slice(0, 3)) {
        if (token === 'none') rgb.push(0);
        else if (PERCENT_ONLY.test(token)) rgb.push(clamp((Number(PERCENT_ONLY.exec(token)![1]) * 255) / 100, 0, 255));
        else if (NUMBER_ONLY.test(token)) rgb.push(clamp(Number(token), 0, 255));
        else return null;
      }
      return { r: Math.round(rgb[0]!), g: Math.round(rgb[1]!), b: Math.round(rgb[2]!), a: alpha };
    }
    const h = hueOf(tokens[0]!);
    const s = fractionOf(tokens[1]!.replace(/^(?=[+-]?[\d.]+$)([^%]*)$/, '$1%'));
    const l = fractionOf(tokens[2]!.replace(/^(?=[+-]?[\d.]+$)([^%]*)$/, '$1%'));
    if (h === null || s === null || l === null) return null;
    const [r, g, b] = hslToRgb(h, clamp(s, 0, 1), clamp(l, 0, 1));
    return { r: Math.round(r + 1e-9), g: Math.round(g + 1e-9), b: Math.round(b + 1e-9), a: alpha };
  }
  if (Object.hasOwn(CSS_COLORS, lower)) {
    const n = CSS_COLORS[lower]!;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 255 };
  }
  return null;
}

// ---- CSS ----

export interface CssDeclaration {
  /** Em minúsculas. */
  readonly property: string;
  readonly value: string;
  readonly important: boolean;
}

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ');

/** Parte `text` em `separator`, fora de parênteses e de aspas. */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

const IMPORTANT = /!\s*important$/i;

/** As declarações de um bloco (`a: b; c: d !important`); as sem nome ou sem valor somem. */
export function parseDeclarations(text: string): CssDeclaration[] {
  const out: CssDeclaration[] = [];
  for (const piece of splitOutside(stripComments(text), ';')) {
    const colon = piece.indexOf(':');
    if (colon < 0) continue;
    const property = piece.slice(0, colon).trim().toLowerCase();
    let value = piece.slice(colon + 1).trim();
    // O padrão começa no `!` (e o `.trim()` tira o espaço de antes): com `\s*` na frente, cada espaço de uma fileira longa seria um começo de tentativa.
    const important = IMPORTANT.test(value);
    if (important) value = value.replace(IMPORTANT, '').trim();
    if (property === '' || value === '') continue;
    out.push({ property, value, important });
  }
  return out;
}

export interface CssSelector {
  readonly tag: string | null;
  readonly id: string | null;
  readonly classes: readonly string[];
  /** [ids, classes, tags]. */
  readonly specificity: readonly [number, number, number];
}
export interface CssRule {
  readonly selectors: readonly CssSelector[];
  readonly declarations: readonly CssDeclaration[];
  /** A posição da regra na folha (a de depois vence com a mesma especificidade). */
  readonly order: number;
}

/** Um seletor composto (`*`, `tag`, `.classe`, `#id`, `path.a#b`); null se tem combinador, atributo, pseudo-classe ou outra coisa. */
function parseSelector(text: string): CssSelector | null {
  const s = text.trim();
  if (s === '') return null;
  const NAME = /^[^\s.#>+~:,[\]*()|=^$"'@{}!&]+/;
  let at = 0;
  let tag: string | null = null;
  if (s[0] === '*') at = 1;
  else if (s[0] !== '.' && s[0] !== '#') {
    const m = NAME.exec(s);
    if (!m) return null;
    tag = m[0];
    at = m[0].length;
  }
  let id: string | null = null;
  const classes: string[] = [];
  while (at < s.length) {
    const kind = s[at];
    if (kind !== '.' && kind !== '#') return null;
    const m = NAME.exec(s.slice(at + 1));
    if (!m) return null;
    if (kind === '.') classes.push(m[0]);
    else if (id === null || id === m[0]) id = m[0];
    else return null;
    at += 1 + m[0].length;
  }
  return { tag, id, classes, specificity: [id === null ? 0 : 1, classes.length, tag === null ? 0 : 1] };
}

/** O índice depois do `}` que fecha o `{` em `open`; -1 se não fecha. */
function blockEnd(css: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < css.length; i++) {
    const c = css[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/** `text.indexOf(char, from)` para `from` que só cresce: guarda o último achado e só busca de novo quando `from` passou dele (-1 vale para sempre: não há mais nenhum). */
function finder(text: string, char: string): (from: number) => number {
  let found = -2;
  return (from) => {
    if (found === -1 || found >= from) return found;
    found = text.indexOf(char, from);
    return found;
  };
}

/**
 * Uma folha de estilo: as regras de seletor simples, o número de regras com algum seletor que não é suportado (combinador, atributo, pseudo-classe ou pseudo-elemento: só aquele
 * seletor sai, os outros da lista valem) e o de at-rules (`@media`, `@import`…), todas descartadas. o `@font-face` conta à parte (`fontFaces`), fora de `atRules`.
 */
export function parseStyleSheet(css: string): { readonly rules: readonly CssRule[]; readonly unsupportedSelectors: number; readonly atRules: number; readonly fontFaces: number } {
  const text = stripComments(css).replace(/<!--|-->/g, ' ');
  const rules: CssRule[] = [];
  let unsupported = 0;
  let atRules = 0;
  let fontFaces = 0;
  let order = 0;
  let at = 0;
  // `at` só avança: o último `{` e o último `;` achados valem até `at` passar deles. Sem isso, uma folha de milhares de at-rules sem `;` (ou sem `{`) varreria o resto do texto a cada uma.
  const nextBrace = finder(text, '{');
  const nextSemi = finder(text, ';');
  while (at < text.length) {
    while (at < text.length && /\s/.test(text[at]!)) at++;
    if (at >= text.length) break;
    const brace = nextBrace(at);
    if (text[at] === '@') {
      const semi = nextSemi(at);
      if (/^@font-face(?![\w-])/i.test(text.slice(at, at + 12))) fontFaces++;
      else atRules++;
      if (semi >= 0 && (brace < 0 || semi < brace)) at = semi + 1;
      else if (brace < 0) break;
      else {
        const end = blockEnd(text, brace);
        if (end < 0) break;
        at = end;
      }
      continue;
    }
    if (brace < 0) break;
    const end = blockEnd(text, brace);
    if (end < 0) break;
    const parsed = splitOutside(text.slice(at, brace), ',').map(parseSelector);
    const selectors = parsed.filter((s): s is CssSelector => s !== null);
    if (selectors.length < parsed.length) unsupported++;
    const declarations = parseDeclarations(text.slice(brace + 1, end - 1));
    if (selectors.length > 0) rules.push({ selectors, declarations, order });
    order++;
    at = end;
  }
  return { rules, unsupportedSelectors: unsupported, atRules, fontFaces };
}

// ---- Estilo computado ----

/** As propriedades lidas. */
const READ = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'opacity', 'display', 'visibility', 'color', 'vector-effect',
  'stop-color', 'stop-opacity', 'color-interpolation', 'clip-path', 'mask', 'clip-rule', 'mask-type', 'overflow',
  'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'font-kerning', 'writing-mode',
]);
/** Lidas, mas só com certos valores: o outro valor dá a nota de propriedade ignorada. */
const CHECKED = new Set(['vector-effect', 'clip-path', 'mask']);
/** Ignoradas com nota, tanto como atributo de apresentação quanto como CSS. */
const IGNORED_PRESENTATION = new Set([
  'filter', 'marker-start', 'marker-mid', 'marker-end', 'paint-order', 'mix-blend-mode',
  // O texto que o Flush não tem (o valor neutro não dá nota: `NEUTRAL_TEXT`).
  'text-decoration', 'word-spacing', 'font-variant', 'font-stretch', 'font-size-adjust', 'baseline-shift', 'dominant-baseline', 'alignment-baseline', 'direction', 'unicode-bidi',
]);
/** Ignoradas com nota só quando vêm do CSS (como atributo, `transform` vale e os de geometria são lidos pela forma; `white-space` não é atributo de apresentação). */
const IGNORED_CSS_ONLY = new Set(['marker', 'transform', 'd', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'white-space']);
/** O valor que não conta como "usou a propriedade". */
const INITIAL_WORDS = new Set(['none', 'normal', 'auto', 'inherit', 'initial', 'unset']);
/** Além das palavras de `INITIAL_WORDS`, o que não muda o desenho em cada propriedade de texto ignorada. */
const NEUTRAL_TEXT: Readonly<Record<string, (value: string) => boolean>> = {
  'word-spacing': (v) => readLength(v)?.value === 0,
  'baseline-shift': (v) => v === 'baseline' || readLength(v)?.value === 0,
  'dominant-baseline': (v) => v === 'alphabetic' || v === 'baseline',
  'alignment-baseline': (v) => v === 'alphabetic' || v === 'baseline',
  direction: (v) => v === 'ltr',
};

/** De onde veio um valor, do mais fraco ao mais forte (o `!important` sobe um degrau acima do que o tem). */
const ATTRIBUTE = 0;
const SHEET = 1;
const INLINE = 2;
const SHEET_IMPORTANT = 3;
const INLINE_IMPORTANT = 4;

interface Candidate {
  readonly value: string;
  readonly tier: number;
  readonly specificity: readonly [number, number, number];
  readonly order: number;
}

function stronger(a: Candidate, b: Candidate): number {
  return b.tier - a.tier || b.specificity[0] - a.specificity[0] || b.specificity[1] - a.specificity[1] || b.specificity[2] - a.specificity[2] || b.order - a.order;
}

const NO_SPECIFICITY: readonly [number, number, number] = [0, 0, 0];

/** Quantas declarações cabem numa regra para a ordem composta (`regra × slots + índice`): nenhuma passa disso, porque o texto da folha já estouraria o teto do arquivo. */
const DECLARATION_SLOTS = 1e7;

/** As regras da folha achadas pelo que um elemento tem (id, classes, tag), pela posição na folha; `universal` são as de `*` sem id, classe nem tag. */
interface RuleIndex {
  readonly universal: readonly number[];
  readonly byTag: ReadonlyMap<string, readonly number[]>;
  readonly byId: ReadonlyMap<string, readonly number[]>;
  readonly byClass: ReadonlyMap<string, readonly number[]>;
}
const RULE_INDEXES = new WeakMap<readonly CssRule[], RuleIndex>();

/** O índice da folha, montado uma vez por folha (a mesma `rules` de `parseStyleSheet` vale em todo elemento). */
function indexOfRules(sheet: readonly CssRule[]): RuleIndex {
  const had = RULE_INDEXES.get(sheet);
  if (had) return had;
  const [universal, byTag, byId, byClass] = [[] as number[], new Map<string, number[]>(), new Map<string, number[]>(), new Map<string, number[]>()];
  const put = (map: Map<string, number[]>, key: string, at: number): void => {
    const list = map.get(key);
    if (list) list.push(at);
    else map.set(key, [at]);
  };
  sheet.forEach((rule, at) => {
    // Cada seletor vai para a chave mais seletiva dele (id, depois a 1ª classe, depois a tag): o elemento que casa com o seletor tem essa chave.
    for (const s of rule.selectors) {
      if (s.id !== null) put(byId, s.id, at);
      else if (s.classes.length > 0) put(byClass, s.classes[0]!, at);
      else if (s.tag !== null) put(byTag, s.tag, at);
      else universal.push(at);
    }
  });
  const built: RuleIndex = { universal, byTag, byId, byClass };
  RULE_INDEXES.set(sheet, built);
  return built;
}

/**
 * As regras da folha que podem casar com o elemento (quem confere o seletor é o laço do `computeStyle`), na ordem da folha: o resultado é o mesmo de percorrer todas, sem pagar
 * por todas em cada elemento (5000 regras `.cN` e 5000 `rect` eram 1,6 s; 20.000 e 10.000, 18,7 s).
 */
function rulesFor(sheet: readonly CssRule[], tag: string, id: string | undefined, classes: readonly string[]): CssRule[] {
  if (sheet.length === 0) return [];
  const index = indexOfRules(sheet);
  const found = new Set<number>(index.universal);
  for (const at of index.byTag.get(tag) ?? []) found.add(at);
  if (id !== undefined) for (const at of index.byId.get(id) ?? []) found.add(at);
  for (const c of classes) for (const at of index.byClass.get(c) ?? []) found.add(at);
  return [...found].sort((a, b) => a - b).map((at) => sheet[at]!);
}

/** O `url(…)` do começo do valor: o endereço (sem aspas) e o que vem depois dele; null se o valor não começa por um `url(…)` fechado. */
function parseUrl(value: string): { readonly ref: string; readonly rest: string } | null {
  // Os espaços depois do `url(` saem à parte: dentro do mesmo padrão, o `\s*` de antes e o de depois do endereço vazio disputam a mesma fileira de espaços e, se o `)` falta,
  // cada divisão é tentada (o quadrado do tamanho).
  const head = /^url\(\s*/i.exec(value);
  const url = head ? /^(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)\s*([\s\S]*)$/.exec(value.slice(head[0].length)) : null;
  return url ? { ref: url[1] ?? url[2] ?? url[3] ?? '', rest: url[4]!.trim() } : null;
}

/** `clip-path` e `mask`: `none` ou `url(#id)` sozinho; a forma básica, a caixa e o `url` de outro arquivo dão null (a nota de propriedade ignorada). */
function referenceOf(value: string): SvgReference | null {
  if (value.toLowerCase() === 'none') return NO_REFERENCE;
  const url = parseUrl(value);
  return url && url.rest === '' && url.ref.startsWith('#') && url.ref.length > 1 ? { kind: 'url', id: url.ref.slice(1) } : null;
}

function parsePaint(value: string, color: Rgba): SvgPaint | null {
  if (value.toLowerCase() === 'none') return { kind: 'none' };
  const url = parseUrl(value);
  if (url) {
    const { ref, rest } = url;
    // No SVG 1.1 a reserva é só `none`, `currentColor` ou uma cor, nunca outro `url()`: sem recursão, `url(#a) url(#a) …` com milhares de repetições não estoura a pilha nem
    // relê o resto inteiro a cada nível (o quadrado do tamanho).
    const fallback: SvgPaint | null = rest === '' ? null : rest.toLowerCase() === 'none' ? { kind: 'none' } : colorPaint(rest, color);
    if (rest !== '' && fallback === null) return null;
    return { kind: 'server', id: ref.startsWith('#') ? ref.slice(1) : ref, fallback };
  }
  return colorPaint(value, color);
}
function colorPaint(value: string, color: Rgba): SvgPaint | null {
  const rgba = parseSvgColor(value, color);
  return rgba ? { kind: 'color', rgba } : null;
}
const opacityOf = (value: string): number | null => {
  const f = fractionOf(value);
  return f === null ? null : clamp(f, 0, 1);
};
const keyword = <T extends string>(...words: T[]) => (value: string): T | null => {
  const low = value.toLowerCase() as T;
  return words.includes(low) ? low : null;
};

// ---- O texto ----

/** No máximo isto de famílias e de caracteres do valor de `font-family` são lidos (o resto nem é percorrido), e o nome de uma família é cortado nisto. */
export const SVG_FONT_FAMILY_LIMIT = 32;
export const SVG_FONT_NAME_LIMIT = 128;
const FONT_VALUE_LIMIT = 4096;
const GENERIC_FAMILIES = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace']);

/**
 * A lista de `font-family`: nomes separados por vírgula, entre aspas ou em palavras soltas (os espaços se juntam); a palavra-chave genérica só vale sem aspas, sem diferenciar maiúsculas.
 * Lê até SVG_FONT_FAMILY_LIMIT famílias e os primeiros 4.096 caracteres; o nome é cortado em SVG_FONT_NAME_LIMIT. Nunca lança; null só quando nada da lista foi lido.
 */
export function parseFontFamily(value: string): readonly SvgFontFamily[] | null {
  const text = value.length > FONT_VALUE_LIMIT ? value.slice(0, FONT_VALUE_LIMIT) : value;
  const out: SvgFontFamily[] = [];
  let at = 0;
  while (at < text.length && out.length < SVG_FONT_FAMILY_LIMIT) {
    while (at < text.length && /\s/.test(text[at]!)) at++;
    if (at >= text.length) break;
    const quote = text[at]!;
    let name = '';
    let generic = false;
    if (quote === '"' || quote === "'") {
      at++;
      while (at < text.length) {
        const c = text[at++]!;
        if (c === quote) break;
        const next = c === '\\' && at < text.length ? text[at++]! : c;
        if (name.length < SVG_FONT_NAME_LIMIT) name += next;
      }
      const comma = text.indexOf(',', at);
      at = comma < 0 ? text.length : comma + 1;
    } else {
      const comma = text.indexOf(',', at);
      const end = comma < 0 ? text.length : comma;
      name = text.slice(at, end).split(/\s+/).filter((w) => w !== '').join(' ').slice(0, SVG_FONT_NAME_LIMIT);
      generic = GENERIC_FAMILIES.has(name.toLowerCase());
      if (generic) name = name.toLowerCase();
      at = end + 1;
    }
    if (name !== '') out.push({ name, generic });
  }
  return out.length > 0 ? out : null;
}

const FONT_SIZE_WORDS: Readonly<Record<string, number>> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 };

/** `font-size` em px: palavra, comprimento (`em`, `ex` e `%` pelo tamanho do pai), `larger` e `smaller` por 1,2; negativo e o que não lê dão null. */
function parseFontSize(value: string, parentSize: number): number | null {
  const low = value.toLowerCase();
  if (Object.hasOwn(FONT_SIZE_WORDS, low)) return FONT_SIZE_WORDS[low]!;
  if (low === 'larger') return parentSize * 1.2;
  if (low === 'smaller') return parentSize / 1.2;
  const length = readLength(value, parentSize);
  if (length === null) return null;
  const px = length.percent ? (length.value * parentSize) / 100 : length.value;
  return Number.isFinite(px) && px >= 0 ? px : null;
}

/** `font-weight`: 1 a 1000, `normal`, `bold`, e `bolder` e `lighter` pela tabela do CSS sobre o peso do pai. */
function parseFontWeight(value: string, parentWeight: number): number | null {
  const low = value.toLowerCase();
  if (low === 'normal') return 400;
  if (low === 'bold') return 700;
  if (low === 'bolder') return parentWeight < 350 ? 400 : parentWeight < 550 ? 700 : 900;
  if (low === 'lighter') return parentWeight < 550 ? 100 : parentWeight < 750 ? 400 : 700;
  if (!NUMBER_ONLY.test(low)) return null;
  const n = Number(low);
  return n >= 1 && n <= 1000 ? n : null;
}

const OBLIQUE = new RegExp(`^oblique(?:\\s+${NUMBER_SOURCE}(?:deg|grad|rad|turn))?$`);
/** `font-style`: italic e oblique (com ou sem ângulo) são itálico. */
const parseFontStyle = (value: string): boolean | null => {
  const low = value.toLowerCase();
  return low === 'normal' ? false : low === 'italic' || OBLIQUE.test(low) ? true : null;
};

/** `letter-spacing`: `normal` é 0; comprimento em px, `em` e `ex` pelo `font-size` do próprio elemento (a porcentagem não vale). */
function parseLetterSpacing(value: string, ownSize: number): number | null {
  if (value.toLowerCase() === 'normal') return 0;
  const length = readLength(value, ownSize);
  return length !== null && !length.percent && Number.isFinite(length.value) ? length.value : null;
}

/** O valor com as palavras separadas por espaço fora de aspas e de parênteses. */
function wordsOutside(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = '';
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
      if (start < 0) start = i;
    } else if (c === '(') {
      depth++;
      if (start < 0) start = i;
    } else if (c === ')') depth = Math.max(0, depth - 1);
    else if (/\s/.test(c) && depth === 0) {
      if (start >= 0) out.push(text.slice(start, i));
      start = -1;
    } else if (start < 0) start = i;
  }
  if (start >= 0) out.push(text.slice(start));
  return out;
}

const FONT_STRETCH_WORDS = new Set(['ultra-condensed', 'extra-condensed', 'condensed', 'semi-condensed', 'semi-expanded', 'expanded', 'extra-expanded', 'ultra-expanded']);
const SYSTEM_FONT_WORDS = new Set(['caption', 'icon', 'menu', 'message-box', 'small-caption', 'status-bar']);
const FONT_ANGLE = new RegExp(`^${NUMBER_SOURCE}(?:deg|grad|rad|turn)$`, 'i');
const FONT_LONGHANDS = ['font-style', 'font-variant', 'font-weight', 'font-stretch', 'font-size', 'font-family'] as const;

/** O tamanho do atalho `font`: palavra, ou comprimento com unidade (ou 0), ou porcentagem. */
const isShorthandSize = (token: string): boolean => {
  const low = token.toLowerCase();
  if (Object.hasOwn(FONT_SIZE_WORDS, low) || low === 'larger' || low === 'smaller') return true;
  const length = readLength(token);
  return length !== null && length.value >= 0 && (length.percent || /[a-z]$/i.test(token) || length.value === 0);
};

/**
 * O atalho `font` do CSS (`[estilo] [variante] [peso] [stretch] tamanho[/altura-da-linha] família`) em declarações das propriedades longas: as que não vêm voltam ao valor inicial. null = a
 * declaração não existe (fonte do sistema, sem tamanho ou sem família).
 */
function expandFont(whole: string): readonly (readonly [string, string])[] | null {
  // Como o `font-family`: só os primeiros 4.096 caracteres do valor são lidos (um atalho de 1 MB numa regra que casa com 10.000 elementos não se percorre 10.000 vezes).
  const value = whole.length > FONT_VALUE_LIMIT ? whole.slice(0, FONT_VALUE_LIMIT) : whole;
  const lowered = value.trim().toLowerCase();
  if (lowered === 'inherit' || lowered === 'initial' || lowered === 'unset') return FONT_LONGHANDS.map((p) => [p, lowered] as const);
  if (SYSTEM_FONT_WORDS.has(lowered)) return null;
  const tokens = wordsOutside(value);
  let [style, variant, weight, stretch] = ['normal', 'normal', 'normal', 'normal'];
  let at = 0;
  for (; at < tokens.length; at++) {
    const t = tokens[at]!.toLowerCase();
    if (t === 'normal') continue;
    if (t === 'italic') style = 'italic';
    else if (t === 'oblique') {
      style = 'oblique';
      if (FONT_ANGLE.test(tokens[at + 1] ?? '')) at++;
    } else if (t === 'small-caps') variant = t;
    else if (t === 'bold' || t === 'bolder' || t === 'lighter' || (NUMBER_ONLY.test(t) && Number(t) >= 1 && Number(t) <= 1000)) weight = t;
    else if (FONT_STRETCH_WORDS.has(t)) stretch = t;
    else break;
  }
  const sizeToken = tokens[at];
  if (sizeToken === undefined) return null;
  // O tamanho pode vir com a altura da linha colada (`40px/1.2`) ou separada (`40px /1.2`, `40px / 1.2`).
  let size = sizeToken;
  let used = 1;
  const slash = sizeToken.indexOf('/');
  if (slash >= 0) {
    size = sizeToken.slice(0, slash);
    if (slash === sizeToken.length - 1) used = 2;
  } else if (tokens[at + 1]?.startsWith('/')) used = tokens[at + 1] === '/' ? 3 : 2;
  const family = tokens.slice(at + used).join(' ');
  if (!isShorthandSize(size) || parseFontFamily(family) === null) return null;
  return [['font-style', style!], ['font-variant', variant!], ['font-weight', weight!], ['font-stretch', stretch!], ['font-size', size], ['font-family', family]];
}

/**
 * O estilo computado de `el` a partir do do pai. Fontes, da mais fraca à mais forte: o atributo de apresentação; as regras de `sheet` (`!important`, depois especificidade
 * id/classe/tipo, depois a ordem); o `style` inline; o `!important` da folha vence o inline comum e o `!important` inline vence tudo. `inherit`, `initial` e `unset` valem; valor inválido
 * é como se a declaração não existisse. `ignored` recebe o nome de cada propriedade ignorada que o elemento usa. `viewport` resolve a `stroke-width` em porcentagem.
 */
export function computeStyle(el: XmlElement, parent: SvgStyle, sheet: readonly CssRule[], ignored: (property: string) => void, viewport: Viewport = { width: 100, height: 100 }): SvgStyle {
  const byProperty = new Map<string, Candidate[]>();
  const add = (property: string, candidate: Candidate): void => {
    const list = byProperty.get(property);
    if (list) list.push(candidate);
    else byProperty.set(property, [candidate]);
  };
  let id: string | undefined;
  let classes: string[] = [];
  for (const a of el.attributes) {
    if (a.ns !== null) continue;
    if (a.name === 'id') id = a.value;
    else if (a.name === 'class') classes = a.value.split(/\s+/).filter((c) => c !== '');
    else if (READ.has(a.name) || IGNORED_PRESENTATION.has(a.name)) add(a.name, { value: a.value, tier: ATTRIBUTE, specificity: NO_SPECIFICITY, order: 0 });
  }
  const known = (property: string): boolean => READ.has(property) || IGNORED_PRESENTATION.has(property) || IGNORED_CSS_ONLY.has(property);
  /** Uma declaração do CSS; o atalho `font` vira as propriedades longas com o mesmo nível, a mesma especificidade e a mesma ordem (a declaração de depois, na mesma regra, vence). */
  const addDeclaration = (d: CssDeclaration, where: Omit<Candidate, 'value'>): void => {
    if (d.property !== 'font') {
      if (known(d.property)) add(d.property, { value: d.value, ...where });
      return;
    }
    for (const [property, value] of expandFont(d.value) ?? []) add(property, { value, ...where });
  };
  for (const rule of rulesFor(sheet, el.local, id, classes)) {
    let best: CssSelector | null = null;
    for (const s of rule.selectors) {
      if (s.tag !== null && s.tag !== el.local) continue;
      if (s.id !== null && s.id !== id) continue;
      if (!s.classes.every((c) => classes.includes(c))) continue;
      if (best === null || s.specificity[0] > best.specificity[0] || (s.specificity[0] === best.specificity[0] && (s.specificity[1] > best.specificity[1] || (s.specificity[1] === best.specificity[1] && s.specificity[2] > best.specificity[2])))) best = s;
    }
    if (!best) continue;
    // A ordem leva o índice da declaração dentro da regra: a repetida de depois vence (`fill:#fff;fill:rgba(…)`), como no `style` inline.
    const { specificity } = best;
    rule.declarations.forEach((d, k) => addDeclaration(d, { tier: d.important ? SHEET_IMPORTANT : SHEET, specificity, order: rule.order * DECLARATION_SLOTS + k }));
  }
  const inline = attributeOf(el, 'style');
  if (inline !== undefined) parseDeclarations(inline).forEach((d, k) => addDeclaration(d, { tier: d.important ? INLINE_IMPORTANT : INLINE, specificity: NO_SPECIFICITY, order: k }));

  /** O primeiro valor, do mais forte ao mais fraco, que a propriedade entende; sem nenhum, o herdado ou o inicial. */
  const resolve = <T>(property: string, inherited: boolean, initial: T, from: T, parse: (value: string) => T | null): T => {
    const list = byProperty.get(property);
    const fallback = inherited ? from : initial;
    if (!list) return fallback;
    for (const c of [...list].sort(stronger)) {
      const value = c.value.trim();
      // As palavras `inherit`, `initial` e `unset` têm no máximo 7 letras: o valor maior não as é, e não se percorre inteiro (um `font-family` de 1 MB numa regra que casa com 10.000 elementos).
      const low = value.length <= 7 ? value.toLowerCase() : value;
      if (low === 'inherit') return from;
      if (low === 'initial') return initial;
      if (low === 'unset') return fallback;
      const parsed = parse(value);
      if (parsed !== null) return parsed;
    }
    return fallback;
  };

  const color = resolve<Rgba>('color', true, BLACK, parent.color, (v) => parseSvgColor(v, parent.color));
  const paint = (property: string, initial: SvgPaint, from: SvgPaint) => resolve<SvgPaint>(property, true, initial, from, (v) => parsePaint(v, color));
  const fontSize = resolve<number>('font-size', true, INITIAL_SVG_STYLE.fontSize, parent.fontSize, (v) => parseFontSize(v, parent.fontSize));
  const miter = (v: string): number | null => {
    const n = NUMBER_ONLY.test(v) ? Number(v) : NaN;
    return n >= 1 ? n : null;
  };
  const width = (v: string): number | null => {
    const w = parseLength(v, 'other', viewport);
    return w !== null && w >= 0 ? w : null;
  };
  const dash = (v: string): boolean | null => {
    if (v.toLowerCase() === 'none') return false;
    const lengths = splitOutside(v.replace(/\s+/g, ' ').trim(), ',').flatMap((x) => x.trim().split(' ')).map((x) => parseLength(x, 'other', viewport));
    if (lengths.some((n) => n === null || n < 0)) return null;
    return lengths.reduce((sum: number, n) => sum + (n ?? 0), 0) > 0;
  };

  for (const property of byProperty.keys()) {
    if (READ.has(property) && !CHECKED.has(property)) continue;
    const winner = [...byProperty.get(property)!].sort(stronger)[0]!;
    if (property === 'vector-effect') {
      const low = winner.value.trim().toLowerCase();
      if (low !== 'none' && low !== 'non-scaling-stroke' && !INITIAL_WORDS.has(low)) ignored(property);
    } else if (property === 'clip-path' || property === 'mask') {
      const text = winner.value.trim();
      if (referenceOf(text) === null && !INITIAL_WORDS.has(text.toLowerCase())) ignored(property);
    } else {
      const low = winner.value.trim().toLowerCase();
      if (!INITIAL_WORDS.has(low) && !NEUTRAL_TEXT[property]?.(low)) ignored(property);
    }
  }

  return {
    fill: paint('fill', INITIAL_SVG_STYLE.fill, parent.fill),
    fillOpacity: resolve('fill-opacity', true, 1, parent.fillOpacity, opacityOf),
    fillRule: resolve('fill-rule', true, 'nonzero', parent.fillRule, keyword<'nonzero' | 'evenodd'>('nonzero', 'evenodd')),
    stroke: paint('stroke', INITIAL_SVG_STYLE.stroke, parent.stroke),
    strokeOpacity: resolve('stroke-opacity', true, 1, parent.strokeOpacity, opacityOf),
    strokeWidth: resolve('stroke-width', true, 1, parent.strokeWidth, width),
    linecap: resolve('stroke-linecap', true, 'butt', parent.linecap, keyword<'butt' | 'round' | 'square'>('butt', 'round', 'square')),
    linejoin: resolve<'miter' | 'round' | 'bevel'>('stroke-linejoin', true, 'miter', parent.linejoin, (v) => {
      const word = keyword('miter', 'round', 'bevel', 'miter-clip', 'arcs')(v);
      return word === null ? null : word === 'miter-clip' || word === 'arcs' ? 'miter' : word;
    }),
    miterlimit: resolve('stroke-miterlimit', true, 4, parent.miterlimit, miter),
    dashed: resolve('stroke-dasharray', true, false, parent.dashed, dash),
    nonScaling: resolve('vector-effect', false, false, parent.nonScaling, (v) => (v.toLowerCase() === 'non-scaling-stroke' ? true : v.toLowerCase() === 'none' ? false : null)),
    opacity: resolve('opacity', false, 1, parent.opacity, opacityOf),
    display: resolve('display', false, true, parent.display, (v) => (/^[a-z-]+$/i.test(v) ? v.toLowerCase() !== 'none' : null)),
    visible: resolve('visibility', true, true, parent.visible, (v) => {
      const word = keyword('visible', 'hidden', 'collapse')(v);
      return word === null ? null : word === 'visible';
    }),
    color,
    stopColor: resolve<Rgba>('stop-color', false, BLACK, parent.stopColor, (v) => parseSvgColor(v, color)),
    stopOpacity: resolve('stop-opacity', false, 1, parent.stopOpacity, opacityOf),
    linearRGB: resolve('color-interpolation', true, false, parent.linearRGB, (v) => {
      const word = keyword('srgb', 'linearrgb', 'auto')(v);
      return word === null ? null : word === 'linearrgb';
    }),
    clipPath: resolve<SvgReference>('clip-path', false, NO_REFERENCE, parent.clipPath, referenceOf),
    mask: resolve<SvgReference>('mask', false, NO_REFERENCE, parent.mask, referenceOf),
    clipRule: resolve('clip-rule', true, 'nonzero', parent.clipRule, keyword<'nonzero' | 'evenodd'>('nonzero', 'evenodd')),
    maskType: resolve('mask-type', false, 'luminance', parent.maskType, keyword<'luminance' | 'alpha'>('luminance', 'alpha')),
    // O padrão do `svg` e do `symbol` é recortar (a folha de estilo do navegador: `overflow: hidden`); `visible` e `auto` não recortam.
    overflowClips: resolve('overflow', false, el.local === 'svg' || el.local === 'symbol', parent.overflowClips, (v) => {
      const word = keyword('visible', 'hidden', 'scroll', 'clip', 'auto')(v);
      return word === null ? null : word === 'hidden' || word === 'scroll' || word === 'clip';
    }),
    fontFamily: resolve<readonly SvgFontFamily[]>('font-family', true, INITIAL_SVG_STYLE.fontFamily, parent.fontFamily, parseFontFamily),
    fontSize,
    fontWeight: resolve('font-weight', true, INITIAL_SVG_STYLE.fontWeight, parent.fontWeight, (v) => parseFontWeight(v, parent.fontWeight)),
    italic: resolve('font-style', true, false, parent.italic, parseFontStyle),
    textAnchor: resolve('text-anchor', true, 'start', parent.textAnchor, keyword<'start' | 'middle' | 'end'>('start', 'middle', 'end')),
    letterSpacing: resolve('letter-spacing', true, 0, parent.letterSpacing, (v) => parseLetterSpacing(v, fontSize)),
    kerning: resolve('font-kerning', true, true, parent.kerning, (v) => {
      const word = keyword('auto', 'normal', 'none')(v);
      return word === null ? null : word !== 'none';
    }),
    vertical: resolve('writing-mode', true, false, parent.vertical, (v) => {
      const low = v.toLowerCase();
      return ['lr', 'lr-tb', 'rl', 'rl-tb', 'horizontal-tb'].includes(low) ? false : ['tb', 'tb-rl', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr'].includes(low) ? true : null;
    }),
  };
}
