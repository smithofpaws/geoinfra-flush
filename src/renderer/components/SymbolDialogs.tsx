import { MediaDialogs, SwapBitmapDialog, type MediaDialogState, type SwapBitmapDialogState } from './MediaDialogs';
import { MultiPropertiesDialog, type MultiPropertiesDialogState } from './MultiPropertiesDialog';
import { FontSymbolDialogView, type FontSymbolDialogState } from './FontSymbolDialog';
import { useEffect, useRef, useState } from 'react';
import { REGISTRATION_GRID, SYMBOL_KIND_LABELS, type ConvertOptions, type RegistrationPoint, type SymbolKind } from '../../core/symbol';
import type { Doc } from '../../core/document';
import { SYMBOL_ICONS, SymbolPreview } from './LibraryPanel';

/** A janela Convert to Symbol (F8) com os valores que ela abre. OK recebe o que o usuário deixou; Cancel e Esc só fecham. */
export interface ConvertDialogState {
  kind: 'convert';
  name: string;
  type: SymbolKind;
  /** A lista Type da janela (symbolKindList): o Hatch só com as opções do Flush ligadas. */
  kinds: readonly SymbolKind[];
  registration: RegistrationPoint;
  ok: (options: ConvertOptions) => void;
  cancel: () => void;
}

/** As janelas Duplicate Symbol, Symbol Properties e Create New Symbol: Name e Type; OK devolve o que o usuário deixou. */
export interface SymbolFormDialogState {
  kind: 'duplicate' | 'properties' | 'newSymbol';
  name: string;
  type: SymbolKind;
  kinds: readonly SymbolKind[];
  ok: (o: { name: string; type: SymbolKind }) => void;
  cancel: () => void;
}

/** A janela Move to...: New folder (o nome) ou Existing folder (a árvore das pastas). */
export interface MoveToDialogState {
  kind: 'moveTo';
  option: 'new' | 'existing';
  newName: string;
  folders: readonly { id: string; name: string; depth: number }[];
  ok: (choice: { option: 'new'; name: string } | { option: 'existing'; folder: string | null }) => void;
  cancel: () => void;
}

/** A janela Resolve Library Conflict: um nome já existe na pasta de destino. */
export interface ConflictDialogState {
  kind: 'conflict';
  /** O texto de cima; ausente = o do Move to.... O Import usa o do original. */
  text?: string;
  ok: (choice: 'keep' | 'replace') => void;
  cancel: () => void;
}

/** A janela Duplicate Symbol do Modify > Symbol e do botão da Swap Symbol: só "Symbol name:", OK e Cancel (sem Type nem Folder). */
export interface SymbolNameDialogState {
  kind: 'symbolName';
  name: string;
  ok: (name: string) => void;
  cancel: () => void;
}

/**
 * A janela Swap Symbol: o preview, a lista com o atual marcado, OK, Cancel e Duplicate Symbol.... Duplo clique num item = OK.
 * `highlight` é o realçado que o App impõe (a cópia recém-feita); `over` é a janela de duplicar ou o aviso de nome por cima dela (a Swap fica sem teclado).
 */
export interface SwapDialogState {
  kind: 'swap';
  doc: Doc;
  items: readonly { id: string; name: string; kind: SymbolKind; current: boolean }[];
  ok: (id: string) => void;
  cancel: () => void;
  highlight?: string;
  duplicate: (id: string) => void;
  over?: SymbolNameDialogState | { kind: 'nameTaken'; text: string; ok: () => void; behind: SymbolNameDialogState };
}

type FormLike = ConvertDialogState | SymbolFormDialogState | MoveToDialogState | SymbolNameDialogState;

/**
 * As janelas do Convert to Symbol e da Library: a própria janela e o aviso de nome já usado (um botão, OK; Esc não o fecha). O aviso abre por
 * cima da janela, que continua aberta com o que foi digitado (`behind`).
 */
export type SymbolDialogState =
  | MediaDialogState
  | MultiPropertiesDialogState
  | FontSymbolDialogState
  | FormLike
  | ConflictDialogState
  | SwapDialogState
  | SwapBitmapDialogState
  | Ask3DialogState
  | { kind: 'warning'; text: string; ok: () => void }
  | SceneDeleteDialogState
  | { kind: 'nameTaken'; text: string; ok: () => void; behind: FormLike | null };

/** A pergunta da sequência numerada do Import (Yes, No, Cancel): Enter = Yes (o padrão), Esc = Cancel. */
export interface Ask3DialogState {
  kind: 'ask3';
  text: string;
  yes: () => void;
  no: () => void;
  cancel: () => void;
}

/** O aviso do botão Delete Scene do painel Scene (OK e Cancel, Enter e Esc); Ctrl+clique no botão pula o aviso. */
export interface SceneDeleteDialogState {
  kind: 'sceneDelete';
  text: string;
  ok: () => void;
  cancel: () => void;
}

export function SymbolDialogs({ dialog }: { dialog: SymbolDialogState | null }) {
  if (!dialog) return null;
  if (dialog.kind === 'sceneDelete') return <SceneDeleteDialog key="sceneDelete" dialog={dialog} />;
  if (dialog.kind === 'media') return <MediaDialogs key="media" dialog={dialog} />;
  if (dialog.kind === 'multiProperties') return <MultiPropertiesDialog key="multiProperties" dialog={dialog} />;
  if (dialog.kind === 'fontSymbol') return <FontSymbolDialogView key="fontSymbol" state={dialog} />;
  if (dialog.kind === 'swap') return <SwapDialog key="swap" dialog={dialog} />;
  if (dialog.kind === 'swapBitmap') return <SwapBitmapDialog key="swapBitmap" dialog={dialog} />;
  if (dialog.kind === 'ask3') return <Ask3Dialog key="ask3" dialog={dialog} />;
  if (dialog.kind === 'warning') return <NameTaken key="warning" dialog={dialog} />;
  const main = dialog.kind === 'nameTaken' ? dialog.behind : dialog;
  const frozen = dialog.kind === 'nameTaken';
  return (
    <>
      {main?.kind === 'convert' && <ConvertDialog key="convert" dialog={main} frozen={frozen} />}
      {(main?.kind === 'duplicate' || main?.kind === 'properties' || main?.kind === 'newSymbol') && <FormDialog key={main.kind} dialog={main} frozen={frozen} />}
      {main?.kind === 'symbolName' && <SymbolNameDialog key="symbolName" dialog={main} frozen={frozen} />}
      {main?.kind === 'moveTo' && <MoveToDialog key="moveTo" dialog={main} frozen={frozen} />}
      {main?.kind === 'conflict' && <ConflictDialog key="conflict" dialog={main} />}
      {dialog.kind === 'nameTaken' && <NameTaken dialog={dialog} />}
    </>
  );
}

/** A pergunta de três botões do Import: modal para a janela inteira, Yes é o padrão. */
function Ask3Dialog({ dialog }: { dialog: Ask3DialogState }) {
  useDialogKeys(false, dialog.yes, dialog.cancel);
  return (
    <div className="modal-backdrop symbol-notice">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true">
        <p className="modal-text">{dialog.text}</p>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="yes" onClick={() => dialog.yes()}>Yes</button>
          <button className="modal-button" data-answer="no" onClick={() => dialog.no()}>No</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** O aviso de apagar cena: modal para a janela inteira (no original, só para o painel). Enter = OK, Esc = Cancel. */
function SceneDeleteDialog({ dialog }: { dialog: SceneDeleteDialogState }) {
  useDialogKeys(false, dialog.ok, dialog.cancel);
  return (
    <div className="modal-backdrop symbol-notice">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true">
        <p className="modal-text">{dialog.text}</p>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok()}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Aviso com um botão só. O Enter que confirmou o campo chega ao listener recém-registrado: só vale Enter posterior à abertura. */
function NameTaken({ dialog }: { dialog: { text: string; ok: () => void } }) {
  useEffect(() => {
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        return;
      }
      if (e.key !== 'Enter' || e.repeat) return;
      e.preventDefault();
      if (e.timeStamp < openedAt) return;
      dialog.ok();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);
  return (
    <div className="modal-backdrop symbol-notice">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true">
        <p className="modal-text">{dialog.text}</p>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok()}>OK</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Enter = OK (o botão padrão) e Esc = Cancel, em todas as janelas. Enter num botão que não é o padrão faz o que o botão faz; nos campos é OK.
 * `frozen`: o aviso de nome já usado está por cima e fica com as teclas.
 */
function useDialogKeys(frozen: boolean, ok: () => void, cancel: () => void) {
  const latest = useRef({ frozen, ok, cancel });
  latest.current = { frozen, ok, cancel };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const now = latest.current;
      if (now.frozen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        now.cancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        // Só vale para botão da própria janela: o foco pode ter ficado no botão do painel que a abriu (Delete Scene).
        if (e.target instanceof HTMLButtonElement && e.target.closest('.modal') && !e.target.classList.contains('default')) return;
        e.preventDefault();
        now.ok();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** O Type da janela: a lista na ordem do original e o Hatch no fim (quando `kinds` o traz). */
function TypeSelect({ kinds, value, onChange }: { kinds: readonly SymbolKind[]; value: SymbolKind; onChange: (t: SymbolKind) => void }) {
  return (
    <label className="symbol-field">
      <span>Type:</span>
      <select value={value} aria-label="Symbol type" onChange={(e) => onChange(e.target.value as SymbolKind)}>
        {kinds.map((t) => (
          <option key={t} value={t}>
            {SYMBOL_KIND_LABELS[t]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Name, Type, Registration, Folder (inerte) e os botões OK, Cancel e Advanced (inerte, fora do escopo). Enter = OK, Esc = Cancel. */
function ConvertDialog({ dialog, frozen }: { dialog: ConvertDialogState; frozen: boolean }) {
  const [name, setName] = useState(dialog.name);
  const [type, setType] = useState(dialog.type);
  const [registration, setRegistration] = useState(dialog.registration);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);
  useDialogKeys(frozen, () => dialog.ok({ name, type, registration }), dialog.cancel);

  return (
    <div className="modal-backdrop">
      <div className="modal symbol-dialog" role="dialog" aria-modal="true" aria-label="Convert to Symbol">
        <div className="symbol-dialog-title">Convert to Symbol</div>
        <label className="symbol-field">
          <span>Name:</span>
          <input ref={nameRef} type="text" value={name} aria-label="Symbol name" onChange={(e) => setName(e.target.value)} />
        </label>
        <TypeSelect kinds={dialog.kinds} value={type} onChange={setType} />
        <div className="symbol-field">
          <span>Registration:</span>
          <div className="symbol-grid" role="group" aria-label="Registration">
            {REGISTRATION_GRID.map((r) => (
              <button key={r} data-registration={r} aria-pressed={r === registration} aria-label={`Registration ${r}`} onClick={() => setRegistration(r)} />
            ))}
          </div>
        </div>
        <div className="symbol-field">
          <span>Folder:</span>
          <span className="symbol-folder">Library root</span>
        </div>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok({ name, type, registration })}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
          <button className="modal-button" disabled>Advanced</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Duplicate Symbol (Name, Type, Folder "Library root", OK, Cancel, Advanced) e Symbol Properties (Name, Type, OK, Cancel, Edit, Advanced). O Folder, o
 * Edit e o Advanced ficam inertes (Edit é). Enter = OK, Esc = Cancel.
 */
function FormDialog({ dialog, frozen }: { dialog: SymbolFormDialogState; frozen: boolean }) {
  const [name, setName] = useState(dialog.name);
  const [type, setType] = useState(dialog.type);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);
  useDialogKeys(frozen, () => dialog.ok({ name, type }), dialog.cancel);
  const title = dialog.kind === 'duplicate' ? 'Duplicate Symbol' : dialog.kind === 'newSymbol' ? 'Create New Symbol' : 'Symbol Properties';
  return (
    <div className="modal-backdrop">
      <div className="modal symbol-dialog" role="dialog" aria-modal="true" aria-label={title} data-dialog={dialog.kind}>
        <div className="symbol-dialog-title">{title}</div>
        <label className="symbol-field">
          <span>Name:</span>
          <input ref={nameRef} type="text" value={name} aria-label="Symbol name" onChange={(e) => setName(e.target.value)} />
        </label>
        <TypeSelect kinds={dialog.kinds} value={type} onChange={setType} />
        {(dialog.kind === 'duplicate' || dialog.kind === 'newSymbol') && (
          <div className="symbol-field">
            <span>Folder:</span>
            <span className="symbol-folder">Library root</span>
          </div>
        )}
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok({ name, type })}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
          {dialog.kind === 'properties' && <button className="modal-button" disabled>Edit</button>}
          <button className="modal-button" disabled>Advanced</button>
        </div>
      </div>
    </div>
  );
}

/** Duplicate Symbol: o campo "Symbol name:" e OK, Cancel. Enter = OK, Esc = Cancel; o aviso de nome (vazio ou repetido) abre por cima e a janela fica com o texto. */
function SymbolNameDialog({ dialog, frozen }: { dialog: SymbolNameDialogState; frozen: boolean }) {
  const [name, setName] = useState(dialog.name);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);
  useDialogKeys(frozen, () => dialog.ok(name), dialog.cancel);
  return (
    <div className="modal-backdrop">
      <div className="modal symbol-dialog" role="dialog" aria-modal="true" aria-label="Duplicate Symbol" data-dialog="symbolName">
        <div className="symbol-dialog-title">Duplicate Symbol</div>
        <label className="symbol-field">
          <span>Symbol name:</span>
          <input ref={nameRef} type="text" value={name} aria-label="Symbol name" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok(name)}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Move to...: dois rádios; o campo do New folder fica apagado quando vale Existing e a árvore, quando vale New. Select é o botão padrão. */
function MoveToDialog({ dialog, frozen }: { dialog: MoveToDialogState; frozen: boolean }) {
  const [option, setOption] = useState(dialog.option);
  const [name, setName] = useState(dialog.newName);
  const [folder, setFolder] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);
  const choose = () => dialog.ok(option === 'new' ? { option, name } : { option, folder });
  useDialogKeys(frozen, choose, dialog.cancel);
  return (
    <div className="modal-backdrop">
      <div className="modal symbol-dialog" role="dialog" aria-modal="true" aria-label="Move to..." data-dialog="moveTo">
        <div className="symbol-dialog-title">Move to...</div>
        <div className="symbol-field">
          <label className="symbol-radio">
            <input type="radio" name="move-option" checked={option === 'new'} onChange={() => setOption('new')} aria-label="New folder" />
            <span>New folder:</span>
          </label>
          <input ref={nameRef} type="text" value={name} disabled={option !== 'new'} aria-label="New folder name" onChange={(e) => setName(e.target.value)} />
        </div>
        <label className="symbol-radio">
          <input type="radio" name="move-option" checked={option === 'existing'} onChange={() => setOption('existing')} aria-label="Existing folder" />
          <span>Existing folder:</span>
        </label>
        <div className={`symbol-tree${option === 'existing' ? '' : ' disabled'}`} role="listbox" aria-label="Existing folders">
          {dialog.folders.map((f) => (
            <button
              key={f.id}
              role="option"
              aria-selected={folder === f.id}
              className={`symbol-tree-item${folder === f.id ? ' selected' : ''}`}
              data-folder={f.id}
              style={{ paddingLeft: 6 + f.depth * 14 }}
              disabled={option !== 'existing'}
              onClick={() => setFolder(f.id)}
            >
              {f.name}
            </button>
          ))}
        </div>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={choose}>Select</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Resolve Library Conflict: "Don't replace existing items" (marcado) ou "Replace existing items". */
function ConflictDialog({ dialog }: { dialog: ConflictDialogState }) {
  const [choice, setChoice] = useState<'keep' | 'replace'>('keep');
  useDialogKeys(false, () => dialog.ok(choice), dialog.cancel);
  return (
    <div className="modal-backdrop">
      <div className="modal symbol-dialog" role="dialog" aria-modal="true" aria-label="Resolve Library Conflict" data-dialog="conflict">
        <div className="symbol-dialog-title">Resolve Library Conflict</div>
        <p className="modal-text">{dialog.text ?? 'The destination folder already has items with the same names as the ones you are moving.'}</p>
        <label className="symbol-radio">
          <input type="radio" name="conflict-choice" checked={choice === 'keep'} onChange={() => setChoice('keep')} aria-label="Don't replace existing items" />
          <span>Don't replace existing items</span>
        </label>
        <label className="symbol-radio">
          <input type="radio" name="conflict-choice" checked={choice === 'replace'} onChange={() => setChoice('replace')} aria-label="Replace existing items" />
          <span>Replace existing items</span>
        </label>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok(choice)}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Swap Symbol: o preview do item realçado, a lista em ordem crescente com o atual marcado, OK, Cancel e Duplicate Symbol... (com o realçado). */
function SwapDialog({ dialog }: { dialog: SwapDialogState }) {
  const [picked, setPicked] = useState(dialog.items.find((i) => i.current)?.id ?? dialog.items[0]?.id ?? '');
  // A cópia recém-feita fica realçada (a marca do atual continua no original).
  useEffect(() => {
    if (dialog.highlight) setPicked(dialog.highlight);
  }, [dialog.highlight]);
  useDialogKeys(!!dialog.over, () => dialog.ok(picked), dialog.cancel);
  const item = dialog.doc.library?.find((i) => i.id === picked);
  const form = dialog.over?.kind === 'nameTaken' ? dialog.over.behind : dialog.over;
  return (
    <>
      <div className="modal-backdrop">
        <div className="modal symbol-dialog swap-dialog" role="dialog" aria-modal="true" aria-label="Swap Symbol" data-dialog="swap">
          <div className="symbol-dialog-title">Swap Symbol</div>
          <div className="swap-body">
            <div className="swap-list" role="listbox" aria-label="Symbols">
              {dialog.items.map((i) => (
                <button
                  key={i.id}
                  role="option"
                  aria-selected={picked === i.id}
                  className={`swap-item${picked === i.id ? ' selected' : ''}`}
                  data-symbol={i.id}
                  onClick={() => setPicked(i.id)}
                  onDoubleClick={() => dialog.ok(i.id)}
                >
                  <span className="swap-icon">{SYMBOL_ICONS[i.kind]}</span>
                  <span className="swap-name">{i.name}</span>
                  {i.current && <span className="swap-check" aria-label="Current">{'✓'}</span>}
                </button>
              ))}
            </div>
            <div className="swap-preview"><SymbolPreview item={item} library={dialog.doc.library ?? []} media={dialog.doc.media} /></div>
          </div>
          <div className="modal-buttons">
            <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok(picked)}>OK</button>
            <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
            <button className="modal-button" data-answer="duplicate" disabled={!item} onClick={() => dialog.duplicate(picked)}>Duplicate Symbol...</button>
          </div>
        </div>
      </div>
      {form && <SymbolNameDialog key="symbolName" dialog={form} frozen={dialog.over?.kind === 'nameTaken'} />}
      {dialog.over?.kind === 'nameTaken' && <NameTaken key="nameTaken" dialog={dialog.over} />}
    </>
  );
}
