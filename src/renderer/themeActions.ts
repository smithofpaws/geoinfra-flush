// O tema da interface no lado do renderer: põe o atributo na raiz (o bloco :root[data-theme="light"] do styles.css faz o resto), fala com o main (nativeTheme, barra de
// título e fundo da janela) e avisa quem pinta canvas, que não herda variável de CSS. Nenhuma regra mora aqui: qual tema vale (a caixa do Flush, o sistema, o lote) é de
// src/core/preferences.ts e a tabela de cores da moldura, de src/core/uiTheme.ts.
import { createContext, useEffect, useState } from 'react';
import type { ThemePref, UiTheme } from '../core/uiTheme';

/** O tema mostrado, para quem pinta canvas repintar quando ele muda (réguas, amostras do Style, onda da Library, palco). Nenhum canvas guarda cor: uiColor lê o token na hora. */
export const UiThemeContext = createContext<UiTheme>('dark');

/** Põe data-theme="dark" | "light" na raiz da página (a raiz do teste é qualquer objeto com `dataset`). */
export function applyUiTheme(theme: UiTheme, root: { dataset: DOMStringMap } = document.documentElement): void {
  root.dataset.theme = theme;
}

/**
 * Com `ready` (o preferences.json já lido: antes disso mandaria a fábrica e piscaria), manda a escolha ao main a cada mudança e aplica o tema que ele devolve; também aplica o que
 * chega por onThemeChanged (o sistema trocou com Use system setting). Começa em `initial` (o tema da partida, que o main pôs no argumento da janela).
 */
export function useUiTheme(pref: ThemePref, ready: boolean, initial: UiTheme): UiTheme {
  const [theme, setTheme] = useState<UiTheme>(initial);
  useEffect(
    () =>
      window.host?.onThemeChanged?.((next) => {
        applyUiTheme(next);
        setTheme(next);
      }),
    [],
  );
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void window.host?.setThemePref?.(pref).then((next) => {
      if (!live) return;
      applyUiTheme(next);
      setTheme(next);
    });
    return () => {
      live = false;
    };
  }, [pref, ready]);
  return theme;
}
