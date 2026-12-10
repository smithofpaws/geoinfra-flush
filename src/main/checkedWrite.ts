// A gravação do MCP que nunca deixa arquivo pela metade: caminho absoluto, a pasta tem de existir (nunca é criada), arquivo que já existe só com
// `overwrite`, gravação por `writeAtomic` (temporário na mesma pasta, fsync e `rename` por cima). Só Node (sem Electron), para o Vitest testar com disco de verdade. Quem decide o texto
// do erro é o core (writeFailureText); aqui só se classifica o errno.
import { dirname, isAbsolute } from 'node:path';
import { NODE_ATOMIC_FS, writeAtomic, type AtomicFs } from './atomicWrite';
import { writeFailureCode, type McpWriteFailureCode } from '../core/mcp/files';

export type CheckedWriteResult = { readonly ok: true } | { readonly ok: false; readonly code: McpWriteFailureCode; readonly message: string };

const failure = (error: unknown, fallback?: McpWriteFailureCode): CheckedWriteResult => {
  const e = error as { code?: unknown; message?: unknown };
  const code = typeof e?.code === 'string' ? e.code : undefined;
  return { ok: false, code: fallback ?? writeFailureCode(code), message: typeof e?.message === 'string' ? e.message : String(error) };
};

/**
 * isAbsolute(path) (node:path) senão 'relative', sem tocar o disco → stat(dirname): não existe ou não é pasta → 'noFolder' (a pasta nunca é criada) →
 * stat(path): pasta → 'isFolder'; existe e !overwrite → 'exists' → `writeAtomic` (atomicWrite.ts: temporário, fsync, rename; apaga o temporário em toda falha).
 * Erro da gravação: o código de writeFailureCode(err.code).
 */
export async function writeFileChecked(path: string, data: Uint8Array | string, opts: { readonly overwrite: boolean }, fs: AtomicFs = NODE_ATOMIC_FS): Promise<CheckedWriteResult> {
  if (!isAbsolute(path)) return { ok: false, code: 'relative', message: 'The path is not absolute.' };
  const folder = dirname(path);
  try {
    if (!(await fs.stat(folder)).isDirectory()) return { ok: false, code: 'noFolder', message: `"${folder}" is not a folder.` };
  } catch (e) {
    return failure(e);
  }
  try {
    const existing = await fs.stat(path);
    if (existing.isDirectory()) return { ok: false, code: 'isFolder', message: `"${path}" is a folder.` };
    if (!opts.overwrite) return { ok: false, code: 'exists', message: `"${path}" already exists.` };
  } catch (e) {
    // Não existir é o caso normal; outro erro de stat (permissão) é da gravação.
    if ((e as { code?: unknown })?.code !== 'ENOENT') return failure(e);
  }
  try {
    await writeAtomic(path, data, fs);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}
