import { describe, expect, it } from 'vitest';
import { THEME_LABELS } from './preferences';
import { THEME_PREFS } from './uiTheme';
import { THEME_SWITCHER_LABELS, themeMenuStep, themeSwitcherMenu } from './themeSwitcher';

describe('seletor de tema da barra', () => {
  it('rótulos do botão: DARK, LIGHT e SYSTEM', () => {
    expect(THEME_PREFS.map((t) => THEME_SWITCHER_LABELS[t])).toEqual(['DARK', 'LIGHT', 'SYSTEM']);
  });

  it('a lista tem Dark, Light e Use system setting com a marca na escolha', () => {
    for (const current of THEME_PREFS) {
      const menu = themeSwitcherMenu(current);
      expect(menu.map((i) => i.pref)).toEqual(['dark', 'light', 'system']);
      expect(menu.map((i) => i.label)).toEqual(['Dark', 'Light', 'Use system setting']);
      expect(menu.map((i) => i.label)).toEqual(THEME_PREFS.map((t) => THEME_LABELS[t]));
      expect(menu.filter((i) => i.checked).map((i) => i.pref)).toEqual([current]);
    }
  });

  it('setas andam e dão a volta; Home e End vão às pontas', () => {
    expect(themeMenuStep(0, 'ArrowDown')).toBe(1);
    expect(themeMenuStep(1, 'ArrowDown')).toBe(2);
    expect(themeMenuStep(2, 'ArrowDown')).toBe(0);
    expect(themeMenuStep(2, 'ArrowUp')).toBe(1);
    expect(themeMenuStep(0, 'ArrowUp')).toBe(2);
    expect(themeMenuStep(1, 'Home')).toBe(0);
    expect(themeMenuStep(1, 'End')).toBe(2);
    // fora da lista: ArrowDown vai ao primeiro, ArrowUp ao último
    expect(themeMenuStep(-1, 'ArrowDown')).toBe(0);
    expect(themeMenuStep(-1, 'ArrowUp')).toBe(2);
    // outra contagem de itens
    expect(themeMenuStep(3, 'ArrowDown', 4)).toBe(0);
    expect(themeMenuStep(0, 'ArrowUp', 4)).toBe(3);
    expect(themeMenuStep(0, 'End', 4)).toBe(3);
  });

  it('a lista vazia não tem item para focar', () => {
    expect(themeMenuStep(-1, 'ArrowDown', 0)).toBe(-1);
    expect(themeMenuStep(0, 'End', 0)).toBe(-1);
  });
});
