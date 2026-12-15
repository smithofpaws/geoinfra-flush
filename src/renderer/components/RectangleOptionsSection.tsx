// A seção RECTANGLE OPTIONS do Properties da ferramenta Rectangle: o raio de cada canto, o cadeado, o slider e o Reset. A regra (faixa,
// cadeado, Reset) é de src/core/rectangleOptions.ts; aqui só o desenho e o rascunho do campo (Enter e sair do campo aplicam, Esc volta).
import { useRef, useState } from 'react';
import {
  RECTANGLE_SLIDER_LIMIT,
  cornerFieldEnabled,
  formatCornerRadius,
  parseCornerRadiusField,
  resetRectangleOptions,
  setCornerRadius,
  setRadiusFromSlider,
  sliderEnabled,
  sliderPosition,
  toggleCornerLock,
  type RectangleCorner,
  type RectangleOptions,
} from '../../core/rectangleOptions';
import { Icon } from '../icons';
import { RubySlider } from './RubySlider';

const CORNER_ICONS: Record<RectangleCorner, keyof typeof Icon> = {
  topLeft: 'cornerTopLeft',
  topRight: 'cornerTopRight',
  bottomLeft: 'cornerBottomLeft',
  bottomRight: 'cornerBottomRight',
};

const CORNER_TITLES: Record<RectangleCorner, string> = {
  topLeft: 'Top left corner radius',
  topRight: 'Top right corner radius',
  bottomLeft: 'Bottom left corner radius',
  bottomRight: 'Bottom right corner radius',
};

export function RectangleOptionsSection(props: { options: RectangleOptions; onChange: (o: RectangleOptions) => void }) {
  const { options, onChange } = props;
  // O que está sendo digitado em cada campo (ausente = o valor da opção).
  const [drafts, setDrafts] = useState<Partial<Record<RectangleCorner, string>>>({});
  // Esc: o blur que larga o foco roda o onBlur com o rascunho antigo no closure; o ref faz o onBlur ignorar esse blur.
  const cancelling = useRef(false);
  const position = sliderPosition(options);
  const field = (corner: RectangleCorner) => {
    const enabled = cornerFieldEnabled(options, corner);
    const done = (apply: boolean, el: HTMLInputElement) => {
      const text = drafts[corner];
      setDrafts((d) => {
        const { [corner]: _gone, ...rest } = d;
        return rest;
      });
      if (apply && text !== undefined) onChange(setCornerRadius(options, corner, parseCornerRadiusField(text)));
      // Larga o foco: com o campo focado os atalhos não chegariam ao App.
      cancelling.current = !apply;
      el.blur();
      cancelling.current = false;
    };
    return (
      <>
        <span className="corner-icon" title={CORNER_TITLES[corner]}>{Icon[CORNER_ICONS[corner]]}</span>
        <input
          className="prop-number corner-field"
          data-prop={`corner-${corner}`}
          title={CORNER_TITLES[corner]}
          disabled={!enabled}
          value={drafts[corner] ?? formatCornerRadius(options.radii[corner])}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDrafts((d) => ({ ...d, [corner]: e.target.value }))}
          onBlur={(e) => {
            if (!cancelling.current && drafts[corner] !== undefined) done(true, e.currentTarget);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') done(true, e.currentTarget);
            else if (e.key === 'Escape') {
              e.stopPropagation();
              done(false, e.currentTarget);
            }
          }}
        />
      </>
    );
  };
  return (
    <details open className="prop-section">
      <summary>RECTANGLE OPTIONS</summary>
      <div className="corner-grid">
        {field('topLeft')}
        {field('topRight')}
        {field('bottomLeft')}
        {field('bottomRight')}
      </div>
      <div className="prop-row corner-controls">
        <button
          type="button"
          className={`corner-lock${options.locked ? ' on' : ''}`}
          data-prop="corner-lock"
          title={options.locked ? 'Unlock corner radius controls' : 'Lock corner radius controls'}
          aria-pressed={options.locked}
          onClick={(e) => {
            onChange(toggleCornerLock(options));
            e.currentTarget.blur();
          }}
        >
          {options.locked ? Icon.cornerLocked : Icon.cornerUnlocked}
        </button>
        <RubySlider
          thumb={position !== null}
          className={`prop-slider corner-slider${position === null ? ' thumb-off' : ''}`}
          data-prop="corner-slider"
          min={-RECTANGLE_SLIDER_LIMIT}
          max={RECTANGLE_SLIDER_LIMIT}
          step={1}
          value={position ?? 0}
          disabled={!sliderEnabled(options)}
          onChange={(e) => onChange(setRadiusFromSlider(options, Number(e.target.value)))}
          // Solta e larga o foco: com o slider focado os atalhos (Ctrl+Z) não chegariam ao App.
          onPointerUp={(e) => e.currentTarget.blur()}
        />
        <button
          type="button"
          className="small-button corner-reset"
          data-prop="corner-reset"
          onClick={(e) => {
            onChange(resetRectangleOptions());
            e.currentTarget.blur();
          }}
        >
          Reset
        </button>
      </div>
    </details>
  );
}
