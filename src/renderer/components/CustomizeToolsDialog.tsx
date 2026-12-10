import { useEffect, useRef } from 'react';
import {
  addTool,
  availableTools,
  currentTools,
  pickAvailable,
  pickCurrent,
  pickSlot,
  removeTool,
  restoreDefaultSlots,
  slotPicture,
  toolListText,
  type CustomizeToolsDialog as CustomizeToolsState,
} from '../../core/toolSlots';
import type { ToolId } from '../../core/tools';
import { TOOL_ICONS } from '../icons';

interface Props {
  dialog: CustomizeToolsState;
  /** A tecla da ferramenta no conjunto escolhido em Edit > Keyboard Shortcuts (o "(Tecla)" da lista Available e da Current); undefined = sem tecla. */
  toolKey: (id: ToolId) => string | undefined;
  onChange: (next: CustomizeToolsState) => void;
  onOk: () => void;
  onCancel: () => void;
  /** Uma pergunta por cima (files.prompt): a janela não reage a Esc nem a Enter. */
  suspended?: boolean;
}

/**
 * A janela Edit > Customize Tools Panel: o desenho dos lugares do Tools, as
 * listas Available tools e Current selection, >> Add >>, << Remove <<, Restore Default, OK e Cancel. Os controles ficam nos retângulos de
 * `window.controls` menos a origem da área cliente do original (3, 26), (±1 px). O componente só
 * repassa o que se escolhe: toda a regra é de core/toolSlots.ts. Enter = OK, Esc = Cancel (menos com o foco no desenho, como no original).
 */
export function CustomizeToolsDialog({ dialog, toolKey, onChange, onOk, onCancel, suspended = false }: Props) {
  const latest = useRef({ onOk, onCancel, suspended });
  latest.current = { onOk, onCancel, suspended };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      if (now.suspended) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        // No original o Esc com o foco no desenho (depois de clicar num lugar) não faz nada.
        if (document.activeElement?.closest('.ctp-picture')) return;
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

  const cells = slotPicture(dialog.slots);
  const item = (id: ToolId, chosen: ToolId | null, pick: (tool: ToolId) => void) => (
    <div key={id} className="ctp-item" role="option" data-tool={id} aria-selected={chosen === id} onMouseDown={() => pick(id)}>
      <span className="ctp-item-icon">{TOOL_ICONS[id]}</span>
      <span className="ctp-item-text">{toolListText(id, toolKey(id) ?? null)}</span>
    </div>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal docprops-dialog ctp-dialog" role="dialog" aria-modal="true" aria-label="Customize Tools Panel" data-dialog="customize-tools">
        <p className="docprops-title">Customize Tools Panel</p>
        <div className="ctp-client">
          <div className="ctp-picture" tabIndex={0} style={{ left: 11, top: 18, width: 56, height: 266 }}>
            {cells.map((cell) => (
              <div
                key={cell.slot}
                className="ctp-cell"
                data-cell={cell.slot}
                aria-selected={dialog.slot === cell.slot}
                style={{ left: cell.x, top: cell.y }}
                onMouseDown={() => onChange(pickSlot(dialog, cell.slot))}
              >
                {cell.tool !== null && TOOL_ICONS[cell.tool]}
              </div>
            ))}
          </div>

          <span className="ctp-label" style={{ left: 77, top: 11 }}>Available tools:</span>
          <div className="ctp-list" role="listbox" tabIndex={0} data-list="available" style={{ left: 75, top: 28, width: 147, height: 171 }}>
            {availableTools(dialog.hidden).map((id) => item(id, dialog.available, (tool) => onChange(pickAvailable(dialog, tool))))}
          </div>

          <button type="button" className="modal-button dp-button" style={{ left: 236, top: 68, width: 87 }} data-answer="add" onClick={() => onChange(addTool(dialog))}>
            &gt;&gt; Add &gt;&gt;
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 236, top: 104, width: 87 }} data-answer="remove" onClick={() => onChange(removeTool(dialog))}>
            &lt;&lt; Remove &lt;&lt;
          </button>

          <span className="ctp-label" style={{ left: 332, top: 11 }}>Current selection:</span>
          <div className="ctp-list" role="listbox" tabIndex={0} data-list="current" style={{ left: 330, top: 28, width: 147, height: 171 }}>
            {currentTools(dialog).map((id) => item(id, dialog.current, (tool) => onChange(pickCurrent(dialog, tool))))}
          </div>

          <button type="button" className="modal-button dp-button" style={{ left: 74, top: 210, width: 90 }} data-answer="restore" onClick={() => onChange(restoreDefaultSlots(dialog))}>
            Restore Default
          </button>
          <button type="button" className="modal-button default dp-button" style={{ left: 324, top: 252, width: 75 }} data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 405, top: 252, width: 75 }} data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
