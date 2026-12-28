import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { documentHasVideo } from '../../core/embeddedVideo';
import { UnavailableContext } from '../unavailableContext';
import { PopupMenu } from './PopupMenu';
import { FrameRateHotText } from './FrameRateHotText';
import { HotText } from './HotText';
import { TimelineThumbnail } from './TimelineThumbnail';
import { formatTimelineFps, formatElapsed } from '../../core/documentProperties';
import { timelineFrameCount, type Doc, type Layer, type MediaItem, type SoundItem } from '../../core/document';
import { SOUND_STOP_MARK, layerSoundWaves, soundWavePeaks, waveColumnHeight, type SoundWaveRun } from '../../core/frameSound';
import { frameContextMenu, frameMenuEnabled, type FrameMenuItem } from '../../core/frameClipboard';
import { cellSelected, rowMarks, type Cell, type CellSelection, type FramesDrop, type RowMarks } from '../../core/frames';
import {
  LAYER_MENU,
  columnOn,
  dropIndicator,
  isFolder,
  isGuide,
  isMask,
  isMasked,
  isMotionGuide,
  layerBlocksDrawing,
  layerDepth,
  layerDrop,
  layerMenuChecked,
  layerMenuEnabled,
  groupLinkBelow,
  visibleRows,
  type ColumnModifier,
  type DropHover,
  type InsertType,
  type LayerClickModifier,
  type LayerColumn,
  type LayerDrop,
  type LayerMenuItem,
  type LayerSelection,
} from '../../core/layers';
import { ONION_MENU, onionMarkerAt, onionMenuChecked, onionRuler, type OnionAction, type OnionMarker, type OnionMenuItem, type OnionSkin, type OnionState } from '../../core/onion';
import { Icon } from '../icons';
import { PanelBody } from './PanelBody';
import { rulerMarks } from '../../core/button';
import type { SymbolType } from '../../core/document';
import type { FrameAction } from '../frameActions';
import { resizeHandleAt } from '../../core/resizeSpan';
import { PANEL_MENUS } from '../menus';
import { BAR_DRAG_DEAD_PX, formatTimeField, parseFrameField, parseTimeField, scrubFrameField, scrubTimeField } from '../../core/timelineBar';
import {
  centerFrameFirst,
  clampLayerColumn,
  frameCellWidth,
  isPreviewSize,
  previewKeyframes,
  timelineGridFrames,
  timelineMenuMarks,
  timelineRowPx,
  type TimelineView,
} from '../../core/timelineView';

/** Largura e altura de uma célula de quadro, em pixels (tamanho "Normal" da timeline). */
export const FRAME_W = 8;
/** Recuo de cada nível de pasta, em px. */
const INDENT_PX = 16;
/** Recuo da célula do nome no nível 0, em px (o paddingLeft de `.layer-name-cell`). */
const NAME_PAD_PX = 6;
/** Do começo do recuo até a caixa do ícone: triângulo (12 px) + espaço (4 px), como em `.layer-triangle` e `.layer-name-cell` no CSS. */
const ICON_OFFSET_PX = 16;
/** O circulinho do indicador de arraste fica uns 3 px antes do desenho do ícone, que começa 2 px dentro da caixa de 12 px. */
const DROP_DOT_X_PX = NAME_PAD_PX + ICON_OFFSET_PX - 1;
/** Quanto o mouse precisa andar para um aperto no nome virar arraste, em px. */
const DRAG_PX = 3;

/** O que a Timeline pede ao App: só o gesto, nenhuma regra (a regra é de core/layers.ts). */
export type TimelineAction =
  | { kind: 'select'; index: number; modifier: LayerClickModifier } // aperto no nome (também o botão direito, antes do menu): as células passam a ser os quadros da linha
  | { kind: 'rename'; index: number; name: string } // Enter ou blur do campo; Esc não chama
  | { kind: 'expand'; folder: number; nested: boolean } // triângulo (nested = Alt)
  | { kind: 'column'; column: LayerColumn; index: number; modifier: ColumnModifier }
  | { kind: 'columnDrag'; column: LayerColumn; index: number; on: boolean } // o mouse entrou noutra linha com o botão apertado
  | { kind: 'header'; column: LayerColumn }
  | { kind: 'move'; dragged: number; hover: DropHover; level: number } // soltou um arraste de linha (passou de 3 px); level = o nível que o x do mouse alcança
  | { kind: 'insert'; type: InsertType }
  | { kind: 'delete' }
  | { kind: 'properties'; index: number } // duplo clique no ícone (o 1º clique já selecionou)
  | { kind: 'menu'; index: number; item: LayerMenuItem };

interface Props {
  /** A altura da doca (a do layout); o palette tem 20 a menos, o corpo 37 e a área das linhas 62. */
  height?: number;
  /** O documento de verdade (não o focado): a Timeline mostra as marcas reais das camadas. */
  doc: Doc;
  layers: LayerSelection;
  currentFrame: number;
  /** As células selecionadas: a grade as desenha em azul. */
  cells: CellSelection | null;
  /** Tocando: a grade não desenha as células selecionadas (elas continuam selecionadas e voltam ao parar). */
  playing: boolean;
  /** Os gestos da grade de quadros e da régua (regras em core/frames.ts e core/playback.ts). */
  onFrameAction: (action: FrameAction) => void;
  /** Há quadros copiados: o Paste Frames do menu da célula habilita. */
  hasClipboard: boolean;
  onAction: (action: TimelineAction) => void;
  /** Onion skin: o estado da sessão (botões, menu Modify Onion Markers, faixa e marcadores da régua). */
  onion: OnionState;
  /** Os gestos do onion (a regra é de core/onion.ts, applyOnionAction). */
  onOnionAction: (action: OnionAction) => void;
  /** O fps da barra é texto clicável e arrastável (Enter e arraste), como o do Properties do documento. */
  onFrameRate?: (fps: number) => void;
  onScrubFrameRate?: (phase: 'begin' | 'move' | 'end', fps: number) => void;
  /** O tipo do símbolo editado (null na cena): o Button tem a régua Up, Over, Down e Hit e as células largas. */
  symbolType: SymbolType | null;
  /** O tamanho dos quadros e o Tinted Frames (do programa), o Short (do documento) e a largura da coluna das camadas (a alça da barra de baixo). */
  view: TimelineView;
  short: boolean;
  layerColumnPx: number;
  onLayerColumn: (px: number, phase: 'move' | 'end') => void;
  /** Um item do menu do painel (Tiny a Large, Preview, Short, Tinted Frames). */
  onTimelineMenu: (label: string) => void;
  /** O quadro e o tempo da barra de baixo: ir ao quadro (índice a partir de 0) como o clique da régua. */
  onGoToFrame: (frame: number) => void;
  /** Sem documento (noDocumentPanel 'empty'): a Timeline fica no lugar, sem camadas, com "-" no quadro, no fps e no tempo; o App passa um `doc` sem camadas. */
  noDocument?: boolean;
}

/** Altura do cabeçalho (olho, cadeado, contorno e régua) com a linha de baixo, da área de linhas (135 = 7 linhas e meia) e da barra de baixo: o palette de 177 px do original. */
const HEADER_PX = 25;
const BAR_PX = 17;
/** A largura da rolagem vertical. A da coluna de camadas (com a divisória de 1 px) é a preferência `layerColumnPx` (176 de fábrica, a alça da barra de baixo muda). */
const VSCROLL_PX = 13;

/** A largura (clientWidth) do elemento, acompanhando o redimensionamento: as caixas desenhadas dentro dele (`data-layout-parts`) dependem dela. */
function useClientWidth(ref: { current: HTMLElement | null }): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

function frameFromMouse(e: MouseEvent<HTMLElement>, fw: number, grid: number): number {
  const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
  return Math.max(0, Math.min(grid - 1, Math.floor(x / fw)));
}

const NO_MEDIA: readonly MediaItem[] = [];

/** Os picos de cada onda, por item (imutável), passada e colunas: o redesenho da Timeline não refaz a conta. */
const wavePeaks = new WeakMap<SoundItem, Map<string, Float32Array>>();
function peaksOf(item: SoundItem, passPx: number, columns: number, from: number, to: number): Float32Array {
  let byKey = wavePeaks.get(item);
  if (!byKey) wavePeaks.set(item, (byKey = new Map()));
  const key = `${passPx}|${columns}|${from}|${to}`;
  let peaks = byKey.get(key);
  if (!peaks) {
    if (byKey.size > 24) byKey.clear();
    byKey.set(key, (peaks = soundWavePeaks(item, passPx, columns, from, to)));
  }
  return peaks;
}

/**
 * A onda de um trecho (layerSoundWaves, core) como colunas de 1 px de um svg: da borda esquerda da célula do keyframe, com a altura de cada coluna de
 * waveColumnHeight, centrada na altura da linha. As células selecionadas redesenham a onda numa cor mais escura (recorte por faixa). Stop é só um quadrado.
 */
function SoundWave({ run, layer, media, marks, height, fw }: { run: SoundWaveRun; layer: Layer; media: readonly MediaItem[]; marks: RowMarks; height: number; fw: number }) {
  const left = run.frame * fw;
  if (run.stop) {
    const m = SOUND_STOP_MARK;
    return (
      <svg className="sound-wave" data-sound-wave="stop" style={{ left: left + m.left, width: m.width, height }} width={m.width} height={height}>
        <rect className="wave-fill" x={0} y={Math.floor((height - m.height) / 2)} width={m.width} height={m.height} />
      </svg>
    );
  }
  const item = media.find((x): x is SoundItem => x.kind === 'sound' && x.id === run.mediaId);
  if (!item) return null;
  const width = run.frames * fw;
  const columns = Math.ceil(width);
  const peaks = peaksOf(item, run.passFrames * fw, columns, run.from, run.to);
  let d = '';
  for (let c = 0; c < columns; c++) {
    const h = waveColumnHeight(peaks[c]!, height - 1);
    d += `M${c} ${Math.floor((height - h) / 2)}v${h}h1v-${h}z`;
  }
  const clips = marks.selected.flatMap((s) => {
    const from = Math.max(s.start, run.frame) * fw - left;
    const to = Math.min(s.end, run.frame + run.frames) * fw - left;
    return to > from ? [{ from, to }] : [];
  });
  const clipId = `wave-clip-${layer.id}-${run.frame}`;
  return (
    <svg className="sound-wave" data-sound-wave="" style={{ left, width, height }} width={width} height={height}>
      <path className="wave-fill" d={d} />
      {clips.length > 0 && (
        <>
          <clipPath id={clipId}>
            {clips.map((c) => (
              <rect key={c.from} x={c.from} y={0} width={c.to - c.from} height={height} />
            ))}
          </clipPath>
          <path className="wave-fill-selected" d={d} clipPath={`url(#${clipId})`} />
        </>
      )}
    </svg>
  );
}

/**
 * O que a grade desenha numa linha (rowMarks, core): cada trecho numa faixa sem divisões (cinza com conteúdo, clara no vazio), o azul das células
 * selecionadas, as linhas pretas que fecham os trechos e correm embaixo, o retângulo do último quadro de um trecho de 2+ e a bolinha do keyframe.
 */
function FrameMarks({ layer, marks, height, fw, thumbnails, media, fps }: { layer: Layer; marks: RowMarks; height: number; fw: number; thumbnails: ReactNode; media: readonly MediaItem[]; fps: number }) {
  const waves = useMemo(() => layerSoundWaves(layer, media, fps), [layer, media, fps]);
  return (
    <>
      {marks.spans.map((sp, i) => (
        <div
          key={`span${sp.start}`}
          className={`frame-span${layer.keyframes[i]?.tween === 'classic' ? ' classic-tween' : layer.keyframes[i]?.tween === 'shape' ? ' shape-tween' : ''}${sp.blank ? ' empty' : ''}`}
          style={{ left: sp.start * fw, width: (sp.end - sp.start) * fw }}
        />
      ))}
      {/* o tween (Shape ou Classic) que funciona tem a seta (linha de 1 px no meio da altura, ">" depois da bolinha e a ponta no último quadro); o quebrado, pontos de 2x2 a cada 6 px. */}
      {marks.spans.map((sp) =>
        sp.tween === 'shape' || sp.tween === 'classic' ? (
          <div key={`arrow${sp.start}`} className={`tween-arrow ${sp.tween}`} style={{ left: sp.start * fw + 1, width: (sp.end - sp.start) * fw - 3, top: Math.floor(height / 2) }} />
        ) : sp.tween === 'broken' ? (
          <div key={`dots${sp.start}`} className="tween-dots" style={{ left: sp.start * fw + 3, width: (sp.end - sp.start) * fw - 4, top: Math.floor(height / 2) }} />
        ) : null,
      )}
      {marks.selected.map((sel) => (
        <div key={`sel${sel.start}${sel.beyond}`} className={`frame-sel${sel.beyond ? ' beyond' : ''}`} style={{ left: sel.start * fw, width: (sel.end - sel.start) * fw }} />
      ))}
      {thumbnails}
      {waves.map((w) => (
        <SoundWave key={`wave${w.frame}`} run={w} layer={layer} media={media} marks={marks} height={height} fw={fw} />
      ))}
      {marks.spans.map((sp) => (
        <div key={`line${sp.start}`} className="frame-line" style={{ left: sp.end * fw - 1 }} />
      ))}
      {marks.length > 0 && <div className="frame-floor" style={{ width: marks.length * fw }} />}
      {marks.ends.map((frame) => (
        <span key={`end${frame}`} className="frame-end" style={{ left: frame * fw + Math.floor((fw - 5) / 2), top: height - 12 }} />
      ))}
      {marks.keys.map((k) => (
        <span key={`key${k.frame}`} className={`keyframe-dot${k.filled ? ' filled' : ''}${k.selected ? ' selected' : ''}`} style={{ left: k.frame * fw + Math.floor((fw - 6) / 2), top: height - 9 }} />
      ))}
      {marks.labels.map((l) => (
        <div key={`label${l.frame}`} className="frame-label" data-label-type={l.type} style={{ left: l.frame * fw, width: (l.end - l.frame) * fw }}>
          {l.type === 'name' ? Icon.labelName10 : l.type === 'comment' ? Icon.labelComment10 : Icon.labelAnchor10}
          <span className="frame-label-text">{l.name}</span>
        </div>
      ))}
    </>
  );
}

/** O campo de renomear no lugar do nome: Enter e perder o foco confirmam, Esc cancela (o original aceita nome vazio). */
function RenameField({ name, onDone }: { name: string; onDone: (value: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  // Esc desmonta o campo e o navegador pode soltar um blur depois: só vale o primeiro fim.
  const finished = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(value);
  };
  return (
    <input
      ref={ref}
      className="layer-rename"
      defaultValue={name}
      aria-label="Layer name"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(null);
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

/** O menu de contexto da linha: os itens do original, os que não valem desabilitados (layerMenuEnabled). O menu tem uns 440 px de altura. */
function LayerContextMenu({ at, enabled, checked, onPick, onClose }: { at: { x: number; y: number }; enabled: ReadonlySet<LayerMenuItem>; checked: ReadonlySet<LayerMenuItem>; onPick: (item: LayerMenuItem) => void; onClose: () => void }) {
  return <PopupMenu at={at} className="layer-menu" items={LAYER_MENU} enabled={enabled} checked={checked} size={{ w: 250, h: 450 }} onPick={onPick} onClose={onClose} />;
}

/** Painel Timeline: lista de camadas e pastas à esquerda, grade de quadros à direita, controles embaixo. */
export function TimelinePanel({ height = 197, doc, layers, currentFrame, cells, playing, onFrameAction, hasClipboard, onAction, onion, onOnionAction, onFrameRate, onScrubFrameRate, symbolType, view, short, layerColumnPx, onLayerColumn, onTimelineMenu, onGoToFrame, noDocument = false }: Props) {
  const unavailable = useContext(UnavailableContext);
  // As células da Timeline de um símbolo Button são largas (36 px) e a régua mostra Up, Over, Down e Hit nas quatro primeiras.
  // A largura da célula e a altura da linha vêm do menu do painel (Tiny a Large, Preview, Short).
  const rowsView = height - 62;
  const fw = frameCellWidth(view.size, symbolType);
  const rowBase = timelineRowPx(view.size, short);
  const rowPx = (layer: Layer) => (rowBase * layer.height) / 100;
  const previewSize = isPreviewSize(view.size);
  // Os ícones da coluna das camadas são desenhados em 12 px; na Timeline Short (linhas de 14 px) o desenho é o de 10 px.
  const compact = short && !previewSize;
  const timeline = doc.timelines[0]!;
  const frameCount = timelineFrameCount(timeline);
  /** O que a régua mostra do onion (faixa e marcadores); nada tocando. */
  const shown = onionRuler(onion, playing, currentFrame, frameCount);
  const [onionMenu, setOnionMenu] = useState<{ x: number; y: number } | null>(null);
  /** O marcador agarrado na régua: o onion do aperto e o último quadro enviado (o primeiro movimento manda mesmo no quadro do aperto). */
  const markerDrag = useRef<{ marker: OnionMarker; base: OnionSkin; last: number | null } | null>(null);
  const rows = visibleRows(timeline);
  /** O primeiro quadro da vista depois do Center Frame (a grade se estende até ele) e o pedido de rolar até lá. */
  const [gridFirst, setGridFirst] = useState(0);
  const [centerRequest, setCenterRequest] = useState<{ first: number; n: number } | null>(null);
  const firstShown = useRef(0);
  const elapsed = formatElapsed(currentFrame, doc.frameRate);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [menu, setMenu] = useState<{ index: number; x: number; y: number } | null>(null);
  /** O menu de contexto da célula: onde abriu; os itens habilitam pela seleção que o clique deixou. */
  const [cellMenu, setCellMenu] = useState<{ x: number; y: number } | null>(null);
  /** Onde a linha arrastada cai (a linha preta); null fora de um arraste. */
  const [drop, setDrop] = useState<LayerDrop | null>(null);
  const layerRowsRef = useRef<HTMLDivElement>(null);
  const frameRowsRef = useRef<HTMLDivElement>(null);
  /** As rolagens desenhadas da vertical e da horizontal: ficam em sincronia com as linhas e a grade, que não mostram a barra nativa. */
  const vscrollRef = useRef<HTMLDivElement>(null);
  const hscrollRef = useRef<HTMLDivElement>(null);
  const frameScrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = useClientWidth(bodyRef);
  /** A área dos quadros: o corpo menos a coluna das camadas e a rolagem vertical. */
  const areaPx = Math.max(0, bodyWidth - layerColumnPx - VSCROLL_PX);
  /** Quantos quadros a grade desenha (240 de sempre; o Center Frame e a vista rolada podem pedir mais). */
  const gridFrames = timelineGridFrames(frameCount, gridFirst, areaPx, fw);
  const ruler = rulerMarks(symbolType, frameCount, gridFrames);
  const drag = useRef<{ index: number; startX: number; startY: number; moved: boolean; deferred: boolean } | null>(null);
  /** O gesto na grade de quadros: selecionar arrastando, ou arrastar a seleção (começa ao passar de 3 px; soltar sem sair da célula é um clique nela). */
  const frameGesture = useRef<{ kind: 'select' | 'move' | 'resize'; from: Cell; last: Cell; startX: number; startY: number; moved: boolean } | null>(null);
  /** A prévia do arraste da seleção: o deslocamento em quadros e em linhas visíveis; null fora de um arraste. */
  const [preview, setPreview] = useState<{ frames: number; rows: number } | null>(null);
  const columnDrag = useRef<{ column: LayerColumn; row: number; on: boolean } | null>(null);
  /** O arraste da régua: o último quadro do mouse com o botão apertado; null fora dele. */
  const rulerDrag = useRef<number | null>(null);
  // O Shift apertado ou solto no meio do arraste vale na hora, sem o mouse andar.
  const unwatchShift = useRef<(() => void) | null>(null);
  const frameActionRef = useRef(onFrameAction);
  frameActionRef.current = onFrameAction;
  const watchShift = () => {
    unwatchShift.current?.();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && !e.repeat) frameActionRef.current({ kind: 'rulerShift', shift: e.type === 'keydown' });
    };
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    unwatchShift.current = () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      unwatchShift.current = null;
    };
  };
  useEffect(() => () => unwatchShift.current?.(), []);
  /** O cursor sobre a grade com o Ctrl apertado e o botão solto: seta dupla com barra no fim de um trecho, seta dupla no keyframe (resizeHandleAt). */
  const [resizeCursor, setResizeCursor] = useState<'end' | 'start' | null>(null);
  /** O arraste do quadro e do tempo da barra de baixo (o quadro de partida) e o da alça. */
  const barScrub = useRef(0);
  const gripDrag = useRef<{ x: number; px: number; last: number } | null>(null);

  // Center Frame: rola a vista até o quadro atual ficar na coluna do pixel do meio (a conta é do core).
  const centerFrame = () => {
    const el = frameScrollRef.current;
    if (!el) return;
    const first = centerFrameFirst(currentFrame, el.clientWidth, fw);
    setGridFirst(first);
    setCenterRequest((r) => ({ first, n: (r?.n ?? 0) + 1 }));
  };
  useLayoutEffect(() => {
    if (centerRequest && frameScrollRef.current) frameScrollRef.current.scrollLeft = centerRequest.first * fw;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerRequest]);
  // Ao trocar o tamanho dos quadros o primeiro quadro visível fica o mesmo.
  useLayoutEffect(() => {
    if (frameScrollRef.current) frameScrollRef.current.scrollLeft = firstShown.current * fw;
  }, [fw]);

  /** O nível que o x do mouse alcança na lista (0 = antes do circulinho do nível 1): escolhe mascarada ou comum no fim de um grupo de máscara. */
  const levelAt = (clientX: number): number => {
    const left = layerRowsRef.current!.getBoundingClientRect().left;
    return Math.max(0, Math.floor((clientX - left - DROP_DOT_X_PX) / INDENT_PX));
  };
  /** O ponto do mouse (altura de tela) sobre a lista: a linha visível e a fração dela, ou o vazio embaixo de tudo. */
  const hoverAt = (clientY: number): DropHover => {
    const box = layerRowsRef.current!;
    const y = clientY - box.getBoundingClientRect().top + box.scrollTop;
    if (y < 0) return { row: 0, fraction: 0 };
    let top = 0;
    for (let r = 0; r < rows.length; r++) {
      const h = rowPx(timeline.layers[rows[r]!]!);
      if (y < top + h) return { row: r, fraction: (y - top) / h };
      top += h;
    }
    return 'below';
  };

  // ---- Grade de quadros: selecionar, arrastar a seleção, duplo clique ----
  /** A célula sob o ponteiro (a linha visível e o quadro); 'below' = o vazio embaixo das linhas. */
  const cellAt = (e: { clientX: number; clientY: number }): Cell | 'below' => {
    const hover = hoverAt(e.clientY);
    if (hover === 'below') return 'below';
    const left = frameRowsRef.current!.getBoundingClientRect().left;
    return { layer: rows[hover.row]!, frame: Math.max(0, Math.min(gridFrames - 1, Math.floor((e.clientX - left) / fw))) };
  };
  /** O quadro sob o x do ponteiro, sem olhar a linha (o Resize Span solta em qualquer altura: a camada é a do aperto). */
  const frameAt = (clientX: number): number => Math.max(0, Math.min(gridFrames - 1, Math.floor((clientX - frameRowsRef.current!.getBoundingClientRect().left) / fw)));
  const rowIndexOf = (layer: number) => Math.max(0, rows.findLastIndex((r) => r <= layer));
  /** O deslocamento do arraste de `from` até `to`, limitado como o do core: o 1º quadro e a 1ª linha da seleção não passam de 0. */
  const dragDelta = (from: Cell, to: Cell) => {
    const byId = cells?.rows ?? {};
    const picked = timeline.layers.flatMap((l, i) => (byId[l.id] ? [{ i, spans: byId[l.id]! }] : []));
    const minRow = Math.min(...picked.map((p) => rowIndexOf(p.i)));
    const minFrame = Math.min(...picked.map((p) => p.spans[0]!.start));
    return { frames: Math.max(to.frame - from.frame, -minFrame), rows: Math.max(rowIndexOf(to.layer) - rowIndexOf(from.layer), -minRow) };
  };
  const framePress = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const at = cellAt(e);
    if (at === 'below') return;
    const modifier: 'none' | 'shift' | 'ctrl' = e.shiftKey ? 'shift' : e.ctrlKey ? 'ctrl' : 'none';
    e.currentTarget.setPointerCapture(e.pointerId);
    // Uma célula já selecionada pode ser o começo do arraste da seleção: o clique só vale ao soltar (pressInSelection).
    if (modifier === 'none' && cellSelected(timeline, cells, at)) {
      frameGesture.current = { kind: 'move', from: at, last: at, startX: e.clientX, startY: e.clientY, moved: false };
      return;
    }
    // Ctrl numa alça de trecho (o keyframe ou o último quadro de 2+ quadros) é o Resize Span: seleciona só a alça e o soltar muda a duração.
    if (modifier === 'ctrl' && resizeHandleAt(timeline, at)) {
      onFrameAction({ kind: 'resizePress', at });
      frameGesture.current = { kind: 'resize', from: at, last: at, startX: e.clientX, startY: e.clientY, moved: false };
      return;
    }
    onFrameAction({ kind: 'press', at, modifier });
    // Ctrl fora de uma alça arrasta a seleção de intervalo como o arraste comum. Com Shift o arraste não seleciona de novo.
    if (modifier !== 'shift') frameGesture.current = { kind: 'select', from: at, last: at, startX: e.clientX, startY: e.clientY, moved: false };
  };
  const frameMove = (e: PointerEvent<HTMLElement>) => {
    const g = frameGesture.current;
    if (!g) {
      const at = e.ctrlKey ? cellAt(e) : 'below';
      const handle = at === 'below' ? null : resizeHandleAt(timeline, at);
      setResizeCursor(handle);
      return;
    }
    // Resize Span: sem prévia ao vivo, o resultado aparece ao soltar.
    if (g.kind === 'resize') return;
    const to = cellAt(e);
    if (g.kind === 'select') {
      // O retângulo acompanha o mouse enquanto o botão está apertado.
      if (to === 'below' || (to.layer === g.last.layer && to.frame === g.last.frame)) return;
      g.last = to;
      g.moved = true;
      onFrameAction({ kind: 'dragSelect', from: g.from, to });
      return;
    }
    if (!g.moved && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < DRAG_PX) return;
    g.moved = true;
    setPreview(to === 'below' ? null : dragDelta(g.from, to));
  };
  const frameRelease = (e: PointerEvent<HTMLElement>) => {
    const g = frameGesture.current;
    frameGesture.current = null;
    setPreview(null);
    if (g?.kind === 'resize') {
      const frame = frameAt(e.clientX);
      onFrameAction(frame === g.from.frame ? { kind: 'resizeCancel' } : { kind: 'resize', from: g.from, to: { layer: g.from.layer, frame } });
      return;
    }
    if (!g || g.kind !== 'move') return;
    const to = cellAt(e);
    const same = to !== 'below' && to.layer === g.from.layer && to.frame === g.from.frame;
    if (!g.moved || same) {
      onFrameAction({ kind: 'pressInSelection', at: g.from });
      return;
    }
    // Acima das linhas é a 1ª linha e à esquerda é o quadro 1 (o core limita o resto); abaixo da última, nada.
    const drop: FramesDrop = to === 'below' ? 'below' : to;
    onFrameAction({ kind: 'drop', from: g.from, to: drop, copy: e.altKey || e.ctrlKey });
  };
  const frameDouble = (e: MouseEvent<HTMLElement>) => {
    const at = cellAt(e);
    if (at !== 'below') onFrameAction({ kind: 'double', at });
  };
  /** Os contornos da prévia do arraste: as células selecionadas deslocadas (uma caixa por faixa). */
  const previewBoxes = () => {
    if (!preview || !cells) return [];
    const boxes: { key: string; left: number; top: number; width: number; height: number }[] = [];
    const tops = rows.map((_, r) => rows.slice(0, r).reduce((sum, i) => sum + rowPx(timeline.layers[i]!), 0));
    timeline.layers.forEach((l, i) => {
      const spans = cells.rows[l.id];
      if (!spans) return;
      const r = Math.max(0, Math.min(rows.length - 1, rowIndexOf(i) + preview.rows));
      for (const s of spans) boxes.push({ key: `${l.id}${s.start}`, left: (s.start + preview.frames) * fw, top: tops[r]!, width: (s.end - s.start) * fw, height: rowPx(timeline.layers[rows[r]!]!) });
    });
    return boxes;
  };

  // ---- Nome: selecionar e arrastar ----
  const namePress = (e: PointerEvent<HTMLElement>, index: number) => {
    if (e.button !== 0) return;
    const modifier: LayerClickModifier = e.shiftKey ? 'shift' : e.ctrlKey ? 'ctrl' : 'none';
    e.currentTarget.setPointerCapture(e.pointerId);
    // Uma linha já selecionada entre várias não colapsa a seleção no aperto: pode ser o começo do arraste das várias.
    const deferred = modifier === 'none' && layers.selected.length > 1 && layers.selected.includes(index);
    if (!deferred) onAction({ kind: 'select', index, modifier });
    drag.current = { index, startX: e.clientX, startY: e.clientY, moved: false, deferred };
  };
  const nameMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_PX) return;
    d.moved = true;
    setDrop(layerDrop(timeline, hoverAt(e.clientY), levelAt(e.clientX)));
  };
  const nameRelease = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    setDrop(null);
    if (!d) return;
    if (d.moved) onAction({ kind: 'move', dragged: d.index, hover: hoverAt(e.clientY), level: levelAt(e.clientX) });
    else if (d.deferred) onAction({ kind: 'select', index: d.index, modifier: 'none' });
  };

  // ---- Olho, cadeado e contorno ----
  const columnPress = (e: PointerEvent<HTMLElement>, row: number, column: LayerColumn) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const index = rows[row]!;
    const modifier: ColumnModifier = e.altKey ? 'alt' : e.ctrlKey ? 'ctrl' : 'none';
    onAction({ kind: 'column', column, index, modifier });
    if (modifier !== 'none') return;
    // Arrastar pela coluna aplica o estado da primeira em todas por onde passa.
    e.currentTarget.setPointerCapture(e.pointerId);
    columnDrag.current = { column, row, on: !columnOn(timeline.layers[index]!, column) };
  };
  const columnMove = (e: PointerEvent<HTMLElement>) => {
    const d = columnDrag.current;
    if (!d) return;
    const hover = hoverAt(e.clientY);
    const row = hover === 'below' ? rows.length - 1 : hover.row;
    // O mouse pode pular linhas entre dois eventos: todas as do caminho entram.
    for (let r = d.row; r !== row; ) {
      r += row > r ? 1 : -1;
      onAction({ kind: 'columnDrag', column: d.column, index: rows[r]!, on: d.on });
    }
    d.row = row;
  };

  // ---- Menu de contexto ----
  const openMenu = (e: MouseEvent<HTMLElement>, index: number) => {
    e.preventDefault();
    // O botão direito seleciona a linha como o clique, antes do menu.
    onAction({ kind: 'select', index, modifier: 'none' });
    setMenu({ index, x: e.clientX, y: e.clientY });
  };

  // ---- A alça da barra de baixo e a divisória: arrastam a largura da coluna das camadas, 1 para 1, presa entre o mínimo e o máximo do original ----
  const gripPress = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    gripDrag.current = { x: e.clientX, px: layerColumnPx, last: layerColumnPx };
  };
  const gripMove = (e: PointerEvent<HTMLElement>) => {
    const d = gripDrag.current;
    if (!d) return;
    const next = clampLayerColumn(d.px + e.clientX - d.x, bodyWidth);
    if (next === d.last) return;
    d.last = next;
    onLayerColumn(next, 'move');
  };
  const gripRelease = () => {
    const d = gripDrag.current;
    gripDrag.current = null;
    if (d) onLayerColumn(d.last, 'end');
  };
  /** O menu do painel Timeline (tamanhos, Preview, Short, Tinted Frames): as marcas e o cinza vêm do core; o DockArea o abre no botão do grupo. */
  const pickRef = useRef(onTimelineMenu);
  pickRef.current = onTimelineMenu;
  const panelMenu = useMemo(() => {
    const marks = timelineMenuMarks(view, short);
    return {
      entries: PANEL_MENUS.timeline.map((e) => (e !== 'separator' && marks.disabled.has(e.label) ? { ...e, disabled: true as const } : e)),
      checked: marks.checked,
      onPick: (label: string) => pickRef.current(label),
    };
  }, [view, short]);

  const indicator = drop && dropIndicator(timeline, drop);
  const indicatorTop = indicator ? rows.slice(0, indicator.row).reduce((sum, i) => sum + rowPx(timeline.layers[i]!), 0) : 0;
  const header = (column: LayerColumn, title: string, icon: ReactNode, layout: string) => (
    <span data-layout={layout} aria-disabled={noDocument ? 'true' : undefined} className={`layer-toggle layer-${column === 'eye' ? 'eye' : column === 'lock' ? 'lock' : 'outline'}`} title={title} onPointerDown={(e) => e.button === 0 && onAction({ kind: 'header', column })}>
      {icon}
    </span>
  );

  return (
    <PanelBody panel="timeline" bare menu={panelMenu}>
    <div
      className={`timeline-panel${short && !previewSize ? ' short' : ''}${previewSize ? ' preview' : ''}${view.tinted ? '' : ' untinted'}`}
      style={{ ["--frame-w" as string]: `${fw}px`, ["--row-h" as string]: `${rowBase}px`, ["--layer-col-w" as string]: `${layerColumnPx}px`, ["--tl-h" as string]: `${height}px` }}
    >
      <div className="timeline-palette" data-layout="timeline.palette" data-layout-parts={JSON.stringify([
        { id: 'timeline.header', x: 0, y: 0, w: bodyWidth, h: HEADER_PX - 1 },
        { id: 'timeline.divider', x: layerColumnPx - 1, y: 0, w: 1, h: HEADER_PX + rowsView + BAR_PX },
        { id: 'timeline.empty', x: 0, y: HEADER_PX + rowBase, w: bodyWidth - VSCROLL_PX, h: rowsView - rowBase },
      ])}>
      <div className="timeline-divider" onPointerDown={gripPress} onPointerMove={gripMove} onPointerUp={gripRelease} onPointerCancel={gripRelease} />
      <div className="timeline-body" ref={bodyRef}>
        <div className="layer-column">
          <div className="layer-header">
            <span />
            <span />
            {header('eye', 'Show or Hide All Layers', compact ? Icon.eye10 : Icon.eye12, 'timeline.header.eye')}
            {header('lock', 'Lock or Unlock All Layers', compact ? Icon.lock10 : Icon.lock12, 'timeline.header.lock')}
            {header('outline', 'Show All Layers as Outlines', Icon.outline, 'timeline.header.outline')}
          </div>
          <div className="layer-rows" ref={layerRowsRef} onScroll={(e) => {
            if (frameRowsRef.current) frameRowsRef.current.scrollTop = e.currentTarget.scrollTop;
            if (vscrollRef.current) vscrollRef.current.scrollTop = e.currentTarget.scrollTop;
          }}>
            {rows.map((i, row) => {
              const layer = timeline.layers[i]!;
              const folder = isFolder(layer);
              const current = i === layers.current;
              return (
                <div
                  key={layer.id}
                  className={`layer-row${layers.selected.includes(i) ? ' selected' : ''}${current ? ' current' : ''}${folder ? ' folder' : ''}${groupLinkBelow(timeline, i) ? ' mask-link' : ''}`}
                  data-layer={layer.name}
                  data-layout={row === 0 ? 'timeline.layers' : undefined}
                  style={{ height: rowPx(layer) }}
                  onContextMenu={(e) => openMenu(e, i)}
                >
                  <span
                    className="layer-name-cell"
                    style={{ paddingLeft: NAME_PAD_PX + layerDepth(timeline, i) * INDENT_PX }}
                    onPointerDown={(e) => namePress(e, i)}
                    onPointerMove={nameMove}
                    onPointerUp={nameRelease}
                    onPointerCancel={() => {
                      drag.current = null;
                      setDrop(null);
                    }}
                    // Com o ponteiro capturado no aperto o duplo clique chega aqui e não ao filho: pela posição, o ícone abre o Layer Properties e o resto renomeia.
                    onDoubleClick={(e) => {
                      const icon = e.currentTarget.querySelector('.layer-icon')!.getBoundingClientRect();
                      if (e.clientX >= icon.left && e.clientX <= icon.right) onAction({ kind: 'properties', index: i });
                      else setRenaming(i);
                    }}
                  >
                    {folder ? (
                      <button className="layer-triangle" aria-label={layer.expanded ? 'Collapse folder' : 'Expand folder'} onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        onAction({ kind: 'expand', folder: i, nested: e.altKey });
                      }}>
                        {layer.expanded ? Icon.triangleDown9 : Icon.triangleRight9}
                      </button>
                    ) : (
                      <span className="layer-triangle-gap" />
                    )}
                    <span className="layer-icon" data-layout={row === 0 ? 'timeline.layer.icon' : undefined} title="Layer properties (double-click)">
                      {folder ? (layer.expanded ? (compact ? Icon.folderOpen10 : Icon.folderOpen12) : (compact ? Icon.folderClosed10 : Icon.folderClosed12))
                        : isMask(layer) ? (compact ? Icon.maskLayer10 : Icon.maskLayer12)
                        : isMasked(layer) ? (compact ? Icon.maskedLayer10 : Icon.maskedLayer12)
                        : isGuide(layer) ? (isMotionGuide(timeline, i) ? (compact ? Icon.motionGuideLayer10 : Icon.motionGuideLayer12) : (compact ? Icon.guideLayer10 : Icon.guideLayer12))
                        : compact ? Icon.layer10 : Icon.layer12}
                    </span>
                    {renaming === i ? (
                      <RenameField
                        name={layer.name}
                        onDone={(value) => {
                          setRenaming(null);
                          if (value !== null) onAction({ kind: 'rename', index: i, name: value });
                        }}
                      />
                    ) : (
                      <span className="layer-name" data-layout={row === 0 ? 'timeline.layer.name' : undefined}>{layer.name}</span>
                    )}
                  </span>
                  <span className="layer-toggle layer-pencil" data-layout={row === 0 ? 'timeline.layer.pencil' : undefined}>{current && (layerBlocksDrawing(layer) ? Icon.editingLayerBlocked : Icon.editingLayer)}</span>
                  {([['eye', 'layer-eye'], ['lock', 'layer-lock'], ['outline', 'layer-outline']] as const).map(([column, className]) => (
                    <span
                      key={column}
                      className={`layer-toggle ${className}${column === 'eye' && !layer.visible ? ' hidden' : ''}`}
                      data-layout={row === 0 ? `timeline.layer.${column}` : undefined}
                      onPointerDown={(e) => columnPress(e, row, column)}
                      onPointerMove={columnMove}
                      onPointerUp={() => (columnDrag.current = null)}
                      onPointerCancel={() => (columnDrag.current = null)}
                    >
                      {column === 'eye' && (layer.visible ? Icon.layerDot : compact ? Icon.hiddenLayer10 : Icon.hiddenLayer12)}
                      {column === 'lock' && (layer.locked ? (compact ? Icon.lockedLayer10 : Icon.lockedLayer12) : Icon.layerDot)}
                      {column === 'outline' && (
                        <span className={`outline-swatch${layer.outline ? ' hollow' : ''}`} style={layer.outline ? { borderColor: layer.outlineColor } : { background: layer.outlineColor }} />
                      )}
                    </span>
                  ))}
                </div>
              );
            })}
            {/* Como no original, o circulinho se recua junto com o ícone do nível de destino: é ele que distingue cair dentro da pasta de cair fora. */}
            {indicator && <div className="layer-drop-indicator" style={{ top: indicatorTop - 1, left: DROP_DOT_X_PX + indicator.depth * INDENT_PX }} />}
          </div>
        </div>

        <div className="frame-column" data-layout-parts={JSON.stringify([
          { id: 'timeline.ruler', x: 0, y: 0, w: areaPx, h: HEADER_PX - 1 },
          { id: 'timeline.frames', x: 0, y: HEADER_PX, w: areaPx, h: rowBase - 1 },
          { id: 'timeline.frame1', x: 0, y: HEADER_PX, w: fw, h: rowBase - 1 },
        ])}>
          <div className="frame-scroll" ref={frameScrollRef} onScroll={(e) => {
            firstShown.current = Math.round(e.currentTarget.scrollLeft / fw);
            if (hscrollRef.current && hscrollRef.current.scrollLeft !== e.currentTarget.scrollLeft) hscrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }}>
            <div
              className="frame-ruler"
              style={{ width: gridFrames * fw }}
              // Aperto, arraste e soltar com o ponteiro capturado: a marca acompanha o mouse ao vivo, também fora da régua.
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                // O aperto em cima de um marcador do onion o pega e não move o cursor (a zona é a de onionMarkerAt).
                const marker = shown && onionMarkerAt(shown.range, e.clientX - e.currentTarget.getBoundingClientRect().left, fw);
                if (marker) {
                  markerDrag.current = { marker, base: onion.onion, last: null };
                  return;
                }
                rulerDrag.current = frameFromMouse(e, fw, gridFrames);
                onFrameAction({ kind: 'ruler', frame: rulerDrag.current, shift: e.shiftKey });
                watchShift();
              }}
              onPointerMove={(e) => {
                const held = markerDrag.current;
                if (held) {
                  const to = frameFromMouse(e, fw, gridFrames);
                  if (to === held.last) return;
                  held.last = to;
                  onOnionAction({ kind: 'marker', marker: held.marker, base: held.base, to });
                  return;
                }
                if (rulerDrag.current === null) return;
                const frame = frameFromMouse(e, fw, gridFrames);
                if (frame === rulerDrag.current) return;
                rulerDrag.current = frame;
                onFrameAction({ kind: 'rulerDrag', frame, shift: e.shiftKey });
              }}
              onPointerUp={() => {
                markerDrag.current = null;
                if (rulerDrag.current === null) return;
                rulerDrag.current = null;
                unwatchShift.current?.();
                onFrameAction({ kind: 'rulerRelease' });
              }}
              onPointerCancel={() => {
                markerDrag.current = null;
                if (rulerDrag.current === null) return;
                rulerDrag.current = null;
                unwatchShift.current?.();
                onFrameAction({ kind: 'rulerRelease' });
              }}
            >
              {shown?.band && <div className="onion-band" style={{ left: shown.range.start * fw, width: (shown.range.end - shown.range.start + 1) * fw }} />}
              {ruler.map((n) => (
                <span key={n.frame} className="ruler-label" data-layout={`timeline.ruler.${n.text}`} style={{ left: n.frame * fw }}>{n.text}</span>
              ))}
              {shown && <div className="onion-marker start" style={{ left: shown.range.start * fw }} />}
              {shown && <div className="onion-marker end" style={{ left: (shown.range.end + 1) * fw }} />}
              <div className="playhead-head" data-layout="timeline.playhead" style={{ left: currentFrame * fw }} />
            </div>
            <div
              className={`frame-rows${resizeCursor ? ` resize-${resizeCursor}` : ''}`}
              ref={frameRowsRef}
              style={{ width: gridFrames * fw }}
              onScroll={(e) => {
                if (layerRowsRef.current) layerRowsRef.current.scrollTop = e.currentTarget.scrollTop;
                if (vscrollRef.current) vscrollRef.current.scrollTop = e.currentTarget.scrollTop;
              }}
              onPointerDown={framePress}
              onPointerMove={frameMove}
              onPointerUp={frameRelease}
              onPointerCancel={() => {
                if (frameGesture.current?.kind === 'resize') onFrameAction({ kind: 'resizeCancel' });
                frameGesture.current = null;
                setPreview(null);
              }}
              onPointerLeave={() => setResizeCursor(null)}
              onDoubleClick={frameDouble}
              // O botão direito numa célula: seleciona só ela se estava fora da seleção (como o clique) e abre o menu da célula.
              onContextMenu={(e) => {
                e.preventDefault();
                const at = cellAt(e);
                if (at === 'below' || playing) return;
                onFrameAction({ kind: 'context', at });
                setCellMenu({ x: e.clientX, y: e.clientY });
              }}
            >
              {rows.map((i) => {
                const layer = timeline.layers[i]!;
                return (
                  <div
                    key={layer.id}
                    data-layer={layer.name}
                    className={`frame-row${isFolder(layer) ? ' folder' : ''}${groupLinkBelow(timeline, i) ? ' mask-link' : ''}`}
                    style={{ width: gridFrames * fw, height: rowPx(layer) }}
                  >
                    <FrameMarks
                      layer={layer}
                      marks={rowMarks(timeline, i, playing ? null : cells)}
                      height={rowPx(layer)}
                      fw={fw}
                      media={doc.media ?? NO_MEDIA}
                      fps={doc.frameRate}
                      thumbnails={
                        previewSize
                          ? previewKeyframes(timeline, i).map((frame) => (
                              <TimelineThumbnail
                                key={`thumb${frame}`}
                                timeline={timeline}
                                index={i}
                                frame={frame}
                                library={doc.library ?? []}
                                media={documentHasVideo(doc) ? doc.media : undefined}
                                mode={view.size === 'preview' ? 'preview' : 'previewInContext'}
                                stage={{ width: doc.width, height: doc.height }}
                                background={doc.backgroundColor}
                                width={fw}
                                height={rowPx(layer) - 1}
                                left={frame * fw}
                                selected={!!cells && cellSelected(timeline, playing ? null : cells, { layer: i, frame })}
                              />
                            ))
                          : null
                      }
                    />
                  </div>
                );
              })}
              {previewBoxes().map((b) => (
                <div key={b.key} className="frame-drop" style={{ left: b.left, top: b.top, width: b.width, height: b.height }} />
              ))}
            </div>
            <div className="playhead-line" style={{ left: currentFrame * fw + fw / 2 }} />
          </div>
        </div>
        <div className="timeline-vscroll" ref={vscrollRef} data-layout="timeline.vscroll" onScroll={(e) => {
          if (layerRowsRef.current) layerRowsRef.current.scrollTop = e.currentTarget.scrollTop;
          if (frameRowsRef.current) frameRowsRef.current.scrollTop = e.currentTarget.scrollTop;
        }}>
          <div style={{ height: rows.reduce((sum, i) => sum + rowPx(timeline.layers[i]!), 0) + 1 }} />
        </div>
      </div>
      <div className="timeline-bottombar" data-layout="timeline.bottombar">
          <div className="layer-footer">
            <button className="icon-button" data-layout="timeline.newLayer" title="New Layer" disabled={noDocument} onClick={() => onAction({ kind: 'insert', type: 'normal' })}>{Icon.newLayer}</button>
            <button className="icon-button" data-layout="timeline.newFolder" title="New Folder" disabled={noDocument} onClick={() => onAction({ kind: 'insert', type: 'folder' })}>{Icon.newFolder}</button>
            <button className="icon-button" data-layout="timeline.deleteLayer" title="Delete" disabled={noDocument} onClick={() => onAction({ kind: 'delete' })}>{Icon.trash}</button>
            <span
              className="timeline-grip"
              data-layout="timeline.grip"
              onPointerDown={gripPress}
              onPointerMove={gripMove}
              onPointerUp={gripRelease}
              onPointerCancel={gripRelease}
            />
          </div>
          <div className="frame-footer">
            <button className="icon-button icon-colored" data-layout="timeline.centerFrame" title="Center Frame" disabled={noDocument} onClick={centerFrame}>{Icon.centerFrame}</button>
            <button className={`icon-button icon-colored${onion.onion.mode === 'fill' ? ' toggled' : ''}`} data-layout="timeline.onionSkin" title="Onion Skin" disabled={noDocument} aria-pressed={onion.onion.mode === 'fill'} onClick={() => onOnionAction({ kind: 'button', button: 'fill' })}>{Icon.onionSkin}</button>
            <button className={`icon-button icon-colored${onion.onion.mode === 'outline' ? ' toggled' : ''}`} data-layout="timeline.onionOutlines" title="Onion Skin Outlines" disabled={noDocument} aria-pressed={onion.onion.mode === 'outline'} onClick={() => onOnionAction({ kind: 'button', button: 'outline' })}>{Icon.onionOutlines}</button>
            <button className={`icon-button icon-colored${onion.onion.editMultiple ? ' toggled' : ''}`} data-layout="timeline.editMultiple" title="Edit Multiple Frames" disabled={noDocument} aria-pressed={!!onion.onion.editMultiple} onClick={() => onOnionAction({ kind: 'editMultiple' })}>{Icon.editMultiple}</button>
            <button
              className="icon-button icon-colored"
              data-layout="timeline.modifyMarkers"
              title="Modify Onion Markers"
              disabled={noDocument}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                setOnionMenu({ x: box.left, y: box.bottom });
              }}
            >
              {Icon.onionMarkers}
            </button>
            {noDocument ? (
              <>
                <span className="timeline-status current">-</span>
                <span className="timeline-status rate">-</span>
                <span className="timeline-status">-</span>
              </>
            ) : (
              <>
            <HotText
              text={String(currentFrame + 1)}
              editText={String(currentFrame + 1)}
              layout="timeline.currentFrame"
              ariaLabel="Current frame"
              valueNow={currentFrame + 1}
              className="timeline-status current"
              deadPx={BAR_DRAG_DEAD_PX}
              onCommit={(text) => onGoToFrame(parseFrameField(text, frameCount))}
              onScrub={(phase, dx, dy) => {
                if (phase === 'begin') barScrub.current = currentFrame;
                else if (phase === 'move') {
                  const to = scrubFrameField(barScrub.current, dx, dy, frameCount);
                  if (to !== null) onGoToFrame(to);
                }
              }}
            />
            <FrameRateHotText
              value={doc.frameRate}
              format={formatTimelineFps}
              layout="timeline.frameRate"
              className="timeline-status rate"
              onCommit={(fps) => onFrameRate?.(fps)}
              onScrub={(phase, fps) => onScrubFrameRate?.(phase, fps)}
            />
            <HotText
              text={elapsed}
              editText={formatTimeField(currentFrame, doc.frameRate)}
              layout="timeline.elapsed"
              ariaLabel="Elapsed time"
              className="timeline-status"
              deadPx={BAR_DRAG_DEAD_PX}
              onCommit={(text) => onGoToFrame(parseTimeField(text, doc.frameRate, frameCount))}
              onScrub={(phase, dx, dy) => {
                if (phase === 'begin') barScrub.current = currentFrame;
                else if (phase === 'move') {
                  const to = scrubTimeField(barScrub.current, dx, dy, doc.frameRate, frameCount);
                  if (to !== null) onGoToFrame(to);
                }
              }}
            />
              </>
            )}
          </div>
          <div className="timeline-hscroll" ref={hscrollRef} data-layout="timeline.hscroll" onScroll={(e) => {
            if (frameScrollRef.current && frameScrollRef.current.scrollLeft !== e.currentTarget.scrollLeft) frameScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
          }}>
            <div style={{ width: gridFrames * fw, height: 1 }} />
          </div>
      </div>
      </div>
      {onionMenu && (
        <PopupMenu<OnionMenuItem>
          at={onionMenu}
          className="onion-menu"
          items={ONION_MENU}
          checked={onionMenuChecked(onion)}
          size={{ w: 200, h: 170 }}
          onPick={(item) => {
            setOnionMenu(null);
            onOnionAction({ kind: 'menu', item });
          }}
          onClose={() => setOnionMenu(null)}
        />
      )}
      {cellMenu && (
        <PopupMenu<FrameMenuItem>
          at={cellMenu}
          className="frame-menu"
          items={frameContextMenu(timeline, cells, unavailable.frameMenuItems)}
          enabled={frameMenuEnabled(timeline, cells, hasClipboard)}
          size={{ w: 260, h: 560 }}
          onPick={(item) => {
            setCellMenu(null);
            onFrameAction({ kind: 'menu', item });
          }}
          onClose={() => setCellMenu(null)}
        />
      )}
      {menu && (
        <LayerContextMenu
          at={menu}
          enabled={layerMenuEnabled(timeline, menu.index)}
          checked={layerMenuChecked(timeline, menu.index)}
          onPick={(item) => {
            setMenu(null);
            onAction({ kind: 'menu', index: menu.index, item });
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
    </PanelBody>
  );
}
