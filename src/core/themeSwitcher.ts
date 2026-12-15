// O seletor de tema da barra do aplicativo (função só do Flush, sem equivalente no original): os rótulos do botão, a lista com a marca
// na escolha e o passo das setas no menu. A escolha em si é a de Preferences > Flush > Theme (um valor só, extras.options.theme).
import { THEME_LABELS } from './preferences';
import { THEME_PREFS, type ThemePref } from './uiTheme';

/** O rótulo do botão, em maiúsculas como o do workspace; Use system setting vira SYSTEM. Mostra a escolha, não o tema efetivo. */
export const THEME_SWITCHER_LABELS: Readonly<Record<ThemePref, string>> = { dark: 'DARK', light: 'LIGHT', system: 'SYSTEM' };

export interface ThemeMenuItem {
  readonly pref: ThemePref;
  /** O texto da lista Theme das Preferences (THEME_LABELS): Dark, Light, Use system setting. */
  readonly label: string;
  readonly checked: boolean;
}

/** A lista do seletor, na ordem de THEME_PREFS, com a marca na escolha de agora. */
export function themeSwitcherMenu(current: ThemePref): readonly ThemeMenuItem[] {
  return THEME_PREFS.map((pref) => ({ pref, label: THEME_LABELS[pref], checked: pref === current }));
}

export type ThemeMenuKey = 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

/** O item que recebe o foco: as setas andam um e dão a volta; Home e End vão às pontas; fora da lista (-1), ArrowDown vai ao primeiro e ArrowUp ao último. */
export function themeMenuStep(index: number, key: ThemeMenuKey, count: number = THEME_PREFS.length): number {
  if (count <= 0) return -1;
  switch (key) {
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    case 'ArrowDown':
      return index < 0 ? 0 : (index + 1) % count;
    case 'ArrowUp':
      return index < 0 ? count - 1 : (index - 1 + count) % count;
  }
}
