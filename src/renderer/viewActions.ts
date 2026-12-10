// A fiação do View com o App: guarda o zoom e o modo Fit in Window (ZoomState), o Hide Edges e o último Preview Mode (preferência do programa),
// e executa os ViewCommand pelo StageApi (medir a vista, conta do core, pôr o quadro). Nenhuma regra mora aqui: o que cada comando faz está em
// é testado em core/view.test.ts. Nenhum comando de vista grava passo de Desfazer nem marca o "*".
// Precedente: alignActions.ts.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { Doc, PreviewMode } from '../core/document';
import { frameContentBox } from '../core/exportImage';
import type { Box } from '../core/geometry';
import { findSymbol } from '../core/symbol';
import type { SymbolLevel } from '../core/symbolEdit';
import type { ToolId } from '../core/tools';
import {
  DEFAULT_PREVIEW_MODE,
  INITIAL_ZOOM_STATE,
  PREVIEW_MODE_ITEMS,
  hideEdgesAfterPress,
  hideEdgesAfterSelectAll,
  parseViewPrefs,
  parseZoomInput,
  pasteboardOn,
  runViewCommand,
  serializeViewPrefs,
  setPasteboard,
  setPreviewMode,
  showAllSource,
  type ViewCommand,
  type ViewFrame,
  type ViewTargets,
  type ZoomState,
} from '../core/view';
import type { StageApi } from './components/StageArea';

interface Args {
  stageApi: MutableRefObject<StageApi | null>;
  /** A vista das ferramentas (a Timeline do símbolo aberto no lugar da cena): o Pasteboard e o Preview Mode são do documento. */
  doc: Doc;
  levels: readonly SymbolLevel[];
  currentFrame: number;
  /** O documento como o Save o grava (a seleção levantada fundida, a edição de grupo desfeita): o Show All olha todo o conteúdo. Só é chamado no comando. */
  savedDoc: () => Doc;
  /** A caixa da seleção (sem traço) nas coordenadas do palco; null sem seleção. */
  selectionBox: () => Box | null;
  /** Escreve no documento (pela lente do símbolo) sem passo de Desfazer nem "*". */
  setDoc: (change: (d: Doc) => Doc) => void;
  /** O último Preview Mode escolhido chegou do arquivo da pasta de dados (o documento ainda intocado o adota). */
  onPrefsLoaded?: (mode: PreviewMode) => void;
}

/** A vista de um documento que não está na frente (zoom, rolagem e Hide Edges): volta como estava ao trazer o documento de volta. */
export interface StageViewSlice {
  readonly state: ZoomState;
  readonly frame: ViewFrame | null;
  readonly hideEdges: boolean;
}

export interface StageView {
  state: ZoomState;
  /** state.zoom: o resto do App continua lendo um número. */
  zoom: number;
  hideEdges: boolean;
  /** O último Preview Mode escolhido: o documento novo começa com ele. */
  previewPref: PreviewMode;
  run: (cmd: ViewCommand) => void;
  /** Os rótulos de View > Magnification, Preview Mode, Zoom In/Out, Pasteboard e Hide Edges; true = tratou. */
  runLabel: (label: string) => boolean;
  /** Um item da lista de zoom da barra de edição, e o texto digitado nela. */
  choose: (item: string) => void;
  typed: (text: string) => void;
  stagePress: (press: { tool: ToolId; hadSelection: boolean; shift: boolean }) => void;
  selectAll: (hadSelection: boolean) => void;
  /** A vista de agora (zoom, rolagem, Hide Edges) para guardar com o documento que sai da frente. */
  stash: () => StageViewSlice;
  /** Arma a vista de um documento que volta (null = documento novo: centrado a 100%, Hide Edges desligado); o 'reset' do centerKey novo a aplica no lugar de centrar. */
  restore: (slice: StageViewSlice | null) => void;
  /** O documento novo começa com o último Preview Mode escolhido. */
  newDocument: (doc: Doc) => Doc;
}

const PERCENT_ITEM = /^(\d+)%$/;

export function useStageView(args: Args): StageView {
  const [state, setState] = useState<ZoomState>(INITIAL_ZOOM_STATE);
  const stateRef = useRef(state);
  const [hideEdges, setHideEdges] = useState(false);
  const [previewPref, setPreviewPref] = useState<PreviewMode>(DEFAULT_PREVIEW_MODE);
  const prefRef = useRef(previewPref);
  // A vista do documento que voltou, até o 'reset' do centerKey novo chegar (ele a põe no lugar de centrar).
  const armed = useRef<StageViewSlice | null>(null);
  const hideRef = useRef(hideEdges);
  hideRef.current = hideEdges;
  // O gesto que chega depois do evento que o criou (o layout effect do palco, um atalho) lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;

  // O último Preview Mode escolhido vem do arquivo da pasta de dados (Anti-Alias Text sem ele).
  useEffect(() => {
    let alive = true;
    void window.host?.getViewPrefs?.().then((text) => {
      if (!alive) return;
      prefRef.current = parseViewPrefs(text).previewMode;
      setPreviewPref(prefRef.current);
      latest.current.onPrefsLoaded?.(prefRef.current);
    });
    return () => {
      alive = false;
    };
  }, []);

  /** O que o comando olha além da vista, tudo nas coordenadas do palco. O Show All só monta a caixa quando é pedido. */
  const targetsFor = (cmd: ViewCommand): ViewTargets => {
    const { levels, currentFrame, savedDoc, selectionBox } = latest.current;
    const source = showAllSource(levels);
    const isolated = source.symbolId === null ? null : source.offset;
    let content: Box | null = null;
    if (cmd.kind === 'showAll') {
      const full = savedDoc();
      const timeline = source.symbolId === null ? full.timelines[0] : findSymbol(full, source.symbolId)?.timeline;
      const box = timeline ? frameContentBox(timeline, currentFrame, full.library ?? []) : null;
      content = box ? { minX: box.minX + source.offset[0], minY: box.minY + source.offset[1], maxX: box.maxX + source.offset[0], maxY: box.maxY + source.offset[1] } : null;
    }
    return { selection: cmd.kind === 'zoomIn' || cmd.kind === 'zoomOut' || cmd.kind === 'percent' ? selectionBox() : null, content, isolated };
  };

  const run = (cmd: ViewCommand): void => {
    const { stageApi, setDoc } = latest.current;
    const api = stageApi.current;
    const measured = api?.measure();
    if (!api || !measured) return;
    if (cmd.kind === 'reset' && armed.current) {
      const slice = armed.current;
      armed.current = null;
      if (slice.frame) {
        api.setFrame(slice.frame);
        return;
      }
    }
    const result = runViewCommand(measured.space, stateRef.current, measured.frame, cmd, targetsFor(cmd));
    stateRef.current = result.state;
    setState(result.state);
    api.setFrame(result.frame);
    // O Pasteboard é do documento (vai no arquivo); sem passo de Desfazer nem "*".
    if (result.space.pasteboard !== measured.space.pasteboard) setDoc((d) => setPasteboard(d, result.space.pasteboard));
  };

  const choosePreview = (mode: PreviewMode): void => {
    latest.current.setDoc((d) => setPreviewMode(d, mode));
    // Também é o modo do próximo documento novo (preferência do programa, em userData/view.json).
    prefRef.current = mode;
    setPreviewPref(mode);
    window.host?.setViewPrefs?.(serializeViewPrefs({ previewMode: mode }));
  };

  const runLabel = (label: string): boolean => {
    if (label === 'Zoom In' || label === 'Zoom Out') run({ kind: label === 'Zoom In' ? 'zoomIn' : 'zoomOut' });
    else if (label === 'Fit in Window') run({ kind: 'fitInWindow', from: 'menu' });
    else if (label === 'Show Frame') run({ kind: 'showFrame', from: 'menu' });
    else if (label === 'Show All') run({ kind: 'showAll', from: 'menu' });
    else if (PERCENT_ITEM.test(label)) run({ kind: 'percent', zoom: Number(label.slice(0, -1)), from: 'menu' });
    else if (label === 'Pasteboard') run({ kind: 'pasteboard', on: !pasteboardOn(latest.current.doc) });
    else if (label === 'Hide Edges') setHideEdges((on) => !on);
    else {
      const item = PREVIEW_MODE_ITEMS.find((i) => i.label === label);
      if (!item) return false;
      choosePreview(item.mode);
    }
    return true;
  };

  const choose = (item: string): void => {
    if (item === 'Fit in Window') run({ kind: 'fitInWindow', from: 'list' });
    else if (item === 'Show Frame') run({ kind: 'showFrame', from: 'list' });
    else if (item === 'Show All') run({ kind: 'showAll', from: 'list' });
    else if (PERCENT_ITEM.test(item)) run({ kind: 'percent', zoom: Number(item.slice(0, -1)), from: 'list' });
  };

  const typed = (text: string): void => {
    const zoom = parseZoomInput(text);
    if (zoom !== null) run({ kind: 'percent', zoom, from: 'typed' });
  };

  return {
    state,
    zoom: state.zoom,
    hideEdges,
    previewPref,
    run,
    runLabel,
    choose,
    typed,
    stagePress: (press) => setHideEdges((on) => hideEdgesAfterPress(on, press)),
    selectAll: (hadSelection) => setHideEdges((on) => hideEdgesAfterSelectAll(on, hadSelection)),
    stash: () => ({ state: stateRef.current, frame: latest.current.stageApi.current?.measure()?.frame ?? null, hideEdges: hideRef.current }),
    restore: (slice) => {
      armed.current = slice;
      const next = slice?.state ?? INITIAL_ZOOM_STATE;
      stateRef.current = next;
      setState(next);
      setHideEdges(slice?.hideEdges ?? false);
    },
    newDocument: (doc) => setPreviewMode(doc, prefRef.current),
  };
}
