// Leitor de dicionários no formato Hunspell (.aff + .dic) e a verificação e as sugestões, escritos do zero a partir da
// documentação do formato (hunspell(5)); nenhum código do Hunspell foi copiado. Puro: recebe os textos já decodificados.
//
// Desempenho: parseHunspell não expande as formas (o pt_BR tem 312 mil radicais e 25 mil linhas de SFX): só indexa as regras (sufixos
// pelo último caractere do `add`, prefixos pelo primeiro) e a verificação desfaz o afixo da palavra e procura o radical.

interface AffixRule {
  readonly flag: string;
  readonly strip: string;
  readonly add: string;
  /** Condição sobre o radical (o fim dele no sufixo, o começo no prefixo); null = qualquer. */
  readonly cond: RegExp | null;
  readonly cross: boolean;
  /** Flags dos afixos que a palavra já afixada ainda aceita. */
  readonly cont: readonly string[];
}

type FlagType = 'default' | 'long' | 'num';

/** Opaco para quem chama: afixos indexados, radicais com flags e as tabelas de sugestão. */
export interface HunspellDictionary {
  readonly words: ReadonlyMap<string, readonly string[]>;
  readonly sfxByLast: ReadonlyMap<string, readonly AffixRule[]>;
  readonly sfxEmpty: readonly AffixRule[];
  readonly pfxByFirst: ReadonlyMap<string, readonly AffixRule[]>;
  readonly pfxEmpty: readonly AffixRule[];
  readonly flagType: FlagType;
  readonly tryChars: string;
  readonly keyRows: readonly string[];
  readonly reps: readonly (readonly [string, string])[];
  readonly maps: readonly (readonly string[])[];
  readonly iconv: readonly (readonly [string, string])[];
  /** Padrões do BREAK; ausente no .aff = o padrão do Hunspell. */
  readonly breaks: readonly string[];
  readonly noSuggest: string | null;
  readonly forbidden: string | null;
  readonly onlyInCompound: string | null;
  readonly needAffix: string | null;
  readonly compoundRules: readonly (readonly CompoundToken[])[];
  readonly compoundMin: number;
  /** Índices preguiçosos do n-grama e do esqueleto de consoantes (só as sugestões usam). */
  readonly lazy: { byLength?: Map<number, string[]>; bySkeleton?: Map<string, string[]> };
}

interface CompoundToken {
  readonly flag: string;
  readonly quant: '' | '*' | '?';
}

const EMPTY_FLAGS: readonly string[] = [];

// ---- Leitura ----

/** Os caracteres (pontos de código) da string; o Hunspell conta o caractere, não a unidade UTF-16. */
const chars = (s: string): string[] => Array.from(s);

/** As flags escritas em `text` segundo o FLAG do .aff. */
function parseFlagList(text: string, type: FlagType): string[] {
  if (text === '') return [];
  if (type === 'num') return text.split(',').filter((f) => f !== '');
  if (type === 'long') {
    const cs = chars(text);
    const out: string[] = [];
    for (let i = 0; i < cs.length; i += 2) out.push(cs.slice(i, i + 2).join(''));
    return out;
  }
  return chars(text);
}

const conditionCache = new Map<string, RegExp | null>();

/** A condição do .aff (`.`, `[abc]`, `[^abc]`, letras) como RegExp ancorada no fim (sufixo) ou no começo (prefixo). */
function conditionOf(cond: string, suffix: boolean): RegExp | null {
  if (cond === '.' || cond === '' || cond === '0') return null;
  const key = (suffix ? 'S' : 'P') + cond;
  const cached = conditionCache.get(key);
  if (cached !== undefined) return cached;
  let src = '';
  let inClass = false;
  for (const ch of chars(cond)) {
    if (inClass) {
      if (ch === ']') inClass = false;
      src += ch === '\\' ? '\\\\' : ch;
    } else if (ch === '[') {
      inClass = true;
      src += ch;
    } else if (ch === '.') src += '.';
    else src += ch.replace(/[\\^$*+?()|{}[\]/]/g, '\\$&');
  }
  let re: RegExp | null = null;
  try {
    re = new RegExp(suffix ? `(?:${src})$` : `^(?:${src})`, 'u');
  } catch {
    re = null;
  }
  conditionCache.set(key, re);
  return re;
}

function indexRules(rules: readonly AffixRule[], suffix: boolean): { byEdge: Map<string, AffixRule[]>; empty: AffixRule[] } {
  const byEdge = new Map<string, AffixRule[]>();
  const empty: AffixRule[] = [];
  for (const r of rules) {
    if (r.add === '') {
      empty.push(r);
      continue;
    }
    const cs = chars(r.add);
    const edge = suffix ? cs[cs.length - 1]! : cs[0]!;
    const list = byEdge.get(edge);
    if (list) list.push(r);
    else byEdge.set(edge, [r]);
  }
  return { byEdge, empty };
}

function parseCompoundRule(text: string, type: FlagType): CompoundToken[] {
  const out: CompoundToken[] = [];
  const cs = chars(text);
  for (let i = 0; i < cs.length; i++) {
    let flag = cs[i]!;
    if (flag === '(') {
      let j = i + 1;
      flag = '';
      while (j < cs.length && cs[j] !== ')') flag += cs[j++];
      i = j;
    }
    let quant: '' | '*' | '?' = '';
    if (cs[i + 1] === '*' || cs[i + 1] === '?') {
      quant = cs[i + 1] as '*' | '?';
      i++;
    }
    out.push({ flag, quant });
  }
  void type;
  return out;
}

/** Lê o .aff e o .dic já decodificados. BOM e a contagem da 1ª linha do .dic são ignorados. Nunca lança: linha inválida é pulada. */
export function parseHunspell(aff: string, dic: string): HunspellDictionary {
  const strip = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);
  let flagType: FlagType = 'default';
  let tryChars = '';
  let keyRows: string[] = [];
  const reps: [string, string][] = [];
  const maps: string[][] = [];
  const iconv: [string, string][] = [];
  const breaks: string[] = [];
  let breakDefined = false;
  const aliases: string[] = [];
  let noSuggest: string | null = null;
  let forbidden: string | null = null;
  let onlyInCompound: string | null = null;
  let needAffix: string | null = null;
  let compoundMin = 3;
  const compoundSrc: string[] = [];
  const sfx: AffixRule[] = [];
  const pfx: AffixRule[] = [];
  // Cabeçalho de afixo aberto: o próximo conjunto de regras herda o `cross`.
  const headers = new Map<string, boolean>();

  const flagIn = (arg: string | undefined): string | null => (arg ? (parseFlagList(arg, flagType)[0] ?? null) : null);
  const isCount = (s: string | undefined) => s !== undefined && /^\d+$/.test(s);

  for (const raw of strip(aff).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const t = line.split(/\s+/);
    const key = t[0]!;
    try {
      switch (key) {
        case 'FLAG':
          flagType = t[1] === 'long' ? 'long' : t[1] === 'num' ? 'num' : 'default';
          break;
        case 'TRY':
          tryChars = t[1] ?? '';
          break;
        case 'KEY':
          keyRows = (t[1] ?? '').split('|');
          break;
        case 'AF':
          if (!isCount(t[1])) aliases.push(t[1] ?? '');
          break;
        case 'REP':
          if (t.length >= 3) reps.push([t[1]!, t[2]!.replace(/_/g, ' ')]);
          break;
        case 'MAP':
          if (t[1] && !isCount(t[1])) {
            const groups: string[] = [];
            const cs = chars(t[1]);
            for (let i = 0; i < cs.length; i++) {
              if (cs[i] === '(') {
                let g = '';
                i++;
                while (i < cs.length && cs[i] !== ')') g += cs[i++];
                groups.push(g);
              } else groups.push(cs[i]!);
            }
            maps.push(groups);
          }
          break;
        case 'ICONV':
          if (t.length >= 3) iconv.push([t[1]!, t[2]!]);
          break;
        case 'BREAK':
          breakDefined = true;
          if (t[1] && !isCount(t[1])) breaks.push(t[1]);
          break;
        case 'NOSUGGEST':
          noSuggest = flagIn(t[1]);
          break;
        case 'FORBIDDENWORD':
          forbidden = flagIn(t[1]);
          break;
        case 'ONLYINCOMPOUND':
          onlyInCompound = flagIn(t[1]);
          break;
        case 'NEEDAFFIX':
        case 'PSEUDOROOT':
          needAffix = flagIn(t[1]);
          break;
        case 'COMPOUNDMIN':
          if (isCount(t[1])) compoundMin = Number(t[1]);
          break;
        case 'COMPOUNDRULE':
          if (t[1] && !isCount(t[1])) compoundSrc.push(t[1]);
          break;
        case 'PFX':
        case 'SFX': {
          const flag = parseFlagList(t[1] ?? '', flagType)[0];
          if (flag === undefined) break;
          const headerKey = key + flag;
          // Cabeçalho: `PFX A Y 3` (4 campos, o último a contagem).
          if (t.length === 4 && (t[2] === 'Y' || t[2] === 'N') && isCount(t[3])) {
            headers.set(headerKey, t[2] === 'Y');
            break;
          }
          if (t.length < 4) break;
          const stripText = t[2] === '0' ? '' : t[2]!;
          let addPart = t[3]!;
          let cont: readonly string[] = EMPTY_FLAGS;
          const slash = addPart.indexOf('/');
          if (slash >= 0) {
            let flagText = addPart.slice(slash + 1);
            addPart = addPart.slice(0, slash);
            if (aliases.length > 0 && /^\d+$/.test(flagText)) flagText = aliases[Number(flagText) - 1] ?? '';
            cont = parseFlagList(flagText, flagType);
          }
          const add = addPart === '0' ? '' : addPart;
          const rule: AffixRule = {
            flag,
            strip: stripText,
            add,
            cond: conditionOf(t[4] ?? '.', key === 'SFX'),
            cross: headers.get(headerKey) ?? false,
            cont,
          };
          (key === 'SFX' ? sfx : pfx).push(rule);
          break;
        }
        default:
          break; // SET, LANG, WORDCHARS, MAXNGRAMSUGS...: sem efeito aqui (as palavras vêm de tokens.ts, o limite de opts.max)
      }
    } catch {
      /* linha inválida: pulada */
    }
  }

  // ---- .dic ----
  const words = new Map<string, readonly string[]>();
  const lines = strip(dic).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line === '' || line.charCodeAt(0) === 9) continue;
    if (i === 0 && isCount(line.trim())) continue;
    let end = line.search(/[\s]/);
    if (end < 0) end = line.length;
    const head = line.slice(0, end);
    const slash = head.indexOf('/');
    const word = slash < 0 ? head : head.slice(0, slash);
    if (word === '') continue;
    let flags: readonly string[] = EMPTY_FLAGS;
    if (slash >= 0) {
      let flagText = head.slice(slash + 1);
      if (aliases.length > 0 && /^\d+$/.test(flagText)) flagText = aliases[Number(flagText) - 1] ?? '';
      flags = parseFlagList(flagText, flagType);
    }
    const known = words.get(word);
    if (known === undefined) words.set(word, flags);
    else if (flags.length > 0) words.set(word, [...new Set([...known, ...flags])]);
  }

  const s = indexRules(sfx, true);
  const p = indexRules(pfx, false);
  return {
    words,
    sfxByLast: s.byEdge,
    sfxEmpty: s.empty,
    pfxByFirst: p.byEdge,
    pfxEmpty: p.empty,
    flagType,
    tryChars,
    keyRows,
    reps,
    maps,
    iconv,
    breaks: breakDefined ? breaks : ['-', '^-', '-$'],
    noSuggest,
    forbidden,
    onlyInCompound,
    needAffix,
    compoundRules: compoundSrc.map((c) => parseCompoundRule(c, flagType)),
    compoundMin,
    lazy: {},
  };
}

// ---- Verificação ----

type CaseKind = 'lower' | 'init' | 'all' | 'mixed';

function caseKind(w: string): CaseKind {
  const lower = w.toLowerCase();
  if (w === lower) return 'lower';
  const cs = chars(w);
  if (w === w.toUpperCase()) return cs.length > 1 ? 'all' : 'init';
  const rest = cs.slice(1).join('');
  return cs[0] !== cs[0]!.toLowerCase() && rest === rest.toLowerCase() ? 'init' : 'mixed';
}
const titleCase = (w: string): string => {
  const cs = chars(w.toLowerCase());
  return cs.length === 0 ? '' : cs[0]!.toUpperCase() + cs.slice(1).join('');
};

/** As formas pelas quais a palavra é procurada: a própria e, escrita com maiúscula, a de caixa baixa (e a Initcap no ALLCAPS). */
function caseVariants(w: string): string[] {
  switch (caseKind(w)) {
    case 'lower':
    case 'mixed':
      return [w];
    case 'init':
      return [w, w.toLowerCase()];
    case 'all':
      return [w, titleCase(w), w.toLowerCase()];
  }
}

function convertInput(d: HunspellDictionary, word: string): string {
  if (d.iconv.length === 0) return word;
  let out = word;
  for (const [from, to] of d.iconv) if (from !== '' && out.includes(from)) out = out.split(from).join(to);
  return out;
}

const has = (flags: readonly string[], flag: string | null): boolean => flag !== null && flags.includes(flag);

/** O radical existe e serve de base (não é só de composto nem proibido). */
function usableStem(d: HunspellDictionary, stem: string, ...need: readonly string[]): boolean {
  const flags = d.words.get(stem);
  if (flags === undefined) return false;
  if (has(flags, d.forbidden) || has(flags, d.onlyInCompound)) return false;
  for (const f of need) if (!flags.includes(f)) return false;
  return true;
}

function suffixCandidates(d: HunspellDictionary, w: string): { rule: AffixRule; stem: string }[] {
  const out: { rule: AffixRule; stem: string }[] = [];
  const last = chars(w).pop();
  const bucket = last === undefined ? undefined : d.sfxByLast.get(last);
  const test = (rule: AffixRule) => {
    if (!w.endsWith(rule.add) || w.length <= rule.add.length) return;
    const stem = w.slice(0, w.length - rule.add.length) + rule.strip;
    if (stem === '' || (rule.cond && !rule.cond.test(stem))) return;
    out.push({ rule, stem });
  };
  if (bucket) for (const r of bucket) test(r);
  for (const r of d.sfxEmpty) test(r);
  return out;
}

function prefixCandidates(d: HunspellDictionary, w: string): { rule: AffixRule; stem: string }[] {
  const out: { rule: AffixRule; stem: string }[] = [];
  const first = chars(w)[0];
  const bucket = first === undefined ? undefined : d.pfxByFirst.get(first);
  const test = (rule: AffixRule) => {
    if (!w.startsWith(rule.add) || w.length <= rule.add.length) return;
    const stem = rule.strip + w.slice(rule.add.length);
    if (stem === '' || (rule.cond && !rule.cond.test(stem))) return;
    out.push({ rule, stem });
  };
  if (bucket) for (const r of bucket) test(r);
  for (const r of d.pfxEmpty) test(r);
  return out;
}

/** A forma é radical ou radical com até um prefixo e dois sufixos (uma só caixa de letras). */
function analyze(d: HunspellDictionary, w: string): boolean {
  const direct = d.words.get(w);
  if (direct !== undefined && !has(direct, d.forbidden) && !has(direct, d.onlyInCompound) && !has(direct, d.needAffix)) return true;
  for (const { rule: s, stem: stem1 } of suffixCandidates(d, w)) {
    if (usableStem(d, stem1, s.flag)) return true;
    for (const { rule: p, stem: stem2 } of prefixCandidates(d, stem1)) {
      if (p.cont.includes(s.flag) ? usableStem(d, stem2, p.flag) : s.cross && p.cross && usableStem(d, stem2, s.flag, p.flag)) return true;
    }
    // Segundo sufixo: o de fora (s) tem de estar na continuação do de dentro (s0).
    for (const { rule: s0, stem: stem0 } of suffixCandidates(d, stem1)) {
      if (s0.cont.includes(s.flag) && usableStem(d, stem0, s0.flag)) return true;
    }
  }
  for (const { rule: p, stem: stem1 } of prefixCandidates(d, w)) {
    if (usableStem(d, stem1, p.flag)) return true;
    for (const { rule: s, stem: stem0 } of suffixCandidates(d, stem1)) {
      if (p.cont.includes(s.flag) && usableStem(d, stem0, s.flag)) return true;
    }
  }
  return false;
}

function matchCompoundRule(d: HunspellDictionary, word: string, rule: readonly CompoundToken[]): boolean {
  const memo = new Map<string, boolean>();
  const go = (pos: number, ti: number): boolean => {
    const k = `${pos}:${ti}`;
    const cached = memo.get(k);
    if (cached !== undefined) return cached;
    let result = false;
    if (ti === rule.length) result = pos === word.length;
    else {
      const tok = rule[ti]!;
      // Zero ocorrências (`*` e `?`).
      if (tok.quant !== '' && go(pos, ti + 1)) result = true;
      for (let e = pos + Math.max(1, d.compoundMin); e <= word.length && !result; e++) {
        const flags = d.words.get(word.slice(pos, e));
        if (flags === undefined || !flags.includes(tok.flag)) continue;
        if (go(e, tok.quant === '*' ? ti : ti + 1)) result = true;
      }
    }
    memo.set(k, result);
    return result;
  };
  return go(0, 0);
}

const NUMBER_WORD = /^\p{N}+(?:[.,\-]\p{N}+)*$/u;

function checkWord(d: HunspellDictionary, input: string, depth: number): boolean {
  const word = convertInput(d, input);
  if (word === '') return false;
  if (NUMBER_WORD.test(word)) return true;
  const exact = d.words.get(word);
  if (exact !== undefined && has(exact, d.forbidden)) return false;
  for (const v of caseVariants(word)) if (analyze(d, v)) return true;
  if (d.compoundRules.length > 0) {
    for (const v of caseVariants(word)) for (const r of d.compoundRules) if (matchCompoundRule(d, v, r)) return true;
  }
  if (depth < 2) {
    for (const p of d.breaks) {
      if (p.startsWith('^')) {
        const lead = p.slice(1);
        if (lead !== '' && word.startsWith(lead) && word.length > lead.length && checkWord(d, word.slice(lead.length), depth + 1)) return true;
      } else if (p.endsWith('$')) {
        const tail = p.slice(0, -1);
        if (tail !== '' && word.endsWith(tail) && word.length > tail.length && checkWord(d, word.slice(0, -tail.length), depth + 1)) return true;
      } else if (p !== '') {
        for (let at = word.indexOf(p, 1); at > 0 && at + p.length < word.length; at = word.indexOf(p, at + 1)) {
          if (checkWord(d, word.slice(0, at), depth + 1) && checkWord(d, word.slice(at + p.length), depth + 1)) return true;
        }
      }
    }
  }
  return false;
}

/** A palavra (uma só, sem espaço) existe: radical + até um prefixo e dois sufixos, regras de maiúsculas do Hunspell, ICONV, BREAK, COMPOUNDRULE, FORBIDDENWORD, ONLYINCOMPOUND, NEEDAFFIX. */
export function hunspellCheck(d: HunspellDictionary, word: string): boolean {
  const parts = word.split(/\s+/).filter((p) => p !== '');
  return parts.length > 0 && parts.every((p) => checkWord(d, p, 0));
}

// ---- Sugestões ----

export interface SuggestOptions {
  readonly split: boolean;
  readonly typographical: boolean;
  readonly phonetic: boolean;
  readonly max: number;
}

const stripMarks = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '');
/** Esqueleto de consoantes: sem acento nem vogais, letras repetidas juntas. */
const skeleton = (s: string): string => stripMarks(s.toLowerCase()).replace(/[aeiouyhw]/g, '').replace(/(.)\1+/g, '$1');

function lengthIndex(d: HunspellDictionary): Map<number, string[]> {
  if (d.lazy.byLength) return d.lazy.byLength;
  const idx = new Map<number, string[]>();
  for (const [w, flags] of d.words) {
    if (has(flags, d.noSuggest) || has(flags, d.forbidden) || has(flags, d.onlyInCompound) || has(flags, d.needAffix)) continue;
    const n = w.length;
    const list = idx.get(n);
    if (list) list.push(w);
    else idx.set(n, [w]);
  }
  d.lazy.byLength = idx;
  return idx;
}

function skeletonIndex(d: HunspellDictionary): Map<string, string[]> {
  if (d.lazy.bySkeleton) return d.lazy.bySkeleton;
  const idx = new Map<string, string[]>();
  for (const [w, flags] of d.words) {
    if (has(flags, d.noSuggest) || has(flags, d.forbidden) || has(flags, d.onlyInCompound) || has(flags, d.needAffix)) continue;
    const k = skeleton(w);
    if (k.length < 2) continue;
    const list = idx.get(k);
    if (list) list.push(w);
    else idx.set(k, [w]);
  }
  d.lazy.bySkeleton = idx;
  return idx;
}

const bigrams = (s: string): string[] => {
  const p = ` ${s} `;
  const out: string[] = [];
  for (let i = 0; i + 2 <= p.length; i++) out.push(p.slice(i, i + 2));
  return out;
};

/** A caixa da palavra errada aplicada à sugestão (Initcap e ALLCAPS). */
function matchCase(word: string, suggestion: string): string {
  const kind = caseKind(word);
  if (kind === 'all') return suggestion.toUpperCase();
  if (kind === 'init' && suggestion === suggestion.toLowerCase()) {
    const cs = chars(suggestion);
    return cs.length === 0 ? suggestion : cs[0]!.toUpperCase() + cs.slice(1).join('');
  }
  return suggestion;
}

/**
 * Sugestões na ordem: separações em duas palavras (split), REP/MAP, edições de um caractere (KEY, TRY, troca, falta, sobra, movida,
 * dupla), n-gramas (typographical), esqueleto de consoantes (phonetic). Sem FORBIDDENWORD nem NOSUGGEST; maiúsculas ajustadas à da
 * palavra; sem repetidas; no máximo `max`. `extra` = palavras também conhecidas (o dicionário pessoal).
 */
export function hunspellSuggest(d: HunspellDictionary, word: string, opts: SuggestOptions, extra: readonly string[] = []): string[] {
  const out: string[] = [];
  const seen = new Set<string>([word]);
  const extraLower = new Set(extra.map((e) => e.toLowerCase()));
  const done = () => out.length >= opts.max;

  /** Palavra boa para sugerir: existe (ou está no extra), sem NOSUGGEST nem proibida. */
  const good = (w: string): boolean => {
    if (w === '' || /\s/.test(w)) return false;
    if (extraLower.has(w.toLowerCase())) return true;
    const flags = d.words.get(w);
    if (flags !== undefined && (has(flags, d.noSuggest) || has(flags, d.forbidden))) return false;
    return checkWord(d, w, 2);
  };
  const push = (s: string) => {
    if (done() || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  const tryCandidate = (c: string) => {
    if (c === word || seen.has(c)) return;
    if (c.includes(' ')) {
      const parts = c.split(' ');
      if (parts.length === 2 && parts.every((p) => p !== '' && good(p))) push(c);
      return;
    }
    if (good(c)) push(c);
  };

  const cs = chars(word);
  const n = cs.length;

  // Duas palavras.
  if (opts.split) {
    for (let i = 2; i <= n - 2 || (i === 1 && n > 2); i++) {
      const a = cs.slice(0, i).join('');
      const b = cs.slice(i).join('');
      const small = (x: string) => chars(x).length >= 2 || /^[aAI]$/.test(x);
      if (small(a) && small(b) && good(a) && good(b)) push(`${a} ${b}`);
      if (done()) break;
    }
  }

  // Só a caixa errada.
  if (word !== word.toLowerCase() || word !== titleCase(word)) {
    for (const c of [word.toLowerCase(), titleCase(word), word.toUpperCase()]) tryCandidate(c);
  }

  // REP.
  for (const [from, to] of d.reps) {
    if (done()) break;
    let needle = from;
    const atStart = needle.startsWith('^');
    const atEnd = needle.endsWith('$');
    if (atStart) needle = needle.slice(1);
    if (atEnd) needle = needle.slice(0, -1);
    if (needle === '') continue;
    for (let at = word.indexOf(needle); at >= 0; at = word.indexOf(needle, at + 1)) {
      if ((atStart && at !== 0) || (atEnd && at + needle.length !== word.length)) continue;
      tryCandidate(word.slice(0, at) + to + word.slice(at + needle.length));
    }
  }

  // MAP: trocar um caractere por outro do mesmo grupo (até duas trocas).
  if (d.maps.length > 0 && !done()) {
    const swaps = (w: string, from: number): string[] => {
      const found: string[] = [];
      for (const group of d.maps) {
        for (const member of group) {
          let at = w.indexOf(member, from);
          while (at >= 0) {
            for (const other of group) if (other !== member) found.push(`${at}\u0000${w.slice(0, at)}${other}${w.slice(at + member.length)}`);
            at = w.indexOf(member, at + 1);
          }
        }
      }
      return found;
    };
    for (const first of swaps(word, 0)) {
      if (done()) break;
      const [posText, w1] = first.split('\u0000') as [string, string];
      tryCandidate(w1);
      for (const second of swaps(w1, Number(posText) + 1)) {
        const w2 = second.split('\u0000')[1]!;
        tryCandidate(w2);
        if (done()) break;
      }
    }
  }

  // Edições de um caractere.
  if (!done()) {
    const kind = caseKind(word);
    const tryList = chars(kind === 'all' ? d.tryChars.toUpperCase() : d.tryChars);
    // KEY: o vizinho no teclado primeiro.
    const neighbors = new Map<string, string[]>();
    for (const row of d.keyRows) {
      const rc = chars(row);
      rc.forEach((c, i) => {
        const list = neighbors.get(c) ?? [];
        if (i > 0) list.push(rc[i - 1]!);
        if (i + 1 < rc.length) list.push(rc[i + 1]!);
        neighbors.set(c, list);
      });
    }
    for (let i = 0; i < n && !done(); i++) for (const nb of neighbors.get(cs[i]!) ?? []) tryCandidate(cs.slice(0, i).join('') + nb + cs.slice(i + 1).join(''));
    // Troca de vizinhas.
    for (let i = 0; i + 1 < n && !done(); i++) {
      const c = cs.slice();
      [c[i], c[i + 1]] = [c[i + 1]!, c[i]!];
      tryCandidate(c.join(''));
    }
    // Troca das duas duplas ("abcd" -> "badc") e vizinhas com uma no meio.
    if (n >= 4 && n <= 5 && !done()) {
      const c = cs.slice();
      [c[0], c[1]] = [c[1]!, c[0]!];
      [c[n - 2], c[n - 1]] = [c[n - 1]!, c[n - 2]!];
      tryCandidate(c.join(''));
    }
    // Sobra (apagar um caractere) e dupla (letra repetida).
    for (let i = 0; i < n && !done(); i++) tryCandidate(cs.slice(0, i).join('') + cs.slice(i + 1).join(''));
    // Falta (inserir um da lista TRY) e troca por um da lista TRY.
    for (let i = 0; i <= n && !done(); i++) for (const t of tryList) tryCandidate(cs.slice(0, i).join('') + t + cs.slice(i).join(''));
    for (let i = 0; i < n && !done(); i++) for (const t of tryList) if (t !== cs[i]) tryCandidate(cs.slice(0, i).join('') + t + cs.slice(i + 1).join(''));
    // Movida: o caractere anda de 2 a 4 posições.
    for (let i = 0; i < n && !done(); i++) {
      for (let j = i + 2; j < Math.min(n, i + 5); j++) {
        const c = cs.slice();
        const [m] = c.splice(i, 1);
        c.splice(j, 0, m!);
        tryCandidate(c.join(''));
        const e = cs.slice();
        const [m2] = e.splice(j, 1);
        e.splice(i, 0, m2!);
        tryCandidate(e.join(''));
      }
    }
  }

  // n-gramas: palavras parecidas (radicais de comprimento ±3).
  if (opts.typographical && !done()) {
    const lower = word.toLowerCase();
    const mine = new Set(bigrams(lower));
    const index = lengthIndex(d);
    const scored: { w: string; score: number }[] = [];
    const consider = (w: string) => {
      const theirs = bigrams(w.toLowerCase());
      let shared = 0;
      for (const b of theirs) if (mine.has(b)) shared++;
      const score = (2 * shared) / (mine.size + theirs.length);
      if (score >= 0.5) scored.push({ w, score: score - Math.abs(w.length - lower.length) * 0.01 });
    };
    for (let len = Math.max(1, word.length - 3); len <= word.length + 3; len++) for (const w of index.get(len) ?? []) consider(w);
    for (const e of extra) if (Math.abs(e.length - word.length) <= 3) consider(e);
    scored.sort((a, b) => b.score - a.score);
    for (const s of scored.slice(0, 8)) {
      if (done()) break;
      push(matchCase(word, s.w));
    }
  }

  // Esqueleto de consoantes.
  if (opts.phonetic && !done()) {
    const k = skeleton(word);
    if (k.length >= 2) for (const w of skeletonIndex(d).get(k) ?? []) push(matchCase(word, w));
  }
  return out;
}
