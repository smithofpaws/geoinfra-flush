// O disco do atualizador: as portas de arquivo do createUpdater em cima de node:fs e do atomicWrite.ts (toda gravação passa por ele).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises';
import { UPDATE_LIMITS } from '../core/packaging';
import { openChunkWriter, replaceFileAtomic, replaceFileAtomicSync, writeAtomic, writeAtomicStream, writeAtomicSync } from './atomicWrite';
import { extractZip } from './updateZip';
import type { UpdateFiles } from './updater';

const missing = (e: unknown): boolean => (e as { code?: string } | null)?.code === 'ENOENT';

export function nodeUpdateFiles(): UpdateFiles {
  return {
    read: async (path) => {
      try {
        return await readFile(path, 'utf8');
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    exists: async (path) => {
      try {
        await stat(path);
        return true;
      } catch {
        return false;
      }
    },
    rm: async (path) => {
      // O fs do Electron trata *.asar como pasta e abre (e guarda aberto) o arquivo ao percorrê-lo: apagar a .old com isso ligado dá EBUSY no app.asar.
      const proc = process as NodeJS.Process & { noAsar?: boolean };
      const before = proc.noAsar;
      proc.noAsar = true;
      try {
        await rm(path, { recursive: true, force: true, maxRetries: 50, retryDelay: 200 });
      } finally {
        proc.noAsar = before;
      }
    },
    mkdir: async (path) => void (await mkdir(path, { recursive: true })),
    stat: async (path) => {
      try {
        return { size: (await stat(path)).size };
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    sha256: async (path) => {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
      return hash.digest('hex');
    },
    openChunkWriter,
    writeAtomic: (path, text) => writeAtomic(path, text),
    writeAtomicSync: (path, text) => writeAtomicSync(path, text),
    replaceFileAtomic,
    replaceFileAtomicSync,
    copyTo: async (from, to, mode) => void (await writeAtomicStream(to, createReadStream(from) as AsyncIterable<Uint8Array>, UPDATE_LIMITS.packageBytes, mode)),
    extractZip,
    readExecutableHead: async (path) => {
      let handle;
      try {
        handle = await open(path, 'r');
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
      try {
        const buf = Buffer.alloc(4096);
        const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
        return buf.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
  };
}
