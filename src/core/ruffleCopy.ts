// A cópia do Flush do ruffle.js (o player do Test Movie e da prévia no navegador). Os textos do painel de falha e duas mensagens que citam o original
// são trocados por textos do Flush; o painel perde o rodapé e os detalhes (texto dinâmico que não dá para limpar). O que o filme toca não muda.
// Puro (string → string): quem lê e grava o arquivo é o vite.config.ts.

/** O idioma em que o Ruffle cai quando a chave falta no idioma negociado (chave por chave). */
export const RUFFLE_FALLBACK_LOCALE = 'en-US';

/** O título e o corpo do painel de falha do player, em inglês como a interface. */
export const FLUSH_PLAYER_FAILURE_TITLE = 'Flush cannot play this SWF';
export const FLUSH_PLAYER_FAILURE_TEXT = 'The file may be damaged, or the player could not start.';

/** As chaves `error-*` do en-US que trazem texto: todas recebem o mesmo corpo. */
const ERROR_KEYS_WITH_TEXT = [
  'error-canvas-reload',
  'error-file-protocol',
  'error-javascript-config',
  'error-wasm-not-found',
  'error-wasm-mime-type',
  'error-invalid-swf',
  'error-swf-fetch',
  'error-swf-cors',
  'error-wasm-cors',
  'error-wasm-invalid',
  'error-wasm-download',
  'error-wasm-disabled-on-edge',
  'error-wasm-unsupported-browser',
  'error-javascript-conflict',
  'error-csp-conflict',
  'error-url-invalid',
  'error-unknown',
];

/**
 * As chaves que a cópia troca no en-US e tira dos outros idiomas: chave → valor FTL (o que vem depois do `=`; o valor de várias linhas começa com
 * quebra de linha e leva 4 espaços de recuo). A que falta no idioma negociado cai no en-US, então a falha sai sempre com o texto do Flush.
 */
export const RUFFLE_TEXT_OVERRIDES: Readonly<Record<string, string>> = {
  'panic-title': FLUSH_PLAYER_FAILURE_TITLE,
  ...Object.fromEntries(ERROR_KEYS_WITH_TEXT.map((k) => [k, FLUSH_PLAYER_FAILURE_TEXT])),
  // O parágrafo extra do conflito de JavaScript sai vazio.
  'error-javascript-conflict-outdated': '{ "" }',
  'message-cant-embed': 'This SWF could not be shown on this page.',
  'message-restored-from-bfcache': '\n    Your browser restored this SWF from a previous session.\n    To start over, reload the page.',
};

/** O CSS acrescentado ao estilo do shadow DOM: esconde o rodapé do painel de falha (links e "View Error Details") e o modal de detalhes. Sem cor. */
export const RUFFLE_COPY_CSS = '#panic-footer,#panic-details-modal{display:none!important}';

/** O comentário na 1ª linha da cópia. */
export const RUFFLE_COPY_NOTICE = '/* Flush: copy of the bundled player with changed texts and a trimmed failure panel; see TERCEIROS.md */\n';

/** idioma → arquivo FTL → texto FTL. */
export type RuffleBundles = Readonly<Record<string, Readonly<Record<string, string>>>>;

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };

/** Lê o literal de texto (aspas, apóstrofos ou crase) que começa em `at`; devolve o valor e o índice depois do fecho. */
function readString(src: string, at: number): { value: string; end: number } {
  const quote = src[at];
  if (quote !== '"' && quote !== "'" && quote !== '`') throw new Error(`Esperava um texto em ${at}, achei ${JSON.stringify(src.slice(at, at + 10))}.`);
  let out = '';
  let i = at + 1;
  while (i < src.length) {
    const c = src[i]!;
    if (c === quote) return { value: out, end: i + 1 };
    if (quote === '`' && c === '$' && src[i + 1] === '{') throw new Error('Um texto do ruffle.js tem ${: a cópia não sabe lê-lo.');
    if (c !== '\\') {
      out += c;
      i++;
      continue;
    }
    const n = src[i + 1]!;
    if (n === 'u') {
      if (src[i + 2] === '{') {
        const close = src.indexOf('}', i + 3);
        out += String.fromCodePoint(parseInt(src.slice(i + 3, close), 16));
        i = close + 1;
      } else {
        out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
        i += 6;
      }
    } else if (n === 'x') {
      out += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16));
      i += 4;
    } else if (n === '\n') {
      i += 2; // continuação de linha
    } else {
      out += SIMPLE_ESCAPES[n] ?? n;
      i += 2;
    }
  }
  throw new Error('Um texto do ruffle.js não fecha.');
}

const OBJECT_START = /\{"[A-Za-z]{2,3}-[A-Za-z]{2,4}":\{(?:"[A-Za-z_-]+\.ftl":|\})/g;

/** Onde o objeto dos textos começa e termina no script; Error se não houver exatamente um. */
function locateBundles(script: string): { start: number; end: number; bundles: Record<string, Record<string, string>> } {
  const found = [...script.matchAll(OBJECT_START)];
  if (found.length === 0) throw new Error('O objeto dos textos do ruffle.js não foi achado.');
  if (found.length > 1) throw new Error('O ruffle.js tem mais de um objeto de textos.');
  const start = found[0]!.index!;
  let i = start;
  const skipSpace = () => {
    while (/\s/.test(script[i] ?? '')) i++;
  };
  const expect = (ch: string) => {
    skipSpace();
    if (script[i] !== ch) throw new Error(`Objeto dos textos: esperava "${ch}" em ${i}.`);
    i++;
  };
  const bundles: Record<string, Record<string, string>> = {};
  expect('{');
  for (;;) {
    skipSpace();
    if (script[i] === '}') {
      i++;
      break;
    }
    const locale = readString(script, i);
    i = locale.end;
    expect(':');
    expect('{');
    const files: Record<string, string> = {};
    for (;;) {
      skipSpace();
      if (script[i] === '}') {
        i++;
        break;
      }
      const name = readString(script, i);
      i = name.end;
      expect(':');
      skipSpace();
      const text = readString(script, i);
      i = text.end;
      files[name.value] = text.value;
      skipSpace();
      if (script[i] === ',') i++;
    }
    bundles[locale.value] = files;
    skipSpace();
    if (script[i] === ',') i++;
  }
  return { start, end: i, bundles };
}

/**
 * Os textos do ruffle.js: o objeto literal cujas chaves são idiomas (`xx-YY`) e cada valor um objeto `*.ftl` → texto, achado pelo
 * `{"<idioma>":{"<arquivo>.ftl":` (exatamente um no script). Valores em aspas ou crase, com os escapes do JS decodificados.
 * Error se não achar, se achar mais de um, se um template tiver `${` ou se o literal não fechar.
 */
export function ruffleBundles(script: string): RuffleBundles {
  return locateBundles(script).bundles;
}

/** Onde o objeto dos textos começa e termina no script (a prova de que a cópia só muda ali). */
export function ruffleBundlesSpan(script: string): { readonly start: number; readonly end: number } {
  const { start, end } = locateBundles(script);
  return { start, end };
}

interface FtlGroup {
  readonly key: string | null;
  readonly lines: string[];
}

/** As linhas do FTL em grupos: uma entrada começa numa linha `chave =` sem recuo e leva as seguintes com recuo ou em branco. */
function ftlGroups(ftl: string): FtlGroup[] {
  const groups: FtlGroup[] = [];
  let current: FtlGroup | null = null;
  for (const line of ftl.split('\n')) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*)\s*=/.exec(line);
    if (m) {
      current = { key: m[1]!, lines: [line] };
      groups.push(current);
    } else if (current && (line === '' || /^\s/.test(line))) current.lines.push(line);
    else {
      current = { key: null, lines: [line] };
      groups.push(current);
    }
  }
  return groups;
}

/**
 * As entradas de um texto FTL na ordem: uma entrada começa numa linha `chave =` (sem recuo) e leva as linhas seguintes com recuo ou em
 * branco até a próxima sem recuo. `text` é a entrada inteira, com a 1ª linha e as de continuação (valores e variantes), sem as linhas em branco do fim.
 */
export function ftlEntries(ftl: string): readonly { readonly key: string; readonly text: string }[] {
  return ftlGroups(ftl)
    .filter((g): g is FtlGroup & { key: string } => g.key !== null)
    .map((g) => ({ key: g.key, text: g.lines.join('\n').replace(/\s+$/, '') }));
}

const entryText = (key: string, value: string): string => (value.startsWith('\n') ? `${key} =${value}` : `${key} = ${value}`);

/** O FTL com as chaves de RUFFLE_TEXT_OVERRIDES trocadas (en-US) ou tiradas (os outros idiomas); o resto fica como está. */
function rewriteFtl(ftl: string, isFallback: boolean): string {
  return ftlGroups(ftl)
    .flatMap((g) => {
      if (g.key === null || !(g.key in RUFFLE_TEXT_OVERRIDES)) return [g.lines];
      if (!isFallback) return [];
      const trailing = g.lines.slice(g.lines.findLastIndex((l) => l.trim() !== '') + 1);
      return [[entryText(g.key, RUFFLE_TEXT_OVERRIDES[g.key]!), ...trailing]];
    })
    .flat()
    .join('\n');
}

/** JSON só ASCII: o que não é ASCII vai como \uXXXX (vale como texto de JavaScript). */
const asciiJson = (value: unknown): string => JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const STYLE_START = '`:host{all:initial';

/**
 * A cópia do Flush do ruffle.js: RUFFLE_COPY_NOTICE + o script com (1) o objeto dos textos trocado: no en-US cada chave de RUFFLE_TEXT_OVERRIDES
 * vira `chave = <valor>` no lugar da entrada dela; nos outros idiomas as entradas dessas chaves saem; o objeto volta como JSON só ASCII;
 * (2) RUFFLE_COPY_CSS no fim do template de estilo que começa com `:host{all:initial`. Fora desses dois trechos e do aviso, igual à fonte.
 * Idempotente. Error (o build para) se: o objeto ou o estilo não forem achados; alguma `error-*` do en-US da fonte não estiver em
 * RUFFLE_TEXT_OVERRIDES; alguma chave de RUFFLE_TEXT_OVERRIDES não existir no en-US da fonte.
 */
export function ruffleScriptCopy(script: string): string {
  if (script.startsWith(RUFFLE_COPY_NOTICE)) return script;
  const { start, end, bundles } = locateBundles(script);
  const fallback = bundles[RUFFLE_FALLBACK_LOCALE];
  if (!fallback) throw new Error(`O ruffle.js não tem o idioma ${RUFFLE_FALLBACK_LOCALE}.`);
  const sourceKeys = new Set(Object.values(fallback).flatMap((ftl) => ftlEntries(ftl).map((e) => e.key)));
  for (const k of sourceKeys) if (k.startsWith('error-') && !(k in RUFFLE_TEXT_OVERRIDES)) throw new Error(`A chave ${k} do ruffle.js não tem texto do Flush.`);
  for (const k of Object.keys(RUFFLE_TEXT_OVERRIDES)) if (!sourceKeys.has(k)) throw new Error(`A chave ${k} da troca não existe no ruffle.js.`);
  const rewritten = Object.fromEntries(
    Object.entries(bundles).map(([locale, files]) => [locale, Object.fromEntries(Object.entries(files).map(([name, ftl]) => [name, rewriteFtl(ftl, locale === RUFFLE_FALLBACK_LOCALE)]))]),
  );
  const withTexts = script.slice(0, start) + asciiJson(rewritten) + script.slice(end);
  const styleAt = withTexts.indexOf(STYLE_START);
  if (styleAt < 0) throw new Error('O estilo do shadow DOM do ruffle.js não foi achado.');
  let close = styleAt + 1;
  while (close < withTexts.length && withTexts[close] !== '`') close += withTexts[close] === '\\' ? 2 : 1;
  if (close >= withTexts.length) throw new Error('O estilo do shadow DOM do ruffle.js não fecha.');
  return RUFFLE_COPY_NOTICE + withTexts.slice(0, close) + RUFFLE_COPY_CSS + withTexts.slice(close);
}
