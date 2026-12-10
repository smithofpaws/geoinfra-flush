// O modo RGB/HSB do painel Color: preferência do programa, fora do documento, do arquivo e do Desfazer, lembrada em
// userData/color-panel.json. Nenhuma regra mora aqui (core/colorPanel.ts). Precedente: infoPanelActions.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { FACTORY_COLOR_PANEL_PREFS, parseColorPanelPrefs, serializeColorPanelPrefs, type ColorMode } from '../core/colorPanel';

/** O modo do Color: começa na fábrica, lê color-panel.json na partida (ignorado se o usuário já trocou) e grava em cada troca. */
export function useColorMode(): readonly [ColorMode, (mode: ColorMode) => void] {
  const [mode, setMode] = useState<ColorMode>(FACTORY_COLOR_PANEL_PREFS.mode);
  // Trocado antes de o arquivo chegar: vale o clique, não a leitura antiga.
  const toggled = useRef(false);

  useEffect(() => {
    let alive = true;
    void window.host?.getColorPanelPrefs?.().then((text) => {
      if (!alive || toggled.current) return;
      setMode(parseColorPanelPrefs(text).mode);
    });
    return () => {
      alive = false;
    };
  }, []);

  const change = useCallback((next: ColorMode) => {
    toggled.current = true;
    setMode(next);
    window.host?.setColorPanelPrefs?.(serializeColorPanelPrefs({ mode: next }));
  }, []);

  return [mode, change] as const;
}
