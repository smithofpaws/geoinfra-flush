// A seção TWEENING do Properties de um quadro com tween: o Ease (número arrastável e clicável, com "out" ou "in" ao lado; "-" com Custom Ease)
// e, no Shape Tween, o Blend (Distributive, Angular); no Classic Tween o botão Edit... do Custom Ease, o Rotate (None, Auto, CW, CCW e as voltas) e as caixas
// Snap, Orient to path, Sync e Scale, com o ícone de aviso do tween quebrado. Só a interface: a regra (faixa, texto aceito, conta do arraste) vive em
// src/core/tweenFrames.ts e o App grava o passo de cada gesto.

import { useRef, useState } from 'react';
import type { ClassicRotate, ShapeBlend } from '../../core/document';
import { easeLabel, parseEase, parseTimes, scrubEase, type TweenEdit, type TweenField } from '../../core/tweenFrames';
import { Icon } from '../icons';
import { CustomEaseDialog } from './CustomEaseDialog';

interface Props {
  field: TweenField;
  /** Um gesto discreto (Enter, perder o foco, escolher o Blend): o App grava um passo "Frame Property", mesmo sem mudar o valor. */
  onChange?: (edit: TweenEdit) => void;
  /** O arraste do número: muda ao vivo, sem passo. */
  onLive?: (edit: TweenEdit) => void;
  /** Começo e fim do arraste: o passo é gravado ao soltar, só se o valor mudou. */
  onDrag?: (phase: 'begin' | 'end') => void;
}

const BLENDS: readonly { blend: ShapeBlend; text: string }[] = [
  { blend: 'distributive', text: 'Distributive' },
  { blend: 'angular', text: 'Angular' },
];

/** O número do Ease: clicar abre o campo (Enter confirma, Esc descarta, perder o foco com rascunho confirma); arrastar muda o valor ao vivo (1 por pixel). */
function EaseValue({ value, label, shown, onChange, onLive, onDrag }: { value: number; label: string; shown?: string } & Pick<Props, 'onChange' | 'onLive' | 'onDrag'>) {
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  // Esc desmonta o campo e o navegador pode soltar um blur depois: só vale o primeiro fim.
  const finished = useRef(false);
  if (draft !== null) {
    const done = (confirm: boolean) => {
      if (finished.current) return;
      finished.current = true;
      if (confirm) onChange?.({ kind: 'ease', value: parseEase(draft) });
      setDraft(null);
    };
    return (
      <input
        className="prop-edit"
        aria-label={label}
        autoFocus
        value={draft}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            done(true);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            done(false);
          }
        }}
        onBlur={() => done(true)}
      />
    );
  }
  return (
    <span
      className="prop-value link tween-ease" data-tween-field="ease"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, start: value, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x;
        if (!d.moved) {
          if (Math.abs(dx) < 1) return;
          d.moved = true;
          onDrag?.('begin');
        }
        onLive?.({ kind: 'ease', value: scrubEase(d.start, dx) });
      }}
      onPointerUp={() => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        if (d.moved) onDrag?.('end');
        else {
          finished.current = false;
          setDraft(String(value));
        }
      }}
      onLostPointerCapture={() => {
        if (drag.current?.moved) onDrag?.('end');
        drag.current = null;
      }}
    >
      {shown ?? value}
    </span>
  );
}

const ROTATES: readonly { rotate: ClassicRotate; text: string }[] = [
  { rotate: 'none', text: 'None' },
  { rotate: 'auto', text: 'Auto' },
  { rotate: 'cw', text: 'CW' },
  { rotate: 'ccw', text: 'CCW' },
];

/** O número de voltas do Rotate: campo de texto (Enter ou perder o foco confirma, Esc descarta); vazio e apagado fora de CW e CCW. */
function TimesField({ value, enabled, onChange }: { value: number; enabled: boolean; onChange?: (edit: TweenEdit) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const finished = useRef(false);
  const done = (confirm: boolean) => {
    if (finished.current) return;
    finished.current = true;
    if (confirm && draft !== null) onChange?.({ kind: 'times', value: parseTimes(draft) });
    setDraft(null);
  };
  return (
    <input
      className="prop-edit tween-times"
      aria-label="Classic tween rotate times"
      data-tween-field="times"
      disabled={!enabled}
      value={!enabled ? '' : (draft ?? String(value))}
      onFocus={(e) => {
        finished.current = false;
        e.currentTarget.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          done(true);
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done(false);
          e.currentTarget.blur();
        }
      }}
      onBlur={() => done(true)}
    />
  );
}

export function TweenSection({ field, onChange, onLive, onDrag }: Props) {
  const [editing, setEditing] = useState(false);
  const label = easeLabel(field.ease);
  if (field.kind === 'classic') {
    const turns = field.rotate === 'cw' || field.rotate === 'ccw';
    return (
      <details open className="prop-section" data-section="tweening">
        <summary>TWEENING</summary>
        <div className="prop-row">
          <span className="prop-label">Ease:</span>
          <EaseValue value={field.ease} label="Classic tween ease" shown={field.custom ? '-' : undefined} onChange={onChange} onLive={onLive} onDrag={onDrag} />
          {!field.custom && label && <span className="prop-unit">{label}</span>}
          {field.broken && <span className="tween-warning" title="The tween is broken: both keyframes need an instance." data-tween-warning>{Icon.tweenWarning}</span>}
          <button type="button" className="tween-edit" title="Edit..." aria-label="Edit..." data-tween-field="edit" onClick={() => setEditing(true)}>{Icon.editEase}</button>
        </div>
        <div className="prop-row">
          <span className="prop-label">Rotate:</span>
          <select aria-label="Classic tween rotate" value={field.rotate} onChange={(e) => onChange?.({ kind: 'rotate', rotate: e.target.value as ClassicRotate })}>
            {ROTATES.map((r) => (
              <option key={r.rotate} value={r.rotate}>{r.text}</option>
            ))}
          </select>
          <span className="prop-unit">×</span>
          <TimesField value={field.times} enabled={turns} onChange={onChange} />
        </div>
        <div className="tween-checks">
          <label className="prop-check"><input type="checkbox" data-tween-field="snap" checked={field.snap} onChange={(e) => onChange?.({ kind: 'snap', on: e.target.checked })} />Snap</label>
          <label className="prop-check"><input type="checkbox" data-tween-field="orient" checked={field.orient} onChange={(e) => onChange?.({ kind: 'orient', on: e.target.checked })} />Orient to path</label>
          <label className="prop-check"><input type="checkbox" data-tween-field="sync" checked={field.sync} onChange={(e) => onChange?.({ kind: 'sync', on: e.target.checked })} />Sync</label>
          <label className="prop-check"><input type="checkbox" data-tween-field="scale" checked={field.scale} onChange={(e) => onChange?.({ kind: 'scale', on: e.target.checked })} />Scale</label>
        </div>
        {editing && (
          <CustomEaseDialog
            duration={field.duration}
            {...(field.customEase ? { initial: field.customEase } : {})}
            onOk={(ease) => {
              setEditing(false);
              onChange?.({ kind: 'customEase', ease });
            }}
            onCancel={() => setEditing(false)}
          />
        )}
      </details>
    );
  }
  return (
    <details open className="prop-section" data-section="tweening">
      <summary>TWEENING</summary>
      <div className="prop-row">
        <span className="prop-label">Ease:</span>
        <EaseValue value={field.ease} label="Shape tween ease" onChange={onChange} onLive={onLive} onDrag={onDrag} />
        {label && <span className="prop-unit">{label}</span>}
        {field.broken && <span className="tween-warning" title="The tween is broken: both keyframes need a shape." data-tween-warning>{Icon.tweenWarning}</span>}
      </div>
      <div className="prop-row">
        <span className="prop-label">Blend:</span>
        <select aria-label="Shape tween blend" value={field.blend} onChange={(e) => onChange?.({ kind: 'blend', blend: e.target.value as ShapeBlend })}>
          {BLENDS.map((b) => (
            <option key={b.blend} value={b.blend}>{b.text}</option>
          ))}
        </select>
      </div>
    </details>
  );
}
