import { useEffect, useRef, type ReactNode } from 'react';
import { dictionaryRows, SETUP_CHECKING_BOXES, SETUP_DOCUMENT_BOXES, type SpellingSetup } from '../../core/spell/setup';
import { spellButtons } from '../../core/spell/session';
import type { SpellingApi, SpellingButton } from '../spellingActions';
import { APP_NAME } from '../../core/packaging';
import { SPELL_MESSAGES } from '../../core/spell/session';

/**
 * As janelas do Check Spelling: a Spelling Setup (420 x 507), o Check Spelling (423 x 287, sempre no mesmo lugar), o Edit Personal Dictionary e as
 * perguntas Yes/No e avisos OK. As posições são as, contadas da janela. O
 * componente só mostra e repassa: o que cada botão faz é de core/spell/session.ts. Enter = botão padrão (Ignore, Yes, OK), Esc = Close, No, Cancel.
 */
export function SpellingDialogs({ api }: { api: SpellingApi }) {
  const { ui, setup, personal } = api.state;
  return (
    <>
      {ui?.kind === 'check' && <CheckDialog api={api} suspended={!!setup} />}
      {ui?.kind === 'ask' && <AskDialog api={api} which={ui.which} />}
      {ui?.kind === 'alert' && <AlertDialog text={ui.text} onOk={api.dismissAlert} />}
      {setup && <SetupDialog api={api} suspended={!!personal} />}
      {personal && <PersonalDialog api={api} />}
    </>
  );
}

/** Enter e Esc da janela que está por cima; só vale tecla posterior à abertura (o Enter do menu chega ao ouvinte recém-registrado). */
function useKeys(active: boolean, onEnter: (e: KeyboardEvent) => void, onEscape: () => void) {
  const latest = useRef({ active, onEnter, onEscape });
  latest.current = { active, onEnter, onEscape };
  useEffect(() => {
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt || !latest.current.active) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        latest.current.onEscape();
      } else if (e.key === 'Enter' && !e.repeat && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else latest.current.onEnter(e);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

const at = (left: number, top: number, width?: number, height?: number) => ({ left, top, ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) });

// ---- Check Spelling ----

function CheckDialog({ api, suspended }: { api: SpellingApi; suspended: boolean }) {
  const ui = api.state.ui;
  const mark = useRef<HTMLElement | null>(null);
  useKeys(!suspended, () => api.press('ignore'), () => api.press('close'));
  // O trecho destacado fica à vista num texto comprido.
  useEffect(() => {
    mark.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  });
  if (ui?.kind !== 'check') return null;
  const p = ui.prompt;
  const enabled = spellButtons(p);
  const btn = (button: SpellingButton, label: string, left: number, top: number, width: number, on = true, isDefault = false) => (
    <button type="button" className={`modal-button spell-button${isDefault ? ' default' : ''}`} style={at(left, top, width, 23)} data-answer={answerName(button)} disabled={!on} onClick={() => api.press(button)}>
      {label}
    </button>
  );
  return (
    <div className="modal-backdrop spell-check-backdrop">
      <div className="modal spell-dialog spell-check-dialog" role="dialog" aria-modal="true" aria-label="Check Spelling" data-dialog="checkSpelling">
        <p className="docprops-title">Check Spelling</p>
        <span className="spell-text" style={at(14, 37)} data-spell="label">{p.label}</span>
        <div className="spell-sentence" style={at(14, 52, 287, 21)} data-spell="text">
          {p.text.slice(0, p.range[0])}
          <mark ref={mark}>{p.text.slice(p.range[0], p.range[1])}</mark>
          {p.text.slice(p.range[1])}
        </div>
        <span className="spell-text" style={at(15, 88)}>Change to:</span>
        <input
          className="dp-edit spell-edit"
          style={at(87, 85, 215, 23)}
          data-spell="changeTo"
          aria-label="Change to"
          value={ui.changeTo}
          disabled={p.duplicate}
          onChange={(e) => api.setChangeTo(e.target.value)}
        />
        <span className="spell-text" style={at(15, 111)}>Suggestions:</span>
        <ul className={`spell-list${p.duplicate ? ' disabled' : ''}`} style={at(87, 111, 215, 109)} data-spell="suggestions" role="listbox" aria-label="Suggestions">
          {p.duplicate || p.suggestions.length === 0 ? (
            <li className="spell-list-empty">(No Suggestions)</li>
          ) : (
            p.suggestions.map((s, i) => (
              <li key={`${s}-${i}`} className={i === ui.picked ? 'selected' : ''} role="option" aria-selected={i === ui.picked} onClick={() => api.pickSuggestion(i)} onDoubleClick={() => api.press('change')}>
                {s}
              </li>
            ))
          )}
        </ul>
        {btn('add', 'Add to Personal', 312, 50, 98, enabled.add)}
        {btn('ignore', 'Ignore', 312, 85, 98, enabled.ignore, true)}
        {btn('ignoreAll', 'Ignore All', 312, 112, 98, enabled.ignoreAll)}
        {btn('change', 'Change', 312, 140, 98, enabled.change)}
        {btn('changeAll', 'Change All', 312, 169, 98, enabled.changeAll)}
        {btn('delete', 'Delete', 312, 197, 98, enabled.delete)}
        <div className="spell-rule" style={at(14, 237, 396, 2)} />
        <button type="button" className="modal-button spell-button" style={at(252, 250, 75, 23)} data-answer="setup" onClick={api.openSetupFromCheck}>
          Setup...
        </button>
        {btn('close', 'Close', 335, 250, 75)}
      </div>
    </div>
  );
}

const answerName = (b: SpellingButton): string => b;

// ---- Perguntas e avisos ----

function AskDialog({ api, which }: { api: SpellingApi; which: 'selectionDone' | 'endReached' }) {
  useKeys(true, () => api.press('yes'), () => api.press('no'));
  const text =
    which === 'selectionDone'
      ? SPELL_MESSAGES.selectionDone.split('\n')
      : SPELL_MESSAGES.endReached.split('\n');
  return (
    <div className="modal-backdrop symbol-notice">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true" aria-label={APP_NAME} data-dialog="spellingAsk" data-which={which}>
        <p className="modal-text">
          {text[0]}
          <br />
          {text[1]}
        </p>
        <div className="modal-buttons">
          <button type="button" className="modal-button default" data-answer="yes" onClick={() => api.press('yes')}>Yes</button>
          <button type="button" className="modal-button" data-answer="no" onClick={() => api.press('no')}>No</button>
        </div>
      </div>
    </div>
  );
}

function AlertDialog({ text, onOk }: { text: string; onOk: () => void }) {
  useKeys(true, onOk, onOk);
  return (
    <div className="modal-backdrop symbol-notice">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true" aria-label={APP_NAME} data-dialog="spellingAlert">
        <p className="modal-text">{text}</p>
        <div className="modal-buttons">
          <button type="button" className="modal-button default" data-answer="ok" onClick={onOk}>OK</button>
        </div>
      </div>
    </div>
  );
}

// ---- Spelling Setup ----

function SetupDialog({ api, suspended }: { api: SpellingApi; suspended: boolean }) {
  const s = api.state.setup;
  useKeys(!suspended, () => api.setupOk(), () => api.setupCancel());
  if (!s) return null;
  const draft = s.draft;
  const set = (change: Partial<SpellingSetup>) => api.setupChange({ ...draft, ...change });
  const group = (title: string, left: number, top: number, width: number, height: number, children?: ReactNode) => (
    <div className="spell-group" style={at(left, top, width, height)}>
      <span className="spell-group-title">{title}</span>
      {children}
    </div>
  );
  const box = (field: string, label: string, left: number, top: number, width: number, checked: boolean, change: (on: boolean) => void) => (
    <label className="dp-check spell-check" style={at(left, top, width)}>
      <input type="checkbox" data-spell={field} checked={checked} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );
  const rows = dictionaryRows(s.available, draft.dictionaries);
  const toggleDictionary = (id: string, on: boolean) => {
    const ids = new Set(draft.dictionaries);
    if (on) ids.add(id);
    else ids.delete(id);
    // Na ordem da lista.
    set({ dictionaries: rows.map((r) => r.id).filter((x) => ids.has(x)) });
  };
  return (
    <div className="modal-backdrop">
      <div className="modal spell-dialog spell-setup-dialog" role="dialog" aria-modal="true" aria-label="Spelling Setup" data-dialog="spellingSetup">
        <p className="docprops-title">Spelling Setup</p>
        {group('Document options', 14, 37, 195, 177)}
        {SETUP_DOCUMENT_BOXES.map(([field, label], i) =>
          box(field, label, 24, 54 + Math.round(i * 16.25), 165, draft.document[field], (on) => set({ document: { ...draft.document, [field]: on } })),
        )}
        <span className="spell-text" style={at(224, 37)}>Dictionaries</span>
        <ul className="spell-dictionaries" style={at(224, 55, 183, 159)} data-spell="dictionaries" aria-label="Dictionaries">
          {rows.map((r) => (
            <li key={r.id}>
              <label className="spell-dictionary">
                <input type="checkbox" data-dictionary={r.id} checked={r.checked} onChange={(e) => toggleDictionary(r.id, e.target.checked)} />
                {r.label}
              </label>
            </li>
          ))}
        </ul>
        {group('Personal dictionary', 14, 226, 393, 80)}
        <span className="spell-text" style={at(24, 249)}>Path:</span>
        <input
          className="dp-edit spell-edit"
          style={at(59, 245, 293, 23)}
          data-spell="personalPath"
          aria-label="Personal dictionary path"
          value={draft.personalPath ?? s.defaultPath}
          onChange={(e) => set({ personalPath: e.target.value === '' || e.target.value === s.defaultPath ? null : e.target.value })}
        />
        <button type="button" className="modal-button spell-button spell-browse" style={at(356, 244, 23, 23)} data-answer="browse" aria-label="Browse for the personal dictionary" onClick={api.setupBrowse}>
          <span className="spell-folder" aria-hidden="true" />
        </button>
        <button type="button" className="modal-button spell-button" style={at(138, 275, 137, 23)} data-answer="editPersonal" onClick={api.setupEditPersonal}>
          Edit Personal Dictionary
        </button>
        {group('Checking options', 14, 317, 393, 140)}
        {SETUP_CHECKING_BOXES.map(([field, label], i) =>
          box(field, label, i < 7 ? 24 : 212, 336 + Math.round((i % 7) * 16.33), i < 7 ? 173 : 173, draft.checking[field], (on) => set({ checking: { ...draft.checking, [field]: on } })),
        )}
        <button type="button" className="modal-button spell-button default" style={at(255, 470, 72, 23)} data-answer="ok" onClick={api.setupOk}>
          OK
        </button>
        <button type="button" className="modal-button spell-button" style={at(335, 470, 72, 23)} data-answer="cancel" onClick={api.setupCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

// ---- Edit Personal Dictionary ----

function PersonalDialog({ api }: { api: SpellingApi }) {
  const p = api.state.personal;
  useKeys(true, () => api.personalOk(), () => api.personalCancel());
  if (!p) return null;
  return (
    <div className="modal-backdrop spell-over-backdrop">
      <div className="modal spell-dialog spell-personal-dialog" role="dialog" aria-modal="true" aria-label="Edit Personal Dictionary" data-dialog="editPersonalDictionary">
        <p className="docprops-title">Edit Personal Dictionary</p>
        <textarea className="spell-personal-text" style={at(3, 26, 303, 294)} data-spell="personalText" aria-label="Personal dictionary words" spellCheck={false} autoFocus value={p.text} onChange={(e) => api.personalChange(e.target.value)} />
        <button type="button" className="modal-button spell-button default" style={at(153, 333, 72, 23)} data-answer="ok" onClick={api.personalOk}>
          OK
        </button>
        <button type="button" className="modal-button spell-button" style={at(234, 333, 72, 23)} data-answer="cancel" onClick={api.personalCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
