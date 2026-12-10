// Window > Toolbars: Main, Controller e Edit Bar. Regras como o original
// os itens do menu, a Edit Bar escondível, a Main e a Controller como janelas flutuantes
// (primeira vez em (1, 12), não encaixam, o × esconde), os botões de cada uma e o que o clique faz. Puro e imutável; nenhuma função
// grava passo de Desfazer nem marca o documento. A interface só guarda e desenha.

import type { ControlCommand } from './playback';

export type ToolbarId = 'main' | 'controller' | 'editBar';
export type FloatingToolbarId = 'main' | 'controller';

export interface Size {
  readonly w: number;
  readonly h: number;
}

/** Window > Toolbars, na ordem do original: Main, Controller, Edit Bar; sem atalho. */
export const TOOLBAR_MENU_ITEMS: readonly { readonly id: ToolbarId; readonly label: 'Main' | 'Controller' | 'Edit Bar' }[] = [
  { id: 'main', label: 'Main' },
  { id: 'controller', label: 'Controller' },
  { id: 'editBar', label: 'Edit Bar' },
];

/** A faixa da Edit Bar (29 + 1 de linha), como o original. O CSS `.edit-bar { height: 30px }` já é este valor. */
export const EDIT_BAR_HEIGHT = 30;

/** Onde a Main e a Controller aparecem a primeira vez (no original, da tela; no Flush, da janela). */
export const TOOLBAR_FIRST_PLACE = { x: 1, y: 12 } as const;

/** A área de botões como o original (o cliente da janela flutuante). */
export const TOOLBAR_CLIENT: Readonly<Record<FloatingToolbarId, Size>> = {
  main: { w: 445, h: 30 },
  controller: { w: 163, h: 30 },
};

/** Moldura do Flush (a do Windows não é copiada): barra de título e borda. */
export const TOOLBAR_CHROME = { title: 20, border: 1 } as const;

/** Caixa da janela flutuante = cliente + moldura (447×52 e 165×52). */
export const toolbarBox = (id: FloatingToolbarId): Size => ({
  w: TOOLBAR_CLIENT[id].w + 2 * TOOLBAR_CHROME.border,
  h: TOOLBAR_CLIENT[id].h + TOOLBAR_CHROME.title + 2 * TOOLBAR_CHROME.border,
});

export interface FloatingToolbarState {
  readonly shown: boolean;
  readonly x: number;
  readonly y: number;
}
export interface ToolbarsState {
  readonly editBar: boolean;
  readonly main: FloatingToolbarState;
  readonly controller: FloatingToolbarState;
  /** De baixo para cima: a última da lista fica por cima. */
  readonly order: readonly FloatingToolbarId[];
}

/** De fábrica só a Edit Bar; Main e Controller escondidas em TOOLBAR_FIRST_PLACE. */
export const FACTORY_TOOLBARS: ToolbarsState = {
  editBar: true,
  main: { shown: false, ...TOOLBAR_FIRST_PLACE },
  controller: { shown: false, ...TOOLBAR_FIRST_PLACE },
  order: ['main', 'controller'],
};

export const toolbarShown = (s: ToolbarsState, id: ToolbarId): boolean => (id === 'editBar' ? s.editBar : s[id].shown);

const onTop = (order: readonly FloatingToolbarId[], id: FloatingToolbarId): readonly FloatingToolbarId[] => [...order.filter((o) => o !== id), id];

/** O item do menu: inverte; mostrar uma flutuante a põe por cima (fim de `order`) no lugar guardado. */
export function toggleToolbar(s: ToolbarsState, id: ToolbarId): ToolbarsState {
  if (id === 'editBar') return { ...s, editBar: !s.editBar };
  if (s[id].shown) return { ...s, [id]: { ...s[id], shown: false } };
  return { ...s, [id]: { ...s[id], shown: true }, order: onTop(s.order, id) };
}

/** O × da flutuante: esconde (o lugar fica guardado). Já escondida: o mesmo objeto. */
export function closeToolbar(s: ToolbarsState, id: FloatingToolbarId): ToolbarsState {
  if (!s[id].shown) return s;
  return { ...s, [id]: { ...s[id], shown: false } };
}

/** Clique ou arraste na flutuante: vai para cima. Já por cima: o mesmo objeto. */
export function raiseToolbar(s: ToolbarsState, id: FloatingToolbarId): ToolbarsState {
  if (s.order.at(-1) === id) return s;
  return { ...s, order: onTop(s.order, id) };
}

/** Soltar o arraste pela barra de título: o canto novo (sem encaixe em borda nenhuma). */
export function moveToolbar(s: ToolbarsState, id: FloatingToolbarId, x: number, y: number): ToolbarsState {
  if (s[id].x === x && s[id].y === y) return s;
  return { ...s, [id]: { ...s[id], x, y } };
}

/** Empurra a caixa para dentro da área: x em [0, area.w − box.w], y em [0, area.h − box.h]; área menor que a caixa → 0 (corta à direita/embaixo). */
export function fitToolbarPlace(place: { x: number; y: number }, box: Size, area: Size): { x: number; y: number } {
  const clamp = (v: number, room: number) => Math.max(0, Math.min(v, room));
  return { x: clamp(place.x, area.w - box.w), y: clamp(place.y, area.h - box.h) };
}

/** fitToolbarPlace nas duas flutuantes (com `box`, padrão toolbarBox). Nada mudou: o mesmo objeto. */
export function fitToolbars(s: ToolbarsState, area: Size, box: (id: FloatingToolbarId) => Size = toolbarBox): ToolbarsState {
  let next = s;
  for (const id of ['main', 'controller'] as const) {
    const fit = fitToolbarPlace(s[id], box(id), area);
    if (fit.x !== s[id].x || fit.y !== s[id].y) next = { ...next, [id]: { ...next[id], ...fit } };
  }
  return next;
}

// ---------- O arquivo de preferência (programa, não workspace) ----------

export const TOOLBARS_FILE_VERSION = 1;

export function serializeToolbars(s: ToolbarsState): string {
  return JSON.stringify({ version: TOOLBARS_FILE_VERSION, editBar: s.editBar, main: s.main, controller: s.controller, order: s.order });
}

const isFloating = (v: unknown): v is FloatingToolbarState => {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.shown === 'boolean' && Number.isFinite(o.x) && Number.isFinite(o.y);
};

/** null, JSON inválido, versão ≠ 1 ou campo inválido → FACTORY_TOOLBARS. */
export function parseToolbars(text: string | null): ToolbarsState {
  if (text === null) return FACTORY_TOOLBARS;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return FACTORY_TOOLBARS;
  }
  if (typeof raw !== 'object' || raw === null) return FACTORY_TOOLBARS;
  const o = raw as Record<string, unknown>;
  if (o.version !== TOOLBARS_FILE_VERSION || typeof o.editBar !== 'boolean' || !isFloating(o.main) || !isFloating(o.controller)) return FACTORY_TOOLBARS;
  const order = o.order;
  if (!Array.isArray(order) || order.length !== 2 || !order.includes('main') || !order.includes('controller')) return FACTORY_TOOLBARS;
  const place = (f: FloatingToolbarState): FloatingToolbarState => ({ shown: f.shown, x: Math.round(f.x), y: Math.round(f.y) });
  return { editBar: o.editBar, main: place(o.main), controller: place(o.controller), order: order as FloatingToolbarId[] };
}

// ---------- Main ----------

export type MainButtonId =
  | 'new' | 'open' | 'bridge' | 'save' | 'print' | 'cut' | 'copy' | 'paste' | 'undo' | 'redo'
  | 'snap' | 'smooth' | 'straighten' | 'rotateSkew' | 'scale' | 'align';
export type MainButtonRun = { readonly menu: string } | { readonly magnet: true } | { readonly inert: true } | { readonly newDocument: 'direct' };
export interface MainButton {
  readonly id: MainButtonId;
  /** A dica do original (toolbars.json main.buttons[].tip). */
  readonly tip: string;
  /** O que o clique faz: o rótulo que o App passa ao runCommand (o mesmo do menu), o ímã do Tools, ou nada. */
  readonly run: MainButtonRun;
  /** Último do grupo (separador depois): Print, Paste, Redo. */
  readonly groupEnd?: true;
}

export const MAIN_TOOLBAR_BUTTONS: readonly MainButton[] = [
  // O botão cria direto (conferido), sem passar pela janela New Document do File > New...
  { id: 'new', tip: 'New', run: { newDocument: 'direct' } },
  { id: 'open', tip: 'Open', run: { menu: 'Open...' } },
  // Fora do escopo (o original mostra um aviso de Bridge ausente): visível e inerte.
  { id: 'bridge', tip: 'Go to Bridge', run: { inert: true } },
  { id: 'save', tip: 'Save', run: { menu: 'Save' } },
  { id: 'print', tip: 'Print', run: { menu: 'Print...' }, groupEnd: true },
  { id: 'cut', tip: 'Cut', run: { menu: 'Cut' } },
  { id: 'copy', tip: 'Copy', run: { menu: 'Copy' } },
  { id: 'paste', tip: 'Paste', run: { menu: 'Paste in Center' }, groupEnd: true },
  { id: 'undo', tip: 'Undo', run: { menu: 'Undo' } },
  { id: 'redo', tip: 'Redo', run: { menu: 'Redo' }, groupEnd: true },
  { id: 'snap', tip: 'Snap to Objects', run: { magnet: true } },
  { id: 'smooth', tip: 'Smooth', run: { menu: 'Advanced Smooth...' } },
  { id: 'straighten', tip: 'Straighten', run: { menu: 'Advanced Straighten...' } },
  { id: 'rotateSkew', tip: 'Rotate and Skew', run: { menu: 'Rotate and Skew' } },
  { id: 'scale', tip: 'Scale', run: { menu: 'Scale' } },
  { id: 'align', tip: 'Align', run: { menu: 'Align' } },
];

export interface ToolbarButtonState {
  readonly enabled: boolean;
  readonly pressed: boolean;
}
export interface MainToolbarInput {
  /** Há seleção no palco (selection !== null, também na edição no lugar). */
  readonly hasSelection: boolean;
  /** history.past / history.future não vazios. */
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** O Paste in Center habilitado no Edit (o mesmo stageEnabled do menu). */
  readonly canPaste: boolean;
  /** Cut e Copy habilitados no Edit (o mesmo stageEnabled do menu: várias camadas, camada travada). Ausente: segue `hasSelection`. */
  readonly canCut?: boolean;
  readonly canCopy?: boolean;
  /** O ímã do Tools (lastSnap.snapToObjects: o último valor escolhido). */
  readonly snapToObjects: boolean;
  /** A Free Transform escolhida com Rotate and Skew ou Scale ligado; null nos outros casos. */
  readonly transformMode: 'rotateSkew' | 'scale' | null;
}

/** Cinza: cut, copy, smooth, straighten, rotateSkew, scale sem seleção; undo/redo sem passo; paste sem cópia. Afundado: snap (ímã), rotateSkew e scale (modo). */
export function mainToolbarState(input: MainToolbarInput): Readonly<Record<MainButtonId, ToolbarButtonState>> {
  const sel = input.hasSelection;
  const on = (enabled: boolean, pressed = false): ToolbarButtonState => ({ enabled, pressed });
  return {
    new: on(true), open: on(true), bridge: on(true), save: on(true), print: on(true),
    cut: on(input.canCut ?? sel), copy: on(input.canCopy ?? sel), paste: on(input.canPaste),
    undo: on(input.canUndo), redo: on(input.canRedo),
    snap: on(true, input.snapToObjects),
    smooth: on(sel), straighten: on(sel),
    rotateSkew: on(sel, input.transformMode === 'rotateSkew'),
    scale: on(sel, input.transformMode === 'scale'),
    align: on(true),
  };
}

// ---------- Controller ----------

export type ControllerButtonId = 'stop' | 'first' | 'back' | 'play' | 'forward' | 'last';

export const CONTROLLER_BUTTONS: readonly { readonly id: ControllerButtonId; readonly tip: string }[] = [
  { id: 'stop', tip: 'Stop' },
  { id: 'first', tip: 'Go to first frame' },
  { id: 'back', tip: 'Step back one frame' },
  { id: 'play', tip: 'Play' },
  { id: 'forward', tip: 'Step forward one frame' },
  { id: 'last', tip: 'Go to last frame' },
];

/** `controlEnabled` = o que habilita Control > Play hoje. Os seis seguem ele (1 quadro: cinza; mais: habilitados, também no quadro 1); Play afundado tocando. */
export function controllerState(input: { readonly controlEnabled: boolean; readonly playing: boolean }): Readonly<Record<ControllerButtonId, ToolbarButtonState>> {
  const on = (pressed = false): ToolbarButtonState => ({ enabled: input.controlEnabled, pressed });
  return { stop: on(), first: on(), back: on(), play: on(input.playing), forward: on(), last: on() };
}

export type ControllerAction =
  | { readonly kind: 'halt' }
  | { readonly kind: 'play' }
  | { readonly kind: 'control'; readonly command: ControlCommand }
  | null;

const CONTROLLER_COMMANDS: Readonly<Record<'first' | 'back' | 'forward' | 'last', ControlCommand>> = {
  first: 'rewind',
  back: 'stepBackward',
  forward: 'stepForward',
  last: 'goToEnd',
};

/** stop: tocando → halt, parado → null; play: parado → play, tocando → null; first/back/forward/last → control rewind/stepBackward/stepForward/goToEnd. */
export function controllerAction(id: ControllerButtonId, playing: boolean): ControllerAction {
  if (id === 'stop') return playing ? { kind: 'halt' } : null;
  if (id === 'play') return playing ? null : { kind: 'play' };
  return { kind: 'control', command: CONTROLLER_COMMANDS[id] };
}
