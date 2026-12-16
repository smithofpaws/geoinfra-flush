import { HIDE_UNAVAILABLE_LABEL, STROKE_HINTING_LABEL, THEME_SWITCHER_LABEL } from './extraOptions';
import { describe, expect, it } from 'vitest';
import { FACTORY_THEME } from './uiTheme';
import {
  FACTORY_MCP_OPTIONS,
  FACTORY_AUTO_RECOVERY,
  FACTORY_UPDATE_OPTIONS,
  parseUpdateOptions,
  updateCheckOf,
  autoRecoveryOf,
  parseAutoRecoveryOptions,
  parseMcpOptions,
  FACTORY_EXTRA_PREFS,
  firstExistingDir,
  folderPathEnabled,
  folderStartDirs,
  extraOption,
  hatchOn,
  parseFolderPref,
  parseExtraPrefs,
  type ExtraPrefs,
} from './extraOptions';

describe('opções do Flush', () => {
  it('fábrica: caixa marcada e as duas pastas em Last used folder', () => {
    expect(FACTORY_EXTRA_PREFS.enabled).toBe(true);
    expect(FACTORY_EXTRA_PREFS.options.openFolder).toEqual({ mode: 'last', dir: '' });
    expect(FACTORY_EXTRA_PREFS.options.exportFolder).toEqual({ mode: 'last', dir: '' });
  });

  it('extraOption: o valor com a caixa marcada, null desmarcada', () => {
    expect(extraOption(FACTORY_EXTRA_PREFS, 'openFolder')).toEqual({ mode: 'last', dir: '' });
    expect(extraOption({ ...FACTORY_EXTRA_PREFS, enabled: false }, 'openFolder')).toBeNull();
    expect(extraOption({ ...FACTORY_EXTRA_PREFS, enabled: false }, 'exportFolder')).toBeNull();
  });

  it('desmarcar e marcar de novo devolve cada opção como estava (pasta fixa preservada)', () => {
    const on: ExtraPrefs = { enabled: true, options: { ...FACTORY_EXTRA_PREFS.options, openFolder: { mode: 'fixed', dir: 'C:/a' } } };
    const off = { ...on, enabled: false };
    expect(off.options).toBe(on.options);
    expect(extraOption({ ...off, enabled: true }, 'openFolder')).toEqual({ mode: 'fixed', dir: 'C:/a' });
  });

  it('parseExtraPrefs: ausente, inválido ou campo errado volta à fábrica, campo a campo', () => {
    expect(parseExtraPrefs(undefined)).toEqual(FACTORY_EXTRA_PREFS);
    expect(parseExtraPrefs(42)).toEqual(FACTORY_EXTRA_PREFS);
    expect(parseExtraPrefs({ enabled: 'sim' })).toEqual(FACTORY_EXTRA_PREFS);
    const p = parseExtraPrefs({ enabled: false, options: { openFolder: { mode: 'fixed', dir: 'D:/x' }, exportFolder: { mode: 'zzz', dir: 3 } } });
    expect(p.enabled).toBe(false);
    expect(p.options.openFolder).toEqual({ mode: 'fixed', dir: 'D:/x' });
    expect(p.options.exportFolder).toEqual({ mode: 'last', dir: '' });
  });

  it('parseFolderPref recusa modo ou dir de outro tipo', () => {
    expect(parseFolderPref(null)).toBeNull();
    expect(parseFolderPref(undefined)).toBeNull();
    expect(parseFolderPref({ mode: 'x', dir: '' })).toBeNull();
    expect(parseFolderPref({ mode: 'fixed', dir: 5 })).toBeNull();
    expect(parseFolderPref({ mode: 'fixed', dir: 'C:/a' })).toEqual({ mode: 'fixed', dir: 'C:/a' });
  });

  it('folderPathEnabled: só com Always this folder', () => {
    expect(folderPathEnabled({ mode: 'fixed', dir: '' })).toBe(true);
    expect(folderPathEnabled({ mode: 'last', dir: 'C:/a' })).toBe(false);
  });

  it('folderStartDirs: null desligada; last; fixed com dir antes da última sem repetir; fixed sem dir = last', () => {
    expect(folderStartDirs(null, 'C:/l')).toBeNull();
    expect(folderStartDirs({ mode: 'last', dir: 'C:/f' }, 'C:/l')).toEqual(['C:/l']);
    expect(folderStartDirs({ mode: 'last', dir: '' }, null)).toEqual([]);
    expect(folderStartDirs({ mode: 'fixed', dir: 'C:/f' }, 'C:/l')).toEqual(['C:/f', 'C:/l']);
    expect(folderStartDirs({ mode: 'fixed', dir: 'C:/f' }, 'C:/f')).toEqual(['C:/f']);
    expect(folderStartDirs({ mode: 'fixed', dir: 'C:/f' }, null)).toEqual(['C:/f']);
    expect(folderStartDirs({ mode: 'fixed', dir: '' }, 'C:/l')).toEqual(['C:/l']);
  });

  it('firstExistingDir: a fixa que sumiu cai na lembrada; nenhuma existe = Documentos', () => {
    const exists = (d: string): boolean => d === 'C:/l';
    expect(firstExistingDir(['C:/f', 'C:/l'], exists, 'C:/doc')).toBe('C:/l');
    expect(firstExistingDir(['C:/f'], exists, 'C:/doc')).toBe('C:/doc');
    expect(firstExistingDir([], exists, 'C:/doc')).toBe('C:/doc');
  });
});

describe('opções do Flush: MCP', () => {
  it('mcp de fábrica ligado na 7450; arquivo antigo e campo inválido voltam à fábrica', () => {
    expect(FACTORY_MCP_OPTIONS).toEqual({ enabled: true, port: 7450 });
    expect(FACTORY_EXTRA_PREFS.options.mcp).toEqual({ enabled: true, port: 7450 });
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.mcp).toEqual(FACTORY_MCP_OPTIONS);
    expect(parseExtraPrefs({ options: { mcp: { enabled: false, port: 7460 } } }).options.mcp).toEqual({ enabled: false, port: 7460 });
    for (const bad of [{ enabled: true, port: 80 }, { enabled: true, port: 70000 }, { enabled: true, port: 7450.5 }, { enabled: 'x', port: 7450 }, { port: 7450 }, 5, null]) {
      expect(parseMcpOptions(bad)).toBeNull();
      expect(parseExtraPrefs({ options: { mcp: bad } }).options.mcp).toEqual(FACTORY_MCP_OPTIONS);
    }
  });

  it('fábrica: Auto-Recovery ligado com 1 minuto; preferências antigas sem o campo e valor inválido voltam à fábrica', () => {
    expect(FACTORY_EXTRA_PREFS.options.autoRecovery).toEqual({ enabled: true, minutes: 1 });
    expect(FACTORY_AUTO_RECOVERY).toEqual({ enabled: true, minutes: 1 });
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.autoRecovery).toEqual(FACTORY_AUTO_RECOVERY);
    expect(parseExtraPrefs({ options: { autoRecovery: { enabled: false, minutes: 15 } } }).options.autoRecovery).toEqual({ enabled: false, minutes: 15 });
    for (const bad of [null, 3, [], {}, { enabled: 'x', minutes: 1 }, { enabled: true, minutes: 0 }, { enabled: true, minutes: 121 }, { enabled: true, minutes: 1.5 }, { enabled: true, minutes: '5' }]) {
      expect(parseAutoRecoveryOptions(bad)).toBeNull();
      expect(parseExtraPrefs({ options: { autoRecovery: bad } }).options.autoRecovery).toEqual(FACTORY_AUTO_RECOVERY);
    }
    expect(parseAutoRecoveryOptions({ enabled: true, minutes: 120 })).toEqual({ enabled: true, minutes: 120 });
  });

  it('autoRecoveryOf vale com Enable Flush specific options desmarcada (extraOption daria null)', () => {
    const off: ExtraPrefs = { ...FACTORY_EXTRA_PREFS, enabled: false, options: { ...FACTORY_EXTRA_PREFS.options, autoRecovery: { enabled: true, minutes: 4 } } };
    expect(extraOption(off, 'autoRecovery')).toBeNull();
    expect(autoRecoveryOf(off)).toEqual({ enabled: true, minutes: 4 });
    expect(autoRecoveryOf(FACTORY_EXTRA_PREFS)).toEqual({ enabled: true, minutes: 1 });
  });
});

describe('opções do Flush: Theme', () => {
  it('parseExtraPrefs: theme válido fica; inválido ou ausente volta a dark, campo a campo', () => {
    expect(FACTORY_THEME).toBe('dark');
    expect(FACTORY_EXTRA_PREFS.options.theme).toBe('dark');
    // arquivo antigo, sem o campo
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.theme).toBe('dark');
    expect(parseExtraPrefs(undefined).options.theme).toBe('dark');
    for (const ok of ['dark', 'light', 'system'] as const) expect(parseExtraPrefs({ options: { theme: ok } }).options.theme).toBe(ok);
    for (const bad of ['claro', 'Light', '', 3, null, true, {}, []]) expect(parseExtraPrefs({ options: { theme: bad } }).options.theme).toBe('dark');
    // campo a campo: um tema inválido não leva as outras opções junto
    const p = parseExtraPrefs({ enabled: false, options: { theme: 'x', mcp: { enabled: false, port: 7461 }, openFolder: { mode: 'fixed', dir: 'C:/a' } } });
    expect(p.enabled).toBe(false);
    expect(p.options.theme).toBe('dark');
    expect(p.options.mcp).toEqual({ enabled: false, port: 7461 });
    expect(p.options.openFolder).toEqual({ mode: 'fixed', dir: 'C:/a' });
  });
});

describe('opções do Flush: Interface scale', () => {
  it('ausente ou inválido volta a 100; válido é lido', () => {
    expect(FACTORY_EXTRA_PREFS.options.interfaceScale).toBe(100);
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.interfaceScale).toBe(100);
    expect(parseExtraPrefs(undefined).options.interfaceScale).toBe(100);
    for (const ok of [75, 100, 125, 150, 175, 200]) expect(parseExtraPrefs({ options: { interfaceScale: ok } }).options.interfaceScale).toBe(ok);
    for (const bad of ['200', 110, 0, NaN, null, true, {}, []]) expect(parseExtraPrefs({ options: { interfaceScale: bad } }).options.interfaceScale).toBe(100);
    const p = parseExtraPrefs({ options: { interfaceScale: 3, mcp: { enabled: false, port: 7461 } } });
    expect(p.options.interfaceScale).toBe(100);
    expect(p.options.mcp).toEqual({ enabled: false, port: 7461 });
  });

  it('gravar e ler devolve a escala', () => {
    const p = { ...FACTORY_EXTRA_PREFS, options: { ...FACTORY_EXTRA_PREFS.options, interfaceScale: 175 as const } };
    expect(parseExtraPrefs(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
});

describe('Atualização automática (categoria Flush)', () => {
  it('updates.checkAutomatically ligada de fábrica; preferências antigas sem o campo = ligada; inválido volta à fábrica; vale com a caixa do Flush desmarcada', () => {
    expect(FACTORY_UPDATE_OPTIONS).toEqual({ checkAutomatically: true });
    expect(FACTORY_EXTRA_PREFS.options.updates).toEqual({ checkAutomatically: true });
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.updates).toEqual(FACTORY_UPDATE_OPTIONS);
    expect(parseExtraPrefs({ options: { updates: { checkAutomatically: false } } }).options.updates).toEqual({ checkAutomatically: false });
    for (const bad of [null, 'x', 1, [], {}, { checkAutomatically: 'sim' }, { checkAutomatically: 1 }]) {
      expect(parseExtraPrefs({ options: { updates: bad } }).options.updates, JSON.stringify(bad)).toEqual(FACTORY_UPDATE_OPTIONS);
    }
    expect(parseUpdateOptions({ checkAutomatically: false })).toEqual({ checkAutomatically: false });
    expect(parseUpdateOptions(undefined)).toBeNull();
    const off: ExtraPrefs = { ...FACTORY_EXTRA_PREFS, enabled: false, options: { ...FACTORY_EXTRA_PREFS.options, updates: { checkAutomatically: false } } };
    expect(updateCheckOf(off)).toBe(false);
    expect(updateCheckOf({ ...off, options: { ...off.options, updates: { checkAutomatically: true } } })).toBe(true);
    expect(updateCheckOf(FACTORY_EXTRA_PREFS)).toBe(true);
  });
});

describe('Ocultar o que o Flush não tem (categoria Flush)', () => {
  it('hideUnavailable: fábrica true; preferência antiga sem o campo e valor de outro tipo → true; false gravado fica false', () => {
    expect(FACTORY_EXTRA_PREFS.options.hideUnavailable).toBe(true);
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.hideUnavailable).toBe(true);
    expect(parseExtraPrefs(undefined).options.hideUnavailable).toBe(true);
    for (const bad of ['no', 0, null, {}, []]) expect(parseExtraPrefs({ options: { hideUnavailable: bad } }).options.hideUnavailable, JSON.stringify(bad)).toBe(true);
    expect(parseExtraPrefs({ options: { hideUnavailable: false } }).options.hideUnavailable).toBe(false);
    expect(HIDE_UNAVAILABLE_LABEL).toBe('Hide features unavailable in Flush');
  });
});

describe('Seletor de tema na barra (categoria Flush)', () => {
  it('themeSwitcher: fábrica true; preferência antiga sem o campo e valor de outro tipo → true; false gravado fica false', () => {
    expect(FACTORY_EXTRA_PREFS.options.themeSwitcher).toBe(true);
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.themeSwitcher).toBe(true);
    expect(parseExtraPrefs(undefined).options.themeSwitcher).toBe(true);
    for (const bad of ['no', 0, null, {}, []]) expect(parseExtraPrefs({ options: { themeSwitcher: bad } }).options.themeSwitcher, JSON.stringify(bad)).toBe(true);
    expect(parseExtraPrefs({ options: { themeSwitcher: false } }).options.themeSwitcher).toBe(false);
    expect(parseExtraPrefs({ options: { themeSwitcher: true } }).options.themeSwitcher).toBe(true);
  });

  it('rótulo da caixa do seletor de tema', () => {
    expect(THEME_SWITCHER_LABEL).toBe('Show theme switcher in the application bar');
  });
});

describe('Hinting padrão do traço (categoria Flush)', () => {
  it('strokeHinting: fábrica true; preferência antiga sem o campo e valor de outro tipo → true; false gravado fica false', () => {
    expect(FACTORY_EXTRA_PREFS.options.strokeHinting).toBe(true);
    expect(parseExtraPrefs({ enabled: true, options: {} }).options.strokeHinting).toBe(true);
    expect(parseExtraPrefs(undefined).options.strokeHinting).toBe(true);
    for (const bad of ['no', 0, null, {}, []]) expect(parseExtraPrefs({ options: { strokeHinting: bad } }).options.strokeHinting, JSON.stringify(bad)).toBe(true);
    expect(parseExtraPrefs({ options: { strokeHinting: false } }).options.strokeHinting).toBe(false);
    expect(parseExtraPrefs({ options: { strokeHinting: true } }).options.strokeHinting).toBe(true);
  });

  it('rótulo da caixa do Hinting padrão', () => {
    expect(STROKE_HINTING_LABEL).toBe('Stroke hinting on by default');
  });
});

describe('Hatch (categoria Flush)', () => {
  it('hatchOn segue a caixa das opções do Flush', () => {
    expect(hatchOn(FACTORY_EXTRA_PREFS)).toBe(true);
    expect(hatchOn({ ...FACTORY_EXTRA_PREFS, enabled: false })).toBe(false);
    // Os valores guardados não mudam a resposta: só a caixa decide.
    expect(hatchOn({ enabled: true, options: { ...FACTORY_EXTRA_PREFS.options, hideUnavailable: false } })).toBe(true);
  });
});
