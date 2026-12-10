// Layout da janela e dos painéis: as medidas do original e as
// regras do que cada divisória, o redimensionar da janela, recolher, fechar, reabrir, o F4 e os painéis flutuantes fazem. É estado do
// programa: fora do documento e do Desfazer. Tudo em pixels de interface; as caixas saem de dockGeometry.ts.
//
// Modelo v2: quatro docas (esquerda e direita com colunas de grupos, de cima e de baixo com grupos empilhados), janelas
// flutuantes, e qualquer painel em qualquer grupo.

export type ColumnPanelId = 'swatches' | 'color' | 'align' | 'transform' | 'info' | 'properties' | 'library';
/** Painéis fora do escopo: aba e corpo vazio (escolha 1). */
export type InertPanelId =
  | 'motionEditor'
  | 'output'
  | 'compilerErrors'
  | 'motionPresets'
  | 'debugConsole'
  | 'variables'
  | 'project'
  | 'components';
/** Os painéis de sempre (PANEL_SPECS tem uma entrada para cada). */
export type FixedPanelId = ColumnPanelId | 'timeline' | 'tools' | 'history' | 'scene' | 'findReplace' | InertPanelId;
/** Os painéis do New library panel (N >= 2; o principal é 'library') e os das Libraries externas (N >= 1). */
export type ExtraLibraryPanelId = `library-${number}`;
export type ExternalLibraryPanelId = `extlib-${number}`;
export type PanelId = FixedPanelId | ExtraLibraryPanelId | ExternalLibraryPanelId;
export type WindowPanelId = ColumnPanelId | 'timeline' | 'tools' | 'history' | 'scene';
/** O Find and Replace não está no menu Window (Edit > Find and Replace e Ctrl+F o abrem) mas abre e fecha pelo mesmo caminho dos outros. */
export type CommandPanelId = WindowPanelId | 'findReplace';
/** 'timeline', 'color', 'align', 'props', 'tools', 'history' no padrão; novos 'g1', 'g2'... Também o prefixo dos data-layout. */
export type GroupId = string;
export type ColumnId = string;
export type FloatingId = string;
/** @deprecated nome, mantido para o código de fora: é o GroupId. */
export type PanelGroupId = GroupId;
export interface Size {
  readonly w: number;
  readonly h: number;
}

export interface PanelSpec {
  /** Rótulo da aba e do ícone. */
  readonly tab: string;
  readonly minWidth: number;
  /** Na frente, o grupo pede 208 na conta da largura da coluna (Color, Align, Info). */
  readonly fixedWidth: boolean;
  readonly height: { readonly fixed: number } | { readonly min: number };
  /** Tamanho livre de partida (flutuante e quadro do ícone); o do layout fica em `WorkspaceLayout.free`. */
  readonly free: Size;
  /** Desencaixa pela aba. */
  readonly draggable: boolean;
  /** Fora do escopo: aba e corpo vazio. */
  readonly inert: boolean;
}

const spec = (
  tab: string,
  minWidth: number,
  fixedWidth: boolean,
  height: PanelSpec['height'],
  free: Size,
  draggable = true,
  inert = false,
): PanelSpec => ({ tab, minWidth, fixedWidth, height, free, draggable, inert });
const inertSpec = (tab: string, free: Size): PanelSpec => spec(tab, 208, false, { min: 114 }, free, false, true);

export const PANEL_SPECS: Readonly<Record<FixedPanelId, PanelSpec>> = {
  swatches: spec('SWATCHES', 208, false, { min: 114 }, { w: 208, h: 254 }),
  color: spec('COLOR', 208, true, { fixed: 254 }, { w: 208, h: 254 }),
  align: spec('ALIGN', 208, true, { fixed: 114 }, { w: 208, h: 114 }),
  transform: spec('TRANSFORM', 208, false, { min: 215 }, { w: 208, h: 215 }),
  info: spec('INFO', 208, true, { fixed: 114 }, { w: 208, h: 114 }),
  properties: spec('PROPERTIES', 278, false, { min: 114 }, { w: 278, h: 300 }),
  library: spec('LIBRARY', 278, false, { min: 300 }, { w: 278, h: 300 }),
  timeline: spec('TIMELINE', 208, false, { min: 114 }, { w: 600, h: 180 }, false),
  tools: spec('TOOLS', 24, false, { min: 24 }, { w: 24, h: 959 }, false),
  history: spec('HISTORY', 208, false, { min: 114 }, { w: 208, h: 208 }),
  motionEditor: inertSpec('MOTION EDITOR', { w: 600, h: 180 }),
  // O Output tem conteúdo (as linhas do que a importação do SVG não leu); continua sem arrastar e no grupo da Timeline. Menu, Clear, Copy e Filter level do original não foram conferidos.
  output: spec('OUTPUT', 208, false, { min: 114 }, { w: 600, h: 180 }, false),
  compilerErrors: inertSpec('COMPILER ERRORS', { w: 600, h: 180 }),
  // O painel Scene (Shift+F2) abre flutuante pelo caminho de painel fora do layout (palette 208 x 114).
  scene: spec('SCENE', 208, false, { min: 114 }, { w: 208, h: 114 }),
  // O painel Find and Replace abre flutuante fora do layout; 616 x 647 com a moldura menos FLOATING_CHROME e GROUP_CHROME.
  findReplace: spec('FIND AND REPLACE', 400, false, { min: 300 }, { w: 610, h: 610 }),
  motionPresets: inertSpec('MOTION PRESETS', { w: 208, h: 261 }),
  debugConsole: inertSpec('DEBUG CONSOLE', { w: 208, h: 468 }),
  variables: inertSpec('VARIABLES', { w: 208, h: 468 }),
  project: inertSpec('PROJECT', { w: 227, h: 468 }),
  components: inertSpec('COMPONENTS', { w: 227, h: 468 }),
};

export const PANEL_IDS = Object.keys(PANEL_SPECS) as FixedPanelId[];

/** 'LIBRARY', 208 de largura, altura { min: 300 } (a do principal), livre 208 x 300 (214 x 337 com a moldura: new-panel-1 e external-panel). */
export const LIBRARY_EXTRA_SPEC: PanelSpec = spec('LIBRARY', 208, false, { min: 300 }, { w: 208, h: 300 });
export const isExtraLibraryPanel = (p: string): p is ExtraLibraryPanelId => /^library-[0-9]+$/.test(p);
export const isExternalLibraryPanel = (p: string): p is ExternalLibraryPanelId => /^extlib-[0-9]+$/.test(p);
/** PANEL_SPECS para os fixos, LIBRARY_EXTRA_SPEC para as duas famílias. Todo PANEL_SPECS[x] com x: PanelId passa por aqui. */
export const panelSpec = (panel: PanelId): PanelSpec => (isExtraLibraryPanel(panel) || isExternalLibraryPanel(panel) ? LIBRARY_EXTRA_SPEC : PANEL_SPECS[panel as FixedPanelId]);

/** 3 px escuros entre dois grupos da coluna de painéis. */
export const PANEL_GROUP_GAP = 3;
/** Faixa de abas e bordas do grupo; o grupo recolhido tem só isso. */
export const GROUP_CHROME = 20;
/** Coluna = painel + 4. */
export const COLUMN_CHROME = 4;
/** Faixa dos botões » das docas laterais. */
export const DOCK_HEADER = 12;
/** Faixa da doca vazia com o F4. */
export const DOCK_STRIP = 10;
export const TIMELINE_DOCK = { default: 197, min: 138 } as const;
export const TOOLS_WIDTH = 28;
export const TOOLS_ICON = { w: 35, h: 43 } as const;
export const ICON_WIDTH = { default: 118, iconsOnly: 35, min: 64, max: 225 } as const;
export const FLYOUT_CHROME = { w: 6, h: 25, top: 7 } as const;
/** Moldura do flutuante = painel + 6; altura = barra 13 + grupos + 4. */
export const FLOATING_CHROME = { bar: 13, w: 6, h: 17 } as const;
/** Doca de cima: 4 no fim; doca de baixo: 1 em cima e 3 embaixo. */
export const STRIP_CHROME = { top: 4, bottomTop: 1, bottomBottom: 3 } as const;
export const DEFAULT_HISTORY_PLACE = { x: 40, y: 574 } as const;

export interface PanelGroupState {
  readonly id: GroupId;
  /** Todas as abas, na ordem de antes (as fechadas também, para reabrir no mesmo lugar). */
  readonly tabs: readonly PanelId[];
  /** Abas fechadas pelo Close. */
  readonly closed: readonly PanelId[];
  readonly front: PanelId;
  /** Recolhido até as abas. */
  readonly collapsed: boolean;
  /** Close Group, o x do flutuante ou o atalho com o painel visível. */
  readonly hidden: boolean;
  /** Largura guardada do painel numa coluna (sem as bordas); nas docas de cima e de baixo não conta. */
  readonly width: number;
}
export interface PanelColumn {
  readonly id: ColumnId;
  /** De cima para baixo. */
  readonly groups: readonly PanelGroupState[];
  readonly iconized: boolean;
  readonly iconWidth: number;
}
export interface FloatingWindow {
  readonly id: FloatingId;
  /** Canto de cima à esquerda da moldura, na área. */
  readonly x: number;
  readonly y: number;
  /** Largura do painel (moldura − 6). */
  readonly width: number;
  readonly iconized: boolean;
  readonly iconWidth: number;
  readonly groups: readonly PanelGroupState[];
}

/** O que o F4 escondeu (só isso volta no F4 seguinte). */
export interface HiddenByF4 {
  readonly groups: readonly GroupId[];
}

/** Um valor por painel fixo e, quando há, um por painel Library a mais (as famílias não estão nos registros de partida: panelHeight e panelFree dão a volta). */
export type PanelMap<T> = Readonly<Record<FixedPanelId, T>> & Readonly<Partial<Record<ExtraLibraryPanelId | ExternalLibraryPanelId, T>>>;

export type MutablePanelMap<T> = { -readonly [K in keyof PanelMap<T>]: PanelMap<T>[K] };

export interface WorkspaceLayout {
  /** Da esquerda para a direita. */
  readonly left: readonly PanelColumn[];
  readonly right: readonly PanelColumn[];
  /** De cima para baixo, na largura do documento. */
  readonly top: readonly PanelGroupState[];
  readonly bottom: readonly PanelGroupState[];
  /** De baixo para cima (o último fica por cima). */
  readonly floating: readonly FloatingWindow[];
  /** Altura guardada do painel encaixado (sem a faixa); a dos fixos é a fixa. */
  readonly heights: PanelMap<number>;
  /** Tamanho livre (flutuante, quadro do ícone). */
  readonly free: PanelMap<Size>;
  // Estado da sessão: não vai para o arquivo.
  readonly flyout: PanelId | null;
  readonly hiddenByF4: HiddenByF4 | null;
}

const group = (id: GroupId, tabs: readonly PanelId[], front: PanelId, width = 278, extra: Partial<PanelGroupState> = {}): PanelGroupState => ({
  id,
  tabs,
  closed: [],
  front,
  collapsed: false,
  hidden: false,
  width,
  ...extra,
});
const column = (id: ColumnId, groups: readonly PanelGroupState[], iconWidth: number = ICON_WIDTH.default, iconized = false): PanelColumn => ({
  id,
  groups,
  iconized,
  iconWidth,
});

/** Alturas de partida: as mínimas ou fixas de cada painel. */
const baseHeights = (): Record<FixedPanelId, number> =>
  Object.fromEntries(PANEL_IDS.map((p) => [p, 'fixed' in PANEL_SPECS[p].height ? PANEL_SPECS[p].height.fixed : PANEL_SPECS[p].height.min])) as Record<FixedPanelId, number>;
const baseFree = (): MutablePanelMap<Size> => Object.fromEntries(PANEL_IDS.map((p) => [p, PANEL_SPECS[p].free])) as Record<FixedPanelId, Size>;

export const DEFAULT_HEIGHTS: PanelMap<number> = {
  ...baseHeights(),
  swatches: 254,
  color: 254,
  align: 114,
  transform: 215,
  info: 114,
  properties: 545,
  library: 545,
  timeline: 173,
  tools: 959,
  history: 208,
};

/**
 * O workspace do usuário: Timeline 197, coluna 282 com Color, Align e Properties na frente, Tools 28, ícones 118, e o History
 * num flutuante fechado em (40, 574).
 */
export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayout = {
  left: [],
  right: [
    column('main', [
      group('color', ['swatches', 'color'], 'color'),
      group('align', ['align', 'transform', 'info'], 'align'),
      group('props', ['properties', 'library'], 'properties'),
    ]),
    column('tools', [group('tools', ['tools'], 'tools', 24)], TOOLS_ICON.w),
  ],
  top: [group('timeline', ['timeline', 'motionEditor', 'output'], 'timeline', 208)],
  bottom: [],
  floating: [
    {
      id: 'history',
      x: DEFAULT_HISTORY_PLACE.x,
      y: DEFAULT_HISTORY_PLACE.y,
      width: 208,
      iconized: false,
      iconWidth: ICON_WIDTH.default,
      groups: [group('history', ['history'], 'history', 208, { hidden: true })],
    },
  ],
  heights: DEFAULT_HEIGHTS,
  free: baseFree(),
  flyout: null,
  hiddenByF4: null,
};

// ---------- Consultas ----------

export type GroupHost =
  | { readonly kind: 'column'; readonly side: 'left' | 'right'; readonly column: ColumnId }
  | { readonly kind: 'strip'; readonly side: 'top' | 'bottom' }
  | { readonly kind: 'floating'; readonly window: FloatingId };
type Found = { group: PanelGroupState; host: GroupHost };

const isVariable = (panel: PanelId): boolean => 'min' in panelSpec(panel).height;
/** layout.heights[p] com a volta para o padrão do panelSpec (as famílias de Library não estão nos registros de partida). */
export const panelHeight = (layout: WorkspaceLayout, panel: PanelId): number => layout.heights[panel] ?? minPanelHeight(panel);
/** layout.free[p] com a volta para o padrão do panelSpec. */
export const panelFree = (layout: WorkspaceLayout, panel: PanelId): Size => layout.free[panel] ?? panelSpec(panel).free;
export const minPanelHeight = (panel: PanelId): number => {
  const h = panelSpec(panel).height;
  return 'min' in h ? h.min : h.fixed;
};
export const openTabs = (g: PanelGroupState): PanelId[] => g.tabs.filter((t) => !g.closed.includes(t));
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));
const isVarExpanded = (g: PanelGroupState): boolean => !g.collapsed && isVariable(g.front);

/** Todos os grupos do layout com o lugar onde estão (colunas esquerda e direita, cima, baixo, flutuantes). */
export function allGroups(layout: WorkspaceLayout): Found[] {
  const out: Found[] = [];
  for (const side of ['left', 'right'] as const) {
    for (const c of layout[side]) for (const g of c.groups) out.push({ group: g, host: { kind: 'column', side, column: c.id } });
  }
  for (const side of ['top', 'bottom'] as const) for (const g of layout[side]) out.push({ group: g, host: { kind: 'strip', side } });
  for (const w of layout.floating) for (const g of w.groups) out.push({ group: g, host: { kind: 'floating', window: w.id } });
  return out;
}

export function findGroup(layout: WorkspaceLayout, id: GroupId): Found | null {
  return allGroups(layout).find((f) => f.group.id === id) ?? null;
}

/** O grupo que tem o painel entre as abas; null = fora do layout. */
export function groupOfPanel(layout: WorkspaceLayout, panel: PanelId): Found | null {
  return allGroups(layout).find((f) => f.group.tabs.includes(panel)) ?? null;
}

export function findColumn(layout: WorkspaceLayout, id: ColumnId): { side: 'left' | 'right'; index: number; column: PanelColumn } | null {
  for (const side of ['left', 'right'] as const) {
    const index = layout[side].findIndex((c) => c.id === id);
    if (index >= 0) return { side, index, column: layout[side][index]! };
  }
  return null;
}

export const findFloating = (layout: WorkspaceLayout, id: FloatingId): FloatingWindow | undefined => layout.floating.find((w) => w.id === id);

/** Os grupos de um lugar, na ordem. */
export function hostGroups(layout: WorkspaceLayout, host: GroupHost): readonly PanelGroupState[] {
  if (host.kind === 'column') return findColumn(layout, host.column)?.column.groups ?? [];
  if (host.kind === 'strip') return layout[host.side];
  return findFloating(layout, host.window)?.groups ?? [];
}

/** Na coluna ou no lugar: não escondido, com aba aberta e fora do F4. */
export function groupShown(layout: WorkspaceLayout, g: PanelGroupState): boolean {
  return !g.hidden && openTabs(g).length > 0 && !layout.hiddenByF4?.groups.includes(g.id);
}
const shownIn = (layout: WorkspaceLayout, groups: readonly PanelGroupState[]): PanelGroupState[] => groups.filter((g) => groupShown(layout, g));

export function hostIconized(layout: WorkspaceLayout, host: GroupHost): boolean {
  if (host.kind === 'column') return findColumn(layout, host.column)?.column.iconized ?? false;
  if (host.kind === 'floating') return findFloating(layout, host.window)?.iconized ?? false;
  return false;
}

/** A coluna que só tem o Tools: iconizada vira o ícone de 35×43 e não a coluna de ícones com nomes. */
export const isToolsColumn = (c: PanelColumn): boolean => c.groups.length > 0 && c.groups.every((g) => g.tabs.length === 1 && g.tabs[0] === 'tools');

/** Altura do grupo: 20 recolhido, ou 20 + a altura do painel da frente (fixa; guardada no encaixado; livre no flutuante). */
export function groupHeight(layout: WorkspaceLayout, g: PanelGroupState, host?: GroupHost): number {
  if (g.collapsed) return GROUP_CHROME;
  const h = panelSpec(g.front).height;
  if (host?.kind === 'floating') return GROUP_CHROME + ('fixed' in h ? h.fixed : panelFree(layout, g.front).h);
  return GROUP_CHROME + ('fixed' in h ? h.fixed : panelHeight(layout, g.front));
}

/** Largura da coluna (de painéis, ou a de ícones); 0 sem grupo visível. */
export function columnWidth(layout: WorkspaceLayout, col: PanelColumn): number {
  const shown = shownIn(layout, col.groups);
  if (shown.length === 0) return 0;
  if (col.iconized) return isToolsColumn(col) ? TOOLS_ICON.w : col.iconWidth;
  return COLUMN_CHROME + Math.max(...shown.map((g) => (panelSpec(g.front).fixedWidth ? 208 : g.width)));
}

/** O menor que a coluna pode ficar: o maior mínimo entre todas as abas abertas dos grupos visíveis + 4. */
export function minColumnWidth(layout: WorkspaceLayout, col: PanelColumn): number {
  const shown = shownIn(layout, col.groups);
  if (shown.length === 0) return 0;
  return COLUMN_CHROME + Math.max(...shown.flatMap((g) => openTabs(g).map((t) => panelSpec(t).minWidth)));
}

/** Largura da doca lateral; 0 = a doca some; 10 = a faixa do F4 (a doca tinha grupo e o F4 o escondeu). */
export function sideDockWidth(layout: WorkspaceLayout, side: 'left' | 'right'): number {
  const widths = layout[side].map((c) => columnWidth(layout, c)).filter((w) => w > 0);
  if (widths.length === 0) {
    const f4 = layout.hiddenByF4;
    const had = f4 && layout[side].some((c) => c.groups.some((g) => f4.groups.includes(g.id)));
    return had ? DOCK_STRIP : 0;
  }
  return 1 + widths.reduce((s, w) => s + w, 0) + (widths.length - 1);
}

/** Altura da doca de cima ou de baixo (sem o limite da área); 0 sem grupo; 10 = faixa do F4. */
export function stripDockHeight(layout: WorkspaceLayout, side: 'top' | 'bottom'): number {
  const shown = shownIn(layout, layout[side]);
  if (shown.length === 0) {
    const f4 = layout.hiddenByF4;
    return f4 && layout[side].some((g) => f4.groups.includes(g.id)) ? DOCK_STRIP : 0;
  }
  const body = shown.reduce((s, g) => s + groupHeight(layout, g), 0) + PANEL_GROUP_GAP * (shown.length - 1);
  return side === 'top' ? body + STRIP_CHROME.top : STRIP_CHROME.bottomTop + body + STRIP_CHROME.bottomBottom;
}

/** O painel aparece na tela (frente de grupo expandido fora de coluna em ícones; flutuante visível conta). */
export function panelVisible(layout: WorkspaceLayout, panel: PanelId): boolean {
  const f = groupOfPanel(layout, panel);
  if (!f) return false;
  const g = f.group;
  return groupShown(layout, g) && !hostIconized(layout, f.host) && !g.collapsed && g.front === panel && !g.closed.includes(panel);
}

const WINDOW_PANELS: readonly WindowPanelId[] = ['timeline', 'tools', 'properties', 'library', 'align', 'color', 'info', 'swatches', 'transform', 'history', 'scene'];

/** A marca do Window: painel visível e sem o F4 (o original não marca nada com o F4). */
export function windowChecks(layout: WorkspaceLayout): ReadonlySet<WindowPanelId> {
  if (layout.hiddenByF4) return new Set();
  return new Set(WINDOW_PANELS.filter((p) => panelVisible(layout, p)));
}

export function hidePanelsLabel(layout: WorkspaceLayout): 'Hide Panels' | 'Show Panels' {
  return layout.hiddenByF4 ? 'Show Panels' : 'Hide Panels';
}

/** Mantida: a altura do grupo no layout padrão com `front` na frente (aceita o rótulo da aba em maiúsculas). */
export function panelGroupHeight(id: GroupId, front: string): number {
  const panel = front.toLowerCase() as PanelId;
  const base = DEFAULT_WORKSPACE_LAYOUT;
  const g = findGroup(base, id)!.group;
  return groupHeight(base, { ...g, front: panel });
}

/** O maior número já usado num id `<prefixo><n>` entre grupos, colunas e flutuantes, mais um (ids novos determinísticos). */
export function nextId(layout: WorkspaceLayout, prefix: 'g' | 'c' | 'f'): string {
  const ids: string[] =
    prefix === 'g' ? allGroups(layout).map((f) => f.group.id) : prefix === 'c' ? [...layout.left, ...layout.right].map((c) => c.id) : layout.floating.map((w) => w.id);
  let max = 0;
  for (const id of ids) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}

// ---------- Mudanças imutáveis ----------

/** Aplica `f` a todos os grupos (devolve o mesmo grupo quando nada muda). */
export function mapGroups(layout: WorkspaceLayout, f: (g: PanelGroupState, host: GroupHost) => PanelGroupState): WorkspaceLayout {
  const cols = (side: 'left' | 'right') =>
    layout[side].map((c) => ({ ...c, groups: c.groups.map((g) => f(g, { kind: 'column', side, column: c.id })) }));
  const strip = (side: 'top' | 'bottom') => layout[side].map((g) => f(g, { kind: 'strip', side }));
  return {
    ...layout,
    left: cols('left'),
    right: cols('right'),
    top: strip('top'),
    bottom: strip('bottom'),
    floating: layout.floating.map((w) => ({ ...w, groups: w.groups.map((g) => f(g, { kind: 'floating', window: w.id })) })),
  };
}
const mapGroup = (layout: WorkspaceLayout, id: GroupId, f: (g: PanelGroupState) => PanelGroupState): WorkspaceLayout =>
  mapGroups(layout, (g) => (g.id === id ? f(g) : g));

/** Troca a lista de grupos de um lugar. */
export function setHostGroups(layout: WorkspaceLayout, host: GroupHost, groups: readonly PanelGroupState[]): WorkspaceLayout {
  if (host.kind === 'column') {
    const found = findColumn(layout, host.column);
    if (!found) return layout;
    return { ...layout, [found.side]: layout[found.side].map((c) => (c.id === host.column ? { ...c, groups } : c)) };
  }
  if (host.kind === 'strip') return { ...layout, [host.side]: groups };
  return { ...layout, floating: layout.floating.map((w) => (w.id === host.window ? { ...w, groups } : w)) };
}

const updateColumn = (layout: WorkspaceLayout, id: ColumnId, f: (c: PanelColumn) => PanelColumn): WorkspaceLayout => {
  const found = findColumn(layout, id);
  if (!found) return layout;
  return { ...layout, [found.side]: layout[found.side].map((c) => (c.id === id ? f(c) : c)) };
};

// ---------- Alturas ----------

/**
 * As alturas de painel dos variáveis (de cima para baixo) com `delta` px a mais ou a menos; o que falta abaixo dos mínimos volta em
 * `rest` (> 0 = ainda falta tirar). Encolher tira do mais alto até igualar o seguinte; crescer dá ao mais baixo; no fim a diferença é
 * dividida igualmente e o pixel ímpar vai para o de cima.
 */
export function equalizeHeights(heights: readonly number[], mins: readonly number[], delta: number): { heights: number[]; rest: number } {
  const h = [...heights];
  if (h.length === 0) return { heights: h, rest: Math.max(0, -delta) };
  if (delta >= 0) {
    let left = delta;
    while (left > 0) {
      const low = Math.min(...h);
      const members = h.map((v, i) => (v === low ? i : -1)).filter((i) => i >= 0);
      const higher = h.filter((v) => v > low);
      const level = higher.length > 0 ? Math.min(...higher) : Infinity;
      const n = members.length;
      if (n * (level - low) <= left) {
        for (const i of members) h[i] = level;
        left -= n * (level - low);
      } else {
        const each = Math.floor(left / n);
        const extra = left % n;
        members.forEach((i, k) => {
          h[i] = low + each + (k < extra ? 1 : 0);
        });
        left = 0;
      }
    }
    return { heights: h, rest: 0 };
  }
  let need = -delta;
  while (need > 0) {
    const active = h.map((v, i) => (v > mins[i]! ? i : -1)).filter((i) => i >= 0);
    if (active.length === 0) return { heights: h, rest: need };
    const top = Math.max(...active.map((i) => h[i]!));
    const members = active.filter((i) => h[i] === top);
    const others = active.filter((i) => h[i] !== top).map((i) => h[i]!);
    const level = Math.max(others.length > 0 ? Math.max(...others) : -Infinity, ...members.map((i) => mins[i]!));
    const n = members.length;
    if (n * (top - level) <= need) {
      for (const i of members) h[i] = level;
      need -= n * (top - level);
    } else {
      const each = Math.floor(need / n);
      const extra = need % n;
      members.forEach((i, k) => {
        h[i] = top - each - (k < extra ? 1 : 0);
      });
      need = 0;
    }
  }
  return { heights: h, rest: 0 };
}

const availableHeight = (area: Size): number => area.h - DOCK_HEADER - PANEL_GROUP_GAP;
const gapsOf = (n: number): number => PANEL_GROUP_GAP * Math.max(0, n - 1);

/** Dá `extra` px ao variável expandido mais de baixo entre os outros; sem nenhum, ao que mudou se ele é variável expandido. */
function grow(shown: readonly PanelGroupState[], heights: MutablePanelMap<number>, extra: number, changed: GroupId | null): void {
  const vars = shown.filter(isVarExpanded);
  const others = vars.filter((g) => g.id !== changed);
  const target = others.length > 0 ? others[others.length - 1]! : vars.find((g) => g.id === changed);
  if (target) heights[target.front] += extra;
}

/**
 * Depois de uma mudança na coluna (aba, recolher, esconder, mostrar, fechar, reabrir, F4, grupo novo): o grupo que mudou fica com a
 * altura guardada se ela cabe, senão com o mínimo; a sobra vai ao variável expandido de baixo; a falta sai dos variáveis de baixo para
 * cima, depois do que mudou, e por fim recolhe grupos de baixo para cima.
 */
export function settleColumn(layout: WorkspaceLayout, area: Size, columnId: ColumnId, changed: GroupId | null): WorkspaceLayout {
  if (area.h <= 0) return layout;
  if (!findColumn(layout, columnId)) return layout;
  const avail = availableHeight(area);
  const heights: MutablePanelMap<number> = { ...layout.heights };
  const groupsNow = (l: WorkspaceLayout): PanelGroupState[] => shownIn(l, findColumn(l, columnId)!.column.groups);
  let current: WorkspaceLayout = { ...layout, heights };
  const total = (l: WorkspaceLayout): number => groupsNow(l).reduce((s, g) => s + groupHeight(l, g), 0) + gapsOf(groupsNow(l).length);
  const gaps = gapsOf(groupsNow(current).length);
  const ch = groupsNow(current).find((g) => g.id === changed);
  if (ch && isVarExpanded(ch)) {
    const others = groupsNow(current).filter((g) => g !== ch).reduce((s, g) => s + groupHeight(current, g), 0);
    const lo = minPanelHeight(ch.front) + GROUP_CHROME;
    heights[ch.front] = clamp(heights[ch.front]! + GROUP_CHROME, lo, avail - others - gaps) - GROUP_CHROME;
  }
  const delta = avail - total(current);
  if (delta > 0) {
    grow(groupsNow(current), heights, delta, changed);
  } else if (delta < 0) {
    let need = -delta;
    const vars = groupsNow(current).filter(isVarExpanded);
    const order = [...vars.filter((g) => g.id !== changed).reverse(), ...vars.filter((g) => g.id === changed)];
    for (const g of order) {
      const take = Math.min(need, heights[g.front]! - minPanelHeight(g.front));
      heights[g.front] = heights[g.front]! - take;
      need -= take;
    }
    if (need > 0) {
      // Nem os mínimos cabem: recolhe de baixo para cima (o que mudou por último).
      const expanded = groupsNow(current).filter((g) => !g.collapsed);
      const collapseOrder = [...expanded.filter((g) => g.id !== changed).reverse(), ...expanded.filter((g) => g.id === changed)];
      let groups = [...findColumn(layout, columnId)!.column.groups];
      for (const g of collapseOrder) {
        groups = groups.map((x) => (x.id === g.id ? { ...x, collapsed: true } : x));
        current = setHostGroups({ ...layout, heights }, { kind: 'column', side: 'left', column: columnId }, groups);
        const left = avail - total(current);
        if (left >= 0) {
          if (left > 0) grow(groupsNow(current), heights, left, changed);
          break;
        }
      }
      return setHostGroups({ ...layout, heights }, { kind: 'column', side: 'left', column: columnId }, groups);
    }
  }
  return { ...layout, heights };
}

/** As docas de cima e de baixo não passam da área: os variáveis expandidos da de baixo e depois os da de cima descem até o mínimo. */
function fitStrips(layout: WorkspaceLayout, area: Size): WorkspaceLayout {
  const heights: MutablePanelMap<number> = { ...layout.heights };
  let l: WorkspaceLayout = { ...layout, heights };
  for (const side of ['bottom', 'top'] as const) {
    let over = stripDockHeight(l, 'top') + stripDockHeight(l, 'bottom') - area.h;
    if (over <= 0) break;
    const vars = shownIn(l, l[side]).filter(isVarExpanded).reverse();
    for (const g of vars) {
      const take = Math.min(over, heights[g.front]! - minPanelHeight(g.front));
      heights[g.front] = heights[g.front]! - take;
      over -= take;
      l = { ...l, heights };
    }
  }
  return l;
}

export const settleHost = (layout: WorkspaceLayout, area: Size, host: GroupHost, changed: GroupId | null): WorkspaceLayout => {
  if (host.kind === 'column') return settleColumn(layout, area, host.column, changed);
  if (host.kind === 'strip') return area.h > 0 ? fitStrips(layout, area) : layout;
  return layout;
};

/** Cada coluna lateral na área: os variáveis expandidos vão a alturas iguais e, sem espaço, os grupos recolhem de baixo para cima. */
function fitColumnHeights(layout: WorkspaceLayout, area: Size, columnId: ColumnId): WorkspaceLayout {
  const avail = availableHeight(area);
  let groups = [...findColumn(layout, columnId)!.column.groups];
  let heights: MutablePanelMap<number> = { ...layout.heights };
  const shownNow = (): PanelGroupState[] => shownIn(layout, groups);
  const total = (): number => {
    const s = shownNow();
    return s.reduce((sum, g) => sum + groupHeight({ ...layout, heights }, g), 0) + gapsOf(s.length);
  };
  for (;;) {
    const vars = shownNow().filter(isVarExpanded);
    const result = equalizeHeights(vars.map((g) => heights[g.front]!), vars.map((g) => minPanelHeight(g.front)), avail - total());
    heights = { ...heights };
    vars.forEach((g, i) => {
      heights[g.front] = result.heights[i]!;
    });
    if (result.rest <= 0) break;
    const expanded = shownNow().filter((g) => !g.collapsed);
    const last = expanded[expanded.length - 1];
    if (!last) break;
    groups = groups.map((g) => (g.id === last.id ? { ...g, collapsed: true } : g));
  }
  return setHostGroups({ ...layout, heights }, { kind: 'column', side: 'left', column: columnId }, groups);
}

/** Largura de moldura do flutuante. */
export const floatingWidth = (w: FloatingWindow): number => (w.iconized ? w.iconWidth + 2 : w.width + FLOATING_CHROME.w);

/** Altura da moldura: barra 13 + grupos (3 entre eles) + 4; em ícones, 13 + as linhas + 1. */
export function floatingHeight(layout: WorkspaceLayout, w: FloatingWindow): number {
  const shown = shownIn(layout, w.groups);
  if (w.iconized) {
    const rows = shown.reduce((s, g) => s + 1 + 11 + 30 * openTabs(g).length + 1, 0) + (shown.length > 1 ? shown.length - 1 : 0);
    return FLOATING_CHROME.bar + rows + 1;
  }
  return FLOATING_CHROME.bar + shown.reduce((s, g) => s + groupHeight(layout, g, { kind: 'floating', window: w.id }), 0) + gapsOf(shown.length) + 4;
}

/** A moldura inteira dentro da área; maior que a área, presa no canto de cima à esquerda (escolha 5). */
export function clampFloating(layout: WorkspaceLayout, area: Size): WorkspaceLayout {
  if (layout.floating.length === 0) return layout;
  let changed = false;
  const floating = layout.floating.map((w) => {
    const x = clamp(w.x, 0, area.w - floatingWidth(w));
    const y = clamp(w.y, 0, area.h - floatingHeight(layout, w));
    if (x === w.x && y === w.y) return w;
    changed = true;
    return { ...w, x, y };
  });
  return changed ? { ...layout, floating } : layout;
}

/**
 * A janela (a área) mudou de tamanho, ou o layout lido do arquivo é de outra janela: as docas laterais não passam da área (as colunas
 * cedem até o mínimo, da do documento para fora), as docas de cima e de baixo e as colunas mantêm o tamanho (só presas à área), os
 * variáveis expandidos vão a alturas iguais, sem espaço os grupos recolhem de baixo para cima, e os flutuantes ficam inteiros na área.
 */
export function fitWorkspace(layout: WorkspaceLayout, area: Size): WorkspaceLayout {
  if (area.w <= 0 || area.h <= 0) return layout;
  let l = fitStrips(layout, area);
  // As duas docas laterais não passam da área: a direita cede primeiro (da coluna do documento para fora), depois a esquerda.
  let excess = sideDockWidth(l, 'left') + sideDockWidth(l, 'right') - area.w;
  const order: { side: 'left' | 'right'; id: ColumnId }[] = [
    ...l.right.map((c) => ({ side: 'right' as const, id: c.id })),
    ...[...l.left].reverse().map((c) => ({ side: 'left' as const, id: c.id })),
  ];
  for (const o of order) {
    if (excess <= 0) break;
    const col = findColumn(l, o.id)!.column;
    const w = columnWidth(l, col);
    if (col.iconized || w === 0) continue;
    l = setColumnWidth(l, col, Math.max(minColumnWidth(l, col), w - excess));
    excess = sideDockWidth(l, 'left') + sideDockWidth(l, 'right') - area.w;
  }
  for (const c of [...l.left, ...l.right]) l = fitColumnHeights(l, area, c.id);
  return clampFloating(l, area);
}

// ---------- Larguras ----------

/** A coluna com `target` px: o `width` dos grupos visíveis com painel de largura variável na frente vira alvo − 4. */
function setColumnWidth(layout: WorkspaceLayout, col: PanelColumn, target: number): WorkspaceLayout {
  const width = target - COLUMN_CHROME;
  let changed = false;
  const groups = col.groups.map((g) => {
    if (!groupShown(layout, g) || panelSpec(g.front).fixedWidth || g.width === width) return g;
    changed = true;
    return { ...g, width };
  });
  return changed ? updateColumn(layout, col.id, (c) => ({ ...c, groups })) : layout;
}

// ---------- Divisórias ----------

export type Divider =
  | { readonly kind: 'strip'; readonly side: 'top' | 'bottom' }
  | { readonly kind: 'column'; readonly side: 'left' | 'right'; readonly column: ColumnId }
  | { readonly kind: 'groups'; readonly host: GroupHost; readonly above: GroupId; readonly below: GroupId }
  | { readonly kind: 'icons'; readonly column: ColumnId };

export function dividerId(d: Divider, _layout?: WorkspaceLayout): string {
  switch (d.kind) {
    case 'strip':
      return d.side === 'top' ? 'timeline' : 'strip-bottom';
    case 'column':
      return d.column === 'main' ? 'column' : d.column === 'tools' ? 'tools' : `col-${d.column}`;
    case 'icons':
      return d.column === 'main' ? 'icons' : `icons-${d.column}`;
    case 'groups':
      return `groups-${d.above}-${d.below}`;
  }
}

/** O layout com a divisória arrastada `delta` px (y nas faixas e entre grupos, x nas outras) desde o aperto em `start`. */
export function dragDivider(start: WorkspaceLayout, area: Size, divider: Divider, delta: number): WorkspaceLayout {
  if (delta === 0) return start;
  switch (divider.kind) {
    case 'strip': {
      const side = divider.side;
      const target = [...shownIn(start, start[side]).filter(isVarExpanded)].pop();
      if (!target) return start;
      const dock = stripDockHeight(start, side);
      const room = area.h - stripDockHeight(start, side === 'top' ? 'bottom' : 'top') - dock;
      const d = clamp(side === 'top' ? delta : -delta, minPanelHeight(target.front) - start.heights[target.front]!, room);
      return d === 0 ? start : { ...start, heights: { ...start.heights, [target.front]: start.heights[target.front]! + d } };
    }
    case 'column': {
      const found = findColumn(start, divider.column);
      if (!found || found.column.iconized) return start;
      const col = found.column;
      const w = columnWidth(start, col);
      const other = sideDockWidth(start, divider.side === 'left' ? 'right' : 'left');
      const max = area.w - (sideDockWidth(start, divider.side) - w) - other;
      return setColumnWidth(start, col, clamp(divider.side === 'right' ? w - delta : w + delta, minColumnWidth(start, col), max));
    }
    case 'groups': {
      const shown = shownIn(start, hostGroups(start, divider.host));
      const a = shown.findIndex((g) => g.id === divider.above);
      const b = shown.findIndex((g) => g.id === divider.below);
      if (a < 0 || b < 0 || divider.host.kind === 'floating') return start;
      let up: PanelGroupState | undefined;
      for (let i = a; i >= 0 && !up; i--) if (isVarExpanded(shown[i]!)) up = shown[i];
      let down: PanelGroupState | undefined;
      for (let i = b; i < shown.length && !down; i++) if (isVarExpanded(shown[i]!)) down = shown[i];
      if (!up || !down) return start;
      const hu = start.heights[up.front]!;
      const hd = start.heights[down.front]!;
      const d = Math.min(Math.max(delta, -(hu - minPanelHeight(up.front))), hd - minPanelHeight(down.front));
      if (d === 0) return start;
      return { ...start, heights: { ...start.heights, [up.front]: hu + d, [down.front]: hd - d } };
    }
    case 'icons': {
      const found = findColumn(start, divider.column);
      if (!found || !found.column.iconized || Math.abs(delta) < 2) return start;
      const w = found.column.iconWidth - (found.side === 'right' ? delta : -delta);
      const next = w <= ICON_WIDTH.min - 1 ? ICON_WIDTH.iconsOnly : Math.min(w, ICON_WIDTH.max);
      return next === found.column.iconWidth ? start : updateColumn(start, divider.column, (c) => ({ ...c, iconWidth: next }));
    }
  }
}

// ---------- Comandos ----------

/** 1 clique: aba de trás vem para a frente (grupo recolhido expande com ela); 2 cliques: alterna o grupo; 3 ou mais não fazem nada. */
export function clickTab(layout: WorkspaceLayout, area: Size, groupId: GroupId, panel: PanelId, clicks: number): WorkspaceLayout {
  const f = findGroup(layout, groupId);
  if (!f || panelSpec(panel).inert) return layout;
  const g = f.group;
  if (!g.tabs.includes(panel) || g.closed.includes(panel) || clicks < 1 || clicks > 2) return layout;
  // No quadro do ícone o clique só troca a aba da frente (o duplo clique não recolhe).
  if (layout.flyout) {
    const fl = groupOfPanel(layout, layout.flyout);
    if (fl && fl.group.id === groupId) {
      if (g.front === panel && layout.flyout === panel) return layout;
      return { ...mapGroup(layout, groupId, (x) => ({ ...x, front: panel })), flyout: panel };
    }
  }
  if (hostIconized(layout, f.host)) return layout;
  let next: WorkspaceLayout;
  if (clicks === 1) {
    if (g.front === panel) return layout;
    next = mapGroup(layout, groupId, (x) => ({ ...x, front: panel, collapsed: false }));
  } else {
    next = mapGroup(layout, groupId, (x) => ({ ...x, front: panel, collapsed: !x.collapsed }));
  }
  return settleHost(next, area, f.host, groupId);
}

/** 1 clique na faixa vazia alterna o grupo; 2 ou mais não fazem nada (o 2º do duplo clique não alterna de novo). */
export function clickTabStrip(layout: WorkspaceLayout, area: Size, groupId: GroupId, clicks: number): WorkspaceLayout {
  const f = findGroup(layout, groupId);
  if (!f || clicks !== 1 || layout.flyout || hostIconized(layout, f.host)) return layout;
  return settleHost(mapGroup(layout, groupId, (x) => ({ ...x, collapsed: !x.collapsed })), area, f.host, groupId);
}

/** Close: tira a aba (a seguinte, senão a anterior, vai para a frente); a última tira o grupo do lugar. */
export function closePanel(layout: WorkspaceLayout, area: Size, panel: PanelId): WorkspaceLayout {
  const f = groupOfPanel(layout, panel);
  if (!f) return layout;
  const g = f.group;
  if (g.closed.includes(panel)) return layout;
  const closed = [...g.closed, panel];
  let front = g.front;
  if (front === panel) {
    const i = g.tabs.indexOf(panel);
    const open = (t: PanelId) => !closed.includes(t);
    front = g.tabs.slice(i + 1).find(open) ?? [...g.tabs.slice(0, i)].reverse().find(open) ?? g.front;
  }
  const next = mapGroup({ ...layout, flyout: layout.flyout === panel ? null : layout.flyout }, g.id, (x) => ({ ...x, closed, front }));
  return settleHost(next, area, f.host, null);
}

/** Close Group esconde o grupo inteiro. */
export function closeGroup(layout: WorkspaceLayout, area: Size, groupId: GroupId): WorkspaceLayout {
  const f = findGroup(layout, groupId);
  if (!f || f.group.hidden) return layout;
  const fl = layout.flyout ? groupOfPanel(layout, layout.flyout) : null;
  const flyoutGone = fl && fl.group.id === groupId;
  return settleHost(mapGroup({ ...layout, flyout: flyoutGone ? null : layout.flyout }, groupId, (x) => ({ ...x, hidden: true })), area, f.host, null);
}

const without = <T>(list: readonly T[], item: T): T[] => list.filter((x) => x !== item);

/** Painel fora do layout (Window > Timeline no Debug, History num de fábrica): flutuante novo no tamanho livre, centrado (escolha 9). */
function openOutsideLayout(layout: WorkspaceLayout, area: Size, panel: PanelId): WorkspaceLayout {
  const free = panelFree(layout, panel);
  const win: FloatingWindow = {
    id: nextId(layout, 'f'),
    x: 0,
    y: 0,
    width: free.w,
    iconized: false,
    iconWidth: ICON_WIDTH.default,
    groups: [group(nextId(layout, 'g'), [panel], panel, free.w)],
  };
  const withWin = { ...layout, floating: [...layout.floating, win] };
  const placed = { ...win, x: Math.floor((area.w - floatingWidth(win)) / 2), y: Math.floor((area.h - floatingHeight(withWin, win)) / 2) };
  return clampFloating({ ...layout, floating: [...layout.floating, placed] }, area);
}

/** Window > painel e o atalho dele. */
export function windowPanelCommand(layout: WorkspaceLayout, area: Size, panel: CommandPanelId): WorkspaceLayout {
  const found = groupOfPanel(layout, panel);
  if (!found) return openOutsideLayout(layout, area, panel);
  const { group: g, host } = found;
  const f4 = layout.hiddenByF4;
  const reopen = (l: WorkspaceLayout, fromF4: boolean): WorkspaceLayout => {
    let n = mapGroup(l, g.id, (x) => ({ ...x, hidden: false, closed: without(x.closed, panel), front: panel, collapsed: false }));
    if (fromF4 && n.hiddenByF4) n = { ...n, hiddenByF4: { groups: without(n.hiddenByF4.groups, g.id) } };
    return settleHost(n, area, host, g.id);
  };
  // Com o F4 e o painel fora da vista: mostra só ele.
  if (f4 && (!groupShown(layout, g) || g.closed.includes(panel))) return reopen(layout, true);
  if (hostIconized(layout, host)) {
    // Painel fechado ou de grupo escondido não tem ícone: reabre antes de abrir o quadro.
    if (g.closed.includes(panel) || g.hidden) return clickIcon(reopen({ ...layout, flyout: null }, false), panel);
    return clickIcon(layout, panel);
  }
  if (g.closed.includes(panel) || g.hidden) return reopen(layout, false);
  if (g.collapsed) return settleHost(mapGroup(layout, g.id, (x) => ({ ...x, collapsed: false, front: panel })), area, host, g.id);
  if (g.front !== panel) return settleHost(mapGroup(layout, g.id, (x) => ({ ...x, front: panel })), area, host, g.id);
  // Visível: esconde o grupo inteiro.
  return settleHost(mapGroup(layout, g.id, (x) => ({ ...x, hidden: true })), area, host, null);
}

/** O painel está à vista: na frente do grupo dele, grupo e painel abertos, grupo expandido (ou, com a coluna em ícones, o quadro dele aberto). */
function panelInFront(layout: WorkspaceLayout, panel: PanelId): boolean {
  const found = groupOfPanel(layout, panel);
  if (!found) return false;
  const { group: g, host } = found;
  if (!groupShown(layout, g) || g.closed.includes(panel) || g.front !== panel) return false;
  return hostIconized(layout, host) ? layout.flyout === panel : !g.collapsed;
}

/**
 * O painel na frente do grupo dele (reabre fechado, mostra grupo escondido, expande recolhido); visível na frente → o mesmo layout. Nunca esconde
 * (diferente de windowPanelCommand): o Test Movie traz o Output para a frente e ele fica lá depois de fechar a janela.
 */
export function showPanelInFront(layout: WorkspaceLayout, area: Size, panel: PanelId): WorkspaceLayout {
  let l = layout;
  // Cada passo do windowPanelCommand só avança (reabrir, expandir, trazer para a frente); 4 cobrem o pior caso (F4, ícones, fechado, atrás de outra aba).
  for (let i = 0; i < 4 && !panelInFront(l, panel); i++) l = windowPanelCommand(l, area, panel as CommandPanelId);
  return l;
}

/** Assenta todas as colunas e docas depois de uma mudança que pode afetar várias (F4 desfeito). */
function settleAll(layout: WorkspaceLayout, area: Size): WorkspaceLayout {
  let l = layout;
  for (const c of [...layout.left, ...layout.right]) l = settleColumn(l, area, c.id, null);
  return area.h > 0 ? fitStrips(l, area) : l;
}

/** F4: esconde tudo o que está visível (docas e flutuantes); de novo, devolve só o que ele escondeu. */
export function toggleHidePanels(layout: WorkspaceLayout, area: Size): WorkspaceLayout {
  if (layout.hiddenByF4) return settleAll({ ...layout, hiddenByF4: null }, area);
  return {
    ...layout,
    flyout: null,
    hiddenByF4: { groups: allGroups(layout).filter((f) => groupShown(layout, f.group)).map((f) => f.group.id) },
  };
}

export function toggleColumnIcons(layout: WorkspaceLayout, columnId: ColumnId): WorkspaceLayout {
  if (!findColumn(layout, columnId)) return layout;
  return { ...updateColumn(layout, columnId, (c) => ({ ...c, iconized: !c.iconized })), flyout: null };
}

/** Clique num ícone: abre o painel num quadro e o traz para a frente do grupo; no mesmo ícone, fecha; noutro, troca. */
export function clickIcon(layout: WorkspaceLayout, panel: PanelId): WorkspaceLayout {
  if (layout.flyout === panel) return { ...layout, flyout: null };
  const f = groupOfPanel(layout, panel);
  if (!f) return layout;
  return { ...mapGroup(layout, f.group.id, (x) => ({ ...x, front: panel })), flyout: panel };
}

export function closeFlyout(layout: WorkspaceLayout): WorkspaceLayout {
  return layout.flyout ? { ...layout, flyout: null } : layout;
}

// ---------- Flutuantes ----------

export type ResizeEdge = 'left' | 'right' | 'bottom' | 'bottomLeft' | 'bottomRight';

/** Os grupos visíveis do flutuante e o que decide as alças: painel de largura variável na frente; o último variável expandido. */
export function floatingResizability(layout: WorkspaceLayout, w: FloatingWindow): { horizontal: boolean; vertical: PanelGroupState | null } {
  const shown = shownIn(layout, w.groups);
  const horizontal = shown.some((g) => !panelSpec(g.front).fixedWidth);
  const vertical = [...shown.filter(isVarExpanded)].pop() ?? null;
  return { horizontal: horizontal && !w.iconized, vertical: w.iconized ? null : vertical };
}

/** Redimensiona pela borda: do aperto (`start`) e do deslocamento total; sem alça devolve `start`. */
export function resizeFloating(start: WorkspaceLayout, area: Size, id: FloatingId, edge: ResizeEdge, dx: number, dy: number): WorkspaceLayout {
  const w = findFloating(start, id);
  if (!w) return start;
  const { horizontal, vertical } = floatingResizability(start, w);
  const wantsX = edge === 'left' || edge === 'right' || edge === 'bottomLeft' || edge === 'bottomRight';
  const wantsY = edge === 'bottom' || edge === 'bottomLeft' || edge === 'bottomRight';
  if ((wantsX && !horizontal) || (wantsY && !vertical)) return start;
  const shown = shownIn(start, w.groups);
  let width = w.width;
  let x = w.x;
  if (wantsX) {
    const minW = Math.max(...shown.flatMap((g) => openTabs(g).map((t) => panelSpec(t).minWidth)));
    const maxW = Math.max(minW, area.w - FLOATING_CHROME.w);
    const left = edge === 'left' || edge === 'bottomLeft';
    width = clamp(left ? w.width - dx : w.width + dx, minW, maxW);
    if (left) x = w.x + (w.width - width);
  }
  let free = start.free;
  if (wantsX) {
    const next = { ...free } as { -readonly [K in keyof typeof free]: (typeof free)[K] };
    for (const g of shown) if (!panelSpec(g.front).fixedWidth) next[g.front] = { ...panelFree(start, g.front), w: width };
    free = next;
  }
  if (wantsY && vertical) {
    const before = panelFree({ ...start, free }, vertical.front);
    const h = clamp(before.h + dy, minPanelHeight(vertical.front), area.h - (floatingHeight({ ...start, free }, w) - before.h) - 0);
    free = { ...free, [vertical.front]: { ...before, h } };
  }
  const moved = { ...w, x, width };
  const l: WorkspaceLayout = { ...start, free, floating: start.floating.map((o) => (o.id === id ? moved : o)) };
  return clampFloating(l, area);
}

export function toggleFloatingIcons(layout: WorkspaceLayout, id: FloatingId): WorkspaceLayout {
  if (!findFloating(layout, id)) return layout;
  return { ...layout, flyout: null, floating: layout.floating.map((w) => (w.id === id ? { ...w, iconized: !w.iconized } : w)) };
}

/** O x da barra: esconde todos os grupos dele (reabrir mostra só o grupo do painel, no mesmo lugar). */
export function closeFloating(layout: WorkspaceLayout, id: FloatingId): WorkspaceLayout {
  const w = findFloating(layout, id);
  if (!w || w.groups.every((g) => g.hidden)) return layout;
  return { ...layout, flyout: null, floating: layout.floating.map((o) => (o.id === id ? { ...o, groups: o.groups.map((g) => ({ ...g, hidden: true })) } : o)) };
}

/** Pressionar num flutuante o leva para cima dos outros. */
export function raiseFloating(layout: WorkspaceLayout, id: FloatingId): WorkspaceLayout {
  const i = layout.floating.findIndex((w) => w.id === id);
  if (i < 0 || i === layout.floating.length - 1) return layout;
  return { ...layout, floating: [...layout.floating.filter((w) => w.id !== id), layout.floating[i]!] };
}

// ---------- Atalhos ----------

/** Rótulo e atalho de cada item do Window. */
export const PANEL_SHORTCUTS: readonly { readonly panel: WindowPanelId | 'hidePanels'; readonly label: string; readonly shortcut: string }[] = [
  { panel: 'timeline', label: 'Timeline', shortcut: 'Ctrl+Alt+T' },
  { panel: 'tools', label: 'Tools', shortcut: 'Ctrl+F2' },
  { panel: 'properties', label: 'Properties', shortcut: 'Ctrl+F3' },
  { panel: 'library', label: 'Library', shortcut: 'Ctrl+L' },
  { panel: 'align', label: 'Align', shortcut: 'Ctrl+K' },
  { panel: 'color', label: 'Color', shortcut: 'Shift+F9' },
  { panel: 'info', label: 'Info', shortcut: 'Ctrl+I' },
  { panel: 'swatches', label: 'Swatches', shortcut: 'Ctrl+F9' },
  { panel: 'transform', label: 'Transform', shortcut: 'Ctrl+T' },
  { panel: 'hidePanels', label: 'Hide Panels', shortcut: 'F4' },
];

/** O atalho de um painel, do Hide Panels ou do History; null se não é atalho de painel. Modificadores exatos; letras pelo `code`. */
export function panelShortcut(e: { key: string; code: string; ctrl: boolean; alt: boolean; shift: boolean }): WindowPanelId | 'hidePanels' | null {
  const hit = (code: string, ctrl: boolean, alt: boolean, shift: boolean) => (e.code === code || e.key === code) && e.ctrl === ctrl && e.alt === alt && e.shift === shift;
  if (hit('KeyT', true, true, false)) return 'timeline';
  if (hit('F2', true, false, false)) return 'tools';
  if (hit('F3', true, false, false)) return 'properties';
  if (hit('KeyL', true, false, false)) return 'library';
  if (hit('KeyK', true, false, false)) return 'align';
  if (hit('F9', false, false, true)) return 'color';
  if (hit('KeyI', true, false, false)) return 'info';
  if (hit('F9', true, false, false)) return 'swatches';
  if (hit('KeyT', true, false, false)) return 'transform';
  if (hit('F4', false, false, false)) return 'hidePanels';
  if (hit('F10', true, false, false)) return 'history';
  if (hit('F2', false, false, true)) return 'scene';
  return null;
}

// ---------- Um layout dentro do arquivo ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPanel = (v: unknown): v is PanelId => typeof v === 'string' && ((PANEL_IDS as string[]).includes(v) || isExtraLibraryPanel(v) || isExternalLibraryPanel(v));

/** Só a parte lembrada (sem o quadro do ícone nem o F4). */
export function writeLayout(layout: WorkspaceLayout): unknown {
  // O painel da Library externa nunca vai para o arquivo (nem o tamanho dele): reabri-lo exige o arquivo.
  const kept = pruneLibraryPanels(layout, allGroups(layout).flatMap((f) => f.group.tabs.filter(isExternalLibraryPanel))).layout;
  const dropExt = <T>(m: Readonly<Record<string, T | undefined>>): Record<string, T | undefined> => Object.fromEntries(Object.entries(m).filter(([k]) => !isExternalLibraryPanel(k)));
  return {
    left: kept.left,
    right: kept.right,
    top: kept.top,
    bottom: kept.bottom,
    floating: kept.floating,
    heights: dropExt(layout.heights),
    free: dropExt(layout.free),
  };
}

function readGroup(g: unknown, seenGroups: Set<string>, seenPanels: Set<string>): PanelGroupState | null {
  if (!isObj(g) || typeof g.id !== 'string' || seenGroups.has(g.id)) return null;
  seenGroups.add(g.id);
  if (!Array.isArray(g.tabs) || g.tabs.length === 0 || !g.tabs.every(isPanel) || !Array.isArray(g.closed) || !g.closed.every(isPanel)) return null;
  const tabs = g.tabs as PanelId[];
  const closed = g.closed as PanelId[];
  for (const t of tabs) {
    if (seenPanels.has(t)) return null;
    seenPanels.add(t);
  }
  if (!closed.every((t) => tabs.includes(t))) return null;
  if (!isPanel(g.front) || !tabs.includes(g.front)) return null;
  if (closed.length < tabs.length && closed.includes(g.front)) return null;
  if (typeof g.collapsed !== 'boolean' || typeof g.hidden !== 'boolean' || !isNum(g.width)) return null;
  const minW = Math.max(...tabs.map((t) => panelSpec(t).minWidth));
  return { id: g.id, tabs, closed, front: g.front, collapsed: g.collapsed, hidden: g.hidden, width: Math.max(minW, Math.floor(g.width)) };
}

const clampIconWidth = (w: number): number => (w < ICON_WIDTH.min ? ICON_WIDTH.iconsOnly : Math.min(Math.floor(w), ICON_WIDTH.max));

/** O layout lido de um valor qualquer; null = inválido. Números fora da faixa são presos. */
export function readLayout(raw: unknown): WorkspaceLayout | null {
  if (!isObj(raw)) return null;
  const { left, right, top, bottom, floating, heights, free } = raw;
  if (!Array.isArray(left) || !Array.isArray(right) || !Array.isArray(top) || !Array.isArray(bottom) || !Array.isArray(floating)) return null;
  if (!isObj(heights) || !isObj(free)) return null;
  const seenGroups = new Set<string>();
  const seenPanels = new Set<string>();
  const seenColumns = new Set<string>();
  const readColumns = (list: unknown[]): PanelColumn[] | null => {
    const out: PanelColumn[] = [];
    for (const c of list) {
      if (!isObj(c) || typeof c.id !== 'string' || seenColumns.has(c.id) || !Array.isArray(c.groups)) return null;
      if (typeof c.iconized !== 'boolean' || !isNum(c.iconWidth)) return null;
      seenColumns.add(c.id);
      const groups: PanelGroupState[] = [];
      for (const g of c.groups) {
        const r = readGroup(g, seenGroups, seenPanels);
        if (!r) return null;
        groups.push(r);
      }
      out.push({ id: c.id, groups, iconized: c.iconized, iconWidth: clampIconWidth(c.iconWidth) });
    }
    return out;
  };
  const readStrip = (list: unknown[]): PanelGroupState[] | null => {
    const out: PanelGroupState[] = [];
    for (const g of list) {
      const r = readGroup(g, seenGroups, seenPanels);
      if (!r) return null;
      out.push(r);
    }
    return out;
  };
  const l = readColumns(left);
  const r = readColumns(right);
  const t = readStrip(top);
  const b = readStrip(bottom);
  if (!l || !r || !t || !b) return null;
  const seenFloating = new Set<string>();
  const outFloating: FloatingWindow[] = [];
  for (const w of floating) {
    if (!isObj(w) || typeof w.id !== 'string' || seenFloating.has(w.id) || !Array.isArray(w.groups)) return null;
    if (!isNum(w.x) || !isNum(w.y) || !isNum(w.width) || typeof w.iconized !== 'boolean' || !isNum(w.iconWidth)) return null;
    seenFloating.add(w.id);
    const groups: PanelGroupState[] = [];
    for (const g of w.groups) {
      const rg = readGroup(g, seenGroups, seenPanels);
      if (!rg) return null;
      groups.push(rg);
    }
    const minW = Math.max(24, ...groups.flatMap((g) => g.tabs.map((x) => panelSpec(x).minWidth)));
    outFloating.push({
      id: w.id,
      x: Math.floor(w.x),
      y: Math.floor(w.y),
      width: Math.max(minW, Math.floor(w.width)),
      iconized: w.iconized,
      iconWidth: clampIconWidth(w.iconWidth),
      groups,
    });
  }
  const outHeights: MutablePanelMap<number> = { ...DEFAULT_HEIGHTS };
  const outFree: MutablePanelMap<Size> = baseFree();
  const known: PanelId[] = [...PANEL_IDS, ...Object.keys(heights).filter(isExtraLibraryPanel), ...Object.keys(free).filter(isExtraLibraryPanel)];
  for (const p of known) {
    const v = heights[p];
    if (v !== undefined) {
      if (!isNum(v)) return null;
      outHeights[p] = isVariable(p) ? Math.max(minPanelHeight(p), Math.floor(v)) : minPanelHeight(p);
    }
    const f = free[p];
    if (f !== undefined) {
      if (!isObj(f) || !isNum(f.w) || !isNum(f.h)) return null;
      const h = panelSpec(p).height;
      outFree[p] = { w: Math.max(panelSpec(p).minWidth, Math.floor(f.w)), h: 'fixed' in h ? h.fixed : Math.max(h.min, Math.floor(f.h)) };
    }
  }
  // Um painel de Library externa no arquivo é tirado (nunca invalida o layout).
  const read: WorkspaceLayout = { left: l, right: r, top: t, bottom: b, floating: outFloating, heights: outHeights, free: outFree, flyout: null, hiddenByF4: null };
  return pruneLibraryPanels(read, allGroups(read).flatMap((f) => f.group.tabs.filter(isExternalLibraryPanel))).layout;
}

// ---------- painéis Library a mais (New library panel e Library externa) ----------

/** (558, 366) e (558, 426) da janela do original menos WORKSPACE_ORIGIN (5, 34): a área do Flush. */
export const NEW_LIBRARY_PANEL_PLACE = { x: 553, y: 332 } as const;
export const EXTERNAL_LIBRARY_PLACE = { x: 553, y: 392 } as const;

/** O próximo id livre da família: o maior N do layout + 1 (library começa em 2, extlib em 1). */
export function nextLibraryPanelId(layout: WorkspaceLayout, kind: 'extra' | 'external'): ExtraLibraryPanelId | ExternalLibraryPanelId {
  const prefix = kind === 'extra' ? 'library' : 'extlib';
  const re = new RegExp(`^${prefix}-([0-9]+)$`);
  let max = kind === 'extra' ? 1 : 0;
  const seen = [...allGroups(layout).flatMap((f) => f.group.tabs), ...Object.keys(layout.heights), ...Object.keys(layout.free)];
  for (const t of seen) {
    const m = re.exec(t);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${max + 1}` as ExtraLibraryPanelId | ExternalLibraryPanelId;
}

/**
 * New library panel e Open External Library: um flutuante novo só com `panel`, no tamanho livre dele, em `place`, no fim de `floating`
 * (por cima dos outros, o segundo em cima do primeiro), preso à área (clampFloating). Com o F4 ligado ele aparece (não entra no hiddenByF4).
 */
export function openLibraryWindow(layout: WorkspaceLayout, area: Size, panel: ExtraLibraryPanelId | ExternalLibraryPanelId, place: { x: number; y: number }): WorkspaceLayout {
  const free = panelFree(layout, panel);
  const win: FloatingWindow = {
    id: nextId(layout, 'f'),
    x: place.x,
    y: place.y,
    width: free.w,
    iconized: false,
    iconWidth: ICON_WIDTH.default,
    groups: [group(nextId(layout, 'g'), [panel], panel, free.w)],
  };
  return clampFloating({ ...layout, floating: [...layout.floating, win] }, area);
}

/**
 * Tira do layout os painéis das duas famílias que ficaram fechados (aba em `closed`, grupo `hidden` — o F4 não conta) e os de `drop`:
 * o grupo sem aba some, o flutuante sem grupo some. `removed` = os tirados (o App fecha as Libraries externas deles). Sem mudança: o mesmo objeto.
 */
export function pruneLibraryPanels(layout: WorkspaceLayout, drop: readonly PanelId[] = []): { layout: WorkspaceLayout; removed: readonly PanelId[] } {
  const gone = new Set<PanelId>(drop);
  for (const { group: g } of allGroups(layout)) {
    for (const t of g.tabs) if ((isExtraLibraryPanel(t) || isExternalLibraryPanel(t)) && (g.hidden || g.closed.includes(t))) gone.add(t);
  }
  const hit = (g: PanelGroupState): boolean => g.tabs.some((t) => gone.has(t));
  if (![...allGroups(layout)].some((f) => hit(f.group))) return { layout, removed: [] };
  const removed: PanelId[] = [];
  const fix = (g: PanelGroupState): PanelGroupState | null => {
    if (!hit(g)) return g;
    const tabs = g.tabs.filter((t) => !gone.has(t));
    for (const t of g.tabs) if (gone.has(t)) removed.push(t);
    if (tabs.length === 0) return null;
    const closed = g.closed.filter((t) => tabs.includes(t));
    const front = tabs.includes(g.front) && !closed.includes(g.front) ? g.front : (tabs.find((t) => !closed.includes(t)) ?? tabs[0]!);
    return { ...g, tabs, closed, front };
  };
  const groups = (list: readonly PanelGroupState[]): PanelGroupState[] => list.flatMap((g) => fix(g) ?? []);
  const columns = (list: readonly PanelColumn[]): PanelColumn[] => list.flatMap((c) => {
    const gs = groups(c.groups);
    return gs.length === 0 ? [] : [{ ...c, groups: gs }];
  });
  const next: WorkspaceLayout = {
    ...layout,
    left: columns(layout.left),
    right: columns(layout.right),
    top: groups(layout.top),
    bottom: groups(layout.bottom),
    floating: layout.floating.flatMap((w) => {
      const gs = groups(w.groups);
      return gs.length === 0 ? [] : [{ ...w, groups: gs }];
    }),
    flyout: layout.flyout !== null && gone.has(layout.flyout) ? null : layout.flyout,
  };
  return { layout: next, removed };
}
