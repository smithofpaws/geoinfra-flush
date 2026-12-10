import { useEffect, useRef, useState } from 'react';
import {
  NEW_DOCUMENT_TYPES,
  TEMPLATE_CATEGORIES,
  DOCUMENT_TEMPLATES,
  newDocumentClick,
  newDocumentKey,
  newDocumentTitle,
  templatePreviewSize,
  templatesIn,
  type NewDocumentDialogState,
  type NewDocumentKey,
  type NewDocumentStep,
  type NewDocumentTarget,
} from '../../core/newDocument';
import { Icon } from '../icons';
import type { Prompt } from '../fileActions';

const KEYS: readonly NewDocumentKey['key'][] = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape', 'Home', 'End'];

/**
 * A janela New Document: só desenha o estado do core (core/newDocument.ts) e repassa teclas e cliques; quem decide é o core.
 * Modal dentro da janela, como o Publish Settings. O foco do DOM segue `state.focus` (o elemento com `data-focus`).
 */
export function NewDocumentDialog({ prompt }: { prompt: Extract<Prompt, { kind: 'newDocument' }> }) {
  const [state, setState] = useState<NewDocumentDialogState>(prompt.state);
  const latest = useRef(state);
  latest.current = state;
  const closed = useRef(false);
  const root = useRef<HTMLDivElement>(null);

  const apply = (step: NewDocumentStep) => {
    if (step.kind === 'state') {
      latest.current = step.state;
      setState(step.state);
    } else if (!closed.current) {
      closed.current = true;
      prompt.answer(step);
    }
  };
  const click = (target: NewDocumentTarget, double = false) => apply(newDocumentClick(latest.current, target, double));

  useEffect(() => {
    // A janela abre durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      // Tecla imprimível sem Ctrl/Alt/Meta: a letra inicial da lista.
      const char = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey;
      if (!char && !KEYS.includes(e.key as NewDocumentKey['key'])) return;
      e.preventDefault();
      if (e.key === 'Enter' && e.repeat) return;
      apply(newDocumentKey(latest.current, char ? { key: 'Char', char: e.key } : { key: e.key as NewDocumentKey['key'], shift: e.shiftKey, ctrl: e.ctrlKey }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // O foco do DOM acompanha o do core (Tab, Ctrl+Tab e cliques).
  useEffect(() => {
    root.current?.querySelector<HTMLElement>(`[data-focus='${state.focus}']`)?.focus();
  }, [state.focus, state.tab]);

  const template = DOCUMENT_TEMPLATES.find((t) => t.id === state.template);
  const type = NEW_DOCUMENT_TYPES.find((t) => t.id === state.type)!;
  const preview = template ? templatePreviewSize(template.width, template.height) : null;
  const tabs = [
    ['general', 'General'],
    ['templates', 'Templates'],
  ] as const;

  const row = (id: string, label: string, selected: boolean, target: NewDocumentTarget) => (
    <div
      key={id}
      className={`nd-row${selected ? ' selected' : ''}`}
      data-id={id}
      role="option"
      aria-selected={selected}
      onClick={(e) => {
        e.stopPropagation();
        click(target);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        click(target, true);
      }}
    >
      {Icon.document}
      <span>{label}</span>
    </div>
  );
  const list = (which: 'type' | 'category' | 'template', children: React.ReactNode) => (
    <div className="nd-list" role="listbox" data-list={which} data-focus={which} tabIndex={0} onClick={() => click({ list: which })}>
      {children}
    </div>
  );

  return (
    <div className="modal-backdrop">
      <div ref={root} className="modal nd-modal" role="dialog" aria-modal="true" data-dialog="new-document" data-focus={state.focus} data-tab={state.tab}>
        <p className="modal-title">{newDocumentTitle(state.tab)}</p>
        <div className="nd-body">
          <div className="nd-tabs" data-focus="tabs" tabIndex={0}>
            {tabs.map(([id, label]) => (
              <button key={id} type="button" tabIndex={-1} className={`nd-tab${state.tab === id ? ' active' : ''}`} data-tab={id} onClick={() => click({ tab: id })}>
                {label}
              </button>
            ))}
          </div>
          {state.tab === 'general' ? (
            <div className="nd-page" data-page="general">
              <div className="nd-col" style={{ width: 282 }}>
                <span className="nd-label">Type:</span>
                {list(
                  'type',
                  NEW_DOCUMENT_TYPES.map((t) => row(t.id, t.label, t.id === state.type, { type: t.id })),
                )}
              </div>
              <div className="nd-col" style={{ flex: 1 }}>
                <span className="nd-label">Description:</span>
                <div className="nd-box" style={{ height: 180 }}>
                  <p className="nd-description">{type.description}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="nd-page" data-page="templates">
              <div className="nd-col" style={{ width: 150 }}>
                <span className="nd-label">Category:</span>
                {list(
                  'category',
                  TEMPLATE_CATEGORIES.map((c) => row(c, c, c === state.category, { category: c })),
                )}
              </div>
              <div className="nd-col" style={{ width: 225 }}>
                <span className="nd-label">Templates:</span>
                {list(
                  'template',
                  templatesIn(state.category).map((t) => row(t.id, t.label, t.id === state.template, { template: t.id })),
                )}
              </div>
              <div className="nd-col" style={{ flex: 1 }}>
                <span className="nd-label">Preview:</span>
                <div className="nd-preview-box">
                  {preview ? <div className="nd-preview" style={{ width: preview.width, height: preview.height, background: prompt.previewBackground }} /> : <span>Nothing to preview</span>}
                </div>
                <span className="nd-label" style={{ marginTop: 5 }}>Description:</span>
                <div className="nd-box" style={{ height: 80 }}>
                  <p className="nd-description">{template?.description ?? 'No description'}</p>
                </div>
              </div>
            </div>
          )}
          <div className="nd-buttons">
            <button type="button" className="modal-button default" data-answer="ok" data-focus="ok" onClick={() => click({ button: 'ok' })}>
              OK
            </button>
            <button type="button" className="modal-button" data-answer="cancel" data-focus="cancel" onClick={() => click({ button: 'cancel' })}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
