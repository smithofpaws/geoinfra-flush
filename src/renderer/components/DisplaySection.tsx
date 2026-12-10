// O corpo da seção DISPLAY do Properties de uma instância Movie Clip ou Button: a lista Blending (com os separadores do original, a marca no
// modo atual e em branco quando as instâncias selecionadas têm modos diferentes) e a caixa Cache as bitmap (indeterminada quando as instâncias têm valores
// diferentes; o clique liga todas).
// A regra (os modos, o que cada um faz, o valor do clique) vive em src/core/blend.ts e filters.ts; o App grava os passos "Blend Mode" e "Runtime Bitmap Caching".

import { useEffect, useRef, useState } from 'react';
import { BLEND_MODE_LIST, blendLabel, type BlendMode } from '../../core/blend';
import { cacheAsBitmapClick } from '../../core/filters';

export function DisplaySection(props: { blend: BlendMode | null; onBlend: (mode: BlendMode) => void; cache: boolean | null; onCache: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cacheBox = useRef<HTMLInputElement>(null);
  // O estado indeterminado só existe como propriedade do elemento.
  useEffect(() => {
    if (cacheBox.current) cacheBox.current.indeterminate = props.cache === null;
  }, [props.cache]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <>
      <div className="prop-row">
        <span className="prop-label">Blending:</span>
        <div className="style-list" ref={ref}>
          <button type="button" className="style-list-button" data-prop="blend-mode" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <span>{props.blend === null ? '' : blendLabel(props.blend)}</span>
          </button>
          {open && (
            <ul className="style-list-menu" role="listbox">
              {BLEND_MODE_LIST.map((item, k) =>
                item === 'separator' ? (
                  <li key={`s${k}`} role="separator" className="filter-menu-separator" />
                ) : (
                  <li
                    key={item.mode} role="option" aria-selected={item.mode === props.blend} data-blend-mode={item.mode}
                    className={`style-list-item${item.mode === props.blend ? ' current' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      if (item.mode !== props.blend) props.onBlend(item.mode);
                    }}
                  >
                    <span>{item.label}</span>
                  </li>
                ),
              )}
            </ul>
          )}
        </div>
      </div>
      <div className="prop-row">
        <label className="prop-check">
          <input type="checkbox" data-prop="cache-as-bitmap" ref={cacheBox} checked={props.cache === true} onChange={() => props.onCache(cacheAsBitmapClick(props.cache))} />
          Cache as bitmap
        </label>
      </div>
    </>
  );
}
