// As janelas Bitmap Properties e Sound Properties: nome, caminho de origem, data, tamanho, os controles de compressão de cada mídia e os botões OK, Cancel,
// Update, Import... e Test. A regra (o estado dos controles, a linha de baixo, o OK, a troca da origem) é do core (bitmapProperties.ts, soundProperties.ts,
// bitmapCompression.ts); aqui só se desenha e se lê o teclado. O OK e o Cancel são do symbolActions: o OK grava `checkpoint` (Bitmap Properties ou Sound
// Properties), Update, Import... e Test não gravam nada. Avisos (Quality inválida, nome repetido, arquivo ilegível) abrem por cima, e a janela fica como estava.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { bitmapInfoText } from '../../core/bitmap';
import { bitmapDialogControls, mediaDialogDate, type BitmapDialogControls, type BitmapPropertiesForm } from '../../core/bitmapProperties';
import type { BitmapItem, Doc, MediaItem, SoundCompression, SoundItem } from '../../core/document';
import type { PublishSound } from '../../core/publishSound';
import { MP3_BIT_RATES, soundCompressionText, soundDialogControls, type SoundPropertiesForm } from '../../core/soundProperties';
import { soundInfoText } from '../../core/sound';
import {
  BITMAP_PROPERTIES_LAYOUT,
  SOUND_PROPERTIES_LAYOUT,
  bitmapDialogParts,
  dialogOuterSize,
  soundDialogParts,
  type MediaDialogLayout,
  type MediaPart,
} from '../../core/mediaDialogLayout';
import type { BitmapInspect } from '../mediaSourceActions';
import { MediaPreview } from './LibraryPanel';

/** O preview de um bitmap numa janela: o que o `inspect` devolveu, desenhado a 100% no canto de cima à esquerda. */
export interface BitmapDialogState {
  kind: 'media';
  item: BitmapItem;
  form: BitmapPropertiesForm;
  /** A JPEG Quality das Publish Settings (o texto do rádio de cima). */
  documentQuality: number;
  /** O OK: devolve o texto do aviso que abre por cima (Quality inválida, nome repetido) ou null (fechou, ou o nome vazio, que não faz nada). */
  ok: (form: BitmapPropertiesForm) => string | null;
  cancel: () => void;
  /** Update e Import...: o formulário com a origem nova, ou null (nada mudou). `tell` abre um aviso por cima e espera o OK. */
  update: (form: BitmapPropertiesForm, tell: (text: string) => Promise<void>) => Promise<BitmapPropertiesForm | null>;
  importFile: (form: BitmapPropertiesForm, tell: (text: string) => Promise<void>) => Promise<BitmapPropertiesForm | null>;
  /** A linha de baixo e o preview do formulário (ao abrir, o estado guardado; no Test, o escolhido). */
  inspect: (form: BitmapPropertiesForm) => Promise<BitmapInspect>;
}
export interface SoundDialogState {
  kind: 'media';
  item: SoundItem;
  form: SoundPropertiesForm;
  /** O Audio event das Publish Settings, que o Default segue. */
  audioEvent: PublishSound;
  ok: (form: SoundPropertiesForm) => string | null;
  cancel: () => void;
  update: (form: SoundPropertiesForm, tell: (text: string) => Promise<void>) => Promise<SoundPropertiesForm | null>;
  importFile: (form: SoundPropertiesForm, tell: (text: string) => Promise<void>) => Promise<SoundPropertiesForm | null>;
}
export type MediaDialogState = BitmapDialogState | SoundDialogState;

/** A janela Swap Bitmap: o preview, a lista só dos bitmaps da Library com o atual marcado, OK e Cancel. Duplo clique num item = OK; o Enter na lista não confirma. */
export interface SwapBitmapDialogState {
  kind: 'swapBitmap';
  doc: Doc;
  items: readonly { id: string; name: string; current: boolean }[];
  ok: (id: string) => void;
  cancel: () => void;
}

/**
 * O aviso por cima da janela (só OK) e as teclas: Enter = OK e Esc = Cancel; com o aviso aberto, o Enter e o Esc fecham só o aviso. Enter num botão que não é o OK
 * faz o que o botão faz.
 */
export function useMediaDialog(ok: () => void, cancel: () => void): { over: { text: string } | null; tell: (text: string) => Promise<void>; show: (text: string) => void; closeOver: () => void } {
  const [over, setOver] = useState<{ text: string; resolve: () => void } | null>(null);
  const latest = useRef({ ok, cancel, over });
  latest.current = { ok, cancel, over };
  const tell = (text: string): Promise<void> => new Promise((resolve) => setOver({ text, resolve }));
  const closeOver = (): void => {
    const o = latest.current.over;
    setOver(null);
    o?.resolve();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' && e.key !== 'Enter') return;
      if (e.repeat) return;
      if (latest.current.over) {
        e.preventDefault();
        e.stopPropagation();
        closeOver();
        return;
      }
      const target = e.target instanceof HTMLElement ? e.target : null;
      // Enter num botão que não é o OK: o clique do botão (o navegador dispara) faz o que ele faz.
      if (e.key === 'Enter' && target instanceof HTMLButtonElement && target.closest('.modal') && target.dataset.answer !== 'ok') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') latest.current.cancel();
      else latest.current.ok();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return { over: over ? { text: over.text } : null, tell, show: (text) => void tell(text), closeOver };
}

export function Notice({ text, onOk }: { text: string; onOk: () => void }) {
  return (
    <div className="modal-backdrop symbol-notice">
      <div className="modal layer-alert" role="alertdialog" aria-modal="true">
        <p className="modal-text">{text}</p>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" autoFocus onClick={onOk}>OK</button>
        </div>
      </div>
    </div>
  );
}

const dateText = (seconds: number | undefined): string => (seconds === undefined ? '' : mediaDialogDate(seconds));

/** A caixa da parte na área cliente (posição absoluta, como a tabela do core), com a classe do tipo dela. */
export function partProps<P extends string>(layout: Pick<MediaDialogLayout<P>, 'parts'>, part: P, extra = ''): { 'data-layout': string; className: string; style: CSSProperties } {
  const { box, kind, alignRight } = layout.parts[part];
  return {
    'data-layout': `media.${part}`,
    className: `media-part media-${kind}${alignRight ? ' media-right' : ''}${extra ? ` ${extra}` : ''}`,
    style: { left: box.x, top: box.y, width: box.w, height: box.h },
  };
}

/** A janela inteira (tamanho fixo), a barra de título e a área cliente onde as partes ficam nas caixas da tabela. */
export function MediaFrame({ layout, name, title = layout.title, children }: { layout: MediaDialogLayout<string>; name: string; title?: string; children: ReactNode }) {
  const size = dialogOuterSize(layout);
  return (
    <div className="modal media-dialog" role="dialog" aria-modal="true" aria-label={title} data-dialog={name} style={{ width: size.w, height: size.h }}>
      <div className="media-title">{title}</div>
      <div className="media-client" style={{ width: layout.client.w, height: layout.client.h }}>{children}</div>
    </div>
  );
}

/** O nome da janela: com o foco no campo ao abrir, selecionado. */
function NameField({ value, onChange, partClass }: { value: string; onChange: (v: string) => void; partClass: ReturnType<typeof partProps> }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.select();
  }, []);
  return <input ref={ref} {...partClass} aria-label="Name" data-field="name" value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** O bitmap a 100% no canto de cima à esquerda sobre o fundo claro do preview. */
function BitmapPreview({ image }: { image: CanvasImageSource | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const w = canvas.clientWidth || 214;
    const h = canvas.clientHeight || 278;
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    if (!image) return;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0);
  }, [image]);
  return <canvas ref={ref} className="media-preview-canvas" data-field="preview" />;
}

type QualityPart = 'qualityLabel' | 'qualityDefault' | 'qualityCustom' | 'customQuality' | 'customHint' | 'deblocking';
type QualityValues = Pick<BitmapPropertiesForm, 'qualityMode' | 'customText' | 'deblocking'>;

/** A Quality e o Enable deblocking (só em Photo): os mesmos na janela de um bitmap e na de vários. */
export function BitmapQualityFields({ layout, controls, form, set }: {
  layout: Pick<MediaDialogLayout<QualityPart>, 'parts'>;
  controls: BitmapDialogControls;
  form: QualityValues;
  set: (patch: Partial<QualityValues>) => void;
}) {
  return (
    <>
      <span {...partProps(layout, 'qualityLabel')}>Quality:</span>
      <label {...partProps(layout, 'qualityDefault')}><input type="radio" name="quality" data-field="qualityDefault" checked={form.qualityMode === 'default'} onChange={() => set({ qualityMode: 'default' })} /> {controls.defaultLabel}</label>
      <label {...partProps(layout, 'qualityCustom')}><input type="radio" name="quality" data-field="qualityCustom" checked={form.qualityMode === 'custom'} onChange={() => set({ qualityMode: 'custom' })} /> Custom:</label>
      <input {...partProps(layout, 'customQuality')} aria-label="Custom quality" data-field="customQuality" value={form.customText} disabled={!controls.customEnabled} onChange={(e) => set({ customText: e.target.value })} />
      <span {...partProps(layout, 'customHint', controls.customEnabled ? '' : 'media-dim')}>(100=highest)</span>
      <label {...partProps(layout, 'deblocking')}><input type="checkbox" data-field="deblocking" checked={form.deblocking} disabled={!controls.deblockingEnabled} onChange={(e) => set({ deblocking: e.target.checked })} /> Enable deblocking</label>
    </>
  );
}

function BitmapPropertiesDialog({ dialog }: { dialog: BitmapDialogState }) {
  const { item } = dialog;
  const [form, setForm] = useState(dialog.form);
  const [line, setLine] = useState('');
  const [image, setImage] = useState<CanvasImageSource | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;
  const { over, tell, show, closeOver } = useMediaDialog(
    () => {
      const warning = dialog.ok(formRef.current);
      if (warning !== null) show(warning);
    },
    () => dialog.cancel(),
  );
  const controls = bitmapDialogControls(item, form, dialog.documentQuality);

  /** A linha e o preview do formulário; `compressed` só no Test. */
  const refresh = (next: BitmapPropertiesForm, withCompressed: boolean): Promise<void> =>
    dialog.inspect(next).then((r) => {
      if ('warning' in r) {
        show(r.warning);
        return;
      }
      setLine(r.text);
      setImage(withCompressed && r.compressed ? r.compressed : r.stored);
    });

  useEffect(() => {
    void refresh(dialog.form, false);
  }, []);

  const run = async (work: () => Promise<BitmapPropertiesForm | null>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await work();
      if (next) {
        setForm(next);
        await refresh(next, false);
      }
    } finally {
      setBusy(false);
    }
  };
  const set = (patch: Partial<BitmapPropertiesForm>): void => setForm((f) => ({ ...f, ...patch }));
  const modified = form.source ? form.source.modified : item.modified;
  const info = form.source ? bitmapInfoText({ ...item, width: form.source.width, height: form.source.height }) : bitmapInfoText(item);
  const L = BITMAP_PROPERTIES_LAYOUT;
  const shown = bitmapDialogParts(controls);
  const answerOk = (): void => {
    const w = dialog.ok(form);
    if (w !== null) show(w);
  };
  return (
    <div className="modal-backdrop">
      <MediaFrame layout={L} name="bitmapProperties">
        <div {...partProps(L, 'preview')}><BitmapPreview image={image} /></div>
        <NameField value={form.name} onChange={(name) => set({ name })} partClass={partProps(L, 'name')} />
        <div {...partProps(L, 'source')} data-field="source">{form.source?.sourcePath ?? item.sourcePath ?? ''}</div>
        <div {...partProps(L, 'date')} data-field="date">{dateText(modified)}</div>
        <div {...partProps(L, 'info')} data-field="info">{info}</div>
        <label {...partProps(L, 'smoothing')}><input type="checkbox" data-field="smoothing" checked={form.smoothing} onChange={(e) => set({ smoothing: e.target.checked })} /> Allow smoothing</label>
        <span {...partProps(L, 'compressionLabel')}>Compression:</span>
        <select {...partProps(L, 'compression')} aria-label="Compression" data-field="compression" value={form.compression} onChange={(e) => set({ compression: e.target.value as 'photo' | 'lossless' })}>
          <option value="photo">Photo (JPEG)</option>
          <option value="lossless">Lossless (PNG/GIF)</option>
        </select>
        {shown.has('qualityLabel') && <BitmapQualityFields layout={L} controls={controls} form={form} set={set} />}
        <div {...partProps(L, 'line')} data-field="line">{line}</div>
        <button {...partProps(L, 'ok', 'modal-button default')} data-answer="ok" onClick={answerOk}>OK</button>
        <button {...partProps(L, 'cancel', 'modal-button')} data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        <button {...partProps(L, 'update', 'modal-button')} data-action="update" onClick={() => void run(() => dialog.update(form, tell))}>Update</button>
        <button {...partProps(L, 'import', 'modal-button')} data-action="import" onClick={() => void run(() => dialog.importFile(form, tell))}>Import...</button>
        <button {...partProps(L, 'test', 'modal-button')} data-action="test" onClick={() => void (busy ? undefined : refresh(form, true))}>Test</button>
        <button {...partProps(L, 'advanced', 'modal-button')} disabled>Advanced</button>
      </MediaFrame>
      {over && <Notice text={over.text} onOk={closeOver} />}
    </div>
  );
}

const RATE_LABELS = ['5kHz ', '11kHz', '22kHz', '44kHz'] as const;

type SoundOptionPart =
  | 'useImportedMp3' | 'preprocessingLabel' | 'convert' | 'sampleRateLabel' | 'sampleRate' | 'adpcmBitsLabel' | 'adpcmBits'
  | 'bitRateLabel' | 'bitRate' | 'mp3QualityLabel' | 'mp3Quality';

/** As opções que a compressão do som mostra: as mesmas na janela de um som e na de vários. */
export function SoundOptionFields({ layout, shown, c, set, forced, convertChecked }: {
  layout: Pick<MediaDialogLayout<Exclude<SoundOptionPart, 'useImportedMp3'>>, 'parts'> & { parts: { useImportedMp3?: MediaPart } };
  shown: ReadonlySet<string>;
  c: SoundCompression;
  set: (patch: Partial<SoundCompression>) => void;
  /** Convert stereo to mono obrigatório (desabilitado). */
  forced: boolean;
  convertChecked: boolean;
}) {
  return (
    <>
    {shown.has('useImportedMp3') && (
      <label {...partProps(layout as Pick<MediaDialogLayout<SoundOptionPart>, 'parts'>, 'useImportedMp3')}><input type="checkbox" data-field="useImportedMp3" checked={c.useImportedMp3} onChange={(e) => set({ useImportedMp3: e.target.checked })} /> Use imported MP3 quality</label>
    )}
    {shown.has('convert') && (
      <>
        <span {...partProps(layout, 'preprocessingLabel')}>Preprocessing:</span>
        <label {...partProps(layout, 'convert')}><input type="checkbox" data-field="convert" checked={convertChecked} disabled={forced} onChange={(e) => set({ mono: e.target.checked })} /> Convert stereo to mono</label>
      </>
    )}
    {shown.has('sampleRate') && (
      <>
        <span {...partProps(layout, 'sampleRateLabel')}>Sample rate:</span>
        <select {...partProps(layout, 'sampleRate')} aria-label="Sample rate" data-field="sampleRate" value={c.rate} onChange={(e) => set({ rate: Number(e.target.value) as SoundCompression['rate'] })}>
          {RATE_LABELS.map((l, i) => <option key={l} value={i}>{l}</option>)}
        </select>
      </>
    )}
    {shown.has('adpcmBits') && (
      <>
        <span {...partProps(layout, 'adpcmBitsLabel')}>ADPCM bits:</span>
        <select {...partProps(layout, 'adpcmBits')} aria-label="ADPCM bits" data-field="adpcmBits" value={c.adpcmBits} onChange={(e) => set({ adpcmBits: Number(e.target.value) as SoundCompression['adpcmBits'] })}>
          {[2, 3, 4, 5].map((b) => <option key={b} value={b}>{b} bit</option>)}
        </select>
      </>
    )}
    {shown.has('bitRate') && (
      <>
        <span {...partProps(layout, 'bitRateLabel')}>Bit rate:</span>
        <select {...partProps(layout, 'bitRate')} aria-label="Bit rate" data-field="bitRate" value={c.kbps} onChange={(e) => set({ kbps: Number(e.target.value) })}>
          {MP3_BIT_RATES.map((k) => <option key={k} value={k}>{k} kbps</option>)}
        </select>
      </>
    )}
    {shown.has('mp3Quality') && (
      <>
        <span {...partProps(layout, 'mp3QualityLabel')}>Quality:</span>
        <select {...partProps(layout, 'mp3Quality')} aria-label="Quality" data-field="mp3Quality" value={c.mp3Quality} onChange={(e) => set({ mp3Quality: e.target.value as SoundCompression['mp3Quality'] })}>
          <option value="fast">Fast</option>
          <option value="medium">Medium</option>
          <option value="best">Best</option>
        </select>
      </>
    )}
    </>
  );
}

function SoundPropertiesDialog({ dialog }: { dialog: SoundDialogState }) {
  const { item } = dialog;
  const [form, setForm] = useState(dialog.form);
  const [busy, setBusy] = useState(false);
  const formRef = useRef(form);
  formRef.current = form;
  const { over, tell, show, closeOver } = useMediaDialog(
    () => {
      const warning = dialog.ok(formRef.current);
      if (warning !== null) show(warning);
    },
    () => dialog.cancel(),
  );
  // A onda, os dados e a linha seguem a origem nova (Update e Import...).
  const shown: SoundItem = form.source ? { ...item, ...form.source, name: item.name } : item;
  const c = form.compression;
  const ctl = soundDialogControls(shown, c);
  const set = (patch: Partial<SoundCompression>): void => setForm((f) => ({ ...f, compression: { ...f.compression, ...patch } }));
  const run = async (work: () => Promise<SoundPropertiesForm | null>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const next = await work();
      if (next) setForm(next);
    } finally {
      setBusy(false);
    }
  };
  const forced = ctl.convert === 'forced';
  const L = SOUND_PROPERTIES_LAYOUT;
  const shownParts = soundDialogParts(ctl);
  const answerOk = (): void => {
    const w = dialog.ok(form);
    if (w !== null) show(w);
  };
  return (
    <div className="modal-backdrop">
      <MediaFrame layout={L} name="soundProperties">
        <div {...partProps(L, 'preview')}><MediaPreview item={shown} height={115} bare /></div>
        <NameField value={form.name} onChange={(name) => setForm((f) => ({ ...f, name }))} partClass={partProps(L, 'name')} />
        <div {...partProps(L, 'source')} data-field="source">{form.source?.sourcePath ?? item.sourcePath ?? ''}</div>
        <div {...partProps(L, 'date')} data-field="date">{dateText(form.source ? form.source.modified : item.modified)}</div>
        <div {...partProps(L, 'info')} data-field="info">{soundInfoText(shown)}</div>
        <span {...partProps(L, 'compressionLabel')}>Compression:</span>
        <select {...partProps(L, 'compression')} aria-label="Compression" data-field="compression" value={c.kind} onChange={(e) => set({ kind: e.target.value as SoundCompression['kind'] })}>
          <option value="default">Default</option>
          <option value="adpcm">ADPCM</option>
          <option value="mp3">MP3</option>
          <option value="raw">Raw</option>
          <option value="speech">Speech</option>
        </select>
        <SoundOptionFields layout={L} shown={shownParts} c={c} set={set} forced={forced} convertChecked={forced || c.mono} />
        <div {...partProps(L, 'line')} data-field="line">{soundCompressionText(shown, c, dialog.audioEvent)}</div>
        <span {...partProps(L, 'deviceLabel')}>Device sound:</span>
        <input {...partProps(L, 'device')} aria-label="Device sound" data-field="device" disabled />
        <button {...partProps(L, 'deviceBrowse', 'modal-button')} aria-label="Browse device sound" disabled>...</button>
        <button {...partProps(L, 'ok', 'modal-button default')} data-answer="ok" onClick={answerOk}>OK</button>
        <button {...partProps(L, 'cancel', 'modal-button')} data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        <button {...partProps(L, 'update', 'modal-button')} data-action="update" onClick={() => void run(() => dialog.update(form, tell))}>Update</button>
        <button {...partProps(L, 'import', 'modal-button')} data-action="import" onClick={() => void run(() => dialog.importFile(form, tell))}>Import...</button>
        <button {...partProps(L, 'test', 'modal-button')} data-action="test" disabled>Test</button>
        <button {...partProps(L, 'stop', 'modal-button')} data-action="stop" disabled>Stop</button>
        <button {...partProps(L, 'advanced', 'modal-button')} disabled>Advanced</button>
      </MediaFrame>
      {over && <Notice text={over.text} onOk={closeOver} />}
    </div>
  );
}

export function MediaDialogs({ dialog }: { dialog: MediaDialogState | null }) {
  if (!dialog) return null;
  return dialog.item.kind === 'bitmap' ? <BitmapPropertiesDialog dialog={dialog as BitmapDialogState} /> : <SoundPropertiesDialog dialog={dialog as SoundDialogState} />;
}

export type { MediaItem };

/** O Esc cancela; o Enter não confirma (o Enter na lista do Swap Bitmap não faz nada), só o do botão OK com o foco. */
function useCancelOnly(cancel: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      } else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement && e.target.closest('.modal'))) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [cancel]);
}

export function SwapBitmapDialog({ dialog }: { dialog: SwapBitmapDialogState }) {
  const [picked, setPicked] = useState(dialog.items.find((i) => i.current)?.id ?? dialog.items[0]?.id ?? '');
  useCancelOnly(dialog.cancel);
  const item = dialog.doc.media?.find((m) => m.id === picked);
  return (
    <div className="modal-backdrop">
      <div className="modal symbol-dialog swap-dialog" role="dialog" aria-modal="true" aria-label="Swap Bitmap" data-dialog="swapBitmap">
        <div className="symbol-dialog-title">Swap Bitmap</div>
        <div className="swap-body">
          <div className="swap-list" role="listbox" aria-label="Bitmaps">
            {dialog.items.map((i) => (
              <button
                key={i.id}
                role="option"
                aria-selected={picked === i.id}
                className={`swap-item${picked === i.id ? ' selected' : ''}`}
                data-media={i.id}
                onClick={() => setPicked(i.id)}
                onDoubleClick={() => dialog.ok(i.id)}
              >
                <span className="swap-name">{i.name}</span>
                {i.current && <span className="swap-check" aria-label="Current">{'✓'}</span>}
              </button>
            ))}
          </div>
          <div className="swap-preview">{item && item.kind !== 'font' && <MediaPreview item={item} height={96} />}</div>
        </div>
        <div className="modal-buttons">
          <button className="modal-button default" data-answer="ok" onClick={() => dialog.ok(picked)}>OK</button>
          <button className="modal-button" data-answer="cancel" onClick={() => dialog.cancel()}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
