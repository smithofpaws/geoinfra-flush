import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ADV_SLIDER_TRACK_PX, ADV_STRENGTH_RANGE, advancedField, diffFieldEdit, editAdvancedField, sliderValue } from '../../core/advancedDialog';
import type { OptimizeDialogFields } from '../../core/optimizeDialog';
import { APP_NAME } from '../../core/packaging';

/**
 * A janela Optimize Curves: o campo da força conferido a cada tecla (core/advancedDialog.ts, o mesmo do Advanced Smooth), a seta com o slider
 * relativo, "Show totals message", Preview, OK e Cancel. O Preview roda ao confirmar um valor (sair do campo, slider fechado, Preview) e quem o roda é o
 * App (`onConfirm`); a caixa de totais não confirma. Modal dentro da janela, como o Advanced Smooth; o fundo não escurece para o palco mostrar o Preview.
 * A ordem do DOM é a do Tab do original (campo, Show totals message, Cancel, OK, Preview); a grade põe cada controle no lugar.
 */
export function OptimizeDialog(props: {
  open: OptimizeDialogFields;
  onConfirm: (fields: OptimizeDialogFields) => void;
  onOk: (fields: OptimizeDialogFields) => void;
  onCancel: () => void;
}) {
  const [fields, setFields] = useState<OptimizeDialogFields>(props.open);
  const [alert, setAlert] = useState<string | null>(null);
  const [slider, setSlider] = useState<{ startY: number; start: number } | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  /** Onde o cursor fica depois do próximo render (devolvido por editAdvancedField). */
  const caret = useRef<number | null>(null);
  /** Depois de OK ou Cancel nada mais confirma (o blur do campo que perde o foco ao fechar). */
  const closed = useRef(false);

  const latest = useRef({ fields, alert, props });
  latest.current = { fields, alert, props };

  useLayoutEffect(() => {
    const at = caret.current;
    if (at === null) return;
    caret.current = null;
    input.current?.setSelectionRange(at, at);
  });

  // O foco inicial no campo, com o texto todo selecionado.
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  const confirm = (next: OptimizeDialogFields) => {
    if (!closed.current) latest.current.props.onConfirm(next);
  };
  const ok = () => {
    closed.current = true;
    // Pelo ref: o listener de teclado (Enter/Esc) é registrado uma vez e chama estas funções do 1º render, com props velhas.
    latest.current.props.onOk(latest.current.fields);
  };
  const cancel = () => {
    closed.current = true;
    latest.current.props.onCancel();
  };
  const closeAlert = () => {
    setAlert(null);
    // O aviso não conta como confirmação do campo; ao fechar, o foco volta a ele.
    queueMicrotask(() => {
      input.current?.focus();
      input.current?.select();
    });
  };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt || closed.current) return;
      const now = latest.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        // O aviso só se resolve com OK, como no original: o Esc não o fecha; sem ele, o Esc é o Cancel.
        if (!now.alert) cancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        if (now.alert) {
          e.preventDefault();
          closeAlert();
          return;
        }
        // Enter num botão aperta o botão (o clique dele, feito aqui para valer também sem o keypress); no resto é o OK.
        const target = e.target as HTMLElement | null;
        e.preventDefault();
        if (target instanceof HTMLButtonElement) target.click();
        else ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onType = (text: string) => {
    const field = latest.current.fields.strength;
    const { selection, inserted } = diffFieldEdit(field.text, text);
    const result = editAdvancedField(field, selection, inserted, ADV_STRENGTH_RANGE);
    setFields((f) => ({ ...f, strength: result.field }));
    caret.current = result.caret;
    if (result.alert) setAlert(result.alert);
  };

  // ---- O slider da seta: o botão apertado abre a pista, arrastar muda o campo (o palco não), soltar fecha e confirma. ----
  const sliderDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setSlider({ startY: e.clientY, start: latest.current.fields.strength.value });
  };
  const sliderMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!slider) return;
    const value = sliderValue(slider.start, slider.startY - e.clientY, ADV_STRENGTH_RANGE);
    setFields((f) => ({ ...f, strength: advancedField(value) }));
  };
  const sliderUp = () => {
    if (!slider) return;
    setSlider(null);
    confirm(latest.current.fields);
  };

  return (
    <div className="modal-backdrop adv-backdrop" data-dialog="optimize-curves">
      <div className="modal adv-dialog optimize-dialog" role="dialog" aria-modal="true" aria-label="Optimize Curves">
        <div className="symbol-dialog-title">Optimize Curves</div>
        <div className="adv-grid opt-grid">
          <div className="adv-label opt-label">Optimization strength:</div>
          <div className="adv-cell opt-field-cell">
            <input
              type="text"
              className="adv-field"
              data-field="strength"
              ref={input}
              value={fields.strength.text}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => onType(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={() => {
                // O foco que vai para o aviso não confirma o campo.
                if (!latest.current.alert) confirm(latest.current.fields);
              }}
            />
            <button
              type="button"
              className="adv-arrow"
              data-slider="strength"
              tabIndex={-1}
              aria-label="Slider"
              onPointerDown={sliderDown}
              onPointerMove={sliderMove}
              onPointerUp={sliderUp}
              onPointerCancel={sliderUp}
            >
              <span aria-hidden="true" />
            </button>
            {slider && (
              <div className="adv-slider" data-slider-track style={{ height: ADV_SLIDER_TRACK_PX }}>
                <div className="adv-slider-thumb" style={{ bottom: `${(fields.strength.value / ADV_STRENGTH_RANGE.max) * 100}%` }} />
              </div>
            )}
          </div>
          <label className="adv-check opt-totals">
            <input type="checkbox" data-check="totals" checked={fields.totals} onChange={(e) => setFields((f) => ({ ...f, totals: e.target.checked }))} />
            <span>Show totals message</span>
          </label>
          <div className="adv-buttons opt-buttons">
            <button className="modal-button adv-cancel" data-field="cancel" onClick={cancel}>Cancel</button>
            <button className="modal-button default adv-ok" data-field="ok" onClick={ok}>OK</button>
          </div>
          <label className="adv-check adv-preview opt-preview">
            <input
              type="checkbox"
              data-check="preview"
              checked={fields.preview}
              onChange={(e) => {
                const next = { ...fields, preview: e.target.checked };
                setFields(next);
                confirm(next);
              }}
            />
            <span>Preview</span>
          </label>
        </div>
      </div>
      {alert !== null && (
        <div className="modal-backdrop" data-dialog="advanced-alert">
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
