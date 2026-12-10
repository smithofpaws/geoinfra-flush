import { useEffect, useRef, useState } from 'react';
import type { ExportHtmlRequest } from '../exportActions';

/**
 * A janela Export HTML Canvas (extensão do Flush): Title (o título da página, proposto pelo nome do arquivo) e a caixa Fit to window (o canvas ocupa a janela mantendo a proporção do palco).
 * Enter = OK e Esc = Cancel. Modal dentro da janela, com as classes da Export Image; cores só pelos tokens de styles.css.
 */
export function ExportHtmlDialog({ request }: { request: ExportHtmlRequest }) {
  const [title, setTitle] = useState(request.title);
  const [fit, setFit] = useState(request.fitToWindow);
  const closed = useRef(false);
  const latest = useRef({ title, fit });
  latest.current = { title, fit };

  const cancel = () => {
    if (closed.current) return;
    closed.current = true;
    request.answer(null);
  };
  const ok = () => {
    if (closed.current) return;
    closed.current = true;
    request.answer({ title: latest.current.title, fitToWindow: latest.current.fit });
  };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="modal-backdrop">
      <div className="modal exp-dialog" role="dialog" aria-modal="true" data-dialog="export-html">
        <p className="modal-title">Export HTML Canvas</p>
        <div className="exp-grid">
          <span className="exp-label">Title:</span>
          <input
            type="text"
            className="exp-field"
            data-field="title"
            value={title}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
          />
          <span />
          <div className="exp-checks">
            <label className="exp-check">
              <input type="checkbox" data-field="fit" checked={fit} onChange={(e) => setFit(e.target.checked)} />
              Fit to window
            </label>
          </div>
        </div>
        <div className="modal-buttons exp-buttons">
          <button type="button" className="modal-button default" data-answer="ok" onClick={ok}>OK</button>
          <button type="button" className="modal-button" data-answer="cancel" onClick={cancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
