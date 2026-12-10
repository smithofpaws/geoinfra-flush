// A fiação das barras: lê e grava toolbars.json (preferência do programa; precedente timelineViewActions.ts) e aplica as funções de
// core/toolbars.ts. Nenhuma regra mora aqui. Gravado ao mudar (como timeline.json), não ao sair.
import { useEffect, useRef, useState } from 'react';
import {
  FACTORY_TOOLBARS,
  closeToolbar,
  fitToolbars,
  moveToolbar,
  parseToolbars,
  raiseToolbar,
  serializeToolbars,
  toggleToolbar,
  type FloatingToolbarId,
  type Size,
  type ToolbarId,
  type ToolbarsState,
} from '../core/toolbars';

export interface ToolbarsApi {
  state: ToolbarsState;
  toggle(id: ToolbarId): void;
  close(id: FloatingToolbarId): void;
  raise(id: FloatingToolbarId): void;
  move(id: FloatingToolbarId, x: number, y: number): void;
  /** Empurra as flutuantes para dentro da área (janela redimensionada, arquivo antigo). */
  fit(area: Size): void;
}

const windowArea = (): Size => ({ w: window.innerWidth, h: window.innerHeight });

export function useToolbars(): ToolbarsApi {
  const [state, setState] = useState<ToolbarsState>(FACTORY_TOOLBARS);
  const latest = useRef(state);
  // Se o usuário mexeu nas barras antes de o arquivo chegar, o que ela fez vale.
  const touched = useRef(false);

  const put = (next: ToolbarsState, save = true) => {
    if (next === latest.current) return;
    latest.current = next;
    setState(next);
    if (save) window.host?.setToolbarPrefs?.(serializeToolbars(next));
  };

  useEffect(() => {
    let alive = true;
    void window.host?.getToolbarPrefs?.().then((text) => {
      if (alive && !touched.current) put(fitToolbars(parseToolbars(text), windowArea()), false);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na partida
  }, []);

  // Janela redimensionada: a barra que ficou fora da área volta para dentro (sem gravar: o arquivo guarda o que o usuário pôs).
  useEffect(() => {
    const onResize = () => put(fitToolbars(latest.current, windowArea()), false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (f: (s: ToolbarsState) => ToolbarsState) => {
    touched.current = true;
    put(f(latest.current));
  };

  return {
    state,
    toggle: (id) => change((s) => fitToolbars(toggleToolbar(s, id), windowArea())),
    close: (id) => change((s) => closeToolbar(s, id)),
    raise: (id) => change((s) => raiseToolbar(s, id)),
    move: (id, x, y) => change((s) => moveToolbar(s, id, x, y)),
    fit: (area) => change((s) => fitToolbars(s, area)),
  };
}
