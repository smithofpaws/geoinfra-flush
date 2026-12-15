// A cola da edição de texto, pura: cada gesto (digitar, apagar, mover o cursor, cortar, colar, criar, sair, alça...) recebe o estado
// {documento, sessão, seleção} e devolve o estado novo, o passo de Desfazer que ele grava (`action`, null = nenhum) e se encerra a soma
// das Text Change (`endMerge`: as linhas Select do original não viram linha, só separam a soma). Quem chama (o hook useTextEdit do App e o
// textScenario dos testes) grava `checkpoint(action)` ANTES de aplicar o estado novo.
import { frameContentAt, setFrameContent, type Doc, type GroupElement } from '../document';
import { groupsOnly, hasShapeParts } from '../group';
import type { Point } from '../geometry';
import type { StepAction } from '../historyPanel';
import { placeKeySelection } from '../multiFrame';
import { stageParts, stagePartFrame, type PlacedSelection } from '../selection';
import { caretNavigator } from './caret';
import {
  deleteAtCaret, insertAtCaret, moveCaret, normalizeTypedText, replaceRange, selectAllText, selectedRuns, selectedText, selectionRange, wordAt,
  withoutPending, type CaretMove, type TextEditSession,
} from './edit';
import { textOf, type TextField, type TextRun } from './field';
import { faceKey, fieldFaces, type FontEnvironment } from './fonts';
import { layoutText } from './layout';
import type { FontFaceInfo } from './sfnt';
import {
  addTextElement, enterByDoubleClick, exitTextEdit, growTextField, newTextField, pastedTextField, refreshTextArea, resizeTextField, setSessionElement,
  type TextToolAttributes,
} from './textTool';

import {
  applyTextChange, applyToToolAttributes, pendingAfter, textChangeEcho, textChangeEnabled, textChangeStep, toggledValue, type TextChange, type TextTarget,
} from './textProps';

export interface TextState {
  readonly doc: Doc;
  readonly session: TextEditSession | null;
  readonly selection: PlacedSelection | null;
}

export interface TextStep {
  readonly state: TextState;
  /** O passo de Desfazer a gravar antes de aplicar `state`; null = nenhum. */
  readonly action: StepAction | null;
  /** Encerra a soma das Text Change (movimento de cursor, mudança do trecho, entrar e sair). */
  readonly endMerge: boolean;
  /** A linha que o original grava de novo logo depois desta, sem mudar nada (a Family digitada + Enter); gravada com o estado novo, então o 1º Desfazer não muda nada. */
  readonly echo?: StepAction;
}

const step = (state: TextState, action: StepAction | null, endMerge = false): TextStep => ({ state, action, endMerge });

/** O elemento em edição, ou null. */
export function editedElement(state: TextState): GroupElement | null {
  const s = state.session;
  return (s && frameContentAt(state.doc, s.layer, s.frame)?.elements[s.element]) || null;
}

/** O layout de edição do campo em edição. */
export function editLayout(state: TextState, env: FontEnvironment) {
  const e = editedElement(state);
  return e?.text ? layoutText(e.text, env, { editing: true }) : null;
}

/** Troca o campo da sessão (área refeita pelo layout de edição) e a sessão. */
function withField(state: TextState, field: GroupElement['text'], session: TextEditSession, env: FontEnvironment): TextState {
  const e = editedElement(state)!;
  const next = refreshTextArea({ ...e, text: field }, env, true);
  return { ...state, doc: setSessionElement(state.doc, session, next), session };
}

/** Digitar ou colar texto já composto: troca o trecho; `runs` (do Flush) levam os atributos de origem. null = nada a inserir. */
export function typeText(state: TextState, text: string, env: FontEnvironment, runs?: readonly TextRun[], action: StepAction = 'text.change'): TextStep | null {
  const e = editedElement(state);
  if (!e?.text || !state.session) return null;
  const typed = runs ? '' : normalizeTypedText(text);
  const done = insertAtCaret(e.text, state.session, typed, runs);
  if (!done) return null;
  return step(withField(state, done.field, done.session, env), action);
}

/** Backspace e Delete. null = nada a apagar. */
export function deleteKey(state: TextState, direction: 'backward' | 'forward', env: FontEnvironment): TextStep | null {
  const e = editedElement(state);
  if (!e?.text || !state.session) return null;
  const done = deleteAtCaret(e.text, state.session, direction);
  return done ? step(withField(state, done.field, done.session, env), 'text.change') : null;
}

/** Setas, Home/End, Ctrl+setas, com ou sem Shift: não grava passo, só separa a soma. */
export function moveKey(state: TextState, move: CaretMove, extend: boolean, env: FontEnvironment): TextStep | null {
  const e = editedElement(state);
  const layout = editLayout(state, env);
  if (!e?.text || !state.session || !layout) return null;
  const nav = caretNavigator(e.text, layout, env);
  return step({ ...state, session: moveCaret(state.session, textOf(e.text), nav, move, extend) }, null, true);
}

export function selectAllKey(state: TextState): TextStep | null {
  const e = editedElement(state);
  if (!e?.text || !state.session) return null;
  return step({ ...state, session: selectAllText(state.session, textOf(e.text)) }, null, true);
}

/** O cursor e a âncora postos por índices (o clique e o arraste do mouse na edição). */
export function setSelection(state: TextState, anchor: number, caret: number): TextStep | null {
  if (!state.session) return null;
  return step({ ...state, session: { ...withoutPending(state.session), anchor, caret } }, null, true);
}

/** O duplo clique na edição: a palavra sob o índice. */
export function selectWordAt(state: TextState, index: number): TextStep | null {
  const e = editedElement(state);
  if (!e?.text) return null;
  const [a, b] = wordAt(textOf(e.text), index);
  return setSelection(state, a, b);
}

/** O que Ctrl+C põe na área de transferência: o texto puro e os trechos. Sem trecho escolhido = null. */
export function copyOf(state: TextState): { readonly text: string; readonly runs: readonly TextRun[] } | null {
  const e = editedElement(state);
  if (!e?.text || !state.session) return null;
  const [a, b] = selectionRange(state.session);
  return a === b ? null : { text: selectedText(e.text, state.session), runs: selectedRuns(e.text, state.session) };
}

/** Ctrl+X: apaga o trecho (o passo Cut). Sem trecho = null. */
export function cutSelection(state: TextState, env: FontEnvironment): TextStep | null {
  const e = editedElement(state);
  if (!e?.text || !state.session || !copyOf(state)) return null;
  const done = deleteAtCaret(e.text, state.session, 'backward');
  return done ? step(withField(state, done.field, done.session, env), 'text.cut') : null;
}

/** Ctrl+V na edição (o passo Paste). */
export const pasteInto = (state: TextState, text: string, env: FontEnvironment, runs?: readonly TextRun[]): TextStep | null => typeText(state, text, env, runs, 'text.paste');

/** O clique (ou arraste) da Text no vazio: o campo novo no topo da camada, em edição (o passo Text). */
export function createField(state: TextState, layer: number, frame: number, attrs: TextToolAttributes, color: string, env: FontEnvironment, start: Point, end: Point | null): TextStep | null {
  const added = addTextElement(state.doc, layer, frame, newTextField(attrs, color, env, start, end));
  if (added.element < 0) return null;
  return step({ doc: added.doc, session: { layer, frame, element: added.element, anchor: 0, caret: 0 }, selection: null }, 'text.create', true);
}

/** Sai da edição (Esc = select true: o campo fica selecionado; clique fora e troca de ferramenta = false). Não grava passo. */
export function exitEdit(state: TextState, env: FontEnvironment, select: boolean): TextStep | null {
  if (!state.session) return null;
  const out = exitTextEdit(state.doc, state.session, env, select);
  return step({ doc: out.doc, session: null, selection: out.selection }, null, true);
}

/** Entra num campo existente com o cursor em `index` (o clique da Text): não grava passo. */
export function enterAt(state: TextState, layer: number, frame: number, element: number, index: number): TextStep {
  return step({ ...state, session: { layer, frame, element, anchor: index, caret: index }, selection: null }, null, true);
}

/** O duplo clique da Selection num campo: entra, cursor no fim (ou a palavra, se já estava selecionado); passo Double Click. */
export function enterByDouble(state: TextState, layer: number, frame: number, element: number, p: Point, wasSelected: boolean, env: FontEnvironment): TextStep {
  const session = enterByDoubleClick(state.doc, layer, frame, element, p, wasSelected, env);
  return step({ ...state, session, selection: null }, 'text.doubleClick', true);
}

/** Arrastar a alça até p: Resize Text. Mesmo resultado = null. */
export function resizeByHandle(state: TextState, p: Point, env: FontEnvironment): TextStep | null {
  const e = editedElement(state);
  if (!e || !state.session) return null;
  const next = resizeTextField(e, p, env);
  const action = e.text && e.text.scrollable && e.text.textType !== 'static' ? 'text.scrollResize' : 'text.resize';
  return next ? step({ ...state, doc: setSessionElement(state.doc, state.session, next) }, action, true) : null;
}

/** Duplo clique na alça quadrada: volta a crescer (Text Property). Já cresce = null. */
export function growByHandle(state: TextState, env: FontEnvironment): TextStep | null {
  const e = editedElement(state);
  if (!e || !state.session) return null;
  const next = growTextField(e, env);
  return next ? step({ ...state, doc: setSessionElement(state.doc, state.session, next) }, 'text.autoExpand', true) : null;
}

/** Ctrl+V fora da edição com texto do sistema: cria o Static de largura fixa no centro e o deixa selecionado (passo Paste). Texto vazio = null. */
export function pasteStage(state: TextState, layer: number, frame: number, text: string, attrs: TextToolAttributes, color: string, env: FontEnvironment, center: Point): TextStep | null {
  const clean = normalizeTypedText(text);
  if (clean === '') return null;
  const added = addTextElement(state.doc, layer, frame, pastedTextField(clean, attrs, color, env, center));
  if (added.element < 0) return null;
  const content = frameContentAt(added.doc, layer, frame)!;
  const selection = placeKeySelection(frame, { layer, frame }, groupsOnly(content.shape, [added.element]));
  return step({ doc: added.doc, session: null, selection }, 'text.pasteStage', true);
}

// ---- o Properties, o menu Text, os atalhos e a cor ----

/** Os campos de texto escolhidos no palco (todas as camadas), só se tudo o que está escolhido é campo de texto. */
interface SelectedField {
  readonly layer: number;
  readonly frame: number;
  readonly index: number;
  readonly element: GroupElement;
}
function selectedFields(state: TextState): readonly SelectedField[] | null {
  const out: SelectedField[] = [];
  for (const part of stageParts(state.selection)) {
    if (hasShapeParts(part.selection)) return null;
    const frame = stagePartFrame(state.selection!, part);
    const content = frameContentAt(state.doc, part.layer, frame);
    if (!content) return null;
    for (const index of part.selection.groups) {
      const element = content.elements[index];
      if (!element?.text) return null;
      out.push({ layer: part.layer, frame, index, element });
    }
  }
  return out.length > 0 ? out : null;
}

/** O alvo de agora: a sessão (edição) vence; senão os campos de texto da seleção (todas as camadas, só se todos os escolhidos são texto); senão a Text se ela está ativa. */
export function textTarget(state: TextState, attrs: TextToolAttributes, textToolActive: boolean): TextTarget | null {
  const e = editedElement(state);
  if (e?.text && state.session) return { kind: 'edit', field: e.text, session: state.session };
  const fields = selectedFields(state);
  if (fields) return { kind: 'fields', fields: fields.map((f) => f.element.text!) };
  return textToolActive && state.selection === null ? { kind: 'tool', attrs } : null;
}

const TOGGLES = new Set<TextChange['kind']>(['toggleBold', 'toggleItalic', 'toggleCharacterPosition']);
const PARAGRAPH_CHANGES = new Set<TextChange['kind']>(['alignment', 'indent', 'leftMargin', 'rightMargin', 'lineSpacing']);

/**
 * O campo em edição depois da mudança (já habilitada): o trecho escolhido, ou o parágrafo do cursor nas de parágrafo. null = sem efeito.
 * Não cobre o cursor sem trecho numa mudança de letra: `pendingAfter` decide antes e a mudança vira estilo pendente.
 */
function editedFieldAfter(field: TextField, session: TextEditSession, change: TextChange, catalog: readonly FontFaceInfo[]): TextField | null {
  const [a, b] = selectionRange(session);
  const range = a === b ? null : ([a, b] as const);
  const paragraphRange = a === b ? ([a, b] as const) : range;
  const next = applyTextChange(field, change, PARAGRAPH_CHANGES.has(change.kind) ? paragraphRange : range, catalog);
  return next === field ? null : next;
}

/** Os campos escolhidos que a mudança altera, com o campo novo de cada um (Bold e Itálico decididos juntos por `toggledValue`). Vazio = não habilitada ou nada muda. */
function fieldsAfter(fields: readonly SelectedField[], change: TextChange, catalog: readonly FontFaceInfo[]): readonly { readonly at: SelectedField; readonly next: TextField }[] {
  if (!textChangeEnabled({ kind: 'fields', fields: fields.map((f) => f.element.text!) }, change)) return [];
  const value = TOGGLES.has(change.kind) ? toggledValue(fields.map((f) => f.element.text!), change as Extract<TextChange, { kind: 'toggleBold' | 'toggleItalic' | 'toggleCharacterPosition' }>) : undefined;
  const out: { at: SelectedField; next: TextField }[] = [];
  for (const at of fields) {
    const next = applyTextChange(at.element.text as TextField, change, null, catalog, value);
    if (next !== at.element.text) out.push({ at, next });
  }
  return out;
}

/**
 * Um gesto do Properties, do menu Text, de um atalho ou da cor: aplica no alvo e devolve o estado novo e o passo (textChangeStep), ou os `attrs` novos
 * quando o alvo é a Text. step null = nada muda ou não habilitado (sem passo). Vários campos = um passo. Com o cursor sem trecho a mudança de caractere
 * vira estilo pendente (sem passo). Quem chama grava `checkpoint(step.action)` antes de aplicar `step.state`.
 */
export function applyTextProps(state: TextState, attrs: TextToolAttributes, change: TextChange, env: FontEnvironment): { readonly step: TextStep | null; readonly attrs: TextToolAttributes } {
  const none = { step: null, attrs };
  const catalog = env.catalog;
  const edited = editedElement(state);
  if (edited?.text && state.session) {
    if (!textChangeEnabled({ kind: 'edit', field: edited.text, session: state.session }, change)) return none;
    const pending = pendingAfter(state.session, edited.text, change, catalog);
    if (pending) return pending === state.session ? none : { step: step({ ...state, session: pending }, null), attrs };
    const next = editedFieldAfter(edited.text, state.session, change, catalog);
    if (!next) return none;
    const element = refreshTextArea({ ...edited, text: next }, env, true);
    const echo = textChangeEcho(change);
    return { step: { ...step({ ...state, doc: setSessionElement(state.doc, state.session, element) }, textChangeStep(change), true), ...(echo ? { echo } : {}) }, attrs };
  }
  const fields = selectedFields(state);
  if (fields) {
    const after = fieldsAfter(fields, change, catalog);
    let doc = state.doc;
    for (const { at, next } of after) {
      const content = frameContentAt(doc, at.layer, at.frame)!;
      const element = refreshTextArea({ ...content.elements[at.index]!, text: next }, env, false);
      doc = setFrameContent(doc, at.layer, at.frame, { shape: content.shape, elements: content.elements.map((e, i) => (i === at.index ? element : e)) });
    }
    return after.length > 0 ? { step: step({ ...state, doc }, textChangeStep(change), true), attrs } : none;
  }
  if (!textChangeEnabled(null, change)) return none;
  return { step: null, attrs: applyToToolAttributes(attrs, change, catalog) };
}

/**
 * As faces que o resultado de `change` mede e desenha e que ainda não têm arquivo em `env.files`, sem repetir: o renderer as lê ANTES de aplicar
 * (o layout pula as letras de uma face sem arquivo e a caixa sairia curta). Sem layout: aplica a mudança como `applyTextProps` aplicaria e junta
 * `fieldFaces` do que mudou (na edição o campo; com o cursor sem trecho um campo-sonda com o estilo pendente; nos campos escolhidos cada um que muda).
 * Vazio = pode aplicar já (também a Text sem campo e a mudança que não muda nada).
 */
export function textPropsFaces(state: TextState, change: TextChange, env: FontEnvironment): readonly FontFaceInfo[] {
  const catalog = env.catalog;
  const changed: TextField[] = [];
  const edited = editedElement(state);
  if (edited?.text && state.session) {
    if (textChangeEnabled({ kind: 'edit', field: edited.text, session: state.session }, change)) {
      const pending = pendingAfter(state.session, edited.text, change, catalog);
      // O cursor sem trecho: o próximo texto leva o estilo pendente; o campo-sonda é o campo com uma letra digitada ali, a face que ele vai medir.
      if (pending) {
        if (pending !== state.session) changed.push(replaceRange(edited.text, state.session.caret, state.session.caret, 'a', undefined, pending.pending));
      } else {
        const next = editedFieldAfter(edited.text, state.session, change, catalog);
        if (next) changed.push(next);
      }
    }
  } else {
    const fields = selectedFields(state);
    if (fields) for (const { next } of fieldsAfter(fields, change, catalog)) changed.push(next);
  }
  const out = new Map<string, FontFaceInfo>();
  for (const field of changed) for (const info of fieldFaces(field, env)) if (!env.files.has(faceKey(info))) out.set(faceKey(info), info);
  return [...out.values()];
}

/** Shift+duplo clique na alça do Dynamic/Input em edição: liga o Scrollable (Text Property). Já rolável, Static ou fora da edição = null. */
export function scrollByHandle(state: TextState, env: FontEnvironment): TextStep | null {
  const e = editedElement(state);
  if (!e?.text || !state.session || e.text.textType === 'static' || e.text.scrollable) return null;
  const next = refreshTextArea({ ...e, text: { ...e.text, scrollable: true } }, env, true);
  return step({ ...state, doc: setSessionElement(state.doc, state.session, next) }, 'text.property', true);
}
