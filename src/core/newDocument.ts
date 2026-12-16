// A janela New Document (File > New..., Ctrl+N): a lista de tipos da aba General, as categorias e os templates da aba Templates, o estado da
// janela (aba, escolha de cada lista, foco), o teclado e o mouse como passos puros, o que ela lembra e o documento que cada pedido gera. A interface
// (NewDocumentDialog) só desenha o estado e repassa teclas e cliques. Como o original.

import { createDocument, type DocumentDefaults, type Doc } from './document';
import { pageSetupOf, setPageSetup, type PrintOrientation } from './pageSetup';
import { FACTORY_PUBLISH, setPublishSettings } from './publish';
import { newPresentation } from './screenEdit';

export type NewDocumentTab = 'general' | 'templates';
export type NewDocumentTypeId = 'as3' | 'as2' | 'slides';
export type NewDocumentFocus = 'type' | 'category' | 'template' | 'ok' | 'cancel' | 'tabs';

export interface NewDocumentType {
  readonly id: NewDocumentTypeId;
  /** Rótulo da lista (o do original). */
  readonly label: string;
  readonly description: string;
  /** Versão do ActionScript das Publish Settings. */
  readonly script: 2 | 3;
}

const flaDescription = (v: string): string => `Starts a new FLA document (*.fla) with the Publish Settings set to ActionScript ${v}. An FLA document holds the media and structure of the SWF files you publish.`;
const SLIDES_DESCRIPTION = 'Starts a new slide presentation: a document of screens shown one slide after another, for a slide show or a talk. New screens are slides, each with its own timeline.';
/** Os 3 tipos que criam documento, na ordem do original (o original lista 10; a apresentação é o 5º dele). */
export const NEW_DOCUMENT_TYPES: readonly NewDocumentType[] = [
  { id: 'as3', label: 'Flush File (ActionScript 3.0)', description: flaDescription('3.0'), script: 3 },
  { id: 'as2', label: 'Flush File (ActionScript 2.0)', description: flaDescription('2.0'), script: 2 },
  { id: 'slides', label: 'Flush Slide Presentation', description: SLIDES_DESCRIPTION, script: 2 },
];

const typeById = (id: NewDocumentTypeId): NewDocumentType => NEW_DOCUMENT_TYPES.find((t) => t.id === id)!;

export interface DocumentTemplate {
  readonly id: string;
  readonly category: string;
  /** "<largura> x <altura> - <nome>": "595 x 842 - A4 Portrait". */
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly description: string;
  /** Page Setup do documento: um `PaperSize.name` e a orientação. */
  readonly paper: string;
  readonly orientation: PrintOrientation;
}

/** Os templates do Flush. */
export const DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = [
  {
    id: 'a4-portrait',
    category: 'Print',
    label: '595 x 842 - A4 Portrait',
    width: 595,
    height: 842,
    description: 'A blank A4 page in portrait orientation (595 x 842 pixels, 1 pixel = 1 point), with Page Setup set to A4 Portrait, ready for printing.',
    paper: 'A4',
    orientation: 'portrait',
  },
];
export const TEMPLATE_CATEGORIES: readonly string[] = ['Print'];
export const templatesIn = (category: string): readonly DocumentTemplate[] => DOCUMENT_TEMPLATES.filter((t) => t.category === category);

/** O que a janela lembra (preferência do programa, gravada só ao criar). */
export interface NewDocumentMemory {
  readonly tab: NewDocumentTab;
  readonly type: NewDocumentTypeId;
  readonly category: string;
  readonly template: string;
}
export const FACTORY_NEW_DOCUMENT_MEMORY: NewDocumentMemory = { tab: 'general', type: 'as3', category: 'Print', template: 'a4-portrait' };

export interface NewDocumentDialogState {
  readonly tab: NewDocumentTab;
  readonly type: NewDocumentTypeId;
  readonly category: string;
  readonly template: string;
  readonly focus: NewDocumentFocus;
  /** A General foi mostrada nesta abertura (o capricho do lembrado). */
  readonly generalShown: boolean;
}

/** Ordem do Tab de cada aba. */
export const NEW_DOCUMENT_TAB_ORDER: Readonly<Record<NewDocumentTab, readonly NewDocumentFocus[]>> = {
  general: ['type', 'ok', 'cancel', 'tabs'],
  templates: ['category', 'template', 'ok', 'cancel', 'tabs'],
};

const firstList = (tab: NewDocumentTab): NewDocumentFocus => NEW_DOCUMENT_TAB_ORDER[tab][0]!;
const firstTemplateOf = (category: string): string => templatesIn(category)[0]?.id ?? '';

/** Abre na aba e com as escolhas lembradas, foco na primeira lista; `opts` ("Create from Template") força a aba e a categoria. */
export function openNewDocumentDialog(memory: NewDocumentMemory, opts?: { readonly tab?: NewDocumentTab; readonly category?: string }): NewDocumentDialogState {
  const tab = opts?.tab ?? memory.tab;
  const category = opts?.category ?? memory.category;
  const template = category === memory.category && templatesIn(category).some((t) => t.id === memory.template) ? memory.template : firstTemplateOf(category);
  return { tab, type: memory.type, category, template, focus: firstList(tab), generalShown: tab === 'general' };
}

/** "New Document" (General) ou "New from Template" (Templates). */
export const newDocumentTitle = (tab: NewDocumentTab): string => (tab === 'general' ? 'New Document' : 'New from Template');

export type NewDocumentRequest =
  | { readonly kind: 'general'; readonly script: 2 | 3 }
  | { readonly kind: 'presentation' }
  | { readonly kind: 'template'; readonly template: string };

/** O pedido de um tipo da General: a apresentação pede o documento de telas; os outros, o documento comum com o script do tipo. */
export function requestOfType(id: NewDocumentTypeId): NewDocumentRequest {
  return id === 'slides' ? { kind: 'presentation' } : { kind: 'general', script: typeById(id).script };
}

/** O que a aba nova tem ao nascer: só a apresentação nasce com asterisco (o original a abre já alterada), em Fit in Window e com o painel "Screen" no Properties. */
export interface NewDocumentOpening {
  readonly dirty: boolean;
  readonly fitInWindow: boolean;
  readonly screenPicked: boolean;
}
export function newDocumentOpening(request: NewDocumentRequest): NewDocumentOpening {
  const presentation = request.kind === 'presentation';
  return { dirty: presentation, fitInWindow: presentation, screenPicked: presentation };
}

export type NewDocumentStep =
  | { readonly kind: 'state'; readonly state: NewDocumentDialogState }
  | { readonly kind: 'create'; readonly request: NewDocumentRequest; readonly memory: NewDocumentMemory }
  | { readonly kind: 'cancel' };

export interface NewDocumentKey {
  readonly key: 'Tab' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Enter' | 'Escape' | 'Home' | 'End' | 'Char';
  readonly shift?: boolean;
  readonly ctrl?: boolean;
  /** Só com key 'Char': o caractere digitado (e.key de uma tecla imprimível, sem Ctrl/Alt/Meta). */
  readonly char?: string;
}

/** O pedido e a memória de criar pela aba da frente (capricho: Templates sem a General mostrada → a General volta a as3). */
export function createFromDialog(state: NewDocumentDialogState): { readonly request: NewDocumentRequest; readonly memory: NewDocumentMemory } {
  const chosen = typeById(state.type);
  if (state.tab === 'general') {
    return { request: requestOfType(chosen.id), memory: { tab: 'general', type: chosen.id, category: state.category, template: state.template } };
  }
  return {
    request: { kind: 'template', template: state.template },
    memory: { tab: 'templates', type: state.generalShown ? chosen.id : 'as3', category: state.category, template: state.template },
  };
}

const create = (state: NewDocumentDialogState): NewDocumentStep => ({ kind: 'create', ...createFromDialog(state) });
const stateStep = (state: NewDocumentDialogState): NewDocumentStep => ({ kind: 'state', state });

/** A outra aba, com o foco na primeira lista dela. */
function switchTab(state: NewDocumentDialogState, tab: NewDocumentTab): NewDocumentDialogState {
  return { ...state, tab, focus: firstList(tab), generalShown: state.generalShown || tab === 'general' };
}

/** Os itens da lista em foco: id e rótulo (a letra inicial olha o rótulo). */
type ListName = 'type' | 'category' | 'template';
function itemsOf(state: NewDocumentDialogState, list: ListName): readonly { readonly id: string; readonly label: string }[] {
  if (list === 'type') return NEW_DOCUMENT_TYPES;
  if (list === 'category') return TEMPLATE_CATEGORIES.map((c) => ({ id: c, label: c }));
  return templatesIn(state.category);
}

/** Escolhe o item `index` da lista (fora dela: o mesmo estado). Categoria nova escolhe o primeiro template dela, como as setas. */
function pickInList(state: NewDocumentDialogState, list: ListName, index: number): NewDocumentDialogState {
  const item = itemsOf(state, list)[index];
  if (!item) return state;
  if (list === 'type') return { ...state, type: item.id as NewDocumentTypeId };
  if (list === 'category') return { ...state, category: item.id, template: firstTemplateOf(item.id) };
  return { ...state, template: item.id };
}

/** Home, End, setas (param nas pontas) e letra inicial (o próximo depois do atual, dando a volta; sem par, nada muda). */
function moveInList(state: NewDocumentDialogState, list: ListName, k: NewDocumentKey): NewDocumentDialogState {
  const items = itemsOf(state, list);
  const chosen = list === 'type' ? state.type : list === 'category' ? state.category : state.template;
  const at = items.findIndex((t) => t.id === chosen);
  switch (k.key) {
    case 'ArrowDown':
      return pickInList(state, list, at + 1);
    case 'ArrowUp':
      return pickInList(state, list, at - 1);
    case 'Home':
      return pickInList(state, list, 0);
    case 'End':
      return pickInList(state, list, items.length - 1);
    case 'Char': {
      const c = k.char?.toLowerCase();
      if (!c) return state;
      for (let step = 1; step <= items.length; step++) {
        const i = (at + step) % items.length;
        if (items[i]!.label.toLowerCase().startsWith(c)) return pickInList(state, list, i);
      }
      return state;
    }
    default:
      return state;
  }
}

/** Uma tecla: Tab/Shift+Tab pela ordem da aba, Ctrl+Tab troca de aba, setas, Home, End e letra na lista (setas também entre os botões), Enter cria (Cancel com foco nele), Esc cancela. Outra tecla: o mesmo estado. */
export function newDocumentKey(state: NewDocumentDialogState, k: NewDocumentKey): NewDocumentStep {
  if (k.key === 'Escape') return { kind: 'cancel' };
  if (k.key === 'Enter') return state.focus === 'cancel' ? { kind: 'cancel' } : create(state);
  if (k.key === 'Tab') {
    if (k.ctrl) return stateStep(switchTab(state, state.tab === 'general' ? 'templates' : 'general'));
    const order = NEW_DOCUMENT_TAB_ORDER[state.tab];
    const at = Math.max(0, order.indexOf(state.focus));
    return stateStep({ ...state, focus: order[(at + (k.shift ? order.length - 1 : 1)) % order.length]! });
  }
  const vertical = k.key === 'ArrowDown' || k.key === 'ArrowUp';
  switch (state.focus) {
    case 'tabs':
      if (k.key === 'ArrowLeft' || k.key === 'ArrowRight') return stateStep({ ...state, tab: state.tab === 'general' ? 'templates' : 'general', generalShown: state.generalShown || state.tab === 'templates' });
      return stateStep(state);
    case 'type':
    case 'category':
    case 'template':
      return stateStep(moveInList(state, state.focus, k));
    case 'ok':
      return stateStep(vertical ? { ...state, focus: 'cancel' } : state);
    case 'cancel':
      return stateStep(vertical ? { ...state, focus: 'ok' } : state);
  }
}

export type NewDocumentTarget =
  | { readonly tab: NewDocumentTab }
  | { readonly type: NewDocumentTypeId }
  | { readonly category: string }
  | { readonly template: string }
  | { readonly list: 'type' | 'category' | 'template' }
  | { readonly button: 'ok' | 'cancel' };

/** Um clique (ou duplo clique) na janela: escolhe e põe o foco; duplo clique num tipo ou num template cria; id desconhecido não muda nada. */
export function newDocumentClick(state: NewDocumentDialogState, target: NewDocumentTarget, double = false): NewDocumentStep {
  if ('tab' in target) return stateStep(target.tab === state.tab ? { ...state, focus: firstList(state.tab) } : switchTab(state, target.tab));
  if ('button' in target) return target.button === 'cancel' ? { kind: 'cancel' } : create(state);
  if ('list' in target) return stateStep({ ...state, focus: target.list });
  if ('type' in target) {
    if (!NEW_DOCUMENT_TYPES.some((t) => t.id === target.type)) return stateStep(state);
    const next = { ...state, type: target.type, focus: 'type' as const };
    return double ? create(next) : stateStep(next);
  }
  if ('category' in target) {
    if (!TEMPLATE_CATEGORIES.includes(target.category)) return stateStep(state);
    const next = { ...state, category: target.category, template: target.category === state.category ? state.template : firstTemplateOf(target.category), focus: 'category' as const };
    return stateStep(next);
  }
  if (!templatesIn(state.category).some((t) => t.id === target.template)) return stateStep(state);
  const next = { ...state, template: target.template, focus: 'template' as const };
  return double ? create(next) : stateStep(next);
}

/** Barra Main > New: o tipo da General lembrado, sem janela. */
export const directNewRequest = (memory: NewDocumentMemory): NewDocumentRequest => requestOfType(memory.type);

/** O documento novo: createDocument(name, defaults); AS 2.0 → script 2 nas Publish Settings; apresentação → as telas presentation > slide1; template → tamanho do template e Page Setup (papel e orientação); o resto igual. */
export function newDocumentFrom(request: NewDocumentRequest, name: string, defaults: DocumentDefaults): Doc {
  if (request.kind === 'presentation') return newPresentation(name, defaults);
  if (request.kind === 'template') {
    const t = DOCUMENT_TEMPLATES.find((x) => x.id === request.template);
    if (t) {
      const doc = createDocument(name, { ...defaults, width: t.width, height: t.height });
      return setPageSetup(doc, { ...pageSetupOf(doc), paper: t.paper, orientation: t.orientation });
    }
    return createDocument(name, defaults);
  }
  const doc = createDocument(name, defaults);
  return request.script === 2 ? setPublishSettings(doc, { ...FACTORY_PUBLISH, script: 2 }) : doc;
}

/** Tamanho do retângulo da Preview: proporcional, cabe em 180 × 184, arredondado (120 × 240 → 92 × 184; 300 × 250 → 180 × 150; A4 → 130 × 184). */
export function templatePreviewSize(width: number, height: number): { readonly width: number; readonly height: number } {
  const k = Math.min(180 / width, 184 / height);
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

const MEMORY_FILE_VERSION = 1;
/** new-document.json: { version: 1, tab, type, category, template }. */
export const serializeNewDocumentMemory = (m: NewDocumentMemory): string => JSON.stringify({ version: MEMORY_FILE_VERSION, tab: m.tab, type: m.type, category: m.category, template: m.template });

/** null, JSON inválido, versão outra, aba, categoria ou template que não existe → fábrica (tudo ou nada, como parseToolbars). Tipo removido ou desconhecido lê AS 3.0 e guarda o resto; `slides` lê a apresentação. */
export function parseNewDocumentMemory(text: string | null): NewDocumentMemory {
  if (text === null) return FACTORY_NEW_DOCUMENT_MEMORY;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return FACTORY_NEW_DOCUMENT_MEMORY;
  }
  if (typeof raw !== 'object' || raw === null) return FACTORY_NEW_DOCUMENT_MEMORY;
  const o = raw as Record<string, unknown>;
  const tab = o.tab;
  const type = o.type;
  const category = o.category;
  const template = o.template;
  if (o.version !== MEMORY_FILE_VERSION) return FACTORY_NEW_DOCUMENT_MEMORY;
  if (tab !== 'general' && tab !== 'templates') return FACTORY_NEW_DOCUMENT_MEMORY;
  if (typeof category !== 'string' || !TEMPLATE_CATEGORIES.includes(category)) return FACTORY_NEW_DOCUMENT_MEMORY;
  if (typeof template !== 'string' || !templatesIn(category).some((t) => t.id === template)) return FACTORY_NEW_DOCUMENT_MEMORY;
  return { tab, type: type === 'as2' || type === 'slides' ? type : 'as3', category, template };
}
