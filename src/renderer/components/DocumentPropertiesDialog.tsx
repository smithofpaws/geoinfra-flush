import { useEffect, useRef, useState } from 'react';
import { DOC_PROPS_CONTROLS, RULER_UNITS, editDialogSize, pickDialogMatch, selectDialogUnit, setDialogEmbedFonts, type DocPropsControl, type DocPropsDialog } from '../../core/documentProperties';
import type { DocumentDefaults, RulerUnit } from '../../core/document';
import { ColorPicker } from './ColorPicker';

interface Props {
  dialog: DocPropsDialog;
  /** O padrão do documento novo (o rádio Default põe o tamanho dele). */
  defaults: DocumentDefaults;
  onChange: (next: DocPropsDialog) => void;
  onOk: () => void;
  onCancel: () => void;
  onMakeDefault: () => void;
  /** Um aviso (medida inválida) está aberto por cima: o teclado é dele, a janela não reage a Esc nem a Enter. */
  suspended?: boolean;
}

const control = (id: DocPropsControl['id']): DocPropsControl => DOC_PROPS_CONTROLS.find((c) => c.id === id)!;

/**
 * A janela Document Properties (layout 474 × 266, cada controle na posição medida). O componente só
 * repassa o que se digita e o que se escolhe: as contas (unidade, Match, validação no OK) são do core (`documentProperties.ts`). Enter = OK, Esc = Cancel;
 * modal dentro da janela, como o Export PNG. Printer põe a área útil do Page Setup; a caixa de 3D fica marcada e desabilitada.
 */
export function DocumentPropertiesDialog({ dialog, defaults, onChange, onOk, onCancel, onMakeDefault, suspended = false }: Props) {
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const latest = useRef({ dialog, picker, onOk, onCancel, suspended });
  latest.current = { dialog, picker, onOk, onCancel, suspended };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      // Com o seletor de cor aberto o Esc e o Enter são dele (o Esc o fecha na fase de captura).
      if (now.picker) return;
      // Com o aviso de medida inválida aberto o Esc e o Enter são do aviso (que fecha só ele); a janela fica com o texto digitado.
      if (now.suspended) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        now.onCancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else now.onOk();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const radio = (id: 'printer' | 'contents' | 'default', left: number) => {
    const c = control(id);
    const enabled = id !== 'contents' || dialog.contents !== null;
    return (
      <label className={`dp-radio${enabled ? '' : ' disabled'}`} style={{ left, top: 98 }}>
        <input type="radio" name="match" data-field={id} disabled={!enabled} checked={dialog.match === id} onChange={() => onChange(pickDialogMatch(dialog, id, defaults))} />
        {c.label}
      </label>
    );
  };
  const perspective = control('perspective3d');

  return (
    <div className="modal-backdrop">
      <div className="modal docprops-dialog" role="dialog" aria-modal="true" aria-label="Document Properties" data-dialog="document-properties">
        <p className="docprops-title">Document Properties</p>
        <div className="docprops-client">
          <span className="dp-label" style={{ top: 44 }}>{control('width').label}</span>
          <input
            className="dp-edit"
            style={{ left: 111, top: 41, width: 59 }}
            data-field="width"
            aria-label="Width"
            value={dialog.widthText}
            autoComplete="off"
            spellCheck={false}
            ref={(el) => {
              // O foco abre na largura, com o texto selecionado.
              if (el && !el.dataset.focused) {
                el.dataset.focused = '1';
                el.focus();
                el.select();
              }
            }}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onChange(editDialogSize(dialog, 'width', e.target.value))}
          />
          <span className="dp-text" style={{ left: 176, top: 44 }}>(width)</span>
          <span className="dp-text" style={{ left: 228, top: 44 }}>x</span>
          <input
            className="dp-edit"
            style={{ left: 258, top: 41, width: 59 }}
            data-field="height"
            aria-label="Height"
            value={dialog.heightText}
            autoComplete="off"
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onChange(editDialogSize(dialog, 'height', e.target.value))}
          />
          <span className="dp-text" style={{ left: 321, top: 44 }}>{control('height').label}</span>

          <label className="dp-check disabled" style={{ left: 111, top: 67 }}>
            <input type="checkbox" data-field="perspective3d" disabled checked={perspective.checked === true} readOnly />
            {perspective.label}
          </label>

          <span className="dp-label" style={{ top: 98 }}>Match:</span>
          {radio('printer', 111)}
          {radio('contents', 179)}
          {radio('default', 258)}

          <span className="dp-label" style={{ top: 128 }}>{control('background').label}</span>
          <button
            type="button"
            className="dp-color"
            style={{ left: 111, top: 125 }}
            data-field="background"
            aria-label="Background color"
            onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}
          >
            <span className="dp-color-swatch" style={{ background: dialog.background }} />
            <span className="dp-color-arrow" />
          </button>

          <span className="dp-label" style={{ top: 159 }}>{control('frameRate').label}</span>
          <input
            className="dp-edit"
            style={{ left: 111, top: 156, width: 42 }}
            data-field="frameRate"
            aria-label="Frame rate"
            value={dialog.fpsText}
            autoComplete="off"
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => onChange({ ...dialog, fpsText: e.target.value })}
          />
          <span className="dp-text" style={{ left: 162, top: 159 }}>fps</span>

          <span className="dp-label" style={{ top: 187 }}>{control('rulerUnits').label}</span>
          <select
            className="dp-select"
            style={{ left: 111, top: 182, width: 102 }}
            data-field="rulerUnits"
            aria-label="Ruler units"
            value={RULER_UNITS.findIndex((u) => u.id === dialog.unit)}
            onChange={(e) => onChange(selectDialogUnit(dialog, RULER_UNITS[Number(e.target.value)]!.id as RulerUnit))}
          >
            {RULER_UNITS.map((u, i) => (
              <option key={u.id} value={i}>{u.label}</option>
            ))}
          </select>

          {/* só do Flush (sem comparação possível no original): o Save grava o arquivo de cada fonte usada no .nfl. */}
          <label className="dp-check" style={{ left: 111, top: 207 }}>
            <input type="checkbox" data-field="embedFonts" checked={dialog.embedFonts} onChange={(e) => onChange(setDialogEmbedFonts(dialog, e.target.checked))} />
            {control('embedFonts').label}
          </label>

          <button type="button" className="modal-button dp-button" style={{ left: 11, top: 226, width: 81 }} data-answer="makeDefault" onClick={onMakeDefault}>
            {control('makeDefault').label}
          </button>
          <button type="button" className="modal-button default dp-button" style={{ left: 305, top: 226, width: 75 }} data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 387, top: 226, width: 75 }} data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
      {picker && (
        <ColorPicker
          anchor={picker}
          current={dialog.background}
          noColorEnabled={false}
          hideAlpha
          hideNoColor
          hideSystemPicker
          onPick={(hex) => {
            if (hex) onChange({ ...dialog, background: hex });
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
