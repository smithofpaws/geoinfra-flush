// A fiação do layout dos painéis e dos workspaces com o App: guarda o estado `{ store, layout }`, a área medida, o
// arraste de divisória, de painel (desencaixar, encaixar, reordenar) e das bordas do flutuante; carrega e grava o arquivo de preferência
// e traduz cliques em chamadas ao core (core/workspaceLayout.ts, dockGeometry.ts, panelDocking.ts, workspaces.ts). Nenhuma regra mora
// aqui, e nada daqui é passo de Desfazer nem marca o documento: layout e workspaces são preferência do programa.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dockBoxes, type DockBoxes } from '../core/dockGeometry';
import type { PixelBox } from '../core/layoutCompare';
import {
  dropAt,
  dropTargetAt,
  dropZones,
  floatingOrigin,
  ghostBox,
  liftSource,
  moveTab,
  tabReorderIndex,
  type DragPayload,
  type DragSource,
  type DropHighlight,
  type DropZone,
} from '../core/panelDocking';
import {
  clickIcon,
  clickTab,
  clickTabStrip,
  closeFlyout,
  EXTERNAL_LIBRARY_PLACE,
  NEW_LIBRARY_PANEL_PLACE,
  nextLibraryPanelId,
  openLibraryWindow,
  pruneLibraryPanels,
  type ExternalLibraryPanelId,
  type ExtraLibraryPanelId,
  closeFloating,
  closeGroup,
  closePanel,
  dragDivider,
  fitWorkspace,
  hidePanelsLabel,
  raiseFloating,
  resizeFloating,
  toggleColumnIcons,
  toggleFloatingIcons,
  toggleHidePanels,
  windowChecks,
  showPanelInFront,
  windowPanelCommand,
  type ColumnId,
  type Divider,
  type FloatingId,
  type GroupId,
  type PanelId,
  type ResizeEdge,
  type Size,
  type CommandPanelId,
  type WindowPanelId,
  DEFAULT_WORKSPACE_LAYOUT,
  type WorkspaceLayout,
} from '../core/workspaceLayout';
import {
  DEFAULT_WORKSPACE_STORE,
  checkNewWorkspaceName,
  checkRenameWorkspace,
  deleteWorkspace,
  parseWorkspaceFile,
  renameWorkspace,
  resetWorkspace,
  saveWorkspaceAs,
  selectorLabel,
  serializeWorkspaceFile,
  switchWorkspace,
  userWorkspaceNames,
  workspaceMenu,
  type NameCheck,
  type WorkspaceMenuItem,
  type WorkspaceState,
} from '../core/workspaces';

/** Quanto depois da última mudança o arquivo é gravado. */
const SAVE_DELAY_MS = 300;
/** O arraste de painel só começa depois de tanto movimento desde o aperto (abaixo disso é clique). */
const DRAG_THRESHOLD = 3;

/** O que a camada do arraste desenha: o fantasma, o destaque da zona sob o mouse. */
export interface DragOverlay {
  readonly ghost: PixelBox | null;
  readonly highlight: DropHighlight | null;
}

export interface WorkspaceLayoutApi {
  layout: WorkspaceLayout;
  state: WorkspaceState;
  boxes: DockBoxes;
  /** O arraste de painel em andamento (fantasma e destaque); null fora dele. */
  overlay: DragOverlay | null;
  /** Callback ref do `.workspace-main`: mede a área (ResizeObserver) e aplica `fitWorkspace`. */
  areaRef: (el: HTMLElement | null) => void;
  windowCommand: (panel: CommandPanelId) => void;
  /** O painel na frente do grupo dele, sem nunca esconder (o Test Movie traz o Output). */
  showInFront: (panel: PanelId) => void;
  hidePanels: () => void;
  closePanel: (panel: PanelId) => void;
  closeGroup: (group: GroupId) => void;
  clickTab: (group: GroupId, panel: PanelId, detail: number) => void;
  clickStrip: (group: GroupId, detail: number) => void;
  toggleIcons: (column: ColumnId) => void;
  clickIcon: (panel: PanelId) => void;
  closeFlyout: () => void;
  /** New library panel e Open External Library: um flutuante novo no lugar fixo dele; devolve o id do painel. */
  openLibraryPanel: (kind: 'extra' | 'external') => ExtraLibraryPanelId | ExternalLibraryPanelId;
  /** Tira do layout os painéis Library a mais que ficaram fechados (e os de `drop`); devolve os tirados (o App fecha as externas deles). */
  pruneLibraryPanels: (drop?: readonly PanelId[]) => readonly PanelId[];
  dragStart: (divider: Divider, clientX: number, clientY: number) => void;
  dragMove: (clientX: number, clientY: number) => void;
  dragEnd: () => void;
  /** Aperto numa aba, na faixa vazia ou na barra: começa o arraste depois de 3 px. `grab` = ponto − canto (aba, grupo ou moldura). */
  startDrag: (source: DragSource, clientX: number, clientY: number, grab: { dx: number; dy: number }, ownGroup: GroupId | null) => void;
  /** Aperto numa borda do flutuante. */
  startResize: (id: FloatingId, edge: ResizeEdge, clientX: number, clientY: number) => void;
  toggleFloatingIcons: (id: FloatingId) => void;
  closeFloating: (id: FloatingId) => void;
  raiseFloating: (id: FloatingId) => void;
  /** O clique que o navegador manda depois de um arraste: true uma vez (deve ser ignorado). */
  swallowClick: () => boolean;
  /** Os rótulos do Window com marca. */
  checks: ReadonlySet<string>;
  hideLabel: 'Hide Panels' | 'Show Panels';
  // Workspaces.
  workspaceItems: readonly WorkspaceMenuItem[];
  selectorLabel: string;
  currentWorkspace: string;
  userWorkspaces: readonly string[];
  pickWorkspace: (name: string) => void;
  resetWorkspace: () => void;
  saveWorkspaceAs: (name: string) => void;
  renameWorkspace: (from: string, to: string) => void;
  deleteWorkspace: (name: string) => void;
  checkNew: (typed: string) => NameCheck;
  checkRename: (from: string, typed: string) => NameCheck;
  /** Grava já o que está pendente (antes de fechar a janela). */
  saveNow: () => void;
}

type Session =
  | { kind: 'divider'; start: WorkspaceLayout; divider: Divider; x: number; y: number }
  | { kind: 'resize'; start: WorkspaceLayout; id: FloatingId; edge: ResizeEdge; x: number; y: number }
  | {
      kind: 'panel';
      start: WorkspaceLayout;
      source: DragSource;
      x: number;
      y: number;
      grab: { dx: number; dy: number };
      ownGroup: GroupId | null;
      started: boolean;
      cancelled: boolean;
      lifted: { layout: WorkspaceLayout; payload: DragPayload; zones: readonly DropZone[] } | null;
      origin: readonly [number, number];
      zone: DropZone | null;
    };

export function useWorkspaceLayout(): WorkspaceLayoutApi {
  const [state, setState] = useState<WorkspaceState>({ store: DEFAULT_WORKSPACE_STORE, layout: DEFAULT_WORKSPACE_LAYOUT });
  const [area, setArea] = useState<Size>({ w: 0, h: 0 });
  const [overlay, setOverlay] = useState<DragOverlay | null>(null);
  const areaNow = useRef<Size>(area);
  areaNow.current = area;
  const stateNow = useRef(state);
  stateNow.current = state;
  const areaEl = useRef<HTMLElement | null>(null);
  /** O arquivo já foi lido: antes disso o padrão vale e nada é gravado. */
  const loaded = useRef(false);
  const lastSaved = useRef<string | null>(null);
  const session = useRef<Session | null>(null);
  const swallow = useRef(false);
  const [dragVersion, setDragVersion] = useState(0);

  // Lê o arquivo uma vez; o layout lido ainda passa por fitWorkspace (de outra janela, de outro monitor).
  useEffect(() => {
    let alive = true;
    const read = window.host?.getWorkspaceLayout?.() ?? Promise.resolve(null);
    void read.then((text) => {
      if (!alive) return;
      const parsed = parseWorkspaceFile(text);
      lastSaved.current = serializeWorkspaceFile(parsed);
      loaded.current = true;
      setState({ store: parsed.store, layout: fitWorkspace(parsed.layout, areaNow.current) });
    });
    return () => {
      alive = false;
    };
  }, []);

  const observer = useRef<ResizeObserver | null>(null);
  const areaRef = useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    areaEl.current = el;
    if (!el) return;
    const measure = () => {
      const next = { w: el.clientWidth, h: el.clientHeight };
      if (next.w === areaNow.current.w && next.h === areaNow.current.h) return;
      areaNow.current = next;
      setArea(next);
      setState((s) => ({ ...s, layout: fitWorkspace(s.layout, next) }));
    };
    measure();
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  }, []);

  const text = useMemo(() => serializeWorkspaceFile(state), [state]);
  const flush = useCallback(() => {
    const t = serializeWorkspaceFile(stateNow.current);
    if (!loaded.current || session.current || t === lastSaved.current) return;
    lastSaved.current = t;
    window.host?.setWorkspaceLayout?.(t);
  }, []);
  useEffect(() => {
    if (!loaded.current || session.current || text === lastSaved.current) return;
    const timer = window.setTimeout(flush, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, dragVersion, flush]);

  /** Aplica um comando do core ao layout atual com a área medida. */
  const run = useCallback((command: (l: WorkspaceLayout, a: Size) => WorkspaceLayout) => {
    setState((s) => ({ ...s, layout: command(s.layout, areaNow.current) }));
  }, []);
  const setLayout = useCallback((layout: WorkspaceLayout) => setState((s) => ({ ...s, layout })), []);

  const boxes = useMemo(() => dockBoxes(state.layout, area), [state.layout, area]);
  const checks = useMemo(() => new Set<string>([...windowChecks(state.layout)].map((p) => PANEL_LABEL[p])), [state.layout]);

  // ---------- Arrastes (divisória, painel, borda do flutuante) ----------

  const toArea = (clientX: number, clientY: number): readonly [number, number] => {
    const r = areaEl.current?.getBoundingClientRect();
    return [clientX - (r?.left ?? 0), clientY - (r?.top ?? 0)];
  };

  const endSession = useCallback(() => {
    session.current = null;
    setOverlay(null);
    setDragVersion((v) => v + 1);
  }, []);

  /** Os centros (em x da tela) das outras abas do grupo, lidos do DOM. */
  const otherCenters = (group: GroupId, panel: PanelId): number[] =>
    [...document.querySelectorAll<HTMLElement>(`[data-group="${group}"] .panel-tab[data-panel]`)]
      .filter((el) => el.dataset.panel !== panel)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return r.left + r.width / 2;
      });
  const stripOf = (group: GroupId): DOMRect | null => document.querySelector<HTMLElement>(`[data-group="${group}"] .panel-tabs`)?.getBoundingClientRect() ?? null;

  const panelMove = (s: Extract<Session, { kind: 'panel' }>, clientX: number, clientY: number): void => {
    if (!s.started) {
      if (Math.hypot(clientX - s.x, clientY - s.y) < DRAG_THRESHOLD) return;
      s.started = true;
    }
    // Uma aba arrastada ao longo da própria faixa reordena ao vivo, sem fantasma.
    if (!s.lifted && s.source.kind === 'panel' && s.ownGroup) {
      const strip = stripOf(s.ownGroup);
      if (strip && clientY >= strip.top && clientY <= strip.bottom && clientX >= strip.left && clientX <= strip.right) {
        const index = tabReorderIndex(otherCenters(s.ownGroup, s.source.panel), clientX);
        setLayout(moveTab(s.start, s.ownGroup, s.source.panel, index));
        return;
      }
    }
    if (!s.lifted) {
      const l = liftSource(s.start, areaNow.current, s.source);
      s.lifted = { ...l, zones: dropZones(l.layout, areaNow.current) };
      setLayout(l.layout);
    }
    const p = toArea(clientX, clientY);
    const zone = dropTargetAt(s.lifted.zones, p);
    s.zone = zone;
    s.origin = floatingOrigin(s.source, s.lifted.payload, areaNow.current, p, s.grab);
    setOverlay({ ghost: ghostBox(s.source, s.lifted.payload, s.origin), highlight: zone?.highlight ?? null });
  };

  const onMove = useCallback(
    (e: PointerEvent) => {
      const s = session.current;
      if (!s) return;
      if (s.kind === 'divider') {
        const delta = s.divider.kind === 'strip' || s.divider.kind === 'groups' ? e.clientY - s.y : e.clientX - s.x;
        setLayout(dragDivider(s.start, areaNow.current, s.divider, delta));
      } else if (s.kind === 'resize') {
        setLayout(resizeFloating(s.start, areaNow.current, s.id, s.edge, e.clientX - s.x, e.clientY - s.y));
      } else if (!s.cancelled) {
        panelMove(s, e.clientX, e.clientY);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setLayout],
  );
  const onUp = useCallback(
    (e: PointerEvent) => {
      const s = session.current;
      if (!s) return;
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('keydown', onKey, true);
      if (s.kind === 'panel') {
        if (s.started) swallow.current = true;
        window.setTimeout(() => (swallow.current = false), 0);
        if (!s.cancelled && s.lifted) {
          const target = s.zone?.target ?? null;
          setLayout(fitWorkspace(dropAt(s.lifted.layout, areaNow.current, s.lifted.payload, target, s.origin), areaNow.current));
        }
      } else if (s.kind === 'resize') {
        void e;
      }
      endSession();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setLayout, endSession, onMove],
  );
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const s = session.current;
      if (e.key !== 'Escape' || !s || s.kind !== 'panel' || s.cancelled) return;
      // Esc com o botão apertado: o fantasma some, o layout do aperto volta e soltar depois não muda nada.
      e.stopPropagation();
      e.preventDefault();
      s.cancelled = true;
      s.lifted = null;
      setLayout(s.start);
      setOverlay(null);
    },
    [setLayout],
  );
  const begin = (s: Session) => {
    session.current = s;
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('keydown', onKey, true);
  };

  return {
    layout: state.layout,
    state,
    boxes,
    overlay,
    areaRef,
    windowCommand: (panel) => run((l, a) => windowPanelCommand(l, a, panel)),
    showInFront: (panel) => run((l, a) => showPanelInFront(l, a, panel)),
    hidePanels: () => run((l, a) => toggleHidePanels(l, a)),
    closePanel: (panel) => run((l, a) => closePanel(l, a, panel)),
    closeGroup: (group) => run((l, a) => closeGroup(l, a, group)),
    clickTab: (group, panel, detail) => run((l, a) => clickTab(l, a, group, panel, detail)),
    clickStrip: (group, detail) => run((l, a) => clickTabStrip(l, a, group, detail)),
    toggleIcons: (column) => run((l) => toggleColumnIcons(l, column)),
    clickIcon: (panel) => run((l) => clickIcon(l, panel)),
    closeFlyout: () => run((l) => closeFlyout(l)),
    openLibraryPanel: (kind) => {
      const id = nextLibraryPanelId(stateNow.current.layout, kind);
      run((l, a) => openLibraryWindow(l, a, id, kind === 'extra' ? NEW_LIBRARY_PANEL_PLACE : EXTERNAL_LIBRARY_PLACE));
      return id;
    },
    pruneLibraryPanels: (drop) => {
      const out = pruneLibraryPanels(stateNow.current.layout, drop);
      if (out.layout !== stateNow.current.layout) {
        stateNow.current = { ...stateNow.current, layout: out.layout };
        setState((s) => ({ ...s, layout: pruneLibraryPanels(s.layout, drop).layout }));
      }
      return out.removed;
    },
    dragStart: (divider, x, y) => {
      // A divisória é arrastada com o ponteiro capturado pelo próprio elemento (DockArea): só guarda o aperto.
      session.current = { kind: 'divider', start: stateNow.current.layout, divider, x, y };
    },
    dragMove: (x, y) => {
      const s = session.current;
      if (!s || s.kind !== 'divider') return;
      const delta = s.divider.kind === 'strip' || s.divider.kind === 'groups' ? y - s.y : x - s.x;
      setLayout(dragDivider(s.start, areaNow.current, s.divider, delta));
    },
    dragEnd: () => {
      if (session.current?.kind === 'divider') endSession();
    },
    startDrag: (source, x, y, grab, ownGroup) => {
      begin({ kind: 'panel', start: stateNow.current.layout, source, x, y, grab, ownGroup, started: false, cancelled: false, lifted: null, origin: [0, 0], zone: null });
    },
    startResize: (id, edge, x, y) => {
      begin({ kind: 'resize', start: stateNow.current.layout, id, edge, x, y });
    },
    toggleFloatingIcons: (id) => run((l) => toggleFloatingIcons(l, id)),
    closeFloating: (id) => run((l) => closeFloating(l, id)),
    raiseFloating: (id) => run((l) => raiseFloating(l, id)),
    swallowClick: () => {
      const v = swallow.current;
      swallow.current = false;
      return v;
    },
    checks,
    hideLabel: hidePanelsLabel(state.layout),
    workspaceItems: workspaceMenu(state.store),
    selectorLabel: selectorLabel(state.store),
    currentWorkspace: state.store.current,
    userWorkspaces: userWorkspaceNames(state.store),
    pickWorkspace: (name) => setState((s) => switchWorkspace(s, areaNow.current, name)),
    resetWorkspace: () => setState((s) => resetWorkspace(s, areaNow.current)),
    saveWorkspaceAs: (name) => setState((s) => saveWorkspaceAs(s, name)),
    renameWorkspace: (from, to) => setState((s) => renameWorkspace(s, from, to)),
    deleteWorkspace: (name) => setState((s) => deleteWorkspace(s, areaNow.current, name)),
    checkNew: (typed) => checkNewWorkspaceName(stateNow.current.store, typed),
    checkRename: (from, typed) => checkRenameWorkspace(stateNow.current.store, from, typed),
    saveNow: flush,
  };
}

const PANEL_LABEL: Record<WindowPanelId, string> = {
  timeline: 'Timeline',
  tools: 'Tools',
  properties: 'Properties',
  library: 'Library',
  align: 'Align',
  color: 'Color',
  info: 'Info',
  swatches: 'Swatches',
  transform: 'Transform',
  history: 'History',
  scene: 'Scene',
};
