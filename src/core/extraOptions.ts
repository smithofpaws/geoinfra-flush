// Opções do Flush: as funções que o original não tem, ligadas pela caixa "Enable Flush specific options" das Preferences.
// Regra pura: a existência da pasta entra como parâmetro (o main tem o sistema de arquivos). Desmarcada a caixa, a opção efetiva é null e o
// programa age como o original; os valores ficam guardados.
import { AUTO_RECOVERY_MINUTES } from './autoRecovery';
import { FACTORY_INTERFACE_SCALE, parseInterfaceScale, type InterfaceScale } from './interfaceScale';
import { FACTORY_THEME, parseThemePref, type ThemePref } from './uiTheme';
import { APP_NAME } from './packaging';

/** De onde a janela de arquivo parte: a última pasta usada por ela ou uma pasta fixa. */
export type FolderMode = 'last' | 'fixed';

export interface FolderPref {
  readonly mode: FolderMode;
  /** A pasta fixa ('' = nenhuma escolhida ainda; com 'fixed' vale como 'last'). Guardada também com 'last' (trocar o rádio não apaga). */
  readonly dir: string;
}

/** O servidor MCP (categoria Flush). */
export interface McpOptions {
  /** "Enable MCP server". */
  readonly enabled: boolean;
  /** Inteiro de 1024 a 65535. */
  readonly port: number;
}
export const FACTORY_MCP_OPTIONS: McpOptions = { enabled: true, port: 7450 };

/** Auto-Recovery (categoria Flush). Vale com a caixa "Enable Flush specific options" desmarcada: é proteção. */
export interface AutoRecoveryOptions {
  readonly enabled: boolean;
  /** Inteiro de AUTO_RECOVERY_MINUTES.min a .max. */
  readonly minutes: number;
}
export const FACTORY_AUTO_RECOVERY: AutoRecoveryOptions = { enabled: true, minutes: 1 };

/** Preferences > Flush > "Check for updates automatically". Vale com a caixa "Enable Flush specific options" desmarcada: é proteção do programa. */
export interface UpdateOptions {
  readonly checkAutomatically: boolean;
}
export const FACTORY_UPDATE_OPTIONS: UpdateOptions = { checkAutomatically: true };

/** As funções que o original não tem. futuros acrescentam campos aqui, ligados de fábrica. */
export interface ExtraOptions {
  readonly openFolder: FolderPref;
  readonly exportFolder: FolderPref;
  readonly mcp: McpOptions;
  readonly autoRecovery: AutoRecoveryOptions;
  /** Preferences > Flush > Theme. Só vale com a caixa marcada (themePrefOf, em preferences.ts). */
  readonly theme: ThemePref;
  /** Preferences > Flush > Interface scale. Só vale com a caixa marcada (interfaceScaleOf, em preferences.ts). */
  readonly interfaceScale: InterfaceScale;
  /** A conferência automática de versão nova (updateCheckOf). */
  readonly updates: UpdateOptions;
  /** Preferences > Flush > "Hide features unavailable in Flush". Só vale com a caixa marcada (hideUnavailableOf, em preferences.ts). */
  readonly hideUnavailable: boolean;
  /** Preferences > Flush > "Show theme switcher in the application bar". Só vale com a caixa marcada (themeSwitcherOf, em preferences.ts). */
  readonly themeSwitcher: boolean;
  /** Preferences > Flush > "Stroke hinting on by default". Só vale com a caixa marcada (strokeHintingOf, em preferences.ts). */
  readonly strokeHinting: boolean;
}

export type ExtraOptionKey = keyof ExtraOptions;

export interface ExtraPrefs {
  /** A caixa "Enable Flush specific options". */
  readonly enabled: boolean;
  /** Os valores de cada função; guardados com a caixa desmarcada. */
  readonly options: ExtraOptions;
}

/** Tudo ligado: a caixa marcada e as duas pastas em "Last used folder" com dir ''. */
export const FACTORY_EXTRA_PREFS: ExtraPrefs = {
  enabled: true,
  options: { openFolder: { mode: 'last', dir: '' }, exportFolder: { mode: 'last', dir: '' }, mcp: FACTORY_MCP_OPTIONS, autoRecovery: FACTORY_AUTO_RECOVERY, theme: FACTORY_THEME, interfaceScale: FACTORY_INTERFACE_SCALE, updates: FACTORY_UPDATE_OPTIONS, hideUnavailable: true, themeSwitcher: true, strokeHinting: true },
};

export const EXTRA_ENABLE_LABEL = `Enable ${APP_NAME} specific options`;
/** O rótulo da caixa que esconde da interface o que o programa não tem. */
export const HIDE_UNAVAILABLE_LABEL = `Hide features unavailable in ${APP_NAME}`;
/** O rótulo da caixa que mostra na barra do aplicativo o seletor de tema. */
export const THEME_SWITCHER_LABEL = 'Show theme switcher in the application bar';
/** O rótulo da caixa que liga o Hinting no traço novo (o original nasce sem). */
export const STROKE_HINTING_LABEL = 'Stroke hinting on by default';
export const FOLDER_MODE_LABELS: Readonly<Record<FolderMode, string>> = { last: 'Last used folder', fixed: 'Always this folder' };
/** As linhas da página Flush, de cima para baixo (o PreferencesDialog só as percorre). */
export const EXTRA_FOLDER_ROWS: readonly { readonly key: 'openFolder' | 'exportFolder'; readonly label: string }[] = [
  { key: 'openFolder', label: 'Open:' },
  { key: 'exportFolder', label: 'Export:' },
];

/** A função efetiva: o valor da opção com a caixa marcada; null com ela desmarcada (o programa age como o original). */
export function extraOption<K extends ExtraOptionKey>(p: ExtraPrefs, key: K): ExtraOptions[K] | null {
  return p.enabled ? p.options[key] : null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Um FolderPref válido, ou null (null, ausente ou inválido). */
export function parseFolderPref(v: unknown): FolderPref | null {
  if (!isObject(v)) return null;
  if ((v.mode !== 'last' && v.mode !== 'fixed') || typeof v.dir !== 'string') return null;
  return { mode: v.mode, dir: v.dir };
}

/** Um McpOptions válido (`enabled` boolean, `port` inteiro de 1024 a 65535), ou null. */
export function parseMcpOptions(v: unknown): McpOptions | null {
  if (!isObject(v)) return null;
  if (typeof v.enabled !== 'boolean' || typeof v.port !== 'number' || !Number.isInteger(v.port) || v.port < 1024 || v.port > 65535) return null;
  return { enabled: v.enabled, port: v.port };
}

/** Um AutoRecoveryOptions válido (`enabled` boolean, `minutes` inteiro na faixa), ou null. */
export function parseAutoRecoveryOptions(v: unknown): AutoRecoveryOptions | null {
  if (!isObject(v)) return null;
  const m = v.minutes;
  if (typeof v.enabled !== 'boolean' || typeof m !== 'number' || !Number.isInteger(m) || m < AUTO_RECOVERY_MINUTES.min || m > AUTO_RECOVERY_MINUTES.max) return null;
  return { enabled: v.enabled, minutes: m };
}

/** Um UpdateOptions válido (`checkAutomatically` boolean), ou null. */
export function parseUpdateOptions(v: unknown): UpdateOptions | null {
  if (!isObject(v) || typeof v.checkAutomatically !== 'boolean') return null;
  return { checkAutomatically: v.checkAutomatically };
}

/** O valor guardado, com a caixa "Enable Flush specific options" marcada ou não (como autoRecoveryOf: é proteção do programa). */
export const updateCheckOf = (p: ExtraPrefs): boolean => p.options.updates.checkAutomatically;

/** Hatch (F8, Type do Color, Eyedropper, barra) só com "Enable Flush specific options" marcada; o documento que já tem hachura desenha sempre. */
export const hatchOn = (p: ExtraPrefs): boolean => p.enabled;

/** A opção efetiva do Auto-Recovery: sempre o valor guardado, com a caixa do Flush marcada ou não (é proteção, não função extra). */
export const autoRecoveryOf = (p: ExtraPrefs): AutoRecoveryOptions => p.options.autoRecovery;

/** Campo a campo; ausente ou inválido volta à fábrica (preferências antigas sem o campo = tudo ligado). Nunca lança. */
export function parseExtraPrefs(v: unknown): ExtraPrefs {
  const f = FACTORY_EXTRA_PREFS;
  if (!isObject(v)) return f;
  const o = isObject(v.options) ? v.options : {};
  return {
    enabled: typeof v.enabled === 'boolean' ? v.enabled : f.enabled,
    options: {
      openFolder: parseFolderPref(o.openFolder) ?? f.options.openFolder,
      exportFolder: parseFolderPref(o.exportFolder) ?? f.options.exportFolder,
      mcp: parseMcpOptions(o.mcp) ?? f.options.mcp,
      autoRecovery: parseAutoRecoveryOptions(o.autoRecovery) ?? f.options.autoRecovery,
      theme: parseThemePref(o.theme) ?? f.options.theme,
      interfaceScale: parseInterfaceScale(o.interfaceScale) ?? f.options.interfaceScale,
      updates: parseUpdateOptions(o.updates) ?? f.options.updates,
      hideUnavailable: typeof o.hideUnavailable === 'boolean' ? o.hideUnavailable : f.options.hideUnavailable,
      themeSwitcher: typeof o.themeSwitcher === 'boolean' ? o.themeSwitcher : f.options.themeSwitcher,
      strokeHinting: typeof o.strokeHinting === 'boolean' ? o.strokeHinting : f.options.strokeHinting,
    },
  };
}

/** Campo e Browse... habilitados só com "Always this folder". */
export const folderPathEnabled = (f: FolderPref): boolean => f.mode === 'fixed';

/**
 * As pastas em que a janela tenta abrir, na ordem: null = o sistema escolhe (opção desligada); 'last' → [last]; 'fixed' com dir →
 * [dir, last] (sem repetir); 'fixed' sem dir = como 'last'. `last` null fica de fora; lista vazia = Documentos.
 */
export function folderStartDirs(folder: FolderPref | null, last: string | null): readonly string[] | null {
  if (folder === null) return null;
  const out: string[] = [];
  if (folder.mode === 'fixed' && folder.dir !== '') out.push(folder.dir);
  if (last !== null && last !== '' && !out.includes(last)) out.push(last);
  return out;
}

/** A primeira pasta de `dirs` que existe (`exists` vem do main), senão `fallback` (Documentos). */
export function firstExistingDir(dirs: readonly string[], exists: (dir: string) => boolean, fallback: string): string {
  return dirs.find((d) => exists(d)) ?? fallback;
}
