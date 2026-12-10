// O único lugar do processo principal que grava arquivo: temporário na pasta do destino, fsync, troca de nome. O arquivo de antes só muda no `rename`
// (atômico na mesma pasta, também no Windows); uma falha no meio deixa o antigo intacto e nenhum temporário nosso. Só Node (sem Electron), para o Vitest testar com
// disco de verdade e com o sistema de arquivos injetado. O algoritmo é escrito uma vez (`atomicPlan`, um gerador que só descreve as operações) e tem dois
// executores: o assíncrono (`writeAtomic`) e o síncrono (`writeAtomicSync`, para as preferências que têm de estar no disco antes do `window:close`).
// O `scan` de `writeScan.test.ts` barra qualquer `writeFile`/`rename` fora deste arquivo.
import { randomBytes } from 'node:crypto';
import { constants, closeSync, fchmodSync, fsyncSync, lstatSync, openSync, readlinkSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { WriteResult } from './api';

/** As operações de disco do algoritmo, na forma síncrona. Injetável no teste (falha no meio, arquivo preso, contagem de chamadas). */
export interface AtomicFsSync {
  lstat(path: string): { isSymbolicLink(): boolean };
  realpath(path: string): string;
  readlink(path: string): string;
  stat(path: string): { mode: number; isDirectory(): boolean };
  /** flags numéricas (fs.constants) ou 'wx'; devolve o descritor. */
  open(path: string, flags: number | 'wx', mode?: number): number;
  /** Grava todos os bytes (laço até o fim; um write curto não é sucesso). */
  write(fd: number, data: Uint8Array): void;
  fchmod(fd: number, mode: number): void;
  fsync(fd: number): void;
  close(fd: number): void;
  rename(from: string, to: string): void;
  unlink(path: string): void;
  /** fsync da pasta depois da troca de nome (fora do Windows; erro ignorado). */
  fsyncDir(dir: string): void;
  sleep(ms: number): void;
}

/** A mesma lista, cada operação devolvendo Promise. */
export type AtomicFs = { [K in keyof AtomicFsSync]: (...args: Parameters<AtomicFsSync[K]>) => Promise<ReturnType<AtomicFsSync[K]>> };

/** Intervalos entre as tentativas quando o destino está preso (antivírus, prévia do Explorer): 5 tentativas a mais, ~0,5 s no total. */
export const BUSY_RETRY_DELAYS_MS: readonly number[] = [15, 30, 60, 120, 240];

/** Os descritores abertos pelo `open` assíncrono (o FileHandle fica por trás do número). */
const handles = new Map<number, FileHandle>();
const handleOf = (fd: number): FileHandle => {
  const h = handles.get(fd);
  if (!h) throw Object.assign(new Error('EBADF: bad file descriptor'), { code: 'EBADF' });
  return h;
};

/** node:fs/promises (FileHandle por trás do descritor) e setTimeout. */
export const NODE_ATOMIC_FS: AtomicFs = {
  lstat: (p) => nodeFs.lstat(p),
  realpath: (p) => nodeFs.realpath(p),
  readlink: (p) => nodeFs.readlink(p),
  stat: (p) => nodeFs.stat(p),
  open: async (p, flags, mode) => {
    const h = await nodeFs.open(p, flags, mode);
    handles.set(h.fd, h);
    return h.fd;
  },
  write: async (fd, data) => {
    const h = handleOf(fd);
    let done = 0;
    while (done < data.length) done += (await h.write(data, done, data.length - done)).bytesWritten;
  },
  fchmod: (fd, mode) => handleOf(fd).chmod(mode),
  fsync: (fd) => handleOf(fd).sync(),
  close: async (fd) => {
    const h = handleOf(fd);
    handles.delete(fd);
    await h.close();
  },
  rename: (a, b) => nodeFs.rename(a, b),
  unlink: (p) => nodeFs.unlink(p),
  fsyncDir: async (dir) => {
    const h = await nodeFs.open(dir, 'r');
    try {
      await h.sync();
    } finally {
      await h.close();
    }
  },
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
};

/** node:fs síncrono; `sleep` com Atomics.wait num SharedArrayBuffer. */
export const NODE_ATOMIC_FS_SYNC: AtomicFsSync = {
  lstat: (p) => lstatSync(p),
  realpath: (p) => realpathSync(p),
  readlink: (p) => readlinkSync(p),
  stat: (p) => statSync(p),
  open: (p, flags, mode) => openSync(p, flags, mode),
  write: (fd, data) => {
    let done = 0;
    while (done < data.length) done += writeSync(fd, data, done, data.length - done);
  },
  fchmod: (fd, mode) => fchmodSync(fd, mode),
  fsync: (fd) => fsyncSync(fd),
  close: (fd) => closeSync(fd),
  rename: (a, b) => renameSync(a, b),
  unlink: (p) => unlinkSync(p),
  fsyncDir: (dir) => {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  },
  sleep: (ms) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  },
};

type FsOp = { readonly op: keyof AtomicFsSync; readonly args: unknown[] };

/** Uma operação do plano: o executor faz a chamada e devolve o resultado (ou joga o erro de volta no gerador). */
function* call<K extends keyof AtomicFsSync>(op: K, ...args: Parameters<AtomicFsSync[K]>): Generator<FsOp, ReturnType<AtomicFsSync[K]>, unknown> {
  return (yield { op, args }) as ReturnType<AtomicFsSync[K]>;
}

const codeOf = (e: unknown): string | undefined => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : undefined;
};

/** Erros de quem está com o arquivo aberto (antivírus, prévia do Explorer): vale tentar de novo. */
const RENAME_BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

function* atomicPlan(path: string, bytes: Uint8Array, platform: NodeJS.Platform): Generator<FsOp, void, unknown> {
  const windows = platform === 'win32';
  // 1. O destino real: o link continua link e o conteúdo vai para o alvo (o temporário nasce na pasta do alvo).
  let target = path;
  let st: { isSymbolicLink(): boolean } | null = null;
  try {
    st = yield* call('lstat', path);
  } catch (e) {
    if (codeOf(e) !== 'ENOENT') throw e;
  }
  if (st?.isSymbolicLink()) {
    let real: string | null = null;
    try {
      real = yield* call('realpath', path);
    } catch (e) {
      if (codeOf(e) !== 'ENOENT') throw e;
    }
    target = real ?? resolve(dirname(path), yield* call('readlink', path));
  }
  // 2. A sonda do destino existente: não cria nem muda nada; só leitura, EISDIR e afins falham aqui, antes de haver temporário.
  let mode: number | undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      const fd = yield* call('open', target, constants.O_WRONLY);
      yield* call('close', fd);
      mode = (yield* call('stat', target)).mode & 0o7777;
      break;
    } catch (e) {
      const code = codeOf(e);
      if (code === 'ENOENT') break;
      if (code === 'EBUSY' && attempt < BUSY_RETRY_DELAYS_MS.length) {
        yield* call('sleep', BUSY_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      throw e;
    }
  }
  // 3. O temporário (nome que não colide; o que já existia não é nosso e nunca é apagado).
  const folder = dirname(target);
  let temp = '';
  let fd = -1;
  for (let attempt = 0; ; attempt++) {
    temp = join(folder, `.${basename(target)}.${randomBytes(4).toString('hex')}.tmp`);
    try {
      fd = yield* call('open', temp, 'wx');
      break;
    } catch (e) {
      if (codeOf(e) !== 'EEXIST' || attempt >= 3) throw e;
    }
  }
  let opened = true;
  try {
    // 4. Os dados no disco antes do nome trocar.
    yield* call('write', fd, bytes);
    if (!windows && mode !== undefined) {
      try {
        yield* call('fchmod', fd, mode);
      } catch {
        // permissão que não dá para copiar não impede de gravar
      }
    }
    yield* call('fsync', fd);
    opened = false;
    yield* call('close', fd);
    // 5. A troca de nome, com novas tentativas se o destino estiver preso.
    for (let attempt = 0; ; attempt++) {
      try {
        yield* call('rename', temp, target);
        break;
      } catch (e) {
        if (RENAME_BUSY.has(codeOf(e) ?? '') && attempt < BUSY_RETRY_DELAYS_MS.length) {
          yield* call('sleep', BUSY_RETRY_DELAYS_MS[attempt]!);
          continue;
        }
        throw e;
      }
    }
  } catch (e) {
    // Limpeza: no Windows o unlink de arquivo aberto falha, então fecha antes.
    if (opened) {
      try {
        yield* call('close', fd);
      } catch {
        // já fechado ou inválido
      }
    }
    for (let attempt = 0; ; attempt++) {
      try {
        yield* call('unlink', temp);
        break;
      } catch (u) {
        if ((codeOf(u) === 'EPERM' || codeOf(u) === 'EBUSY') && attempt < BUSY_RETRY_DELAYS_MS.length) {
          yield* call('sleep', BUSY_RETRY_DELAYS_MS[attempt]!);
          continue;
        }
        break;
      }
    }
    throw e;
  }
  // 6. O nome novo também chega ao disco (fora do Windows).
  if (!windows) {
    try {
      yield* call('fsyncDir', folder);
    } catch {
      // melhor esforço
    }
  }
}

/**
 * O erro como o `writeFile(path)` direto o daria: `CODE: descrição, open '<path pedido>'` (sem o nome do temporário nem do alvo). Mensagem sem caminho
 * (`ENOSPC: ..., write`) ou fora do formato fica como veio.
 */
function normalizeError(err: unknown, path: string): Error {
  const e: Error & { code?: string; path?: string; syscall?: string } = err instanceof Error ? err : new Error(String(err));
  const m = /^([A-Z0-9_]+): (.*), \w+ '.*'(?: -> '.*')?$/s.exec(e.message);
  if (m) e.message = `${m[1]}: ${m[2]}, open '${path}'`;
  e.path = path;
  e.syscall = 'open';
  return e;
}

const bytesOf = (data: Uint8Array | string): Uint8Array => (typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
const call2 = (fs: AtomicFsSync | AtomicFs, op: FsOp): unknown => (fs[op.op] as (...a: unknown[]) => unknown)(...op.args);

/**
 * Grava `data` (string = UTF-8) em `path` sem nunca deixar o arquivo de antes pela metade nem temporário na pasta.
 * Resolve quando os dados estão no disco e o nome já aponta para eles; rejeita com o erro normalizado.
 */
export async function writeAtomic(path: string, data: Uint8Array | string, fs: AtomicFs = NODE_ATOMIC_FS, platform: NodeJS.Platform = process.platform): Promise<void> {
  try {
    const gen = atomicPlan(path, bytesOf(data), platform);
    let step = gen.next();
    while (!step.done) {
      try {
        step = gen.next(await call2(fs, step.value));
      } catch (e) {
        step = gen.throw(e);
      }
    }
  } catch (e) {
    throw normalizeError(e, path);
  }
}

/** O mesmo algoritmo, síncrono: as preferências de userData que precisam estar gravadas antes do `window:close`. Lança o erro normalizado. */
export function writeAtomicSync(path: string, data: Uint8Array | string, fs: AtomicFsSync = NODE_ATOMIC_FS_SYNC, platform: NodeJS.Platform = process.platform): void {
  try {
    const gen = atomicPlan(path, bytesOf(data), platform);
    let step = gen.next();
    while (!step.done) {
      try {
        step = gen.next(call2(fs, step.value));
      } catch (e) {
        step = gen.throw(e);
      }
    }
  } catch (e) {
    throw normalizeError(e, path);
  }
}

/** O erro de gravar; `readOnly` quando é permissão e o arquivo existe sem o bit de escrita do dono (no Windows, o atributo de só leitura): o Save All o manda ao Save As. */
export function writeFailure(path: string, err: unknown): WriteResult {
  const e = err as NodeJS.ErrnoException;
  let readOnly = false;
  // O rename que falha com o arquivo gravável (EBUSY, ou EPERM/EACCES com o bit de escrita ligado) é arquivo aberto em outro programa (o original, o Explorer).
  let inUse = e.code === 'EBUSY';
  if (e.code === 'EPERM' || e.code === 'EACCES') {
    try {
      readOnly = (statSync(path).mode & 0o200) === 0;
      inUse = !readOnly;
    } catch {
      readOnly = false;
    }
  }
  return { ok: false, message: e.message, ...(readOnly ? { readOnly: true } : {}), ...(inUse ? { inUse: true } : {}) };
}

// ---- gravações do atualizador (download retomável, fluxo e troca de arquivo) ----

/** Download retomável: grava os pedaços em ordem a partir de um deslocamento. `close` faz fsync. */
export interface ChunkWriter {
  readonly written: number;
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/** Abre `path` para gravar a partir de `offset` (o arquivo é cortado ali; 0 = arquivo novo), grava os pedaços em ordem; close faz fsync. */
export async function openChunkWriter(path: string, offset: number): Promise<ChunkWriter> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('deslocamento de download inválido');
  const h = await nodeFs.open(path, offset === 0 ? 'w' : 'r+');
  let pos = offset;
  let closed = false;
  try {
    if (offset > 0) {
      // Só continua de um parcial que tem os bytes até `offset`; o que passou dali é lixo de uma queda no meio.
      if ((await h.stat()).size < offset) throw new Error('o arquivo parcial é menor que o ponto de retomada');
      await h.truncate(offset);
    }
  } catch (e) {
    await h.close();
    throw e;
  }
  return {
    get written() {
      return pos - offset;
    },
    async write(chunk) {
      let done = 0;
      while (done < chunk.length) {
        const { bytesWritten } = await h.write(chunk, done, chunk.length - done, pos + done);
        done += bytesWritten;
      }
      pos += chunk.length;
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await h.sync();
      } finally {
        await h.close();
      }
    },
  };
}

/** Grava o fluxo num temporário da mesma pasta, fsync e rename (como writeAtomic); lança e apaga o temporário acima de maxBytes. Devolve os bytes. */
export async function writeAtomicStream(path: string, chunks: AsyncIterable<Uint8Array>, maxBytes: number, mode?: number): Promise<number> {
  const temp = join(dirname(path), `.${basename(path)}.${randomBytes(4).toString('hex')}.tmp`);
  const h = await nodeFs.open(temp, 'wx', mode);
  let total = 0;
  let open = true;
  try {
    for await (const chunk of chunks) {
      total += chunk.length;
      if (total > maxBytes) throw new Error(`o arquivo passa de ${maxBytes} bytes`);
      let done = 0;
      while (done < chunk.length) done += (await h.write(chunk, done, chunk.length - done)).bytesWritten;
    }
    if (mode !== undefined) await h.chmod(mode);
    await h.sync();
    open = false;
    await h.close();
    await replaceFileAtomic(temp, path);
    return total;
  } catch (e) {
    if (open) await h.close().catch(() => undefined);
    await nodeFs.unlink(temp).catch(() => undefined);
    throw e;
  }
}

/** Renomeia `from` sobre `to` (mesma pasta ou mesmo sistema de arquivos), com as novas tentativas de BUSY_RETRY_DELAYS_MS. */
export async function replaceFileAtomic(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await nodeFs.rename(from, to);
      return;
    } catch (e) {
      if (RENAME_BUSY.has(codeOf(e) ?? '') && attempt < BUSY_RETRY_DELAYS_MS.length) {
        await NODE_ATOMIC_FS.sleep(BUSY_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      throw e;
    }
  }
}

export function replaceFileAtomicSync(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (RENAME_BUSY.has(codeOf(e) ?? '') && attempt < BUSY_RETRY_DELAYS_MS.length) {
        NODE_ATOMIC_FS_SYNC.sleep(BUSY_RETRY_DELAYS_MS[attempt]!);
        continue;
      }
      throw e;
    }
  }
}
