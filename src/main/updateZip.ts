// Extrai o zip de uma atualização sem carregar o arquivo na memória: o diretório central vem do fim do arquivo e cada entrada é
// descomprimida em fluxo direto para o disco (writeAtomicStream). O zip já passou pela conferência do SHA-256 do release, mas a extração
// não confia nele: caminho fora da pasta (zip-slip), tamanho que passa do declarado e quantidade absurda de arquivos são recusados.
import { createReadStream } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { PassThrough, pipeline } from 'node:stream';
import { createInflateRaw } from 'node:zlib';
import { zipCentralEntries, zipEndRecord, zipLocalDataStart } from '../core/packageFormats';
import type { ZipEntry } from '../core/packageFormats';
import { UPDATE_LIMITS } from '../core/packaging';
import { safeZipEntryPath } from '../core/updateSwap';
import { writeAtomicStream } from './atomicWrite';

/** O fluxo da entrada: bytes do zip (comprimidos ou não), descomprimidos em fluxo, parando no tamanho declarado (nada passa dele). */
async function* entryBytes(zipPath: string, start: number, entry: ZipEntry): AsyncGenerator<Uint8Array> {
  const source = createReadStream(zipPath, { start, end: start + entry.compressedSize - 1 });
  const out = new PassThrough();
  if (entry.method === 8) pipeline(source, createInflateRaw(), out, () => undefined);
  else pipeline(source, out, () => undefined);
  let total = 0;
  for await (const chunk of out as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > entry.size) {
      out.destroy();
      throw new Error(`${entry.name}: descomprime além do tamanho declarado`);
    }
    yield chunk;
  }
  if (total !== entry.size) throw new Error(`${entry.name}: tamanho diferente do declarado`);
}

/**
 * Extrai por descritor (EOCD do fim, diretório central, cada entrada por inflateRaw em fluxo) com writeAtomicStream. Recusa (lança) entrada sem
 * safeZipEntryPath, método ≠ 0/8, mais de zipEntries entradas, soma dos tamanhos > unpackedBytes, entrada que descomprime além do tamanho declarado.
 * Devolve os arquivos gravados (caminho relativo, com "/").
 */
export async function extractZip(zipPath: string, dest: string): Promise<{ files: string[] }> {
  const handle = await open(zipPath, 'r');
  let entries: ZipEntry[];
  try {
    const size = (await handle.stat()).size;
    const tailLength = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLength);
    await handle.read(tail, 0, tailLength, size - tailLength);
    const end = zipEndRecord(tail);
    if (!end) throw new Error('zip inválido: sem o diretório central (ou zip64)');
    if (end.count > UPDATE_LIMITS.zipEntries) throw new Error('zip com entradas demais');
    if (end.cdOffset + end.cdSize > size) throw new Error('zip inválido: diretório central fora do arquivo');
    const cd = Buffer.alloc(end.cdSize);
    await handle.read(cd, 0, end.cdSize, end.cdOffset);
    entries = zipCentralEntries(cd, end.count);
    // As conferências valem para o zip inteiro antes de gravar o primeiro arquivo.
    let unpacked = 0;
    for (const e of entries) {
      if (safeZipEntryPath(e.name) === null) throw new Error(`entrada de zip recusada: ${JSON.stringify(e.name)}`);
      if (!e.directory && e.method !== 0 && e.method !== 8) throw new Error(`${e.name}: método de compressão ${e.method} não aceito`);
      if (!e.directory && e.method === 0 && e.compressedSize !== e.size) throw new Error(`${e.name}: tamanhos diferentes numa entrada sem compressão`);
      unpacked += e.size;
      if (unpacked > UPDATE_LIMITS.unpackedBytes) throw new Error('o zip descompactado passa do limite');
    }
    await mkdir(dest, { recursive: true });
    const files: string[] = [];
    for (const e of entries) {
      const rel = safeZipEntryPath(e.name)!;
      const target = join(dest, ...rel.split('/'));
      if (e.directory) {
        await mkdir(target, { recursive: true });
        continue;
      }
      await mkdir(dirname(target), { recursive: true });
      const header = Buffer.alloc(30);
      await handle.read(header, 0, 30, e.localOffset);
      const start = zipLocalDataStart(header, e);
      if (start + e.compressedSize > size) throw new Error(`${e.name}: dados fora do arquivo`);
      await writeAtomicStream(target, entryBytes(zipPath, start, e), e.size);
      files.push(rel);
    }
    return { files };
  } finally {
    await handle.close();
  }
}
