// Auto-Recovery, lado da interface: o relógio de 1 s, o plano (core/autoRecovery.ts: planRecovery), o texto da cópia (o mesmo do Save) e as chamadas ao main,
// que grava em userData/recovery com a gravação atômica. Nenhum passo de Desfazer, nada no documento: a cópia só lê.

import { useEffect, useRef } from 'react';
import {
  afterRecoveryCopy,
  planRecovery,
  recoveryDigest,
  recoveryDocs,
  recoveryNeedsWrite,
  seedRestored,
  EMPTY_RECOVERY_SCHEDULE,
  type RecoveryAttempt,
  type RecoveryNowResult,
  type RecoverySchedule,
} from '../core/autoRecovery';
import type { AutoRecoveryOptions } from '../core/extraOptions';
import { savedDocumentOf, type DocumentEditorState, type OpenDocuments } from '../core/openDocuments';
import type { DocumentFile } from '../core/session';
import { documentText } from './fileActions';

export interface AutoRecoveryDeps {
  /** autoRecoveryOf(preferencesRef.current.extras). */
  options(): AutoRecoveryOptions;
  /** documentTabs (um id por documento); NO_DOCUMENTS sem documento. */
  documents(): { docs: OpenDocuments; fileOf(id: number): DocumentFile };
  /** O editor do documento: o da frente pela foto estável do useMcpFrontSnapshot (a de antes do arraste); o de trás pelo guardado. */
  editorOf(id: number): DocumentEditorState;
}

export interface AutoRecovery {
  /** Aplica planRecovery agora: remove → api.recoveryRemove; copy → copyOne. Chamado pelo relógio de 1 s e a cada mudança de abas ou asterisco. */
  sync(): void;
  /** Depois do Restore: seedRestored(id, key). */
  restored(id: number, key: string): void;
  /** e2e: a cópia forçada de todos os documentos com asterisco, esperando as gravações. */
  copyNow(): Promise<RecoveryNowResult>;
}

const CLOCK_MS = 1000;

export function useAutoRecovery(deps: AutoRecoveryDeps): AutoRecovery {
  const latestDeps = useRef(deps);
  latestDeps.current = deps;
  const schedule = useRef<RecoverySchedule>(EMPTY_RECOVERY_SCHEDULE);
  /** Um documento só tem uma cópia em andamento por vez: a próxima espera o próximo plano. */
  const inFlight = useRef(new Map<number, Promise<unknown>>());
  const api = window.host;

  /** Uma cópia. \`ms\` é só o que tomou da thread da interface: ler o documento, montar o texto, o digest e o envio ao main (a Promise já devolvida). */
  async function copyOne(id: number): Promise<RecoveryNowResult['copies'][number] | null> {
    const slot = schedule.current.get(id);
    if (!slot) return null;
    const { documents, editorOf } = latestDeps.current;
    const { fileOf } = documents();
    const file = fileOf(id);
    const fontsWait = { ms: 0 };
    const t0 = performance.now();
    const text = await documentText(savedDocumentOf(editorOf(id)), fontsWait);
    const digest = recoveryDigest(text);
    let ms = performance.now() - t0 - fontsWait.ms;
    let attempt: RecoveryAttempt;
    let wrote = false;
    if (!recoveryNeedsWrite(slot, digest)) attempt = { kind: 'unchanged' };
    else {
      const t1 = performance.now();
      const pending = api.recoveryWrite({ docId: id, text, originalPath: file.path, name: file.name, ...(slot.replaces !== undefined ? { replaces: slot.replaces } : {}) });
      ms += performance.now() - t1;
      const result = await pending.catch(() => ({ ok: false as const, message: 'failed' }));
      attempt = result.ok ? { kind: 'written', digest } : { kind: 'failed' };
      wrote = result.ok;
      // O documento fechou (ou ficou sem asterisco) durante a gravação: o plano já o tirou do agendamento sem saber da cópia nova, que fica órfã.
      if (result.ok && !schedule.current.has(id)) void api.recoveryRemove(id);
    }
    schedule.current = afterRecoveryCopy(schedule.current, id, Date.now(), attempt);
    return { id, name: file.name, ms, wrote };
  }

  /** Começa a cópia do documento se não há outra em andamento; devolve a Promise (ou a que já corria). */
  function startCopy(id: number): Promise<RecoveryNowResult['copies'][number] | null> {
    const running = inFlight.current.get(id);
    if (running) return running as Promise<RecoveryNowResult['copies'][number] | null>;
    const p = copyOne(id)
      .catch(() => null)
      .finally(() => inFlight.current.delete(id));
    inFlight.current.set(id, p);
    return p;
  }

  function apply(force: boolean): { copy: readonly number[] } {
    const { documents, options } = latestDeps.current;
    const { docs, fileOf } = documents();
    const plan = planRecovery(schedule.current, recoveryDocs(docs, fileOf), Date.now(), options(), force);
    schedule.current = plan.schedule;
    for (const id of plan.remove) void api.recoveryRemove(id);
    return plan;
  }

  const sync = () => {
    for (const id of apply(false).copy) void startCopy(id);
  };
  const latestSync = useRef(sync);
  latestSync.current = sync;

  useEffect(() => {
    const timer = setInterval(() => latestSync.current(), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  const restored = (id: number, key: string) => {
    schedule.current = seedRestored(schedule.current, id, Date.now(), latestDeps.current.options(), key);
  };

  const copyNow = async (): Promise<RecoveryNowResult> => {
    await Promise.all([...inFlight.current.values()]);
    const { copy } = apply(true);
    const done = await Promise.all(copy.map((id) => startCopy(id)));
    return { copies: done.filter((c): c is NonNullable<typeof c> => c !== null) };
  };

  return { sync, restored, copyNow };
}
