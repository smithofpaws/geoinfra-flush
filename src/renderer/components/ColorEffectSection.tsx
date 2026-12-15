// O corpo da seção COLOR EFFECT do Properties de uma instância: a lista Style, os sliders e campos do Brightness, do Tint, do Alpha e os
// oito textos clicáveis e arrastáveis do Advanced. Só a interface: a regra (faixas, o que cada campo aceita, a conta do arraste) vive em
// src/core/colorEffect.ts e o App grava o passo de cada gesto.

import { useEffect, useRef, useState } from 'react';
import {
  COLOR_EFFECT_FIELD_RANGE,
  COLOR_STYLE_LIST,
  colorFieldText,
  parseColorEffectField,
  scrubColorField,
  type AdvancedField,
  type ColorEffectChange,
  type ColorEffectField,
  type ColorEffectView,
  type ColorStyle,
} from '../../core/colorEffect';
import { opaqueColor } from '../../core/color';
import { ColorChip } from './SidePanels';
import { RubySlider } from './RubySlider';

interface FieldGestures {
  /** Um gesto: o App grava o passo (fora de arraste) e aplica. */
  onChange: (change: ColorEffectChange) => void;
  /** Começo e fim do arraste de um slider ou de um texto do Advanced: o passo é gravado ao soltar. */
  onDrag: (phase: 'begin' | 'end') => void;
}

/** A lista Style (None, Brightness, Tint, Advanced, Alpha): branca e sem marca com Styles diferentes; escolher o item marcado só fecha. */
function ColorStyleList(props: { style: ColorStyle | null; onPick: (style: ColorStyle) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const label = COLOR_STYLE_LIST.find((i) => i.style === props.style)?.label ?? '';
  return (
    <div className="style-list" ref={ref}>
      <button type="button" className="style-list-button" data-prop="color-style" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>{label}</span>
      </button>
      {open && (
        <ul className="style-list-menu" role="listbox">
          {COLOR_STYLE_LIST.map((i) => (
            <li
              key={i.style} role="option" aria-selected={i.style === props.style} data-color-style={i.style}
              className={`style-list-item${i.style === props.style ? ' current' : ''}`}
              onClick={() => {
                setOpen(false);
                if (i.style !== props.style) props.onPick(i.style);
              }}
            >
              <span>{i.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * O campo de um valor: o texto mostrado é o inteiro (ou "-" com valores diferentes). Enter confirma com o que o campo aceita, mesmo sem mudar o valor
 * (o original grava um passo); Esc descarta o rascunho; perder o foco com rascunho confirma como o Enter; sem rascunho não faz nada.
 */
function FieldInput(props: { field: ColorEffectField; value: number | null; onCommit: (value: number) => void; className?: string; autoFocus?: boolean; onDone?: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) {
      const text = draft;
      setDraft(null);
      props.onCommit(parseColorEffectField(props.field, text));
    } else if (props.value !== null) props.onCommit(props.value);
    props.onDone?.();
  };
  return (
    <input
      className={props.className ?? 'prop-number'}
      data-cfx-field={props.field}
      autoFocus={props.autoFocus}
      value={draft ?? colorFieldText(props.value)}
      onFocus={(e) => props.autoFocus && e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') {
          setDraft(null);
          props.onDone?.();
        }
      }}
      onBlur={() => {
        if (draft !== null) commit();
        else props.onDone?.();
      }}
    />
  );
}

/** Uma linha com slider e campo (Brightness, Tint, Red, Green, Blue, Alpha); `percent` põe o "%" depois do campo. */
function SliderRow(props: { label: string; field: ColorEffectField; value: number | null; percent?: boolean } & FieldGestures) {
  const { min, max } = COLOR_EFFECT_FIELD_RANGE[props.field];
  const change = (value: number) => props.onChange({ kind: 'field', field: props.field, value });
  return (
    <div className="prop-row cfx-row">
      <span className="prop-label">{props.label}</span>
      <RubySlider
        className="prop-slider cfx-slider" data-cfx-slider={props.field} min={min} max={max} step={1} value={props.value ?? min}
        // O arraste atualiza ao vivo e vale um passo só, gravado ao soltar (contra -b-drag).
        onPointerDown={() => props.onDrag('begin')}
        // Solta e larga o foco: com o slider focado os atalhos (Ctrl+Z) não chegariam ao App.
        onPointerUp={(e) => {
          props.onDrag('end');
          e.currentTarget.blur();
        }}
        onLostPointerCapture={() => props.onDrag('end')}
        onChange={(e) => change(Number(e.target.value))}
      />
      <FieldInput field={props.field} value={props.value} onCommit={change} />
      {props.percent && <span className="prop-unit">%</span>}
    </div>
  );
}

/** O texto clicável do Advanced: clicar abre o campo; arrastar muda o valor ao vivo (1 por pixel de tela). */
function ScrubValue(props: { field: AdvancedField; value: number | null } & FieldGestures) {
  const [editing, setEditing] = useState(false);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  if (editing) {
    return <FieldInput field={props.field} value={props.value} autoFocus className="prop-edit cfx-edit" onCommit={(value) => props.onChange({ kind: 'field', field: props.field, value })} onDone={() => setEditing(false)} />;
  }
  return (
    <span
      className="prop-value link cfx-scrub" data-cfx-field={props.field}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: props.value ?? 0, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved) {
          if (Math.abs(dx) < 1) return;
          d.moved = true;
          props.onDrag('begin');
        }
        props.onChange({ kind: 'field', field: props.field, value: scrubColorField(props.field, d.start, dx) });
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) props.onDrag('end');
        else setEditing(true);
      }}
      onLostPointerCapture={() => {
        if (drag.current?.moved) props.onDrag('end');
        drag.current = null;
      }}
    >
      {colorFieldText(props.value)}
    </span>
  );
}

const ADVANCED_ROWS: readonly { label: string; mult: string; percent: AdvancedField; amount: AdvancedField }[] = [
  { label: 'Alpha:', mult: 'xA +', percent: 'alphaPercent', amount: 'alphaAmount' },
  { label: 'Red:', mult: 'xR +', percent: 'redPercent', amount: 'redAmount' },
  { label: 'Green:', mult: 'xG +', percent: 'greenPercent', amount: 'greenAmount' },
  { label: 'Blue:', mult: 'xB +', percent: 'bluePercent', amount: 'blueAmount' },
];

export function ColorEffectSection(props: { view: ColorEffectView } & FieldGestures) {
  const { view } = props;
  const v = (field: ColorEffectField): number | null => view.values[field] ?? null;
  const gestures: FieldGestures = { onChange: props.onChange, onDrag: props.onDrag };
  return (
    <div className="cfx-section">
      <div className="prop-row">
        <span className="prop-label">Style:</span>
        <ColorStyleList style={view.style} onPick={(style) => props.onChange({ kind: 'style', style })} />
        {view.style === 'tint' && (
          <span data-prop="tint-color">
            <ColorChip
              color={view.tintColor === null ? 'mixed' : (view.tintColor ?? '#ffffff')} // doc-color: o Tint de fábrica
              title="Tint color"
              target="fill"
              className="prop-chip"
              noColorEnabled={false}
              alpha={255}
              onPick={(hex) => hex && props.onChange({ kind: 'tintColor', color: opaqueColor(hex) })}
            />
          </span>
        )}
      </div>
      {view.style === 'brightness' && <SliderRow label="Bright:" field="brightness" value={v('brightness')} percent {...gestures} />}
      {view.style === 'tint' && (
        <>
          <SliderRow label="Tint:" field="tintPercent" value={v('tintPercent')} percent {...gestures} />
          <SliderRow label="Red:" field="tintRed" value={v('tintRed')} {...gestures} />
          <SliderRow label="Green:" field="tintGreen" value={v('tintGreen')} {...gestures} />
          <SliderRow label="Blue:" field="tintBlue" value={v('tintBlue')} {...gestures} />
        </>
      )}
      {view.style === 'alpha' && <SliderRow label="Alpha:" field="alpha" value={v('alpha')} percent {...gestures} />}
      {view.style === 'advanced' &&
        ADVANCED_ROWS.map((r) => (
          <div key={r.percent} className="prop-row cfx-row cfx-advanced-row">
            <span className="prop-label">{r.label}</span>
            <ScrubValue field={r.percent} value={v(r.percent)} {...gestures} />
            <span className="prop-unit">%</span>
            <span className="prop-unit cfx-mult">{r.mult}</span>
            <ScrubValue field={r.amount} value={v(r.amount)} {...gestures} />
          </div>
        ))}
    </div>
  );
}
