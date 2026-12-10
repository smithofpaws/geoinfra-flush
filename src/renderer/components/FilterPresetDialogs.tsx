// As janelas dos Presets de filtros: Save Preset As, Rename Preset e Delete Preset. A regra (nome aparado, vazio, repetido sem maiúsculas,
// a lista) vive em src/core/filterPresets.ts; o App guarda o resultado (e grava o arquivo) e diz aqui só se deu certo.

import { useEffect, useRef, useState } from 'react';
import type { FilterPreset } from '../../core/filterPresets';

export type PresetDialogKind = 'saveAs' | 'rename' | 'delete';
export type PresetAnswer = 'ok' | 'empty' | 'exists';

const TAKEN = 'A preset with this name already exists.';

/** Enter = o botão padrão e Esc = fechar, em todas as janelas. */
function useKeys(ok: () => void, close: () => void) {
  const latest = useRef({ ok, close });
  latest.current = { ok, close };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        latest.current.close();
      } else if (e.key === 'Enter' && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        latest.current.ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function SaveAs(props: { onSave: (name: string) => PresetAnswer; onClose: () => void }) {
  const [name, setName] = useState('');
  const [warning, setWarning] = useState<string | null>(null);
  const ok = () => {
    const answer = props.onSave(name);
    if (answer === 'ok') props.onClose();
    else if (answer === 'exists') setWarning(TAKEN);
  };
  useKeys(ok, props.onClose);
  return (
    <div className="modal-backdrop">
      <div className="modal preset-dialog" role="dialog" aria-modal="true" data-preset-dialog="saveAs">
        <div className="modal-title">Save Preset As</div>
        <label className="symbol-field"><span>Preset name:</span><input type="text" data-preset-name autoFocus value={name} onChange={(e) => { setName(e.target.value); setWarning(null); }} /></label>
        {warning && <p className="modal-text" data-preset-warning>{warning}</p>}
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={ok}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={props.onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function PresetList(props: { presets: readonly FilterPreset[]; selected: string | null; onSelect: (name: string) => void; onEdit?: (name: string) => void; editing?: { from: string; text: string } | null; onText?: (text: string) => void; onCommit?: () => void }) {
  return (
    <ul className="preset-list" role="listbox">
      {props.presets.map((p) => {
        const editing = props.editing?.from === p.name;
        return (
          <li
            key={p.name} role="option" aria-selected={props.selected === p.name} data-preset-item={p.name}
            className={`preset-item${props.selected === p.name ? ' selected' : ''}`}
            onClick={() => props.onSelect(p.name)}
            onDoubleClick={() => props.onEdit?.(p.name)}
          >
            {editing ? (
              <input
                className="prop-edit" data-preset-edit autoFocus value={props.editing!.text}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => props.onText?.(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    props.onCommit?.();
                  }
                }}
              />
            ) : (
              <span>{p.name}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Rename(props: { presets: readonly FilterPreset[]; onRename: (from: string, to: string) => PresetAnswer; onClose: () => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ from: string; text: string } | null>(null);
  const [pending, setPending] = useState<{ from: string; to: string } | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const commitEdit = () => {
    if (editing && editing.text.trim() && editing.text.trim() !== editing.from) setPending({ from: editing.from, to: editing.text.trim() });
    setEditing(null);
  };
  const ok = () => {
    if (editing) return commitEdit();
    if (!pending) return;
    const answer = props.onRename(pending.from, pending.to);
    if (answer === 'ok') props.onClose();
    else if (answer === 'exists') setWarning(TAKEN);
  };
  useKeys(ok, props.onClose);
  // A lista mostra o nome novo digitado até o botão Rename valer.
  const shown = props.presets.map((p) => (pending?.from === p.name ? { ...p, name: pending.to } : p));
  return (
    <div className="modal-backdrop">
      <div className="modal preset-dialog" role="dialog" aria-modal="true" data-preset-dialog="rename">
        <div className="modal-title">Rename Preset</div>
        <PresetList
          presets={shown} selected={selected} onSelect={setSelected}
          onEdit={(name) => setEditing({ from: pending?.to === name ? pending.from : name, text: name })}
          editing={editing && { from: pending?.from === editing.from ? pending.to : editing.from, text: editing.text }}
          onText={(text) => setEditing((e) => e && { ...e, text })} onCommit={commitEdit}
        />
        {warning && <p className="modal-text" data-preset-warning>{warning}</p>}
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="rename" disabled={!pending} onClick={ok}>Rename</button>
          <button className="modal-button" data-answer="cancel" onClick={props.onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function Delete(props: { presets: readonly FilterPreset[]; onDelete: (name: string) => void; onClose: () => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  // Apaga sem confirmação; a janela continua aberta com o que sobrou.
  const del = () => {
    if (selected === null) return;
    props.onDelete(selected);
    setSelected(null);
  };
  useKeys(del, props.onClose);
  return (
    <div className="modal-backdrop">
      <div className="modal preset-dialog" role="dialog" aria-modal="true" data-preset-dialog="delete">
        <div className="modal-title">Delete Preset</div>
        <PresetList presets={props.presets} selected={selected} onSelect={setSelected} />
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="delete" disabled={selected === null} onClick={del}>Delete</button>
          <button className="modal-button" data-answer="close" onClick={props.onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export function FilterPresetDialogs(props: {
  kind: PresetDialogKind | null;
  presets: readonly FilterPreset[];
  onSave: (name: string) => PresetAnswer;
  onRename: (from: string, to: string) => PresetAnswer;
  onDelete: (name: string) => void;
  onClose: () => void;
}) {
  if (props.kind === 'saveAs') return <SaveAs onSave={props.onSave} onClose={props.onClose} />;
  if (props.kind === 'rename') return <Rename presets={props.presets} onRename={props.onRename} onClose={props.onClose} />;
  if (props.kind === 'delete') return <Delete presets={props.presets} onDelete={props.onDelete} onClose={props.onClose} />;
  return null;
}
