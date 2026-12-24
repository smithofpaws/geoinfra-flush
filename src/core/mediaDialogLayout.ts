// A disposição das janelas Bitmap Properties, Sound Properties e das de vários itens como o original: tamanho fixo (não redimensiona), a caixa de cada parte na área
// cliente e quais partes aparecem em cada estado. Controle que não vale fica escondido no lugar, sem puxar os outros. Medidas em px CSS a 100%.
// Puro: a interface lê a tabela e o roteiro e2e mede a janela no DOM e confere com `mediaDialogProblems`.
import type { BitmapDialogControls } from './bitmapProperties';
import type { PublishSoundControls } from './publishSound';
import type { PixelBox } from './layoutCompare';
import type { SoundDialogControls } from './soundProperties';

/** Como a parte é medida: texto (label, text, check, radio, button) não pode transbordar; edit, combo e preview não têm texto medido. */
export type MediaPartKind = 'label' | 'text' | 'edit' | 'combo' | 'check' | 'radio' | 'button' | 'preview' | 'group';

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
  /** O data-dialog da janela quando difere da chave em MEDIA_DIALOG_LAYOUTS. */
  readonly dataDialog?: string;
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

const BITMAP_QUALITY_PARTS: readonly (BitmapDialogPart & MultiBitmapPart)[] = ['qualityLabel', 'qualityDefault', 'qualityCustom', 'customQuality', 'customHint', 'deblocking'];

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

export type SoundSettingsPart =
  | 'compressionLabel' | 'compression' | 'use8k' | 'preprocessingLabel' | 'convert' | 'sampleRateLabel' | 'sampleRate' | 'bitRateLabel' | 'bitRate'
  | 'adpcmBitsLabel' | 'adpcmBits' | 'mp3QualityLabel' | 'mp3Quality' | 'ok' | 'cancel';

/** Um rótulo da Sound Settings, alinhado à direita em x = 112. */
const settingsLabel = (w: number, y: number): MediaPart => part(box(112 - w, y, w, 13), 'label', { alignRight: true });

/** A janela Sound Settings das Publish Settings. */
export const SOUND_SETTINGS_LAYOUT: MediaDialogLayout<SoundSettingsPart> = {
  title: 'Sound Settings',
  dataDialog: 'sound-settings',
  client: { w: 446, h: 192 },
  frame: { top: 26, side: 3, bottom: 3 },
  parts: {
    compressionLabel: settingsLabel(77, 44),
    compression: part(box(120, 39, 150, 21), 'combo'),
    use8k: part(box(120, 70, 150, 16), 'check'),
    preprocessingLabel: settingsLabel(86, 95),
    convert: part(box(120, 93, 150, 16), 'check'),
    sampleRateLabel: settingsLabel(90, 122),
    sampleRate: part(box(120, 117, 150, 21), 'combo'),
    bitRateLabel: settingsLabel(71, 122),
    bitRate: part(box(120, 117, 150, 21), 'combo'),
    adpcmBitsLabel: settingsLabel(71, 152),
    adpcmBits: part(box(120, 148, 150, 21), 'combo'),
    mp3QualityLabel: settingsLabel(71, 152),
    mp3Quality: part(box(120, 148, 150, 21), 'combo'),
    ok: part(box(354, 11, 80, BUTTON_H), 'button'),
    cancel: part(box(354, 39, 80, BUTTON_H), 'button'),
  },
  always: ['compressionLabel', 'compression', 'ok', 'cancel'],
};

/** As partes visíveis da Sound Settings. */
export function soundSettingsParts(c: PublishSoundControls): ReadonlySet<SoundSettingsPart> {
  const out: SoundSettingsPart[] = [...SOUND_SETTINGS_LAYOUT.always];
  if (c.use8k) out.push('use8k');
  if (c.convert !== 'hidden') out.push('preprocessingLabel', 'convert');
  if (c.sampleRate) out.push('sampleRateLabel', 'sampleRate');
  if (c.bitRate) out.push('bitRateLabel', 'bitRate');
  if (c.adpcmBits) out.push('adpcmBitsLabel', 'adpcmBits');
  if (c.mp3Quality) out.push('mp3QualityLabel', 'mp3Quality');
  return new Set(out);
}

// ---- As janelas de vários itens ----

/** Linkage, Sharing e os dois botões: iguais nas quatro janelas, a partir do topo do Linkage. */
export type MultiSharedPart =
  | 'linkage' | 'exportAsLabel' | 'exportAsOn' | 'exportAs' | 'exportFrameLabel' | 'exportFrameOn' | 'exportFrame'
  | 'baseClassLabel' | 'baseClassOn' | 'baseClass' | 'baseClassCheck' | 'baseClassEdit'
  | 'sharing' | 'exportSharingLabel' | 'exportSharingOn' | 'exportSharing' | 'urlLabel' | 'urlOn' | 'url' | 'ok' | 'cancel';
export type MultiBitmapPart =
  | MultiSharedPart | 'group' | 'smoothingLabel' | 'smoothingOn' | 'smoothing' | 'compressionLabel' | 'compressionOn' | 'compression' | 'stagePreview'
  | 'qualityLabel' | 'qualityDefault' | 'qualityCustom' | 'customQuality' | 'customHint' | 'deblocking';
export type MultiSoundPart =
  | MultiSharedPart | 'group' | 'compressionLabel' | 'compressionOn' | 'compression' | 'line' | 'useImportedMp3' | 'preprocessingLabel' | 'convert'
  | 'sampleRateLabel' | 'sampleRate' | 'bitRateLabel' | 'bitRate' | 'adpcmBitsLabel' | 'adpcmBits' | 'mp3QualityLabel' | 'mp3Quality';
export type MultiSymbolPart = MultiSharedPart | 'group' | 'typeLabel' | 'typeOn' | 'type' | 'sliceLabel' | 'sliceOn' | 'slice';

const at = (x: number, y: number, w: number, h: number, kind: MediaPartKind, extra?: { alignRight: true }): MediaPart => part(box(x, y, w, h), kind, extra);
const RIGHT = { alignRight: true } as const;

/** As partes comuns, com o Linkage começando em `y`. */
function sharedParts(y: number): Record<MultiSharedPart, MediaPart> {
  return {
    linkage: at(14, y, 392, 137, 'group'),
    exportAsLabel: at(26, y + 23, 114, 13, 'label'),
    exportAsOn: at(144, y + 23, 15, 16, 'check'),
    exportAs: at(164, y + 20, 66, 21, 'combo'),
    exportFrameLabel: at(26, y + 49, 110, 13, 'label'),
    exportFrameOn: at(144, y + 47, 15, 16, 'check'),
    exportFrame: at(164, y + 44, 66, 21, 'combo'),
    baseClassLabel: at(26, y + 80, 54, 13, 'label'),
    baseClassOn: at(83, y + 78, 15, 16, 'check'),
    baseClass: at(102, y + 75, 245, 23, 'edit'),
    baseClassCheck: at(350, y + 75, 24, 24, 'button'),
    baseClassEdit: at(377, y + 75, 24, 24, 'button'),
    sharing: at(14, y + 147, 395, 85, 'group'),
    exportSharingLabel: at(26, y + 168, 132, 13, 'label'),
    exportSharingOn: at(164, y + 168, 15, 16, 'check'),
    exportSharing: at(183, y + 165, 66, 21, 'combo'),
    urlLabel: at(26, y + 199, 24, 13, 'label'),
    urlOn: at(53, y + 199, 15, 16, 'check'),
    url: at(74, y + 196, 326, 23, 'edit'),
    ok: button(414, 15),
    cancel: button(414, 44),
  };
}
const SHARED_NAMES = Object.keys(sharedParts(0)) as MultiSharedPart[];
const MULTI_FRAME = { top: 26, side: 3, bottom: 3 };
const multiLayout = <P extends string>(height: number, parts: Record<P, MediaPart>, always: readonly P[]): MediaDialogLayout<P> => ({
  title: 'Editing Properties',
  client: { w: 500, h: height },
  frame: MULTI_FRAME,
  parts,
  always,
});

const MULTI_QUALITY_PARTS: readonly MultiBitmapPart[] = BITMAP_QUALITY_PARTS;
const MULTI_BITMAP_ALWAYS: readonly MultiBitmapPart[] = [...SHARED_NAMES, 'group', 'smoothingLabel', 'smoothingOn', 'smoothing', 'compressionLabel', 'compressionOn', 'compression', 'stagePreview'];
export const MULTI_BITMAPS_LAYOUT: MediaDialogLayout<MultiBitmapPart> = multiLayout<MultiBitmapPart>(426, {
  ...sharedParts(173),
  group: at(15, 10, 392, 153, 'group'),
  smoothingLabel: at(26, 31, 83, 13, 'label'),
  smoothingOn: at(114, 31, 15, 16, 'check'),
  smoothing: at(134, 28, 66, 21, 'combo'),
  compressionLabel: at(26, 59, 65, 13, 'label'),
  compressionOn: at(98, 59, 15, 16, 'check'),
  compression: at(117, 56, 129, 21, 'combo'),
  stagePreview: at(254, 54, 101, 23, 'button'),
  qualityLabel: at(27, 87, 83, 13, 'label', RIGHT),
  qualityDefault: at(117, 87, 138, 16, 'radio'),
  qualityCustom: at(117, 109, 59, 16, 'radio'),
  customQuality: at(179, 106, 38, 23, 'edit'),
  customHint: at(225, 111, 75, 13, 'text'),
  deblocking: at(117, 132, 272, 16, 'check'),
}, MULTI_BITMAP_ALWAYS);

const MULTI_SOUND_ALWAYS: readonly MultiSoundPart[] = [...SHARED_NAMES, 'group', 'compressionLabel', 'compressionOn', 'compression'];
export const MULTI_SOUNDS_LAYOUT: MediaDialogLayout<MultiSoundPart> = multiLayout<MultiSoundPart>(431, {
  ...sharedParts(178),
  group: at(14, 10, 393, 158, 'group'),
  compressionLabel: at(26, 33, 65, 13, 'label'),
  compressionOn: at(99, 33, 15, 16, 'check'),
  compression: at(119, 29, 129, 21, 'combo'),
  line: at(120, 140, 269, 13, 'text'),
  useImportedMp3: at(119, 62, 144, 16, 'check'),
  preprocessingLabel: at(27, 86, 86, 13, 'label', RIGHT),
  convert: at(119, 86, 140, 16, 'check'),
  sampleRateLabel: at(29, 117, 83, 13, 'label', RIGHT),
  sampleRate: at(119, 112, 129, 21, 'combo'),
  bitRateLabel: at(29, 117, 83, 13, 'label', RIGHT),
  bitRate: at(119, 112, 129, 21, 'combo'),
  adpcmBitsLabel: at(24, 140, 83, 13, 'label', RIGHT),
  adpcmBits: at(119, 137, 129, 21, 'combo'),
  mp3QualityLabel: at(29, 140, 83, 13, 'label', RIGHT),
  mp3Quality: at(119, 137, 129, 21, 'combo'),
}, MULTI_SOUND_ALWAYS);

const MULTI_SYMBOL_ALWAYS: readonly MultiSymbolPart[] = [...SHARED_NAMES, 'group', 'typeLabel', 'typeOn', 'type', 'sliceLabel', 'sliceOn', 'slice'];
export const MULTI_SYMBOLS_LAYOUT: MediaDialogLayout<MultiSymbolPart> = multiLayout<MultiSymbolPart>(356, {
  ...sharedParts(103),
  group: at(14, 10, 392, 83, 'group'),
  typeLabel: at(26, 33, 29, 13, 'label'),
  typeOn: at(63, 33, 15, 16, 'check'),
  type: at(83, 29, 119, 21, 'combo'),
  sliceLabel: at(26, 63, 156, 13, 'label'),
  sliceOn: at(186, 63, 15, 16, 'check'),
  slice: at(206, 60, 66, 21, 'combo'),
}, MULTI_SYMBOL_ALWAYS);

export const MULTI_MIXED_LAYOUT: MediaDialogLayout<MultiSharedPart> = multiLayout<MultiSharedPart>(263, sharedParts(10), SHARED_NAMES);

// ---- A janela do envelope de um som ----

export type EnvelopeDialogPart =
  | 'effectLabel' | 'effect' | 'board' | 'left' | 'ruler' | 'right' | 'scroll' | 'ok' | 'cancel'
  | 'stop' | 'play' | 'zoomIn' | 'zoomOut' | 'seconds' | 'frames';

/** A moldura em volta das faixas, da régua e da barra; a posição 0 das faixas fica em x = 17. */
const ENVELOPE_PARTS: Record<EnvelopeDialogPart, MediaPart> = {
  effectLabel: at(6, 11, 36, 13, 'label'),
  effect: at(45, 7, 131, 21, 'combo'),
  board: at(8, 39, 458, 296, 'group'),
  left: at(11, 42, 451, 124, 'preview'),
  ruler: at(11, 168, 451, 19, 'preview'),
  right: at(11, 189, 451, 124, 'preview'),
  scroll: at(11, 315, 451, 16, 'preview'),
  ok: button(476, 7),
  cancel: button(476, 34),
  stop: at(9, 336, 18, 20, 'button'),
  play: at(27, 336, 18, 20, 'button'),
  zoomIn: at(387, 336, 18, 20, 'button'),
  zoomOut: at(405, 336, 18, 20, 'button'),
  seconds: at(423, 336, 18, 20, 'button'),
  frames: at(441, 336, 18, 20, 'button'),
};

export const EDIT_ENVELOPE_LAYOUT: MediaDialogLayout<EnvelopeDialogPart> = {
  title: 'Edit Envelope',
  client: { w: 554, h: 362 },
  frame: { top: 26, side: 3, bottom: 3 },
  parts: ENVELOPE_PARTS,
  always: Object.keys(ENVELOPE_PARTS) as EnvelopeDialogPart[],
};

/** Pelo `data-dialog` da janela (o nome que a ação e2e recebe). */
export const MEDIA_DIALOG_LAYOUTS = {
  bitmapProperties: BITMAP_PROPERTIES_LAYOUT,
  soundProperties: SOUND_PROPERTIES_LAYOUT,
  multiBitmaps: MULTI_BITMAPS_LAYOUT,
  multiSounds: MULTI_SOUNDS_LAYOUT,
  multiSymbols: MULTI_SYMBOLS_LAYOUT,
  multiMixed: MULTI_MIXED_LAYOUT,
  editEnvelope: EDIT_ENVELOPE_LAYOUT,
  soundSettings: SOUND_SETTINGS_LAYOUT,
} as const;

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

/** As partes das opções que a compressão escolhida mostra (as mesmas nas duas janelas de som). */
function soundOptionParts(controls: SoundDialogControls): (MultiSoundPart & SoundDialogPart)[] {
  const out: (MultiSoundPart & SoundDialogPart)[] = [];
  if (controls.convert !== 'hidden') out.push('preprocessingLabel', 'convert');
  if (controls.sampleRate) out.push('sampleRateLabel', 'sampleRate');
  if (controls.bitRate) out.push('bitRateLabel', 'bitRate');
  if (controls.adpcmBits) out.push('adpcmBitsLabel', 'adpcmBits');
  if (controls.mp3Quality) out.push('mp3QualityLabel', 'mp3Quality');
  if (controls.useImportedMp3) out.push('useImportedMp3');
  return out;
}

/** As partes visíveis da Sound Properties: as de sempre mais as que a compressão escolhida mostra. */
export function soundDialogParts(controls: SoundDialogControls): ReadonlySet<SoundDialogPart> {
  return new Set<SoundDialogPart>([...SOUND_PROPERTIES_LAYOUT.always, ...soundOptionParts(controls)]);
}

/** As partes visíveis da janela de N bitmaps. */
export function multiBitmapParts(controls: BitmapDialogControls): ReadonlySet<MultiBitmapPart> {
  return new Set<MultiBitmapPart>([...MULTI_BITMAPS_LAYOUT.always, ...(controls.qualityVisible ? MULTI_QUALITY_PARTS : [])]);
}

/** As partes visíveis da janela de N sons; a linha das Publish Settings só com Default. */
export function multiSoundParts(controls: SoundDialogControls): ReadonlySet<MultiSoundPart> {
  const options = soundOptionParts(controls);
  return new Set<MultiSoundPart>([...MULTI_SOUNDS_LAYOUT.always, ...options, ...(options.length === 0 ? (['line'] as const) : [])]);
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
