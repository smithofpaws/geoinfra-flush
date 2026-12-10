import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { popupPlacement, submenuPlacement } from '../../core/menuPlacement';

/** Uma entrada do menu: item, separador ou submenu (o menu do palco tem Arrange, Guides, Snapping, Grid e Motion Path). */
export type PopupEntry<T extends string> = T | 'separator' | { readonly submenu: string; readonly items: readonly (T | 'separator')[] };

interface PopupProps<T extends string> {
  at: { x: number; y: number };
  className: string;
  items: readonly PopupEntry<T>[];
  enabled?: ReadonlySet<T>;
  checked?: ReadonlySet<T>;
  /** O tamanho que o menu ocupa, para ficar dentro da janela; ausente: o menu mede a si mesmo (useLayoutEffect) antes de ser posicionado. */
  size?: { w: number; h: number };
  /** 'clamp' (padrão, o de sempre): prende o menu dentro da janela; 'flip' (menu do palco): abre para cima ou encosta na borda de baixo (popupPlacement). */
  placement?: 'clamp' | 'flip';
  onPick: (item: T) => void;
  onClose: () => void;
}

/**
 * Um menu solto na tela (o de contexto da linha, o do palco, o Modify Onion Markers): os itens na ordem, os que não valem desabilitados, os marcados com o
 * visto; Esc ou um clique fora fecham, e o Esc não passa adiante (não termina o caminho da Pen nem outro gesto). Submenus abrem à direita do item, ao passar o
 * mouse ou ao clicar.
 */
export function PopupMenu<T extends string>({ at, className, items, enabled, checked, size, placement = 'clamp', onPick, onClose }: PopupProps<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [measured, setMeasured] = useState<{ w: number; h: number } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => {
    const outside = (e: globalThis.PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);
  // Sem `size`, mede o menu depois de montar (escondido até posicionar) e posiciona na mesma pintura.
  useLayoutEffect(() => {
    if (size || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setMeasured((m) => (m && m.w === r.width && m.h === r.height ? m : { w: r.width, h: r.height }));
  }, [size, items]);
  const box = size ?? measured;
  const area = { width: window.innerWidth, height: window.innerHeight };
  const pos = !box
    ? { x: at.x, y: at.y }
    : placement === 'flip'
      ? popupPlacement(at, box, area)
      : { x: Math.max(4, Math.min(at.x, area.width - box.w)), y: Math.max(4, Math.min(at.y, area.height - box.h)) };
  return (
    <div ref={ref} className={`menu-dropdown ${className}`} role="menu" style={{ left: pos.x, top: pos.y, ...(box ? {} : { visibility: 'hidden' as const }) }} {...(className === 'stage-menu' ? { 'data-stage-menu': '' } : {})}>
      {items.map((entry, k) => {
        if (entry === 'separator') return <div key={k} className="menu-separator" />;
        if (typeof entry === 'object') {
          return (
            <PopupSubmenu<T>
              key={k}
              label={entry.submenu}
              items={entry.items}
              enabled={enabled}
              checked={checked}
              placement={placement}
              open={open === k}
              onOpen={() => setOpen(k)}
              onPick={onPick}
            />
          );
        }
        return (
          <button key={k} className={`menu-item${checked?.has(entry) ? ' checked' : ''}`} disabled={enabled ? !enabled.has(entry) : false} onMouseEnter={() => setOpen(null)} onClick={() => onPick(entry)}>
            <span>{entry}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Um item que abre um submenu: o submenu é filho do item, em posição fixa ao lado dele (submenuPlacement no modo 'flip'). Sem item habilitado dentro, aparece habilitado (como o Motion Path do original). */
function PopupSubmenu<T extends string>({ label, items, enabled, checked, placement, open, onOpen, onPick }: { label: string; items: readonly (T | 'separator')[]; enabled: ReadonlySet<T> | undefined; checked: ReadonlySet<T> | undefined; placement: 'clamp' | 'flip'; open: boolean; onOpen: () => void; onPick: (item: T) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const sub = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!open || !wrap.current || !sub.current) {
      setPos(null);
      return;
    }
    const item = wrap.current.getBoundingClientRect();
    const r = sub.current.getBoundingClientRect();
    const area = { width: window.innerWidth, height: window.innerHeight };
    const next = placement === 'flip' ? submenuPlacement({ x: item.left, y: item.top - 3, w: item.width, h: item.height }, { w: r.width, h: r.height }, area) : { x: item.right, y: item.top - 3 };
    setPos((p) => (p && p.x === next.x && p.y === next.y ? p : next));
  }, [open, placement]);
  return (
    <div ref={wrap} className="menu-item-wrap" onMouseEnter={onOpen}>
      <button className={`menu-item has-submenu${open ? ' open' : ''}`} onClick={onOpen}>
        <span>{label}</span>
        <span className="menu-shortcut">▸</span>
      </button>
      {open && (
        <div ref={sub} className="menu-dropdown popup-submenu" role="menu" style={{ left: pos?.x ?? 0, top: pos?.y ?? 0, ...(pos ? {} : { visibility: 'hidden' as const }) }}>
          {items.map((item, k) =>
            item === 'separator' ? (
              <div key={k} className="menu-separator" />
            ) : (
              <button key={k} className={`menu-item${checked?.has(item) ? ' checked' : ''}`} disabled={enabled ? !enabled.has(item) : false} onClick={() => onPick(item)}>
                <span>{item}</span>
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
