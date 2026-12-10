// A chave de teste do teto de memória do Desfazer, para o roteiro e2e baixar o teto e ler o que sobrou. Só é instalada com `?e2e` na URL (o
// processo principal carrega a página assim em modo e2e), como a sonda do cache de desenho. A regra mora em core/undoMemory.ts; o hook
// (undoCeilingActions.ts) registra aqui o que a sonda lê.
export interface UndoCeilingStats {
  /** O teto de agora (o da chave de teste, ou undoCeilingBytes(totalMemory)). */
  ceiling: number;
  /** Σ historyBytes de todos os documentos abertos. */
  total: number;
  /** totalBytes do Snapshot inteiro de agora (seleção, cena e memória de cena juntos): a régua do `stepMaxFraction`. */
  documentBytes: number;
  /** O `bytes` de cada passo feito do documento da frente (o último, ainda sem medida, vale 0). */
  steps: number[];
  /** Quantas linhas o teto já tirou nesta execução (todos os documentos). */
  removed: number;
  /** Quantos avisos foram ao Output nesta execução. */
  warnings: number;
  /** Só passos atuais sobram em todos os documentos (a soma pode continuar acima do teto). */
  onlyCurrentSteps: boolean;
}

declare global {
  interface Window {
    probeUndoCeiling?: { set(bytes: number | null): void; stats(): UndoCeilingStats };
  }
}

export interface UndoCeilingBridge {
  check(): void;
  stats(): UndoCeilingStats;
}

let bridge: UndoCeilingBridge | null = null;
let override: number | null = null;
const counters = { removed: 0, warnings: 0 };

/** O hook se registra; devolve o cancelamento. */
export function registerUndoCeilingBridge(next: UndoCeilingBridge): () => void {
  bridge = next;
  return () => {
    if (bridge === next) bridge = null;
  };
}

/** O teto que vale agora: o da chave de teste, senão o `fallback` (undoCeilingBytes(totalMemory)). */
export const effectiveCeiling = (fallback: number): number => override ?? fallback;

/** O hook conta o que o teto fez, para a sonda. */
export function noteUndoCeiling(removed: number, warnings: number): void {
  counters.removed += removed;
  counters.warnings += warnings;
}
export const undoCeilingCounters = (): { removed: number; warnings: number } => ({ ...counters });

/** Põe window.probeUndoCeiling só com ?e2e na URL. `set(null)` volta ao teto de fábrica; `set` confere o teto na hora. */
export function installUndoCeilingProbe(): void {
  if (!new URLSearchParams(window.location.search).has('e2e')) return;
  window.probeUndoCeiling = {
    set(bytes) {
      override = bytes;
      bridge?.check();
    },
    stats() {
      if (!bridge) throw new Error('o teto do Desfazer ainda não foi ligado');
      return bridge.stats();
    },
  };
}
