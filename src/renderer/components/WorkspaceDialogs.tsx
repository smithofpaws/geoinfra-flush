// As janelas dos workspaces: New Workspace, Manage Workspaces, Rename Workspace e as perguntas e avisos delas. As regras de nome
// (vazio, só espaços, repetido) são do core (workspaces.ts: checkNewWorkspaceName, checkRenameWorkspace); aqui só se desenha e se repassa.
// Os textos são próprios, em inglês, como o resto da interface.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WorkspaceLayoutApi } from '../workspaceLayoutActions';

/** Qual janela está aberta; null = nenhuma. `ask` e `alert` abrem por cima da janela de trás (`back`). */
export type WorkspaceDialogState =
  | { kind: 'new'; typed: string }
  | { kind: 'manage'; selected: string | null }
  | { kind: 'rename'; from: string; typed: string }
  | { kind: 'ask'; text: string; yes: () => void; no: () => void }
  | { kind: 'alert'; text: string; ok: () => void }
  | null;

/** O botão que o Enter aciona (`default`). */
function Buttons({ children }: { children: ReactNode }) {
  return <div className="modal-buttons">{children}</div>;
}

/** Campo de nome com o texto selecionado ao abrir (e depois de um No). */
function NameField({ value, onChange, onEnter, onEscape, seq }: { value: string; onChange: (v: string) => void; onEnter: () => void; onEscape: () => void; seq: number }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, [seq]);
  return (
    <input
      ref={ref}
      className="workspace-name"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') onEnter();
        else if (e.key === 'Escape') onEscape();
      }}
    />
  );
}

export function WorkspaceDialogs({ ws, dialog, setDialog }: { ws: WorkspaceLayoutApi; dialog: WorkspaceDialogState; setDialog: (d: WorkspaceDialogState) => void }) {
  const [seq, setSeq] = useState(0);
  // O Esc fecha o que está por cima (a pergunta e o aviso o tratam à parte: o aviso não fecha com Esc, a pergunta vale como No).
  useEffect(() => {
    if (!dialog || dialog.kind === 'alert') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (dialog.kind === 'ask') dialog.no();
        else if (dialog.kind === 'rename') setDialog({ kind: 'manage', selected: dialog.from });
        else setDialog(null);
      } else if (e.key === 'Enter' && (dialog.kind === 'ask' || dialog.kind === 'manage')) {
        e.stopPropagation();
        if (dialog.kind === 'ask') dialog.yes();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [dialog, setDialog]);

  if (!dialog) return null;

  if (dialog.kind === 'alert') {
    return (
      <div className="modal-backdrop">
        <div className="modal" role="alertdialog">
          <p className="modal-text">{dialog.text}</p>
          <Buttons>
            <button className="modal-button default" autoFocus onClick={dialog.ok}>OK</button>
          </Buttons>
        </div>
      </div>
    );
  }
  if (dialog.kind === 'ask') {
    return (
      <div className="modal-backdrop">
        <div className="modal" role="alertdialog">
          <p className="modal-text">{dialog.text}</p>
          <Buttons>
            <button className="modal-button default" autoFocus onClick={dialog.yes}>Yes</button>
            <button className="modal-button" onClick={dialog.no}>No</button>
          </Buttons>
        </div>
      </div>
    );
  }
  if (dialog.kind === 'manage') {
    const names = ws.userWorkspaces;
    const sel = dialog.selected && names.includes(dialog.selected) ? dialog.selected : null;
    return (
      <div className="modal-backdrop">
        <div className="modal workspace-manage" role="dialog" aria-label="Manage Workspaces">
          <p className="modal-text">Manage Workspaces</p>
          <ul className="workspace-list">
            {names.map((n) => (
              <li key={n} className={`workspace-list-item${n === sel ? ' selected' : ''}`} onClick={() => setDialog({ kind: 'manage', selected: n })}>
                {n}
              </li>
            ))}
          </ul>
          <Buttons>
            <button className="modal-button" disabled={!sel} onClick={() => sel && setDialog({ kind: 'rename', from: sel, typed: sel })}>Rename...</button>
            <button
              className="modal-button"
              disabled={!sel}
              onClick={() =>
                sel &&
                setDialog({
                  kind: 'ask',
                  text: `Delete the workspace "${sel}"?`,
                  yes: () => {
                    ws.deleteWorkspace(sel);
                    setDialog({ kind: 'manage', selected: null });
                  },
                  no: () => setDialog({ kind: 'manage', selected: sel }),
                })
              }
            >
              Delete
            </button>
            <button className="modal-button default" onClick={() => setDialog(null)}>OK</button>
          </Buttons>
        </div>
      </div>
    );
  }

  // New Workspace e Rename Workspace: o campo, o OK desabilitado com o nome vazio (ou igual, no Rename) e as perguntas.
  const isNew = dialog.kind === 'new';
  const check = isNew ? ws.checkNew(dialog.typed) : ws.checkRename(dialog.from, dialog.typed);
  const disabled = check.kind === 'empty' || check.kind === 'same';
  const back = (typed: string): WorkspaceDialogState => (isNew ? { kind: 'new', typed } : { kind: 'rename', from: dialog.from, typed });
  const confirm = () => {
    if (disabled) return;
    if (check.kind === 'blank') {
      setDialog({ kind: 'alert', text: 'Please enter a name for the workspace.', ok: () => setDialog(back(dialog.typed)) });
      return;
    }
    const apply = (name: string) => {
      if (isNew) {
        ws.saveWorkspaceAs(name);
        setDialog(null);
      } else {
        ws.renameWorkspace(dialog.from, name);
        setDialog({ kind: 'manage', selected: name });
      }
    };
    if (check.kind === 'exists') {
      const existing = check.name;
      setDialog({
        kind: 'ask',
        text: `A workspace named "${existing}" already exists. Do you want to replace it?`,
        yes: () => apply(existing),
        no: () => {
          setSeq((n) => n + 1);
          setDialog(back(dialog.typed));
        },
      });
      return;
    }
    if (check.kind === 'ok') apply(check.name);
  };
  return (
    <div className="modal-backdrop">
      <div className="modal workspace-dialog" role="dialog" aria-label={isNew ? 'New Workspace' : 'Rename Workspace'}>
        <p className="modal-text">{isNew ? 'Name:' : `Rename "${dialog.from}" to:`}</p>
        <NameField
          value={dialog.typed}
          seq={seq}
          onChange={(v) => setDialog(back(v))}
          onEnter={confirm}
          onEscape={() => setDialog(isNew ? null : { kind: 'manage', selected: dialog.from })}
        />
        <Buttons>
          <button className="modal-button default" disabled={disabled} onClick={confirm}>OK</button>
          <button className="modal-button" onClick={() => setDialog(isNew ? null : { kind: 'manage', selected: dialog.from })}>Cancel</button>
        </Buttons>
      </div>
    </div>
  );
}
