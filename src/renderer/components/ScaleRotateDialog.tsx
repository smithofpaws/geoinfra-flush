import { useEffect, useRef, useState } from 'react';
import { APP_NAME } from '../../core/packaging';

/**
 * A janela Modify > Transform > Scale and Rotate...: Scale (%) e Rotate (degrees), OK e Cancel. Abre com o Scale focado e o texto selecionado; Enter é o OK e
 * Esc o Cancel. O que cada campo significa (e o aviso "Type a number.", que só o OK fecha) é do core (readScaleRotateFields); `onOk` devolve o aviso
 * ou null quando aplicou e a janela fecha. Modal dentro da janela, como as outras.
 */
export function ScaleRotateDialog(props: {
  scale: string;
  rotate: string;
  onOk: (scaleText: string, rotateText: string) => string | null;
  onCancel: () => void;
}) {
  const [scale, setScale] = useState(props.scale);
  const [rotate, setRotate] = useState(props.rotate);
  const [alert, setAlert] = useState<string | null>(null);
  const scaleInput = useRef<HTMLInputElement | null>(null);
  const rotateInput = useRef<HTMLInputElement | null>(null);
  const latest = useRef({ scale, rotate, alert, props });
  latest.current = { scale, rotate, alert, props };

  useEffect(() => {
    scaleInput.current?.focus();
    scaleInput.current?.select();
  }, []);

  const ok = () => {
    const now = latest.current;
    const answer = now.props.onOk(now.scale, now.rotate);
    if (answer !== null) setAlert(answer);
  };
  const closeAlert = () => {
    setAlert(null);
    queueMicrotask(() => {
      scaleInput.current?.focus();
      scaleInput.current?.select();
    });
  };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        // O aviso só se resolve com OK, como no original: o Esc não o fecha; sem ele, o Esc é o Cancel.
        if (!now.alert) now.props.onCancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        if (now.alert) closeAlert();
        else if (e.target instanceof HTMLButtonElement) e.target.click();
        else ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="modal-backdrop" data-dialog="scale-and-rotate">
      <div className="modal sr-dialog" role="dialog" aria-modal="true" aria-label="Scale and Rotate">
        <div className="symbol-dialog-title">Scale and Rotate</div>
        <div className="sr-grid">
          <label className="sr-label" htmlFor="sr-scale"><u>S</u>cale:</label>
          <input id="sr-scale" ref={scaleInput} type="text" className="sr-field" data-field="scale" value={scale} autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setScale(e.target.value)} />
          <span className="sr-unit">%</span>
          <label className="sr-label" htmlFor="sr-rotate"><u>R</u>otate:</label>
          <input id="sr-rotate" ref={rotateInput} type="text" className="sr-field" data-field="rotate" value={rotate} autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setRotate(e.target.value)} />
          <span className="sr-unit">degrees</span>
        </div>
        <div className="modal-buttons">
          <button className="modal-button default" data-field="ok" onClick={ok}>OK</button>
          <button className="modal-button" data-field="cancel" onClick={props.onCancel}>Cancel</button>
        </div>
      </div>
      {alert !== null && (
        <div className="modal-backdrop" data-dialog="scale-and-rotate-alert">
          <div className="modal layer-alert" role="alertdialog" aria-modal="true">
            <div className="symbol-dialog-title">{APP_NAME}</div>
            <p className="modal-text">{alert}</p>
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="ok" autoFocus onClick={closeAlert}>OK</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
