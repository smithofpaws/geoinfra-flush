// Tema da interface: a escolha em Preferences > Flush > Theme e as cores da moldura da janela, que o processo principal aplica
// sem ler CSS. Dado puro; a regra de qual tema vale (caixa do Flush, sistema, lote) fica em preferences.ts.

/** A escolha em Preferences > Flush > Theme. */
export type ThemePref = 'dark' | 'light' | 'system';
/** O tema que a interface mostra. */
export type UiTheme = 'dark' | 'light';

/** Na ordem da lista: Dark, Light, Use system setting. */
export const THEME_PREFS: readonly ThemePref[] = ['dark', 'light', 'system'];

/** Dark de fábrica: o escuro continua sendo o padrão do projeto. */
export const FACTORY_THEME: ThemePref = 'dark';

/** Um ThemePref válido, ou null. */
export function parseThemePref(v: unknown): ThemePref | null {
  return (THEME_PREFS as readonly unknown[]).includes(v) ? (v as ThemePref) : null;
}

/** As cores da moldura que o processo principal aplica (ele não lê CSS): barra de título (= --app-bar), símbolos dos botões e fundo da janela (= --bg). */
export interface WindowChrome {
  readonly titleBar: string;
  readonly titleSymbol: string;
  readonly background: string;
}

export const WINDOW_CHROME: Readonly<Record<UiTheme, WindowChrome>> = {
  // Os valores que o main.ts tinha fixos antes do tema claro.
  dark: { titleBar: '#262626', titleSymbol: '#cfcfcf', background: '#1e1e1e' },
  // O original pinta os botões da janela em cinza sobre a barra do aplicativo: a captura do workspace do original, pixels (300, 15) e (1563, 17).
  light: { titleBar: '#d6d6d6', titleSymbol: '#808080', background: '#dddddd' },
};

/** A altura da barra de título (titleBarOverlay), a mesma nos dois temas. */
export const TITLE_BAR_HEIGHT = 27;
