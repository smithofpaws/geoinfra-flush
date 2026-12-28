import { useEffect, useRef } from 'react';
import { APP_NAME } from '../../core/packaging';

/**
 * A janela Edit > Paste Special...: a lista "As:" com o formato que se pode colar (o desenho copiado no programa, ou o bitmap que outro programa
 * copiou, quando é mais novo), OK e Cancel; Enter é o OK e Esc o Cancel. Abrir e cancelar não mudam nada. Modal dentro da janela, como as outras.
 */
export function PasteSpecialDialog(props: { image: boolean; onOk: () => void; onCancel: () => void }) {
  const ok = useRef<HTMLButtonElement | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    ok.current?.focus();
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        latest.current.onCancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        if (e.target instanceof HTMLButtonElement) e.target.click();
        else latest.current.onOk();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const format = props.image ? 'Device Independent Bitmap' : `${APP_NAME} Drawing`;
  return (
    <div className="modal-backdrop" data-dialog="paste-special">
      <div className="modal sr-dialog" role="dialog" aria-modal="true" aria-label="Paste Special">
        <div className="symbol-dialog-title">Paste Special</div>
        <label htmlFor="ps-as">As:</label>
        <select id="ps-as" className="sr-field ps-list" data-field="as" size={3} value={format} onChange={() => undefined}>
          <option value={format}>{format}</option>
        </select>
        <div className="modal-buttons">
          <button ref={ok} className="modal-button default" data-field="ok" onClick={props.onOk}>OK</button>
          <button className="modal-button" data-field="cancel" onClick={props.onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
