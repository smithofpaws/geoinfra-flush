import { useEffect, useRef } from 'react';
import { COPYRIGHT_STATUS_LIST, FILE_INFO_TABS, type CopyrightStatus, type FileInfo, type FileInfoDialog as Dialog } from '../../core/fileInfo';
import { APP_NAME } from '../../core/packaging';

interface Props {
  /** O nome do documento (o título da janela). */
  title: string;
  dialog: Dialog;
  onChange: (next: Dialog) => void;
  onOk: () => void;
  onCancel: () => void;
}

/**
 * A janela File Info: 680 × 620, o nome do documento no título e as 13 abas do original; só a Description funciona (as outras ficam visíveis e
 * desabilitadas, como o Import... e o Go To URL...). O componente só repassa o que se digita; as contas (Keywords, o que vai na XMP) são do core (`fileInfo.ts`).
 * Enter num campo de uma linha = OK (nas caixas de várias linhas é quebra de linha), Esc = Cancel; modal dentro da janela.
 */
export function FileInfoDialog({ title, dialog, onChange, onOk, onCancel }: Props) {
  const latest = useRef({ onOk, onCancel });
  latest.current = { onOk, onCancel };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        latest.current.onCancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLTextAreaElement) return;
        e.preventDefault();
        e.stopPropagation();
        if (target instanceof HTMLButtonElement) target.click();
        else latest.current.onOk();
      }
    };
    // Captura: com a File Info por cima das Publish Settings o teclado é só desta janela.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const info = dialog.info;
  const set = (patch: Partial<FileInfo>) => onChange({ ...dialog, info: { ...info, ...patch } });
  const line = (field: 'title' | 'author' | 'authorTitle' | 'descriptionWriter' | 'copyrightUrl', label: string, focus = false) => (
    <>
      <span className="fi-label">{label}:</span>
      <input
        className="fi-edit"
        data-field={field}
        aria-label={label}
        value={info[field]}
        autoComplete="off"
        spellCheck={false}
        ref={
          focus
            ? (el) => {
                if (el && !el.dataset.focused) {
                  el.dataset.focused = '1';
                  el.focus();
                }
              }
            : undefined
        }
        onChange={(e) => set({ [field]: e.target.value })}
      />
    </>
  );
  const area = (field: 'description' | 'copyrightNotice', label: string) => (
    <>
      <span className="fi-label fi-top">{label}:</span>
      <textarea className="fi-area" data-field={field} aria-label={label} value={info[field]} spellCheck={false} onChange={(e) => set({ [field]: e.target.value })} />
    </>
  );

  return (
    <div className="modal-backdrop">
      <div className="modal fileinfo-dialog" role="dialog" aria-modal="true" aria-label={`File Info - ${title}`} data-dialog="file-info">
        <p className="fileinfo-title">{title}</p>
        <div className="fileinfo-tabs" role="tablist">
          {FILE_INFO_TABS.map((t, i) => (
            <button key={t.label} type="button" role="tab" className={`fi-tab${i === 0 ? ' active' : ''}`} data-tab={t.label} aria-selected={i === 0} disabled={!t.enabled}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="fileinfo-body">
          {line('title', 'Document Title', true)}
          {line('author', 'Author')}
          {line('authorTitle', 'Author Title')}
          {area('description', 'Description')}
          <span className="fi-label">Rating:</span>
          <span className="fi-stars" role="radiogroup" aria-label="Rating">
            {[1, 2, 3, 4, 5].map((k) => (
              <button
                key={k}
                type="button"
                className={`fi-star${k <= info.rating ? ' lit' : ''}`}
                data-field={`rating-${k}`}
                aria-label={`${k} star${k === 1 ? '' : 's'}`}
                aria-pressed={k <= info.rating}
                onClick={() => set({ rating: k === info.rating ? 0 : k })}
              >
                ★
              </button>
            ))}
          </span>
          {line('descriptionWriter', 'Description Writer')}
          <span className="fi-label fi-top">Keywords:</span>
          <span className="fi-stack">
            <textarea className="fi-area" data-field="keywords" aria-label="Keywords" value={dialog.keywordsText} spellCheck={false} onChange={(e) => onChange({ ...dialog, keywordsText: e.target.value })} />
            <span className="fi-hint">Separate several keywords with semicolons or commas</span>
          </span>
          <span className="fi-label">Copyright Status:</span>
          <select
            className="fi-select"
            data-field="copyrightStatus"
            aria-label="Copyright Status"
            value={info.copyrightStatus}
            onChange={(e) => set({ copyrightStatus: e.target.value as CopyrightStatus })}
          >
            {COPYRIGHT_STATUS_LIST.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          {area('copyrightNotice', 'Copyright Notice')}
          <span className="fi-label">Copyright Info URL:</span>
          <span className="fi-row">
            <input className="fi-edit" data-field="copyrightUrl" aria-label="Copyright Info URL" value={info.copyrightUrl} autoComplete="off" spellCheck={false} onChange={(e) => set({ copyrightUrl: e.target.value })} />
            <button type="button" className="modal-button fi-goto" data-field="goToUrl" disabled>
              Go To URL...
            </button>
          </span>
          <span className="fi-label">Created:</span>
          <span className="fi-static" data-field="created" />
          <span className="fi-label">Modified:</span>
          <span className="fi-static" data-field="modified" />
          <span className="fi-label">Application:</span>
          <span className="fi-static" data-field="application">{APP_NAME}</span>
          <span className="fi-label">Format:</span>
          <span className="fi-static" data-field="format" />
        </div>
        <div className="fileinfo-footer">
          <button type="button" className="modal-button" data-field="import" disabled>
            Import...
          </button>
          <span className="fi-spacer" />
          <button type="button" className="modal-button default" data-answer="ok" onClick={onOk}>
            OK
          </button>
          <button type="button" className="modal-button" data-answer="cancel" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
