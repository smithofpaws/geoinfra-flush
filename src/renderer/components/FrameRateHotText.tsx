import { useRef, type CSSProperties } from 'react';
import { formatDialogFps, hotTextFrameRate, scrubFrameRate } from '../../core/documentProperties';
import { HotText } from './HotText';

/** Movimento de até 1,5 px é um clique (o aperto passava a arrastar a partir de 2 px: com pixels inteiros, o mesmo). */
const CLICK_PX = 1.5;

interface Props {
  value: number;
  /** Como o número aparece ("24.00" no Properties, "24.0fps" na Timeline). */
  format: (fps: number) => string;
  /** O id do data-layout. */
  layout: string;
  className?: string;
  style?: CSSProperties;
  /** Enter ou Tab: o fps lido do texto (hotTextFrameRate). Esc não chama. */
  onCommit: (fps: number) => void;
  /** O arraste: `begin` com o fps de partida, `move` a cada movimento (scrubFrameRate), `end` com o último. */
  onScrub: (phase: 'begin' | 'move' | 'end', fps: number) => void;
}

/**
 * O fps do documento como texto clicável e arrastável (Properties e barra da Timeline frameRateHotText): o clique abre um campo com o
 * valor selecionado; Enter e Tab confirmam, Esc descarta e nada abre aviso. Arrastar muda o valor ao vivo (a direita e para cima sobem). As contas são
 * do core (`hotTextFrameRate`, `scrubFrameRate`); o gesto vira um passo de Desfazer no `useDocumentProperties`. O texto clicável em si é o `HotText`.
 */
export function FrameRateHotText({ value, format, layout, className, style, onCommit, onScrub }: Props) {
  const scrub = useRef({ start: value, last: value });
  return (
    <HotText
      text={format(value)}
      editText={formatDialogFps(value)}
      layout={layout}
      ariaLabel="Frame rate"
      valueNow={value}
      className={className}
      style={style}
      deadPx={CLICK_PX}
      onCommit={(text) => onCommit(hotTextFrameRate(text))}
      onScrub={(phase, dx, dy) => {
        if (phase === 'begin') {
          scrub.current = { start: value, last: value };
          onScrub('begin', value);
          return;
        }
        if (phase === 'move') scrub.current.last = scrubFrameRate(scrub.current.start, dx, dy);
        onScrub(phase, scrub.current.last);
      }}
    />
  );
}
