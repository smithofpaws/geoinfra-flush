// Arrastar e encaixar painéis: desencaixar pela aba, pela faixa vazia ou pela barra do flutuante,
// as zonas de encaixe com o destaque, soltar (encaixa ou flutua) e reordenar abas. Tudo em pixels da área, sem DOM: o chamador passa os
// pontos já convertidos. Estado do programa, fora do documento e do Desfazer.
import { dockBoxes } from './dockGeometry';
import type { Point } from './geometry';
import type { PixelBox } from './layoutCompare';
import {
  FLOATING_CHROME,
  ICON_WIDTH,
  panelFree,
  panelSpec,
  clampFloating,
  findColumn,
  findFloating,
  findGroup,
  floatingHeight,
  floatingWidth,
  groupHeight,
  groupOfPanel,
  isToolsColumn,
  mapGroups,
  nextId,
  openTabs,
  setHostGroups,
  settleHost,
  type ColumnId,
  type FloatingId,
  type FloatingWindow,
  type GroupHost,
  type GroupId,
  type PanelColumn,
  type PanelGroupState,
  type PanelId,
  type Size,
  type WorkspaceLayout,
} from './workspaceLayout';

export type DragSource =
  | { readonly kind: 'panel'; readonly panel: PanelId } // pela aba
  | { readonly kind: 'group'; readonly group: GroupId } // pela parte vazia da faixa
  | { readonly kind: 'floating'; readonly window: FloatingId }; // pela barra
export interface DragPayload {
  /** Um grupo (painel ou grupo) ou os do flutuante. */
  readonly groups: readonly PanelGroupState[];
  /** A caixa encaixada da origem (o grupo do painel), para o fantasma; o flutuante: a moldura. */
  readonly sourceBox: PixelBox;
  /** A origem é um flutuante. */
  readonly floating: FloatingWindow | null;
  /** Tamanho da moldura que o conteúdo teria flutuando (para prender na área). */
  readonly size: Size;
}
export type DropTarget =
  | { readonly kind: 'tabs'; readonly group: GroupId }
  | { readonly kind: 'insert'; readonly host: GroupHost; readonly index: number } // grupo novo numa coluna, numa doca de cima/baixo ou num flutuante
  | { readonly kind: 'column'; readonly side: 'left' | 'right'; readonly index: number } // coluna nova
  | { readonly kind: 'edge'; readonly side: 'left' | 'right' | 'top' | 'bottom' };
export type DropHighlight =
  | { readonly kind: 'outline'; readonly box: PixelBox } // 2 px por dentro
  | { readonly kind: 'line'; readonly box: PixelBox } // 5 px
  | { readonly kind: 'shade'; readonly box: PixelBox; readonly line: PixelBox | null };
export interface DropZone {
  readonly box: PixelBox;
  readonly target: DropTarget | null;
  readonly highlight: DropHighlight | null;
}
export interface Grab {
  readonly dx: number;
  readonly dy: number;
}

const box = (x: number, y: number, w: number, h: number): PixelBox => ({ x, y, w, h });
const inside = (b: PixelBox, [x, y]: Point): boolean => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;

/** Painel com `draggable`; grupo cujas abas não incluem a Timeline nem o Tools; o flutuante sempre. */
export function canDrag(layout: WorkspaceLayout, source: DragSource): boolean {
  if (source.kind === 'panel') return panelSpec(source.panel).draggable && !!groupOfPanel(layout, source.panel);
  if (source.kind === 'group') {
    const f = findGroup(layout, source.group);
    return !!f && !f.group.tabs.some((t) => t === 'timeline' || t === 'tools' || panelSpec(t).inert);
  }
  return !!findFloating(layout, source.window);
}

/** A moldura que um conjunto de grupos teria flutuando (largura do primeiro painel, barra, grupos, 3 entre eles, 4). */
function frameSize(layout: WorkspaceLayout, groups: readonly PanelGroupState[], width: number): Size {
  const shown = groups.filter((g) => openTabs(g).length > 0);
  const h = FLOATING_CHROME.bar + shown.reduce((s, g) => s + groupHeight(layout, g, { kind: 'floating', window: '' }), 0) + 3 * Math.max(0, shown.length - 1) + 4;
  return { w: width + FLOATING_CHROME.w, h };
}

/** Tira um grupo do layout (o grupo vazio, a coluna vazia e o flutuante vazio somem) e assenta o lugar de onde saiu. */
function removeGroups(layout: WorkspaceLayout, area: Size, ids: readonly GroupId[]): WorkspaceLayout {
  let l = layout;
  const hosts: GroupHost[] = [];
  for (const id of ids) {
    const f = findGroup(l, id);
    if (!f) continue;
    hosts.push(f.host);
    l = setHostGroups(l, f.host, currentGroups(l, f.host).filter((g) => g.id !== id));
  }
  // Colunas e flutuantes vazios somem.
  l = {
    ...l,
    left: l.left.filter((c) => c.groups.length > 0),
    right: l.right.filter((c) => c.groups.length > 0),
    floating: l.floating.filter((w) => w.groups.length > 0),
  };
  for (const h of hosts) l = settleHost(l, area, h, null);
  return l;
}
function currentGroups(l: WorkspaceLayout, host: GroupHost): readonly PanelGroupState[] {
  if (host.kind === 'column') return findColumn(l, host.column)?.column.groups ?? [];
  if (host.kind === 'strip') return l[host.side];
  return findFloating(l, host.window)?.groups ?? [];
}

/** O layout sem a origem (vazios somem, colunas assentadas) e o que vai junto. */
export function liftSource(layout: WorkspaceLayout, area: Size, source: DragSource): { layout: WorkspaceLayout; payload: DragPayload } {
  const boxes = dockBoxes(layout, area);
  const boxOfGroup = (id: GroupId): PixelBox => boxes.groups.find((g) => g.id === id && g.mode !== 'flyout')?.box ?? boxes.groups.find((g) => g.id === id)?.box ?? box(0, 0, 0, 0);
  if (source.kind === 'floating') {
    const win = findFloating(layout, source.window)!;
    const fb = boxes.floating.find((f) => f.id === win.id)?.frame ?? box(win.x, win.y, floatingWidth(win), floatingHeight(layout, win));
    const lifted = { ...layout, flyout: null, floating: layout.floating.filter((w) => w.id !== win.id) };
    return { layout: lifted, payload: { groups: win.groups, sourceBox: fb, floating: win, size: { w: fb.w, h: fb.h } } };
  }
  if (source.kind === 'group') {
    const f = findGroup(layout, source.group)!;
    const gb = boxOfGroup(f.group.id);
    const lifted = removeGroups({ ...layout, flyout: null }, area, [f.group.id]);
    return { layout: lifted, payload: { groups: [f.group], sourceBox: gb, floating: null, size: frameSize(layout, [f.group], f.group.width) } };
  }
  const f = groupOfPanel(layout, source.panel)!;
  const g = f.group;
  const gb = boxOfGroup(g.id);
  const tabs = g.tabs.filter((t) => t !== source.panel);
  const closed = g.closed.filter((t) => t !== source.panel);
  let front = g.front;
  if (front === source.panel) {
    const i = g.tabs.indexOf(source.panel);
    const open = (t: PanelId) => tabs.includes(t) && !closed.includes(t);
    front = g.tabs.slice(i + 1).find(open) ?? [...g.tabs.slice(0, i)].reverse().find(open) ?? tabs[0] ?? g.front;
  }
  let lifted: WorkspaceLayout = { ...layout, flyout: null };
  if (tabs.length === 0) lifted = removeGroups(lifted, area, [g.id]);
  else lifted = settleHost(mapGroups(lifted, (x) => (x.id === g.id ? { ...x, tabs, closed, front } : x)), area, f.host, null);
  const free = panelFree(layout, source.panel);
  const carried: PanelGroupState = { id: nextId(lifted, 'g'), tabs: [source.panel], closed: [], front: source.panel, collapsed: false, hidden: false, width: free.w };
  return { layout: lifted, payload: { groups: [carried], sourceBox: gb, floating: null, size: frameSize(layout, [carried], free.w) } };
}

/** As zonas do layout levantado, na ordem de prioridade (escolha 10); `target: null` = corpo de flutuante (bloqueia, flutua). */
export function dropZones(lifted: WorkspaceLayout, area: Size): readonly DropZone[] {
  const b = dockBoxes(lifted, area);
  const zones: DropZone[] = [];
  const doc = b.document;
  const stripOf = (gb: PixelBox) => box(gb.x, gb.y, gb.w, 18);

  // Flutuantes de cima para baixo: topo, faixas de abas, corpo que bloqueia, faixa de baixo.
  for (const f of [...b.floating].reverse()) {
    const fr = f.frame;
    const groups = b.groups.filter((g) => g.host.kind === 'floating' && g.host.window === f.id);
    const topLine = box(fr.x + 1, fr.y + FLOATING_CHROME.bar - 2, fr.w - 2, 5);
    zones.push({ box: box(fr.x + 1, fr.y, fr.w - 2, 19), target: { kind: 'insert', host: { kind: 'floating', window: f.id }, index: 0 }, highlight: { kind: 'line', box: topLine } });
    for (const g of groups) zones.push({ box: stripOf(g.box), target: { kind: 'tabs', group: g.id }, highlight: { kind: 'outline', box: g.box } });
    zones.push({ box: fr, target: null, highlight: null });
  }
  // (a faixa de 40 px abaixo do flutuante precisa vir antes do corpo dos de baixo, mas depois do dele: é montada à parte)
  const bottoms: DropZone[] = [];
  for (const f of [...b.floating].reverse()) {
    const fr = f.frame;
    const count = lifted.floating.find((w) => w.id === f.id)!.groups.length;
    bottoms.push({
      box: box(fr.x + 1, fr.y + fr.h - 1, fr.w - 2, 40),
      target: { kind: 'insert', host: { kind: 'floating', window: f.id }, index: count },
      highlight: { kind: 'line', box: box(fr.x + 1, fr.y + fr.h - 4, fr.w - 2, 5) },
    });
  }
  zones.push(...bottoms);

  // As quatro faixas do documento (23 px).
  const hasLeft = !!b.docks.left && !b.f4Strips.left;
  const hasRight = !!b.docks.right && !b.f4Strips.right;
  const hasTop = !!b.docks.top && !b.f4Strips.top;
  const hasBottom = !!b.docks.bottom && !b.f4Strips.bottom;
  const edge = (side: 'left' | 'right' | 'top' | 'bottom', zone: PixelBox, line: PixelBox | null): DropZone => ({
    box: zone,
    target: { kind: 'edge', side },
    highlight: { kind: 'shade', box: zone, line },
  });
  zones.push(
    edge('left', box(doc.x, 0, 23, area.h), hasLeft ? null : box(0, 0, 5, area.h)),
    edge('right', box(doc.x + doc.w - 23, 0, 23, area.h), hasRight ? null : box(area.w - 5, 0, 5, area.h)),
    edge('top', box(doc.x, doc.y, doc.w, 23), hasTop ? null : box(doc.x, 0, doc.w, 5)),
    edge('bottom', box(doc.x, doc.y + doc.h - 23, doc.w, 23), hasBottom ? null : box(doc.x, area.h - 5, doc.w, 5)),
  );

  // Colunas das docas laterais: topo, vãos, fim, e entre colunas.
  for (const side of ['left', 'right'] as const) {
    const cols = b.columns.filter((c) => c.side === side && !c.iconized);
    for (const cb of cols) {
      const col = findColumn(lifted, cb.id)!.column;
      if (isToolsColumn(col)) continue;
      const host: GroupHost = { kind: 'column', side, column: cb.id };
      const gs = b.groups.filter((g) => g.host.kind === 'column' && g.host.column === cb.id && g.mode === 'docked');
      const real = (id: GroupId) => col.groups.findIndex((g) => g.id === id);
      const x = cb.box.x;
      const w = cb.box.w;
      zones.push({ box: box(x, -1, w, 19), target: { kind: 'insert', host, index: 0 }, highlight: { kind: 'line', box: box(x, 12, w, 5) } });
      gs.forEach((g, i) => {
        if (i + 1 >= gs.length) return;
        const gap = g.box.y + g.box.h;
        zones.push({ box: box(x, gap - 50, w, 59), target: { kind: 'insert', host, index: real(g.id) + 1 }, highlight: { kind: 'line', box: box(x, gap - 1, w, 5) } });
      });
      const last = gs[gs.length - 1];
      if (last) {
        const end = last.box.y + last.box.h;
        zones.push({ box: box(x, end - 50, w, 56), target: { kind: 'insert', host, index: col.groups.length }, highlight: { kind: 'line', box: box(x, end - 4, w, 5) } });
      }
    }
    cols.forEach((cb, i) => {
      const prev = cols[i - 1];
      if (!prev) return;
      const x = cb.box.x;
      const index = lifted[side].findIndex((c) => c.id === cb.id);
      zones.push({ box: box(x - 9, 0, 19, area.h), target: { kind: 'column', side, index }, highlight: { kind: 'line', box: box(x - 3, 0, 5, area.h) } });
    });
  }

  // Faixas de abas dos grupos encaixados (coluna e doca de cima ou de baixo), menos as do Tools.
  for (const g of b.groups) {
    if (g.mode !== 'docked' && g.mode !== 'strip') continue;
    if (g.tabs.includes('tools')) continue;
    zones.push({ box: stripOf(g.box), target: { kind: 'tabs', group: g.id }, highlight: { kind: 'outline', box: g.box } });
  }
  return zones;
}

export function dropTargetAt(zones: readonly DropZone[], point: Point): DropZone | null {
  return zones.find((z) => inside(z.box, point)) ?? null;
}

/** Onde o flutuante cairia: aba e grupo `ponto − agarre − (1, 13)`; flutuante `ponto − agarre`. Preso à área. */
export function floatingOrigin(source: DragSource, payload: DragPayload, area: Size, point: Point, grab: Grab): Point {
  const bar = source.kind === 'floating';
  const x = point[0] - grab.dx - (bar ? 0 : 1);
  const y = point[1] - grab.dy - (bar ? 0 : FLOATING_CHROME.bar);
  const clamp = (v: number, hi: number) => Math.min(Math.max(v, 0), Math.max(0, hi));
  return [clamp(x, area.w - payload.size.w), clamp(y, area.h - payload.size.h)];
}

/** Encaixado: `(origem.x − 3, origem.y + 9, sourceBox.w + 8, sourceBox.h + 14)`; flutuante: a moldura em `origem`. */
export function ghostBox(source: DragSource, payload: DragPayload, origin: Point): PixelBox {
  if (source.kind === 'floating') return box(origin[0], origin[1], payload.size.w, payload.size.h);
  return box(origin[0] - 3, origin[1] + 9, payload.sourceBox.w + 8, payload.sourceBox.h + 14);
}

const reId = (layout: WorkspaceLayout, groups: readonly PanelGroupState[]): PanelGroupState[] => {
  let l = layout;
  return groups.map((g) => {
    const clash = !!findGroup(l, g.id);
    const out = clash ? { ...g, id: nextId(l, 'g') } : g;
    l = { ...l, top: [...l.top, out] };
    return out;
  });
};
const placed = (layout: WorkspaceLayout, g: PanelGroupState): PanelGroupState => ({ ...g, collapsed: false, hidden: false, width: Math.max(g.width, panelFree(layout, g.front).w) });

/** Solta: encaixa no alvo ou, sem alvo, flutua em `origin`; ids novos determinísticos (maior número + 1). */
export function dropAt(lifted: WorkspaceLayout, area: Size, payload: DragPayload, target: DropTarget | null, origin: Point): WorkspaceLayout {
  const groups = reId(lifted, payload.groups).map((g) => placed(lifted, g));
  const first = groups[0]!;
  const base: WorkspaceLayout = { ...lifted, flyout: null };
  if (!target) {
    const win = payload.floating;
    const free = panelFree(lifted, first.front);
    const w: FloatingWindow = {
      id: win && !findFloating(lifted, win.id) ? win.id : nextId(lifted, 'f'),
      x: origin[0],
      y: origin[1],
      width: win ? win.width : free.w,
      iconized: win?.iconized ?? false,
      iconWidth: win?.iconWidth ?? ICON_WIDTH.default,
      groups: win ? win.groups : groups,
    };
    return clampFloating({ ...base, floating: [...base.floating, w] }, area);
  }
  if (target.kind === 'tabs') {
    const f = findGroup(base, target.group);
    if (!f) return base;
    const addTabs = groups.flatMap((g) => g.tabs);
    const addClosed = groups.flatMap((g) => g.closed);
    const frontPanel = first.front;
    let l = mapGroups(base, (g) =>
      g.id === target.group ? { ...g, tabs: [...g.tabs, ...addTabs], closed: [...g.closed, ...addClosed], front: frontPanel, collapsed: false, hidden: false } : g,
    );
    if (f.host.kind === 'floating') {
      const win = findFloating(l, f.host.window)!;
      const minW = Math.max(...addTabs.map((t) => panelSpec(t).minWidth));
      if (win.width < minW) l = { ...l, floating: l.floating.map((o) => (o.id === win.id ? { ...o, width: minW } : o)) };
    }
    return settleHost(l, area, f.host, target.group);
  }
  if (target.kind === 'insert') {
    const host = target.host;
    const existing = currentGroups(base, host);
    const index = Math.min(Math.max(0, target.index), existing.length);
    const next = [...existing.slice(0, index), ...groups, ...existing.slice(index)];
    return settleHost(setHostGroups(base, host, next), area, host, first.id);
  }
  if (target.kind === 'column') {
    const col: PanelColumn = { id: nextId(base, 'c'), groups, iconized: false, iconWidth: ICON_WIDTH.default };
    const list = base[target.side];
    const index = Math.min(Math.max(0, target.index), list.length);
    const l = { ...base, [target.side]: [...list.slice(0, index), col, ...list.slice(index)] } as WorkspaceLayout;
    return settleHost(l, area, { kind: 'column', side: target.side, column: col.id }, first.id);
  }
  // edge
  if (target.side === 'left' || target.side === 'right') {
    const col: PanelColumn = { id: nextId(base, 'c'), groups, iconized: false, iconWidth: ICON_WIDTH.default };
    const l: WorkspaceLayout = target.side === 'left' ? { ...base, left: [...base.left, col] } : { ...base, right: [col, ...base.right] };
    return settleHost(l, area, { kind: 'column', side: target.side, column: col.id }, first.id);
  }
  const l: WorkspaceLayout = target.side === 'top' ? { ...base, top: [...base.top, ...groups] } : { ...base, bottom: [...groups, ...base.bottom] };
  return settleHost(l, area, { kind: 'strip', side: target.side }, first.id);
}

/** Reordena uma aba dentro do próprio grupo: `index` = posição entre as outras abas abertas. */
export function moveTab(layout: WorkspaceLayout, group: GroupId, panel: PanelId, index: number): WorkspaceLayout {
  const f = findGroup(layout, group);
  if (!f || !f.group.tabs.includes(panel)) return layout;
  const g = f.group;
  const others = g.tabs.filter((t) => t !== panel);
  const openOthers = others.filter((t) => !g.closed.includes(t));
  const before = openOthers[Math.max(0, index)];
  const at = before === undefined ? others.length : others.indexOf(before);
  const tabs = [...others.slice(0, at), panel, ...others.slice(at)];
  if (tabs.every((t, i) => t === g.tabs[i])) return layout;
  return mapGroups(layout, (x) => (x.id === group ? { ...x, tabs } : x));
}

/** Índice da escolha 12: quantas outras abas têm o centro à esquerda de `x` (os centros vêm do DOM). */
export function tabReorderIndex(otherCenters: readonly number[], x: number): number {
  return otherCenters.filter((c) => c < x).length;
}

export type { ColumnId };
