// O Screen Outline: a árvore das telas à esquerda do palco. A regra (linhas, teclado) é de core/screens.ts; aqui só se desenha e se ouve o mouse.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { SCREEN_OUTLINE_MAX_WIDTH, SCREEN_OUTLINE_MIN_WIDTH, type ScreenOutlineKey, type ScreenOutlineRow } from '../../core/screens';

export interface ScreenOutlineProps {
  rows: readonly ScreenOutlineRow[];
  width: number;
  /** A tela de cada linha desenhada numa miniatura de 47x33, por quem tem o documento (o palco da tela, com a sombra das mães). */
  drawThumbnail: (id: string, canvas: HTMLCanvasElement) => void;
  onPick: (id: string) => void;
  onToggle: (id: string) => void;
  onKey: (key: ScreenOutlineKey) => void;
  onResize: (width: number) => void;
}

const KEYS: readonly ScreenOutlineKey[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
/** Recuo de cada nível, em px. */
const INDENT = 13;

function Thumbnail({ id, draw }: { id: string; draw: ScreenOutlineProps['drawThumbnail'] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  // `draw` muda quando muda a timeline de alguma tela ou a do fundo: só então a miniatura é refeita.
  useLayoutEffect(() => {
    if (ref.current) draw(id, ref.current);
  }, [id, draw]);
  return <canvas ref={ref} className="screen-thumb" />;
}

export function ScreenOutline({ rows, width, drawThumbnail, onPick, onToggle, onKey, onResize }: ScreenOutlineProps) {
  // O painel "tem o foco" desde o aperto dentro dele até o aperto em outro lugar: a troca de tela refaz o palco e o foco do DOM não é de confiança, então a marca é nossa.
  const [active, setActive] = useState(false);
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => {
    const down = (e: globalThis.PointerEvent) => setActive(!!(e.target instanceof Element && e.target.closest('.screen-outline')));
    const key = (e: globalThis.KeyboardEvent) => {
      if (!active || !(KEYS as readonly string[]).includes(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      e.preventDefault();
      e.stopPropagation();
      keyRef.current(e.key as ScreenOutlineKey);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [active]);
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
  const atRoot = rows.find((r) => r.current)?.depth === 0;
  return (
    <>
      <div className={`screen-outline${active ? ' active' : ''}`} data-layout="screenOutline" style={{ width }}>
        {/* + e −: o os liga; aqui ficam com a aparência do original (− cinza na raiz) e inertes. */}
        <div className="screen-outline-bar">
          <button type="button" tabIndex={-1} title="Add Screen" data-screen-add>+</button>
          <button type="button" tabIndex={-1} title="Delete Screen" data-screen-delete disabled={atRoot}>{'−'}</button>
        </div>
        <div className="screen-outline-list" role="tree">
          {rows.map((row) => (
            <div
              key={row.id}
              role="treeitem"
              aria-selected={row.current}
              className={`screen-row${row.current ? ' current' : ''}`}
              data-screen={row.id}
              style={{ paddingLeft: 3 + row.depth * INDENT }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                onPick(row.id);
              }}
            >
              {row.depth > 0 && <span className={`guide${row.last ? ' last' : ''}`} style={{ left: 3 + (row.depth - 1) * INDENT + 4 }} />}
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
              <span className="screen-name">{row.name}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="screen-divider" data-layout="screenOutline.divider" onPointerDown={drag} />
    </>
  );
}
