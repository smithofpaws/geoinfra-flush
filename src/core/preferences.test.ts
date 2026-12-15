import { describe, expect, it } from 'vitest';
import { MCP_PORT_ALERT } from './mcp/settings';
import { AUTO_RECOVERY_ALERT } from './autoRecovery';
import { createDocument } from './document';
import { serializeDocument } from './nfl';
import { FACTORY_THEME, THEME_PREFS } from './uiTheme';
import type { InterfaceScale } from './interfaceScale';
import { DEFAULT_WORKSPACE_LAYOUT, writeLayout } from './workspaceLayout';
import {
  THEME_CAPTION,
  THEME_LABELS,
  effectiveTheme,
  runThemePref,
  setExtraTheme,
  setExtraInterfaceScale,
  interfaceScaleOf,
  interfaceScaleChange,
  runInterfaceScale,
  themePrefOf,
  FACTORY_PREFERENCES,
  PREFS_ALERTS,
  PREF_CATEGORIES,
  PREF_PAGES,
  UNDO_LEVELS_RANGE,
  checkUndoLevels,
  clickAddsToSelection,
  confirmPrefsDialog,
  openPrefsDialog,
  parsePreferences,
  prefControlEnabled,
  prefControlValue,
  prefListItems,
  rememberToolOrientation,
  setOnLaunch,
  setPrefFontMappingDefault,
  startOrientationOf,
  selectPrefsPage,
  prefCategoriesFor,
  setExtrasEnabled,
  setExtraFolderDir,
  setExtraFolderMode,
  serializePreferences,
  setPrefControl,
  setUndoText,
  setMcpEnabled,
  setMcpPortText,
  setAutoRecoveryEnabled,
  setAutoRecoveryText,
  setUpdateCheck,
  type Preferences,
} from './preferences';
import type { FontFaceInfo } from './text/sfnt';

/** Congela o objeto inteiro: qualquer escrita nele passa a lançar. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

const changed: Preferences = {
  ...FACTORY_PREFERENCES,
  undoLevels: 50,
  shiftSelect: false,
  highlight: { ...FACTORY_PREFERENCES.highlight, groups: '#ff0000' },
  pen: { showPenPreview: false, showSolidPoints: true, showPreciseCursors: true },
  drawing: { ...FACTORY_PREFERENCES.drawing, connectLines: 'canBeDistant' },
};

describe('Preferences: o arquivo', () => {
  it('parsePreferences: null, JSON inválido, versão antiga ou mais nova = fábrica; campo inválido volta sozinho; ida e volta com serializePreferences', () => {
    expect(parsePreferences(null)).toBe(FACTORY_PREFERENCES);
    expect(parsePreferences('{ não é json')).toBe(FACTORY_PREFERENCES);
    expect(parsePreferences('[1,2]')).toBe(FACTORY_PREFERENCES);
    expect(parsePreferences(JSON.stringify({ ...JSON.parse(serializePreferences(changed)), version: 0 }))).toBe(FACTORY_PREFERENCES);
    // Gravado por uma versão mais nova do Flush: lido como fábrica.
    expect(parsePreferences(JSON.stringify({ ...JSON.parse(serializePreferences(changed)), version: 2 }))).toBe(FACTORY_PREFERENCES);

    // Ida e volta: o texto traz version 1, 2 espaços e \n no fim.
    const text = serializePreferences(changed);
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text).version).toBe(1);
    expect(text).toContain('\n  "undoLevels": 50');
    expect(parsePreferences(text)).toEqual(changed);
    expect(parsePreferences(serializePreferences(FACTORY_PREFERENCES))).toEqual(FACTORY_PREFERENCES);

    // Cada campo inválido volta sozinho ao de fábrica; os válidos ficam.
    const bad = parsePreferences(
      JSON.stringify({
        version: 1,
        undoLevels: 999,
        shiftSelect: 'sim',
        showTooltips: false,
        highlight: { groups: 'vermelho', symbols: '#0000FF' },
        pen: { showSolidPoints: 1, showPreciseCursors: true },
        drawing: { connectLines: 'longe', clickAccuracy: 'tolerant' },
      }),
    );
    expect(bad.undoLevels).toBe(100);
    expect(bad.shiftSelect).toBe(true);
    expect(bad.showTooltips).toBe(false);
    expect(bad.highlight.groups).toBe('#1cbbb4');
    expect(bad.highlight.symbols).toBe('#0000ff');
    expect(bad.pen).toEqual({ showPenPreview: true, showSolidPoints: false, showPreciseCursors: true });
    expect(bad.drawing.connectLines).toBe('normal');
    expect(bad.drawing.clickAccuracy).toBe('tolerant');
    // Decimal, texto ou fora da faixa no Undo levels do arquivo também voltam à fábrica.
    expect(parsePreferences('{"version":1,"undoLevels":5.5}').undoLevels).toBe(100);
    expect(parsePreferences('{"version":1,"undoLevels":"50"}').undoLevels).toBe(100);
    expect(parsePreferences('{"version":1,"undoLevels":1}').undoLevels).toBe(100);
  });

  it('a fábrica do Flush: a do original, com Show pen preview marcada', () => {
    expect(FACTORY_PREFERENCES.undoLevels).toBe(100);
    expect(FACTORY_PREFERENCES.pen).toEqual({ showPenPreview: true, showSolidPoints: false, showPreciseCursors: false });
    expect(FACTORY_PREFERENCES.autoCollapseIconPanels).toBe(true);
    expect(FACTORY_PREFERENCES.openTestMovieInTabs).toBe(false);
  });
});

describe('Preferences: a janela', () => {
  it('openPrefsDialog mostra o estado verdadeiro das caixas da Pen (o defeito do original não é reproduzido) e abre sempre em General', () => {
    const d = openPrefsDialog(changed);
    expect(d.page).toBe('general');
    expect(d.draft).toBe(changed);
    expect(d.draft.pen).toEqual({ showPenPreview: false, showSolidPoints: true, showPreciseCursors: true });
    expect(d.undoText).toBe('50');
    // As três caixas da página Drawing mostram o que está ligado.
    const shown = PREF_PAGES.drawing.filter((c) => c.id.startsWith('pen.')).map((c) => prefControlValue(d.draft, c));
    expect(shown).toEqual([false, true, true]);
    // Depois de visitar outra página, a janela nova abre em General de novo.
    expect(selectPrefsPage(d, 'drawing').page).toBe('drawing');
    expect(openPrefsDialog(selectPrefsPage(d, 'drawing').draft).page).toBe('general');
  });

  it('as categorias: nove, General primeiro, e só Reset to Defaults em ActionScript e Auto Format', () => {
    expect(PREF_CATEGORIES.map((c) => c.id)).toEqual(['general', 'actionscript', 'autoFormat', 'clipboard', 'drawing', 'text', 'warnings', 'psd', 'ai']);
    expect(PREF_CATEGORIES.filter((c) => c.resetToDefaults).map((c) => c.id)).toEqual(['actionscript', 'autoFormat']);
    for (const c of PREF_CATEGORIES) expect(PREF_PAGES[c.id].length).toBeGreaterThan(0);
  });

  it('setPrefControl muda caixa, amostra e lista habilitadas, e ignora controle desabilitado ou desconhecido', () => {
    const d = openPrefsDialog(FACTORY_PREFERENCES);
    expect(setPrefControl(d, 'shiftSelect', false).draft.shiftSelect).toBe(false);
    expect(setPrefControl(d, 'pen.showSolidPoints', true).draft.pen).toEqual({ ...FACTORY_PREFERENCES.pen, showSolidPoints: true });
    expect(setPrefControl(d, 'highlight.groups', '#FF0000').draft.highlight.groups).toBe('#ff0000');
    expect(setPrefControl(d, 'drawing.connectLines', 'mustBeClose').draft.drawing.connectLines).toBe('mustBeClose');
    // Também pelo texto do item.
    expect(setPrefControl(d, 'drawing.smoothCurves', 'Rough').draft.drawing.smoothCurves).toBe('rough');
    // Não mexe no que já tinha, nem na entrada.
    const next = setPrefControl(d, 'useLayerColor', true);
    expect(next.draft.shiftSelect).toBe(true);
    expect(d.draft.useLayerColor).toBe(false);

    // Desabilitados (fora do escopo) e desconhecidos: o clique não muda nada, nem o botão.
    for (const id of ['show3dAxes', 'namedAnchor', 'versionCue', 'postScript', 'undoKind', 'highlight.drawingPrimitives', 'autoSetTransformationPoint', 'warn.symbolConversion', 'clipboard.smooth', 'as.codeHints', 'nao.existe', 'undoLevels']) {
      expect(setPrefControl(d, id, true), id).toBe(d);
    }
    // Valor de outro tipo, amostra inválida e item que não existe.
    expect(setPrefControl(d, 'shiftSelect', 'x')).toBe(d);
    expect(setPrefControl(d, 'highlight.groups', 'vermelho')).toBe(d);
    expect(setPrefControl(d, 'drawing.connectLines', 'longe')).toBe(d);
  });

  it('confirmPrefsDialog: o OK lê o rascunho de todas as páginas e o Undo levels; o aviso não fecha a janela nem muda nada', () => {
    let d = openPrefsDialog(FACTORY_PREFERENCES);
    d = selectPrefsPage(setPrefControl(setPrefControl(d, 'shiftSelect', false), 'pen.showSolidPoints', true), 'warnings');
    d = setUndoText(d, ' 50 ');
    const ok = confirmPrefsDialog(d);
    expect(ok).toEqual({ ok: true, prefs: { ...FACTORY_PREFERENCES, undoLevels: 50, shiftSelect: false, pen: { ...FACTORY_PREFERENCES.pen, showSolidPoints: true } } });

    expect(confirmPrefsDialog(setUndoText(d, '301'))).toEqual({ ok: false, alert: PREFS_ALERTS.undoRange });
    expect(confirmPrefsDialog(setUndoText(d, 'abc'))).toEqual({ ok: false, alert: PREFS_ALERTS.undoInteger });
    // O rascunho continua o mesmo depois do aviso (a janela fica aberta com o texto).
    expect(setUndoText(d, '301').draft).toBe(d.draft);
    expect(setUndoText(d, '301').undoText).toBe('301');
  });

  it('as funções da janela devolvem objetos novos e não mexem na entrada', () => {
    const d = deepFreeze(openPrefsDialog(deepFreeze({ ...FACTORY_PREFERENCES })));
    expect(() => {
      setPrefControl(d, 'pen.showSolidPoints', true);
      setPrefControl(d, 'highlight.symbols', '#123456');
      setPrefControl(d, 'drawing.recognizeLines', 'strict');
      setUndoText(d, '7');
      selectPrefsPage(d, 'drawing');
      confirmPrefsDialog(d);
    }).not.toThrow();
  });
});

describe('Preferences: Undo levels e seleção', () => {
  it('checkUndoLevels: 1,5, " 7 ", -3, 1e2 e a faixa de 2 a 300', () => {
    expect(UNDO_LEVELS_RANGE).toEqual({ min: 2, max: 300 });
    expect(checkUndoLevels('100')).toEqual({ ok: true, levels: 100 });
    expect(checkUndoLevels(' 7 ')).toEqual({ ok: true, levels: 7 });
    expect(checkUndoLevels('2')).toEqual({ ok: true, levels: 2 });
    expect(checkUndoLevels('300')).toEqual({ ok: true, levels: 300 });
    for (const t of ['0', '1', '301', '999', '-3']) expect(checkUndoLevels(t), t).toEqual({ ok: false, alert: 'Type a whole number from 2 to 300.' });
    for (const t of ['', '   ', 'abc', '1,5', '2.5', '1e2', '5 5']) expect(checkUndoLevels(t), t).toEqual({ ok: false, alert: 'Type a whole number.' });
  });

  it('clickAddsToSelection: com Shift sempre; sem Shift só com Shift select desmarcada', () => {
    expect(clickAddsToSelection(false, { shiftSelect: true })).toBe(false);
    expect(clickAddsToSelection(true, { shiftSelect: true })).toBe(true);
    expect(clickAddsToSelection(false, { shiftSelect: false })).toBe(true);
    expect(clickAddsToSelection(true, { shiftSelect: false })).toBe(true);
  });
});

describe('página Text', () => {
  const cat: FontFaceInfo[] = [
    { file: 'a.ttf', index: 0, family: 'Times New Roman', style: 'Regular', postScript: 'TimesNewRomanPSMT', fullName: 'Times New Roman', bold: false, italic: false, outlines: 'truetype' },
    { file: 'b.ttf', index: 0, family: 'Times New Roman', style: 'Bold', postScript: 'TimesNewRomanPS-BoldMT', fullName: 'Times New Roman Bold', bold: true, italic: false, outlines: 'truetype' },
    { file: 'c.ttf', index: 0, family: 'Gabriola', style: 'Regular', postScript: 'Gabriola', fullName: 'Gabriola', bold: false, italic: false, outlines: 'truetype' },
  ];
  const control = (id: string) => PREF_PAGES.text.find((c) => c.id === id)!;

  it('página Text no escopo com os controles ligados', () => {
    expect(PREF_CATEGORIES.find((c) => c.id === 'text')!.inScope).toBe(true);
    expect(PREF_PAGES.text.map((c) => c.id)).toEqual([
      'text.fontMappingDefault', 'text.fontMappingDefaultStyle', 'text.showForMissingFonts', 'text.defaultTextOrientation', 'text.rightToLeftTextFlow', 'text.noKerning',
      'text.inputJapaneseChinese', 'text.inputKorean', 'text.showFontNamesInEnglish', 'text.showFontPreview', 'text.fontPreviewSize',
    ]);
    expect(PREF_PAGES.text.every((c) => !c.disabled)).toBe(true);
  });

  it('fábrica da página Text', () => {
    expect(FACTORY_PREFERENCES.text).toEqual({
      fontMappingDefault: '_sans', fontMappingDefaultStyle: '', showForMissingFonts: true, defaultTextOrientation: false, rightToLeftTextFlow: false, noKerning: false,
      inputJapaneseChinese: true, inputKorean: false, showFontNamesInEnglish: false, showFontPreview: true, fontPreviewSize: 'small',
    });
    expect(FACTORY_PREFERENCES.textToolOrientation).toBe('horizontal');
  });

  it('text e textToolOrientation vão e voltam; inválido volta à fábrica', () => {
    const changed = { ...FACTORY_PREFERENCES, text: { ...FACTORY_PREFERENCES.text, fontMappingDefault: 'Times New Roman', fontMappingDefaultStyle: 'Bold' as const, showFontPreview: false, fontPreviewSize: 'huge' as const }, textToolOrientation: 'verticalRightToLeft' as const };
    expect(parsePreferences(serializePreferences(changed))).toEqual(changed);
    const bad = JSON.stringify({ version: 1, text: { fontMappingDefault: 7, fontMappingDefaultStyle: 'Light', showForMissingFonts: 'x', fontPreviewSize: 'giant' }, textToolOrientation: 'diagonal' });
    expect(parsePreferences(bad)).toEqual(FACTORY_PREFERENCES);
    expect(parsePreferences(JSON.stringify({ version: 1, undoLevels: 50 })).text).toEqual(FACTORY_PREFERENCES.text);
  });

  it('as caixas mudam o rascunho; o OK grava a orientação de partida (vertical, right to left)', () => {
    let d = openPrefsDialog(FACTORY_PREFERENCES);
    d = setPrefControl(d, 'text.defaultTextOrientation', true);
    expect(confirmPrefsDialog(d)).toMatchObject({ ok: true, prefs: { textToolOrientation: 'verticalLeftToRight' } });
    d = setPrefControl(d, 'text.rightToLeftTextFlow', true);
    const ok = confirmPrefsDialog(d);
    expect(ok.ok && ok.prefs.textToolOrientation).toBe('verticalRightToLeft');
    expect(ok.ok && ok.prefs.text.showForMissingFonts).toBe(true);
    expect(startOrientationOf({ defaultTextOrientation: false, rightToLeftTextFlow: true })).toBe('horizontal');
    // As três caixas guardadas e sem efeito.
    const kerning = setPrefControl(setPrefControl(openPrefsDialog(FACTORY_PREFERENCES), 'text.noKerning', true), 'text.inputKorean', true);
    expect(kerning.draft.text).toMatchObject({ noKerning: true, inputKorean: true });
  });

  it('três OKs não mudam a ferramenta aberta (a partida é só dado das Preferences)', () => {
    let p = FACTORY_PREFERENCES;
    for (let i = 0; i < 3; i++) {
      const r = confirmPrefsDialog(setPrefControl(openPrefsDialog(p), 'text.defaultTextOrientation', true));
      if (!r.ok) throw new Error('OK');
      p = r.prefs;
    }
    expect(p.textToolOrientation).toBe('verticalLeftToRight');
    expect(rememberToolOrientation(p, 'horizontal').textToolOrientation).toBe('horizontal');
    expect(rememberToolOrientation(p, 'verticalLeftToRight')).toBe(p);
    // As caixas continuam como estão ao trocar a orientação da ferramenta.
    expect(rememberToolOrientation(p, 'horizontal').text.defaultTextOrientation).toBe(true);
  });

  it('Style desligada com a padrão de dispositivo; o tamanho da prévia desligado sem Show font preview', () => {
    const d0 = openPrefsDialog(FACTORY_PREFERENCES);
    expect(prefControlEnabled(control('text.fontMappingDefaultStyle'), d0.draft)).toBe(false);
    expect(prefListItems(control('text.fontMappingDefaultStyle'), d0.draft, cat)).toEqual([]);
    const d1 = setPrefFontMappingDefault(d0, 'Times New Roman', cat);
    expect(d1.draft.text).toMatchObject({ fontMappingDefault: 'Times New Roman', fontMappingDefaultStyle: 'Regular' });
    expect(prefControlEnabled(control('text.fontMappingDefaultStyle'), d1.draft)).toBe(true);
    expect(prefListItems(control('text.fontMappingDefaultStyle'), d1.draft, cat)!.map((i) => i.value)).toEqual(['Regular', 'Bold']);
    expect(setPrefControl(d1, 'text.fontMappingDefaultStyle', 'Bold').draft.text.fontMappingDefaultStyle).toBe('Bold');
    expect(setPrefControl(d1, 'text.fontMappingDefaultStyle', 'Light')).toBe(d1);
    expect(setPrefFontMappingDefault(d1, '_serif', cat).draft.text).toMatchObject({ fontMappingDefault: '_serif', fontMappingDefaultStyle: '' });
    expect(prefControlEnabled(control('text.fontPreviewSize'), d0.draft)).toBe(true);
    const off = setPrefControl(d0, 'text.showFontPreview', false);
    expect(prefControlEnabled(control('text.fontPreviewSize'), off.draft)).toBe(false);
    expect(setPrefControl(d0, 'text.fontPreviewSize', 'Huge').draft.text.fontPreviewSize).toBe('huge');
  });

  it('a lista Font mapping default: dispositivo, separador, japonesas, separador, instaladas; nomes em inglês', () => {
    const items = prefListItems(control('text.fontMappingDefault'), FACTORY_PREFERENCES, cat)!;
    expect(items.map((i) => i.value).slice(0, 5)).toEqual(['_sans', '_serif', '_typewriter', '_ゴシック', '_等幅']);
    expect(items.filter((i) => i.separatorBefore).map((i) => i.value)).toEqual(['_ゴシック', 'Gabriola']);
    const english = prefListItems(control('text.fontMappingDefault'), { ...FACTORY_PREFERENCES, text: { ...FACTORY_PREFERENCES.text, showFontNamesInEnglish: true } }, cat)!;
    expect(english[3]!.label).toBe('_gothic');
    expect(prefListItems(control('text.showForMissingFonts'), FACTORY_PREFERENCES, cat)).toBeNull();
  });
});

describe('Preferences: opções do Flush', () => {
  it('prefCategoriesFor: as nove do original e Flush no fim só com a caixa marcada', () => {
    const on = prefCategoriesFor({ ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, options: { ...FACTORY_PREFERENCES.extras.options, hideUnavailable: false } } }).map((c) => c.id);
    expect(on).toEqual(['general', 'actionscript', 'autoFormat', 'clipboard', 'drawing', 'text', 'warnings', 'psd', 'ai', 'extras']);
    const off = prefCategoriesFor({ ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, enabled: false } }).map((c) => c.id);
    expect(off).toEqual(PREF_CATEGORIES.map((c) => c.id));
  });

  it('setExtrasEnabled(false) na página Flush volta para General; noutra página, fica; selectPrefsPage(extras) desmarcada não muda', () => {
    const d = selectPrefsPage(openPrefsDialog(FACTORY_PREFERENCES), 'extras');
    expect(d.page).toBe('extras');
    const off = setExtrasEnabled(d, false);
    expect(off.page).toBe('general');
    expect(off.draft.extras.enabled).toBe(false);
    expect(selectPrefsPage(off, 'extras')).toBe(off);
    const drawing = selectPrefsPage(openPrefsDialog(FACTORY_PREFERENCES), 'drawing');
    expect(setExtrasEnabled(drawing, false).page).toBe('drawing');
    expect(setExtrasEnabled(off, false)).toBe(off);
    expect(setExtrasEnabled(off, true).draft.extras.enabled).toBe(true);
  });

  it('os setters das pastas: imutáveis, o dir guardado não muda com o rádio, vazio devolve d', () => {
    const d = deepFreeze(openPrefsDialog(FACTORY_PREFERENCES));
    const a = setExtraFolderDir(d, 'openFolder', 'C:/x');
    expect(a.draft.extras.options.openFolder).toEqual({ mode: 'last', dir: 'C:/x' });
    const b = setExtraFolderMode(a, 'openFolder', 'fixed');
    expect(b.draft.extras.options.openFolder).toEqual({ mode: 'fixed', dir: 'C:/x' });
    expect(setExtraFolderMode(b, 'openFolder', 'last').draft.extras.options.openFolder.dir).toBe('C:/x');
    expect(b.draft.extras.options.exportFolder).toEqual({ mode: 'last', dir: '' });
    expect(setExtraFolderDir(d, 'exportFolder', '')).toBe(d);
    expect(d.draft.extras.options.openFolder.dir).toBe('');
  });

  it('serialize e parse guardam extras (caixa, modos e pastas)', () => {
    const p: Preferences = { ...FACTORY_PREFERENCES, extras: { enabled: false, options: { openFolder: { mode: 'fixed', dir: 'C:/a' }, exportFolder: { mode: 'last', dir: 'D:/b' }, mcp: { enabled: false, port: 7461 }, autoRecovery: { enabled: false, minutes: 9 }, theme: 'system', interfaceScale: 150, updates: { checkAutomatically: false }, hideUnavailable: false, themeSwitcher: false, strokeHinting: false } } };
    expect(JSON.parse(serializePreferences(p)).extras).toEqual(p.extras);
    expect(parsePreferences(serializePreferences(p))).toEqual(p);
  });

  it('arquivo antigo sem extras = tudo ligado', () => {
    const old = JSON.parse(serializePreferences(FACTORY_PREFERENCES));
    delete old.extras;
    expect(parsePreferences(JSON.stringify(old)).extras).toEqual(FACTORY_PREFERENCES.extras);
    expect(parsePreferences(JSON.stringify({ ...old, extras: 'x' })).extras.enabled).toBe(true);
  });

  it('o OK devolve o extras do rascunho; a janela reaberta parte do estado de agora (Cancel não muda prefs)', () => {
    const d = setExtraFolderMode(setExtrasEnabled(openPrefsDialog(FACTORY_PREFERENCES), false), 'exportFolder', 'fixed');
    const ok = confirmPrefsDialog(d);
    expect(ok.ok && ok.prefs.extras.enabled).toBe(false);
    expect(ok.ok && ok.prefs.extras.options.exportFolder.mode).toBe('fixed');
    // Cancel: descarta o rascunho; as prefs de agora seguem como estavam.
    expect(FACTORY_PREFERENCES.extras.enabled).toBe(true);
    expect(openPrefsDialog(FACTORY_PREFERENCES).draft.extras.enabled).toBe(true);
  });
});

describe('Preferences: MCP', () => {
  it('OK confere a porta só com o MCP ligado', () => {
    const d0 = openPrefsDialog(FACTORY_PREFERENCES);
    expect(d0.portText).toBe('7450');
    const bad = setMcpPortText(d0, '80');
    expect(confirmPrefsDialog(bad)).toEqual({ ok: false, alert: MCP_PORT_ALERT });
    const good = confirmPrefsDialog(setMcpPortText(d0, ' 7462 '));
    expect(good.ok && good.prefs.extras.options.mcp).toEqual({ enabled: true, port: 7462 });
    // MCP desmarcado ou caixa do Flush desmarcada: o texto é descartado e a porta guardada fica.
    const off = confirmPrefsDialog(setMcpEnabled(bad, false));
    expect(off.ok && off.prefs.extras.options.mcp).toEqual({ enabled: false, port: 7450 });
    const nfOff = confirmPrefsDialog(setExtrasEnabled(bad, false));
    expect(nfOff.ok && nfOff.prefs.extras.options.mcp).toEqual({ enabled: true, port: 7450 });
    // O aviso do Undo levels vem antes do da porta.
    expect(confirmPrefsDialog(setUndoText(bad, '0'))).toEqual({ ok: false, alert: checkUndoLevels('0').ok ? '' : (checkUndoLevels('0') as { alert: string }).alert });
  });

  it('desmarcar e marcar guarda a porta', () => {
    const d0 = openPrefsDialog(FACTORY_PREFERENCES);
    expect(setMcpEnabled(d0, true)).toBe(d0);
    expect(setMcpPortText(d0, '7450')).toBe(d0);
    const a = setMcpPortText(d0, '7462');
    const off = setMcpEnabled(a, false);
    expect(off.draft.extras.options.mcp).toEqual({ enabled: false, port: 7450 });
    expect(off.portText).toBe('7462');
    const on = setMcpEnabled(off, true);
    expect(on.draft.extras.options.mcp.enabled).toBe(true);
    expect(on.portText).toBe('7462');
    const ok = confirmPrefsDialog(on);
    expect(ok.ok && ok.prefs.extras.options.mcp.port).toBe(7462);
  });
});

describe('Preferences: Auto-Recovery', () => {
  it('setAutoRecoveryEnabled e setAutoRecoveryText imutáveis; openPrefsDialog parte do valor guardado', () => {
    const d0 = deepFreeze(openPrefsDialog(FACTORY_PREFERENCES));
    expect(d0.recoveryText).toBe('1');
    expect(d0.draft.extras.options.autoRecovery).toEqual({ enabled: true, minutes: 1 });
    expect(setAutoRecoveryEnabled(d0, true)).toBe(d0);
    expect(setAutoRecoveryText(d0, '1')).toBe(d0);
    const off = setAutoRecoveryEnabled(d0, false);
    expect(off.draft.extras.options.autoRecovery).toEqual({ enabled: false, minutes: 1 });
    expect(off.draft.extras.options.mcp).toBe(d0.draft.extras.options.mcp);
    const typed = setAutoRecoveryText(off, '15');
    expect(typed.recoveryText).toBe('15');
    expect(setAutoRecoveryEnabled(typed, true).recoveryText).toBe('15');
    const stored: Preferences = { ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, options: { ...FACTORY_PREFERENCES.extras.options, autoRecovery: { enabled: true, minutes: 7 } } } };
    expect(openPrefsDialog(stored).recoveryText).toBe('7');
  });

  it('OK confere o intervalo só com a caixa do Flush e a do Auto-Recovery marcadas; senão o texto é descartado e o valor guardado fica', () => {
    const d0 = openPrefsDialog(FACTORY_PREFERENCES);
    const bad = setAutoRecoveryText(d0, '0');
    expect(confirmPrefsDialog(bad)).toEqual({ ok: false, alert: AUTO_RECOVERY_ALERT });
    const good = confirmPrefsDialog(setAutoRecoveryText(d0, ' 5 '));
    expect(good.ok && good.prefs.extras.options.autoRecovery).toEqual({ enabled: true, minutes: 5 });
    const same = confirmPrefsDialog(d0);
    expect(same.ok && same.prefs.extras).toBe(FACTORY_PREFERENCES.extras);
    // caixa do Auto-Recovery desmarcada: texto descartado, minutos guardados
    const off = confirmPrefsDialog(setAutoRecoveryEnabled(bad, false));
    expect(off.ok && off.prefs.extras.options.autoRecovery).toEqual({ enabled: false, minutes: 1 });
    // caixa do Flush desmarcada: o valor continua valendo (é proteção) e o texto é descartado
    const nfOff = confirmPrefsDialog(setExtrasEnabled(bad, false));
    expect(nfOff.ok && nfOff.prefs.extras.enabled).toBe(false);
    expect(nfOff.ok && nfOff.prefs.extras.options.autoRecovery).toEqual({ enabled: true, minutes: 1 });
    // a porta do MCP e o intervalo coexistem: o aviso da porta vem primeiro
    const both = setAutoRecoveryText(setMcpPortText(d0, '80'), '0');
    expect(confirmPrefsDialog(both)).toEqual({ ok: false, alert: MCP_PORT_ALERT });
    // o OK não grava checkpoint nem marca o documento: só devolve as preferências
    const ok = confirmPrefsDialog(setAutoRecoveryText(d0, '9'));
    expect(ok.ok && ok.prefs.undoLevels).toBe(FACTORY_PREFERENCES.undoLevels);
  });
});

describe('On launch', () => {
  it('On launch: habilitada, quatro valores, fábrica Welcome Screen, inválido volta à fábrica, gravada e lida', () => {
    const c = PREF_PAGES.general.find((x) => x.id === 'onLaunch')!;
    expect(c.disabled).toBeUndefined();
    expect(c.items).toEqual(['No Document', 'New Document', 'Last Documents Open', 'Welcome Screen']);
    expect(c.values).toEqual(['noDocument', 'newDocument', 'lastDocumentsOpen', 'welcomeScreen']);
    expect(FACTORY_PREFERENCES.onLaunch).toBe('welcomeScreen');
    expect(prefControlValue(FACTORY_PREFERENCES, c)).toBe('welcomeScreen');
    const d = openPrefsDialog(FACTORY_PREFERENCES);
    expect(setPrefControl(d, 'onLaunch', 'No Document').draft.onLaunch).toBe('noDocument');
    expect(setPrefControl(d, 'onLaunch', 'lastDocumentsOpen').draft.onLaunch).toBe('lastDocumentsOpen');
    expect(setPrefControl(d, 'onLaunch', 'Outro')).toBe(d);
    const saved = serializePreferences({ ...FACTORY_PREFERENCES, onLaunch: 'newDocument' });
    expect(parsePreferences(saved).onLaunch).toBe('newDocument');
    expect(parsePreferences(saved.replace('"newDocument"', '"lixo"')).onLaunch).toBe('welcomeScreen');
    // Arquivo gravado nas versões anteriores: sem o campo, vale a fábrica do original.
    expect(parsePreferences('{"version":1}').onLaunch).toBe('welcomeScreen');
    const ok = confirmPrefsDialog(setPrefControl(d, 'onLaunch', 'No Document'));
    expect(ok.ok && ok.prefs.onLaunch).toBe('noDocument');
  });
  it('setOnLaunch devolve o mesmo objeto se igual', () => {
    expect(setOnLaunch(FACTORY_PREFERENCES, 'welcomeScreen')).toBe(FACTORY_PREFERENCES);
    expect(setOnLaunch(FACTORY_PREFERENCES, 'noDocument').onLaunch).toBe('noDocument');
  });
});

describe('Theme', () => {
  it('Theme: Dark, Light e Use system setting, nessa ordem; fábrica Dark', () => {
    expect(THEME_PREFS).toEqual(['dark', 'light', 'system']);
    expect(THEME_CAPTION).toBe('Theme:');
    expect(THEME_PREFS.map((t) => THEME_LABELS[t])).toEqual(['Dark', 'Light', 'Use system setting']);
    expect(FACTORY_THEME).toBe('dark');
    expect(FACTORY_PREFERENCES.extras.options.theme).toBe('dark');
    expect(openPrefsDialog(FACTORY_PREFERENCES).draft.extras.options.theme).toBe('dark');
  });

  it('setExtraTheme muda só o rascunho (o mesmo objeto se igual); o OK devolve o tema; a janela fechada sem OK deixa as preferências como estavam', () => {
    const d = deepFreeze(openPrefsDialog(FACTORY_PREFERENCES));
    expect(setExtraTheme(d, 'dark')).toBe(d);
    const light = setExtraTheme(d, 'light');
    expect(light).not.toBe(d);
    expect(light.draft.extras.options.theme).toBe('light');
    // só o tema muda: o resto do rascunho é o mesmo objeto
    expect(light.draft.extras.options.mcp).toBe(d.draft.extras.options.mcp);
    expect(light.draft.extras.enabled).toBe(true);
    expect(light.page).toBe(d.page);
    expect(light.undoText).toBe(d.undoText);
    expect(d.draft.extras.options.theme).toBe('dark');
    // OK: o tema do rascunho chega nas preferências; sem checkpoint, só devolve as preferências
    const ok = confirmPrefsDialog(setExtraTheme(d, 'system'));
    expect(ok.ok && ok.prefs.extras.options.theme).toBe('system');
    // Cancel: nada a desfazer, as preferências de agora não foram tocadas e a janela reaberta parte delas
    expect(FACTORY_PREFERENCES.extras.options.theme).toBe('dark');
    expect(openPrefsDialog(FACTORY_PREFERENCES).draft.extras.options.theme).toBe('dark');
  });

  it('serialize e parse guardam extras.options.theme; ausente ou inválido = Dark', () => {
    const p: Preferences = { ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, options: { ...FACTORY_PREFERENCES.extras.options, theme: 'light' } } };
    expect(JSON.parse(serializePreferences(p)).extras.options.theme).toBe('light');
    expect(parsePreferences(serializePreferences(p)).extras.options.theme).toBe('light');
    expect(parsePreferences(serializePreferences(p)).extras).toEqual(p.extras);
    expect(parsePreferences(serializePreferences(p).replace('"light"', '"lixo"')).extras.options.theme).toBe('dark');
    const old = JSON.parse(serializePreferences(FACTORY_PREFERENCES));
    delete old.extras.options.theme;
    expect(parsePreferences(JSON.stringify(old)).extras.options.theme).toBe('dark');
  });

  it('o tema não entra no panel-layout.json nem no documento', () => {
    expect(JSON.stringify(writeLayout(DEFAULT_WORKSPACE_LAYOUT))).not.toMatch(/theme/i);
    expect(serializeDocument(createDocument())).not.toMatch(/theme/i);
  });

  it('themePrefOf: caixa desmarcada = Dark qualquer que seja a escolha; marcada, a escolha (e a escolha fica guardada)', () => {
    const base = FACTORY_PREFERENCES.extras;
    for (const theme of ['dark', 'light', 'system'] as const) {
      const on = { extras: { ...base, enabled: true, options: { ...base.options, theme } } };
      const off = { extras: { ...on.extras, enabled: false } };
      expect(themePrefOf(on)).toBe(theme);
      expect(themePrefOf(off)).toBe('dark');
      // o valor guardado não se perde ao desmarcar
      expect(off.extras.options.theme).toBe(theme);
    }
  });

  it('effectiveTheme: dark e light fixos; system segue o sistema', () => {
    expect(effectiveTheme('dark', true)).toBe('dark');
    expect(effectiveTheme('dark', false)).toBe('dark');
    expect(effectiveTheme('light', true)).toBe('light');
    expect(effectiveTheme('light', false)).toBe('light');
    expect(effectiveTheme('system', true)).toBe('dark');
    expect(effectiveTheme('system', false)).toBe('light');
  });

  it('runThemePref: o lote fica no Dark; o resto usa a escolha', () => {
    for (const pref of ['dark', 'light', 'system'] as const) {
      expect(runThemePref(pref, true)).toBe('dark');
      expect(runThemePref(pref, false)).toBe(pref);
    }
  });
});

describe('Interface scale', () => {
  const withScale = (s: InterfaceScale, enabled = true): Preferences => ({ ...FACTORY_PREFERENCES, extras: { enabled, options: { ...FACTORY_PREFERENCES.extras.options, interfaceScale: s } } });

  it('interfaceScaleOf: 100 com a caixa desmarcada, o valor fica guardado', () => {
    expect(interfaceScaleOf(FACTORY_PREFERENCES)).toBe(100);
    expect(interfaceScaleOf(withScale(200))).toBe(200);
    expect(interfaceScaleOf(withScale(200, false))).toBe(100);
    expect(withScale(200, false).extras.options.interfaceScale).toBe(200);
  });

  it('setExtraInterfaceScale muda só o rascunho (Cancel descarta)', () => {
    const d = openPrefsDialog(FACTORY_PREFERENCES);
    const e = setExtraInterfaceScale(d, 150);
    expect(e).not.toBe(d);
    expect(e.draft.extras.options.interfaceScale).toBe(150);
    expect(d.draft.extras.options.interfaceScale).toBe(100);
    expect(setExtraInterfaceScale(d, 100)).toBe(d);
    expect(FACTORY_PREFERENCES.extras.options.interfaceScale).toBe(100);
    expect(openPrefsDialog(FACTORY_PREFERENCES).draft.extras.options.interfaceScale).toBe(100);
  });

  it('confirmPrefsDialog leva a escala; interfaceScaleChange só avisa quando a efetiva muda (caixa desmarcada → 100)', () => {
    const ok = confirmPrefsDialog(setExtraInterfaceScale(openPrefsDialog(FACTORY_PREFERENCES), 200));
    expect(ok.ok && ok.prefs.extras.options.interfaceScale).toBe(200);
    expect(interfaceScaleChange(FACTORY_PREFERENCES, withScale(200))).toBe(200);
    expect(interfaceScaleChange(withScale(200), withScale(200))).toBeNull();
    expect(interfaceScaleChange(withScale(200), withScale(200, false))).toBe(100);
    expect(interfaceScaleChange(withScale(200, false), withScale(150, false))).toBeNull();
    expect(interfaceScaleChange(withScale(200, false), withScale(200))).toBe(200);
  });

  it('runInterfaceScale: o lote e o e2e partem de 100%, o resto usa a escolha', () => {
    expect(runInterfaceScale(200, true)).toBe(100);
    expect(runInterfaceScale(200, false)).toBe(200);
    expect(runInterfaceScale(75, false)).toBe(75);
  });
});

describe('chave das opções próprias', () => {
  it('só a chave extras é lida; chave desconhecida é ignorada e não volta na gravação', () => {
    const custom: Preferences = { ...FACTORY_PREFERENCES, extras: { enabled: false, options: { ...FACTORY_PREFERENCES.extras.options, theme: 'light', interfaceScale: 150 } } };
    const now = JSON.parse(serializePreferences(custom));
    expect(Object.keys(now)).toContain('extras');
    expect(parsePreferences(JSON.stringify(now)).extras).toEqual(custom.extras);
    // a mesma opção sob uma chave desconhecida não vale: fábrica, e a chave não volta
    const { extras, ...rest } = now;
    const other = JSON.stringify({ ...rest, outra: extras });
    expect(parsePreferences(other).extras).toEqual(FACTORY_PREFERENCES.extras);
    expect(serializePreferences(parsePreferences(other))).not.toContain('"outra"');
    // com as duas, extras manda
    const both = JSON.stringify({ ...rest, extras: { ...extras, enabled: true }, outra: { ...extras, enabled: false } });
    expect(parsePreferences(both).extras).toMatchObject({ enabled: true, options: { theme: 'light', interfaceScale: 150 } });
  });
});

describe('Preferences: atualização automática', () => {
  it('setUpdateCheck muda só o rascunho; OK grava, Cancel descarta', () => {
    const d0 = deepFreeze(openPrefsDialog(FACTORY_PREFERENCES));
    expect(d0.draft.extras.options.updates).toEqual({ checkAutomatically: true });
    expect(setUpdateCheck(d0, true)).toBe(d0);
    const off = setUpdateCheck(d0, false);
    expect(off.draft.extras.options.updates).toEqual({ checkAutomatically: false });
    expect(off.draft.extras.options.mcp).toBe(d0.draft.extras.options.mcp);
    expect(off.draft.extras.options.autoRecovery).toBe(d0.draft.extras.options.autoRecovery);
    // O rascunho não toca o que está guardado (Cancel = largar o diálogo).
    expect(FACTORY_PREFERENCES.extras.options.updates).toEqual({ checkAutomatically: true });
    const ok = confirmPrefsDialog(off);
    expect(ok.ok && ok.prefs.extras.options.updates).toEqual({ checkAutomatically: false });
    // O valor vale com a caixa do Flush desmarcada e sobrevive ao ciclo de gravação.
    const nfOff = confirmPrefsDialog(setExtrasEnabled(off, false));
    expect(nfOff.ok && nfOff.prefs.extras.options.updates).toEqual({ checkAutomatically: false });
    const round = nfOff.ok ? parsePreferences(serializePreferences(nfOff.prefs)) : null;
    expect(round?.extras.options.updates).toEqual({ checkAutomatically: false });
  });
});

import { hideUnavailableOf, runOriginalInterface, setHideUnavailable, setExtrasEnabled as setExtrasEnabled0214 } from './preferences';
import { UNAVAILABLE } from './unavailable';

describe('Hide features unavailable', () => {
  const open = () => openPrefsDialog(FACTORY_PREFERENCES);
  const ids = (d: ReturnType<typeof open>) => prefCategoriesFor(d.draft).map((c) => c.id);

  it('setHideUnavailable + confirmPrefsDialog grava; Cancel (descartar o rascunho) não muda prefs; serialize/parse ida e volta', () => {
    const d = open();
    expect(setHideUnavailable(d, true)).toBe(d);
    const off = setHideUnavailable(d, false);
    expect(off.draft.extras.options.hideUnavailable).toBe(false);
    expect(FACTORY_PREFERENCES.extras.options.hideUnavailable).toBe(true);
    const ok = confirmPrefsDialog(off);
    expect(ok.ok && ok.prefs.extras.options.hideUnavailable).toBe(false);
    const round = ok.ok ? parsePreferences(serializePreferences(ok.prefs)) : null;
    expect(round?.extras.options.hideUnavailable).toBe(false);
  });

  it('hideUnavailableOf segue extraOption (caixa do topo desmarcada → false)', () => {
    expect(hideUnavailableOf(FACTORY_PREFERENCES)).toBe(true);
    expect(hideUnavailableOf(setExtrasEnabled0214(open(), false).draft)).toBe(false);
    expect(hideUnavailableOf(setHideUnavailable(open(), false).draft)).toBe(false);
  });

  it('prefCategoriesFor: sem ActionScript, Auto Format, Warnings, PSD e AI com a caixa do rascunho marcada; voltam com ela ou com a do topo desmarcada; selectPrefsPage recusa a escondida', () => {
    const d = open();
    expect(ids(d)).toEqual(['general', 'clipboard', 'drawing', 'text', 'extras']);
    for (const c of UNAVAILABLE.prefCategories) expect(selectPrefsPage(d, c)).toBe(d);
    expect(ids(setHideUnavailable(d, false))).toEqual([...PREF_CATEGORIES.map((c) => c.id), 'extras']);
    expect(ids(setExtrasEnabled0214(d, false))).toEqual(PREF_CATEGORIES.map((c) => c.id));
    expect(selectPrefsPage(setExtrasEnabled0214(d, false), 'warnings').page).toBe('warnings');
  });

  it('edge: setExtrasEnabled(true) com ActionScript aberta e a caixa nova marcada → General', () => {
    const off = setExtrasEnabled0214(open(), false);
    const as = selectPrefsPage(off, 'actionscript');
    expect(as.page).toBe('actionscript');
    expect(setExtrasEnabled0214(as, true).page).toBe('general');
    // Marcar a caixa nova com a página Warnings aberta também sai dela; desmarcar com Flush aberta sai para General.
    const wOpen = selectPrefsPage(setHideUnavailable(open(), false), 'warnings');
    expect(setHideUnavailable(wOpen, true).page).toBe('general');
    expect(setExtrasEnabled0214(selectPrefsPage(open(), 'extras'), false).page).toBe('general');
  });

  it('Warnings: o OK com a página escondida grava as mesmas Warnings (inertes, fábrica)', () => {
    const r = confirmPrefsDialog(open());
    expect(r.ok && r.prefs).toEqual(FACTORY_PREFERENCES);
    expect(PREF_PAGES.warnings.every((c) => !prefControlEnabled(c, FACTORY_PREFERENCES))).toBe(true);
  });

  it('runOriginalInterface: lote e roteiro partem sem o seletor, sem esconder o indisponível e sem o Hinting padrão; fora deles o mesmo objeto', () => {
    expect(runOriginalInterface(FACTORY_PREFERENCES, false)).toBe(FACTORY_PREFERENCES);
    const f = deepFreeze(runOriginalInterface(FACTORY_PREFERENCES, true));
    expect(f).not.toBe(FACTORY_PREFERENCES);
    expect(f.extras.options.hideUnavailable).toBe(false);
    expect(f.extras.options.themeSwitcher).toBe(false);
    expect(f.extras.options.strokeHinting).toBe(false);
    // só as três caixas mudam: o resto das opções e do arquivo é o mesmo objeto
    expect(f.extras.options.mcp).toBe(FACTORY_PREFERENCES.extras.options.mcp);
    expect(f.extras.options.theme).toBe(FACTORY_PREFERENCES.extras.options.theme);
    expect(f.extras.enabled).toBe(true);
    expect(runOriginalInterface(f, true)).toBe(f);
    // uma só das três ligada também muda (as outras ficam como estavam)
    const onlySwitcher = { ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, options: { ...FACTORY_PREFERENCES.extras.options, hideUnavailable: false, strokeHinting: false } } };
    const g = runOriginalInterface(onlySwitcher, true);
    expect(g).not.toBe(onlySwitcher);
    expect(g.extras.options.themeSwitcher).toBe(false);
    const onlyHinting = { ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, options: { ...FACTORY_PREFERENCES.extras.options, hideUnavailable: false, themeSwitcher: false } } };
    const h = runOriginalInterface(onlyHinting, true);
    expect(h).not.toBe(onlyHinting);
    expect(h.extras.options.strokeHinting).toBe(false);
    expect(runOriginalInterface(h, true)).toBe(h);
    expect(FACTORY_PREFERENCES.extras.options.hideUnavailable).toBe(true);
    expect(FACTORY_PREFERENCES.extras.options.themeSwitcher).toBe(true);
    expect(FACTORY_PREFERENCES.extras.options.strokeHinting).toBe(true);
  });
});

import { setThemeSwitcher, themeSwitcherOf, withThemePref } from './preferences';

describe('Seletor de tema na barra', () => {
  const open = () => openPrefsDialog(FACTORY_PREFERENCES);

  it('themeSwitcherOf: só com as duas caixas marcadas; o valor fica guardado com a do Flush desmarcada', () => {
    expect(themeSwitcherOf(FACTORY_PREFERENCES)).toBe(true);
    const base = FACTORY_PREFERENCES.extras;
    for (const themeSwitcher of [true, false]) {
      for (const enabled of [true, false]) {
        const p = { extras: { ...base, enabled, options: { ...base.options, themeSwitcher } } };
        expect(themeSwitcherOf(p), `caixa ${themeSwitcher}, Flush ${enabled}`).toBe(enabled && themeSwitcher);
        // o valor guardado não se perde ao desmarcar a do Flush
        expect(p.extras.options.themeSwitcher).toBe(themeSwitcher);
      }
    }
  });

  it('setThemeSwitcher muda só o rascunho (o mesmo objeto se igual); OK grava, Cancel descarta', () => {
    const d = deepFreeze(open());
    expect(setThemeSwitcher(d, true)).toBe(d);
    const off = setThemeSwitcher(d, false);
    expect(off).not.toBe(d);
    expect(off.draft.extras.options.themeSwitcher).toBe(false);
    // só a caixa muda: o resto do rascunho é o mesmo objeto
    expect(off.draft.extras.options.mcp).toBe(d.draft.extras.options.mcp);
    expect(off.draft.extras.options.theme).toBe(d.draft.extras.options.theme);
    expect(off.draft.extras.enabled).toBe(true);
    expect(off.page).toBe(d.page);
    // Cancel: as preferências de agora não foram tocadas e a janela reaberta parte delas
    expect(FACTORY_PREFERENCES.extras.options.themeSwitcher).toBe(true);
    expect(openPrefsDialog(FACTORY_PREFERENCES).draft.extras.options.themeSwitcher).toBe(true);
    // OK: a caixa do rascunho chega nas preferências, com a do Flush marcada ou não
    const ok = confirmPrefsDialog(off);
    expect(ok.ok && ok.prefs.extras.options.themeSwitcher).toBe(false);
    const nfOff = confirmPrefsDialog(setExtrasEnabled(off, false));
    expect(nfOff.ok && nfOff.prefs.extras.options.themeSwitcher).toBe(false);
  });

  it('serialize e parse guardam extras.options.themeSwitcher', () => {
    const p: Preferences = { ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, options: { ...FACTORY_PREFERENCES.extras.options, themeSwitcher: false } } };
    expect(JSON.parse(serializePreferences(p)).extras.options.themeSwitcher).toBe(false);
    expect(parsePreferences(serializePreferences(p)).extras.options.themeSwitcher).toBe(false);
    expect(parsePreferences(serializePreferences(p)).extras).toEqual(p.extras);
    const old = JSON.parse(serializePreferences(FACTORY_PREFERENCES));
    delete old.extras.options.themeSwitcher;
    expect(parsePreferences(JSON.stringify(old)).extras.options.themeSwitcher).toBe(true);
  });

  it('withThemePref muda só o tema guardado (o mesmo objeto se igual) e a janela reaberta mostra o mesmo valor', () => {
    const p = deepFreeze({ ...FACTORY_PREFERENCES });
    expect(withThemePref(p, 'dark')).toBe(p);
    const light = withThemePref(p, 'light');
    expect(light).not.toBe(p);
    expect(light.extras.options.theme).toBe('light');
    // nem a caixa do Flush nem o resto mudam: são os mesmos objetos
    expect(light.extras.enabled).toBe(true);
    expect(light.extras.options.mcp).toBe(p.extras.options.mcp);
    expect(light.extras.options.themeSwitcher).toBe(true);
    expect(light.undoLevels).toBe(p.undoLevels);
    expect(light.highlight).toBe(p.highlight);
    expect(p.extras.options.theme).toBe('dark');
    // com a caixa do Flush desmarcada o valor guardado também muda (e continua sem valer: themePrefOf)
    const off: Preferences = { ...p, extras: { ...p.extras, enabled: false } };
    const offLight = withThemePref(off, 'light');
    expect(offLight.extras.options.theme).toBe('light');
    expect(offLight.extras.enabled).toBe(false);
    expect(themePrefOf(offLight)).toBe('dark');
    // a janela reaberta mostra o mesmo valor, e a ida e volta pelo arquivo também
    expect(openPrefsDialog(light).draft.extras.options.theme).toBe('light');
    expect(parsePreferences(serializePreferences(light)).extras.options.theme).toBe('light');
  });
});

import { setStrokeHintingDefault, strokeHintingAfterPrefs, strokeHintingOf } from './preferences';

describe('Hinting padrão do traço', () => {
  const open = () => openPrefsDialog(FACTORY_PREFERENCES);
  const withHinting = (strokeHinting: boolean, enabled = true): Preferences => ({ ...FACTORY_PREFERENCES, extras: { ...FACTORY_PREFERENCES.extras, enabled, options: { ...FACTORY_PREFERENCES.extras.options, strokeHinting } } });

  it('strokeHintingOf: só com Enable Flush specific options marcada; desmarcada, false com o valor guardado', () => {
    expect(strokeHintingOf(FACTORY_PREFERENCES)).toBe(true);
    for (const strokeHinting of [true, false]) {
      for (const enabled of [true, false]) {
        const p = withHinting(strokeHinting, enabled);
        expect(strokeHintingOf(p), `caixa ${strokeHinting}, Flush ${enabled}`).toBe(enabled && strokeHinting);
        // o valor guardado não se perde ao desmarcar a do Flush
        expect(p.extras.options.strokeHinting).toBe(strokeHinting);
      }
    }
  });

  it('setStrokeHintingDefault + confirmPrefsDialog grava; o mesmo objeto se igual; serialize/parse ida e volta', () => {
    const d = deepFreeze(open());
    expect(setStrokeHintingDefault(d, true)).toBe(d);
    const off = setStrokeHintingDefault(d, false);
    expect(off).not.toBe(d);
    expect(off.draft.extras.options.strokeHinting).toBe(false);
    // só a caixa muda: o resto do rascunho é o mesmo objeto
    expect(off.draft.extras.options.mcp).toBe(d.draft.extras.options.mcp);
    expect(off.draft.extras.options.hideUnavailable).toBe(true);
    expect(off.draft.extras.enabled).toBe(true);
    expect(off.page).toBe(d.page);
    // Cancel: as preferências de agora não foram tocadas e a janela reaberta parte delas
    expect(FACTORY_PREFERENCES.extras.options.strokeHinting).toBe(true);
    expect(openPrefsDialog(FACTORY_PREFERENCES).draft.extras.options.strokeHinting).toBe(true);
    // OK: a caixa do rascunho chega nas preferências, com a do Flush marcada ou não
    const ok = confirmPrefsDialog(off);
    expect(ok.ok && ok.prefs.extras.options.strokeHinting).toBe(false);
    const nfOff = confirmPrefsDialog(setExtrasEnabled(off, false));
    expect(nfOff.ok && nfOff.prefs.extras.options.strokeHinting).toBe(false);
    const nfOffOn = confirmPrefsDialog(setExtrasEnabled(d, false));
    expect(nfOffOn.ok && nfOffOn.prefs.extras.options.strokeHinting).toBe(true);
    const round = ok.ok ? parsePreferences(serializePreferences(ok.prefs)) : null;
    expect(round?.extras.options.strokeHinting).toBe(false);
    expect(JSON.parse(serializePreferences(withHinting(false))).extras.options.strokeHinting).toBe(false);
    const old = JSON.parse(serializePreferences(FACTORY_PREFERENCES));
    delete old.extras.options.strokeHinting;
    expect(parsePreferences(JSON.stringify(old)).extras.options.strokeHinting).toBe(true);
  });

  it('strokeHintingAfterPrefs: na partida o padrão lido; depois só quando o efetivo muda; null quando não muda', () => {
    const on = withHinting(true);
    const off = withHinting(false);
    const flushOff = withHinting(true, false);
    // na partida: sempre o efetivo (a barra nasce sem Hinting)
    expect(strokeHintingAfterPrefs(FACTORY_PREFERENCES, on, true)).toBe(true);
    expect(strokeHintingAfterPrefs(on, on, true)).toBe(true);
    expect(strokeHintingAfterPrefs(off, off, true)).toBe(false);
    expect(strokeHintingAfterPrefs(flushOff, flushOff, true)).toBe(false);
    // depois: só quando o efetivo difere do de antes
    expect(strokeHintingAfterPrefs(on, off, false)).toBe(false);
    expect(strokeHintingAfterPrefs(off, on, false)).toBe(true);
    expect(strokeHintingAfterPrefs(on, flushOff, false)).toBe(false);
    expect(strokeHintingAfterPrefs(flushOff, on, false)).toBe(true);
    // sem mudança efetiva: a barra fica como está (o que se escolheu no Properties continua)
    expect(strokeHintingAfterPrefs(on, on, false)).toBeNull();
    expect(strokeHintingAfterPrefs(off, off, false)).toBeNull();
    expect(strokeHintingAfterPrefs(off, flushOff, false)).toBeNull();
    expect(strokeHintingAfterPrefs(flushOff, off, false)).toBeNull();
    expect(strokeHintingAfterPrefs(flushOff, flushOff, false)).toBeNull();
    // o que não é a caixa (o tema, por exemplo) não conta
    expect(strokeHintingAfterPrefs(on, withThemePref(on, 'light'), false)).toBeNull();
    // entradas congeladas não são tocadas
    expect(strokeHintingAfterPrefs(deepFreeze(withHinting(true)), deepFreeze(withHinting(false)), false)).toBe(false);
  });
});
