// A pasta userData/recovery do Auto-Recovery: grava, lista, apaga e encerra a sessão. Sem Electron: só `node:*` e o atomicWrite
//, para testar com disco de verdade. Nunca grava no arquivo do usuário: do original só faz `stat`.
//
import { readdirSync, unlinkSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  isRecoveryKey,
  keyOfSession,
  parseRecoveryMeta,
  recoveryFileOf,
  recoveryKey,
  serializeRecoveryMeta,
  type RecoveryListing,
  type RecoveryWriteRequest,
  type RecoveryWriteResult,
} from '../core/autoRecovery';
import { writeAtomic } from './atomicWrite';

export interface RecoveryStoreDeps {
  /** userData/recovery (criada na primeira gravação). */
  readonly dir: string;
  /** recoverySessionId da partida. */
  readonly session: string;
  readonly now: () => number;
  /** Para o teste injetar falhas; padrão writeAtomic. */
  readonly write?: (path: string, data: string) => Promise<void>;
}

export interface RecoveryStore {
  /** mkdir; writeAtomic(<key>.nfl); stat do originalPath (só stat); writeAtomic(<key>.json); com `replaces` válido e de outra sessão, apaga o par antigo. Uma gravação por chave por vez (fila). Erro → { ok: false } sem lançar. Depois do endSessionSync → { ok: false } sem gravar. */
  write(req: RecoveryWriteRequest): Promise<RecoveryWriteResult>;
  /** Apaga o par desta sessão do documento (ENOENT ignorado), depois da gravação em andamento dele. */
  remove(docId: number): Promise<void>;
  /** As cópias das OUTRAS sessões (agrupadas por chave), com os textos lidos e o mtime de agora do original; apaga os temporários largados por uma queda. */
  list(): Promise<RecoveryListing[]>;
  /** Apaga os pares das chaves (válidas e de outra sessão). */
  discard(keys: readonly string[]): Promise<void>;
  /** Saída normal: apaga (síncrono) os pares desta sessão e recusa gravações novas; uma gravação que termina depois apaga o que gravou. As das outras sessões ficam. */
  endSessionSync(): void;
}

/** `.<key>.nfl.<8 hex>.tmp` (o temporário do writeAtomic de uma cópia); devolve a chave. */
const tempKeyOf = (name: string): string | null => {
  const m = /^\.(.+)\.(?:nfl|json)\.[0-9a-f]{8}\.tmp$/.exec(name);
  return m && isRecoveryKey(m[1]!) ? m[1]! : null;
};

const missing = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT';

export function createRecoveryStore(deps: RecoveryStoreDeps): RecoveryStore {
  const { dir, session, now } = deps;
  const write = deps.write ?? ((path: string, data: string) => writeAtomic(path, data));
  const queues = new Map<string, Promise<unknown>>();
  let ended = false;

  const pathOf = (key: string, kind: 'nfl' | 'json'): string => join(dir, `${key}.${kind}`);

  /** Uma operação por chave por vez: a próxima espera a anterior (que erra ou não). */
  const enqueue = <T>(key: string, job: () => Promise<T>): Promise<T> => {
    const run = (queues.get(key) ?? Promise.resolve()).then(job, job);
    const tail = run.catch(() => undefined);
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run;
  };

  const removePair = async (key: string): Promise<void> => {
    for (const kind of ['nfl', 'json'] as const) {
      try {
        await unlink(pathOf(key, kind));
      } catch (e) {
        if (!missing(e)) throw e;
      }
    }
  };
  const removePairSync = (key: string): void => {
    for (const kind of ['nfl', 'json'] as const) {
      try {
        unlinkSync(pathOf(key, kind));
      } catch {
        // já sumiu ou não dá para apagar agora: a próxima abertura a mostra e o Discard a apaga
      }
    }
  };

  return {
    write(req) {
      if (ended) return Promise.resolve({ ok: false, message: 'The session has ended.' });
      const key = recoveryKey(session, req.docId);
      return enqueue(key, async (): Promise<RecoveryWriteResult> => {
        try {
          if (ended) return { ok: false, message: 'The session has ended.' };
          await mkdir(dir, { recursive: true });
          await write(pathOf(key, 'nfl'), req.text);
          let originalMtime: number | null = null;
          if (req.originalPath !== null) {
            try {
              originalMtime = Math.trunc((await stat(req.originalPath)).mtimeMs);
            } catch {
              originalMtime = null;
            }
          }
          await write(pathOf(key, 'json'), serializeRecoveryMeta({ originalPath: req.originalPath, name: req.name, copiedAt: now(), originalMtime }));
          if (ended) {
            removePairSync(key);
            return { ok: false, message: 'The session has ended.' };
          }
          if (req.replaces !== undefined && isRecoveryKey(req.replaces) && !keyOfSession(req.replaces, session)) await removePair(req.replaces);
          return { ok: true, key };
        } catch (e) {
          return { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
      });
    },

    remove(docId) {
      const key = recoveryKey(session, docId);
      return enqueue(key, async () => {
        try {
          await removePair(key);
        } catch {
          // tenta de novo na saída normal
        }
      });
    },

    async list() {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        return [];
      }
      const keys = new Set<string>();
      for (const name of names) {
        const tempKey = tempKeyOf(name);
        if (tempKey !== null) {
          // O temporário da sessão de agora é de uma gravação em andamento: fica.
          if (!keyOfSession(tempKey, session)) await unlink(join(dir, name)).catch(() => undefined);
          continue;
        }
        const file = recoveryFileOf(name);
        if (file && !keyOfSession(file.key, session)) keys.add(file.key);
      }
      const out: RecoveryListing[] = [];
      for (const key of [...keys].sort()) {
        const nflText = await readFile(pathOf(key, 'nfl'), 'utf8').catch(() => null);
        const metaText = await readFile(pathOf(key, 'json'), 'utf8').catch(() => null);
        const nflMtime = await stat(pathOf(key, 'nfl')).then((s) => Math.trunc(s.mtimeMs)).catch(() => null);
        let originalMtimeNow: number | null = null;
        const meta = metaText === null ? null : parseRecoveryMeta(metaText);
        if (meta?.ok && meta.meta.originalPath !== null) originalMtimeNow = await stat(meta.meta.originalPath).then((s) => Math.trunc(s.mtimeMs)).catch(() => null);
        out.push({ key, metaText, nflText, nflMtime, originalMtimeNow });
      }
      return out;
    },

    async discard(keys) {
      for (const key of keys) {
        if (!isRecoveryKey(key) || keyOfSession(key, session)) continue;
        await removePair(key).catch(() => undefined);
      }
    },

    endSessionSync() {
      ended = true;
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return;
      }
      for (const name of names) {
        const tempKey = tempKeyOf(name);
        if (tempKey !== null) {
          if (keyOfSession(tempKey, session)) {
            try {
              unlinkSync(join(dir, name));
            } catch {
              // o temporário é da gravação em andamento, que se apaga sozinha ao ver `ended`
            }
          }
          continue;
        }
        const file = recoveryFileOf(name);
        if (file && keyOfSession(file.key, session)) removePairSync(file.key);
      }
    },
  };
}
