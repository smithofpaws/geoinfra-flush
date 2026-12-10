// A fiação do teto de memória do Desfazer com o App: soma os históricos de todos os documentos abertos, aplica o plano de
// core/undoMemory.ts (planUndoCeiling) no da frente e nos de trás e manda o aviso ao Output. Nenhuma regra mora aqui. Precedente: historyActions.ts.
import { useEffect, useRef } from 'react';
import type { History } from '../core/history';
import { shiftPick, type HistoryPick } from '../core/historyReplay';
import { historyBytes, planUndoCeiling, totalBytes, undoCeilingBytes, type CeilingDocument } from '../core/undoMemory';
import { effectiveCeiling, noteUndoCeiling, registerUndoCeilingBridge, undoCeilingCounters, type UndoCeilingStats } from './undoCeilingProbe';

export interface UndoCeilingDeps<T> {
  /** O documento da frente (a última renderização) e o que a sonda mede dele. */
  front: { id: number; name: string; history: History<T> };
  frontSnapshot(): unknown;
  /** Troca o histórico da frente só se ainda é `from` (um gesto no meio vence: o efeito confere de novo). */
  setFrontHistory(from: History<T>, to: History<T>): void;
  setFrontPick(change: (pick: HistoryPick) => HistoryPick): void;
  /** Os documentos de trás, como estão na hora (do depósito, não da renderização). */
  parked(): CeilingDocument<T>[];
  /** Troca o histórico de um de trás só se ainda é `from`; `removed` linhas saíram de cima (a escolha do painel desloca). */
  updateParked(id: number, from: History<T>, to: History<T>, removed: number): void;
  output(lines: readonly string[]): void;
  /** O que o programa sabe da RAM (LaunchInfo.totalMemory). */
  totalMemory: number | undefined;
}

/** `check` confere o teto (depois de um passo gravado e quando a chave de teste o muda); sem mudança, nenhum setState. */
export function useUndoCeiling<T>(deps: UndoCeilingDeps<T>): { check(): void } {
  const latest = useRef(deps);
  latest.current = deps;
  const warned = useRef<ReadonlySet<number>>(new Set());
  const api = useRef<{ check(): void } | null>(null);
  api.current ??= {
    check() {
      const d = latest.current;
      const ceiling = effectiveCeiling(undoCeilingBytes(d.totalMemory));
      const frontDoc: CeilingDocument<T> = { id: d.front.id, name: d.front.name, history: d.front.history };
      const plan = planUndoCeiling([frontDoc, ...d.parked()], d.front.id, ceiling, warned.current);
      if (plan.histories.size === 0 && plan.lines.length === 0) return;
      const originals = new Map<number, History<T>>([[frontDoc.id, frontDoc.history], ...d.parked().map((p): [number, History<T>] => [p.id, p.history])]);
      for (const [id, history] of plan.histories) {
        const removed = plan.removed.get(id) ?? 0;
        if (id === d.front.id) {
          d.setFrontHistory(originals.get(id)!, history);
          if (removed > 0) d.setFrontPick((p) => shiftPick(p, removed));
        } else d.updateParked(id, originals.get(id)!, history, removed);
      }
      warned.current = plan.warned;
      let rows = 0;
      for (const n of plan.removed.values()) rows += n;
      noteUndoCeiling(rows, plan.lines.length);
      d.output(plan.lines);
    },
  };
  useEffect(
    () =>
      registerUndoCeilingBridge({
        check: () => api.current!.check(),
        stats(): UndoCeilingStats {
          const d = latest.current;
          const docs = [d.front.history, ...d.parked().map((p) => p.history)];
          return {
            ceiling: effectiveCeiling(undoCeilingBytes(d.totalMemory)),
            total: docs.reduce((sum, h) => sum + historyBytes(h), 0),
            documentBytes: totalBytes(d.frontSnapshot()),
            steps: d.front.history.past.map((s) => s.bytes ?? 0),
            ...undoCeilingCounters(),
            onlyCurrentSteps: docs.every((h) => h.past.length <= 1),
          };
        },
      }),
    [],
  );
  return api.current;
}
