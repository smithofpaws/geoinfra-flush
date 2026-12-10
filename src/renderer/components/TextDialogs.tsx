import { useEffect, useRef, useState } from 'react';
import { AA_SHARPNESS_RANGE, AA_THICKNESS_RANGE } from '../../core/text/textProps';
import { dontEmbed, embedGlyphTotal, embedRangeText, EMBED_RANGES, pickRange } from '../../core/text/embedding';

/** Esc fecha (Cancel) e Enter confirma (OK), só com tecla posterior à abertura (a janela pode abrir durante o keydown que a pediu). */
function useDialogKeys(onOk: () => void, onCancel: () => void) {
  const latest = useRef({ onOk, onCancel });
  latest.current = { onOk, onCancel };
  useEffect(() => {
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        latest.current.onCancel();
      } else if (e.key === 'Enter' && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        latest.current.onOk();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

/** O número digitado cortado no limite e inteiro; texto que não é número = o valor de antes. */
const readNumber = (text: string, fallback: number, [lo, hi]: readonly [number, number]): number => {
  const n = Number(text.trim());
  return Number.isFinite(n) && text.trim() !== '' ? Math.round(Math.min(hi, Math.max(lo, n))) : fallback;
};

/**
 * A janela Custom Anti-Aliasing: Thickness e Sharpness com campo, e "ActionScript parameters" (Inside e
 * Outside Cutoff) **visíveis, desabilitados e vazios** (ActionScript está fora do escopo). OK grava (Font Rendering Method); Esc e Cancel não gravam.
 * Modal dentro da janela, como as outras.
 */
export function CustomAntiAliasDialog(props: { thickness: number; sharpness: number; onOk: (thickness: number, sharpness: number) => void; onCancel: () => void }) {
  const [thickness, setThickness] = useState(String(props.thickness));
  const [sharpness, setSharpness] = useState(String(props.sharpness));
  const first = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
  }, []);
  const ok = () => props.onOk(readNumber(thickness, props.thickness, AA_THICKNESS_RANGE), readNumber(sharpness, props.sharpness, AA_SHARPNESS_RANGE));
  useDialogKeys(ok, props.onCancel);
  return (
    <div className="modal-backdrop" data-dialog="custom-anti-aliasing">
      <div className="modal text-aa-dialog" role="dialog" aria-modal="true" aria-label="Custom Anti-Aliasing">
        <div className="symbol-dialog-title">Custom Anti-Aliasing</div>
        <div className="text-aa-grid">
          <label htmlFor="aa-thickness">Thickness:</label>
          <input id="aa-thickness" ref={first} className="sr-field" data-field="thickness" value={thickness} autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setThickness(e.target.value)} />
          <label htmlFor="aa-sharpness">Sharpness:</label>
          <input id="aa-sharpness" className="sr-field" data-field="sharpness" value={sharpness} autoComplete="off" spellCheck={false} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setSharpness(e.target.value)} />
          <span className="text-aa-heading">ActionScript parameters:</span>
          <span />
          <label htmlFor="aa-inside">Inside Cutoff:</label>
          <input id="aa-inside" className="sr-field" disabled value="" readOnly />
          <label htmlFor="aa-outside">Outside Cutoff:</label>
          <input id="aa-outside" className="sr-field" disabled value="" readOnly />
        </div>
        <div className="modal-buttons">
          <button className="modal-button default" data-field="ok" onClick={ok}>OK</button>
          <button className="modal-button" data-field="cancel" onClick={props.onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/**
 * A janela Character Embedding: a lista das faixas (Ctrl+clique escolhe várias), o campo
 * "Include these characters" com o Auto Fill, o total de glifos e Don't Embed, OK e Cancel. O efeito do OK no original não foi conferido: aqui ele grava as faixas e os
 * caracteres no campo (Text Property).
 */
export function CharacterEmbeddingDialog(props: { ranges: readonly number[]; characters: string; autoFill: string; onOk: (ranges: readonly number[], characters: string) => void; onCancel: () => void }) {
  const [ranges, setRanges] = useState<readonly number[]>(props.ranges);
  const [characters, setCharacters] = useState(props.characters);
  const ok = () => props.onOk(ranges, characters);
  useDialogKeys(ok, props.onCancel);
  return (
    <div className="modal-backdrop" data-dialog="character-embedding">
      <div className="modal text-embed-dialog" role="dialog" aria-modal="true" aria-label="Character Embedding">
        <div className="symbol-dialog-title">Character Embedding</div>
        <p className="modal-text">Choose which character sets to embed. Ctrl+click adds a set to the selection or takes it out.</p>
        <div className="text-embed-list" role="listbox" aria-multiselectable="true">
          {EMBED_RANGES.map((r) => (
            <div
              key={r.id}
              role="option"
              aria-selected={ranges.includes(r.id)}
              className={`text-embed-row${ranges.includes(r.id) ? ' selected' : ''}`}
              data-range={r.id}
              onClick={(e) => setRanges(pickRange(ranges, r.id, e.ctrlKey || e.metaKey))}
            >
              {embedRangeText(r)}
            </div>
          ))}
        </div>
        <div className="text-embed-chars">
          <label htmlFor="embed-chars">Include these characters:</label>
          <div className="text-embed-chars-row">
            <input id="embed-chars" className="prop-input" data-field="characters" value={characters} autoComplete="off" spellCheck={false} onChange={(e) => setCharacters(e.target.value)} />
            <button className="modal-button" data-field="auto-fill" onClick={() => setCharacters(props.autoFill)}>Auto Fill</button>
          </div>
        </div>
        <div className="text-embed-total">Total number of glyphs: <span data-field="total">{embedGlyphTotal(ranges, characters)}</span></div>
        <div className="modal-buttons text-embed-buttons">
          <button
            className="modal-button"
            data-field="dont-embed"
            onClick={() => {
              const none = dontEmbed();
              setRanges(none.ranges);
              setCharacters(none.characters);
            }}
          >
            Don't Embed
          </button>
          <span className="text-embed-spacer" />
          <button className="modal-button default" data-field="ok" onClick={ok}>OK</button>
          <button className="modal-button" data-field="cancel" onClick={props.onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
