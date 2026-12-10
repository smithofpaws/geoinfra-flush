import { useEffect, useRef } from 'react';
import type { EditSnappingDialog as EditSnappingState, SnappingFlags } from '../../core/editSnapping';

interface Props {
  dialog: EditSnappingState;
  /** O campo recusado pelo OK ou pelo Save Default (a janela continua aberta): ganha o foco. */
  focusField: 'stageBorder' | 'spacingH' | 'spacingV' | null;
  onChange: (next: EditSnappingState) => void;
  /** Advanced / Basic: grava o modo na preferência do programa na hora (a janela reabre no último). */
  onAdvancedChange: (advanced: boolean) => void;
  onOk: () => void;
  onCancel: () => void;
  /** Save Default grava os três campos, os centros, o Snap Align e o Snap to Pixels como padrão do documento novo, sem fechar a janela nem mudar o documento. */
  onSaveDefault: () => void;
  /** Um aviso (valor fora da faixa) está aberto por cima: o teclado é dele, a janela não reage a Esc nem a Enter. */
  suspended?: boolean;
}

const FLAG_ROWS: readonly { readonly flag: keyof SnappingFlags; readonly label: string }[] = [
  { flag: 'snapAlign', label: 'Snap Align' },
  { flag: 'grid', label: 'Snap to Grid' },
  { flag: 'guides', label: 'Snap to Guides' },
  { flag: 'pixels', label: 'Snap to Pixels' },
  { flag: 'objects', label: 'Snap to Objects' },
];

/**
 * A janela Edit Snapping: as cinco caixas do submenu View > Snapping (o mesmo estado do menu), OK, Cancel, Save
 * Default e Advanced (que vira Basic) e, no modo avançado, Snap align settings: Stage border, Object spacing (Horizontal, Vertical) e Center alignment. O componente só
 * repassa o que se escolhe: faixa, truncamento e avisos são de core/editSnapping.ts. Enter = OK, Esc = Cancel; modal dentro da janela.
 */
export function EditSnappingDialog({ dialog, focusField, onChange, onAdvancedChange, onOk, onCancel, onSaveDefault, suspended = false }: Props) {
  const latest = useRef({ onOk, onCancel, suspended });
  latest.current = { onOk, onCancel, suspended };
  const fields = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      // Com o aviso de faixa aberto o Esc e o Enter são do aviso; a janela fica com o texto digitado.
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

  useEffect(() => {
    if (focusField) fields.current[focusField]?.select();
  }, [focusField]);

  const setFlag = (flag: keyof SnappingFlags, on: boolean) => onChange({ ...dialog, flags: { ...dialog.flags, [flag]: on } });
  const field = (name: 'stageBorder' | 'spacingH' | 'spacingV', top: number, left: number, label: string) => (
    <input
      ref={(el) => {
        fields.current[name] = el;
      }}
      className="dp-edit"
      style={{ left, top, width: 58 }}
      data-field={name}
      aria-label={label}
      value={dialog[name]}
      onChange={(e) => onChange({ ...dialog, [name]: e.target.value })}
      onFocus={(e) => e.currentTarget.select()}
    />
  );

  return (
    <div className="modal-backdrop">
      <div className="modal docprops-dialog snapping-dialog" role="dialog" aria-modal="true" aria-label="Edit Snapping" data-dialog="edit-snapping">
        <p className="docprops-title">Edit Snapping</p>
        <div className={`snapping-client${dialog.advanced ? ' advanced' : ''}`}>
          {FLAG_ROWS.map((row, i) => (
            <label key={row.flag} className="dp-check" style={{ left: 8, top: 4 + i * 23 }}>
              <input type="checkbox" data-field={row.flag} checked={dialog.flags[row.flag]} onChange={(e) => setFlag(row.flag, e.target.checked)} />
              {row.label}
            </label>
          ))}

          <button type="button" className="modal-button default dp-button" style={{ left: 248, top: 4, width: 80 }} data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 36, width: 80 }} data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 67, width: 80 }} data-answer="saveDefault" onClick={onSaveDefault}>
            Save Default
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 98, width: 80 }} data-answer="advanced" onClick={() => onAdvancedChange(!dialog.advanced)}>
            {dialog.advanced ? 'Basic' : 'Advanced'}
          </button>

          {dialog.advanced && (
            <fieldset className="snapping-advanced" data-section="advanced">
              <legend>Snap align settings</legend>
              <span className="dp-label" style={{ left: 0, width: 66, top: 22 }}>Stage border:</span>
              {field('stageBorder', 18, 72, 'Stage border')}
              <span className="dp-text" style={{ left: 8, top: 54 }}>Object spacing:</span>
              <span className="dp-label" style={{ left: 0, width: 66, top: 80 }}>Horizontal:</span>
              {field('spacingH', 76, 72, 'Object spacing horizontal')}
              <span className="dp-label" style={{ left: 0, width: 66, top: 106 }}>Vertical:</span>
              {field('spacingV', 102, 72, 'Object spacing vertical')}
              <span className="dp-text" style={{ left: 8, top: 138 }}>Center alignment:</span>
              <label className="dp-check" style={{ left: 34, top: 158 }}>
                <input type="checkbox" data-field="hCenter" checked={dialog.hCenter} onChange={(e) => onChange({ ...dialog, hCenter: e.target.checked })} />
                Horizontal center alignment
              </label>
              <label className="dp-check" style={{ left: 34, top: 184 }}>
                <input type="checkbox" data-field="vCenter" checked={dialog.vCenter} onChange={(e) => onChange({ ...dialog, vCenter: e.target.checked })} />
                Vertical center alignment
              </label>
            </fieldset>
          )}
        </div>
      </div>
    </div>
  );
}
