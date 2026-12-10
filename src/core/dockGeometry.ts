// As caixas das docas, grupos, painéis e flutuantes a partir do WorkspaceLayout. Só geometria, em pixels de
// interface e em coordenadas da área (0, 0 = canto de cima à esquerda do `.workspace-main`); a regra de quem cede espaço fica em
// workspaceLayout.ts.
import type { PixelBox } from './layoutCompare';
import {
  COLUMN_CHROME,
  DOCK_HEADER,
  DOCK_STRIP,
  FLOATING_CHROME,
  FLYOUT_CHROME,
  GROUP_CHROME,
  PANEL_GROUP_GAP,
  panelFree,
  panelSpec,
  STRIP_CHROME,
  TOOLS_ICON,
  columnWidth,
  floatingHeight,
  floatingResizability,
  floatingWidth,
  groupHeight,
  groupOfPanel,
  isToolsColumn,
  openTabs,
  sideDockWidth,
  stripDockHeight,
  type ColumnId,
  type Divider,
  type FloatingId,
  type GroupHost,
  type GroupId,
  type PanelGroupState,
  type PanelId,
  type ResizeEdge,
  type Size,
  type WorkspaceLayout,
} from './workspaceLayout';

export interface GroupBox {
  readonly id: GroupId;
  readonly host: GroupHost;
  readonly box: PixelBox;
  /** Faixa de abas (17 px). */
  readonly strip: PixelBox;
  /** Onde vai o conteúdo do painel da frente; null recolhido. */
  readonly panel: PixelBox | null;
  readonly front: PanelId;
  /** As abas abertas, na ordem. */
  readonly tabs: readonly PanelId[];
  readonly mode: 'docked' | 'strip' | 'floating' | 'flyout';
  /** Camada: 0 encaixado, 10 + 2·i no flutuante i, 60 no quadro do ícone. */
  readonly z: number;
}
export interface PanelBox {
  readonly panel: PanelId;
  readonly box: PixelBox;
  readonly z: number;
  readonly orientation: 'vertical' | 'horizontal';
}
export interface ColumnBox {
  readonly id: ColumnId;
  readonly side: 'left' | 'right';
  readonly box: PixelBox;
  readonly iconized: boolean;
  /** » / « da faixa de 12 px (12×12 na ponta direita da coluna). */
  readonly button: PixelBox | null;
}
export interface IconGroupBox {
  readonly id: GroupId;
  readonly box: PixelBox;
  readonly rows: readonly { readonly panel: PanelId; readonly box: PixelBox }[];
}
export interface IconColumnBox {
  /** O id da coluna, ou o do flutuante. */
  readonly column: ColumnId | FloatingId;
  readonly box: PixelBox;
  readonly names: boolean;
  readonly groups: readonly IconGroupBox[];
  readonly z: number;
}
export interface ResizeZone {
  readonly edge: ResizeEdge;
  readonly box: PixelBox;
  readonly cursor: 'ew-resize' | 'ns-resize' | 'nesw-resize' | 'nwse-resize';
}
export interface FloatingBox {
  readonly id: FloatingId;
  readonly frame: PixelBox;
  readonly bar: PixelBox;
  readonly collapse: PixelBox;
  readonly close: PixelBox;
  readonly iconized: boolean;
  readonly z: number;
  /** Vazio quando nada redimensiona. */
  readonly resize: readonly ResizeZone[];
}
export type DividerCursor = 'ns-resize' | 'ew-resize';
export interface DividerZone {
  readonly divider: Divider;
  readonly box: PixelBox;
  readonly cursor: DividerCursor;
}

export interface DockBoxes {
  readonly document: PixelBox;
  readonly docks: { readonly left: PixelBox | null; readonly right: PixelBox | null; readonly top: PixelBox | null; readonly bottom: PixelBox | null };
  /** A doca é a faixa de 10 px do F4. */
  readonly f4Strips: { readonly left: boolean; readonly right: boolean; readonly top: boolean; readonly bottom: boolean };
  /** Faixa de 12 px de cada doca lateral. */
  readonly headers: readonly PixelBox[];
  readonly columns: readonly ColumnBox[];
  /** Todos os mostrados, de baixo para cima na camada. */
  readonly groups: readonly GroupBox[];
  /** Onde vai o conteúdo de cada painel visível. */
  readonly panels: readonly PanelBox[];
  readonly icons: readonly IconColumnBox[];
  /** O Tools recolhido (35×43) e o botão » dele está em `columns`. */
  readonly toolsIcon: PixelBox | null;
  readonly floating: readonly FloatingBox[];
  readonly flyout: { readonly panel: PanelId; readonly frame: PixelBox } | null;
  readonly dividers: readonly DividerZone[];
}

/** Colunas do Tools para a largura da coluna dele: o passo é 26 e a primeira coluna fica a 7 px da borda. */
export function toolsColumnsFor(width: number): number {
  return Math.max(1, Math.floor((width - 29) / 26) + 1);
}

const box = (x: number, y: number, w: number, h: number): PixelBox => ({ x, y, w, h });
const isVarExpanded = (g: PanelGroupState): boolean => !g.collapsed && 'min' in panelSpec(g.front).height;

/** A caixa de um grupo em `gb` e o que vai dentro dela. */
function groupBox(g: PanelGroupState, host: GroupHost, gb: PixelBox, mode: GroupBox['mode'], z: number): GroupBox {
  return {
    id: g.id,
    host,
    box: gb,
    strip: box(gb.x + 1, gb.y + 1, Math.max(0, gb.w - 2), 17),
    panel: g.collapsed ? null : box(gb.x + 2, gb.y + 18, gb.w - COLUMN_CHROME, gb.h - GROUP_CHROME),
    front: g.front,
    tabs: openTabs(g),
    mode,
    z,
  };
}

/** As linhas de ícones de uma coluna (coluna encaixada ou flutuante em ícones): 1 + 11 + 30 por painel + 1, 1 px entre grupos. */
function iconRows(shown: readonly PanelGroupState[], x: number, y0: number, w: number): IconGroupBox[] {
  let y = y0;
  return shown.map((g) => {
    const tabs = openTabs(g);
    const h = 1 + 11 + 30 * tabs.length + 1;
    const gb = box(x, y, w, h);
    y += h + 1;
    return { id: g.id, box: gb, rows: tabs.map((panel, i) => ({ panel, box: box(x, gb.y + 12 + 30 * i, w, 30) })) };
  });
}

/** Todas as caixas em coordenadas da área. */
export function dockBoxes(layout: WorkspaceLayout, area: Size): DockBoxes {
  const f4 = layout.hiddenByF4;
  const shownOf = (list: readonly PanelGroupState[]) => list.filter((g) => !g.hidden && openTabs(g).length > 0 && !f4?.groups.includes(g.id));
  const leftW = sideDockWidth(layout, 'left');
  const rightW = sideDockWidth(layout, 'right');
  const topH = Math.min(stripDockHeight(layout, 'top'), area.h);
  const bottomH = Math.min(stripDockHeight(layout, 'bottom'), Math.max(0, area.h - topH));
  const docW = Math.max(0, area.w - leftW - rightW);
  const document = box(leftW, topH, docW, Math.max(0, area.h - topH - bottomH));
  const stripBox = (side: 'top' | 'bottom', h: number): PixelBox | null => (h > 0 && docW > 0 ? box(leftW, side === 'top' ? 0 : area.h - h, docW, h) : null);
  const docks = {
    left: leftW > 0 ? box(0, 0, leftW, area.h) : null,
    right: rightW > 0 ? box(area.w - rightW, 0, rightW, area.h) : null,
    top: stripBox('top', topH),
    bottom: stripBox('bottom', bottomH),
  };
  const f4Strips = {
    left: leftW === DOCK_STRIP && layout.left.every((c) => columnWidth(layout, c) === 0),
    right: rightW === DOCK_STRIP && layout.right.every((c) => columnWidth(layout, c) === 0),
    top: topH === DOCK_STRIP && shownOf(layout.top).length === 0,
    bottom: bottomH === DOCK_STRIP && shownOf(layout.bottom).length === 0,
  };
  const out = {
    document,
    docks,
    f4Strips,
    headers: [] as PixelBox[],
    columns: [] as ColumnBox[],
    groups: [] as GroupBox[],
    panels: [] as PanelBox[],
    icons: [] as IconColumnBox[],
    toolsIcon: null as PixelBox | null,
    floating: [] as FloatingBox[],
    flyout: null as DockBoxes['flyout'],
    dividers: [] as DividerZone[],
  };
  const dividers = out.dividers;
  const pushGroup = (g: GroupBox) => {
    out.groups.push(g);
    if (g.panel) out.panels.push({ panel: g.front, box: g.panel, z: g.z, orientation: g.host.kind === 'strip' && g.front === 'tools' ? 'horizontal' : 'vertical' });
  };
  // Pontos de aperto de cada coluna/ícone a mostrar depois do quadro.
  const iconAnchors: { panel: PanelId; groupBox: PixelBox; rightOf: boolean; frameX: number }[] = [];

  // Docas de cima e de baixo (grupos empilhados na largura do documento).
  for (const side of ['top', 'bottom'] as const) {
    const dock = docks[side];
    if (!dock || f4Strips[side]) continue;
    let y = dock.y + (side === 'bottom' ? STRIP_CHROME.bottomTop : 0);
    const shown = shownOf(layout[side]);
    shown.forEach((g, i) => {
      const h = groupHeight(layout, g);
      const gb = box(dock.x, y, dock.w, h);
      pushGroup(groupBox(g, { kind: 'strip', side }, gb, 'strip', 0));
      const next = shown[i + 1];
      if (next && shown.slice(0, i + 1).some(isVarExpanded) && shown.slice(i + 1).some(isVarExpanded)) {
        dividers.push({
          divider: { kind: 'groups', host: { kind: 'strip', side }, above: g.id, below: next.id },
          box: box(gb.x, gb.y + gb.h, gb.w, PANEL_GROUP_GAP),
          cursor: 'ns-resize',
        });
      }
      y += h + PANEL_GROUP_GAP;
    });
    if (!f4)
      dividers.push({
        divider: { kind: 'strip', side },
        box: side === 'top' ? box(dock.x, dock.y + dock.h - 5, dock.w, 5) : box(dock.x, dock.y, dock.w, 5),
        cursor: 'ns-resize',
      });
  }

  // Docas laterais (colunas a partir do lado do documento).
  for (const side of ['left', 'right'] as const) {
    const dock = docks[side];
    if (!dock || f4Strips[side]) continue;
    const cols = layout[side].filter((c) => columnWidth(layout, c) > 0);
    out.headers.push(box(dock.x, 0, dock.w, DOCK_HEADER));
    let x = side === 'left' ? dock.x : dock.x + 1;
    cols.forEach((col, i) => {
      const w = columnWidth(layout, col);
      const shown = shownOf(col.groups);
      const colHost: GroupHost = { kind: 'column', side, column: col.id };
      const button = box(x + w - 12, 0, 12, DOCK_HEADER);
      // Divisória pelo lado de fora (do documento para a borda).
      const sideDivider = (): void => {
        if (side === 'right') {
          dividers.push({ divider: { kind: 'column', side, column: col.id }, box: i === 0 ? box(dock.x, 0, 3, dock.h) : box(x - 2, DOCK_HEADER, 5, dock.h - DOCK_HEADER), cursor: 'ew-resize' });
        } else {
          const last = i === cols.length - 1;
          dividers.push({ divider: { kind: 'column', side, column: col.id }, box: last ? box(dock.x + dock.w - 3, 0, 3, dock.h) : box(x + w - 2, DOCK_HEADER, 5, dock.h - DOCK_HEADER), cursor: 'ew-resize' });
        }
      };
      if (col.iconized && isToolsColumn(col)) {
        out.toolsIcon = box(x, DOCK_HEADER, TOOLS_ICON.w, TOOLS_ICON.h);
        out.columns.push({ id: col.id, side, box: out.toolsIcon, iconized: true, button });
        iconAnchors.push({ panel: 'tools', groupBox: out.toolsIcon, rightOf: side === 'left', frameX: side === 'left' ? x + TOOLS_ICON.w : x });
      } else if (col.iconized) {
        const groups = iconRows(shown, x, DOCK_HEADER, w);
        const last = groups[groups.length - 1]!;
        const icons = box(x, DOCK_HEADER, w, last.box.y + last.box.h - DOCK_HEADER);
        out.icons.push({ column: col.id, box: icons, names: w > 35, groups, z: 0 });
        out.columns.push({ id: col.id, side, box: icons, iconized: true, button });
        dividers.push({ divider: { kind: 'icons', column: col.id }, box: side === 'right' ? box(icons.x - 1, icons.y, 6, icons.h) : box(icons.x + icons.w - 5, icons.y, 6, icons.h), cursor: 'ew-resize' });
        for (const ig of groups) for (const r of ig.rows) iconAnchors.push({ panel: r.panel, groupBox: ig.box, rightOf: side === 'left', frameX: side === 'left' ? icons.x + icons.w : icons.x });
      } else {
        let y = DOCK_HEADER;
        shown.forEach((g, gi) => {
          const h = groupHeight(layout, g);
          const gb = box(x, y, w, h);
          pushGroup(groupBox(g, colHost, gb, 'docked', 0));
          const next = shown[gi + 1];
          // Entre dois grupos: só com variável expandido acima e abaixo (em qualquer distância).
          if (next && shown.slice(0, gi + 1).some(isVarExpanded) && shown.slice(gi + 1).some(isVarExpanded)) {
            dividers.push({ divider: { kind: 'groups', host: colHost, above: g.id, below: next.id }, box: box(gb.x, gb.y + gb.h, gb.w, PANEL_GROUP_GAP), cursor: 'ns-resize' });
          }
          y += h + PANEL_GROUP_GAP;
        });
        const anyVar = shown.some(isVarExpanded);
        out.columns.push({ id: col.id, side, box: box(x, DOCK_HEADER, w, anyVar ? area.h - DOCK_HEADER : y - DOCK_HEADER), iconized: false, button });
        sideDivider();
      }
      x += w + 1;
    });
  }

  // Flutuantes (de baixo para cima na lista).
  layout.floating.forEach((win, i) => {
    const shown = shownOf(win.groups);
    if (shown.length === 0) return;
    const z = 10 + 2 * i;
    const fw = floatingWidth(win);
    const fh = floatingHeight(layout, win);
    const frame = box(win.x, win.y, fw, fh);
    const resize: ResizeZone[] = [];
    const { horizontal, vertical } = floatingResizability(layout, win);
    if (horizontal) {
      resize.push({ edge: 'left', box: box(frame.x, frame.y + 13, 3, fh - 13), cursor: 'ew-resize' });
      resize.push({ edge: 'right', box: box(frame.x + fw - 3, frame.y + 13, 3, fh - 13), cursor: 'ew-resize' });
    }
    if (vertical) resize.push({ edge: 'bottom', box: box(frame.x, frame.y + fh - 2, fw, 2), cursor: 'ns-resize' });
    if (horizontal && vertical) {
      resize.push({ edge: 'bottomLeft', box: box(frame.x, frame.y + fh - 6, 6, 6), cursor: 'nesw-resize' });
      resize.push({ edge: 'bottomRight', box: box(frame.x + fw - 6, frame.y + fh - 6, 6, 6), cursor: 'nwse-resize' });
    }
    out.floating.push({
      id: win.id,
      frame,
      bar: box(frame.x, frame.y, fw, FLOATING_CHROME.bar),
      collapse: box(frame.x + fw - 26, frame.y, 13, 13),
      close: box(frame.x + fw - 13, frame.y, 13, 13),
      iconized: win.iconized,
      z,
      resize,
    });
    if (win.iconized) {
      const groups = iconRows(shown, frame.x + 1, frame.y + FLOATING_CHROME.bar, win.iconWidth);
      const last = groups[groups.length - 1]!;
      out.icons.push({ column: win.id, box: box(frame.x + 1, frame.y + FLOATING_CHROME.bar, win.iconWidth, last.box.y + last.box.h - frame.y - FLOATING_CHROME.bar), names: win.iconWidth > 35, groups, z });
      for (const ig of groups) for (const r of ig.rows) iconAnchors.push({ panel: r.panel, groupBox: ig.box, rightOf: false, frameX: frame.x + 1 });
      return;
    }
    let y = frame.y + FLOATING_CHROME.bar;
    for (const g of shown) {
      const h = groupHeight(layout, g, { kind: 'floating', window: win.id });
      pushGroup(groupBox(g, { kind: 'floating', window: win.id }, box(frame.x + 1, y, fw - 2, h), 'floating', z));
      y += h + PANEL_GROUP_GAP;
    }
  });

  // Quadro aberto pelo ícone: ao lado do ícone (à direita na doca da esquerda, à esquerda nas outras), o topo 7 px abaixo do topo do grupo.
  if (layout.flyout) {
    const panel = layout.flyout;
    const anchor = iconAnchors.find((a) => a.panel === panel);
    const found = groupOfPanel(layout, panel);
    if (anchor && found) {
      if (panel === 'tools') {
        const fw = 28 + FLYOUT_CHROME.w;
        const frame = box(anchor.rightOf ? anchor.frameX : anchor.frameX - fw, anchor.groupBox.y + FLYOUT_CHROME.top, fw, area.h - DOCK_HEADER - FLYOUT_CHROME.top);
        out.flyout = { panel, frame };
        out.panels.push({ panel, box: frame, z: 60, orientation: 'vertical' });
      } else {
        const free = panelFree(layout, panel);
        const fw = free.w + FLYOUT_CHROME.w;
        const frame = box(anchor.rightOf ? anchor.frameX : anchor.frameX - fw, anchor.groupBox.y + FLYOUT_CHROME.top, fw, free.h + FLYOUT_CHROME.h);
        out.flyout = { panel, frame };
        const inner = box(frame.x + 3, frame.y + 22, free.w, free.h);
        out.groups.push({
          id: found.group.id,
          host: found.host,
          box: frame,
          strip: box(frame.x + 1, frame.y + 1, fw - 2, 17),
          panel: inner,
          front: panel,
          tabs: openTabs(found.group),
          mode: 'flyout',
          z: 60,
        });
        out.panels.push({ panel, box: inner, z: 60, orientation: 'vertical' });
      }
    }
  }
  return out;
}
