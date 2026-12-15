import { useContext, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { alphaPercent, draggedAlpha, draggedAlphaPercent, opaqueColor, parseHex, toHex, withAlpha } from '../../core/color';
import { chipColorAt, type Gradient } from '../../core/gradient';
import { SwatchesContext } from '../swatchesContext';
import { toColor } from '../../core/color';
import { systemPickerInitial, systemPickerResult } from '../../core/systemColorPicker';
import { gradientCss } from '../gradientCss';
import { Icon } from '../icons';

interface Props {
  /** A caixa que abriu o seletor (em pixels da janela): ele abre logo abaixo dela e fica dentro da janela. */
  anchor: DOMRect;
  /** A cor de agora; null = "No color". */
  current: string | null;
  /** O botão "No color" fica desabilitado quando a ferramenta ativa pinta com esta cor (ver tools.ts). */
  noColorEnabled: boolean;
  /** A cor escolhida (hex minúsculo) ou null para "No color". */
  onPick: (hex: string | null) => void;
  onClose: () => void;
  /** Alfa da faixa de cima (0–255); ausente = sem Alpha (Layer Properties): "100 %" inerte, cor opaca. */
  alpha?: number;
  /** A caixa está em gradiente (a faixa de cima sem o número Alpha, com a caixa em gradiente). */
  gradient?: Gradient;
  /** Mostra os gradientes da lista do documento depois das cores e chama isto no clique numa amostra (o gradiente); ausente = sem eles. */
  onPickGradient?: (gradient: Gradient) => void;
  /** Os seletores do fundo do documento só têm a grade e o hex: sem o número Alpha, sem "No color" e (o da janela) sem o System color picker. */
  hideAlpha?: boolean;
  hideNoColor?: boolean;
  hideSystemPicker?: boolean;
}

// Tamanho do seletor: 21 colunas de amostras de 14 px com passo de 15 px (medido na captura do seletor do original) mais a margem.
const WIDTH = 328;
const HEIGHT = 238;
// O seletor tem 12 linhas de cores no mínimo (mais uma, com os gradientes) e cresce de 15 em 15 px com a lista; o passo é o das amostras.
const COLUMNS = 21;
const CELL_PITCH = 15;
const MIN_COLOR_ROWS = 12;

/**
 * Onde os gradientes começam na grade: com a 1ª linha cheia de cores (21 ou mais) numa linha nova; com menos, logo depois da última cor (o original com a lista limpa os
 * pôs na mesma linha; os casos de 3 a 20 cores não foram vistos, valem a mesma regra). Devolve também quantas linhas a grade tem.
 */
function pickerRows(colors: number, gradients: number): { gradientStart: number; rows: number } {
  const colorRows = Math.ceil(colors / COLUMNS);
  const gradientStart = colors >= COLUMNS ? colorRows * COLUMNS : colors;
  return { gradientStart, rows: Math.max(colorRows, Math.ceil((gradientStart + gradients) / COLUMNS)) };
}

/**
 * O seletor de cor das caixas do Properties e do Tools (o mesmo nos dois): faixa de cima com prévia, hex, Alpha, "No color" e o
 * botão do seletor do sistema; embaixo a lista do Swatches do documento (SwatchesContext). Passar o mouse mostra a cor na prévia e no hex;
 * clicar, ou digitar um hex e apertar Enter, escolhe; Esc ou um clique fora fecham sem mudar nada.
 */
export function ColorPicker({ anchor, current, noColorEnabled, onPick, onClose, alpha, gradient, onPickGradient, hideAlpha, hideNoColor, hideSystemPicker }: Props) {
  const swatches = useContext(SwatchesContext);
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // A amostra sob o mouse (null = "No color"); undefined = nenhuma, vale a cor de agora.
  const [hover, setHover] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState<string | null>(null);
  const shown = hover !== undefined ? hover : current;
  // O arraste do número Alpha: a porcentagem de partida, o x do aperto e a porcentagem de agora (null = não está arrastando).
  const [drag, setDrag] = useState<{ start: number; x0: number; percent: number } | null>(null);
  const draggable = alpha !== undefined && current !== null && !gradient;
  const percent = drag ? drag.percent : alphaPercent(alpha ?? 255);
  const previewAlpha = alpha === undefined ? 255 : drag ? draggedAlpha(drag.percent) : alpha;

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    // Na fase de captura e sem deixar passar: o Esc do seletor não pode soltar a seleção do App.
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, []);

  const left = Math.max(4, Math.min(anchor.left, window.innerWidth - WIDTH - 4));
  const gradients = onPickGradient ? swatches.gradients : [];
  const { gradientStart, rows } = pickerRows(swatches.colors.length, gradients.length);
  const minRows = MIN_COLOR_ROWS + (onPickGradient ? 1 : 0);
  const height = HEIGHT + (onPickGradient ? CELL_PITCH : 0) + Math.max(0, rows - minRows) * CELL_PITCH;
  const top = Math.max(4, Math.min(anchor.bottom + 2, window.innerHeight - height - 4));
  const hexText = draft ?? (shown === null ? '' : opaqueColor(shown).toUpperCase());
  const previewColor = shown === null ? undefined : withAlpha(shown, previewAlpha);
  // A prévia e o hex mostram a cor do gradiente sob o mouse (chipColorAt), como o original mostra a cor do pixel.
  const [hoverGradient, setHoverGradient] = useState<string | null>(null);
  const gradientShown = hoverGradient ?? null;

  return createPortal(
    <div ref={ref} className="color-picker" style={{ left, top, width: WIDTH }}>
      <div className="picker-top">
        <span
          className={`chip picker-preview${gradient && hoverGradient === null ? ' gradient' : ''}${shown === null && !gradient ? ' no-color' : ''}`}
          style={
            gradientShown !== null
              ? ({ '--chip-color': gradientShown } as CSSProperties)
              : gradient
                ? ({ '--chip-paint': gradientCss(gradient) } as CSSProperties)
                : previewColor === undefined
                  ? undefined
                  : ({ '--chip-color': previewColor } as CSSProperties)
          }
        />
        <input
          className="picker-hex"
          value={gradientShown !== null ? opaqueColor(gradientShown).toUpperCase() : hexText}
          aria-label="Hex color"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            const rgb = parseHex(e.currentTarget.value);
            if (rgb) onPick(withAlpha(toHex(rgb), alpha ?? 255));
          }}
        />
        {!gradient && !hideAlpha && (
        <span className="picker-alpha">
          Alpha:
          <span
            className={`picker-alpha-value${draggable ? '' : ' fixed'}`}
            onPointerDown={(e) => {
              if (!draggable) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag({ start: percent, x0: e.clientX, percent });
            }}
            onPointerMove={(e) => {
              if (drag) setDrag({ ...drag, percent: draggedAlphaPercent(drag.start, e.clientX - drag.x0) });
            }}
            onPointerUp={(e) => {
              if (!drag) return;
              const final = draggedAlphaPercent(drag.start, e.clientX - drag.x0);
              setDrag(null);
              // Soltar aplica a cor da prévia com o alfa novo e fecha o seletor; sem mover, a cor é a de agora e nada muda.
              if (current !== null) onPick(withAlpha(current, draggedAlpha(final)));
            }}
          >
            {percent}
          </span>
          %
        </span>
        )}
        {!hideNoColor && (
          <button className={`picker-none mini-button${hideAlpha ? ' picker-right' : ''}`} title="No color" disabled={!noColorEnabled} onClick={() => onPick(null)}>
            {Icon.noColor12}
          </button>
        )}
        {!hideSystemPicker && (
        <button
          className={`picker-system mini-button${hideAlpha && hideNoColor ? ' picker-right' : ''}`}
          title="System color picker"
          onClick={() => {
            // Como o original, fecha o seletor e abre a janela de cores do sistema com a cor da caixa; o OK aplica a cor opaca pelo mesmo
            // caminho de uma amostra. Sem window.host (página de compare) não faz nada.
            const initial = systemPickerInitial(current);
            onClose();
            void window.host?.pickSystemColor(initial).then((picked) => {
              if (picked) onPick(systemPickerResult(picked));
            });
          }}
        >
          {Icon.systemPicker12}
        </button>
        )}
      </div>
      <div className="swatch-grid picker-grid" style={{ minHeight: minRows * CELL_PITCH - 1 }} onMouseLeave={() => { setHover(undefined); setHoverGradient(null); }}>
        {swatches.colors.map((hex, i) => (
          <div
            key={i}
            className={`swatch-cell${current !== null && opaqueColor(hex) === opaqueColor(current) ? ' current' : ''}`}
            data-swatch={hex}
            style={{ background: hex }}
            onMouseEnter={() => { setHover(hex); setHoverGradient(null); }}
            onClick={() => onPick(withAlpha(opaqueColor(hex), alpha ?? 255))}
          />
        ))}
        {gradients.map((g, i) => (
          <div
            key={`g${i}`}
            className="swatch-cell swatch-gradient"
            data-gradient-swatch={i}
            style={{ '--chip-paint': gradientCss(g), ...(i === 0 && gradientStart % COLUMNS === 0 ? { gridColumnStart: 1 } : {}) } as CSSProperties}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setHoverGradient(toColor(chipColorAt(g, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)));
            }}
            onClick={() => onPickGradient!(g)}
          />
        ))}
      </div>
    </div>,
    document.body,
  );
}
