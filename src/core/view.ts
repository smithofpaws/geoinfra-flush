// A vista do palco: zoom, rolagem, barras, Fit in Window, Show Frame, Show All, Zoom, Pasteboard, Preview Mode, Hide Edges
// e os atalhos do View. Tudo puro: não olha o documento nem o History (o `useStageView` do renderer monta `ViewSpace` e `ViewTargets` e aplica o
// resultado). Regra e medidas do original.
import type { Doc, PreviewMode, RulerUnit, Timeline } from './document';
import type { Box, Point } from './geometry';
import type { SymbolLevel } from './symbolEdit';
import type { ToolId } from './tools';

export type { PreviewMode } from './document';

// ---- Limites do zoom ----

/** O original vai a 7,8125% (a lista mostra "8%") e a 2000% (e zin2000). */
export const MIN_ZOOM = 7.8125;
export const MAX_ZOOM = 2000;

export const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

// ---- Escala de tela e unidades da régua ----

/** Teto dos pixels de tela por pixel do documento: nas unidades físicas o zoom vai a 1500%. */
export const MAX_SCREEN_SCALE = 20;
/** Com unidade física na régua o original trata o zoom como tamanho real numa tela de 96 dpi: 100% desenha o documento a 4/3 (550 px viram 733). */
export const PHYSICAL_UNIT_SCALE = 4 / 3;
/** O fator do zoom de uma Ruler units: Pixels 1, as outras 4/3. */
export const unitViewScale = (unit: RulerUnit): number => (unit === 'pixels' ? 1 : PHYSICAL_UNIT_SCALE);
/** Px de tela por px do documento: zoom/100 × a escala da unidade, no máximo 20. */
export const screenScale = (zoom: number, unitScale = 1): number => Math.min(MAX_SCREEN_SCALE, (zoom / 100) * unitScale);
/** O tamanho de 1 px de tela em px do documento (o inverso de screenScale): é o `pixel` que Brush, Smooth/Straighten e as tolerâncias recebem. */
export const screenPixel = (zoom: number, unitScale = 1): number => 1 / screenScale(zoom, unitScale);
/** O zoom máximo com a escala da unidade: 2000 em Pixels, 1500 nas outras (o arredondamento tira o resto de 2000 / (4/3)). */
export const maxZoomFor = (unitScale = 1): number => Math.min(MAX_ZOOM, Math.round((MAX_ZOOM / unitScale) * 1e9) / 1e9);
export const clampZoomFor = (zoom: number, unitScale = 1): number => Math.min(maxZoomFor(unitScale), Math.max(MIN_ZOOM, zoom));

/** View > Zoom In e clique da ferramenta Zoom: dobra. */
export const zoomIn = (zoom: number) => clampZoom(zoom * 2);

/** View > Zoom Out e Alt+clique da ferramenta Zoom: metade. */
export const zoomOut = (zoom: number) => clampZoom(zoom / 2);

// ---- A vista e a rolagem ----

/** Margem do pasteboard em volta do palco, em px do documento (×zoom na tela): como o original. */
export const PASTEBOARD_MARGIN = 720;
export const pasteboardMargin = (scale: number): number => PASTEBOARD_MARGIN * scale;

// O o (Document Properties) ainda contam a rolagem por eixo com estas três (a vista usa ViewSpace e frameScroll, abaixo).

/** Onde o palco começa na área visível, num eixo: centrado e arredondado para baixo como no original; maior que a área, a margem (a rolagem chega às bordas). */
export const stageOffset = (view: number, size: number, margin: number): number => Math.max(margin, Math.floor((view - size) / 2));

/** A rolagem guardada depois de a vista mudar de tamanho: presa a [0, palco + 2·margem − vista] (0 com a faixa vazia). */
export function clampScroll(scroll: number, view: number, stagePx: number, scale: number): number {
  const max = stagePx + 2 * pasteboardMargin(scale) - view;
  return Math.min(Math.max(scroll, 0), Math.max(0, max));
}

/** A rolagem (scrollLeft/Top) que centra o palco como o (stageOffset), presa à faixa válida. */
export function centeredScroll(view: number, stagePx: number, scale: number): number {
  return clampScroll(pasteboardMargin(scale) - stageOffset(view, stagePx, 0), view, stagePx, scale);
}

/** Espessura de cada barra de rolagem. */
export const SCROLLBAR_PX = 17;

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** O que as contas precisam da vista. Coordenadas "do palco" = as do canvas: px do documento, (0, 0) no canto do palco. */
export interface ViewSpace {
  readonly doc: Size;
  /** false: margem 0 e o resto do Pasteboard desligado (View > Pasteboard). */
  readonly pasteboard: boolean;
  /** A vista inteira, com o lugar das barras (px de tela). */
  readonly outer: Size;
  /** UnitViewScale da Ruler units do documento; ausente = 1 (Pixels). */
  readonly unitScale?: number;
}

/** Zoom (%) e o ponto do palco que fica no centro da área visível. */
export interface ViewFrame {
  readonly zoom: number;
  readonly center: Point;
}

/** A margem do mundo em volta do palco, em px do documento. */
export const viewMargin = (space: ViewSpace): number => (space.pasteboard ? PASTEBOARD_MARGIN : 0);

// Os produtos de ponto flutuante (zoom = V / lado · 100 · lado / 100) podem passar de V por 1e-13: não é uma barra.
const FIT_EPSILON = 1e-6;

/** Cada barra só aparece quando o mundo daquele eixo (documento + margem de cada lado) vezes o zoom não cabe; uma barra tira 17 px do outro eixo. No Fit in Window não há barras. */
export function scrollbarsAt(space: ViewSpace, zoom: number, fit: boolean): { horizontal: boolean; vertical: boolean } {
  if (fit) return { horizontal: false, vertical: false };
  const scale = screenScale(zoom, space.unitScale);
  const margin = viewMargin(space);
  const worldW = (space.doc.width + 2 * margin) * scale;
  const worldH = (space.doc.height + 2 * margin) * scale;
  let horizontal = false;
  let vertical = false;
  for (let i = 0; i < 3; i++) {
    const h: boolean = worldW > space.outer.width - (vertical ? SCROLLBAR_PX : 0) + FIT_EPSILON;
    const v: boolean = worldH > space.outer.height - (h ? SCROLLBAR_PX : 0) + FIT_EPSILON;
    if (h === horizontal && v === vertical) break;
    horizontal = h;
    vertical = v;
  }
  return { horizontal, vertical };
}

/** A área visível (clientWidth e clientHeight): a vista sem as barras que o zoom pede. */
export function visibleSize(space: ViewSpace, zoom: number, fit: boolean): Size {
  const bars = scrollbarsAt(space, zoom, fit);
  return { width: space.outer.width - (bars.vertical ? SCROLLBAR_PX : 0), height: space.outer.height - (bars.horizontal ? SCROLLBAR_PX : 0) };
}

/** O mundo e a faixa de rolagem em cada eixo, em px de tela. */
function axes(space: ViewSpace, zoom: number, fit: boolean): { scale: number; margin: number; view: [number, number]; max: [number, number] } {
  const scale = screenScale(zoom, space.unitScale);
  const margin = viewMargin(space);
  const v = visibleSize(space, zoom, fit);
  const world: [number, number] = [(space.doc.width + 2 * margin) * scale, (space.doc.height + 2 * margin) * scale];
  return { scale, margin, view: [v.width, v.height], max: [Math.max(0, world[0] - v.width), Math.max(0, world[1] - v.height)] };
}

const clampTo = (v: number, max: number): number => Math.min(Math.max(v, 0), max);

/** scrollLeft/scrollTop (px de tela) do quadro, presos a [0, mundo − vista] (eixo cujo mundo cabe encosta no começo da vista: rolagem 0). */
export function frameScroll(space: ViewSpace, frame: ViewFrame, fit: boolean): Point {
  const a = axes(space, frame.zoom, fit);
  return [0, 1].map((i) => clampTo((frame.center[i]! + a.margin) * a.scale - a.view[i]! / 2, a.max[i]!)) as unknown as Point;
}

/** O quadro que a rolagem de agora mostra (o inverso de frameScroll; a rolagem é presa antes). */
export function scrollFrame(space: ViewSpace, zoom: number, scroll: Point, fit: boolean): ViewFrame {
  const a = axes(space, zoom, fit);
  return { zoom, center: [0, 1].map((i) => (clampTo(scroll[i]!, a.max[i]!) + a.view[i]! / 2) / a.scale - a.margin) as unknown as Point };
}

/** Prende o centro: rolagem em [0, mundo − vista]; o eixo cujo mundo cabe encosta no começo da vista. */
export const clampFrame = (space: ViewSpace, frame: ViewFrame, fit: boolean): ViewFrame => scrollFrame(space, frame.zoom, frameScroll(space, frame, fit), fit);

/**
 * O quadro de documento novo, aberto, ou de entrar e sair de símbolo: o palco centrado e arredondado para baixo como no original, preso à faixa
 * de rolagem; palco maior que a vista começa no canto dele.
 */
export function resetFrame(space: ViewSpace, zoom: number, fit: boolean): ViewFrame {
  const a = axes(space, zoom, fit);
  const stage = [space.doc.width * a.scale, space.doc.height * a.scale];
  const scroll = [0, 1].map((i) => a.margin * a.scale - Math.max(0, Math.floor((a.view[i]! - stage[i]!) / 2))) as unknown as Point;
  return scrollFrame(space, zoom, scroll, fit);
}

// ---- A lista de zoom e o modo Fit in Window ----

export type ZoomListName = 'Fit in Window' | 'Show Frame' | 'Show All';
export const ZOOM_LIST_ITEMS: readonly string[] = ['Fit in Window', 'Show Frame', 'Show All', '25%', '50%', '100%', '200%', '400%', '800%'];

export interface ZoomState {
  /** %, de 7,8125 a 2000; decimais guardados. */
  readonly zoom: number;
  /** O modo Fit in Window (a marca do menu, sem barras, refeito a cada mudança da vista). */
  readonly fitInWindow: boolean;
  /** O nome que a lista mostra depois de escolhido nela; null = a porcentagem. */
  readonly listName: ZoomListName | null;
}
export const INITIAL_ZOOM_STATE: ZoomState = { zoom: 100, fitInWindow: false, listName: null };

/** O que a lista de zoom mostra: o nome do item escolhido nela ou o zoom arredondado ao inteiro ("179%"). */
export const zoomListText = (state: ZoomState): string => state.listName ?? `${Math.round(state.zoom)}%`;

/** Texto digitado na lista + Enter: número > 0 (um "%" no fim é aceito), preso aos limites; null = não muda nada (abc, 0, -50). */
export function parseZoomInput(text: string): number | null {
  const t = text.trim().replace(/%$/, '').trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? clampZoom(n) : null;
}

export type ViewCommand =
  | { readonly kind: 'zoomIn' }
  | { readonly kind: 'zoomOut' }
  | { readonly kind: 'percent'; readonly zoom: number; readonly from: 'menu' | 'list' | 'typed' | 'toolButton' }
  | { readonly kind: 'fitInWindow'; readonly from: 'menu' | 'list' }
  | { readonly kind: 'showFrame'; readonly from: 'menu' | 'list' | 'toolButton' }
  | { readonly kind: 'showAll'; readonly from: 'menu' | 'list' }
  | { readonly kind: 'zoomClick'; readonly at: Point; readonly out: boolean }
  | { readonly kind: 'zoomRect'; readonly rect: Box }
  | { readonly kind: 'pasteboard'; readonly on: boolean }
  /** A unidade da régua mudou: mesma escala de tela e mesmo centro; zoom = zoom × antes / depois, preso a clampZoomFor. */
  | { readonly kind: 'unitScale'; readonly unitScale: number }
  /** A vista mudou de tamanho (Timeline, F4, janela). */
  | { readonly kind: 'refit' }
  /** Documento novo ou aberto, entrar e sair de símbolo (o centerKey do StageArea). */
  | { readonly kind: 'reset' };

/** O que os comandos olham além da vista: tudo em coordenadas do palco. */
export interface ViewTargets {
  /** A caixa da seleção (sem traço) com o deslocamento da edição de símbolo; null sem seleção. */
  readonly selection: Box | null;
  /** A caixa de todo o conteúdo do quadro (Show All), já em coordenadas do palco; null = vazio. */
  readonly content: Box | null;
  /** Edição isolada: onde fica o registro do símbolo; null fora dela. */
  readonly isolated: Point | null;
}

export interface ViewResult {
  readonly state: ZoomState;
  readonly frame: ViewFrame;
  readonly space: ViewSpace;
}

/** Só o estado da lista e do modo; `zoom` é o zoom que o comando deu. */
export function nextZoomState(state: ZoomState, cmd: ViewCommand, zoom: number): ZoomState {
  switch (cmd.kind) {
    case 'zoomIn':
    case 'zoomOut':
    case 'zoomClick':
    case 'zoomRect':
    case 'percent':
      return { zoom, fitInWindow: false, listName: null };
    case 'fitInWindow':
      return { zoom, fitInWindow: true, listName: cmd.from === 'list' ? 'Fit in Window' : null };
    case 'showFrame':
      return { zoom, fitInWindow: cmd.from === 'list' ? false : state.fitInWindow, listName: cmd.from === 'list' ? 'Show Frame' : null };
    case 'showAll':
      return { zoom, fitInWindow: cmd.from === 'list' ? false : state.fitInWindow, listName: cmd.from === 'list' ? 'Show All' : null };
    case 'pasteboard':
      return { zoom, fitInWindow: cmd.on ? state.fitInWindow : false, listName: null };
    case 'unitScale':
      // O nome da lista e o modo ficam; o texto mostrado vem do zoom novo (o original deixa o de antes, defeito de redesenho não copiado).
      return { zoom, fitInWindow: state.fitInWindow, listName: state.listName };
    case 'refit':
    case 'reset':
      // Sem o modo, a Hand e a vista que muda de tamanho não tocam o que a lista mostra.
      return state.fitInWindow ? { zoom, fitInWindow: true, listName: null } : state;
  }
}

// ---- Os comandos ----

const stageCenter = (space: ViewSpace): Point => [space.doc.width / 2, space.doc.height / 2];
const boxCenter = (b: Box): Point => [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];

/** A margem m do Show Frame / Fit in Window (e a base do Show All), em px: trunc(min(L, A) em twips / 100) twips. 550 × 400 → 4; 397.85 × 133.45 → 1.3. */
export function stageMargin(doc: Size): number {
  return Math.trunc(Math.round(Math.min(doc.width, doc.height) * 20) / 100) / 20;
}

/** Show Frame e Fit in Window: o palco com margem m de cada lado (min(W, H)/100, nenhuma sem o Pasteboard) centrado na vista `view`; na edição isolada, 100% no registro. */
function frameStage(space: ViewSpace, view: Size, targets: ViewTargets): ViewFrame {
  if (targets.isolated) return { zoom: 100, center: targets.isolated };
  const { width: w, height: h } = space.doc;
  const m = space.pasteboard ? stageMargin(space.doc) : 0;
  return { zoom: clampZoomFor((Math.min(view.width / (w + 2 * m), view.height / (h + 2 * m)) * 100) / (space.unitScale ?? 1), space.unitScale), center: stageCenter(space) };
}

/** Show All: a caixa de todo o conteúdo com margem 2m de cada lado (m de cada lado sem o Pasteboard, com a caixa cortada pelo palco); vazio: o palco sem margem. */
function frameAll(space: ViewSpace, view: Size, targets: ViewTargets): ViewFrame {
  const { width: w, height: h } = space.doc;
  let box = targets.content;
  if (box && !space.pasteboard) {
    box = { minX: Math.max(box.minX, 0), minY: Math.max(box.minY, 0), maxX: Math.min(box.maxX, w), maxY: Math.min(box.maxY, h) };
    if (box.minX > box.maxX || box.minY > box.maxY) box = null;
  }
  const unit = space.unitScale ?? 1;
  if (!box) return { zoom: clampZoomFor((Math.min(view.width / w, view.height / h) * 100) / unit, space.unitScale), center: stageCenter(space) };
  const m = stageMargin(space.doc);
  const margin = space.pasteboard ? 2 * m : m;
  const zoom = Math.min(view.width / (box.maxX - box.minX + 2 * margin), view.height / (box.maxY - box.minY + 2 * margin)) * 100;
  return { zoom: clampZoomFor(zoom / unit, space.unitScale), center: boxCenter(box) };
}

/**
 * Em volta de que ponto o zoom muda: por eixo, com o palco inteiro dentro da vista antes do comando o centro novo é o do
 * palco (o da caixa da seleção, havendo seleção); senão o ponto que estava no centro da vista continua no centro.
 */
function anchoredCenter(space: ViewSpace, state: ZoomState, before: ViewFrame, targets: ViewTargets): Point {
  const fit = state.fitInWindow;
  const a = axes(space, before.zoom, fit);
  const scroll = frameScroll(space, before, fit);
  const kept = clampFrame(space, before, fit).center;
  const sel = targets.selection;
  const size = [space.doc.width, space.doc.height];
  return [0, 1].map((i) => {
    const left = a.margin * a.scale - scroll[i]!;
    const right = left + size[i]! * a.scale;
    if (left < -0.5 || right > a.view[i]! + 0.5) return kept[i]!;
    return sel ? (i === 0 ? (sel.minX + sel.maxX) / 2 : (sel.minY + sel.maxY) / 2) : size[i]! / 2;
  }) as unknown as Point;
}

/**
 * Show Frame e Show All medem a vista que o zoom NOVO deixa (as barras que ele pede, ou nenhuma no Fit in Window): um 50% de 1000 × 100 só tem a barra
 * vertical, mas o Show All sai em 1141%, que tem as duas, e a altura da conta é 730 e não 747. Refaz a conta até estabilizar.
 */
function settled(space: ViewSpace, from: number, fit: boolean, compute: (view: Size) => ViewFrame): ViewFrame {
  let frame = compute(visibleSize(space, from, fit));
  for (let i = 0; i < 3; i++) {
    const next = compute(visibleSize(space, frame.zoom, fit));
    if (next.zoom === frame.zoom) break;
    frame = next;
  }
  return frame;
}

/** Um comando de vista. Puro: não olha o documento nem o History. `space.pasteboard` é o de antes; o resultado traz o de depois. */
export function runViewCommand(space: ViewSpace, state: ZoomState, before: ViewFrame, cmd: ViewCommand, targets: ViewTargets): ViewResult {
  const done = (frame: ViewFrame, nextSpace: ViewSpace = space): ViewResult => {
    const next = nextZoomState(state, cmd, frame.zoom);
    return { state: next, frame: clampFrame(nextSpace, frame, next.fitInWindow), space: nextSpace };
  };
  const view = visibleSize(space, before.zoom, state.fitInWindow);
  switch (cmd.kind) {
    case 'zoomIn':
    case 'zoomOut':
    case 'percent': {
      const zoom = clampZoomFor(cmd.kind === 'zoomIn' ? zoomIn(before.zoom) : cmd.kind === 'zoomOut' ? zoomOut(before.zoom) : cmd.zoom, space.unitScale);
      return done({ zoom, center: anchoredCenter(space, state, before, targets) });
    }
    case 'zoomClick':
      return done({ zoom: clampZoomFor(cmd.out ? zoomOut(before.zoom) : zoomIn(before.zoom), space.unitScale), center: cmd.at });
    case 'zoomRect': {
      const w = cmd.rect.maxX - cmd.rect.minX;
      const h = cmd.rect.maxY - cmd.rect.minY;
      const ratio = Math.min(w > 0 ? view.width / w : Infinity, h > 0 ? view.height / h : Infinity);
      return done({ zoom: clampZoomFor((ratio * 100) / (space.unitScale ?? 1), space.unitScale), center: boxCenter(cmd.rect) });
    }
    case 'showFrame':
      // Escolhido na lista, ele já desligou o modo Fit in Window: a vista é a com barras.
      return done(settled(space, before.zoom, cmd.from === 'list' ? false : state.fitInWindow, (v) => frameStage(space, v, targets)));
    case 'fitInWindow':
      return done(frameStage(space, space.outer, targets));
    case 'showAll':
      return done(settled(space, before.zoom, cmd.from === 'list' ? false : state.fitInWindow, (v) => frameAll(space, v, targets)));
    case 'pasteboard': {
      if (cmd.on === space.pasteboard) return { state, frame: clampFrame(space, before, state.fitInWindow), space };
      const next: ViewSpace = { ...space, pasteboard: cmd.on };
      // Desligar: 100% com o palco no canto. Ligar: o Show Frame (→ pb-on).
      return done(cmd.on ? settled(next, before.zoom, state.fitInWindow, (v) => frameStage(next, v, targets)) : { zoom: 100, center: stageCenter(next) }, next);
    }
    case 'unitScale': {
      const next: ViewSpace = { ...space, unitScale: cmd.unitScale };
      if (state.fitInWindow) return done(frameStage(next, next.outer, targets), next);
      return done({ zoom: clampZoomFor((before.zoom * (space.unitScale ?? 1)) / cmd.unitScale, cmd.unitScale), center: before.center }, next);
    }
    case 'refit':
    case 'reset': {
      if (state.fitInWindow) return done(frameStage(space, space.outer, targets));
      const frame = cmd.kind === 'reset' ? resetFrame(space, state.zoom, false) : before;
      return { state, frame: clampFrame(space, frame, false), space };
    }
  }
}

// ---- Show All: de onde vem o conteúdo ----

/** De onde vem o Show All: o símbolo da edição isolada mais de dentro (com o deslocamento dele no palco) ou a cena (edição no lugar inclusive). */
export function showAllSource(levels: readonly SymbolLevel[]): { readonly symbolId: string | null; readonly offset: Point } {
  for (let i = levels.length - 1; i >= 0; i--) {
    const level = levels[i]!;
    if (level.mode === 'isolated') return { symbolId: level.symbolId, offset: [level.view.tx, level.view.ty] };
  }
  return { symbolId: null, offset: [0, 0] };
}

// ---- Atalhos ----

/** Atalhos de vista → o rótulo do item de menu que eles disparam (como o Snap to Objects); null = não é de vista. */
export function viewShortcut(e: { code: string; ctrl: boolean; alt: boolean; shift: boolean; meta?: boolean; key?: string }): string | null {
  if (!e.ctrl || e.meta) return null;
  // O ";" (guias) pelo e.key, antes do e.code: no ABNT2 a tecla do ";" tem code 'Slash', o da "/" do Snap to Objects. "/" e "?" não são daqui.
  const semicolon = e.key === ';' || e.key === ':' || (e.key !== '/' && e.key !== '?' && e.code === 'Semicolon');
  if (semicolon) return e.alt ? (e.shift ? null : 'Lock Guides') : e.shift ? 'Snap to Guides' : 'Show Guides';
  // A aspa pelo e.key ("'" ou '"'; no ABNT2 ela é Backquote); o code Quote só vale quando o e.key não é de outra tecla impressa (no ABNT2 é o "~", Dead).
  const quote = e.key === "'" || e.key === '"' || (e.code === 'Quote' && (e.key === undefined || e.key.length !== 1));
  if (quote) return e.alt ? null : e.shift ? 'Snap to Grid' : 'Show Grid';
  // A barra pelo e.key (no ABNT2 o code Slash é o ";"); com Shift é o Snap to Objects, do App.
  if (e.key === '/' && !e.alt && !e.shift) return 'Edit Snapping...';
  if (e.code === 'KeyG' && e.alt && !e.shift) return 'Edit Grid...';
  if (!e.alt && !e.shift) {
    const digits: Record<string, string> = { Digit1: '100%', Digit2: 'Show Frame', Digit3: 'Show All', Digit4: '400%', Digit8: '800%' };
    if (digits[e.code]) return digits[e.code]!;
    return e.code === 'KeyH' ? 'Hide Edges' : null;
  }
  if (e.shift && !e.alt) return e.code === 'KeyW' ? 'Pasteboard' : null;
  if (e.shift && e.alt) {
    const modes: Record<string, string> = { KeyO: 'Outlines', KeyF: 'Fast', KeyA: 'Anti-Alias', KeyT: 'Anti-Alias Text', KeyR: 'Rulers', KeyG: 'Edit Guides...' };
    return modes[e.code] ?? null;
  }
  return null;
}

// ---- Hide Edges ----

/** Aperto no palco: desliga quando havia seleção, sem Shift e com ferramenta que não seja Hand nem Zoom. */
export function hideEdgesAfterPress(on: boolean, press: { readonly tool: ToolId; readonly hadSelection: boolean; readonly shift: boolean }): boolean {
  if (!on) return false;
  if (press.shift || press.tool === 'hand' || press.tool === 'zoom') return true;
  return !press.hadSelection;
}

/** Ctrl+A (Select All): desliga quando havia seleção; a partir de nada continua. */
export const hideEdgesAfterSelectAll = (on: boolean, hadSelection: boolean): boolean => on && !hadSelection;

// ---- Preview Mode e Pasteboard (do documento) ----

export const PREVIEW_MODE_ITEMS: readonly { readonly mode: PreviewMode; readonly label: string; readonly shortcut?: string }[] = [
  { mode: 'outlines', label: 'Outlines', shortcut: 'Ctrl+Alt+Shift+O' },
  { mode: 'fast', label: 'Fast', shortcut: 'Ctrl+Alt+Shift+F' },
  { mode: 'antiAlias', label: 'Anti-Alias', shortcut: 'Ctrl+Alt+Shift+A' },
  { mode: 'antiAliasText', label: 'Anti-Alias Text', shortcut: 'Ctrl+Alt+Shift+T' },
  { mode: 'full', label: 'Full' },
];
/** O modo de fábrica do original e o que vale com o campo ausente do documento (arquivos de antes e .fla abertos). */
export const DEFAULT_PREVIEW_MODE: PreviewMode = 'antiAliasText';

export const previewModeOf = (doc: Doc): PreviewMode => doc.previewMode ?? DEFAULT_PREVIEW_MODE;

/** Troca o Preview Mode do documento (o padrão some do objeto). Mesmo objeto se já está assim. */
export function setPreviewMode(doc: Doc, mode: PreviewMode): Doc {
  if (previewModeOf(doc) === mode) return doc;
  if (mode === 'antiAliasText') {
    const { previewMode: _default, ...rest } = doc;
    return rest;
  }
  return { ...doc, previewMode: mode };
}

export const pasteboardOn = (doc: Doc): boolean => !doc.pasteboardOff;

/** Liga e desliga o Pasteboard do documento (ligado some do objeto). Mesmo objeto se já está assim. */
export function setPasteboard(doc: Doc, on: boolean): Doc {
  if (pasteboardOn(doc) === on) return doc;
  if (on) {
    const { pasteboardOff: _on, ...rest } = doc;
    return rest;
  }
  return { ...doc, pasteboardOff: true };
}

/** O documento que o Desfazer, o Refazer ou o trilho do History devolveu, com o Preview Mode e o Pasteboard de agora (como keepLoopPlayback). */
export function keepDocumentView(present: Doc, restored: Doc): Doc {
  return setPasteboard(setPreviewMode(restored, previewModeOf(present)), pasteboardOn(present));
}

const outlinesMemo = new WeakMap<Timeline, Timeline>();

/** A Timeline como o Outlines a desenha: toda camada que não é pasta em contorno. Só para desenhar, nunca gravada; mesmo objeto para a mesma Timeline. */
export function outlinesTimeline(t: Timeline): Timeline {
  const hit = outlinesMemo.get(t);
  if (hit) return hit;
  const layers = t.layers.map((l) => (l.layerType === 'folder' || l.outline ? l : { ...l, outline: true }));
  const out = layers.some((l, i) => l !== t.layers[i]) ? { ...t, layers } : t;
  outlinesMemo.set(t, out);
  return out;
}

/** Preferência do programa (view.json): o último Preview Mode escolhido; texto inválido ou ausente volta ao padrão. */
export function parseViewPrefs(text: string | null): { readonly previewMode: PreviewMode } {
  try {
    const mode: unknown = text ? (JSON.parse(text) as { previewMode?: unknown }).previewMode : undefined;
    const found = PREVIEW_MODE_ITEMS.find((i) => i.mode === mode);
    if (found) return { previewMode: found.mode };
  } catch {
    // arquivo danificado: cai no padrão
  }
  return { previewMode: DEFAULT_PREVIEW_MODE };
}

export const serializeViewPrefs = (prefs: { readonly previewMode: PreviewMode }): string => JSON.stringify({ version: 1, previewMode: prefs.previewMode });
