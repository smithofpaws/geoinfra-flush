import { useContext, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from 'react';
import type { Doc, FontItem, MediaItem, SymbolItem } from '../../core/document';
import { waveform } from '../../core/sound';
import { activeBitmap, bitmapStoredImage, useBitmapTick } from '../bitmapCache';
import { beginVideoDraw, drawPreviewWithVideo, useVideoViewer, videoImage } from '../videoCache';
import { documentHasVideo } from '../../core/embeddedVideo';
import { useDevicePixelRatio } from '../stagePaintProbe';
import {
  LIBRARY_COLUMNS,
  LIBRARY_COLUMN_LABELS,
  clickLibraryRow,
  findLibraryEntry,
  formatLibraryDate,
  libraryCountLabel,
  libraryDragIds,
  libraryRows,
  type LibraryColumn,
  type LibraryRow,
  type LibrarySort,
} from '../../core/library';
import { libraryPreviewBox, libraryPreviewFit, type SymbolKind } from '../../core/symbol';
import { withHatchLibrary } from '../hatchStore';
import { symbolFrameContent } from '../../core/looping';
import { drawElements, drawShape } from '../drawShape';
import { Icon, TOOLBAR_ICONS } from '../icons';
import { uiColor } from '../uiColor';
import { UiThemeContext } from '../themeActions';

/** O ícone de cada tipo na lista (desenhos próprios, icons.tsx). */
export const SYMBOL_ICONS: Record<SymbolKind, ReactNode> = { graphic: Icon.symbolGraphic, movieClip: Icon.symbolMovieClip, button: Icon.symbolButton, hatch: Icon.symbolHatch };

const PREVIEW_W = 200;
const PREVIEW_H = 110;

/**
 * O preview do item selecionado: o desenho reduzido para caber, sem ampliar e centralizado (libraryPreviewFit; não depende do zoom do palco), com a cruz
 * do ponto de registro (a origem do símbolo). Vazio sem item selecionado.
 */
export function SymbolPreview({ item, library, media, onPress, onDoubleClick, fitElement }: { item: SymbolItem | undefined; library: readonly SymbolItem[]; media?: readonly MediaItem[]; onPress?: (e: React.MouseEvent) => void; onDoubleClick?: () => void; fitElement?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // O zoom da página (Interface scale) muda o devicePixelRatio sem mudar o tamanho em CSS: o preview se repinta.
  const dprNow = useDevicePixelRatio();
  const video = useVideoViewer('preview');
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    // O preview da Library tem o tamanho do elemento (278x36 no original); o desenho cabe com 1 px de margem. O da janela Swap é o de 200x110.
    const w = fitElement ? canvas.clientWidth : PREVIEW_W;
    const h = fitElement ? canvas.clientHeight : PREVIEW_H;
    const margin = fitElement ? 1 : 0;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    canvas.removeAttribute('data-layout-parts');
    const box = item && libraryPreviewBox(item, library);
    if (!item || !box) return video.viewer.clear();
    const fit = libraryPreviewFit(box, w, h - 2 * margin);
    fit.dy += margin;
    if (fitElement) {
      // A caixa do desenho dentro do preview (o `library.preview.symbol` da medida do layout).
      const part = { id: 'library.preview.symbol', x: Math.round(fit.dx + box.minX * fit.scale), y: Math.round(fit.dy + box.minY * fit.scale), w: Math.round((box.maxX - box.minX) * fit.scale), h: Math.round((box.maxY - box.minY) * fit.scale) };
      canvas.setAttribute('data-layout-parts', JSON.stringify([part]));
    }
    ctx.setTransform(fit.scale * dpr, 0, 0, fit.scale * dpr, fit.dx * dpr, fit.dy * dpr);
    const pixel = 1 / (fit.scale * dpr);
    const content = symbolFrameContent(item, 0, library);
    // A Library abre para a hachura de símbolo que o desenho tenha dentro.
    drawPreviewWithVideo(video.viewer, media, () =>
      withHatchLibrary(library, () => {
        drawShape(ctx, content.shape, pixel);
        drawElements(ctx, content.elements, pixel);
      }),
    );
    // A cruz de 7×7 pixels no ponto de registro (a origem do símbolo).
    ctx.strokeStyle = '#000000'; // doc-color: a cruz de registro do original
    ctx.lineWidth = pixel;
    ctx.beginPath();
    ctx.moveTo(-3.5 * pixel, 0);
    ctx.lineTo(3.5 * pixel, 0);
    ctx.moveTo(0, -3.5 * pixel);
    ctx.lineTo(0, 3.5 * pixel);
    ctx.stroke();
  }, [item, library, media, fitElement, dprNow, video.tick]);
  return <canvas ref={ref} className="library-preview" data-library-preview data-layout={fitElement ? 'library.preview' : undefined} style={{ width: '100%', height: fitElement ? undefined : PREVIEW_H }} onMouseDown={onPress} onDoubleClick={onDoubleClick} />;
}

/**
 * O preview de uma mídia: o bitmap encaixado e centrado, sem ampliar, sobre o fundo branco; o som como a onda azul-clara (estéreo em duas
 * faixas, o esquerdo em cima; mono numa) com os botões de parar e tocar (o do estado em que está fica apagado). `height` é a do preview na janela de propriedades; `bare` tira os botões (na janela, Test e Stop ficam na coluna).
 */
export function MediaPreview({ item, height, bare, playing, onToggle }: { item: Exclude<MediaItem, FontItem>; height?: number; bare?: boolean; playing?: boolean; onToggle?: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tick = useBitmapTick();
  const video = useVideoViewer('preview');
  // A onda do som lê um token na hora de desenhar, então se repinta quando o tema muda.
  const theme = useContext(UiThemeContext);
  const dprNow = useDevicePixelRatio();
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || PREVIEW_W;
    const h = height ?? canvas.clientHeight ?? 36;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // O vídeo embutido: o primeiro quadro com dados, centrado e reduzido (sem Play nem Stop). Sem imagem, nada.
    if (item.kind === 'video') {
      const done = beginVideoDraw();
      const picture = videoImage([item], { mediaId: item.id, frame: 0 });
      if (picture) {
        const fit = libraryPreviewFit({ minX: 0, minY: 0, maxX: picture.width, maxY: picture.height }, w, h);
        // A imagem guardada tem 1 px de borda em volta.
        ctx.drawImage(picture.image, 1, 1, picture.width, picture.height, fit.dx, fit.dy, picture.width * fit.scale, picture.height * fit.scale);
      }
      // Depois do desenho: soltar fecha a imagem que passa do teto.
      video.viewer.drew(done(), [item]);
      return;
    }
    video.viewer.clear();
    if (item.kind === 'bitmap') {
      const image = bitmapStoredImage(activeBitmap(item.id) ?? item);
      if (!image) return;
      const fit = libraryPreviewFit({ minX: 0, minY: 0, maxX: item.width, maxY: item.height }, w, h);
      ctx.imageSmoothingEnabled = !!item.smoothing;
      ctx.drawImage(image, fit.dx, fit.dy, item.width * fit.scale, item.height * fit.scale);
      return;
    }
    const lanes = waveform(item, Math.max(1, Math.round(w)));
    const laneHeight = h / lanes.length;
    ctx.fillStyle = uiColor('--library-wave');
    lanes.forEach((lane, li) => {
      const mid = li * laneHeight + laneHeight / 2;
      lane.forEach((c, x) => {
        const top = mid - c.max * (laneHeight / 2);
        const bottom = mid - c.min * (laneHeight / 2);
        ctx.fillRect(x, top, 1, Math.max(1, bottom - top));
      });
    });
  }, [item, height, tick, video.tick, theme, dprNow]);
  return (
    <div className="library-media-preview" data-library-preview data-media={item.kind}>
      <canvas ref={ref} className="library-preview" style={{ width: '100%', height: height ?? 36 }} />
      {item.kind === 'sound' && !bare && (
        <div className="library-media-buttons">
          <button aria-label="Stop" title="Stop" disabled={!playing} onClick={onToggle}>{TOOLBAR_ICONS.stop}</button>
          <button aria-label="Play" title="Play" disabled={playing} onClick={onToggle}>{TOOLBAR_ICONS.play}</button>
        </div>
      )}
    </div>
  );
}

/** O ícone da linha: pasta, símbolo, bitmap ou som. */
function rowIcon(row: LibraryRow): ReactNode {
  if (row.kind === 'folder') return row.expanded ? Icon.folderOpen : Icon.folderClosed;
  if (row.kind === 'bitmap') return Icon.bitmap;
  if (row.kind === 'sound') return Icon.sound;
  if (row.kind === 'font') return Icon.font;
  if (row.kind === 'video') return Icon.video;
  return SYMBOL_ICONS[row.hatch ? 'hatch' : row.symbolType!];
}

/** Largura de cada coluna (px): o painel estreito mostra Name e Linkage; o resto vem pela rolagem horizontal. */
const COLUMN_WIDTH: Readonly<Record<LibraryColumn, number>> = { name: 231, linkage: 64, useCount: 72, modified: 150, type: 84 };
const GRID_WIDTH = LIBRARY_COLUMNS.reduce((sum, c) => sum + COLUMN_WIDTH[c], 0);
/** O recuo de cada nível de pasta (px). */
const INDENT = 14;

/** O que cada coluna mostra numa linha: Linkage fica em branco, Use Count e Date Modified só nos símbolos (a pasta fica em branco). */
function cellText(row: LibraryRow, column: LibraryColumn): string {
  if (column === 'useCount') return row.useCount === undefined ? '' : String(row.useCount);
  if (column === 'modified') return row.modified === undefined ? '' : formatLibraryDate(row.modified);
  if (column === 'type') return row.typeLabel;
  return '';
}

/**
 * A aba LIBRARY: o nome do documento, o preview do último item selecionado, a contagem, a busca, os cabeçalhos clicáveis das cinco colunas,
 * a árvore de pastas e símbolos (recuo, triângulo, ícone) e os botões de baixo. Clique seleciona (Ctrl alterna, Shift intervalo), duplo clique no nome renomeia
 * (Enter aplica, Esc cancela, perder o foco aplica), duplo clique no ícone da pasta e o triângulo abrem e fecham, arrastar move para a pasta ou a raiz, Delete
 * com o foco na lista apaga e o botão direito abre o menu do item. A coluna Linkage fica visível e inerte. a lista dos documentos, o Pin e o New library
 * panel agem (`head`, null na Library externa), Cut, Copy e Paste vêm por Ctrl+X, Ctrl+C e Ctrl+V com a lista em foco, o botão direito no vazio abre o menu
 * do vazio e soltar na lista de outro painel é `onDropOnPanel`. `readOnly` (Library externa): botões de baixo cinza, Delete nada, soltar nela nada.
 */
export function LibraryPanel(props: {
  /** O painel (vai em `data-library-panel` na lista: o soltar acha o painel de destino). */
  panel: string;
  /** A caixa e a lista dos documentos, o Pin e o New library panel; null na Library externa (sem a linha do cabeçalho). */
  head: { name: string; pinned: boolean; onOpenList: (at: { x: number; y: number }) => void; onTogglePin: () => void; onNewPanel: () => void } | null;
  readOnly?: boolean;
  /** Botão direito no vazio da lista: limpa a seleção e abre o menu do vazio em `at`. */
  onEmptyContextMenu?: (at: { x: number; y: number }) => void;
  /** Ctrl+X, Ctrl+C e Ctrl+V com o foco na lista. */
  onClipboardKey?: (command: 'cut' | 'copy' | 'pasteItems') => void;
  /** Soltar na lista de outro painel (`folder` = a pasta sob o ponteiro, null = a raiz). */
  onDropOnPanel?: (ids: readonly string[], targetPanel: string, folder: string | null) => void;
  docName: string;
  doc: Doc;
  selected: readonly string[];
  sort: LibrarySort;
  search: string;
  onSelect: (ids: readonly string[]) => void;
  onSort: (column: LibraryColumn) => void;
  onSearch: (text: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (ids: readonly string[]) => void;
  onNewFolder: () => void;
  onProperties: () => void;
  onToggleFolder: (id: string) => void;
  onMove: (ids: readonly string[], target: string | null) => void;
  /** Botão direito numa linha (já selecionada pelo painel): abre o menu do item em `at` (coordenadas da janela). */
  onContextMenu: (at: { x: number; y: number }) => void;
  /** Cada `seq` novo abre o campo do nome do item `id` (item Rename, New Folder). */
  renameRequest?: { id: string; seq: number };
  /** Soltar sobre a vista do palco (palco e cinza), nas coordenadas da janela: `ids` = o que o arraste leva (libraryDragIds), `grabbed` = a linha ou o item do preview. O core filtra o que vira instância. */
  onDropOnStage?: (ids: readonly string[], grabbed: string, clientX: number, clientY: number) => void;
  /** Duplo clique no ícone de um símbolo e no preview: a edição isolada dele. */
  onEdit?: (id: string) => void;
  /** Duplo clique no ícone de um bitmap ou som: a janela de propriedades dele. */
  onOpenMedia?: (id: string) => void;
  /** O botão New Symbol (o mesmo do Ctrl+F8). */
  onNewSymbol?: () => void;
  /** O preview do som mostrado está tocando, e o ▶/■ dele. */
  soundPlaying?: boolean;
  onToggleSound?: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const rows = useMemo(() => libraryRows(props.doc, props.sort, props.search), [props.doc, props.sort, props.search]);
  const current = props.selected.at(-1);
  const currentEntry = current === undefined ? undefined : findLibraryEntry(props.doc, current);
  const anchor = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const latest = useRef({ props, rows });
  latest.current = { props, rows };

  // O campo do nome abre quando o pedido é novo (o item Rename, a pasta recém-criada): olha o item na lista de agora.
  const seen = useRef(props.renameRequest?.seq ?? 0);
  useEffect(() => {
    const request = props.renameRequest;
    if (!request || request.seq === seen.current) return;
    seen.current = request.seq;
    const row = rows.find((r) => r.id === request.id);
    if (row) startEditing(row);
  }, [props.renameRequest]);

  // O campo some ao terminar e o navegador pode disparar o blur dele: só o primeiro fim vale (o Esc não pode virar Enter pelo blur).
  const finished = useRef(false);
  const startEditing = (row: LibraryRow) => {
    finished.current = false;
    setDraft(row.name);
    setEditing(row.id);
  };
  const finish = (apply: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const id = editing;
    setEditing(null);
    if (apply && id) props.onRename(id, draft);
  };

  // ---- Arrastar: aperto numa linha e movimento de 4 px ou mais; soltar numa pasta ou na área vazia da lista ----
  const press = useRef<{ id: string; x: number; y: number; started: boolean; ids: string[]; preview: boolean } | null>(null);
  const dragged = useRef(false);
  /** A linha de pasta sob um arquivo arrastado de fora (realce; o destino do soltar continua a raiz). */
  const [fileHover, setFileHover] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ ids: readonly string[]; over: string | null; x: number; y: number } | null>(null);
  /**
   * O alvo sob o ponteiro: o painel da lista e o id da pasta ('root' na área vazia da lista); null fora de lista, em lista só de leitura ou numa linha de
   * símbolo do próprio painel (numa linha de símbolo de outro painel o soltar vale para a raiz dele).
   */
  const targetAt = (e: MouseEvent): { panel: string; folder: string } | null => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const list = el?.closest<HTMLElement>('[data-library-list]');
    if (!list || list.dataset.libraryReadonly) return null;
    const panel = list.dataset.libraryPanel ?? '';
    const row = el?.closest<HTMLElement>('[data-library-item]');
    if (row) {
      if (row.dataset.libraryKind === 'folder') return { panel, folder: row.dataset.libraryItem ?? 'root' };
      return panel === latest.current.props.panel ? null : { panel, folder: 'root' };
    }
    return { panel, folder: 'root' };
  };
  const fns = useRef({ move: (_e: MouseEvent) => {}, up: (_e: MouseEvent) => {} });
  const stableMove = useRef((e: MouseEvent) => fns.current.move(e)).current;
  const stableUp = useRef((e: MouseEvent) => fns.current.up(e)).current;
  fns.current.move = (e) => {
    const p = press.current;
    if (!p) return;
    if (!p.started) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 4) return;
      p.started = true;
      dragged.current = true;
      const { selected, onSelect } = latest.current.props;
      // Um item fora da seleção vira o único selecionado; pela linha os selecionados vão juntos, pelo preview só o item dele.
      p.ids = libraryDragIds(selected, p.id, p.preview ? 'preview' : 'row');
      if (!selected.includes(p.id)) onSelect([p.id]);
    }
    const at = targetAt(e);
    setDrag({ ids: p.ids, over: at && at.panel === latest.current.props.panel ? at.folder : null, x: e.clientX, y: e.clientY });
  };
  fns.current.up = (e) => {
    window.removeEventListener('mousemove', stableMove);
    window.removeEventListener('mouseup', stableUp);
    const p = press.current;
    press.current = null;
    if (!p?.started) return;
    // Sobre a vista do palco (o palco e o cinza em volta) o que foi agarrado vira instância.
    const onStage = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pasteboard');
    const over = p.preview ? null : targetAt(e);
    setDrag(null);
    // O clique que o navegador manda logo depois do soltar não pode virar seleção.
    setTimeout(() => (dragged.current = false), 0);
    if (onStage) {
      latest.current.props.onDropOnStage?.(p.ids, p.id, e.clientX, e.clientY);
      return;
    }
    if (over === null) return;
    const now = latest.current.props;
    if (over.panel === now.panel) now.onMove(p.ids, over.folder === 'root' ? null : over.folder);
    else now.onDropOnPanel?.(p.ids, over.panel, over.folder === 'root' ? null : over.folder);
  };
  useEffect(
    () => () => {
      window.removeEventListener('mousemove', stableMove);
      window.removeEventListener('mouseup', stableUp);
    },
    [],
  );
  const beginPress = (e: React.MouseEvent, row: Pick<LibraryRow, 'id'>, preview = false) => {
    if (e.button !== 0 || editing) return;
    press.current = { id: row.id, x: e.clientX, y: e.clientY, started: false, ids: [], preview };
    window.addEventListener('mousemove', stableMove);
    window.addEventListener('mouseup', stableUp);
  };

  const clickRow = (e: React.MouseEvent, row: LibraryRow) => {
    if (dragged.current) return;
    const next = clickLibraryRow(rows.map((r) => r.id), props.selected, anchor.current, row.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
    anchor.current = next.anchor;
    props.onSelect(next.selected);
  };

  // A rolagem horizontal: a barra de baixo move a lista e o cabeçalho juntos.
  const syncScroll = () => {
    const left = barRef.current?.scrollLeft ?? 0;
    if (listRef.current) listRef.current.scrollLeft = left;
    if (headRef.current) headRef.current.scrollLeft = left;
  };

  return (
    <div className={`library${props.panel === 'library' ? '' : ' library-extra'}`}>
      {props.head && (
        <div className="library-head">
          <div
            className="library-doc"
            data-layout="library.docList"
            data-library-doclist
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              props.head!.onOpenList({ x: r.left, y: r.bottom });
            }}
          >
            <span className="library-doc-name">{props.head.name}</span>
            <span className="library-doc-arrow icon-box" data-layout="library.docList.arrow">{Icon.comboArrow}</span>
          </div>
          <button className={`library-pin${props.head.pinned ? ' pressed' : ''}`} data-layout="library.pin" aria-pressed={props.head.pinned} aria-label="Pin library" title="Pin library" onClick={props.head.onTogglePin}>{props.head.pinned ? Icon.pinned : Icon.pin}</button>
          <button className="library-new-panel icon-colored" data-layout="library.newPanel" aria-label="New library panel" title="New library panel" onClick={props.head.onNewPanel}>{Icon.newPanel}</button>
        </div>
      )}
      {currentEntry?.kind === 'folder' || (currentEntry?.kind === 'media' && currentEntry.item.kind === 'font') ? (
        <div className="library-preview library-preview-na" data-library-preview data-layout="library.preview">Nothing to preview</div>
      ) : currentEntry?.kind === 'media' ? (
        <div
          className="library-media-slot"
          data-layout="library.preview"
          // O preview de um bitmap é agarrável como o do símbolo (o som no palco não é deste painel).
          onMouseDown={currentEntry.item.kind === 'bitmap' ? (e) => beginPress(e, { id: currentEntry.item.id }, true) : undefined}
          onDoubleClick={() => props.onOpenMedia?.(currentEntry.item.id)}
        >
          <MediaPreview item={currentEntry.item as Exclude<MediaItem, FontItem>} playing={props.soundPlaying} onToggle={props.onToggleSound} />
        </div>
      ) : (
        <SymbolPreview
          item={currentEntry?.kind === 'symbol' ? currentEntry.item : undefined}
          library={props.doc.library ?? []}
          media={documentHasVideo(props.doc) ? props.doc.media : undefined}
          fitElement
          onPress={currentEntry?.kind === 'symbol' ? (e) => beginPress(e, { id: currentEntry.item.id }, true) : undefined}
          onDoubleClick={currentEntry?.kind === 'symbol' ? () => props.onEdit?.(currentEntry.item.id) : undefined}
        />
      )}
      <div className="library-split" data-layout="library.previewSplit" />
      <div className="library-bar">
        <div className="library-count" data-layout="library.count">{libraryCountLabel(props.doc, props.search, rows.length)}</div>
        <div className="library-search-box" data-layout="library.search">
          {Icon.search12}
          <input className="library-search" data-layout="library.search.edit" aria-label="Search library" placeholder="Search" value={props.search} onChange={(e) => props.onSearch(e.target.value)} onKeyDown={(e) => !(e.ctrlKey && e.key === 'Tab') && e.stopPropagation()} />
          {props.search !== '' && (
            <button className="library-search-clear" aria-label="Clear search" title="Clear search" onClick={() => props.onSearch('')}>{Icon.close8}</button>
          )}
        </div>
      </div>
      <div className="library-listbox" data-layout="library.list">
      <div className="library-columns" ref={headRef} data-layout="library.header">
        <div className="library-columns-inner" style={{ width: GRID_WIDTH }}>
          {LIBRARY_COLUMNS.map((c) => (
            <button key={c} className={`library-col${props.sort.column === c ? ' sorted' : ''}`} data-column={c} data-layout={c === 'name' ? 'library.header.name' : c === 'linkage' ? 'library.header.linkage' : undefined} style={{ width: COLUMN_WIDTH[c] }} onClick={() => props.onSort(c)}>
              {LIBRARY_COLUMN_LABELS[c]}
              {props.sort.column === c && <span className={`library-sort-arrow${props.sort.descending ? ' desc' : ''}`} data-layout={c === 'name' ? 'library.header.sort' : undefined} />}
            </button>
          ))}
          <span className="library-header-sep" data-layout="library.header.sep" />
        </div>
      </div>
      <div
        ref={listRef}
        className="library-list"
        data-library-list
        data-library-panel={props.panel}
        data-library-readonly={props.readOnly ? 'true' : undefined}
        data-layout="library.body"
        data-layout-parts={rows.length > 0 ? JSON.stringify([{ id: 'library.row', x: 0, y: 0, w: 276, h: 18 }]) : undefined}
        tabIndex={0}
        onClick={(e) => {
          if (e.target === e.currentTarget && !dragged.current) props.onSelect([]);
        }}
        onContextMenu={(e) => {
          // No vazio da lista o botão direito limpa a seleção e abre o menu do vazio.
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          if (props.readOnly) return;
          props.onSelect([]);
          props.onEmptyContextMenu?.({ x: e.clientX, y: e.clientY });
        }}
        onKeyDown={(e) => {
          if (editing) return;
          // Ctrl+X, Ctrl+C e Ctrl+V com a lista em foco são da Library (o App não os passa ao palco); Ctrl+Shift+V é do palco.
          if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
            const key = e.key.toLowerCase();
            const command = key === 'x' ? 'cut' : key === 'c' ? 'copy' : key === 'v' ? 'pasteItems' : null;
            if (command) {
              e.preventDefault();
              e.stopPropagation();
              if (!props.readOnly) props.onClipboardKey?.(command);
              return;
            }
          }
          // Delete (ou Backspace) com o foco na lista apaga os selecionados, sem aviso; o App não passa a tecla ao palco.
          if (props.readOnly || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
          if (props.selected.length) {
            e.preventDefault();
            props.onDelete(props.selected);
          }
        }}
      >
        {rows.map((row, rowIndex) => {
          const picked = props.selected.includes(row.id);
          const target = drag?.over === row.id || fileHover === row.id;
          const filesOver = (e: ReactDragEvent): boolean => row.kind === 'folder' && Array.from(e.dataTransfer.types).includes('Files');
          return (
            <div
              key={row.id}
              className={`library-row${picked ? ' selected' : ''}${target ? ' drop-target' : ''}`}
              data-library-item={row.id}
              data-library-kind={row.kind}
              onDragEnter={(e) => filesOver(e) && setFileHover(row.id)}
              onDragOver={(e) => filesOver(e) && setFileHover(row.id)}
              onDragLeave={() => setFileHover((h) => (h === row.id ? null : h))}
              onDrop={() => setFileHover(null)}
              onMouseDown={(e) => beginPress(e, row)}
              onClick={(e) => clickRow(e, row)}
              onContextMenu={(e) => {
                e.preventDefault();
                // O botão direito numa linha fora da seleção a seleciona sozinha antes de abrir o menu.
                if (!picked) props.onSelect([row.id]);
                props.onContextMenu({ x: e.clientX, y: e.clientY });
              }}
            >
              <span className="library-cell library-cell-name" style={{ width: COLUMN_WIDTH.name, paddingLeft: 4 + row.depth * INDENT }}>
                <span
                  className="library-triangle"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (row.hasChildren) props.onToggleFolder(row.id);
                  }}
                >
                  {row.hasChildren ? (row.expanded ? Icon.triangleDown10 : Icon.triangleRight10) : null}
                </span>
                <span className="library-icon icon-colored" data-layout={rowIndex === 0 ? 'library.row.icon' : undefined} onDoubleClick={row.kind === 'folder' ? () => props.onToggleFolder(row.id) : row.kind === 'symbol' ? () => props.onEdit?.(row.id) : () => props.onOpenMedia?.(row.id)}>
                  {rowIcon(row)}
                </span>
                {editing === row.id ? (
                  <input
                    autoFocus
                    value={draft}
                    aria-label="Rename library item"
                    onChange={(e) => setDraft(e.target.value)}
                    onFocus={(e) => e.target.select()}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onBlur={() => finish(true)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        finish(true);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        finish(false);
                      }
                    }}
                  />
                ) : (
                  <span
                    className="library-name"
                    data-layout={rowIndex === 0 ? 'library.row.name' : undefined}
                    onDoubleClick={() => {
                      props.onSelect([row.id]);
                      startEditing(row);
                    }}
                  >
                    {row.name}
                  </span>
                )}
              </span>
              {LIBRARY_COLUMNS.filter((c) => c !== 'name').map((c) => (
                <span key={c} className="library-cell" data-column={c} style={{ width: COLUMN_WIDTH[c] }}>
                  {cellText(row, c)}
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <div className="library-foot">
        <div className="library-buttons">
          <button aria-label="New Symbol" data-layout="library.newSymbol" title="New Symbol" disabled={props.readOnly} onClick={props.onNewSymbol}>{Icon.newSymbol}</button>
          <button aria-label="New Folder" data-layout="library.newFolder" title="New Folder" disabled={props.readOnly} onClick={props.onNewFolder}>{Icon.newFolderSmall}</button>
          <button aria-label="Properties" data-layout="library.properties" title="Properties" disabled={props.readOnly} onClick={props.onProperties}>{Icon.properties}</button>
          <button aria-label="Delete" data-layout="library.delete" title="Delete" disabled={props.readOnly || props.selected.length === 0} onClick={() => props.onDelete(props.selected)}>{Icon.trashSmall}</button>
        </div>
        <div className="library-hscroll" ref={barRef} data-layout="library.hscroll" onScroll={syncScroll} aria-label="Library columns scroll">
          <div style={{ width: GRID_WIDTH, height: 1 }} />
        </div>
      </div>
      </div>
      {drag && (
        <div className="library-drag-ghost" style={{ left: drag.x + 10, top: drag.y + 6 }}>
          {drag.ids.length === 1 ? (rows.find((r) => r.id === drag.ids[0])?.name ?? '') : `${drag.ids.length} items`}
        </div>
      )}
    </div>
  );
}
