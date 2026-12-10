import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TAB_DRAG_START_PX, overflowMenuItems, tabDropIndex, tabStripLayout } from '../../core/openDocuments';
import { Icon } from '../icons';

export interface DocumentTabsProps {
  /** As abas (vistas) na ordem da barra, com o título pronto (viewTitle: nome, `:2` e o asterisco). */
  entries: readonly { readonly id: number; readonly title: string }[];
  /** O documento da frente (com a aba do filme na frente, o documento por trás dela continua sendo este). */
  current: number;
  onActivate: (id: number) => void;
  onClose: (id: number) => void;
  /** Arraste: a aba `id` passa para o índice `toIndex` das abas; não a traz para a frente. */
  onMove: (id: number, toIndex: number) => void;
  /** O filme do Test Movie aberto como aba (Open test movie in tabs): fica no fim da barra, depois das abas de documento. */
  movieTab: { title: string; active: boolean } | null;
  onMovieTabActive: (active: boolean) => void;
  onCloseMovieTab: () => void;
}

interface TabDrag {
  readonly id: number;
  readonly startX: number;
  moved: boolean;
}

/**
 * A barra de abas de documento. As abas não encolhem (cada uma tem a largura do nome, com 1 px de divisor); quando não cabem aparece o botão >> à
 * direita e a faixa rola até a aba da frente (tabStripLayout, como o original). O clique age ao soltar, o arraste começa a 3 px e reordena passando de cada
 * aba cujo meio o mouse cruzou; o × fecha sem ativar. Nenhuma regra mora aqui: a conta é de core/openDocuments.ts.
 */
export function DocumentTabs(props: DocumentTabsProps) {
  const { entries, current } = props;
  const barRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const movieRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<number, HTMLDivElement>());
  const [barWidth, setBarWidth] = useState(0);
  const [movieWidth, setMovieWidth] = useState(0);
  const [widthById, setWidthById] = useState<ReadonlyMap<number, number>>(() => new Map());
  const [scroll, setScroll] = useState(0);
  const [menu, setMenu] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const drag = useRef<TabDrag | null>(null);

  // A largura da barra e das abas (que mudam com o nome, o asterisco e a janela): medidas depois de cada renderização, antes de pintar.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => setBarWidth(bar.clientWidth));
    observer.observe(bar);
    setBarWidth(bar.clientWidth);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const next = new Map<number, number>();
    for (const e of entries) next.set(e.id, tabRefs.current.get(e.id)?.getBoundingClientRect().width ?? 0);
    setWidthById((old) => (old.size === next.size && [...next].every(([id, w]) => Math.abs((old.get(id) ?? -1) - w) < 0.01) ? old : next));
    const movie = movieRef.current?.getBoundingClientRect().width ?? 0;
    setMovieWidth((w) => (Math.abs(w - movie) < 0.01 ? w : movie));
  });

  const widths = entries.map((e) => widthById.get(e.id) ?? 0);
  const show = entries.findIndex((e) => e.id === current);
  const avail = Math.max(0, barWidth - (props.movieTab ? movieWidth + 1 : 0));
  // Enquanto a barra não foi medida (largura 0) nada transborda: sem isso a faixa de 0 px rolaria de um lado para o outro.
  const layout = tabStripLayout(widths, barWidth > 0 ? avail : Number.POSITIVE_INFINITY, scroll, show);
  useLayoutEffect(() => {
    if (layout.scroll !== scroll) setScroll(layout.scroll);
  }, [layout.scroll, scroll]);

  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('.tabs-more-wrap')) setMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setMenu(false);
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [menu]);

  const activate = (id: number) => {
    if (props.movieTab?.active) props.onMovieTabActive(false);
    if (id !== current) props.onActivate(id);
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>, id: number) => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest('.tab-close'))) return;
    drag.current = { id, startX: e.clientX, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const strip = stripRef.current;
    if (!d || !strip) return;
    if (!d.moved && Math.abs(e.clientX - d.startX) < TAB_DRAG_START_PX) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(d.id);
    }
    const from = entries.findIndex((t) => t.id === d.id);
    if (from < 0) return;
    // A posição do mouse na faixa (com a rolagem): as abas medem o meio na mesma conta do core.
    const x = e.clientX - strip.getBoundingClientRect().left + layout.scroll;
    const to = tabDropIndex(layout.lefts, widths, from, x);
    if (to !== from) props.onMove(d.id, to);
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    setDragging(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d && !d.moved) activate(d.id);
  };

  // Primeira aba à vista (cortada pela rolagem) e a última visível: as caixas que o medida do original mede (doc.tab.first e doc.tab.last).
  const visibleIndexes = entries.map((_, i) => i).filter((i) => layout.lefts[i]! + widths[i]! - layout.scroll > 0 && layout.lefts[i]! - layout.scroll < layout.visible);
  const firstShown = visibleIndexes[0];
  const lastShown = visibleIndexes.at(-1);
  const firstPart =
    layout.overflow && firstShown !== undefined
      ? [{ id: 'doc.tab.first', x: Math.max(0, layout.lefts[firstShown]! - layout.scroll), y: 0, w: Math.round(Math.min(layout.visible, layout.lefts[firstShown]! + widths[firstShown]! - layout.scroll) - Math.max(0, layout.lefts[firstShown]! - layout.scroll)), h: 19 }]
      : null;
  const aliasOf = (i: number, tail: string) => {
    const aliases: string[] = [];
    if (entries[i]!.id === current && !props.movieTab?.active) aliases.push(`doc.tab${tail}`);
    if (i === lastShown) aliases.push(`doc.tab.last${tail}`);
    return aliases.length > 0 ? aliases.join(' ') : undefined;
  };

  return (
    <div className="document-tabs" data-layout="doc.tabbar" ref={barRef}>
      <div
        className="document-tab-strip"
        ref={stripRef}
        style={layout.overflow ? { width: layout.visible } : undefined}
        {...(firstPart ? { 'data-layout-parts': JSON.stringify(firstPart) } : {})}
      >
        <div className="document-tab-track" style={{ transform: `translateX(${-layout.scroll}px)` }}>
          {entries.map((entry, i) => {
            const title = entry.title;
            const front = entry.id === current && !props.movieTab?.active;
            return (
              <div
                key={entry.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(entry.id, el);
                  else tabRefs.current.delete(entry.id);
                }}
                className={`document-tab${front ? ' active' : ''}${dragging === entry.id ? ' dragging' : ''}`}
                data-layout={`doc.tab.${i + 1}`}
                data-layout-alias={aliasOf(i, '')}
                data-tab-id={entry.id}
                title={title}
                onPointerDown={(e) => down(e, entry.id)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
              >
                <span data-layout={`doc.tab.${i + 1}.label`} data-layout-alias={aliasOf(i, '.label')}>{title}</span>
                <button className="tab-close" data-layout={`doc.tab.${i + 1}.close`} data-layout-alias={aliasOf(i, '.close')} title="Close" onClick={() => props.onClose(entry.id)}>{Icon.close}</button>
              </div>
            );
          })}
        </div>
      </div>
      {/* Open test movie in tabs: o filme é uma aba `<arquivo>.swf` depois das abas dos documentos; o × e o Ctrl+W a fecham. */}
      {props.movieTab && (
        <div ref={movieRef} className={`document-tab movie-tab${props.movieTab.active ? ' active' : ''}`} data-layout="doc.movieTab" onPointerDown={() => props.onMovieTabActive(true)}>
          <span data-layout="doc.movieTab.label">{props.movieTab.title}</span>
          <button className="tab-close" data-layout="doc.movieTab.close" title="Close" onClick={props.onCloseMovieTab}>{Icon.close}</button>
        </div>
      )}
      {layout.overflow && (
        <div className="tabs-more-wrap">
          <button className="tabs-more" data-layout="doc.tabs.more" title="Documents" aria-haspopup="menu" onClick={() => setMenu((open) => !open)}>
            <svg data-layout="doc.tabs.more.icon" width="12" height="7" viewBox="0 0 12 7" fill="none" stroke="currentColor" strokeWidth="1.4">
              <path d="M1 .5 L4.5 3.5 L1 6.5 M6.5 .5 L10 3.5 L6.5 6.5" />
            </svg>
          </button>
          {menu && (
            <div className="menu-dropdown tabs-more-menu" role="menu">
              {overflowMenuItems({ tabs: entries.map((e) => e.id), opened: [], used: [], current }, (id) => entries.find((e) => e.id === id)!.title).map((item) => (
                <button
                  key={item.id}
                  className={`menu-item${item.checked ? ' checked' : ''}`}
                  data-document={item.id}
                  onClick={() => {
                    setMenu(false);
                    activate(item.id);
                  }}
                >
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
