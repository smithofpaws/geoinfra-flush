import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ADV_ANGLE_RANGE,
  ADV_SLIDER_TRACK_PX,
  ADV_STRENGTH_RANGE,
  advancedField,
  diffFieldEdit,
  editAdvancedField,
  sliderValue,
  toggleAngle,
  type AdvancedDialogFields,
  type AdvancedField,
  type AdvancedRange,
} from '../../core/advancedDialog';
import { APP_NAME } from '../../core/packaging';

type FieldName = 'below' | 'above' | 'strength';

/**
 * As janelas Advanced Smooth e Advanced Straighten: campos numéricos conferidos a cada tecla (core/advancedDialog.ts), setas com o slider
 * relativo, caixas de ângulo, Preview, OK e Cancel. O Preview roda ao confirmar um valor (sair do campo, slider fechado, caixa, Preview) e quem
 * o roda é o App (`onConfirm`). Modal dentro da janela, como a Stroke Style; o fundo não escurece para o palco mostrar o Preview.
 */
export function AdvancedDialog(props: {
  open: AdvancedDialogFields;
  onConfirm: (fields: AdvancedDialogFields) => void;
  onOk: (fields: AdvancedDialogFields) => void;
  onCancel: () => void;
}) {
  const smooth = props.open.kind === 'smooth';
  const [fields, setFields] = useState<AdvancedDialogFields>(props.open);
  const [alert, setAlert] = useState<string | null>(null);
  /** O campo cujo aviso está aberto (o foco volta a ele ao fechar). */
  const alertField = useRef<FieldName>('strength');
  const [slider, setSlider] = useState<{ name: FieldName; startY: number; start: number } | null>(null);
  const inputs = useRef<Partial<Record<FieldName, HTMLInputElement | null>>>({});
  /** Onde o cursor fica depois do próximo render (devolvido por editAdvancedField). */
  const caret = useRef<{ name: FieldName; at: number } | null>(null);
  /** Depois de OK ou Cancel nada mais confirma (o blur do campo que perde o foco ao fechar). */
  const closed = useRef(false);

  const latest = useRef({ fields, alert, props });
  latest.current = { fields, alert, props };

  useLayoutEffect(() => {
    const c = caret.current;
    if (!c) return;
    caret.current = null;
    const el = inputs.current[c.name];
    if (el) el.setSelectionRange(c.at, c.at);
  });

  // O foco inicial no primeiro campo, com o texto todo selecionado.
  useEffect(() => {
    const el = inputs.current[smooth ? 'below' : 'strength'];
    el?.focus();
    el?.select();
  }, []);

  const confirm = (next: AdvancedDialogFields) => {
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

  const range = (name: FieldName): AdvancedRange => (name === 'strength' ? ADV_STRENGTH_RANGE : ADV_ANGLE_RANGE);
  const closeAlert = () => {
    setAlert(null);
    // O aviso não conta como confirmação do campo; ao fechar, o foco volta a ele.
    queueMicrotask(() => {
      const el = inputs.current[alertField.current];
      el?.focus();
      el?.select();
    });
  };

  const onType = (name: FieldName, text: string) => {
    const field = latest.current.fields[name];
    const { selection, inserted } = diffFieldEdit(field.text, text);
    const result = editAdvancedField(field, selection, inserted, range(name));
    setFields((f) => ({ ...f, [name]: result.field }));
    caret.current = { name, at: result.caret };
    if (result.alert) {
      alertField.current = name;
      setAlert(result.alert);
    }
  };

  const set = (name: FieldName, value: AdvancedField) => setFields((f) => ({ ...f, [name]: value }));

  // ---- O slider das setas: o botão apertado abre a pista, arrastar muda o campo (o palco não), soltar fecha e confirma. ----
  const sliderDown = (name: FieldName, e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setSlider({ name, startY: e.clientY, start: latest.current.fields[name].value });
  };
  const sliderMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!slider) return;
    const value = sliderValue(slider.start, slider.startY - e.clientY, range(slider.name));
    set(slider.name, advancedField(value));
  };
  const sliderUp = () => {
    if (!slider) return;
    setSlider(null);
    confirm(latest.current.fields);
  };

  const arrow = (name: FieldName) => (
    <button
      type="button"
      className="adv-arrow"
      data-slider={name}
      tabIndex={-1}
      aria-label="Slider"
      onPointerDown={(e) => sliderDown(name, e)}
      onPointerMove={sliderMove}
      onPointerUp={sliderUp}
      onPointerCancel={sliderUp}
    >
      <span aria-hidden="true" />
    </button>
  );
  const track = (name: FieldName) => {
    if (slider?.name !== name) return null;
    const max = range(name).max;
    const value = fields[name].value;
    return (
      <div className="adv-slider" data-slider-track style={{ height: ADV_SLIDER_TRACK_PX }}>
        <div className="adv-slider-thumb" style={{ bottom: `${(value / max) * 100}%` }} />
      </div>
    );
  };
  const field = (name: FieldName, tab: number) => (
    <input
      type="text"
      className="adv-field"
      data-field={name}
      ref={(el) => {
        inputs.current[name] = el;
      }}
      value={fields[name].text}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => onType(name, e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={() => {
        // O foco que vai para o aviso não confirma o campo.
        if (!latest.current.alert) confirm(latest.current.fields);
      }}
      data-tab={tab}
    />
  );
  const previewBox = (
    <label className="adv-check adv-preview">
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
  );
  const buttons = (
    <>
      <button className="modal-button adv-cancel" data-field="cancel" onClick={cancel}>Cancel</button>
      <button className="modal-button default adv-ok" data-field="ok" onClick={ok}>OK</button>
    </>
  );
  const click = (which: 'below' | 'above') => {
    const next = toggleAngle(fields, which);
    setFields(next);
    confirm(next);
  };

  return (
    <div className="modal-backdrop adv-backdrop" data-dialog={smooth ? 'advanced-smooth' : 'advanced-straighten'}>
      <div className={`modal adv-dialog ${smooth ? 'adv-smooth' : 'adv-straighten'}`} role="dialog" aria-modal="true" aria-label={smooth ? 'Advanced Smooth' : 'Advanced Straighten'}>
        <div className="symbol-dialog-title">{smooth ? 'Advanced Smooth' : 'Advanced Straighten'}</div>
        {smooth ? (
          // A ordem do DOM é a do Tab do original (below, above, força, caixas, Preview, Cancel, OK); a grade põe cada controle no lugar.
          <div className="adv-grid">
            <div className="adv-cell adv-below-field">{field('below', 1)}{arrow('below')}{track('below')}</div>
            <div className="adv-cell adv-above-field">{field('above', 2)}{arrow('above')}{track('above')}</div>
            <div className="adv-cell adv-strength-field">{field('strength', 3)}{arrow('strength')}{track('strength')}</div>
            <label className="adv-check adv-below-check">
              <input type="checkbox" data-check="below" checked={fields.belowOn} onChange={() => click('below')} />
              <span>Smooth angle below:</span>
            </label>
            <label className="adv-check adv-above-check">
              <input type="checkbox" data-check="above" checked={fields.aboveOn} onChange={() => click('above')} />
              <span>Smooth angle above:</span>
            </label>
            {previewBox}
            <div className="adv-label adv-strength-label">Smoothing strength:</div>
            <div className="adv-buttons">{buttons}</div>
          </div>
        ) : (
          // O Tab do Advanced Straighten sai do campo para o Cancel e o OK; o Preview vem por último (a ordem do original).
          <div className="adv-grid adv-grid-straighten">
            <div className="adv-label adv-strength-label">Straighten strength:</div>
            <div className="adv-cell adv-strength-field">{field('strength', 1)}{arrow('strength')}{track('strength')}</div>
            <div className="adv-buttons">{buttons}</div>
            {previewBox}
          </div>
        )}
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
