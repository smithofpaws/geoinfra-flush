import { useEffect } from 'react';
import type { Prompt } from '../fileActions';
import { REVERT_PROMPT } from '../../core/fileCommands';
import { FontMappingDialog } from './FontMappingDialog';
import { NewDocumentDialog } from './NewDocumentDialog';

/**
 * Caixas modais dentro da janela (seguem o tema e aparecem nas capturas): a pergunta de alterações
 * não salvas e os avisos de erro. Enter aciona o botão padrão e Escape cancela.
 */
export function Dialogs({ prompt }: { prompt: Prompt | null }) {
  useEffect(() => {
    // A Font Mapping trata o próprio teclado (Enter = OK, Esc = Cancel devolvem as linhas); a New Document também (Tab, setas, Ctrl+Tab).
    if (!prompt || prompt.kind === 'fontMapping' || prompt.kind === 'newDocument') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      if (prompt.kind === 'message' || prompt.kind === 'notice') prompt.close();
      else if (prompt.kind === 'revert') prompt.answer(e.key === 'Enter' ? 'revert' : 'cancel');
      else if (prompt.kind === 'saveNotice') prompt.answer(e.key === 'Enter' ? 'ok' : 'cancel');
      else prompt.answer(e.key === 'Enter' ? 'save' : 'cancel');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prompt]);

  if (!prompt) return null;
  if (prompt.kind === 'fontMapping') return <FontMappingDialog fileName={prompt.fileName} rows={prompt.rows} catalog={prompt.catalog} onClose={prompt.close} plan={prompt.plan} english={prompt.english} onLoadFont={prompt.onLoadFont} />;
  if (prompt.kind === 'newDocument') return <NewDocumentDialog prompt={prompt} />;
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true">
        {prompt.kind === 'revert' ? (
          <>
            <p className="modal-title">{REVERT_PROMPT.title}</p>
            <p className="modal-text">{REVERT_PROMPT.text}</p>
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="revert" onClick={() => prompt.answer('revert')}>{REVERT_PROMPT.confirm}</button>
              <button className="modal-button" data-answer="cancel" onClick={() => prompt.answer('cancel')}>{REVERT_PROMPT.cancel}</button>
            </div>
          </>
        ) : prompt.kind === 'unsaved' ? (
          <>
            <p className="modal-text">Save changes to &ldquo;{prompt.name}&rdquo; before closing?</p>
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="save" onClick={() => prompt.answer('save')}>Save</button>
              <button className="modal-button" data-answer="dontSave" onClick={() => prompt.answer('dontSave')}>Don&rsquo;t Save</button>
              <button className="modal-button" data-answer="cancel" onClick={() => prompt.answer('cancel')}>Cancel</button>
            </div>
          </>
        ) : prompt.kind === 'saveNotice' ? (
          <>
            <p className="modal-text">{prompt.text}</p>
            {prompt.groups.map((g) => (
              <div key={g.heading} className="modal-group">
                <p className="modal-group-heading">{g.heading}</p>
                <ul className="modal-list">
                  {g.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="ok" onClick={() => prompt.answer('ok')}>OK</button>
              <button className="modal-button" data-answer="cancel" onClick={() => prompt.answer('cancel')}>Cancel</button>
            </div>
          </>
        ) : prompt.kind === 'notice' ? (
          <>
            <p className="modal-text">{prompt.text}</p>
            {prompt.groups.map((g) => (
              <div key={g.heading} className="modal-group">
                <p className="modal-group-heading">{g.heading}</p>
                <ul className="modal-list">
                  {g.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="ok" onClick={prompt.close}>OK</button>
            </div>
          </>
        ) : (
          <>
            {/* As quebras de linha do texto valem (a mensagem de totais do Optimize tem três parágrafos). */}
            <p className="modal-text modal-text-lines">{prompt.text}</p>
            <div className="modal-buttons">
              <button className="modal-button default" data-answer="ok" onClick={prompt.close}>OK</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
