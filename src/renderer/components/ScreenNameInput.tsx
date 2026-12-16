import { useEffect, useRef, useState } from 'react';

interface ScreenNameInputProps {
  /** O nome de agora (o campo volta a ele no Esc e acompanha o modelo quando ele muda). */
  value: string;
  /** Confirma o texto: true = vale (ou nada mudou), false = recusado (o aviso já foi mostrado por quem chamou). */
  onCommit: (name: string) => boolean;
  /** O campo acabou (confirmou ou cancelou): quem o abriu o fecha. O campo do Properties não passa isto e fica sempre aberto. */
  onDone?: () => void;
  className: string;
  label: string;
  /** Foco e nome todo escolhido ao montar (o campo que o painel abre no duplo clique ou no F2). */
  autoFocus?: boolean;
}

/**
 * O campo do nome de uma tela, o do painel Screen Outline e o do Properties: Enter e perder o foco confirmam, Esc volta ao nome. Recusado (nome em uso, com espaço...), o
 * texto fica e o foco volta quando o aviso fecha; o foco que o próprio aviso toma não confirma de novo. As teclas do campo não sobem ao painel nem aos atalhos.
 */
export function ScreenNameInput({ value, onCommit, onDone, className, label, autoFocus }: ScreenNameInputProps) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  /** O aviso está aberto: o foco que sai para ele não confirma outra vez. */
  const warned = useRef(false);
  /** O campo já acabou: o blur que o desmontar provoca não confirma. */
  const finished = useRef(false);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (!autoFocus) return;
    ref.current?.focus();
    ref.current?.select();
  }, [autoFocus]);
  const finish = () => {
    finished.current = true;
    onDone?.();
  };
  const commit = () => {
    if (warned.current || finished.current) return;
    if (onCommit(text)) {
      if (onDone) finish();
      return;
    }
    warned.current = true;
    // O aviso é uma caixa modal: o foco volta ao campo quando ela some.
    const back = () => {
      if (document.querySelector('[role="alertdialog"]')) {
        requestAnimationFrame(back);
        return;
      }
      warned.current = false;
      ref.current?.focus();
    };
    requestAnimationFrame(back);
  };
  const cancel = () => {
    setText(value);
    if (onDone) finish();
    else {
      // O campo que fica aberto perde o foco sem confirmar o que foi digitado.
      finished.current = true;
      ref.current?.blur();
      finished.current = false;
    }
  };
  return (
    <input
      ref={ref}
      className={className}
      aria-label={label}
      value={text}
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') cancel();
      }}
    />
  );
}
