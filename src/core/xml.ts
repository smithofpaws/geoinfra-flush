// Leitor de XML puro: sem DOM, sem recursão (pilha explícita), linear no tamanho do texto e sem buscar nada fora dele. Lê elementos, atributos,
// texto, CDATA, comentários, instruções, DOCTYPE com entidades internas e namespaces; não conhece SVG (o XFL lê o `DOMDocument.xml` com ele). Nunca
// lança: o arquivo malformado dá `ok: false` com a linha e a coluna (1-based) de onde o erro foi visto.

export interface XmlAttribute {
  /** Como escrito ("xlink:href"). */
  readonly name: string;
  /** Sem o prefixo. */
  readonly local: string;
  /** O namespace resolvido; null = sem namespace (atributo sem prefixo). */
  readonly ns: string | null;
  readonly value: string;
}
export interface XmlText {
  readonly kind: 'text';
  readonly text: string;
}
export interface XmlElement {
  readonly kind: 'element';
  /** Como escrito ("inkscape:label"). */
  readonly name: string;
  /** Sem o prefixo. */
  readonly local: string;
  /** Resolvido pelo escopo de xmlns; null = nenhum. */
  readonly ns: string | null;
  readonly attributes: readonly XmlAttribute[];
  readonly children: readonly XmlNode[];
  /** Do `<` de abertura, 1-based. */
  readonly line: number;
  readonly column: number;
}
export type XmlNode = XmlElement | XmlText;
export interface XmlInstruction {
  readonly target: string;
  readonly data: string;
}
export interface XmlLimits {
  /** Elementos aninhados (o 257º já dá erro). */
  readonly maxDepth: number;
  /** Caracteres que as entidades do DOCTYPE podem produzir, somadas no arquivo todo. */
  readonly maxEntityExpansion: number;
}
export const XML_LIMITS: XmlLimits = { maxDepth: 256, maxEntityExpansion: 1_000_000 };
export interface XmlError {
  readonly message: string;
  readonly line: number;
  readonly column: number;
}
export type XmlParse =
  | { readonly ok: true; readonly root: XmlElement; readonly instructions: readonly XmlInstruction[] }
  | { readonly ok: false; readonly error: XmlError };

export const XML_NS = 'http://www.w3.org/XML/1998/namespace';
export const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

/** "mensagem (line L, column C)". */
export const xmlErrorText = (e: XmlError): string => `${e.message} (line ${e.line}, column ${e.column})`;

// Sem parameter property: o importa este arquivo direto pelo Node, que só apaga tipos.
class Failure {
  readonly message: string;
  readonly at: number;
  constructor(message: string, at: number) {
    this.message = message;
    this.at = at;
  }
}

const NAME_START = '[:A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}]';
const NAME_CHAR = `${NAME_START.slice(0, -1)}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]`;
const NAME_SOURCE = `${NAME_START}${NAME_CHAR}*`;
/** O nome a partir de `lastIndex` (sticky). */
const NAME_AT = new RegExp(NAME_SOURCE, 'uy');
const NAME_WHOLE = new RegExp(`^${NAME_SOURCE}$`, 'u');
/** Caractere que o XML 1.0 proíbe: controles menos tab, LF e CR, U+FFFE, U+FFFF e substituto solto (com a flag u, `\p{Cs}` só pega o solto). */
const BAD_CHAR = new RegExp(`[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F${String.fromCharCode(0xfffe, 0xffff)}]|\\p{Cs}`, 'u');

const PREDEFINED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const isXmlChar = (c: number): boolean => c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);
const isSpace = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n';
const hex4 = (c: number): string => c.toString(16).toUpperCase().padStart(4, '0');
/** Um nome do arquivo numa mensagem de erro: no máximo 40 caracteres (o nome de um elemento pode ter milhões). */
export const shown = (name: string): string => (name.length > 40 ? `${name.slice(0, 40)}…` : name);

interface Entity {
  readonly value: string;
  readonly external: boolean;
  resolved?: string;
  busy?: boolean;
}

/** O elemento aberto: filhos e texto pendente (o texto vizinho e o CDATA viram um nó só). */
interface Frame {
  readonly name: string;
  readonly local: string;
  readonly ns: string | null;
  readonly attributes: XmlAttribute[];
  readonly children: XmlNode[];
  readonly line: number;
  readonly column: number;
  readonly at: number;
  /** Só os xmlns do próprio elemento (null = nenhum): copiar o escopo inteiro a cada elemento era o quadrado do número de prefixos. */
  readonly decl: ReadonlyMap<string, string | null> | null;
  pending: string;
}

/** Onde cada linha começa (o texto já com só \n). */
function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let k = text.indexOf('\n'); k >= 0; k = text.indexOf('\n', k + 1)) starts.push(k + 1);
  return starts;
}
/** A linha e a coluna (1-based) do índice `at`. */
function placeIn(starts: readonly number[], at: number): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= at) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: at - starts[lo]! + 1 };
}

/** Lê o texto já normalizado (sem BOM e com só \n); lança Failure no primeiro erro. */
function parseText(text: string, lim: XmlLimits): { root: XmlElement; instructions: XmlInstruction[] } {
  const n = text.length;
  function fail(message: string, at: number): never {
    throw new Failure(message, at);
  }
  const bad = BAD_CHAR.exec(text);
  if (bad) fail(`Invalid character U+${hex4(bad[0].codePointAt(0)!)}`, bad.index);

  let starts: number[] | null = null;
  const position = (at: number): { line: number; column: number } => placeIn((starts ??= lineStartsOf(text)), at);

  // ---- Entidades ----
  const entities = new Map<string, Entity>();
  let expanded = 0;
  const charge = (length: number, at: number): void => {
    expanded += length;
    if (expanded > lim.maxEntityExpansion) fail('Entity expansion is too large', at);
  };
  const resolveEntity = (name: string, at: number, depth: number): string => {
    const def = entities.get(name);
    if (!def) return fail(`Undefined entity "&${shown(name)};"`, at);
    if (def.external) return fail(`External entity "&${shown(name)};" is not allowed`, at);
    if (def.resolved !== undefined) {
      charge(def.resolved.length, at);
      return def.resolved;
    }
    if (def.busy || depth > 32) return fail(`Entity "&${shown(name)};" is recursive or nested too deeply`, at);
    if (def.value.includes('<')) return fail(`Entity "&${shown(name)};" contains markup`, at);
    def.busy = true;
    const value = expand(def.value, at, depth + 1);
    def.busy = false;
    def.resolved = value;
    charge(value.length, at);
    return value;
  };
  /** O texto com as referências a `&…;` trocadas; `at` é onde `raw` começa no arquivo (para o erro). */
  const expand = (raw: string, at: number, depth: number): string => {
    if (raw.indexOf('&') < 0) return raw;
    let out = '';
    let p = 0;
    for (;;) {
      const amp = raw.indexOf('&', p);
      if (amp < 0) return out + raw.slice(p);
      out += raw.slice(p, amp);
      const semi = raw.indexOf(';', amp + 1);
      const ref = semi < 0 ? '' : raw.slice(amp + 1, semi);
      if (ref === '') return fail('"&" must start an entity reference', at + amp);
      if (ref[0] === '#') {
        const m = /^#(?:x([0-9a-fA-F]{1,8})|([0-9]{1,9}))$/.exec(ref);
        const code = m ? (m[1] ? parseInt(m[1], 16) : parseInt(m[2]!, 10)) : -1;
        if (!isXmlChar(code)) return fail(`Invalid character reference "&${shown(ref)};"`, at + amp);
        out += String.fromCodePoint(code);
      } else if (Object.hasOwn(PREDEFINED, ref)) out += PREDEFINED[ref];
      else if (NAME_WHOLE.test(ref)) out += resolveEntity(ref, at + amp, depth);
      else return fail('"&" must start an entity reference', at + amp);
      p = semi + 1;
    }
  };

  // ---- DOCTYPE ----
  /** O fim da declaração que começa em `p`: o `>` fora de aspas. */
  const declarationEnd = (p: number): number => {
    for (let k = p; k < n; k++) {
      const c = text[k]!;
      if (c === '"' || c === "'") {
        const q = text.indexOf(c, k + 1);
        if (q < 0) return fail('Unterminated string in the DOCTYPE', k);
        k = q;
      } else if (c === '>') return k;
    }
    return fail('Unterminated declaration in the DOCTYPE', p);
  };
  const skipSpaces = (p: number): number => {
    while (p < n && isSpace(text[p])) p++;
    return p;
  };
  const entityDeclaration = (start: number): number => {
    let p = skipSpaces(start);
    if (p === start) return fail('Invalid entity declaration', p);
    if (text[p] === '%') return declarationEnd(p) + 1;
    NAME_AT.lastIndex = p;
    const m = NAME_AT.exec(text);
    if (!m) return fail('Invalid entity name', p);
    const name = m[0];
    p = skipSpaces(p + name.length);
    const q = text[p];
    if (q === '"' || q === "'") {
      const close = text.indexOf(q, p + 1);
      if (close < 0) return fail('Unterminated entity value', p);
      if (!entities.has(name)) entities.set(name, { value: text.slice(p + 1, close), external: false });
      p = skipSpaces(close + 1);
      if (text[p] !== '>') return fail('Invalid entity declaration', p);
      return p + 1;
    }
    if (!entities.has(name)) entities.set(name, { value: '', external: true });
    return declarationEnd(p) + 1;
  };
  const internalSubset = (start: number): number => {
    let p = start;
    for (;;) {
      p = skipSpaces(p);
      if (p >= n) return fail('Unterminated DOCTYPE', start);
      if (text[p] === ']') return p + 1;
      if (text.startsWith('<!--', p)) {
        const close = text.indexOf('-->', p + 4);
        if (close < 0) return fail('Unterminated comment', p);
        p = close + 3;
      } else if (text.startsWith('<?', p)) {
        const close = text.indexOf('?>', p + 2);
        if (close < 0) return fail('Unterminated processing instruction', p);
        p = close + 2;
      } else if (text.startsWith('<!ENTITY', p)) p = entityDeclaration(p + 8);
      else if (text.startsWith('<!', p)) p = declarationEnd(p) + 1;
      else if (text[p] === '%') {
        const semi = text.indexOf(';', p);
        if (semi < 0) return fail('Invalid parameter entity reference', p);
        p = semi + 1;
      } else return fail('Invalid DOCTYPE internal subset', p);
    }
  };
  const doctype = (start: number): number => {
    for (let p = start + 9; p < n; ) {
      const c = text[p]!;
      if (c === '"' || c === "'") {
        const q = text.indexOf(c, p + 1);
        if (q < 0) return fail('Unterminated string in the DOCTYPE', p);
        p = q + 1;
      } else if (c === '[') p = internalSubset(p + 1);
      else if (c === '>') return p + 1;
      else p++;
    }
    return fail('Unterminated DOCTYPE', start);
  };

  // ---- Elementos ----
  const instructions: XmlInstruction[] = [];
  const stack: Frame[] = [];
  const found: { root: XmlElement | null } = { root: null };
  let seenDoctype = false;
  let i = 0;

  const flush = (frame: Frame): void => {
    if (frame.pending === '') return;
    frame.children.push({ kind: 'text', text: frame.pending });
    frame.pending = '';
  };
  const close = (frame: Frame): void => {
    flush(frame);
    const el: XmlElement = { kind: 'element', name: frame.name, local: frame.local, ns: frame.ns, attributes: frame.attributes, children: frame.children, line: frame.line, column: frame.column };
    const parent = stack[stack.length - 1];
    if (parent) {
      flush(parent);
      parent.children.push(el);
    } else found.root = el;
  };

  /** Divide "p:nome" (ou "nome") e confere a forma. */
  const splitName = (name: string, at: number): { prefix: string | null; local: string } => {
    const colon = name.indexOf(':');
    if (colon < 0) return { prefix: null, local: name };
    const local = name.slice(colon + 1);
    if (colon === 0 || local === '' || local.includes(':')) return fail(`Invalid qualified name "${shown(name)}"`, at);
    return { prefix: name.slice(0, colon), local };
  };

  const startTag = (at: number): number => {
    if (stack.length === 0 && found.root) fail('More than one root element', at);
    if (stack.length + 1 > lim.maxDepth) fail(`Elements are nested more than ${lim.maxDepth} levels deep`, at);
    NAME_AT.lastIndex = at + 1;
    const nm = NAME_AT.exec(text);
    if (!nm) return fail('Invalid element name', at + 1);
    const name = nm[0];
    let p = at + 1 + name.length;
    const raw: { name: string; value: string; at: number }[] = [];
    const seen = new Set<string>();
    let selfClosing = false;
    for (;;) {
      const next = skipSpaces(p);
      const c = text[next];
      if (c === '>') {
        p = next + 1;
        break;
      }
      if (c === '/') {
        if (text[next + 1] !== '>') return fail('Expected ">" after "/"', next + 1);
        p = next + 2;
        selfClosing = true;
        break;
      }
      if (next >= n) return fail('Unexpected end of file inside a tag', next);
      if (next === p) return fail('Expected a space between attributes', next);
      NAME_AT.lastIndex = next;
      const am = NAME_AT.exec(text);
      if (!am) return fail('Invalid attribute name', next);
      const aname = am[0];
      if (seen.has(aname)) return fail(`Duplicate attribute "${shown(aname)}"`, next);
      seen.add(aname);
      p = skipSpaces(next + aname.length);
      if (text[p] !== '=') return fail(`Expected "=" after the attribute name "${shown(aname)}"`, p);
      p = skipSpaces(p + 1);
      const quote = text[p];
      if (quote !== '"' && quote !== "'") return fail('Attribute values must be quoted', p);
      const end = text.indexOf(quote, p + 1);
      if (end < 0) return fail('Unterminated attribute value', p);
      const rawValue = text.slice(p + 1, end);
      const lt = rawValue.indexOf('<');
      if (lt >= 0) return fail('"<" is not allowed in attribute values', p + 1 + lt);
      raw.push({ name: aname, value: expand(rawValue.replace(/[\t\n]/g, ' '), p + 1, 0), at: next });
      p = end + 1;
    }

    // Namespaces: os xmlns do próprio elemento valem para ele e para os atributos.
    let decl: Map<string, string | null> | null = null;
    for (const a of raw) {
      if (a.name !== 'xmlns' && !a.name.startsWith('xmlns:')) continue;
      const prefix = a.name === 'xmlns' ? '' : a.name.slice(6);
      if (prefix === 'xmlns' || (prefix === 'xml' && a.value !== XML_NS)) return fail(`The prefix "${shown(prefix)}" cannot be redeclared`, a.at);
      if (prefix !== '' && a.value === '') return fail(`The namespace of the prefix "${shown(prefix)}" cannot be empty`, a.at);
      (decl ??= new Map()).set(prefix, a.value === '' ? null : a.value);
    }
    // O que o prefixo ('' = o padrão) vale aqui: primeiro os xmlns do elemento que abre, depois, subindo, os dos abertos (no máximo `maxDepth` consultas). undefined = não declarado.
    // O achado fica guardado por elemento: centenas de milhares de atributos do mesmo prefixo, no fundo da pilha, não sobem a pilha a cada um.
    const cache = new Map<string, string | null>();
    const lookup = (prefix: string): string | null | undefined => {
      const hit = cache.get(prefix);
      if (hit !== undefined) return hit;
      let uri = decl?.get(prefix);
      for (let k = stack.length - 1; uri === undefined && k >= 0; k--) uri = stack[k]!.decl?.get(prefix);
      if (uri !== undefined) cache.set(prefix, uri);
      return uri;
    };
    const resolve = (prefix: string | null, at2: number): string | null => {
      if (prefix === null) return null;
      if (prefix === 'xml') return XML_NS;
      const uri = lookup(prefix);
      if (uri === undefined) return fail(`The namespace prefix "${shown(prefix)}" is not declared`, at2);
      return uri;
    };
    const el = splitName(name, at + 1);
    const ns = el.prefix === null ? (lookup('') ?? null) : resolve(el.prefix, at + 1);
    const attributes: XmlAttribute[] = [];
    const keys = new Set<string>();
    for (const a of raw) {
      let local: string;
      let ans: string | null;
      if (a.name === 'xmlns' || a.name.startsWith('xmlns:')) {
        local = a.name === 'xmlns' ? 'xmlns' : a.name.slice(6);
        ans = XMLNS_NS;
      } else {
        const s = splitName(a.name, a.at);
        local = s.local;
        ans = resolve(s.prefix, a.at);
      }
      const key = `${ans ?? ''}|${local}`;
      if (keys.has(key)) return fail(`Duplicate attribute "${shown(a.name)}"`, a.at);
      keys.add(key);
      attributes.push({ name: a.name, local, ns: ans, value: a.value });
    }
    const where = position(at);
    const frame: Frame = { name, local: el.local, ns, attributes, children: [], line: where.line, column: where.column, at, decl, pending: '' };
    if (selfClosing) close(frame);
    else stack.push(frame);
    return p;
  };

  while (i < n) {
    const lt = text.indexOf('<', i);
    const end = lt < 0 ? n : lt;
    if (end > i) {
      const top = stack[stack.length - 1];
      if (top) top.pending += expand(text.slice(i, end), i, 0);
      else {
        for (let k = i; k < end; k++) if (!isSpace(text[k])) fail('Text is not allowed outside the root element', k);
      }
      i = end;
    }
    if (lt < 0) break;
    const top = stack[stack.length - 1];
    if (text.startsWith('<!--', i)) {
      const endc = text.indexOf('-->', i + 4);
      if (endc < 0) fail('Unterminated comment', i);
      i = endc + 3;
    } else if (text.startsWith('<![CDATA[', i)) {
      if (!top) fail('CDATA is not allowed outside the root element', i);
      const endc = text.indexOf(']]>', i + 9);
      if (endc < 0) fail('Unterminated CDATA section', i);
      top!.pending += text.slice(i + 9, endc);
      i = endc + 3;
    } else if (text.startsWith('<!DOCTYPE', i)) {
      if (top || found.root || seenDoctype) fail('The DOCTYPE is not allowed here', i);
      seenDoctype = true;
      i = doctype(i);
    } else if (text.startsWith('<!', i)) {
      fail('Invalid markup', i);
    } else if (text.startsWith('<?', i)) {
      const endp = text.indexOf('?>', i + 2);
      if (endp < 0) fail('Unterminated processing instruction', i);
      NAME_AT.lastIndex = i + 2;
      const tm = NAME_AT.exec(text);
      if (!tm) fail('Invalid processing instruction', i + 2);
      const target = tm![0];
      const after = i + 2 + target.length;
      if (after < endp && !isSpace(text[after])) fail('Invalid processing instruction', after);
      if (target.toLowerCase() === 'xml') {
        if (i !== 0) fail('The XML declaration is allowed only at the start of the file', i);
      } else instructions.push({ target, data: text.slice(after, endp).trimStart() });
      i = endp + 2;
    } else if (text[i + 1] === '/') {
      NAME_AT.lastIndex = i + 2;
      const cm = NAME_AT.exec(text);
      if (!cm) fail('Invalid closing tag', i + 2);
      const name = cm![0];
      const gt = skipSpaces(i + 2 + name.length);
      if (text[gt] !== '>') fail('Expected ">" at the end of the closing tag', gt);
      if (!top) fail(`Unexpected closing tag </${shown(name)}>`, i);
      if (top!.name !== name) fail(`Closing tag </${shown(name)}> does not match <${shown(top!.name)}>`, i);
      stack.pop();
      close(top!);
      i = gt + 1;
    } else i = startTag(i);
  }
  const open = stack[stack.length - 1];
  if (open) fail(`The element <${shown(open.name)}> is not closed`, open.at);
  if (!found.root) return fail('The file has no root element', 0);
  return { root: found.root, instructions };
}

/** Lê o texto XML. Nunca lança; `limits` troca os padrões de XML_LIMITS. O erro leva a linha e a coluna do texto com \r\n e \r trocados por \n (a linha é a do arquivo). */
export function parseXml(input: string, limits: Partial<XmlLimits> = {}): XmlParse {
  const lim: XmlLimits = { ...XML_LIMITS, ...limits };
  // O BOM já saiu em decodeXmlBytes, mas o texto colado pode trazê-lo.
  const text = (input.charCodeAt(0) === 0xfeff ? input.slice(1) : input).replace(/\r\n?/g, '\n');
  try {
    const { root, instructions } = parseText(text, lim);
    return { ok: true, root, instructions };
  } catch (e) {
    if (e instanceof Failure) return { ok: false, error: { message: e.message, ...placeIn(lineStartsOf(text), e.at) } };
    return { ok: false, error: { message: 'The XML could not be read', line: 1, column: 1 } };
  }
}

/** O valor do atributo de nome local `local` no namespace `ns` (ausente = sem namespace); undefined se não há. */
export function attributeOf(el: XmlElement, local: string, ns: string | null = null): string | undefined {
  for (const a of el.attributes) if (a.local === local && a.ns === ns) return a.value;
  return undefined;
}

/** O texto dos filhos diretos (CDATA incluído). */
export function textOf(el: XmlElement): string {
  let out = '';
  for (const c of el.children) if (c.kind === 'text') out += c.text;
  return out;
}

const ENCODINGS: Readonly<Record<string, string>> = {
  'utf-8': 'utf-8',
  utf8: 'utf-8',
  'iso-8859-1': 'windows-1252',
  'iso8859-1': 'windows-1252',
  latin1: 'windows-1252',
  'windows-1252': 'windows-1252',
  cp1252: 'windows-1252',
  'us-ascii': 'windows-1252',
  ascii: 'windows-1252',
};

/** O `encoding` da declaração `<?xml … ?>` do começo dos bytes (ASCII); undefined se não há. */
function declaredEncoding(bytes: Uint8Array): string | undefined {
  let head = '';
  for (let k = 0; k < Math.min(bytes.length, 256); k++) head += String.fromCharCode(bytes[k]!);
  const decl = /^\s*<\?xml\s[^>]*?encoding\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(head);
  return decl ? (decl[1] ?? decl[2]) : undefined;
}

/** Onde cai o primeiro byte inválido: a linha e a coluna do primeiro U+FFFD que a leitura sem rigor deixa. */
function badBytePlace(bytes: Uint8Array, encoding: string): { line: number; column: number } {
  const lossy = new TextDecoder(encoding).decode(bytes);
  const at = lossy.indexOf('�');
  if (at < 0) return { line: 1, column: 1 };
  const before = lossy.slice(0, at);
  const nl = before.lastIndexOf('\n');
  let line = 1;
  for (let k = before.indexOf('\n'); k >= 0; k = before.indexOf('\n', k + 1)) line++;
  return { line, column: before.length - nl };
}

/** Os bytes de um arquivo XML em texto: BOM UTF-8, UTF-16 LE e BE; sem BOM, o `encoding` da declaração (UTF-8 padrão). */
export function decodeXmlBytes(bytes: Uint8Array): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: XmlError } {
  let encoding = 'utf-8';
  let start = 0;
  const [b0, b1, b2] = [bytes[0], bytes[1], bytes[2]];
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) start = 3;
  else if (b0 === 0xff && b1 === 0xfe) [encoding, start] = ['utf-16le', 2];
  else if (b0 === 0xfe && b1 === 0xff) [encoding, start] = ['utf-16be', 2];
  else if (b0 === 0x3c && b1 === 0x00) encoding = 'utf-16le';
  else if (b0 === 0x00 && b1 === 0x3c) encoding = 'utf-16be';
  else {
    const declared = declaredEncoding(bytes);
    if (declared !== undefined) {
      const known = ENCODINGS[declared.toLowerCase()];
      if (!known) return { ok: false, error: { message: `Unsupported encoding "${declared}"`, line: 1, column: 1 } };
      encoding = known;
    }
  }
  const body = bytes.subarray(start);
  try {
    return { ok: true, text: new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(body) };
  } catch {
    try {
      return { ok: false, error: { message: `The file is not valid ${encoding}`, ...badBytePlace(body, encoding) } };
    } catch {
      return { ok: false, error: { message: `Unsupported encoding "${encoding}"`, line: 1, column: 1 } };
    }
  }
}
