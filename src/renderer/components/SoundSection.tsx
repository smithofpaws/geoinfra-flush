// A seção SOUND do Properties de um quadro: Name (None e os sons da Library), Effect com o lápis Edit..., Sync, Repeat/Loop com o número e a linha de
// informação do som. Só a interface: a regra (listas, texto aceito, conta do arraste, o que cada troca faz no keyframe) vive em src/core/frameSound.ts e
// o App grava o passo de cada gesto. Effect e Edit... ficam visíveis e sem efeito: o envelope ainda não se edita.

import { useRef } from 'react';
import { SOUND_EFFECTS, SOUND_SYNCS, parseSoundRepeat, scrubSoundRepeat, type SoundEdit, type SoundField } from '../../core/frameSound';
import type { SoundSync } from '../../core/document';
import { Icon } from '../icons';
import { HotText } from './HotText';

interface Props {
  field: SoundField;
  /** Um gesto discreto (uma lista, Enter no número): o App grava um passo "Frame Property" se o keyframe mudou. */
  onChange?: (edit: SoundEdit) => void;
  /** O arraste do número: muda ao vivo, sem passo. */
  onLive?: (edit: SoundEdit) => void;
  /** Começo e fim do arraste: o passo é gravado ao soltar, só se o valor mudou. */
  onDrag?: (phase: 'begin' | 'end') => void;
}

/** Movimento até esta distância (px) é um clique no número: soltar abre o campo. */
const CLICK_PX = 2;

export function SoundSection({ field, onChange, onLive, onDrag }: Props) {
  const off = field.keyframes === 0;
  const scrub = useRef({ start: field.repeat, last: field.repeat });
  return (
    <details open className="prop-section" data-section="sound">
      <summary>SOUND</summary>
      <div className="prop-row">
        <span className="prop-label">Name:</span>
        <select aria-label="Sound" data-sound-field="name" disabled={off} value={field.mediaId ?? ''} onChange={(e) => onChange?.({ kind: 'name', mediaId: e.target.value === '' ? null : e.target.value })}>
          {field.names.map((n) => (
            <option key={n.id ?? ''} value={n.id ?? ''}>{n.name}</option>
          ))}
        </select>
      </div>
      <div className="prop-row">
        <span className="prop-label">Effect:</span>
        {/* Inerte: o envelope ainda não se edita, o valor volta ao do keyframe. */}
        <select aria-label="Sound effect" data-sound-field="effect" disabled={off || !field.effectEnabled} value={field.effect} onChange={() => undefined}>
          {SOUND_EFFECTS.map((x) => (
            <option key={x.effect} value={x.effect}>{x.label}</option>
          ))}
        </select>
        <button type="button" className="tween-edit" title="Edit..." aria-label="Edit sound envelope" data-sound-field="edit" disabled={off || !field.effectEnabled}>{Icon.editEase}</button>
      </div>
      <div className="prop-row">
        <span className="prop-label">Sync:</span>
        <select aria-label="Sound sync" data-sound-field="sync" disabled={off} value={field.sync} onChange={(e) => onChange?.({ kind: 'sync', sync: e.target.value as SoundSync })}>
          {SOUND_SYNCS.map((s) => (
            <option key={s.sync} value={s.sync}>{s.label}</option>
          ))}
        </select>
      </div>
      <div className="prop-row">
        <span className="prop-label" />
        <select aria-label="Sound repeat" data-sound-field="loop" disabled={off} value={field.loop ? 'loop' : 'repeat'} onChange={(e) => onChange?.({ kind: 'loop', loop: e.target.value === 'loop' })}>
          <option value="repeat">Repeat</option>
          <option value="loop">Loop</option>
        </select>
        {!field.loop && (
          <>
            <span>x</span>
            {off ? (
              <span className="prop-value">{field.repeat}</span>
            ) : (
              <HotText
                text={String(field.repeat)}
                editText={String(field.repeat)}
                layout="sound-repeat"
                ariaLabel="Sound repeat count"
                valueNow={field.repeat}
                className="prop-value link"
                deadPx={CLICK_PX}
                onCommit={(text) => onChange?.({ kind: 'repeat', value: parseSoundRepeat(text) })}
                onScrub={(phase, dx) => {
                  if (phase === 'begin') {
                    scrub.current = { start: field.repeat, last: field.repeat };
                    onDrag?.('begin');
                    return;
                  }
                  if (phase === 'move') {
                    scrub.current.last = scrubSoundRepeat(scrub.current.start, dx);
                    onLive?.({ kind: 'repeat', value: scrub.current.last });
                  } else onDrag?.('end');
                }}
              />
            )}
          </>
        )}
      </div>
      <div className="prop-row prop-note" data-sound-field="info" title={field.info}><span className="prop-note-text">{field.info}</span></div>
    </details>
  );
}
