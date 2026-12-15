import { useContext, useEffect, useRef, type ReactNode } from 'react';
import { shortcutCommand } from '../../core/shortcutCatalog';
import { UnavailableContext } from '../unavailableContext';
import { isFactorySet, keyName } from '../../core/shortcuts';
import {
  addShortcut,
  answerReassign,
  cancelDeleteSet,
  cancelName,
  changeShortcut,
  confirmDeleteSet,
  confirmName,
  deleteSetChoices,
  dialogControls,
  dismissAlert,
  escapeInPressKey,
  nameText,
  pickDeleteSet,
  pickGroup,
  pickRow,
  pickSet,
  pickTreeRow,
  pressKey,
  removeShortcut,
  shortcutGroupsShown,
  shortcutTreeRows,
  startDeleteSet,
  startDuplicate,
  startRename,
  treeKey,
  type ShortcutsDialog,
} from '../../core/shortcutsDialog';
import { Icon } from '../icons';
import { APP_NAME } from '../../core/packaging';

interface Props {
  dialog: ShortcutsDialog;
  onChange: (next: ShortcutsDialog) => void;
  onOk: () => void;
  onCancel: () => void;
  onExport: () => void;
  /** Uma pergunta por cima (files.prompt): a janela não reage a Esc nem a Enter. */
  suspended?: boolean;
}

const ALERT_TEXT: Record<'factoryLocked' | 'nameExists', string> = {
  factoryLocked: 'This set is locked: it cannot be changed, renamed or deleted.\nDuplicate it to get a set you can edit.',
  nameExists: 'That set name is taken.',
};

/**
 * A janela Edit > Keyboard Shortcuts (432 x 468 com a barra de título). Os controles ficam nos
 * retângulos de `window.controls` menos a origem da área cliente (3, 26), como no Customize Tools Panel. O componente só desenha e repassa
 * cliques e teclas: toda a regra é de core/shortcutsDialog.ts. Enter = OK e Esc = Cancel, menos com o foco no Press key (ali o Enter é a tecla Enter e o Esc só
 * esvazia o campo). Por cima da janela, na ordem: o alerta, o Reassign?, as janelas de nome e de Delete Set.
 */
export function KeyboardShortcutsDialog({ dialog, onChange, onOk, onCancel, onExport, suspended = false }: Props) {
  const unavailable = useContext(UnavailableContext);
  const latest = useRef({ dialog, onChange, onOk, onCancel, suspended });
  latest.current = { dialog, onChange, onOk, onCancel, suspended };
  const pressRef = useRef<HTMLInputElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const controls = dialogControls(dialog);
  const rows = shortcutTreeRows(dialog);
  const factory = isFactorySet(dialog.sets.find((s) => s.name === dialog.current)!);
  const top = dialog.alert ? 'alert' : dialog.reassign ? 'reassign' : dialog.nameDialog ? 'name' : dialog.deleteDialog ? 'delete' : 'main';

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      const now = latest.current;
      if (now.suspended) return;
      const d = now.dialog;
      const isEsc = e.key === 'Escape';
      const isEnter = e.key === 'Enter' && !e.repeat;
      if (!isEsc && !isEnter) return;
      e.preventDefault();
      if (d.alert) now.onChange(dismissAlert(d));
      else if (d.reassign) now.onChange(answerReassign(d, false));
      else if (d.nameDialog) now.onChange(isEsc ? cancelName(d) : confirmName(d));
      else if (d.deleteDialog) now.onChange(isEsc ? cancelDeleteSet(d) : confirmDeleteSet(d));
      else if (isEsc) now.onCancel();
      else {
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else now.onOk();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A linha escolhida na árvore fica à vista (setas, clique num nó).
  const selectedKey = dialog.selected?.kind === 'folder' ? dialog.selected.path : dialog.selected?.id;
  useEffect(() => {
    treeRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey, dialog.expanded]);

  /** O Press key recebe a tecla assim que o comando e a linha estão escolhidos. */
  const focusPress = () => requestAnimationFrame(() => pressRef.current?.focus());

  const onPressKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
      const r = escapeInPressKey(dialog);
      if (r.close) onCancel();
      else onChange(r.dialog);
      return;
    }
    const name = keyName({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
    if (name !== null) onChange(pressKey(dialog, name));
  };

  const pressText = dialog.pressKey === null ? '' : dialog.pressKey === '' ? '<empty>' : dialog.pressKey;
  const notice =
    dialog.notice?.kind === 'conflict'
      ? { icon: Icon.kshWarning24, text: `"${dialog.notice.command}" already uses this shortcut.` }
      : dialog.notice?.kind === 'needsCtrl'
        ? { icon: Icon.kshForbidden24, text: 'Menu shortcuts with a letter or a number need the Control key.' }
        : null;

  const iconButton = (title: string, left: number, icon: ReactNode, enabled: boolean, onClick: () => void, data: string) => (
    <button type="button" className="ksh-icon-button" style={{ left }} title={title} aria-label={title} data-action={data} disabled={!enabled} onClick={onClick}>
      {icon}
    </button>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal docprops-dialog ksh-dialog" role="dialog" aria-modal="true" aria-label="Keyboard Shortcuts" data-dialog="keyboard-shortcuts">
        <p className="docprops-title">Keyboard Shortcuts</p>
        <div className="ksh-client">
          <span className="ksh-label" style={{ top: 14 }}>Current set:</span>
          <select className="dp-select ksh-select" style={{ left: 84, top: 10, width: 240 }} data-field="set" value={dialog.current} onChange={(e) => onChange(pickSet(dialog, e.target.value))}>
            {dialog.sets.map((s) => (
              <option key={s.name} value={s.name}>{s.name}</option>
            ))}
          </select>
          {iconButton('Duplicate Set', 330, Icon.kshDuplicate, true, () => onChange(startDuplicate(dialog)), 'duplicate')}
          {iconButton('Rename Set', 351, Icon.kshRename, controls.rename, () => onChange(startRename(dialog)), 'rename')}
          {iconButton('Export Set as HTML', 372, Icon.kshExport, true, onExport, 'export')}
          {iconButton('Delete Set', 395, Icon.kshDelete, true, () => onChange(startDeleteSet(dialog)), 'delete')}
          <div className="ksh-line" style={{ top: 37 }} />

          <span className="ksh-label" style={{ top: 50 }}>Commands:</span>
          <select className="dp-select ksh-select" style={{ left: 84, top: 46, width: 240 }} data-field="group" value={dialog.group} onChange={(e) => onChange(pickGroup(dialog, e.target.value as ShortcutsDialog['group']))}>
            {shortcutGroupsShown(unavailable.shortcutGroups).map((g) => (
              <option key={g.id} value={g.id} disabled={!g.enabled}>{g.label}</option>
            ))}
          </select>

          <div
            className="ksh-tree"
            ref={treeRef}
            role="tree"
            tabIndex={0}
            data-list="tree"
            style={{ left: 84, top: 72, width: 332, height: 146 }}
            onKeyDown={(e) => {
              const key = e.key === 'ArrowUp' ? 'Up' : e.key === 'ArrowDown' ? 'Down' : e.key === 'ArrowRight' ? 'Right' : e.key === 'ArrowLeft' ? 'Left' : null;
              if (!key) return;
              e.preventDefault();
              onChange(treeKey(dialog, key));
            }}
          >
            {rows.map((r) => (
              <div
                key={r.key}
                className={`ksh-tree-row${r.kind === 'folder' ? ' folder' : ''}`}
                role="treeitem"
                data-key={r.key}
                aria-selected={selectedKey === r.key}
                aria-expanded={r.kind === 'folder' ? !!r.open : undefined}
                onMouseDown={() => {
                  onChange(pickTreeRow(dialog, r.key));
                  if (r.kind === 'command' && !factory) focusPress();
                }}
              >
                <span className="ksh-tree-name" style={{ paddingLeft: 4 + r.depth * 16 }}>
                  {r.kind === 'folder' && <span className="ksh-tree-box">{r.open ? '-' : '+'}</span>}
                  {r.label}
                </span>
                <span className="ksh-tree-keys">{r.keys}</span>
              </div>
            ))}
          </div>

          <span className="ksh-label" style={{ top: 226 }}>Description:</span>
          <div className="ksh-description" style={{ left: 84, top: 224, width: 332, height: 34 }} data-field="description">{controls.description}</div>

          <span className="ksh-label" style={{ top: 271 }}>Shortcuts:</span>
          <button type="button" className="ksh-plus" style={{ left: 84, top: 267 }} title="Add Shortcut" aria-label="Add Shortcut" data-action="add" disabled={!controls.add} onClick={() => { onChange(addShortcut(dialog)); focusPress(); }}>+</button>
          <button type="button" className="ksh-plus" style={{ left: 105, top: 267 }} title="Remove Shortcut" aria-label="Remove Shortcut" data-action="remove" disabled={!controls.remove} onClick={() => onChange(removeShortcut(dialog))}>-</button>
          <div className="ksh-rows" role="listbox" data-list="shortcuts" style={{ left: 84, top: 291, width: 332, height: 44 }}>
            {controls.rows.map((r, i) => (
              <div
                key={i}
                className="ksh-row"
                role="option"
                aria-selected={dialog.row === i}
                onMouseDown={() => {
                  onChange(pickRow(dialog, i));
                  if (!factory) focusPress();
                }}
              >
                <span className="ksh-row-mark">{r.shared && Icon.kshWarning14}</span>
                {r.text}
              </div>
            ))}
          </div>

          <span className="ksh-label" style={{ top: 344 }}>Press key:</span>
          <input
            ref={pressRef}
            type="text"
            className="dp-edit ksh-press"
            style={{ left: 84, top: 340, width: 261 }}
            data-field="press-key"
            readOnly
            disabled={!controls.pressKey}
            value={pressText}
            onKeyDown={onPressKey}
          />
          <button type="button" className="modal-button dp-button ksh-change" style={{ left: 345, top: 340, width: 71 }} data-answer="change" disabled={!controls.change} onClick={(e) => onChange(changeShortcut(dialog, e.ctrlKey))}>
            Change
          </button>
          <div className="ksh-notice" style={{ left: 72, top: 362, width: 344, height: 39 }} data-field="notice">
            {notice && (
              <>
                <span className="ksh-notice-icon">{notice.icon}</span>
                <span className="ksh-notice-text">{notice.text}</span>
              </>
            )}
          </div>

          <div className="ksh-line" style={{ top: 401 }} />
          <button type="button" className="modal-button default dp-button" style={{ left: 264, top: 408, width: 75 }} data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button dp-button" style={{ left: 345, top: 408, width: 71 }} data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>

      {top === 'alert' && dialog.alert && (
        <SmallDialog title={APP_NAME} name="alert">
          <p className="modal-text modal-text-lines">{ALERT_TEXT[dialog.alert]}</p>
          <div className="modal-buttons">
            <button type="button" className="modal-button default" data-answer="ok" autoFocus onClick={() => onChange(dismissAlert(dialog))}>OK</button>
          </div>
        </SmallDialog>
      )}

      {top === 'reassign' && dialog.reassign && (
        <SmallDialog title="Reassign?" name="reassign">
          <div className="ksh-reassign">
            <span className="ksh-notice-icon">{Icon.kshWarning24}</span>
            <p className="modal-text modal-text-lines">
              {`"${dialog.reassign.cited}" already uses this shortcut.\nGive it to "${selectedName(dialog)}" instead?\n\n(Ctrl+click the "Change" button to skip this question.)`}
            </p>
          </div>
          <div className="modal-buttons">
            <button type="button" className="modal-button" data-answer="reassign" onClick={() => onChange(answerReassign(dialog, true))}>Reassign</button>
            <button type="button" className="modal-button default" data-answer="cancel" autoFocus onClick={() => onChange(answerReassign(dialog, false))}>Cancel</button>
          </div>
        </SmallDialog>
      )}

      {top === 'name' && dialog.nameDialog && (
        <SmallDialog title={dialog.nameDialog.kind === 'duplicate' ? 'Duplicate' : 'Rename'} name={dialog.nameDialog.kind}>
          <label className="ksh-name-label">
            {dialog.nameDialog.kind === 'duplicate' ? 'Duplicate name:' : 'New name:'}
            <input
              type="text"
              className="dp-edit ksh-name"
              data-field="name"
              autoFocus
              value={dialog.nameDialog.text}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => onChange(nameText(dialog, e.target.value))}
            />
          </label>
          <div className="modal-buttons">
            <button type="button" className="modal-button default" data-answer="ok" onClick={() => onChange(confirmName(dialog))}>OK</button>
            <button type="button" className="modal-button" data-answer="cancel" onClick={() => onChange(cancelName(dialog))}>Cancel</button>
          </div>
        </SmallDialog>
      )}

      {top === 'delete' && dialog.deleteDialog && (
        <SmallDialog title="Delete Set" name="delete">
          <div className="ksh-delete-list" role="listbox" data-list="delete">
            {deleteSetChoices(dialog).map((name) => (
              <div key={name} className="ksh-row" role="option" aria-selected={dialog.deleteDialog!.chosen === name} onMouseDown={() => onChange(pickDeleteSet(dialog, name))}>
                {name}
              </div>
            ))}
          </div>
          <div className="modal-buttons">
            <button type="button" className="modal-button default" data-answer="delete" disabled={dialog.deleteDialog.chosen === null} onClick={() => onChange(confirmDeleteSet(dialog))}>Delete</button>
            <button type="button" className="modal-button" data-answer="cancel" onClick={() => onChange(cancelDeleteSet(dialog))}>Cancel</button>
          </div>
        </SmallDialog>
      )}
    </div>
  );
}

/** O nome do comando escolhido, como o Reassign? o cita. */
function selectedName(d: ShortcutsDialog): string {
  const path = d.selected?.kind === 'command' ? shortcutCommand(d.selected.id)?.path : undefined;
  return path?.[path.length - 1] ?? '';
}

/** Uma janela menor por cima da principal (alerta, Reassign?, Duplicate, Rename, Delete Set). */
function SmallDialog({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return (
    <div className="modal-backdrop ksh-over">
      <div className="modal ksh-small" role="dialog" aria-modal="true" aria-label={title} data-dialog={`ksh-${name}`}>
        <p className="modal-title">{title}</p>
        {children}
      </div>
    </div>
  );
}
