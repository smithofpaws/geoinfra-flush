// A área abaixo da barra de aplicativo: põe as quatro docas, o documento, os grupos de abas, os flutuantes, as colunas de
// ícones e as alças nas caixas que o core pede (dockBoxes). Nenhuma medida mora aqui; o arraste de painéis, o encaixe e os workspaces são
// do core e do hook (workspaceLayoutActions.ts). O conteúdo de cada painel vem pelos filhos, que se põem na caixa dele (PanelBody).
import { createContext, useCallback, useContext, useEffect, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { GroupBox } from '../../core/dockGeometry';
import type { PixelBox } from '../../core/layoutCompare';
import { canDrag } from '../../core/panelDocking';
import { tabLooks } from '../../core/tabStrip';
import { panelSpec, dividerId, isExternalLibraryPanel, isExtraLibraryPanel, type FixedPanelId, type PanelId } from '../../core/workspaceLayout';
import { Icon } from '../icons';
import { panelMenuOf } from '../menus';
import { pruneMenuEntries } from '../../core/menuPrune';
import { UnavailableContext } from '../unavailableContext';
import type { WorkspaceLayoutApi } from '../workspaceLayoutActions';
import { PanelLayoutContext, type PanelMenu } from './PanelBody';
import { PanelMenu as PanelMenuPopup } from './SidePanels';

export { PanelLayoutContext } from './PanelBody';

const place = (b: PixelBox | null): CSSProperties => (b ? { left: b.x, top: b.y, width: b.w, height: b.h } : { display: 'none' });

const PANEL_ICONS: Partial<Record<PanelId, ReactNode>> = {
  swatches: Icon.panelSwatches,
  color: Icon.panelColor,
  align: Icon.panelAlign,
  transform: Icon.panelTransform,
  info: Icon.panelInfo,
  properties: Icon.panelProperties,
  library: Icon.panelLibrary,
  history: Icon.panelHistory,
  scene: Icon.scene,
  findReplace: Icon.panelFindReplace,
  timeline: Icon.panelTools,
};
const iconOf = (panel: PanelId): ReactNode => PANEL_ICONS[panel] ?? (isExtraLibraryPanel(panel) || isExternalLibraryPanel(panel) ? Icon.panelLibrary : Icon.panelInert);


/** O rótulo de cada aba (a da Library externa é "LIBRARY - <NOME>"); sem o App, o do panelSpec. */
const TabLabelContext = createContext<(panel: PanelId) => string>((panel) => panelSpec(panel).tab);

interface Props {
  ws: WorkspaceLayoutApi;
  /** O Timeline, os grupos (Swatches/Color, Align, Properties/Library) e o History se põem sozinhos pela caixa do painel (PanelBody). */
  timeline: ReactNode;
  stage: ReactNode;
  groups: ReactNode;
  history: ReactNode;
  /** O painel Scene (Shift+F2). */
  scene: ReactNode;
  /** O painel Find and Replace (Ctrl+F). */
  findReplace: ReactNode;
  /** O painel Output (as linhas do que a importação do SVG não leu). */
  output: ReactNode;
  /** Preferences > General > Auto-Collapse Icon Panels (de fábrica ligada): desligada, o clique fora do quadro do ícone não o fecha. */
  autoCollapse?: boolean;
  /** O item Help do menu de qualquer painel abre a ajuda no trecho do painel da frente do grupo. */
  onPanelHelp?: (panel: PanelId) => void;
  /** O rótulo da aba de um painel (externalLibraryTab nas Libraries externas). */
  tabLabel?: (panel: PanelId) => string;
  /** O Tools ocupa o grupo inteiro (a moldura é dele): largura da caixa e orientação (horizontal numa doca de cima ou de baixo). */
  tools: (info: { width: number; orientation: 'vertical' | 'horizontal' }) => ReactNode;
}

export function DockArea({ ws, timeline, stage, groups, history, scene, findReplace, output, tools, autoCollapse = true, tabLabel, onPanelHelp }: Props) {
  const { boxes, layout } = ws;
  const labelOf = tabLabel ?? ((panel: PanelId) => panelSpec(panel).tab);
  const [menus, setMenus] = useState<Partial<Record<PanelId, PanelMenu>>>({});
  const setMenu = useCallback((panel: PanelId, menu: PanelMenu | null) => {
    setMenus((m) => {
      if ((m[panel] ?? null) === menu) return m;
      const next = { ...m };
      if (menu) next[panel] = menu;
      else delete next[panel];
      return next;
    });
  }, []);

  // Com Auto-Collapse Icon Panels (de fábrica), qualquer clique fora do quadro do ícone o fecha.
  useEffect(() => {
    if (!layout.flyout || !autoCollapse) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.('.dock-flyout, .dock-icon, .dock-tools-icon')) return;
      ws.closeFlyout();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [layout.flyout, ws, autoCollapse]);

  // O Tools: o grupo dele (a moldura é do ToolsPanel) ou, aberto pelo ícone, o quadro.
  const toolsGroup = boxes.groups.find((g) => g.tabs.length === 1 && g.tabs[0] === 'tools' && g.mode !== 'flyout');
  const toolsFlyout = boxes.flyout?.panel === 'tools' ? boxes.flyout.frame : null;
  const toolsBox = toolsFlyout ?? toolsGroup?.box ?? null;
  const toolsOrientation = toolsGroup?.host.kind === 'strip' ? 'horizontal' : 'vertical';
  const timelineDock = (['top', 'bottom'] as const).find((side) => boxes.groups.some((g) => g.host.kind === 'strip' && g.host.side === side && g.tabs.includes('timeline')));

  const divider = (z: (typeof boxes.dividers)[number]) => (
    <div
      key={dividerId(z.divider, layout)}
      className="dock-divider"
      data-divider={dividerId(z.divider, layout)}
      style={{ ...place(z.box), cursor: z.cursor }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        ws.dragStart(z.divider, e.clientX, e.clientY);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) ws.dragMove(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
        ws.dragEnd();
      }}
      onPointerCancel={ws.dragEnd}
    />
  );

  return (
    <main className="workspace-main" ref={ws.areaRef}>
      <TabLabelContext.Provider value={labelOf}>
      <PanelLayoutContext.Provider value={{ boxes, layout, ws, setMenu }}>
        <div className="dock dock-document" style={place(boxes.document)}>{stage}</div>
        {(['left', 'right', 'top', 'bottom'] as const).map((side) =>
          boxes.docks[side] ? (
            <div
              key={side}
              className={boxes.f4Strips[side] ? 'dock-strip' : 'rdock'}
              data-dock={side}
              data-layout={side === 'right' ? 'rdock' : side === timelineDock ? 'timeline.dock' : undefined}
              style={place(boxes.docks[side])}
            />
          ) : null,
        )}
        {boxes.headers.map((h, i) => (
          <div key={i} className="rdock-header" data-layout={h.x === boxes.docks.right?.x ? 'rdock.header' : undefined} style={place(h)} />
        ))}
        {boxes.columns.map((c) =>
          c.button ? (
            <button
              key={c.id}
              className="rdock-collapse"
              style={{ left: c.button.x, top: c.button.y + 3 }}
              title={c.iconized ? 'Expand panels' : 'Collapse panels'}
              data-column={c.id}
              data-layout={c.id === 'main' ? 'rdock.collapsePanels' : c.id === 'tools' ? 'rdock.collapseTools' : undefined}
              onClick={() => ws.toggleIcons(c.id)}
            >
              {c.iconized ? Icon.expandDock : Icon.collapseDock}
            </button>
          ) : null,
        )}
        {boxes.icons.map((ic) => (
          <div key={ic.column} className="dock-icons" data-column={ic.column} style={{ ...place(ic.box), zIndex: ic.z + 1 }}>
            {ic.groups.map((g) => (
              <div key={g.id} className="dock-icon-group" style={{ left: g.box.x - ic.box.x, top: g.box.y - ic.box.y, width: g.box.w, height: g.box.h }}>
                <div className="dock-icon-grip" />
                {g.rows.map((r) => (
                  <button
                    key={r.panel}
                    className={`dock-icon${layout.flyout === r.panel ? ' pressed' : ''}`}
                    data-panel={r.panel}
                    title={labelOf(r.panel)}
                    style={{ top: r.box.y - g.box.y }}
                    onClick={() => ws.clickIcon(r.panel)}
                  >
                    {iconOf(r.panel)}
                    {ic.names && <span className="dock-icon-name">{labelOf(r.panel)}</span>}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ))}
        {boxes.toolsIcon && (
          <button
            className={`dock-tools-icon${layout.flyout === 'tools' ? ' pressed' : ''}`}
            style={place(boxes.toolsIcon)}
            title="Tools"
            data-layout="rdock.toolsIcon"
            onClick={() => ws.clickIcon('tools')}
          >
            {Icon.panelTools}
          </button>
        )}
        {boxes.dividers.map(divider)}
        {boxes.groups.filter((g) => g !== toolsGroup && !(g.tabs.length === 1 && g.tabs[0] === 'tools')).map((g) => (
          <GroupChrome key={`${g.id}${g.mode}`} g={g} ws={ws} menus={menus} onPanelHelp={onPanelHelp} />
        ))}
        <div className={`dock-tools${toolsFlyout ? ' dock-flyout' : ''}`} style={toolsBox ? { ...place(toolsBox), ...(toolsFlyout ? {} : { height: toolsBox.h + 3 }), zIndex: toolsFlyout ? 61 : 1 } : { display: 'none' }}>
          {tools({ width: toolsBox?.w ?? 28, orientation: toolsOrientation })}
        </div>
        {boxes.floating.map((f) => (
          <div
            key={f.id}
            className="floating-window"
            data-floating={f.id}
            data-front={layout.floating.find((w) => w.id === f.id)?.groups.find((g) => !g.hidden)?.front}
            style={{ ...place(f.frame), zIndex: f.z }}
            onPointerDownCapture={() => ws.raiseFloating(f.id)}
          >
            <div
              className="floating-bar"
              data-layout={layout.floating.find((w) => w.id === f.id)?.groups.find((g) => !g.hidden)?.front === 'scene' ? 'scene.titleBar' : undefined}
              onPointerDown={(e) => {
                if (e.button !== 0 || (e.target as Element).closest('button')) return;
                ws.startDrag({ kind: 'floating', window: f.id }, e.clientX, e.clientY, { dx: e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left, dy: e.clientY - e.currentTarget.parentElement!.getBoundingClientRect().top }, null);
              }}
              onDoubleClick={(e) => {
                if (!(e.target as Element).closest('button')) ws.toggleFloatingIcons(f.id);
              }}
            >
              <button className="floating-collapse" title={f.iconized ? 'Expand from Icons' : 'Collapse to Icons'} tabIndex={-1} onClick={() => ws.toggleFloatingIcons(f.id)}>
                {f.iconized ? Icon.expandDock : Icon.collapse10}
              </button>
              <button className="floating-close" title="Close" tabIndex={-1} onClick={() => ws.closeFloating(f.id)}>{Icon.close10}</button>
            </div>
            {f.resize.map((z) => (
              <div
                key={z.edge}
                className="floating-resize"
                data-edge={z.edge}
                style={{ left: z.box.x - f.frame.x, top: z.box.y - f.frame.y, width: z.box.w, height: z.box.h, cursor: z.cursor }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.preventDefault();
                  ws.startResize(f.id, z.edge, e.clientX, e.clientY);
                }}
              />
            ))}
          </div>
        ))}
        {timeline}
        {groups}
        {history}
        {scene}
        {findReplace}
        {output}
        {ws.overlay && (
          <div className="dock-drag-layer">
            {ws.overlay.highlight?.kind === 'outline' && <div className="dock-drop-highlight" data-kind="outline" style={place(ws.overlay.highlight.box)} />}
            {ws.overlay.highlight?.kind === 'line' && <div className="dock-drop-highlight" data-kind="line" style={place(ws.overlay.highlight.box)} />}
            {ws.overlay.highlight?.kind === 'shade' && (
              <>
                <div className="dock-drop-shade" style={place(ws.overlay.highlight.box)} />
                {ws.overlay.highlight.line && <div className="dock-drop-highlight" data-kind="line" style={place(ws.overlay.highlight.line)} />}
              </>
            )}
            {ws.overlay.ghost && <div className="dock-ghost" style={place(ws.overlay.ghost)} />}
          </div>
        )}
      </PanelLayoutContext.Provider>
      </TabLabelContext.Provider>
    </main>
  );
}

/** A moldura de um grupo: faixa de abas (arrasta o painel pela aba e o grupo pela parte vazia), botão de menu do painel da frente. */
function GroupChrome({ g, ws, menus, onPanelHelp }: { g: GroupBox; ws: WorkspaceLayoutApi; menus: Partial<Record<PanelId, PanelMenu>>; onPanelHelp?: (panel: PanelId) => void }) {
  const labelOf = useContext(TabLabelContext);
  const [menuOpen, setMenuOpen] = useState(false);
  // A aba sob o mouse: a de trás clareia (a que não age não dá retorno, e a da frente não muda).
  const [hovered, setHovered] = useState<PanelId | null>(null);
  // Onde o menu do painel abre: embaixo do botão, alinhado à direita dele (o menu vai para o body, fora do corte do grupo).
  const [menuAt, setMenuAt] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const flyout = g.mode === 'flyout';
  const custom = menus[g.front] ?? null;
  // O menu do painel sem os itens que a interface esconde (o da Library, p. ex., sem Component Definition...).
  const unavailable = useContext(UnavailableContext);
  const entries = pruneMenuEntries(custom?.entries ?? panelMenuOf(g.front as FixedPanelId), unavailable.menuItems);
  const groupState = ws.layout && [...ws.layout.left, ...ws.layout.right].flatMap((c) => c.groups).concat(ws.layout.top, ws.layout.bottom, ws.layout.floating.flatMap((w) => w.groups)).find((x) => x.id === g.id);
  const collapsed = !!groupState?.collapsed && !flyout;
  const cls = g.id === 'props' ? 'properties' : g.id;
  const looks = tabLooks(g.tabs.length, g.tabs.indexOf(g.front), hovered === null ? null : g.tabs.indexOf(hovered));
  const startTab = (e: ReactPointerEvent<HTMLButtonElement>, panel: PanelId) => {
    if (e.button !== 0 || flyout || !canDrag(ws.layout, { kind: 'panel', panel })) return;
    const strip = e.currentTarget.parentElement!.getBoundingClientRect();
    const tab = e.currentTarget.getBoundingClientRect();
    ws.startDrag({ kind: 'panel', panel }, e.clientX, e.clientY, { dx: e.clientX - tab.left, dy: e.clientY - strip.top }, g.id);
  };
  const startGroup = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || flyout || !canDrag(ws.layout, { kind: 'group', group: g.id })) return;
    const corner = e.currentTarget.parentElement!.getBoundingClientRect();
    ws.startDrag({ kind: 'group', group: g.id }, e.clientX, e.clientY, { dx: e.clientX - corner.left, dy: e.clientY - corner.top }, null);
  };
  return (
    <section
      className={`panel panel-group dock-group ${cls}-group${flyout ? ' dock-flyout' : ''}`}
      data-group={g.id}
      data-mode={g.mode}
      data-collapsed={collapsed ? 'true' : undefined}
      data-layout={g.id === 'timeline' ? undefined : `${g.id}.group`}
      style={{ ...place(g.box), zIndex: g.mode === 'floating' ? g.z + 1 : g.z }}
    >
      <div className="panel-tabs" data-layout={g.front === 'scene' ? 'scene.tabStrip' : `${g.id}.tabstrip`}>
        {g.tabs.map((t, i) => (
          <button
            key={t}
            className={`panel-tab${t === g.front ? ' active' : ''}`}
            data-panel={t}
            data-layout={`${g.id}.tab.${labelOf(t)}`}
            data-state={looks[i]!.state}
            data-left={looks[i]!.left}
            data-sep={looks[i]!.separatorAfter ? 'true' : 'false'}
            aria-disabled={panelSpec(t).inert ? 'true' : undefined}
            onPointerEnter={() => setHovered(panelSpec(t).inert ? null : t)}
            onPointerLeave={() => setHovered(null)}
            onPointerDown={(e) => startTab(e, t)}
            onClick={(e) => {
              if (ws.swallowClick() || panelSpec(t).inert) return;
              ws.clickTab(g.id, t, e.detail);
              setMenuOpen(false);
            }}
          >
            {labelOf(t)}
          </button>
        ))}
        <div
          className="panel-tabs-fill"
          onPointerDown={startGroup}
          onClick={(e) => {
            if (ws.swallowClick()) return;
            ws.clickStrip(g.id, e.detail);
          }}
        />
        {flyout && (
          <button className="panel-flyout-close" title="Close panel" onClick={() => ws.closeFlyout()}>{Icon.collapseDock}</button>
        )}
        <button className="panel-menu" title="Panel menu" data-layout={`${g.id}.menu`} aria-haspopup="menu" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setMenuAt({ x: r.right, y: r.bottom });
          setMenuOpen((open) => !open);
        }}>{Icon.panelMenu}</button>
      </div>
      {menuOpen && (
        <PanelMenuPopup
          entries={entries}
          at={menuAt}
          portal
          checked={custom?.checked}
          onPick={(label) => {
            setMenuOpen(false);
            if (label === 'Help') onPanelHelp?.(g.front);
            else if (label === 'Close') ws.closePanel(g.front);
            else if (label === 'Close Group') ws.closeGroup(g.id);
            else custom?.onPick(label);
          }}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </section>
  );
}
