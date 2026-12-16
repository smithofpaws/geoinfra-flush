// O Screen Outline: a árvore das telas à esquerda do palco. A regra (linhas, teclado, lugar do arraste, menu) é de core/screens.ts e core/screenEdit.ts; aqui só se desenha e se ouve o mouse.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { ScreenDrop, ScreenDropMark, ScreenDropPointer, ScreenInsertMode } from '../../core/screenEdit';
import { SCREEN_OUTLINE_MAX_WIDTH, SCREEN_OUTLINE_MIN_WIDTH, type ScreenMenuItem, type ScreenMenuView, type ScreenOutlineKey, type ScreenOutlineRow } from '../../core/screens';
import { PopupMenu } from './PopupMenu';
import { ScreenNameInput } from './ScreenNameInput';

export interface ScreenOutlineProps {
  rows: readonly ScreenOutlineRow[];
  width: number;
  /** A tela de cada linha desenhada numa miniatura de 47x33, por quem tem o documento (o palco da tela, com a sombra das mães). */
  drawThumbnail: (id: string, canvas: HTMLCanvasElement) => void;
  onPick: (id: string) => void;
  onToggle: (id: string) => void;
  onKey: (key: ScreenOutlineKey) => void;
  onResize: (width: number) => void;
  /** O + vale (só na apresentação) e o que ele e o − pedem. */
  canInsert: boolean;
  onInsert: (mode: ScreenInsertMode) => void;
  onDelete: () => void;
  /** O nome novo de uma tela; false = recusado (o aviso já foi mostrado e o campo fica aberto). */
  onRename: (id: string, name: string) => boolean;
  /** Onde a linha arrastada cairia com o mouse ali (null = lugar nenhum) e a soltura. */
  dropAt: (dragged: string, pointer: ScreenDropPointer) => { readonly drop: ScreenDrop; readonly mark: ScreenDropMark } | null;
  onMove: (id: string, drop: ScreenDrop) => void;
  /** O menu de contexto da linha e o que um item dele faz. */
  menuFor: (id: string) => ScreenMenuView;
  onMenu: (item: ScreenMenuItem, id: string) => void;
  /** O painel tem o foco (a marca é do App: o Insert do menu a liga e o Edit > Clear fica cinza com ela). */
  active: boolean;
  onActiveChange: (active: boolean) => void;
  /** O F2 e o menu pedem o campo do nome da tela `id`; `seq` distingue pedidos repetidos. */
  renameRequest: { readonly id: string; readonly seq: number } | null;
}

const KEYS: readonly ScreenOutlineKey[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete', 'Backspace', 'F2'];
/** Recuo de cada nível, em px. */
const INDENT = 13;
/** Padding esquerdo da linha do nível 0. */
const ROW_PAD = 3;
/** Quanto o mouse anda, em px, antes de o aperto virar arraste. */
const DRAG_START = 3;
/** Altura da linha se ainda não há uma medida. */
const ROW_HEIGHT = 50;
/** O indicador: 2 px de altura, a 1 px do topo da linha (borda de cima) ou a 3 px da base (borda de baixo); com `inside`, começa 7 px antes do nome da linha de cima. */
const MARK_TOP = 1;
const MARK_BOTTOM = 3;
const MARK_BEFORE_NAME = 7;

function Thumbnail({ id, draw }: { id: string; draw: ScreenOutlineProps['drawThumbnail'] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // `draw` muda quando muda a timeline de alguma tela ou a do fundo: só então a miniatura é refeita.
  useLayoutEffect(() => {
    if (ref.current) draw(id, ref.current);
  }, [id, draw]);
  return <canvas ref={ref} className="screen-thumb" />;
}

/** O arraste em curso: a linha apertada, onde o aperto começou e se já passou do limite. */
interface Armed {
  id: string;
  x: number;
  y: number;
  moved: boolean;
}
/** O que o arraste mostra: o indicador (posição na lista) e se o mouse saiu da caixa do painel (a soltura não faz nada). */
interface DragView {
  mark: { top: number; left: number } | null;
  outside: boolean;
}

export function ScreenOutline(props: ScreenOutlineProps) {
  const { rows, width, drawThumbnail, onPick, onToggle, onResize, active, onActiveChange } = props;
  const latest = useRef(props);
  latest.current = props;
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const armed = useRef<Armed | null>(null);
  const [dragView, setDragView] = useState<DragView | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; id: string } | null>(null);
  // O pedido de renomear que já estava no App ao montar (o painel escondido e mostrado) não abre campo nenhum.
  const seenRename = useRef(props.renameRequest?.seq ?? 0);
  useEffect(() => {
    const request = props.renameRequest;
    if (!request || request.seq === seenRename.current) return;
    seenRename.current = request.seq;
    setEditing(request.id);
  }, [props.renameRequest]);
  useEffect(() => {
    if (editing !== null && !rows.some((r) => r.id === editing)) setEditing(null);
  }, [rows, editing]);
  // O painel "tem o foco" desde o aperto dentro dele (ou no menu dele) até o aperto em outro lugar: a troca de tela refaz o palco e o foco do DOM não é de confiança, então a marca é do App.
  useEffect(() => {
    const down = (e: globalThis.PointerEvent) => latest.current.onActiveChange(!!(e.target instanceof Element && e.target.closest('.screen-outline, .screen-context-menu')));
    const key = (e: globalThis.KeyboardEvent) => {
      if (!latest.current.active || !(KEYS as readonly string[]).includes(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current.onKey(e.key as ScreenOutlineKey);
    };
    // O botão solto fora da lista (sem captura, antes de o arraste começar) desarma o aperto: o mouse que volta a andar sobre a lista não arrasta nada.
    const up = () => {
      armed.current = null;
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerup', up);
    };
  }, []);
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const start = e.clientX;
    const from = width;
    const move = (m: globalThis.PointerEvent) => onResize(Math.max(SCREEN_OUTLINE_MIN_WIDTH, Math.min(SCREEN_OUTLINE_MAX_WIDTH, from + m.clientX - start)));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // ---- o arraste de uma linha ----
  const outsidePanel = (e: { clientX: number; clientY: number }): boolean => {
    const box = panelRef.current?.getBoundingClientRect();
    return !box || e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
  };
  /** O ponteiro como o core o entende: a linha sob o mouse, a metade dela e se o x passou do começo do nome dessa linha. */
  const pointerOf = (e: { clientX: number; clientY: number }): ScreenDropPointer => {
    const list = listRef.current!;
    const els = list.querySelectorAll<HTMLElement>('.screen-row');
    const h = els[0]?.offsetHeight || ROW_HEIGHT;
    const y = e.clientY - list.getBoundingClientRect().top + list.scrollTop;
    const row = Math.floor(y / h);
    const nameLeft = els[row]?.querySelector('.screen-name, .screen-name-edit')?.getBoundingClientRect().left ?? Infinity;
    return { row, lower: y / h - row >= 0.5, pastName: e.clientX >= nameLeft };
  };
  /** Onde o indicador fica na lista, em px, para a marca do core. */
  const markPosition = (mark: ScreenDropMark): { top: number; left: number } => {
    const list = listRef.current!;
    const els = list.querySelectorAll<HTMLElement>('.screen-row');
    const h = els[0]?.offsetHeight || ROW_HEIGHT;
    const row = rows[mark.row]!;
    const top = mark.edge === 'top' ? mark.row * h + MARK_TOP : (mark.row + 1) * h - MARK_BOTTOM;
    if (!mark.inside) return { top, left: ROW_PAD + row.depth * INDENT };
    const name = els[mark.row]?.querySelector('.screen-name, .screen-name-edit')?.getBoundingClientRect().left ?? 0;
    return { top, left: name - list.getBoundingClientRect().left - MARK_BEFORE_NAME };
  };
  const hit = (a: Armed, e: { clientX: number; clientY: number }) => (outsidePanel(e) ? null : props.dropAt(a.id, pointerOf(e)));
  const atRoot = rows.find((r) => r.current)?.depth === 0;
  const menuView = menu ? props.menuFor(menu.id) : null;
  return (
    <>
      <div ref={panelRef} className={`screen-outline${active ? ' active' : ''}${dragView?.outside ? ' drag-outside' : ''}`} data-layout="screenOutline" style={{ width }}>
        <div className="screen-outline-bar">
          <button type="button" tabIndex={-1} title="Add Screen" data-screen-add disabled={!props.canInsert} onClick={() => props.canInsert && props.onInsert('screen')}>+</button>
          <button type="button" tabIndex={-1} title="Delete Screen" data-screen-delete disabled={atRoot} onClick={() => !atRoot && props.onDelete()}>{'−'}</button>
        </div>
        <div
          ref={listRef}
          className="screen-outline-list"
          role="tree"
          onContextMenu={(e) => e.preventDefault()}
          onPointerMove={(e) => {
            const a = armed.current;
            if (!a) return;
            if (!a.moved && Math.hypot(e.clientX - a.x, e.clientY - a.y) < DRAG_START) return;
            // O mouse só fica preso à lista quando o arraste começa: preso desde o aperto, o clique e o duplo clique da linha mudariam de alvo.
            if (!a.moved) e.currentTarget.setPointerCapture(e.pointerId);
            a.moved = true;
            const found = hit(a, e);
            setDragView({ mark: found ? markPosition(found.mark) : null, outside: outsidePanel(e) });
          }}
          onPointerUp={(e) => {
            const a = armed.current;
            armed.current = null;
            if (!a?.moved) return;
            const found = hit(a, e);
            setDragView(null);
            if (found) props.onMove(a.id, found.drop);
          }}
          onPointerCancel={() => {
            armed.current = null;
            setDragView(null);
          }}
        >
          {rows.map((row) => (
            <div
              key={row.id}
              role="treeitem"
              aria-selected={row.current}
              className={`screen-row${row.current ? ' current' : ''}`}
              data-screen={row.id}
              style={{ paddingLeft: ROW_PAD + row.depth * INDENT }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                onPick(row.id);
                armed.current = { id: row.id, x: e.clientX, y: e.clientY, moved: false };
              }}
              onContextMenu={(e) => {
                // O botão direito escolhe a linha, dá o foco ao painel e abre o menu dela; no vazio da lista só o menu do sistema é barrado.
                e.preventDefault();
                e.stopPropagation();
                onPick(row.id);
                onActiveChange(true);
                setMenu({ at: { x: e.clientX, y: e.clientY }, id: row.id });
              }}
            >
              {row.depth > 0 && <span className={`guide${row.last ? ' last' : ''}`} style={{ left: ROW_PAD + (row.depth - 1) * INDENT + 4 }} />}
              <span
                className={`screen-box${row.hasChildren ? '' : ' none'}`}
                data-screen-box={row.id}
                onPointerDown={(e) => {
                  // A caixa abre e fecha sem trocar de tela.
                  e.stopPropagation();
                  if (e.button === 0 && row.hasChildren) onToggle(row.id);
                }}
              >
                {row.hasChildren ? (row.open ? '−' : '+') : ''}
              </span>
              <Thumbnail id={row.id} draw={drawThumbnail} />
              {editing === row.id ? (
                <ScreenNameInput className="screen-name-edit" label="Screen name" value={row.name} autoFocus onCommit={(name) => props.onRename(row.id, name)} onDone={() => setEditing(null)} />
              ) : (
                <span className="screen-name" onDoubleClick={() => setEditing(row.id)}>
                  {row.name}
                </span>
              )}
            </div>
          ))}
          {dragView?.mark && <div className="screen-drop-mark" data-screen-drop style={{ top: dragView.mark.top, left: dragView.mark.left }} />}
        </div>
      </div>
      <div className="screen-divider" data-layout="screenOutline.divider" onPointerDown={drag} />
      {menu && menuView && (
        <PopupMenu<ScreenMenuItem>
          at={menu.at}
          className="screen-context-menu"
          items={menuView.items}
          enabled={menuView.enabled}
          checked={menuView.checked}
          onPick={(item) => {
            setMenu(null);
            props.onMenu(item, menu.id);
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
