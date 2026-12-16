// A disposição das janelas Bitmap Properties e Sound Properties como o original: tamanho fixo (não redimensiona), a caixa de cada parte na área
// cliente e quais partes aparecem em cada estado. Controle que não vale fica escondido no lugar, sem puxar os outros. Medidas em px CSS a 100%.
// Puro: a interface lê a tabela e o roteiro e2e mede a janela no DOM e confere com `mediaDialogProblems`.
import type { BitmapDialogControls } from './bitmapProperties';
import type { PixelBox } from './layoutCompare';
import type { SoundDialogControls } from './soundProperties';

/** Como a parte é medida: texto (label, text, check, radio, button) não pode transbordar; edit, combo e preview não têm texto medido. */
export type MediaPartKind = 'label' | 'text' | 'edit' | 'combo' | 'check' | 'radio' | 'button' | 'preview';

export interface MediaPart {
  /** Caixa na área cliente, px CSS a 100%. */
  readonly box: PixelBox;
  readonly kind: MediaPartKind;
  /** Rótulo alinhado à direita da caixa (Compression:, Quality:, Sample rate: ...). */
  readonly alignRight?: true;
  /** O texto pode passar da caixa e é cortado por ela, como no original (o caminho de origem). */
  readonly clips?: true;
}

export interface MediaDialogLayout<P extends string> {
  readonly title: string;
  readonly client: { readonly w: number; readonly h: number };
  /** Barra de título (com a borda de cima) e bordas: client + moldura = a janela inteira. */
  readonly frame: { readonly top: number; readonly side: number; readonly bottom: number };
  readonly parts: Readonly<Record<P, MediaPart>>;
  /** As partes visíveis em todo estado. */
  readonly always: readonly P[];
}

export type BitmapDialogPart =
  | 'preview' | 'name' | 'source' | 'date' | 'info' | 'smoothing' | 'compressionLabel' | 'compression'
  | 'qualityLabel' | 'qualityDefault' | 'qualityCustom' | 'customQuality' | 'customHint' | 'deblocking' | 'line'
  | 'ok' | 'cancel' | 'update' | 'import' | 'test' | 'advanced';

export type SoundDialogPart =
  | 'preview' | 'name' | 'source' | 'date' | 'info' | 'compressionLabel' | 'compression' | 'useImportedMp3'
  | 'preprocessingLabel' | 'convert' | 'sampleRateLabel' | 'sampleRate' | 'bitRateLabel' | 'bitRate'
  | 'adpcmBitsLabel' | 'adpcmBits' | 'mp3QualityLabel' | 'mp3Quality' | 'line'
  | 'deviceLabel' | 'device' | 'deviceBrowse' | 'ok' | 'cancel' | 'update' | 'import' | 'test' | 'stop' | 'advanced';

const box = (x: number, y: number, w: number, h: number): PixelBox => ({ x, y, w, h });
const part = (b: PixelBox, kind: MediaPartKind, extra?: { alignRight?: true; clips?: true }): MediaPart => ({ box: b, kind, ...extra });
const BUTTON_W = 72;
const BUTTON_H = 23;
const button = (x: number, y: number): MediaPart => part(box(x, y, BUTTON_W, BUTTON_H), 'button');

const BITMAP_QUALITY_PARTS: readonly BitmapDialogPart[] = ['qualityLabel', 'qualityDefault', 'qualityCustom', 'customQuality', 'customHint', 'deblocking'];

export const BITMAP_PROPERTIES_LAYOUT: MediaDialogLayout<BitmapDialogPart> = {
  title: 'Bitmap Properties',
  client: { w: 564, h: 295 },
  frame: { top: 26, side: 3, bottom: 3 },
  parts: {
    preview: part(box(12, 10, 216, 280), 'preview'),
    name: part(box(243, 13, 224, 23), 'edit'),
    source: part(box(245, 41, 230, 33), 'text', { clips: true }),
    date: part(box(246, 72, 227, 13), 'text'),
    info: part(box(246, 91, 215, 13), 'text'),
    smoothing: part(box(246, 114, 141, 16), 'check'),
    compressionLabel: part(box(233, 140, 77, 13), 'label', { alignRight: true }),
    compression: part(box(312, 137, 125, 21), 'combo'),
    qualityLabel: part(box(261, 167, 47, 13), 'label', { alignRight: true }),
    qualityDefault: part(box(311, 167, 138, 16), 'radio'),
    qualityCustom: part(box(311, 190, 59, 16), 'radio'),
    customQuality: part(box(372, 187, 38, 23), 'edit'),
    customHint: part(box(414, 190, 75, 13), 'text'),
    deblocking: part(box(311, 215, 168, 16), 'check'),
    line: part(box(246, 254, 222, 33), 'text'),
    ok: button(483, 13),
    cancel: button(483, 42),
    update: button(483, 72),
    import: button(483, 102),
    test: button(483, 135),
    advanced: button(483, 270),
  },
  always: (['preview', 'name', 'source', 'date', 'info', 'smoothing', 'compressionLabel', 'compression', 'line', 'ok', 'cancel', 'update', 'import', 'test', 'advanced'] as const),
};

export const SOUND_PROPERTIES_LAYOUT: MediaDialogLayout<SoundDialogPart> = {
  title: 'Sound Properties',
  client: { w: 449, h: 342 },
  frame: { top: 26, side: 3, bottom: 3 },
  parts: {
    preview: part(box(11, 11, 108, 117), 'preview'),
    name: part(box(129, 11, 225, 23), 'edit'),
    source: part(box(129, 44, 228, 39), 'text', { clips: true }),
    date: part(box(129, 85, 228, 13), 'text'),
    info: part(box(129, 106, 228, 13), 'text'),
    compressionLabel: part(box(20, 145, 71, 13), 'label', { alignRight: true }),
    compression: part(box(96, 140, 129, 21), 'combo'),
    useImportedMp3: part(box(96, 167, 231, 16), 'check'),
    preprocessingLabel: part(box(5, 208, 86, 13), 'label', { alignRight: true }),
    convert: part(box(96, 206, 149, 16), 'check'),
    sampleRateLabel: part(box(0, 232, 90, 13), 'label', { alignRight: true }),
    bitRateLabel: part(box(20, 234, 71, 13), 'label', { alignRight: true }),
    sampleRate: part(box(96, 229, 129, 21), 'combo'),
    bitRate: part(box(96, 229, 129, 21), 'combo'),
    adpcmBitsLabel: part(box(20, 258, 71, 13), 'label', { alignRight: true }),
    mp3QualityLabel: part(box(20, 257, 71, 13), 'label', { alignRight: true }),
    adpcmBits: part(box(96, 254, 129, 21), 'combo'),
    mp3Quality: part(box(96, 254, 129, 21), 'combo'),
    line: part(box(99, 284, 269, 13), 'text'),
    deviceLabel: part(box(21, 320, 71, 13), 'label', { alignRight: true }),
    device: part(box(96, 317, 227, 23), 'edit'),
    deviceBrowse: part(box(333, 317, 18, 18), 'button'),
    ok: button(369, 11),
    cancel: button(369, 39),
    update: button(369, 67),
    import: button(369, 96),
    test: button(369, 135),
    stop: button(369, 164),
    advanced: button(369, 317),
  },
  always: ['preview', 'name', 'source', 'date', 'info', 'compressionLabel', 'compression', 'line', 'deviceLabel', 'device', 'deviceBrowse', 'ok', 'cancel', 'update', 'import', 'test', 'stop', 'advanced'],
};

/** Pelo `data-dialog` da janela (o nome que a ação e2e recebe). */
export const MEDIA_DIALOG_LAYOUTS = { bitmapProperties: BITMAP_PROPERTIES_LAYOUT, soundProperties: SOUND_PROPERTIES_LAYOUT } as const;

/** A janela inteira: área cliente mais a moldura. */
export function dialogOuterSize(layout: MediaDialogLayout<string>): { w: number; h: number } {
  return { w: layout.client.w + 2 * layout.frame.side, h: layout.client.h + layout.frame.top + layout.frame.bottom };
}

/** As partes visíveis da Bitmap Properties: as de sempre mais o grupo Quality em Photo. */
export function bitmapDialogParts(controls: BitmapDialogControls): ReadonlySet<BitmapDialogPart> {
  const set = new Set<BitmapDialogPart>(BITMAP_PROPERTIES_LAYOUT.always);
  if (controls.qualityVisible) for (const p of BITMAP_QUALITY_PARTS) set.add(p);
  return set;
}

/** As partes visíveis da Sound Properties: as de sempre mais as que a compressão escolhida mostra. */
export function soundDialogParts(controls: SoundDialogControls): ReadonlySet<SoundDialogPart> {
  const set = new Set<SoundDialogPart>(SOUND_PROPERTIES_LAYOUT.always);
  const add = (...parts: SoundDialogPart[]): void => parts.forEach((p) => set.add(p));
  if (controls.convert !== 'hidden') add('preprocessingLabel', 'convert');
  if (controls.sampleRate) add('sampleRateLabel', 'sampleRate');
  if (controls.bitRate) add('bitRateLabel', 'bitRate');
  if (controls.adpcmBits) add('adpcmBitsLabel', 'adpcmBits');
  if (controls.mp3Quality) add('mp3QualityLabel', 'mp3Quality');
  if (controls.useImportedMp3) add('useImportedMp3');
  return set;
}

/** O que a ação e2e mede no DOM (px CSS da vista). Só as partes visíveis entram em `parts`. */
export interface MeasuredMediaDialog {
  readonly viewport: { readonly w: number; readonly h: number };
  readonly outer: PixelBox;
  readonly client: PixelBox;
  /** `resize` computado diferente de 'none' na janela, ou cursor de redimensionar nas bordas e no canto. */
  readonly resizable: boolean;
  readonly parts: readonly { readonly part: string; readonly box: PixelBox; readonly overflowX: number; readonly overflowY: number }[];
}

const TEXT_KINDS: ReadonlySet<MediaPartKind> = new Set(['label', 'text', 'check', 'radio', 'button']);

/**
 * Os problemas da janela medida contra a tabela; [] = conforme. Confere o tamanho da janela e da área cliente, que a janela inteira cabe na vista e fica
 * centrada nela, que não redimensiona, que cada parte medida existe, fica na caixa da tabela e dentro da área cliente, que as partes de sempre estão
 * presentes e que o texto não transborda (menos o das partes que cortam, como o caminho de origem).
 */
export function mediaDialogProblems(layout: MediaDialogLayout<string>, measured: MeasuredMediaDialog, tolerance = 1): string[] {
  const out: string[] = [];
  const { outer, client, viewport } = measured;
  const size = dialogOuterSize(layout);
  const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
  if (!near(outer.w, size.w, tolerance) || !near(outer.h, size.h, tolerance)) out.push(`a janela mede ${outer.w} x ${outer.h}, a tabela pede ${size.w} x ${size.h}`);
  if (!near(client.w, layout.client.w, tolerance) || !near(client.h, layout.client.h, tolerance)) out.push(`a área cliente mede ${client.w} x ${client.h}, a tabela pede ${layout.client.w} x ${layout.client.h}`);
  if (outer.x < -0.5 || outer.y < -0.5 || outer.x + outer.w > viewport.w + 0.5 || outer.y + outer.h > viewport.h + 0.5) {
    out.push(`a janela passa da vista de ${viewport.w} x ${viewport.h} (${outer.x}, ${outer.y}, ${outer.w} x ${outer.h})`);
  } else if (!near(outer.x + outer.w / 2, viewport.w / 2, 1) || !near(outer.y + outer.h / 2, viewport.h / 2, 1)) {
    out.push('a janela não está centrada na vista');
  }
  if (measured.resizable) out.push('a janela se deixa redimensionar');
  const seen = new Set<string>();
  for (const m of measured.parts) {
    seen.add(m.part);
    const def = (layout.parts as Readonly<Record<string, MediaPart | undefined>>)[m.part];
    if (!def) {
      out.push(`a parte ${m.part} não existe na tabela`);
      continue;
    }
    const rel = { x: m.box.x - client.x, y: m.box.y - client.y, w: m.box.w, h: m.box.h };
    const b = def.box;
    if (!near(rel.x, b.x, tolerance) || !near(rel.y, b.y, tolerance) || !near(rel.w, b.w, tolerance) || !near(rel.h, b.h, tolerance)) {
      out.push(`a parte ${m.part} está em ${rel.x}, ${rel.y}, ${rel.w} x ${rel.h} e a tabela pede ${b.x}, ${b.y}, ${b.w} x ${b.h}`);
    }
    if (m.box.x < client.x - tolerance || m.box.y < client.y - tolerance || m.box.x + m.box.w > client.x + client.w + tolerance || m.box.y + m.box.h > client.y + client.h + tolerance) {
      out.push(`a parte ${m.part} sai da área cliente`);
    }
    if (TEXT_KINDS.has(def.kind) && !def.clips && (m.overflowX > 0.5 || m.overflowY > 0.5)) {
      out.push(`o texto da parte ${m.part} transborda (${m.overflowX} x ${m.overflowY})`);
    }
  }
  for (const p of layout.always) if (!seen.has(p)) out.push(`a parte ${p} não aparece`);
  return out;
}
