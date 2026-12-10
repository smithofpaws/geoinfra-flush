// A lista de zoom da barra de edição: um campo editável com a lista Fit in Window, Show Frame, Show All e 25 a 800%, como o ComboBox do original.
// Nenhuma regra mora aqui: o texto mostrado, o que cada item faz e o que o texto digitado vale são de core/view.ts (zoomListText, parseZoomInput).
import { useEffect, useRef, useState } from 'react';
import { ZOOM_LIST_ITEMS } from '../../core/view';

interface Props {
  /** O que a lista mostra (o nome do item escolhido nela ou a porcentagem). */
  text: string;
  onChoose: (item: string) => void;
  /** Texto digitado + Enter; o App decide o que vale (parseZoomInput) e o campo volta ao texto que ele mostra. */
  onTyped: (text: string) => void;
}

export function ZoomCombo({ text, onChoose, onTyped }: Props) {
  const [open, setOpen] = useState(false);
  /** O que está sendo digitado; null = o campo mostra `text`. */
  const [draft, setDraft] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // O Esc que fecha a lista é só dela: na captura, antes do teclado do App (que terminaria o caminho da Pen e esconderia a Subselection).
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  return (
    <div className="zoom-combo" data-layout="editbar.zoom" ref={rootRef}>
      <input
        className="zoom-input"
        aria-label="Zoom"
        spellCheck={false}
        value={draft ?? text}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (draft !== null) onTyped(draft);
            setDraft(null);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
      <button className="zoom-arrow" aria-label="Zoom list" tabIndex={-1} onClick={() => setOpen((v) => !v)}>
        <svg width="7" height="5" viewBox="0 0 7 5"><path d="M0 0h7L3.5 5z" fill="currentColor" /></svg>
      </button>
      {open && (
        <div className="zoom-list" role="listbox">
          {ZOOM_LIST_ITEMS.map((item) => (
            <button
              key={item}
              role="option"
              aria-selected={item === text}
              className="zoom-list-item"
              onClick={() => {
                setOpen(false);
                setDraft(null);
                onChoose(item);
              }}
            >
              {item}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
