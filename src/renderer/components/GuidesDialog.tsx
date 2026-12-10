import { useEffect, useRef, useState } from 'react';
import { alphaOf } from '../../core/color';
import type { GuideAccuracy } from '../../core/document';
import { GUIDE_ACCURACY_ITEMS, type GuidesDialog as GuidesDialogState } from '../../core/guides';
import { ColorPicker } from './ColorPicker';

interface Props {
  dialog: GuidesDialogState;
  onChange: (next: GuidesDialogState) => void;
  onOk: () => void;
  onCancel: () => void;
  /** Clear All só marca na janela (vale no OK); a janela continua aberta. */
  onClearAll: () => void;
  /** Save Default grava os valores da janela como padrão do documento novo, sem fechar a janela nem mudar o documento. */
  onSaveDefault: () => void;
}

/**
 * A janela Edit Guides (layout 341 de largura, título "Guides"): Color (a amostra abre o seletor com
 * o hex e o Alpha), Show guides, Snap to guides, Lock guides, Snap accuracy e os botões OK, Cancel, Clear All e Save Default. O componente só repassa o que se
 * escolhe: o que cada valor faz (o documento, o Clear All que só vale no OK) é de core/guides.ts. Enter = OK, Esc = Cancel; modal dentro da janela.
 */
export function GuidesDialog({ dialog, onChange, onOk, onCancel, onClearAll, onSaveDefault }: Props) {
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const latest = useRef({ picker, onOk, onCancel });
  latest.current = { picker, onOk, onCancel };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      // Com o seletor de cor aberto o Esc e o Enter são dele.
      if (now.picker) return;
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

  const s = dialog.settings;
  const set = (change: Partial<typeof s>) => onChange({ ...dialog, settings: { ...s, ...change } });

  return (
    <div className="modal-backdrop">
      <div className="modal docprops-dialog guides-dialog" role="dialog" aria-modal="true" aria-label="Guides" data-dialog="edit-guides">
        <p className="docprops-title">Guides</p>
        <div className="guides-client">
          <span className="dp-label" style={{ width: 85, top: 12 }}>Color:</span>
          <button
            type="button"
            className="dp-color"
            style={{ left: 93, top: 8 }}
            data-field="color"
            aria-label="Guides color"
            onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}
          >
            <span className="dp-color-swatch" style={{ background: s.color }} />
            <span className="dp-color-arrow" />
          </button>

          <label className="dp-check" style={{ left: 93, top: 35 }}>
            <input type="checkbox" data-field="show" checked={s.show} onChange={(e) => set({ show: e.target.checked })} />
            Show guides
          </label>
          <label className="dp-check" style={{ left: 93, top: 55 }}>
            <input type="checkbox" data-field="snap" checked={s.snap} onChange={(e) => set({ snap: e.target.checked })} />
            Snap to guides
          </label>
          <label className="dp-check" style={{ left: 93, top: 74 }}>
            <input type="checkbox" data-field="lock" checked={s.lock} onChange={(e) => set({ lock: e.target.checked })} />
            Lock guides
          </label>

          <span className="dp-label" style={{ width: 85, top: 108 }}>Snap accuracy:</span>
          <select
            className="dp-select"
            style={{ left: 93, top: 103, width: 105 }}
            data-field="accuracy"
            aria-label="Snap accuracy"
            value={s.accuracy}
            onChange={(e) => set({ accuracy: e.target.value as GuideAccuracy })}
          >
            {GUIDE_ACCURACY_ITEMS.map((i) => (
              <option key={i.id} value={i.id}>{i.label}</option>
            ))}
          </select>

          <button type="button" className="modal-button default dp-button" style={{ left: 248, top: 8, width: 80 }} data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 40, width: 80 }} data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 72, width: 80 }} data-answer="clearAll" onClick={onClearAll}>
            Clear All
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 248, top: 103, width: 80 }} data-answer="saveDefault" onClick={onSaveDefault}>
            Save Default
          </button>
        </div>
      </div>
      {picker && (
        <ColorPicker
          anchor={picker}
          current={s.color}
          noColorEnabled={false}
          alpha={alphaOf(s.color)}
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
