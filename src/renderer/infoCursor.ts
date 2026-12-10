// O cursor e a cor do painel Info: R, G, B, A e X, Y do mouse mudam a cada movimento sobre a vista, então não passam pelo estado do App (que
// redesenharia tudo a cada pixel): um armazém externo pequeno que só o painel Info ouve. Nenhuma regra mora aqui (as contas são de core/infoPanel.ts).
import { useSyncExternalStore } from 'react';
import { INFO_CURSOR_AT_START } from '../core/infoPanel';

export interface InfoPointerTexts {
  x: string;
  y: string;
  r: string;
  g: string;
  b: string;
  a: string;
}

/** Na partida do programa o mouse mostra "100" e "100" e a cor "-" até o mouse passar pela vista. */
const START: InfoPointerTexts = { x: INFO_CURSOR_AT_START.x, y: INFO_CURSOR_AT_START.y, r: '-', g: '-', b: '-', a: '-' };

interface Snapshot extends InfoPointerTexts {
  /** Um arraste no palco começou: o painel fica como no aperto até soltar. */
  frozen: boolean;
}

let current: Snapshot = { ...START, frozen: false };
let watchers = 0;
const listeners = new Set<() => void>();

const publish = (next: Snapshot): void => {
  if (next.frozen === current.frozen && (Object.keys(START) as (keyof InfoPointerTexts)[]).every((k) => next[k] === current[k])) return;
  current = next;
  for (const l of listeners) l();
};

/** Os textos do mouse agora; ignorado enquanto congelado (durante o arraste o Info fica no ponto do aperto). */
export function setInfoPointer(t: InfoPointerTexts): void {
  if (current.frozen) return;
  publish({ ...t, frozen: false });
}

/** O aperto no palco: o painel fica como está até o soltar. */
export function freezeInfo(): void {
  publish({ ...current, frozen: true });
}

/** O soltar do arraste (ou o cancelamento); com `t` o cursor já mostra o ponto de soltar. */
export function thawInfo(t?: Partial<InfoPointerTexts>): void {
  publish({ ...current, ...t, frozen: false });
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Os textos do mouse e se o painel está congelado. */
export function useInfoPointer(): Snapshot {
  return useSyncExternalStore(subscribe, () => current);
}

/** Um painel Info está montado ouvindo: sem ele o palco nem calcula a cor e o ponto a cada movimento. */
export const infoPointerWatched = (): boolean => watchers > 0;

/** O painel Info montado avisa que existe (useEffect do InfoPanel). */
export function watchInfo(): () => void {
  watchers++;
  return () => {
    watchers--;
  };
}
