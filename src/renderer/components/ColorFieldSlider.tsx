// A seta ao lado de um campo do Color: o aperto abre um controle vertical de 8 x 222 px, o arraste muda o valor pelo y do mouse e soltar
// aplica. A regra (medidas, onde abre, valor pelo y) é de core/colorSlider.ts; aqui só o gesto do ponteiro e o desenho.
// O controle vai num portal no body (position: fixed), como o menu do painel: o grupo corta o que passa da altura dele.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { COLOR_FIELD_MAX, COLOR_SLIDER, colorSliderPress, colorSliderThumbTop, colorSliderValue, type ColorField, type ColorSliderGesture } from '../../core/colorSlider';

interface Open {
  gesture: ColorSliderGesture;
  /** A borda esquerda do botão no aperto (o controle abre 4 px à direita dela). */
  buttonLeft: number;
  /** O valor ao vivo (o cursor o segue). */
  value: number;
}

export function ColorFieldSlider(props: {
  field: ColorField;
  /** O valor que o campo mostra agora (o do aperto). */
  value: number;
  /** data-layout do botão (color.R.spin, color.Alpha.spin...: os ids não mudam no HSB). */
  layout: string;
  /** Cada movimento com o botão apertado (também o aperto): o valor pelo y. */
  onLive: (value: number) => void;
  /** Soltar (pointerup, também fora da janela): o valor final; o controle some. */
  onCommit: (value: number) => void;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const latest = useRef(props);
  latest.current = props;
  // O gesto vive em ref: os ouvintes da janela são registrados uma vez e não podem ler o estado de um render antigo.
  const gestureRef = useRef<ColorSliderGesture | null>(null);
  const cleanup = useRef<(() => void) | null>(null);

  // Desmontar no meio do gesto solta os ouvintes.
  useEffect(() => () => cleanup.current?.(), []);

  const press = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || gestureRef.current) return;
    e.preventDefault();
    // Tira o foco de qualquer campo do painel antes: fecha o gesto de digitação aberto e aplica o rascunho (o blur do campo).
    // O flushSync deixa o painel já com a cor do rascunho aplicado quando o aperto lê o valor.
    flushSync(() => (document.activeElement as HTMLElement | null)?.blur?.());
    const { field, value } = latest.current;
    const gesture = colorSliderPress(field, value, e.clientY, { minTop: 0, maxTop: Math.max(0, window.innerHeight - COLOR_SLIDER.height) });
    gestureRef.current = gesture;
    const buttonLeft = e.currentTarget.getBoundingClientRect().left;
    const first = colorSliderValue(gesture, e.clientY);
    setOpen({ gesture, buttonLeft, value: first });
    latest.current.onLive(first);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Sem captura os ouvintes da janela ainda pegam o arraste dentro dela.
    }
    const move = (ev: PointerEvent) => {
      const g = gestureRef.current;
      if (!g) return;
      const v = colorSliderValue(g, ev.clientY);
      setOpen((o) => (o ? { ...o, value: v } : o));
      latest.current.onLive(v);
    };
    const end = (ev: PointerEvent) => {
      const g = gestureRef.current;
      stop();
      if (!g) return;
      // pointercancel (a captura se perdeu): aplica o último valor, como soltar.
      latest.current.onCommit(colorSliderValue(g, ev.clientY));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      cleanup.current = null;
      gestureRef.current = null;
      setOpen(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    cleanup.current = stop;
  };

  const max = COLOR_FIELD_MAX[props.field];
  return (
    <>
      <button className="mixer-spin" data-layout={props.layout} tabIndex={-1} aria-label={`${props.layout} slider`} onPointerDown={press} />
      {open &&
        createPortal(
          <div
            className="color-slider"
            style={{ left: open.buttonLeft + COLOR_SLIDER.leftFromButton, top: open.gesture.top, width: COLOR_SLIDER.width, height: COLOR_SLIDER.height }}
          >
            <div
              className="color-slider-track"
              style={{ left: COLOR_SLIDER.track.left, top: COLOR_SLIDER.track.top, width: COLOR_SLIDER.track.width, height: COLOR_SLIDER.track.bottom - COLOR_SLIDER.track.top + 1 }}
            />
            <div
              className="color-slider-thumb"
              style={{ top: colorSliderThumbTop(max, open.value), width: COLOR_SLIDER.thumb.width, height: COLOR_SLIDER.thumb.height }}
            />
          </div>,
          document.body,
        )}
    </>
  );
}
