import { useEffect, useRef, useState } from 'react';
import type { ExpandFields, SoftenFields } from '../../core/expandSoftenDialog';
import type { ExpandSoftenDialogState } from '../expandSoftenActions';
import { APP_NAME } from '../../core/packaging';

/**
 * As janelas Modify > Shape > Expand Fill... e Soften Fill Edges...: Distance (e Number of steps no Soften) como texto livre (nada é conferido ao digitar
 * nem no Tab), Direction com Expand e Inset, OK e Cancel na coluna da direita, sem Preview. Abre com a Distance focada e o texto selecionado; Enter é o OK e Esc o
 * Cancel. A conferência do OK é do core (checkExpandFields e checkSoftenFields): `onOk*` devolve o aviso e o campo recusado, ou null quando aplicou; o aviso só fecha
 * com OK e o foco volta ao campo recusado com o texto selecionado. Modal dentro da janela, como o Scale and Rotate.
 */
export function ExpandSoftenDialog(props: {
  state: ExpandSoftenDialogState;
  onOkExpand: (f: ExpandFields) => { readonly alert: string; readonly field: 'distance' } | null;
  onOkSoften: (f: SoftenFields) => { readonly alert: string; readonly field: 'steps' | 'distance' } | null;
  onCancel: () => void;
}) {
  const soften = props.state.kind === 'soften';
  const [distance, setDistance] = useState(props.state.fields.distance);
  const [steps, setSteps] = useState(props.state.kind === 'soften' ? props.state.fields.steps : '');
  const [inset, setInset] = useState(props.state.fields.inset);
  const [alert, setAlert] = useState<{ text: string; field: 'steps' | 'distance' } | null>(null);
  const inputs = { distance: useRef<HTMLInputElement | null>(null), steps: useRef<HTMLInputElement | null>(null) };
  const latest = useRef({ distance, steps, inset, alert, props });
  latest.current = { distance, steps, inset, alert, props };

  const focusField = (field: 'steps' | 'distance') => {
    const el = inputs[field].current;
    el?.focus();
    el?.select();
  };
  useEffect(() => focusField('distance'), []);

  const ok = () => {
    const now = latest.current;
    const answer = soften
      ? now.props.onOkSoften({ distance: now.distance, steps: now.steps, inset: now.inset })
      : now.props.onOkExpand({ distance: now.distance, inset: now.inset });
    if (answer !== null) setAlert({ text: answer.alert, field: answer.field });
  };
  const closeAlert = () => {
    const field = latest.current.alert?.field ?? 'distance';
    setAlert(null);
    queueMicrotask(() => focusField(field));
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

  const title = soften ? 'Soften Fill Edges' : 'Expand Fill';
  return (
    <div className="modal-backdrop" data-dialog={soften ? 'soften-fill-edges' : 'expand-fill'}>
      <div className="modal exs-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="symbol-dialog-title">{title}</div>
        <div className="exs-body">
          <div className="exs-grid">
            <label className="exs-label" htmlFor="exs-distance"><u>D</u>istance:</label>
            <input id="exs-distance" ref={inputs.distance} type="text" className="exs-field" data-field="distance" value={distance} autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDistance(e.target.value)} />
            {soften && (
              <>
                <label className="exs-label" htmlFor="exs-steps"><u>N</u>umber of steps:</label>
                <input id="exs-steps" ref={inputs.steps} type="text" className="exs-field" data-field="steps" value={steps} autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setSteps(e.target.value)} />
              </>
            )}
            <span className="exs-label" id="exs-direction">Di<u>r</u>ection:</span>
            <div className="exs-radios" role="radiogroup" aria-labelledby="exs-direction">
              <label className="exs-radio"><input type="radio" name="exs-direction" data-direction="expand" checked={!inset} onChange={() => setInset(false)} /> Expand</label>
              <label className="exs-radio"><input type="radio" name="exs-direction" data-direction="inset" checked={inset} onChange={() => setInset(true)} /> Inset</label>
            </div>
          </div>
          <div className="exs-buttons">
            <button className="modal-button default" data-field="ok" onClick={ok}>OK</button>
            <button className="modal-button" data-field="cancel" onClick={props.onCancel}>Cancel</button>
          </div>
        </div>
      </div>
      {alert !== null && (
        <div className="modal-backdrop" data-dialog="expand-soften-alert">
          <div className="modal layer-alert" role="alertdialog" aria-modal="true">
            <div className="symbol-dialog-title">{APP_NAME}</div>
            <p className="modal-text">{alert.text}</p>
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="ok" autoFocus onClick={closeAlert}>OK</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
