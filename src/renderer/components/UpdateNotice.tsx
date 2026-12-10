import type { ReactNode } from 'react';
import { noticeView } from '../../core/update';
import type { UpdateNotice as Notice, UpdateNoticeAnswer } from '../../core/update';

/**
 * O aviso não modal de atualização, no canto de baixo à direita: o texto e dois botões ("Flush x.y.z is ready to install" com Restart now e Later;
 * ou o aviso de pasta sem permissão e de troca que falhou, com Open release page e Close). Não pega o foco ao aparecer e some enquanto outra janela
 * modal está aberta (`hidden`). A regra do texto é do core (noticeView); o App responde aos botões.
 */
export function UpdateNotice({ notice, hidden, onAnswer }: { notice: Notice | null; hidden: boolean; onAnswer: (answer: UpdateNoticeAnswer) => void }): ReactNode {
  if (!notice || hidden) return null;
  const view = noticeView(notice);
  return (
    <div className="update-notice" role="status" data-update-notice={notice.kind}>
      <p className="update-notice-text">{view.text}</p>
      <div className="update-notice-buttons">
        {view.buttons.map((b) => (
          <button key={b.answer} type="button" className="modal-button" data-answer={b.answer} onClick={() => onAnswer(b.answer)}>
            {b.label}
          </button>
        ))}
      </div>
    </div>
  );
}
