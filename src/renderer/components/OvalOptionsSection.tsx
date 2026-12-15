// A seção OVAL OPTIONS do Properties da ferramenta Oval: Start angle, End angle, Inner radius (cada um com slider e campo), Close path e
// Reset. A regra (faixa, passo do slider, arredondamento, Reset) é de src/core/ovalOptions.ts; aqui só o desenho e o rascunho do campo
// (Enter e sair do campo aplicam, Esc volta).
import { useRef, useState } from 'react';
import {
  OVAL_FIELD_LABELS,
  OVAL_SLIDER_PX,
  formatOvalField,
  ovalSliderPx,
  ovalSliderValue,
  parseOvalField,
  resetOvalOptions,
  setOvalClosePath,
  setOvalField,
  type OvalField,
  type OvalOptions,
} from '../../core/ovalOptions';
import { RubySlider } from './RubySlider';

const SLUGS: Record<OvalField, string> = { startAngle: 'start', endAngle: 'end', innerRadius: 'inner' };

export function OvalOptionsSection(props: { options: OvalOptions; onChange: (o: OvalOptions) => void }) {
  const { options, onChange } = props;
  // O que está sendo digitado em cada campo (ausente = o valor da opção).
  const [drafts, setDrafts] = useState<Partial<Record<OvalField, string>>>({});
  // Esc: o blur que larga o foco roda o onBlur com o rascunho antigo no closure; o ref faz o onBlur ignorar esse blur.
  const cancelling = useRef(false);
  const row = (field: OvalField) => {
    const slug = SLUGS[field];
    const done = (apply: boolean, el: HTMLInputElement) => {
      const text = drafts[field];
      setDrafts((d) => {
        const { [field]: _gone, ...rest } = d;
        return rest;
      });
      if (apply && text !== undefined) onChange(setOvalField(options, field, parseOvalField(field, text)));
      // Larga o foco: com o campo focado os atalhos não chegariam ao App.
      cancelling.current = !apply;
      el.blur();
      cancelling.current = false;
    };
    return (
      <div className="oval-row" key={field}>
        <span className="oval-label">{OVAL_FIELD_LABELS[field]}</span>
        <RubySlider
          className="oval-slider"
          data-prop={`oval-${slug}-slider`}
          min={0}
          max={OVAL_SLIDER_PX}
          step={1}
          value={ovalSliderPx(options, field)}
          onChange={(e) => onChange(setOvalField(options, field, ovalSliderValue(field, Number(e.target.value))))}
          // Solta e larga o foco: com o slider focado os atalhos (Ctrl+Z) não chegariam ao App.
          onPointerUp={(e) => e.currentTarget.blur()}
        />
        <input
          className="prop-number oval-field"
          data-prop={`oval-${slug}`}
          title={OVAL_FIELD_LABELS[field].replace(/:$/, '')}
          value={drafts[field] ?? formatOvalField(options[field])}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDrafts((d) => ({ ...d, [field]: e.target.value }))}
          onBlur={(e) => {
            if (!cancelling.current && drafts[field] !== undefined) done(true, e.currentTarget);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') done(true, e.currentTarget);
            else if (e.key === 'Escape') {
              e.stopPropagation();
              done(false, e.currentTarget);
            }
          }}
        />
      </div>
    );
  };
  return (
    <details open className="prop-section">
      <summary>OVAL OPTIONS</summary>
      {row('startAngle')}
      {row('endAngle')}
      <hr className="oval-divider" />
      {row('innerRadius')}
      <div className="oval-last-row">
        <label>
          <input
            type="checkbox"
            data-prop="oval-close-path"
            checked={options.closePath}
            onChange={(e) => {
              onChange(setOvalClosePath(options, e.target.checked));
              e.currentTarget.blur();
            }}
          />
          Close path
        </label>
        <button
          type="button"
          className="small-button"
          data-prop="oval-reset"
          onClick={(e) => {
            onChange(resetOvalOptions());
            e.currentTarget.blur();
          }}
        >
          Reset
        </button>
      </div>
    </details>
  );
}
