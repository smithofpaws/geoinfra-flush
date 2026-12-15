// O slider da interface: o `input type="range"` nativo intacto (trilho, valor, teclado e arraste) com o polegar nativo escondido pelo CSS e o rubi desenhado por cima,
// onde a conta de sliderRubyOffset o põe. Classes, `data-*`, `disabled`, `readOnly` e os handlers continuam no `<input>`; o rubi não recebe o mouse (pointer-events: none).
import { useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactElement } from 'react';
import { sliderRubyOffset } from '../../core/sliderRuby';
import { Icon } from '../icons';

interface InputBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** `thumb={false}` não desenha o rubi (o slider sem posição, como o dos cantos do Rectangle com os quatro cantos diferentes). */
export function RubySlider({ thumb = true, ...input }: InputHTMLAttributes<HTMLInputElement> & { thumb?: boolean }): ReactElement {
  const ref = useRef<HTMLInputElement>(null);
  const [box, setBox] = useState<InputBox>({ left: 0, top: 0, width: 0, height: 0 });
  // As medidas vêm das classes do input e não mudam com o valor; a medição a cada commit só repete quando a caixa muda (a janela, a aba ou o painel mostrado).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
    setBox((prev) => (prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height ? prev : next));
  });
  const first = (v: unknown): number => Number(Array.isArray(v) ? v[0] : v);
  const min = input.min === undefined ? 0 : Number(input.min);
  const max = input.max === undefined ? 100 : Number(input.max);
  const at = sliderRubyOffset(first(input.value ?? input.defaultValue ?? min), min, max, box.width, box.height);
  return (
    <span className="ui-slider">
      <input ref={ref} {...input} type="range" />
      {thumb && (
        <span className="ui-slider-ruby" style={{ left: box.left + at.left, top: box.top + at.top }} aria-hidden="true">
          {Icon.sliderRuby}
        </span>
      )}
    </span>
  );
}
