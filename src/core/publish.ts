// As Publish Settings do documento, sem DOM: o modelo e a fábrica, as listas das três abas (Formats, o original, HTML) na ordem do original, o que
// vai no .nfl, os nomes e as pastas de cada saída (Export Movie, Publish, Test Movie), a conta da janela do Test Movie e a conferência dos campos da
// janela. Como o original; regra completa.

import type { Doc } from './document';
import { FACTORY_PUBLISH_SOUND, normalPublishSound, readPublishSound, samePublishSound, type PublishSound, type PublishSoundUse } from './publishSound';
import { documentBaseName, type DocumentFile } from './session';
import type { VideoFormat } from './videoExport';

export type PlayerVersion = 6 | 7 | 8 | 9 | 10;
export type ScriptVersion = 1 | 2 | 3;
export type HtmlQuality = 'low' | 'autolow' | 'autohigh' | 'medium' | 'high' | 'best';
export type WindowMode = 'window' | 'opaque' | 'transparent';
export type HtmlAlign = 'default' | 'left' | 'right' | 'top' | 'bottom';
export type HtmlScale = 'showall' | 'noborder' | 'exactfit' | 'noscale';
export type HtmlDimensions = 'match' | 'pixels' | 'percent';
export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'center' | 'bottom';

export interface PublishSettings {
  // Formats
  readonly swf: boolean;
  readonly html: boolean;
  /** null = o padrão (o nome do documento + .swf / .html), que segue o documento; texto = editado (só nome, sem pasta). */
  readonly swfFileName: string | null;
  readonly htmlFileName: string | null;
  // O original
  readonly player: PlayerVersion;
  readonly script: ScriptVersion;
  readonly jpegQuality: number;
  readonly jpegDeblocking: boolean;
  readonly compress: boolean;
  readonly includeHiddenLayers: boolean;
  readonly includeXmp: boolean;
  readonly protect: boolean;
  readonly networkOnly: boolean;
  readonly hardwareAcceleration: 0 | 1 | 2;
  readonly scriptTimeLimit: number;
  /** Set... do Audio stream e do Audio event, e Override sound settings. */
  readonly audioStream: PublishSound;
  readonly audioEvent: PublishSound;
  readonly overrideSounds: boolean;
  // HTML
  readonly dimensions: HtmlDimensions;
  /** Pixels ou Percent; null = o tamanho do documento (o que Match Movie mostra). */
  readonly htmlWidth: number | null;
  readonly htmlHeight: number | null;
  readonly paused: boolean;
  readonly loop: boolean;
  readonly displayMenu: boolean;
  readonly deviceFont: boolean;
  readonly quality: HtmlQuality;
  readonly windowMode: WindowMode;
  readonly htmlAlign: HtmlAlign;
  readonly scale: HtmlScale;
  readonly hAlign: HAlign;
  readonly vAlign: VAlign;
  readonly showWarnings: boolean;
}

/** Um documento novo do original. */
export const FACTORY_PUBLISH: PublishSettings = {
  swf: true,
  html: true,
  swfFileName: null,
  htmlFileName: null,
  player: 10,
  script: 3,
  jpegQuality: 80,
  jpegDeblocking: false,
  compress: true,
  includeHiddenLayers: true,
  includeXmp: true,
  protect: false,
  networkOnly: false,
  hardwareAcceleration: 0,
  scriptTimeLimit: 15,
  audioStream: FACTORY_PUBLISH_SOUND,
  audioEvent: FACTORY_PUBLISH_SOUND,
  overrideSounds: false,
  dimensions: 'match',
  htmlWidth: null,
  htmlHeight: null,
  paused: false,
  loop: true,
  displayMenu: true,
  deviceFont: false,
  quality: 'high',
  windowMode: 'window',
  htmlAlign: 'default',
  scale: 'showall',
  hAlign: 'center',
  vAlign: 'center',
  showWarnings: true,
};

const FIELDS = Object.keys(FACTORY_PUBLISH) as (keyof PublishSettings)[];
/** Os campos de objeto e o uso de cada um. */
const SOUND_FIELDS: Partial<Record<keyof PublishSettings, PublishSoundUse>> = { audioStream: 'stream', audioEvent: 'event' };
const sameField = (k: keyof PublishSettings, a: PublishSettings, b: PublishSettings): boolean =>
  SOUND_FIELDS[k] ? samePublishSound(a[k] as PublishSound, b[k] as PublishSound) : a[k] === b[k];
const same = (a: PublishSettings, b: PublishSettings): boolean => FIELDS.every((k) => sameField(k, a, b));

export const publishSettingsOf = (doc: Doc): PublishSettings => doc.publish ?? FACTORY_PUBLISH;

/** Grava (igual à fábrica tira a chave); o mesmo `doc` se nada muda. */
export function setPublishSettings(doc: Doc, given: PublishSettings): Doc {
  const s = { ...given, audioStream: normalPublishSound('stream', given.audioStream), audioEvent: normalPublishSound('event', given.audioEvent) };
  if (same(publishSettingsOf(doc), s)) return doc;
  if (same(FACTORY_PUBLISH, s)) {
    const { publish: _off, ...rest } = doc;
    return rest;
  }
  return { ...doc, publish: s };
}

/** O documento que o Desfazer, o Refazer ou o trilho do History devolveu, com as Publish Settings de agora (como keepLoopPlayback). */
export function keepPublishSettings(present: Doc, restored: Doc): Doc {
  return setPublishSettings(restored, publishSettingsOf(present));
}

// ---- Arquivo .nfl ----

/** O objeto do .nfl: só os campos diferentes da fábrica; null = todos iguais (a chave não vai). */
export function publishSettingsToJson(s: PublishSettings): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const k of FIELDS) if (!sameField(k, s, FACTORY_PUBLISH)) out[k] = s[k];
  return Object.keys(out).length ? out : null;
}

const ENUMS: Partial<Record<keyof PublishSettings, readonly unknown[]>> = {
  player: [6, 7, 8, 9, 10],
  script: [1, 2, 3],
  hardwareAcceleration: [0, 1, 2],
  dimensions: ['match', 'pixels', 'percent'],
  quality: ['low', 'autolow', 'autohigh', 'medium', 'high', 'best'],
  windowMode: ['window', 'opaque', 'transparent'],
  htmlAlign: ['default', 'left', 'right', 'top', 'bottom'],
  scale: ['showall', 'noborder', 'exactfit', 'noscale'],
  hAlign: ['left', 'center', 'right'],
  vAlign: ['top', 'center', 'bottom'],
};
const INT_RANGE: Partial<Record<keyof PublishSettings, readonly [number, number]>> = { jpegQuality: [0, 100], scriptTimeLimit: [1, 65535] };
const NAME_FIELDS: readonly (keyof PublishSettings)[] = ['swfFileName', 'htmlFileName'];
const SIZE_FIELDS: readonly (keyof PublishSettings)[] = ['htmlWidth', 'htmlHeight'];

/** Lê o objeto do .nfl sobre a fábrica; campo de tipo ou valor inválido → mensagem com o campo (o nfl.ts a transforma em arquivo danificado). */
export function readPublishSettings(raw: unknown): PublishSettings | { readonly error: string } {
  if (raw === undefined) return FACTORY_PUBLISH;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'publishSettings must be an object' };
  const o = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...FACTORY_PUBLISH };
  for (const [k, v] of Object.entries(o)) {
    const key = k as keyof PublishSettings;
    if (!FIELDS.includes(key)) continue; // campo de um programa mais novo
    const fail = (what: string) => ({ error: `publishSettings.${k} ${what}` });
    const range = INT_RANGE[key];
    const use = SOUND_FIELDS[key];
    if (use) {
      const sound = readPublishSound(use, v);
      if ('error' in sound) return { error: `publishSettings.${k}.${sound.error}` };
      out[key] = sound;
      continue;
    }
    if (range) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < range[0] || v > range[1]) return fail(`must be a whole number from ${range[0]} to ${range[1]}`);
    } else if (ENUMS[key]) {
      if (!ENUMS[key]!.includes(v)) return fail('is not one of the known values');
    } else if (NAME_FIELDS.includes(key)) {
      if (v !== null && (typeof v !== 'string' || v === '')) return fail('must be a file name or null');
    } else if (SIZE_FIELDS.includes(key)) {
      if (v !== null && (typeof v !== 'number' || !Number.isInteger(v) || v < 1)) return fail('must be a positive whole number or null');
    } else if (typeof v !== 'boolean') return fail('must be true or false');
    out[key] = v;
  }
  return same(out as unknown as PublishSettings, FACTORY_PUBLISH) ? FACTORY_PUBLISH : (out as unknown as PublishSettings);
}

// ---- Listas da janela ----

/** `value` null = item visível e desabilitado (escolha do Flush). */
export interface ListItem<T> {
  readonly label: string;
  readonly value: T | null;
}
const items = <T>(rows: readonly (readonly [string, T | null])[]): readonly ListItem<T>[] => rows.map(([label, value]) => ({ label, value }));

export const PLAYER_LIST: readonly ListItem<PlayerVersion>[] = items<PlayerVersion>([
  ['Flush 1', null], ['Flush 2', null], ['Flush 3', null], ['Flush 4', null], ['Flush 5', null],
  ['Flush 6', 6], ['Flush 7', 7], ['Flush 8', 8], ['Flush 9', 9], ['Flush 10', 10],
  // O rótulo do original para o AIR leva a marca da empresa: aqui só "AIR 1.5" (decisão 5).
  ['AIR 1.5', null],
  ['Flush Lite 1.0', null], ['Flush Lite 1.1', null], ['Flush Lite 2.0', null], ['Flush Lite 2.1', null], ['Flush Lite 3.0', null], ['Flush Lite 3.1', null],
]);
export const SCRIPT_LIST: readonly ListItem<ScriptVersion>[] = items<ScriptVersion>([['ActionScript 1.0', 1], ['ActionScript 2.0', 2], ['ActionScript 3.0', 3]]);
export const LOCAL_SECURITY_LIST: readonly ListItem<boolean>[] = items<boolean>([['Access local files only', false], ['Access network only', true]]);
export const HW_ACCEL_LIST: readonly ListItem<0 | 1 | 2>[] = items<0 | 1 | 2>([['None', 0], ['Level 1 - Direct', 1], ['Level 2 - GPU', 2]]);
export const TEMPLATE_LIST: readonly ListItem<'swfOnly'>[] = items<'swfOnly'>([
  ['SWF For Pocket PC 2003', null], ['SWF HTTPS', null], ['SWF Only', 'swfOnly'], ['SWF Only - Allow Full Screen', null], ['SWF with AICC Tracking', null],
  ['SWF with FSCommand', null], ['SWF with Named Anchors', null], ['SWF with SCORM 1.2 Tracking', null], ['SWF with SCORM 2004 Tracking', null], ['Image Map', null],
]);
export const DIMENSIONS_LIST: readonly ListItem<HtmlDimensions>[] = items<HtmlDimensions>([['Match Movie', 'match'], ['Pixels', 'pixels'], ['Percent', 'percent']]);
export const QUALITY_LIST: readonly ListItem<HtmlQuality>[] = items<HtmlQuality>([['Low', 'low'], ['Auto Low', 'autolow'], ['Auto High', 'autohigh'], ['Medium', 'medium'], ['High', 'high'], ['Best', 'best']]);
export const WINDOW_MODE_LIST: readonly ListItem<WindowMode>[] = items<WindowMode>([['Window', 'window'], ['Opaque Windowless', 'opaque'], ['Transparent Windowless', 'transparent']]);
export const HTML_ALIGN_LIST: readonly ListItem<HtmlAlign>[] = items<HtmlAlign>([['Default', 'default'], ['Left', 'left'], ['Right', 'right'], ['Top', 'top'], ['Bottom', 'bottom']]);
export const SCALE_LIST: readonly ListItem<HtmlScale>[] = items<HtmlScale>([['Default (Show all)', 'showall'], ['No border', 'noborder'], ['Exact fit', 'exactfit'], ['No scale', 'noscale']]);
export const H_ALIGN_LIST: readonly ListItem<HAlign>[] = items<HAlign>([['Left', 'left'], ['Center', 'center'], ['Right', 'right']]);
export const V_ALIGN_LIST: readonly ListItem<VAlign>[] = items<VAlign>([['Top', 'top'], ['Center', 'center'], ['Bottom', 'bottom']]);

/** As linhas do Formats: rótulo do original, extensão e se o Flush grava (o original e HTML) ou fica inerte. */
export const FORMAT_ROWS: readonly { readonly id: string; readonly label: string; readonly ext: string; readonly active: boolean }[] = [
  { id: 'swf', label: 'Flush (.swf)', ext: 'swf', active: true },
  { id: 'html', label: 'HTML (.html)', ext: 'html', active: true },
  { id: 'gif', label: 'GIF Image (.gif)', ext: 'gif', active: false },
  { id: 'jpeg', label: 'JPEG Image (.jpg)', ext: 'jpg', active: false },
  { id: 'png', label: 'PNG Image (.png)', ext: 'png', active: false },
  { id: 'win', label: 'Windows Projector (.exe)', ext: 'exe', active: false },
  { id: 'mac', label: 'Macintosh Projector', ext: 'app', active: false },
];

export type PublishTab = 'formats' | 'swf' | 'html';
/** O rótulo de cada aba (o id interno é 'swf'). */
export const PUBLISH_TAB_LABELS: Readonly<Record<PublishTab, string>> = { formats: 'Formats', swf: 'Flush', html: 'HTML' };

/** As abas visíveis: Formats sempre; a do formato do programa com Flush (.swf) marcado; HTML com HTML (.html) marcado. */
export function publishTabs(s: PublishSettings): readonly PublishTab[] {
  return ['formats', ...(s.swf ? (['swf'] as const) : []), ...(s.html ? (['html'] as const) : [])];
}

/** Inteiro do campo: texto inválido → `previous`; fora da faixa → o limite (decisão 9). */
export function parsePublishInteger(text: string, min: number, max: number, previous: number): number {
  const t = text.trim();
  if (!/^[+-]?\d+$/.test(t)) return previous;
  return Math.min(max, Math.max(min, Number(t)));
}

/** O nome sem pasta do campo de nome (decisão 10): tira / \ :; vazio → null (o padrão). */
export function publishFileName(text: string): string | null {
  const t = text.replace(/[\\/:]/g, '').trim();
  return t === '' ? null : t;
}

// ---- Nomes e pastas ----

/** O nome do documento sem a extensão ("Untitled-3", "anim"): o documentBaseName da sessão. */
export const docBaseName = documentBaseName;
export const swfFileNameOf = (s: PublishSettings, docName: string): string => s.swfFileName ?? `${docBaseName(docName)}.swf`;
export const htmlFileNameOf = (s: PublishSettings, docName: string): string => s.htmlFileName ?? `${docBaseName(docName)}.html`;

const folderOfPath = (path: string): string => {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  return cut < 0 ? '' : path.slice(0, cut);
};
export const joinPath = (dir: string, name: string): string => {
  if (dir === '') return name;
  const sep = dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`;
};

/** A pasta de saída: a do documento salvo, ou `tempDir` (nunca salvo). */
export function outputFolder(file: { readonly path: string | null }, tempDir: string): string {
  return file.path ? folderOfPath(file.path) : tempDir;
}

/** O nome do documento para os arquivos: o do arquivo salvo, ou "Untitled-N". */
const nameOfFile = (file: DocumentFile): string => docBaseName(file.name);

/** Publish: os caminhos de cada formato marcado (null = não grava). */
export function publishTargets(file: DocumentFile, s: PublishSettings, tempDir: string): { readonly swf: string | null; readonly html: string | null } {
  const dir = outputFolder(file, tempDir);
  return {
    swf: s.swf ? joinPath(dir, swfFileNameOf(s, nameOfFile(file))) : null,
    html: s.html ? joinPath(dir, htmlFileNameOf(s, nameOfFile(file))) : null,
  };
}

/** Test Movie: sempre o SWF (decisão 13), no mesmo lugar do Publish. */
export function testMoviePath(file: DocumentFile, s: PublishSettings, tempDir: string): string {
  return joinPath(outputFolder(file, tempDir), swfFileNameOf(s, nameOfFile(file)));
}

/**
 * Control > Test Scene: `<documento>_<nome>.swf` na pasta do arquivo (nunca salvo: `tempDir`); `name` = o nome da cena, ou do símbolo em edição
 * (testSceneDocument(...).name). Não segue o "o original file" das Publish Settings (o nome é sempre este).
 */
export function testScenePath(file: DocumentFile, name: string, tempDir: string): string {
  return joinPath(outputFolder(file, tempDir), `${nameOfFile(file)}_${name}.swf`);
}

export type MovieFormat = 'swf' | 'gif' | VideoFormat;

/**
 * Export Movie: SWF e GIF com o rótulo do original; MP4 e WebM no lugar do Windows AVI e do QuickTime (o original não os tem; o
 * rótulo segue o molde do AVI). O WAV e as sequências ficam de fora.
 */
export const EXPORT_MOVIE_TYPES: readonly { readonly format: MovieFormat; readonly name: string; readonly extensions: readonly string[] }[] = [
  { format: 'swf', name: 'SWF Movie (*.swf)', extensions: ['swf'] },
  { format: 'mp4', name: 'MP4 Video (*.mp4)', extensions: ['mp4'] },
  { format: 'webm', name: 'WebM Video (*.webm)', extensions: ['webm'] },
  { format: 'gif', name: 'Animated GIF (*.gif)', extensions: ['gif'] },
];

/** Todos os formatos, na ordem da lista (o padrão de `available`). */
export const ALL_MOVIE_FORMATS: readonly MovieFormat[] = EXPORT_MOVIE_TYPES.map((t) => t.format);

/** Os tipos do Export Movie para este documento: numa apresentação, os de vídeo que a máquina codifica e o GIF (sem SWF: quem passa os slides nele é script). */
export function movieFormatsFor(slides: boolean, video: readonly VideoFormat[]): readonly MovieFormat[] {
  return ALL_MOVIE_FORMATS.filter((f) => f === 'gif' || (f === 'swf' ? !slides : video.includes(f)));
}

/** O aviso quando o caminho digitado numa apresentação acaba em .swf (nada é gravado, em vez de virar outro tipo em silêncio); null nos outros. */
export function slidesSwfAlert(path: string): string | null {
  return /\.swf$/i.test(path) ? "A slide presentation can't be exported as a SWF movie. Use File > Export > Export HTML Canvas, or choose MP4, WebM or GIF." : null;
}

/** O lembrado se disponível; senão 'swf' e, sem ele na lista (apresentação), o primeiro que está. */
export function proposedMovieFormat(remembered: MovieFormat, available: readonly MovieFormat[] = ALL_MOVIE_FORMATS): MovieFormat {
  if (available.includes(remembered)) return remembered;
  return available.includes('swf') ? 'swf' : (ALL_MOVIE_FORMATS.find((f) => available.includes(f)) ?? 'swf');
}

/** Os filtros da janela de arquivo: o proposto primeiro (o Electron só seleciona o primeiro), os outros na ordem da lista; os indisponíveis saem. */
export function exportMovieFilters(proposed: MovieFormat, available: readonly MovieFormat[] = ALL_MOVIE_FORMATS): { name: string; extensions: string[] }[] {
  const usable = EXPORT_MOVIE_TYPES.filter((t) => available.includes(t.format));
  const want = proposedMovieFormat(proposed, available);
  const first = usable.find((t) => t.format === want) ?? usable[0]!;
  return [first, ...usable.filter((t) => t !== first)].map((t) => ({ name: t.name, extensions: [...t.extensions] }));
}

/** <documento sem extensão>.<swf|gif|mp4|webm> na pasta `dir` (null = só o nome). */
export function proposedMoviePath(docName: string, dir: string | null, format: MovieFormat = 'swf'): string {
  return joinPath(dir ?? '', `${docBaseName(docName)}.${format}`);
}

/** .swf, .gif, .mp4 e .webm (sem maiúsculas) decidem se disponíveis; outra extensão, nenhuma ou de formato indisponível recebe a de `fallback`. */
export function resolveMoviePath(path: string, fallback: MovieFormat = 'swf', available: readonly MovieFormat[] = ALL_MOVIE_FORMATS): { readonly path: string; readonly format: MovieFormat } {
  const ext = /\.(swf|gif|mp4|webm)$/i.exec(path)?.[1]?.toLowerCase() as MovieFormat | undefined;
  if (ext && available.includes(ext)) return { path, format: ext };
  return { path: `${path}.${fallback}`, format: fallback };
}

/** A janela do Test Movie: canto de cima à esquerda da moldura `outer` centrada na moldura da janela principal (floor). */
export function testMovieBounds(main: { x: number; y: number; width: number; height: number }, outer: { width: number; height: number }): { x: number; y: number } {
  return { x: Math.floor(main.x + (main.width - outer.width) / 2), y: Math.floor(main.y + (main.height - outer.height) / 2) };
}

/** Os rótulos do Properties > PUBLISH ("Flush 10", "ActionScript 3.0"). */
export const playerLabel = (s: PublishSettings): string => PLAYER_LIST.find((i) => i.value === s.player)!.label;
export const scriptLabel = (s: PublishSettings): string => SCRIPT_LIST.find((i) => i.value === s.script)!.label;

// ---- a seção PUBLISH do Properties do documento sem as linhas que o Flush não tem ----

/** O corpo aberto da seção PUBLISH (de hoje): quanto a PROPERTIES sobe com ela recolhida. */
export const PUBLISH_BODY_HEIGHT = 145;

export type PublishRow = 'player' | 'script' | 'class' | 'profile' | 'air';

export interface PublishSectionLayout {
  /** As linhas mostradas, de cima para baixo, com o deslocamento (px, ≤ 0) somado a todas as posições de hoje da linha (texto, campo, botões). */
  readonly rows: readonly { readonly row: PublishRow; readonly dy: number }[];
  /** Os separadores mostrados: o id de layout de hoje (props.sep1…3) e o top novo. */
  readonly seps: readonly { readonly id: string; readonly top: number }[];
  readonly bodyHeight: number;
}

/** O top de hoje de cada linha (a do texto) e de cada separador, de cima para baixo. */
const PUBLISH_ROW_TOPS: readonly { readonly row: PublishRow; readonly top: number }[] = [
  { row: 'player', top: 91 }, { row: 'script', top: 118 }, { row: 'class', top: 146 }, { row: 'profile', top: 176 }, { row: 'air', top: 207 },
];
const PUBLISH_SEP_TOPS: readonly { readonly id: string; readonly top: number }[] = [
  { id: 'props.sep1', top: 136 }, { id: 'props.sep2', top: 167 }, { id: 'props.sep3', top: 196 },
];
/** O trecho vertical que cada linha escondida tira (começa no fim da linha de cima; o separador de dentro do trecho some junto). */
const PUBLISH_CUTS: readonly { readonly row: 'script' | 'class' | 'air'; readonly from: number; readonly to: number }[] = [
  { row: 'script', from: 109, to: 136 }, { row: 'class', from: 136, to: 167 }, { row: 'air', from: 196, to: 228 },
];

/**
 * As posições da seção PUBLISH sem as linhas escondidas (\`doc.script\`, \`doc.class\`, \`doc.air\` de Unavailable.rows): tudo abaixo do trecho
 * escondido sobe o tamanho dele e o separador que cai dentro de um trecho escondido some. Nada escondido: as posições de hoje e corpo 145.
 */
export function publishSectionLayout(rows: ReadonlySet<string>): PublishSectionLayout {
  const cuts = PUBLISH_CUTS.filter((c) => rows.has(`doc.${c.row}`));
  const shift = (top: number): number => 0 - cuts.reduce((sum, c) => (c.to <= top ? sum + (c.to - c.from) : sum), 0);
  return {
    rows: PUBLISH_ROW_TOPS.filter((r) => !cuts.some((c) => c.row === r.row)).map((r) => ({ row: r.row, dy: shift(r.top) })),
    seps: PUBLISH_SEP_TOPS.filter((s) => !cuts.some((c) => s.top >= c.from && s.top < c.to)).map((s) => ({ id: s.id, top: s.top + shift(s.top) })),
    bodyHeight: PUBLISH_BODY_HEIGHT + shift(228),
  };
}

// ---- a janela Publish Settings sem o que o Flush não tem ----

export type ProfileButtonId = 'importExport' | 'new' | 'duplicate' | 'properties' | 'delete';
/** Os botões do perfil na ordem do original, com a dica (nome do comando); sempre desabilitados: o Flush não tem perfis. */
export const PROFILE_BUTTONS: readonly { readonly id: ProfileButtonId; readonly title: string }[] = [
  { id: 'importExport', title: 'Import/Export Profile' },
  { id: 'new', title: 'New Profile' },
  { id: 'duplicate', title: 'Duplicate Profile' },
  { id: 'properties', title: 'Profile Properties' },
  { id: 'delete', title: 'Delete Profile' },
];

export interface PublishDialogView {
  /** O Player: com publish.disabledPlayers só os itens que gravam (Flush 6 a 10); senão PLAYER_LIST (mesma identidade), os outros desabilitados. */
  readonly players: readonly ListItem<PlayerVersion>[];
  /** 'hidden' = a linha Script não existe (o valor fica no documento); 'disabled' = aparece com o valor do documento, sem escolha. */
  readonly script: 'hidden' | 'disabled';
  /** Os botões mostrados, na ordem; vazio = a linha só com Current profile. */
  readonly profileButtons: readonly ProfileButtonId[];
}

const WRITABLE_PLAYERS: readonly ListItem<PlayerVersion>[] = PLAYER_LIST.filter((i) => i.value !== null);

/**
 * O que a janela Publish Settings mostra, com as linhas escondidas (`publish.disabledPlayers`, `publish.script`, `publish.profileButtons` de
 * Unavailable.rows) como parâmetro, como publishSectionLayout. Só a lista e a presença mudam: o valor do documento (`player`, `script`) nunca é tocado
 * (o Player do documento só guarda 6 a 10, que a lista filtrada sempre traz; o ActionScript escondido continua gravado e é o que o Var lê).
 */
export function publishDialogView(rows: ReadonlySet<string>): PublishDialogView {
  return {
    players: rows.has('publish.disabledPlayers') ? WRITABLE_PLAYERS : PLAYER_LIST,
    script: rows.has('publish.script') ? 'hidden' : 'disabled',
    profileButtons: rows.has('publish.profileButtons') ? [] : PROFILE_BUTTONS.map((b) => b.id),
  };
}
