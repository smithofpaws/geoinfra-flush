import { useEffect, useRef, useState } from 'react';
import type { LayerHeight } from '../../core/document';
import type { LayerProperties, LayerTypeOption, TypeOptionState } from '../../core/layers';
import { ColorPicker } from './ColorPicker';

/** O que cada opção do Type faz na janela: age, aparece desabilitada ou nem aparece (Guided fora de uma guiada). */
export type TypeStates = Record<LayerTypeOption, TypeOptionState>;

/** As janelas modais da Timeline: o aviso Yes/No, o aviso só com OK e o Layer Properties. */
export type LayerDialogState =
  // Esc não fecha o aviso; Enter responde o botão padrão.
  | { kind: 'alert'; text: string; defaultAnswer: 'yes' | 'no'; answer: (yes: boolean) => void }
  // Operação não suportada ao soltar quadros numa pasta: só OK; Enter = OK; Esc não fecha.
  | { kind: 'notice'; text: string; ok: () => void }
  | { kind: 'properties'; layerName: string; props: LayerProperties; types: TypeStates; ok: (p: LayerProperties) => void; cancel: () => void };

type Alert = Extract<LayerDialogState, { kind: 'alert' }>;
type Notice = Extract<LayerDialogState, { kind: 'notice' }>;
type PropertiesState = Extract<LayerDialogState, { kind: 'properties' }>;

/** A janela aberta (ou nada). Modal dentro da janela, como Dialogs: segue o tema e aparece nas capturas. */
export function LayerDialogs({ dialog }: { dialog: LayerDialogState | null }) {
  if (!dialog) return null;
  if (dialog.kind === 'notice') return <LayerNotice dialog={dialog} />;
  return dialog.kind === 'alert' ? <LayerAlert dialog={dialog} /> : <LayerPropertiesDialog dialog={dialog} />;
}

/** Aviso com um botão só. Esc não o fecha, como os avisos Yes/No; Enter responde OK. */
function LayerNotice({ dialog }: { dialog: Notice }) {
  useEffect(() => {
    // O aviso pode abrir durante o keydown do Enter que confirmou um campo: esse mesmo Enter chega
    // ao listener recém-registrado e fecharia o aviso na hora. Só vale Enter posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        return;
      }
      if (e.key !== 'Enter' || e.repeat) return;
      e.preventDefault();
      if (e.timeStamp < openedAt) return;
      dialog.ok();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);
  return (
    <div className="modal-backdrop">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true">
        <p className="modal-text">{dialog.text}</p>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok()}>OK</button>
        </div>
      </div>
    </div>
  );
}

/** Aviso Yes/No com um botão padrão (Enter). Esc não o fecha: no original a pergunta só se resolve com Yes ou No. */
function LayerAlert({ dialog }: { dialog: Alert }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        return;
      }
      if (e.key !== 'Enter' || e.repeat) return;
      e.preventDefault();
      dialog.answer(dialog.defaultAnswer === 'yes');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);
  const button = (answer: 'yes' | 'no', label: string) => (
    <button className={`modal-button${dialog.defaultAnswer === answer ? ' default' : ''}`} data-answer={answer} onClick={() => dialog.answer(answer === 'yes')}>
      {label}
    </button>
  );
  return (
    <div className="modal-backdrop">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true">
        <p className="modal-text">{dialog.text}</p>
        <div className="modal-buttons">
          {button('yes', 'Yes')}
          {button('no', 'No')}
        </div>
      </div>
    </div>
  );
}

const TYPE_OPTIONS: readonly LayerTypeOption[] = ['Normal', 'Mask', 'Masked', 'Folder', 'Guide', 'Guided'];
const HEIGHTS: readonly LayerHeight[] = [100, 200, 300];
/** O Type que cada rádio escolhe. */
const LAYER_TYPE_OF: Readonly<Record<LayerTypeOption, LayerProperties['layerType']>> = { Normal: 'normal', Mask: 'mask', Masked: 'masked', Folder: 'folder', Guide: 'guide', Guided: 'guided' };
const CHOSEN_OF: Readonly<Record<LayerProperties['layerType'], LayerTypeOption>> = { normal: 'Normal', mask: 'Mask', masked: 'Masked', folder: 'Folder', guide: 'Guide', guided: 'Guided' };

/**
 * Layer Properties: Name, Show, Lock, Type, Outline color, View layer as outlines e Layer height. OK aplica tudo de uma vez; Esc e Cancel não
 * mudam nada (com o seletor de cor ou a lista de alturas abertos, o Esc fecha só eles). Enter = OK.
 */
function LayerPropertiesDialog({ dialog }: { dialog: PropertiesState }) {
  const [p, setP] = useState<LayerProperties>(dialog.props);
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  // O tratador do teclado é registrado uma vez e lê sempre o estado de agora.
  const latest = useRef({ p, picker, listOpen, dialog });
  latest.current = { p, picker, listOpen, dialog };

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      const now = latest.current;
      // O seletor de cor trata o próprio Esc e Enter.
      if (now.picker) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (now.listOpen) setListOpen(false);
        else now.dialog.cancel();
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        if (now.listOpen) setListOpen(false);
        else now.dialog.ok(now.p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const set = <K extends keyof LayerProperties>(key: K, value: LayerProperties[K]) => setP((x) => ({ ...x, [key]: value }));
  const chosen: LayerTypeOption = CHOSEN_OF[p.layerType];
  const stepHeight = (by: 1 | -1) => set('height', HEIGHTS[Math.max(0, Math.min(HEIGHTS.length - 1, HEIGHTS.indexOf(p.height) + by))]!);

  return (
    <div className="modal-backdrop">
      <div className="modal layer-properties" role="dialog" aria-modal="true" aria-label="Layer Properties">
        <div className="layer-properties-grid">
          <span>Name:</span>
          <input className="layer-properties-name" ref={nameRef} value={p.name} onChange={(e) => set('name', e.target.value)} />
          <span />
          <label>
            <input type="checkbox" checked={p.visible} onChange={(e) => set('visible', e.target.checked)} />
            Show
          </label>
          <span />
          <label>
            <input type="checkbox" checked={p.locked} onChange={(e) => set('locked', e.target.checked)} />
            Lock
          </label>
          <span>Type:</span>
          <div className="layer-properties-types">
            {TYPE_OPTIONS.map((option) => {
              const state = dialog.types[option];
              // Guided só aparece numa guiada.
              if (state === 'hidden') return null;
              return (
                <label key={option} className={state === 'disabled' ? 'disabled' : undefined}>
                  <input
                    type="radio"
                    name="layer-type"
                    checked={chosen === option}
                    disabled={state === 'disabled'}
                    onChange={() => state === 'enabled' && set('layerType', LAYER_TYPE_OF[option])}
                  />
                  {option}
                </label>
              );
            })}
          </div>
          <span>Outline color:</span>
          <button className="layer-outline-color" aria-label="Outline color" onClick={(e) => setPicker(e.currentTarget.getBoundingClientRect())}>
            <span className="chip" style={{ background: p.outlineColor }} />
          </button>
          <span />
          <label>
            <input type="checkbox" checked={p.outline} onChange={(e) => set('outline', e.target.checked)} />
            View layer as outlines
          </label>
          <span>Layer height:</span>
          <div className="layer-height">
            <button
              className="layer-height-button"
              onClick={() => setListOpen((open) => !open)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
                e.preventDefault();
                stepHeight(e.key === 'ArrowDown' ? 1 : -1);
              }}
            >
              {p.height}%
            </button>
            {listOpen && (
              <div className="layer-height-list" role="listbox">
                {HEIGHTS.map((h) => (
                  <button
                    key={h}
                    role="option"
                    aria-selected={h === p.height}
                    className={`layer-height-option${h === p.height ? ' chosen' : ''}`}
                    onClick={() => {
                      set('height', h);
                      setListOpen(false);
                    }}
                  >
                    {h}%
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok(p)}>
            OK
          </button>
          <button className="modal-button" data-answer="cancel" onClick={dialog.cancel}>
            Cancel
          </button>
        </div>
      </div>
      {picker && (
        <ColorPicker
          anchor={picker}
          current={p.outlineColor}
          noColorEnabled={false}
          onPick={(hex) => {
            if (hex) set('outlineColor', hex);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
