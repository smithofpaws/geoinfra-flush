// As janelas Editing Properties for N Bitmaps, Sounds ou Symbols: o grupo do tipo, com a caixa que diz se cada campo é aplicado, e
// Linkage e Sharing (ActionScript: visíveis e desabilitados). A regra é de core/multiProperties.ts; aqui só se desenha e se lê o teclado.
import { useState } from 'react';
import {
  MULTI_BITMAPS_LAYOUT,
  MULTI_MIXED_LAYOUT,
  MULTI_SOUNDS_LAYOUT,
  MULTI_SYMBOLS_LAYOUT,
  multiBitmapParts,
  multiSoundParts,
  type MediaDialogLayout,
  type MultiSharedPart,
} from '../../core/mediaDialogLayout';
import {
  FACTORY_MULTI_BITMAP_FORM,
  FACTORY_MULTI_SYMBOL_FORM,
  editMultiBitmap,
  editMultiSound,
  editMultiSymbol,
  multiBitmapControls,
  multiInertLook,
  multiSoundControls,
  multiSoundForm,
  type MultiBitmapForm,
  type MultiPropertiesForm,
  type MultiPropertiesTarget,
} from '../../core/multiProperties';
import type { PublishSound } from '../../core/publishSound';
import { soundCompressionText } from '../../core/soundProperties';
import type { SoundCompression, SoundItem } from '../../core/document';
import { SYMBOL_KIND_LABELS, type SymbolKind } from '../../core/symbol';
import { TOOL_ICONS } from '../icons';
import { BitmapQualityFields, MediaFrame, Notice, SoundOptionFields, partProps, useMediaDialog } from './MediaDialogs';

export interface MultiPropertiesDialogState {
  kind: 'multiProperties';
  target: MultiPropertiesTarget;
  /** A JPEG Quality das Publish Settings. */
  documentQuality: number;
  /** O Audio event das Publish Settings, que o Default segue. */
  audioEvent: PublishSound;
  /** A lista Type (symbolKindList). */
  kinds: readonly SymbolKind[];
  /** O texto do aviso que abre por cima (Quality inválida), ou null (fechou). */
  ok: (form: MultiPropertiesForm) => string | null;
  preview: (form: MultiBitmapForm) => void;
  cancel: () => void;
}

/** A linha "Will use publish setting" do Default: não depende do som. */
const NO_SOUND: SoundItem = { kind: 'sound', id: '', name: '', rate: 3, bits: 16, stereo: false, sampleCount: 0, samples: new Uint8Array(0) };

const SHARED_LAYOUTS = { bitmaps: MULTI_BITMAPS_LAYOUT, sounds: MULTI_SOUNDS_LAYOUT, symbols: MULTI_SYMBOLS_LAYOUT, mixed: MULTI_MIXED_LAYOUT } as const;
const NAMES = { bitmaps: 'multiBitmaps', sounds: 'multiSounds', symbols: 'multiSymbols', mixed: 'multiMixed' } as const;

function Group<P extends string>({ layout, part, title }: { layout: Pick<MediaDialogLayout<P>, 'parts'>; part: P; title: string }) {
  return (
    <div {...partProps(layout, part)}>
      <span className="media-group-title">{title}</span>
    </div>
  );
}

/** Uma lista No/Yes desabilitada (ActionScript, fora do escopo). */
function InertNo<P extends string>({ layout, part, label }: { layout: Pick<MediaDialogLayout<P>, 'parts'>; part: P; label: string }) {
  return (
    <select {...partProps(layout, part)} aria-label={label} value="no" disabled>
      <option value="no">No</option>
    </select>
  );
}

function InertCheck<P extends string>({ layout, part, label, checked = false }: { layout: Pick<MediaDialogLayout<P>, 'parts'>; part: P; label: string; checked?: boolean }) {
  return <input {...partProps(layout, part)} type="checkbox" aria-label={label} checked={checked} disabled readOnly />;
}

/** Linkage, Sharing, OK e Cancel: iguais nas quatro janelas. */
function SharedParts({ layout: L, linkageNo, ok, cancel }: { layout: Pick<MediaDialogLayout<MultiSharedPart>, 'parts'>; linkageNo: boolean; ok: () => void; cancel: () => void }) {
  return (
    <>
      <Group layout={L} part="linkage" title="Linkage" />
      <span {...partProps(L, 'exportAsLabel', 'media-dim')}>Export for ActionScript:</span>
      <InertCheck layout={L} part="exportAsOn" label="Apply Export for ActionScript" checked={linkageNo} />
      <InertNo layout={L} part="exportAs" label="Export for ActionScript" />
      <span {...partProps(L, 'exportFrameLabel', 'media-dim')}>Export in frame 1:</span>
      <InertCheck layout={L} part="exportFrameOn" label="Apply Export in frame 1" checked={linkageNo} />
      <InertNo layout={L} part="exportFrame" label="Export in frame 1" />
      <span {...partProps(L, 'baseClassLabel', 'media-dim')}>Base class:</span>
      <InertCheck layout={L} part="baseClassOn" label="Apply Base class" />
      <input {...partProps(L, 'baseClass')} aria-label="Base class" disabled />
      <button {...partProps(L, 'baseClassCheck', 'modal-button')} aria-label="Validate class" disabled>{'✓'}</button>
      <button {...partProps(L, 'baseClassEdit', 'modal-button')} aria-label="Edit class" disabled>{TOOL_ICONS.pencil}</button>
      <Group layout={L} part="sharing" title="Sharing" />
      <span {...partProps(L, 'exportSharingLabel', 'media-dim')}>Export for runtime sharing:</span>
      <InertCheck layout={L} part="exportSharingOn" label="Apply Export for runtime sharing" checked={linkageNo} />
      <InertNo layout={L} part="exportSharing" label="Export for runtime sharing" />
      <span {...partProps(L, 'urlLabel', 'media-dim')}>URL:</span>
      <InertCheck layout={L} part="urlOn" label="Apply URL" />
      <input {...partProps(L, 'url')} aria-label="URL" disabled />
      <button {...partProps(L, 'ok', 'modal-button default')} data-answer="ok" onClick={ok}>OK</button>
      <button {...partProps(L, 'cancel', 'modal-button')} data-answer="cancel" onClick={cancel}>Cancel</button>
    </>
  );
}

/** A janela abre sempre com os valores de fábrica, nunca com os dos itens. */
export function MultiPropertiesDialog({ dialog }: { dialog: MultiPropertiesDialogState }) {
  const { target } = dialog;
  const [bitmap, setBitmap] = useState(FACTORY_MULTI_BITMAP_FORM);
  const [sound, setSound] = useState(() => multiSoundForm(target));
  const [symbol, setSymbol] = useState(FACTORY_MULTI_SYMBOL_FORM);
  const answer = (): MultiPropertiesForm => {
    if (target.kind === 'bitmaps') return { kind: 'bitmaps', form: bitmap };
    if (target.kind === 'sounds') return { kind: 'sounds', form: sound };
    if (target.kind === 'symbols') return { kind: 'symbols', form: symbol };
    return { kind: 'mixed' };
  };
  const submit = (): void => {
    const warning = dialog.ok(answer());
    if (warning !== null) show(warning);
  };
  const { over, show, closeOver } = useMediaDialog(submit, () => dialog.cancel());
  const look = multiInertLook(target, target.kind === 'symbols' ? symbol : undefined);

  const bitmapFields = () => {
    const L = MULTI_BITMAPS_LAYOUT;
    const controls = multiBitmapControls(target, bitmap, dialog.documentQuality);
    const edit = (patch: Parameters<typeof editMultiBitmap>[1]): void => setBitmap((f) => editMultiBitmap(f, patch));
    return (
      <>
        <Group layout={L} part="group" title="Bitmap Properties" />
        <span {...partProps(L, 'smoothingLabel')}>Allow smoothing:</span>
        <input {...partProps(L, 'smoothingOn')} type="checkbox" aria-label="Apply Allow smoothing" data-field="smoothingOn" checked={bitmap.smoothingOn} onChange={(e) => setBitmap((f) => ({ ...f, smoothingOn: e.target.checked }))} />
        <select {...partProps(L, 'smoothing')} aria-label="Allow smoothing" data-field="smoothing" value={bitmap.smoothing ? 'yes' : 'no'} onChange={(e) => edit({ smoothing: e.target.value === 'yes' })}>
          <option value="no">No</option>
          <option value="yes">Yes</option>
        </select>
        <span {...partProps(L, 'compressionLabel')}>Compression:</span>
        <input {...partProps(L, 'compressionOn')} type="checkbox" aria-label="Apply Compression" data-field="compressionOn" checked={bitmap.compressionOn} onChange={(e) => setBitmap((f) => ({ ...f, compressionOn: e.target.checked }))} />
        <select {...partProps(L, 'compression')} aria-label="Compression" data-field="compression" value={bitmap.compression} onChange={(e) => edit({ compression: e.target.value as 'photo' | 'lossless' })}>
          <option value="photo">Photo (JPEG)</option>
          <option value="lossless">Lossless (PNG/GIF)</option>
        </select>
        <button {...partProps(L, 'stagePreview', 'modal-button')} data-action="stagePreview" onClick={() => dialog.preview(bitmap)}>Stage Preview</button>
        {multiBitmapParts(controls).has('qualityLabel') && <BitmapQualityFields layout={L} controls={controls} form={bitmap} set={edit} />}
      </>
    );
  };

  const soundFields = () => {
    const L = MULTI_SOUNDS_LAYOUT;
    const c = sound.compression;
    const controls = multiSoundControls(target, c);
    const shown = multiSoundParts(controls);
    const edit = (patch: Partial<SoundCompression>): void => setSound((f) => editMultiSound(f, patch));
    const forced = controls.convert === 'forced';
    return (
      <>
        <Group layout={L} part="group" title="Sound Properties" />
        <span {...partProps(L, 'compressionLabel')}>Compression:</span>
        <input {...partProps(L, 'compressionOn')} type="checkbox" aria-label="Apply Compression" data-field="compressionOn" checked={sound.compressionOn} onChange={(e) => setSound((f) => ({ ...f, compressionOn: e.target.checked }))} />
        <select {...partProps(L, 'compression')} aria-label="Compression" data-field="compression" value={c.kind} onChange={(e) => edit({ kind: e.target.value as SoundCompression['kind'] })}>
          <option value="default">Default</option>
          <option value="adpcm">ADPCM</option>
          <option value="mp3">MP3</option>
          <option value="raw">Raw</option>
          <option value="speech">Speech</option>
        </select>
        {/* No obrigatório a marca é a da escolha, como no original. */}
        <SoundOptionFields layout={L} shown={shown} c={c} set={edit} forced={forced} convertChecked={c.mono} />
        {shown.has('line') && <div {...partProps(L, 'line')} data-field="line">{soundCompressionText(NO_SOUND, c, dialog.audioEvent)}</div>}
      </>
    );
  };

  const symbolFields = () => {
    const L = MULTI_SYMBOLS_LAYOUT;
    return (
      <>
        <Group layout={L} part="group" title="Symbol Properties" />
        <span {...partProps(L, 'typeLabel')}>Type:</span>
        <input {...partProps(L, 'typeOn')} type="checkbox" aria-label="Apply Type" data-field="typeOn" checked={symbol.typeOn} onChange={(e) => setSymbol((f) => ({ ...f, typeOn: e.target.checked }))} />
        <select {...partProps(L, 'type')} aria-label="Type" data-field="type" value={symbol.type} onChange={(e) => setSymbol((f) => editMultiSymbol(f, e.target.value as SymbolKind))}>
          {dialog.kinds.map((k) => <option key={k} value={k}>{SYMBOL_KIND_LABELS[k]}</option>)}
        </select>
        <span {...partProps(L, 'sliceLabel', 'media-dim')}>9-slice scaling guides:</span>
        <InertCheck layout={L} part="sliceOn" label="Apply 9-slice scaling" checked={look.sliceNo} />
        <InertNo layout={L} part="slice" label="9-slice scaling guides" />
      </>
    );
  };

  return (
    <div className="modal-backdrop multi-backdrop">
      <MediaFrame layout={SHARED_LAYOUTS[target.kind]} name={NAMES[target.kind]} title={target.title}>
        {target.kind === 'bitmaps' && bitmapFields()}
        {target.kind === 'sounds' && soundFields()}
        {target.kind === 'symbols' && symbolFields()}
        <SharedParts layout={SHARED_LAYOUTS[target.kind]} linkageNo={look.linkageNo} ok={submit} cancel={() => dialog.cancel()} />
      </MediaFrame>
      {over && <Notice text={over.text} onOk={closeOver} />}
    </div>
  );
}
