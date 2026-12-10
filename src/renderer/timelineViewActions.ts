// A fiação da vista da Timeline com o App: o tamanho dos quadros e o Tinted Frames (do programa, só na memória: voltam a Normal e ligado ao
// reabrir), o Short (do documento aberto: zera em New e Open) e a largura da coluna das camadas (do programa, lida e gravada em userData/timeline.json).
// Nenhuma regra mora aqui: o que cada item do menu faz está em core/timelineView.ts e. Nada disso grava passo de Desfazer.
import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_TIMELINE_PREFS,
  DEFAULT_TIMELINE_VIEW,
  parseTimelinePrefs,
  pickTimelineMenu,
  serializeTimelinePrefs,
  type TimelineView,
} from '../core/timelineView';

export interface TimelineViewState {
  readonly view: TimelineView;
  readonly short: boolean;
  readonly layerColumnPx: number;
  /** Um item do menu do painel Timeline (Tiny a Large, Preview, Short, Tinted Frames); Help, Close e Close Group não são daqui. */
  pickMenu(label: string): void;
  /** O Short é do documento: guardado ao sair da frente e devolvido ao voltar (documento novo: false). */
  setShort(short: boolean): void;
  /** A alça da barra: `move` muda ao vivo, `end` grava a largura no arquivo. */
  setLayerColumn(px: number, phase: 'move' | 'end'): void;
}

export function useTimelineView(): TimelineViewState {
  const [view, setView] = useState(DEFAULT_TIMELINE_VIEW);
  const [short, setShort] = useState(false);
  const [layerColumnPx, setColumn] = useState(DEFAULT_TIMELINE_PREFS.layerColumnPx);
  const latest = useRef({ view, short });
  latest.current = { view, short };
  // Se o usuário mexeu na alça antes de o arquivo chegar, o valor dela vale.
  const touched = useRef(false);

  useEffect(() => {
    let alive = true;
    void window.host?.getTimelinePrefs?.().then((text) => {
      if (alive && !touched.current) setColumn(parseTimelinePrefs(text).layerColumnPx);
    });
    return () => {
      alive = false;
    };
  }, []);

  return {
    view,
    short,
    layerColumnPx,
    pickMenu: (label) => {
      const next = pickTimelineMenu(latest.current.view, latest.current.short, label);
      if (!next) return;
      latest.current = next;
      setView(next.view);
      setShort(next.short);
    },
    setShort,
    setLayerColumn: (px, phase) => {
      touched.current = true;
      setColumn(px);
      if (phase === 'end') window.host?.setTimelinePrefs?.(serializeTimelinePrefs({ layerColumnPx: px }));
    },
  };
}
