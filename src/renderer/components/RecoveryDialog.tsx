import { useEffect, useRef } from 'react';
import { RECOVERY_TEXT, restoreEnabled, type RecoveryAnswer, type RecoveryDialogState } from '../../core/autoRecovery';

interface Props {
  state: RecoveryDialogState;
  /** O que o usuário respondeu; o passo seguinte (a pergunta do Discard, abrir, apagar, guardar) é de recoveryDialogStep. */
  onAnswer: (answer: RecoveryAnswer) => void;
}

/**
 * A janela "Flush closed unexpectedly": a lista das cópias de recuperação com Restore, Discard e Later; o Discard pergunta antes (Yes/No).
 * Modal (`.modal-backdrop`): o argumento, o arrastar e os recentes esperam por ela. O estado e os passos são do core; aqui só se desenha e se encaminha o teclado
 * (Enter = Restore, Esc = Later; com a pergunta aberta Enter = No e Esc = No).
 */
export function RecoveryDialog({ state, onAnswer }: Props) {
  const latest = useRef({ state, onAnswer });
  latest.current = { state, onAnswer };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      const { state: s, onAnswer: answer } = latest.current;
      if (e.key === 'Escape') answer('escape');
      else if (s.confirming) answer('no');
      else if (restoreEnabled(s)) answer('restore');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const canRestore = restoreEnabled(state);
  const [name, location, saved] = RECOVERY_TEXT.columns;
  return (
    <>
      <div className="modal-backdrop" data-dialog="recovery">
        <div className="modal recovery-modal" role="dialog" aria-modal="true" aria-label={RECOVERY_TEXT.title}>
          <p className="modal-title">{RECOVERY_TEXT.title}</p>
          <p className="modal-text">{RECOVERY_TEXT.intro}</p>
          <div className="recovery-list" data-field="recovery.list">
            <div className="recovery-row recovery-head">
              <span>{name}</span>
              <span>{location}</span>
              <span>{saved}</span>
            </div>
            {state.rows.map((r) => (
              <div key={r.key} className={r.problem ? 'recovery-row problem' : 'recovery-row'} data-key={r.key} data-problem={r.problem ?? ''}>
                <span className="recovery-cell" title={r.name}>
                  {r.name}
                </span>
                <span className="recovery-cell" title={r.location}>
                  {r.location}
                </span>
                <span className="recovery-cell">{r.problem ? '' : r.time}</span>
              </div>
            ))}
          </div>
          <div className="modal-buttons">
            <button className="modal-button default" data-answer="restore" disabled={!canRestore} onClick={() => onAnswer('restore')}>
              Restore
            </button>
            <button className="modal-button" data-answer="discard" onClick={() => onAnswer('discard')}>
              Discard
            </button>
            <button className="modal-button" data-answer="later" onClick={() => onAnswer('later')}>
              Later
            </button>
          </div>
        </div>
      </div>
      {state.confirming && (
        <div className="modal-backdrop" data-dialog="recovery-confirm">
          <div className="modal" role="alertdialog" aria-modal="true">
            <p className="modal-text">{RECOVERY_TEXT.confirm}</p>
            <div className="modal-buttons">
              <button className="modal-button" data-answer="yes" onClick={() => onAnswer('yes')}>
                Yes
              </button>
              <button className="modal-button default" data-answer="no" onClick={() => onAnswer('no')}>
                No
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
