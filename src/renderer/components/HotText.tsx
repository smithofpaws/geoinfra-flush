import { useRef, useState, type CSSProperties } from 'react';

interface Props {
  /** Como o valor aparece ("24.0fps", "50", "2.0s"). */
  text: string;
  /** O que o campo traz selecionado ao abrir (o valor com a precisão de edição). */
  editText: string;
  /** O id do data-layout. */
  layout: string;
  ariaLabel: string;
  className?: string;
  style?: CSSProperties;
  /** O valor passado no `aria-valuenow`. */
  valueNow?: number;
  /** Movimento até esta distância (px, inclusive) é um clique: soltar abre o campo. */
  deadPx: number;
  /** Enter ou Tab: o texto digitado. Esc não chama. */
  onCommit: (text: string) => void;
  /** O arraste: `begin` ao passar de `deadPx`, `move` a cada movimento e `end` ao soltar, com o deslocamento desde o aperto (px de tela). */
  onScrub: (phase: 'begin' | 'move' | 'end', dx: number, dy: number) => void;
}

/**
 * Um número da barra de baixo da Timeline ou do Properties como texto clicável e arrastável (frameRateHotText e
 * ): o clique abre um campo com o valor selecionado; Enter e Tab confirmam, Esc descarta e nada abre aviso. Arrastar manda o deslocamento ao
 * chamador, que sabe a conta (core). O gesto (campo e arraste) é o mesmo do fps.
 */
export function HotText({ text, editText, layout, ariaLabel, className, style, valueNow, deadPx, onCommit, onScrub }: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  const finished = useRef(false);
  const unit = /[a-z]+$/i.exec(text)?.[0] ?? '';
  const drag = useRef<{ x: number; y: number; moving: boolean; dx: number; dy: number } | null>(null);

  if (typed !== null) {
    const finish = (apply: boolean) => {
      if (finished.current) return;
      finished.current = true;
      const value = typed;
      setTyped(null);
      if (apply) onCommit(value);
    };
    return (
      <input
        className={`${className ?? ''} hot-text-edit`}
        style={style}
        data-layout={layout}
        aria-label={ariaLabel}
        ref={(el) => {
          if (el && document.activeElement !== el) {
            el.focus();
            el.select();
          }
        }}
        value={typed}
        spellCheck={false}
        autoComplete="off"
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' || e.key === 'Tab') {
            if (e.key === 'Enter') e.preventDefault();
            finish(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finish(false);
          }
        }}
      />
    );
  }

  return (
    <span
      className={`${className ?? ''} hot-text`}
      style={style}
      data-layout={layout}
      role="spinbutton"
      aria-label={ariaLabel}
      aria-valuenow={valueNow}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, moving: false, dx: 0, dy: 0 };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
        if (!d.moving) {
          if (Math.hypot(dx, dy) <= deadPx) return;
          d.moving = true;
          onScrub('begin', 0, 0);
        }
        d.dx = dx;
        d.dy = dy;
        onScrub('move', dx, dy);
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moving) onScrub('end', d.dx, d.dy);
        else {
          finished.current = false;
          setTyped(editText);
        }
      }}
      onPointerCancel={() => {
        const d = drag.current;
        drag.current = null;
        if (d?.moving) onScrub('end', d.dx, d.dy);
      }}
    >
      {/* No original o sublinhado pontilhado cobre só o número; a unidade ("fps", "s") fica de fora. */}
      {unit ? (
        <>
          {text.slice(0, text.length - unit.length)}
          <span className="hot-text-unit">{unit}</span>
        </>
      ) : (
        text
      )}
    </span>
  );
}
