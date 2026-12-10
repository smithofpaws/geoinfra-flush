import { useEffect, useRef, useState } from 'react';
import { alphaOf } from '../../core/color';
import { GRID_ACCURACY_ITEMS, type GridAccuracy, type GridDialog as GridDialogState } from '../../core/grid';
import { ColorPicker } from './ColorPicker';

interface Props {
  dialog: GridDialogState;
  /** Show over objects (do programa): vale no clique, não no OK; fica fora do estado da janela. */
  over: boolean;
  /** O campo recusado pelo OK ou pelo Save Default (a janela continua aberta): ganha o foco. */
  focusField: 'horizontal' | 'vertical' | null;
  onChange: (next: GridDialogState) => void;
  onOverChange: (on: boolean) => void;
  onOk: () => void;
  onCancel: () => void;
  /** Save Default grava os valores da janela (menos Snap to grid) como padrão do documento novo, sem fechar a janela nem mudar o documento. */
  onSaveDefault: () => void;
  /** Um aviso (valor fora da faixa) está aberto por cima: o teclado é dele, a janela não reage a Esc nem a Enter. */
  suspended?: boolean;
}

/**
 * A janela Edit Grid: Color (a amostra abre o seletor com o hex e o Alpha), Show grid, Show
 * over objects, Snap to grid, os dois espaçamentos (↔ entre as linhas verticais, ↕ entre as horizontais), Snap accuracy e OK, Cancel e Save Default. O componente só
 * repassa o que se escolhe: o que cada valor vale (faixa, truncamento no twip, avisos) é de core/grid.ts. Enter = OK, Esc = Cancel; modal dentro da janela.
 */
export function GridDialog({ dialog, over, focusField, onChange, onOverChange, onOk, onCancel, onSaveDefault, suspended = false }: Props) {
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const latest = useRef({ picker, onOk, onCancel, suspended });
  latest.current = { picker, onOk, onCancel, suspended };
  const fields = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      // Com o seletor de cor aberto o Esc e o Enter são dele.
      if (now.picker) return;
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

  // O aviso fechado devolve o foco ao campo recusado.
  useEffect(() => {
    if (focusField) fields.current[focusField]?.select();
  }, [focusField]);

  const set = (change: Partial<GridDialogState>) => onChange({ ...dialog, ...change });
  const spacing = (field: 'horizontal' | 'vertical', top: number, glyph: string, label: string) => (
    <>
      <span className="dp-text grid-glyph" style={{ left: 63, top: top + 3 }} aria-hidden="true">{glyph}</span>
      <input
        ref={(el) => {
          fields.current[field] = el;
        }}
        className="dp-edit"
        style={{ left: 85, top, width: 58 }}
        data-field={field}
        aria-label={label}
        value={dialog[field]}
        onChange={(e) => set({ [field]: e.target.value })}
        onFocus={(e) => e.currentTarget.select()}
      />
    </>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal docprops-dialog grid-dialog" role="dialog" aria-modal="true" aria-label="Grid" data-dialog="edit-grid">
        <p className="docprops-title">Grid</p>
        <div className="grid-client">
          <span className="dp-label" style={{ width: 74, top: 9 }}>Color:</span>
          <button
            type="button"
            className="dp-color"
            style={{ left: 85, top: 4, width: 20, height: 18 }}
            data-field="color"
            aria-label="Grid color"
            onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}
          >
            <span className="dp-color-swatch" style={{ background: dialog.color }} />
            <span className="dp-color-arrow" />
          </button>

          <label className="dp-check" style={{ left: 85, top: 28 }}>
            <input type="checkbox" data-field="show" checked={dialog.show} onChange={(e) => set({ show: e.target.checked })} />
            Show grid
          </label>
          <label className="dp-check" style={{ left: 85, top: 46 }}>
            <input type="checkbox" data-field="over" checked={over} onChange={(e) => onOverChange(e.target.checked)} />
            Show over objects
          </label>
          <label className="dp-check" style={{ left: 85, top: 64 }}>
            <input type="checkbox" data-field="snap" checked={dialog.snap} onChange={(e) => set({ snap: e.target.checked })} />
            Snap to grid
          </label>

          {spacing('horizontal', 90, '↔', 'Horizontal spacing')}
          {spacing('vertical', 120, '↕', 'Vertical spacing')}

          <span className="dp-label" style={{ width: 74, top: 152 }}>Snap accuracy:</span>
          <select
            className="dp-select"
            style={{ left: 85, top: 147, width: 105 }}
            data-field="accuracy"
            aria-label="Snap accuracy"
            value={dialog.accuracy}
            onChange={(e) => set({ accuracy: e.target.value as GridAccuracy })}
          >
            {GRID_ACCURACY_ITEMS.map((i) => (
              <option key={i.id} value={i.id}>{i.label}</option>
            ))}
          </select>

          <button type="button" className="modal-button default dp-button" style={{ left: 248, top: 4, width: 80 }} data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 36, width: 80 }} data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 67, width: 80 }} data-answer="saveDefault" onClick={onSaveDefault}>
            Save Default
          </button>
        </div>
      </div>
      {picker && (
        <ColorPicker
          anchor={picker}
          current={dialog.color}
          noColorEnabled={false}
          alpha={alphaOf(dialog.color)}
          hideNoColor
          hideSystemPicker
          onPick={(hex) => {
            if (hex) set({ color: hex });
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
