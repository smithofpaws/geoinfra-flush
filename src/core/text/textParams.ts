// Textos trocados por parâmetro (puro): o {{nome}} escrito em qualquer texto e o nome de instância de um campo Dynamic ou Input viram
// o lugar onde um valor entra, para gerar a mesma figura com textos diferentes. Nada aqui grava documento nem abre aba: quem chama recebe o
// documento novo (ou o mesmo, quando não há o que trocar) e os avisos.
import type { Doc, GroupElement } from '../document';
import { resolveInstances } from '../symbol';
import { normalizeTypedText, replaceRange } from './edit';
import { drawModeOf, textOf, type TextField } from './field';
import type { FontEnvironment } from './fonts';
import { layoutText } from './layout';
import { refreshTextArea } from './textTool';
import { forEachText, mapTexts } from './walk';

/** Nome de parâmetro: letra ou "_", depois letras, dígitos, "_", "-" e "." (Unicode). */
export const PARAM_NAME = /^[\p{L}_][\p{L}\p{N}_.-]*$/u;
export const isParamName = (name: string): boolean => PARAM_NAME.test(name);

/** Um {{nome}} no texto do campo; espaços dentro das chaves valem ({{ area }}). start/end em UTF-16 de textOf(field). */
export interface TextMarker {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  /** O trecho onde o marcador começa: é o estilo que o valor leva. */
  readonly run: number;
  /** O marcador atravessa a fronteira entre dois trechos (dois estilos): não é marcador. */
  readonly split: boolean;
}

// Sem o flag g no exportado: cada chamada cria o seu, para não depender do lastIndex de quem chamou antes.
const MARKER_SOURCE = String.raw`\{\{[ \t]*([\p{L}_][\p{L}\p{N}_.-]*)[ \t]*\}\}`;

export function fieldMarkers(field: TextField): readonly TextMarker[] {
  const text = textOf(field);
  if (!text.includes('{{')) return [];
  // O início de cada trecho (os vazios, que só existem no campo vazio, não têm letra).
  const starts: number[] = [];
  let at = 0;
  for (const run of field.runs) {
    starts.push(at);
    at += run.characters.length;
  }
  const runAt = (index: number): number => {
    let found = 0;
    for (let i = 0; i < starts.length; i++) if (starts[i]! <= index && field.runs[i]!.characters.length > 0) found = i;
    return found;
  };
  const out: TextMarker[] = [];
  for (const m of text.matchAll(new RegExp(MARKER_SOURCE, 'gu'))) {
    const start = m.index!;
    const end = start + m[0].length;
    const run = runAt(start);
    out.push({ name: m[1]!, start, end, run, split: runAt(end - 1) !== run });
  }
  return out;
}

/** O nome de instância de um campo Dynamic ou Input; '' no Static e no campo sem nome (não são campo nomeado). */
const instanceNameOf = (field: TextField): string => (field.textType === 'static' ? '' : field.name);

/** Os nomes que o documento oferece, ordenados e sem repetir: marcadores inteiros (cenas, telas, símbolos) e nomes de Dynamic/Input não vazios. */
export function textParamNames(doc: Doc): readonly string[] {
  const names = new Set<string>();
  forEachText(doc, (e) => {
    const field = e.text!;
    const own = instanceNameOf(field);
    if (own !== '') names.add(own);
    for (const m of fieldMarkers(field)) if (!m.split) names.add(m.name);
  });
  return [...names].sort();
}

export type TextParamWarning =
  | { readonly kind: 'noValue'; readonly name: string; readonly count: number }
  | { readonly kind: 'split'; readonly name: string; readonly count: number }
  | { readonly kind: 'maxChars'; readonly name: string; readonly max: number; readonly length: number }
  | { readonly kind: 'missingGlyphs'; readonly name: string; readonly characters: string };

export type TextParamsResult =
  | { readonly ok: true; readonly doc: Doc; readonly warnings: readonly TextParamWarning[] }
  | { readonly ok: false; readonly unknown: readonly string[]; readonly names: readonly string[]; readonly warnings: readonly TextParamWarning[] };

/** Os avisos, um por nome e tipo, na ordem do primeiro uso; repetido soma a contagem (ou junta as letras). */
class Warnings {
  private readonly byKey = new Map<string, TextParamWarning>();

  add(w: TextParamWarning): void {
    const key = `${w.kind}\u0000${w.name}`;
    const have = this.byKey.get(key);
    if (!have) this.byKey.set(key, w);
    else if ((have.kind === 'noValue' || have.kind === 'split') && (w.kind === 'noValue' || w.kind === 'split')) this.byKey.set(key, { ...have, count: have.count + w.count });
    else if (have.kind === 'missingGlyphs' && w.kind === 'missingGlyphs') this.byKey.set(key, { ...have, characters: have.characters + [...w.characters].filter((c) => !have.characters.includes(c)).join('') });
  }

  list(kinds?: readonly TextParamWarning['kind'][]): readonly TextParamWarning[] {
    return [...this.byKey.values()].filter((w) => !kinds || kinds.includes(w.kind));
  }
}

/** Os caracteres (pontos de código) do trecho [from, to) do texto cujas letras o layout não achou na fonte. */
function lostCharacters(text: string, from: number, to: number, missing: ReadonlySet<number>): string {
  let out = '';
  let at = from;
  for (const ch of text.slice(from, to)) {
    for (let i = at; i < at + ch.length; i++) {
      if (missing.has(i)) {
        if (!out.includes(ch)) out += ch;
        break;
      }
    }
    at += ch.length;
  }
  return out;
}

/** As letras que o layout do campo não tem no arquivo da fonte e que o desenho pelo contorno precisaria (o texto de dispositivo é do sistema). */
function missingIndices(field: TextField, env: FontEnvironment): ReadonlySet<number> {
  const missing = new Set<number>();
  for (const g of layoutText(field, env).glyphs) {
    if (g.glyph === 0 && drawModeOf(field, field.runs[g.run]!) !== 'device') missing.add(g.index);
  }
  return missing;
}

/**
 * Troca os textos do documento pelos valores de `params` (nome → texto, o que se digitaria). Nunca muta o recebido; sem nada a trocar devolve o
 * mesmo documento. Campo Dynamic/Input com esse nome de instância: o texto inteiro vira o valor, no estilo do primeiro trecho (e os marcadores
 * dele não são procurados). Nos outros campos cada {{nome}} inteiro troca só o marcador, no estilo do trecho dele, numa passada só.
 * Parâmetro que não casa com nada é erro e nada é trocado; os avisos dizem o que ficou como estava ou saiu fora do esperado.
 */
export function applyTextParams(doc: Doc, params: ReadonlyMap<string, string>, env: FontEnvironment): TextParamsResult {
  const values = new Map<string, string>();
  for (const [name, value] of params) values.set(name, normalizeTypedText(value));
  const used = new Set<string>();
  const warnings = new Warnings();
  const replaced = new Map<GroupElement, GroupElement>();

  forEachText(doc, (e) => {
    const field = e.text!;
    const own = instanceNameOf(field);
    const whole = own === '' ? undefined : values.get(own);
    if (whole !== undefined) {
      used.add(own);
      const next = refreshTextArea({ ...e, text: replaceRange(field, 0, textOf(field).length, whole) }, env, false);
      replaced.set(e, next);
      // Max chars é do que se digita no filme: o valor entra inteiro, e quem lê o aviso decide.
      if (field.textType === 'input' && field.maxCharacters > 0) {
        const length = [...whole].length;
        if (length > field.maxCharacters) warnings.add({ kind: 'maxChars', name: own, max: field.maxCharacters, length });
      }
      noteMissing(next.text!, [[own, 0, whole.length]]);
      return;
    }
    const swaps: TextMarker[] = [];
    for (const m of fieldMarkers(field)) {
      if (m.split) warnings.add({ kind: 'split', name: m.name, count: 1 });
      else if (values.has(m.name)) {
        used.add(m.name);
        swaps.push(m);
      } else warnings.add({ kind: 'noValue', name: m.name, count: 1 });
    }
    if (swaps.length === 0) return;
    let text = field;
    // Da direita para a esquerda: as posições dos que faltam não andam. O estilo é o do trecho do marcador, passado explícito (sem ele o
    // replaceRange herdaria o trecho de antes, errado quando o marcador começa um trecho).
    for (const m of [...swaps].reverse()) text = replaceRange(text, m.start, m.end, '', [{ ...field.runs[m.run]!, characters: values.get(m.name)! }]);
    const next = refreshTextArea({ ...e, text }, env, false);
    replaced.set(e, next);
    let shift = 0;
    const spans = swaps.map((m): readonly [string, number, number] => {
      const value = values.get(m.name)!;
      const from = m.start + shift;
      shift += value.length - (m.end - m.start);
      return [m.name, from, from + value.length];
    });
    noteMissing(next.text!, spans);
  });

  function noteMissing(field: TextField, spans: readonly (readonly [string, number, number])[]): void {
    if (spans.every(([, from, to]) => from === to)) return;
    const missing = missingIndices(field, env);
    if (missing.size === 0) return;
    const text = textOf(field);
    for (const [name, from, to] of spans) {
      const characters = lostCharacters(text, from, to, missing);
      if (characters !== '') warnings.add({ kind: 'missingGlyphs', name, characters });
    }
  }

  const unknown = [...values.keys()].filter((name) => !used.has(name));
  if (unknown.length > 0) return { ok: false, unknown, names: textParamNames(doc), warnings: warnings.list(['noValue', 'split']) };
  if (replaced.size === 0) return { ok: true, doc, warnings: warnings.list() };
  return { ok: true, doc: resolveInstances(mapTexts(doc, (e) => replaced.get(e) ?? e)), warnings: warnings.list() };
}

const places = (count: number): string => (count > 1 ? ` (${count} places)` : '');

export function textParamWarningText(w: TextParamWarning): string {
  switch (w.kind) {
    case 'noValue':
      return `Warning: {{${w.name}}} has no value and was left as it is${places(w.count)}.`;
    case 'split':
      return `Warning: {{${w.name}}} is split between two text styles and was not replaced${places(w.count)}.`;
    case 'maxChars':
      return `Warning: "${w.name}" accepts at most ${w.max} characters and the value has ${w.length}; it was entered whole.`;
    default:
      return `Warning: the font of "${w.name}" has no drawing for: ${[...w.characters].join(' ')}.`;
  }
}

export function unknownParamsText(unknown: readonly string[], names: readonly string[]): string {
  const list = unknown.map((n) => `"${n}"`).join(', ');
  const known = names.length > 0 ? `Names that exist: ${names.join(', ')}.` : 'The document has no parameter names.';
  return `Error: no text in the document uses the parameter${unknown.length > 1 ? 's' : ''} ${list}. ${known}`;
}
