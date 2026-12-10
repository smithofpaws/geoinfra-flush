// A verificação do Check Spelling: o começo (a seleção, ou o conteúdo do primeiro grupo ou instância),
// cada palavra desconhecida ou repetida, as perguntas de fim e volta, os botões e a parada no palco. Puro e imutável: a interface só mostra o
// `prompt`, grava um passo de Desfazer por `changes` e leva o palco até o `stop`.

import type { Doc, FrameElement, Keyframe, Timeline } from '../document';
import { mediaOf } from '../bitmap';
import type { HitTimeline } from '../findReplace';
import { renameLayer } from '../layers';
import { renameLibraryItem } from '../library';
import { renameScene } from '../scenes';
import { findSymbol, libraryOf, resolveInstances } from '../symbol';
import { replaceRange } from '../text/edit';
import type { FontEnvironment } from '../text/fonts';
import { refreshTextArea } from '../text/textTool';
import { withPersonalWord, type SpellChecker } from './checker';
import { firstContainerPlaces, placeKey, placeLabel, placeText, placeTimeline, selectionPlaces, spellPlaces, type SpellHop, type SpellPlace, type SpellSelection } from './places';
import type { SpellingSetup } from './setup';
import { deleteWordRange, spellTokens, type SpellToken } from './tokens';

export interface SpellInput {
  /** O documento real (settleForSearch). */
  readonly doc: Doc;
  readonly setup: SpellingSetup;
  readonly checker: SpellChecker;
  readonly currentScene: number;
  /** As fontes: a troca no campo refaz a caixa dele. */
  readonly env: FontEnvironment;
}

export interface SpellFinding {
  readonly place: SpellPlace;
  readonly start: number;
  readonly end: number;
  readonly word: string;
  readonly duplicate: boolean;
}

export interface SpellRun {
  readonly phase: 'selection' | 'rest' | 'wrap';
  /** placeKeys da seleção (vazio = começo no início). */
  readonly selection: readonly string[];
  /** Onde a fase continua: o lugar e a posição no texto; null = antes do primeiro lugar da fase. */
  readonly cursor: { readonly key: string; readonly offset: number } | null;
  readonly ignoreAll: readonly string[];
  readonly changeAll: readonly (readonly [string, string])[];
  /** Add to Personal desta verificação (já gravadas; o checker tem de tê-las). */
  readonly added: readonly string[];
  readonly current: SpellFinding | null;
  /** A pergunta de Yes/No à espera de resposta. */
  readonly asking: 'selectionDone' | 'endReached' | null;
}

export interface SpellStop {
  readonly scene: number;
  /** Entrar no lugar, de fora para dentro. */
  readonly hops: readonly SpellHop[];
  /** Os grupos do path a abrir no lugar (o path sem o campo). */
  readonly groups: readonly number[];
  readonly layer: number;
  readonly frame: number;
  readonly element: number;
  readonly range: readonly [number, number];
  /** false: Select text on stage desmarcada, camada travada ou escondida, ou lugar que não é campo (o palco não muda). */
  readonly select: boolean;
}

export type SpellPrompt =
  | {
      readonly kind: 'word';
      readonly label: string;
      readonly text: string;
      readonly range: readonly [number, number];
      readonly word: string;
      readonly changeTo: string;
      readonly suggestions: readonly string[];
      readonly duplicate: boolean;
      readonly stop: SpellStop | null;
    }
  | { readonly kind: 'selectionDone' }
  | { readonly kind: 'endReached' }
  | { readonly kind: 'completed' }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'closed' };

export type SpellAnswer =
  | { readonly kind: 'ignore' }
  | { readonly kind: 'ignoreAll' }
  | { readonly kind: 'add' }
  | { readonly kind: 'change'; readonly to: string }
  | { readonly kind: 'changeAll'; readonly to: string }
  | { readonly kind: 'delete' }
  | { readonly kind: 'yes' }
  | { readonly kind: 'no' }
  | { readonly kind: 'close' }
  /** O OK da Setup no meio: recomeça na palavra atual com o `input.setup` novo. */
  | { readonly kind: 'setup' };

export interface SpellChange {
  readonly action: 'spelling.change';
  /** O documento depois desta troca. */
  readonly doc: Doc;
}

export interface SpellOutcome {
  /** null = verificação encerrada. */
  readonly run: SpellRun | null;
  /** Uma por palavra trocada, na ordem (inclusive as do Change All sem parar). */
  readonly changes: readonly SpellChange[];
  /** O último documento (= input.doc sem troca). */
  readonly doc: Doc;
  readonly prompt: SpellPrompt;
  /** Add to Personal: a palavra a gravar já no arquivo do pessoal. */
  readonly addWord?: string;
}

// O texto das caixas: o programa se chama Flush.
export const SPELL_MESSAGES = {
  selectionDone: 'The selection has been checked.\nCheck the rest of the document too?',
  endReached: 'The spelling check got to the last word.\nContinue from the top of the document?',
  completed: 'The spelling check is done.',
  nothing: 'With the current Spelling Setup options, this document has nothing to check.',
} as const;

/** Os botões da janela com a palavra atual: na repetida o original desliga Add to Personal, Change e Change All. */
export interface SpellButtons {
  readonly add: boolean;
  readonly ignore: boolean;
  readonly ignoreAll: boolean;
  readonly change: boolean;
  readonly changeAll: boolean;
  readonly delete: boolean;
  readonly setup: boolean;
  readonly close: boolean;
}
export function spellButtons(prompt: Extract<SpellPrompt, { kind: 'word' }>): SpellButtons {
  const word = !prompt.duplicate;
  return { add: word, ignore: true, ignoreAll: true, change: word, changeAll: word, delete: true, setup: true, close: true };
}

// ---- Trocar no lugar ----

const timelineOf = (doc: Doc, t: HitTimeline): Timeline | undefined => (t.kind === 'scene' ? doc.timelines[t.scene] : findSymbol(doc, t.symbolId)?.timeline);

function withTimeline(doc: Doc, t: HitTimeline, next: Timeline): Doc {
  if (t.kind === 'scene') return { ...doc, timelines: doc.timelines.map((x, i) => (i === t.scene ? next : x)) };
  return { ...doc, library: libraryOf(doc).map((s) => (s.id === t.symbolId ? { ...s, timeline: next } : s)) };
}

/** O elemento no caminho refeito por `f`. */
function mapPath(list: readonly FrameElement[], path: readonly number[], f: (e: FrameElement) => FrameElement): readonly FrameElement[] {
  const [i, ...rest] = path;
  const e = list[i!];
  if (!e) return list;
  const next = rest.length === 0 ? f(e) : e.instance || e.bitmap ? e : { ...e, elements: mapPath(e.elements, rest, f) };
  return next === e ? list : list.map((x, k) => (k === i ? next : x));
}

const elementAt = (key: Keyframe, path: readonly number[]): FrameElement | null => {
  let list: readonly FrameElement[] = key.elements;
  let found: FrameElement | undefined;
  for (const i of path) {
    found = list[i];
    if (!found) return null;
    list = found.elements;
  }
  return found ?? null;
};

/**
 * A troca de [start, end) do lugar por `text` (campo: replaceRange + refreshTextArea; rótulo: renomeia, vazio tira; camada: renameLayer; cena:
 * renameScene; símbolo: renameSymbol; bitmap: renameLibraryItem). Nome recusado (vazio, já usado) = o mesmo doc. Escreve em camada travada.
 */
export function replaceInPlace(doc: Doc, place: SpellPlace, start: number, end: number, text: string, env: FontEnvironment): Doc {
  const old = placeText(doc, place);
  if (old === null || start < 0 || end > old.length || start > end) return doc;
  const renamed = old.slice(0, start) + text + old.slice(end);
  if (renamed === old) return doc;
  const where = placeTimeline(place);
  const t = timelineOf(doc, where);
  if (!t) return doc;
  switch (place.part) {
    case 'sceneName': {
      const names = doc.timelines.map((_, i) => i);
      const edit = renameScene(doc, { ids: names, current: 0 }, place.scene, renamed);
      return edit && edit !== 'taken' ? edit.doc : doc;
    }
    case 'layerName': {
      if (renamed === '') return doc;
      const next = renameLayer(t, place.layer, renamed);
      return next ? withTimeline(doc, where, next) : doc;
    }
    case 'frameLabel':
    case 'frameComment': {
      const layer = t.layers[place.layer];
      const key = layer?.keyframes[place.keyframe];
      if (!layer || !key?.label || key.start !== place.frame) return doc;
      const { label: _label, ...bare } = key;
      const nextKey: Keyframe = renamed === '' ? bare : { ...key, label: { ...key.label, name: renamed } };
      const next: Timeline = { ...t, layers: t.layers.map((l) => (l === layer ? { ...l, keyframes: l.keyframes.map((k) => (k === key ? nextKey : k)) } : l)) };
      return resolveInstances(withTimeline(doc, where, next));
    }
    case 'textField': {
      const layer = t.layers[place.layer];
      const key = layer?.keyframes[place.keyframe];
      const e = key ? elementAt(key, place.path) : null;
      if (!layer || !key || !e?.text) return doc;
      const field = replaceRange(e.text, start, end, text);
      const nextKey: Keyframe = { ...key, elements: [...mapPath(key.elements, place.path, (x) => refreshTextArea({ ...x, text: field }, env, false))] };
      const next: Timeline = { ...t, layers: t.layers.map((l) => (l === layer ? { ...l, keyframes: l.keyframes.map((k) => (k === key ? nextKey : k)) } : l)) };
      return resolveInstances(withTimeline(doc, where, next));
    }
    case 'symbolName': {
      const e = t.layers[place.layer]?.keyframes[place.keyframe];
      const inst = e ? elementAt(e, place.path)?.instance : undefined;
      if (!inst) return doc;
      const result = renameLibraryItem(doc, inst.symbolId, renamed);
      return result && 'doc' in result ? resolveInstances(result.doc) : doc;
    }
    case 'bitmapName': {
      const e = t.layers[place.layer]?.keyframes[place.keyframe];
      const bitmap = e ? elementAt(e, place.path)?.bitmap : undefined;
      if (!bitmap || !mediaOf(doc).some((m) => m.id === bitmap.mediaId)) return doc;
      const result = renameLibraryItem(doc, bitmap.mediaId, renamed);
      return result && 'doc' in result ? resolveInstances(result.doc) : doc;
    }
  }
}

// ---- A verificação ----

const DUPLICATE_KEY = '\u0001';
const ignoreKey = (f: Pick<SpellFinding, 'word' | 'duplicate'>): string => (f.duplicate ? DUPLICATE_KEY + f.word.toLowerCase() : f.word);

function checkerOf(input: SpellInput, run: SpellRun): SpellChecker {
  return run.added.reduce((c, w) => withPersonalWord(c, w), input.checker);
}

/** Palavra errada: o dicionário não a conhece (e, com Split words, ela também não é a junção de duas conhecidas). */
function isWrong(c: SpellChecker, word: string, splitCompound: boolean): boolean {
  if (c.isCorrect(word)) return false;
  if (!splitCompound) return true;
  const cs = Array.from(word);
  for (let i = 2; i <= cs.length - 2; i++) if (c.isCorrect(cs.slice(0, i).join('')) && c.isCorrect(cs.slice(i).join(''))) return false;
  return true;
}

interface Lists {
  readonly all: readonly SpellPlace[];
  readonly selection: readonly SpellPlace[];
  readonly rest: readonly SpellPlace[];
  readonly wrap: readonly SpellPlace[];
}

/** As três listas da verificação: a seleção, o que vem depois do último lugar dela e o que vem antes (a volta). */
function listsOf(places: readonly SpellPlace[], selection: readonly string[]): Lists {
  const picked = new Set(selection);
  const indexes = places.flatMap((p, i) => (picked.has(placeKey(p)) ? [i] : []));
  if (indexes.length === 0) return { all: places, selection: [], rest: places, wrap: [] };
  const last = indexes[indexes.length - 1]!;
  const out = (p: SpellPlace) => !picked.has(placeKey(p));
  return {
    all: places,
    selection: places.filter((p) => picked.has(placeKey(p))),
    rest: places.slice(last + 1).filter(out),
    wrap: places.slice(0, last).filter(out),
  };
}

const phaseList = (l: Lists, phase: SpellRun['phase']): readonly SpellPlace[] => (phase === 'selection' ? l.selection : phase === 'rest' ? l.rest : l.wrap);

interface Scan {
  readonly found: SpellFinding | null;
  readonly doc: Doc;
  readonly changes: readonly SpellChange[];
}

/** A próxima palavra a perguntar a partir do cursor, trocando no caminho as do Change All que já valem. */
function scan(input: SpellInput, run: SpellRun, doc0: Doc, list: readonly SpellPlace[], changes0: readonly SpellChange[]): Scan {
  const checker = checkerOf(input, run);
  const o = input.setup.checking;
  let doc = doc0;
  const changes = [...changes0];
  const ignore = new Set(run.ignoreAll);
  const changeAll = new Map(run.changeAll);
  let from = 0;
  let offset = 0;
  if (run.cursor) {
    const at = list.findIndex((p) => placeKey(p) === run.cursor!.key);
    if (at >= 0) {
      from = at;
      offset = run.cursor.offset;
    }
  }
  for (let i = from; i < list.length; i++) {
    const place = list[i]!;
    let text = placeText(doc, place);
    if (text === null) continue;
    let tokens: SpellToken[] = spellTokens(text, o);
    let next = 0;
    while (next < tokens.length) {
      const t = tokens[next]!;
      next++;
      if (t.start < offset) continue;
      const found: SpellFinding = { place, start: t.start, end: t.end, word: t.word, duplicate: t.duplicate };
      if (t.duplicate) {
        if (ignore.has(ignoreKey(found))) continue;
        return { found, doc, changes };
      }
      if (ignore.has(t.word) || !isWrong(checker, t.word, o.splitCompound)) continue;
      const to = changeAll.get(t.word);
      if (to !== undefined) {
        const after = replaceInPlace(doc, place, t.start, t.end, to, input.env);
        if (after !== doc) {
          doc = after;
          changes.push({ action: 'spelling.change', doc });
          text = placeText(doc, place) ?? '';
          tokens = spellTokens(text, o);
          offset = t.start + to.length;
          next = 0;
        }
        continue;
      }
      return { found, doc, changes };
    }
    offset = 0;
  }
  return { found: null, doc, changes };
}

function stopOf(input: SpellInput, doc: Doc, f: SpellFinding): SpellStop {
  const p = f.place;
  const layer = timelineOf(doc, placeTimeline(p))?.layers[p.layer];
  const select = input.setup.document.selectOnStage && p.part === 'textField' && !!layer && layer.visible && !layer.locked;
  return {
    scene: p.scene,
    hops: p.hops,
    groups: p.path.slice(0, -1),
    layer: p.layer,
    frame: p.frame,
    element: p.path[p.path.length - 1] ?? -1,
    range: [f.start, f.end],
    select,
  };
}

function wordOutcome(input: SpellInput, run: SpellRun, f: SpellFinding, doc: Doc, changes: readonly SpellChange[], addWord?: string): SpellOutcome {
  const o = input.setup.checking;
  const suggestions = f.duplicate ? [] : checkerOf(input, run).suggest(f.word, { split: o.suggestSplit, typographical: o.suggestTypographical, phonetic: o.suggestPhonetic });
  const next: SpellRun = { ...run, cursor: { key: placeKey(f.place), offset: f.start }, current: f, asking: null };
  return {
    run: next,
    changes,
    doc,
    ...(addWord !== undefined ? { addWord } : {}),
    prompt: {
      kind: 'word',
      label: placeLabel(f.place, f.duplicate),
      text: placeText(doc, f.place) ?? '',
      range: [f.start, f.end],
      word: f.word,
      changeTo: suggestions[0] ?? '',
      suggestions,
      duplicate: f.duplicate,
      stop: stopOf(input, doc, f),
    },
  };
}

const finished = (doc: Doc, changes: readonly SpellChange[], kind: 'completed' | 'closed', addWord?: string): SpellOutcome => ({
  run: null,
  changes,
  doc,
  prompt: { kind },
  ...(addWord !== undefined ? { addWord } : {}),
});

/** Anda a verificação até a próxima pergunta, aviso ou palavra. */
function advance(input: SpellInput, run: SpellRun, doc0: Doc, changes0: readonly SpellChange[], addWord?: string): SpellOutcome {
  const lists = listsOf(spellPlaces(doc0, input.setup.document, input.currentScene), run.selection);
  const { found, doc, changes } = scan(input, run, doc0, phaseList(lists, run.phase), changes0);
  if (found) return wordOutcome(input, run, found, doc, changes, addWord);
  const ask = (asking: 'selectionDone' | 'endReached'): SpellOutcome => ({
    run: { ...run, cursor: null, current: null, asking },
    changes,
    doc,
    prompt: { kind: asking },
    ...(addWord !== undefined ? { addWord } : {}),
  });
  // Nada depois da seleção: vem direto a pergunta do fim (ou o aviso, se também não há o que voltar).
  if (run.phase === 'selection') return lists.rest.length > 0 ? ask('selectionDone') : lists.wrap.length > 0 ? ask('endReached') : finished(doc, changes, 'completed', addWord);
  if (run.phase === 'rest' && lists.wrap.length > 0) return ask('endReached');
  return finished(doc, changes, 'completed', addWord);
}

/** Começa a verificação: com seleção, ela primeiro; sem, o conteúdo do primeiro grupo ou instância faz o papel dela. */
export function startSpellCheck(input: SpellInput, selection: SpellSelection | null): SpellOutcome {
  const places = spellPlaces(input.doc, input.setup.document, input.currentScene);
  if (places.length === 0) return { run: null, changes: [], doc: input.doc, prompt: { kind: 'nothing' } };
  let keys: ReadonlySet<string> = selection ? selectionPlaces(input.doc, places, selection) : new Set();
  if (keys.size === 0) keys = firstContainerPlaces(places);
  const run: SpellRun = {
    phase: keys.size > 0 ? 'selection' : 'rest',
    selection: places.map(placeKey).filter((k) => keys.has(k)),
    cursor: null,
    ignoreAll: [],
    changeAll: [],
    added: [],
    current: null,
    asking: null,
  };
  return advance(input, run, input.doc, []);
}

/** Aplica o botão da janela (ou a resposta da pergunta) e devolve a próxima. */
export function answerSpellCheck(input: SpellInput, run: SpellRun, answer: SpellAnswer): SpellOutcome {
  const same = (): SpellOutcome => ({ run, changes: [], doc: input.doc, prompt: run.asking ? { kind: run.asking } : { kind: 'closed' } });
  if (answer.kind === 'close' || (answer.kind === 'no' && run.asking)) return finished(input.doc, [], 'closed');
  if (run.asking) {
    if (answer.kind !== 'yes') return same();
    const phase = run.asking === 'selectionDone' ? 'rest' : 'wrap';
    return advance(input, { ...run, phase, cursor: null, asking: null }, input.doc, []);
  }
  const f = run.current;
  if (!f) return answer.kind === 'setup' ? advance(input, run, input.doc, []) : same();
  const key = placeKey(f.place);
  const after = (offset: number): SpellRun => ({ ...run, cursor: { key, offset }, current: null });
  const o = input.setup.checking;
  switch (answer.kind) {
    case 'ignore':
      return advance(input, after(f.end), input.doc, []);
    case 'ignoreAll':
      return advance(input, { ...after(f.end), ignoreAll: [...run.ignoreAll, ignoreKey(f)] }, input.doc, []);
    case 'add':
      if (f.duplicate) return advance(input, after(f.end), input.doc, []);
      return advance(input, { ...after(f.end), added: [...run.added, f.word] }, input.doc, [], f.word);
    case 'setup':
      // A Setup nova vale e a verificação recomeça na palavra atual.
      return advance(input, after(f.start), input.doc, []);
    case 'change': {
      if (f.duplicate) return same();
      const doc = replaceInPlace(input.doc, f.place, f.start, f.end, answer.to, input.env);
      const changes: SpellChange[] = doc === input.doc ? [] : [{ action: 'spelling.change', doc }];
      return advance(input, after(doc === input.doc ? f.end : f.start + answer.to.length), doc, changes);
    }
    case 'changeAll': {
      if (f.duplicate) return same();
      const text = placeText(input.doc, f.place) ?? '';
      // As ocorrências do mesmo lugar na hora (uma troca, um passo, cada), da esquerda para a direita; as dos lugares seguintes, quando o percurso chega.
      const occurrences = spellTokens(text, o).filter((t) => !t.duplicate && t.word === f.word);
      let doc = input.doc;
      const changes: SpellChange[] = [];
      let shift = 0;
      let offset = f.end;
      for (const t of occurrences) {
        const next = replaceInPlace(doc, f.place, t.start + shift, t.end + shift, answer.to, input.env);
        if (next === doc) continue;
        doc = next;
        changes.push({ action: 'spelling.change', doc });
        if (t.start === f.start) offset = f.start + shift + answer.to.length;
        shift += answer.to.length - (t.end - t.start);
      }
      return advance(input, { ...after(offset), changeAll: [...run.changeAll.filter(([w]) => w !== f.word), [f.word, answer.to]] }, doc, changes);
    }
    case 'delete': {
      const text = placeText(input.doc, f.place) ?? '';
      const range = deleteWordRange(text, f.start, f.end);
      const doc = replaceInPlace(input.doc, f.place, range.start, range.end, '', input.env);
      const changes: SpellChange[] = doc === input.doc ? [] : [{ action: 'spelling.change', doc }];
      return advance(input, after(doc === input.doc ? f.end : range.start), doc, changes);
    }
    default:
      return same();
  }
}
