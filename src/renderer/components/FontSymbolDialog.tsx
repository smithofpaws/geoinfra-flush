// A janela Font Symbol Properties (Library > New Font... e duplo clique no ícone do item): Name, Font, Style, Faux Bold, Faux Italic, Bitmap text,
// Size, OK, Cancel e Advanced (Linkage e Sharing: ActionScript, visíveis e inertes). Toda a regra (valores de abertura, listas, habilitação, o OK) é de
// core/text/fontSymbol.ts; aqui só se escolhe e se mostra. Enter = OK, Esc = Cancel. Precedente: SymbolDialogs.tsx.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FONT_SYMBOL_ADVANCED, fontSymbolDialogView, pickFontSymbolFamily, type FontSymbolDialog as FontSymbolState } from '../../core/text/fontSymbol';
import type { FontFaceInfo } from '../../core/text/sfnt';
import { numberRangeAlert } from '../../core/fieldAlerts';

export interface FontSymbolDialogState {
  kind: 'fontSymbol';
  dialog: FontSymbolState;
  catalog: readonly FontFaceInfo[];
  /** Show font names in English (Preferences > Text). */
  english: boolean;
  /** O OK: o motivo da recusa ('empty' não faz nada; 'taken' e 'size' avisam) ou null (gravou e fechou). */
  ok: (d: FontSymbolState) => 'empty' | 'taken' | 'size' | null;
  cancel: () => void;
}

const SEPARATOR = '──────────';

export function FontSymbolDialogView({ state }: { state: FontSymbolDialogState }) {
  const [d, setD] = useState<FontSymbolState>(state.dialog);
  const [alert, setAlert] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const view = useMemo(() => fontSymbolDialogView(d, state.catalog, state.english), [d, state.catalog, state.english]);
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);

  const confirm = () => {
    const refused = state.ok(d);
    if (refused === 'taken') setAlert(`The name "${d.name}" is already being used. Please choose a different name.`);
    else if (refused === 'size') setAlert(numberRangeAlert('0', '2500'));
  };
  const latest = useRef({ confirm, alert, cancel: state.cancel });
  latest.current = { confirm, alert, cancel: state.cancel };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const now = latest.current;
      if (now.alert !== null) {
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.preventDefault();
          setAlert(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        now.cancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        if (e.target instanceof HTMLButtonElement && e.target.closest('.modal') && !e.target.classList.contains('default')) return;
        e.preventDefault();
        now.confirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fonts = view.fonts;
  return (
    <div className="modal-backdrop">
      <div className="modal font-symbol-dialog" role="dialog" aria-modal="true" aria-label="Font Symbol Properties" data-dialog="fontSymbol">
        <div className="symbol-dialog-title">Font Symbol Properties</div>
        <div className="font-symbol-body">
          <div className="font-symbol-fields">
            <label className="symbol-field">
              <span>Name:</span>
              <input ref={nameRef} type="text" value={d.name} aria-label="Font symbol name" onChange={(e) => setD({ ...d, name: e.target.value })} />
            </label>
            <label className="symbol-field">
              <span>Font:</span>
              <select value={d.family} aria-label="Font" data-control="font" onChange={(e) => setD(pickFontSymbolFamily(d, e.target.value, state.catalog))}>
                {!fonts.some((f) => f.key === d.family) && <option value={d.family}>{d.family}</option>}
                {fonts.map((f, i) => {
                  const prev = fonts[i - 1];
                  return [
                    prev && (prev.group !== f.group || prev.script !== f.script) ? (
                      <option key={`sep-${f.label}-${f.key}`} disabled value={`sep-${i}`}>
                        {SEPARATOR}
                      </option>
                    ) : null,
                    <option key={`${f.group}-${f.label}-${f.key}`} value={f.key}>
                      {f.label}
                    </option>,
                  ];
                })}
              </select>
            </label>
            <label className="symbol-field">
              <span>Style:</span>
              <select value={d.style} aria-label="Style" data-control="style" disabled={!view.styleEnabled} onChange={(e) => setD({ ...d, style: e.target.value })}>
                {view.styles.length === 0 && <option value="" />}
                {view.styles.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <div className="font-symbol-checks">
              <label>
                <input type="checkbox" checked={d.fauxBold} disabled={!view.fauxEnabled} data-control="fauxBold" onChange={(e) => setD({ ...d, fauxBold: e.target.checked })} />
                Faux Bold
              </label>
              <label>
                <input type="checkbox" checked={d.fauxItalic} disabled={!view.fauxEnabled} data-control="fauxItalic" onChange={(e) => setD({ ...d, fauxItalic: e.target.checked })} />
                Faux Italic
              </label>
              <label>
                <input type="checkbox" checked={d.bitmapText} data-control="bitmapText" onChange={(e) => setD({ ...d, bitmapText: e.target.checked })} />
                Bitmap text
              </label>
              <label className="font-symbol-size">
                Size:
                <input type="text" value={d.sizeText} aria-label="Size" data-control="size" onChange={(e) => setD({ ...d, sizeText: e.target.value })} />
              </label>
            </div>
          </div>
          <div className="modal-buttons font-symbol-buttons">
            <button className="modal-button default" data-answer="ok" onClick={confirm}>
              OK
            </button>
            <button className="modal-button" data-answer="cancel" onClick={() => state.cancel()}>
              Cancel
            </button>
            <button className="modal-button" data-answer="advanced" onClick={() => setD({ ...d, advanced: !d.advanced })}>
              {d.advanced ? 'Basic' : 'Advanced'}
            </button>
          </div>
        </div>
        {d.advanced && (
          <div className="font-symbol-advanced" data-section="advanced">
            {(['Linkage', 'Sharing'] as const).map((group) => (
              <fieldset key={group} className="font-symbol-group" disabled>
                <legend>{group}</legend>
                {FONT_SYMBOL_ADVANCED.filter((c) => c.group === group).map((c) =>
                  c.kind === 'check' ? (
                    <label key={c.label}>
                      <input type="checkbox" readOnly />
                      {c.label}
                    </label>
                  ) : (
                    <label key={c.label} className="symbol-field">
                      <span>{c.label}:</span>
                      <input type="text" readOnly />
                    </label>
                  ),
                )}
              </fieldset>
            ))}
          </div>
        )}
        {alert !== null && (
          <div className="modal-backdrop symbol-notice">
            <div className="modal layer-alert" role="alertdialog" aria-modal="true">
              <p className="modal-text">{alert}</p>
              <div className="modal-buttons">
                <button className="modal-button default" data-answer="ok" onClick={() => setAlert(null)}>
                  OK
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
