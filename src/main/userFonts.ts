// As fontes que o usuário carregou pela Font Mapping (Load Font File...), guardadas em <userData>/fonts. Só Node (sem Electron), para o Vitest testar com
// pasta temporária. A regra (nome do arquivo, o que apagar, conferência) é de src/core/text/userFonts.ts; aqui só se lê, grava (writeAtomic) e apaga.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { FONT_FILE_EXTENSIONS, checkFontFile, fontFileSizeProblem, userFontPlan, type FontLoadResult } from '../core/text/userFonts';
import { readFontFaces, type FontFaceInfo } from '../core/text/sfnt';
import { writeAtomic } from './atomicWrite';

/** Lê só o pedaço pedido do arquivo (o diretório de tabelas e as tabelas pequenas), sem carregá-lo inteiro. */
export function positionalReader(fd: number): (offset: number, length: number) => Uint8Array {
  return (offset, length) => {
    const buf = Buffer.alloc(length);
    const n = readSync(fd, buf, 0, length, offset);
    return n === length ? buf : buf.subarray(0, n);
  };
}

/** As faces de um arquivo de fonte do disco; [] se não abre. Nunca lança. */
export function readFacesOf(file: string): FontFaceInfo[] {
  let fd = -1;
  try {
    fd = openSync(file, 'r');
    return readFontFaces(positionalReader(fd), fstatSync(fd).size, file);
  } catch {
    return [];
  } finally {
    if (fd >= 0) closeSync(fd);
  }
}

const isFontName = (name: string): boolean => FONT_FILE_EXTENSIONS.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase());

/** As faces das fontes guardadas em `dir`; pasta ausente (ou ilegível) = []; arquivo que sumiu ou não abre fica de fora. Nunca rejeita. */
export async function listUserFonts(dir: string): Promise<readonly FontFaceInfo[]> {
  try {
    const names = (await readdir(dir)).filter(isFontName).sort();
    return names.flatMap((name) => readFacesOf(join(dir, name)));
  } catch {
    return [];
  }
}

export interface StoreUserFontsResult {
  readonly stored: readonly string[];
  readonly removed: readonly string[];
  readonly failed: readonly { readonly path: string; readonly message: string }[];
}

/**
 * Guarda os bytes já conferidos (`faces` = o que checkFontFile achou) em `dir` por writeAtomic e apaga o que o plano manda (outro arquivo com o mesmo PostScript).
 * `known` = o que já está guardado. Devolve o arquivo guardado, o que foi apagado, as faces relidas dele e o `known` de depois. Lança se não grava; o que não se apaga fica.
 */
async function storeCheckedFont(
  dir: string,
  bytes: Uint8Array,
  faces: readonly FontFaceInfo[],
  sourceName: string,
  known: readonly FontFaceInfo[],
): Promise<{ readonly target: string; readonly removed: readonly string[]; readonly faces: readonly FontFaceInfo[]; readonly known: readonly FontFaceInfo[] }> {
  const plan = userFontPlan(known, faces, sourceName);
  const target = join(dir, plan.fileName);
  await mkdir(dir, { recursive: true });
  await writeAtomic(target, bytes);
  const removed: string[] = [];
  for (const file of plan.remove) {
    try {
      await unlink(file);
      removed.push(file);
    } catch {
      // já tinha sumido
    }
  }
  const stored = readFacesOf(target);
  return { target, removed, faces: stored.length > 0 ? stored : faces.map((f) => ({ ...f, file: target })), known: [...known.filter((f) => !plan.remove.includes(f.file) && f.file !== target), ...stored] };
}

/**
 * Guarda cada arquivo de `paths` em `dir` (relê, confere, grava por writeAtomic) e depois apaga o que o plano manda (outro arquivo com o mesmo PostScript). `existing` = o
 * que já está guardado. Um arquivo que falha não impede os outros. Nunca rejeita.
 */
export async function storeUserFonts(dir: string, paths: readonly string[], existing: readonly FontFaceInfo[]): Promise<StoreUserFontsResult> {
  const stored: string[] = [];
  const removed: string[] = [];
  const failed: { path: string; message: string }[] = [];
  let known = existing;
  for (const path of paths) {
    try {
      const bytes = new Uint8Array(await readFile(path));
      const checked = checkFontFile(bytes, path);
      if (!checked.ok) throw new Error(checked.problem === 'tooLarge' ? 'The font file is too large.' : 'Not a valid font file.');
      const done = await storeCheckedFont(dir, bytes, checked.faces, basename(path), known);
      stored.push(done.target);
      removed.push(...done.removed);
      known = done.known;
    } catch (err) {
      failed.push({ path, message: (err as Error).message });
    }
  }
  return { stored, removed, failed };
}

/**
 * Carregar uma fonte por um caminho dado, sem janela: stat (ENOENT ou ENOTDIR → 'missing'; outro erro → 'unreadable' com a mensagem; pasta → 'folder'; o que não é arquivo
 * comum → 'invalid'; fontFileSizeProblem) → os bytes → checkFontFile → `dir` null → 'storeFailed' → guarda como o OK da Font Mapping (storeCheckedFont sobre `existing`) → as faces
 * relidas do arquivo guardado. Nunca rejeita; a falha não grava nada na pasta e nunca devolve bytes nem texto do arquivo.
 */
export async function loadUserFontFile(dir: string | null, path: string, existing: readonly FontFaceInfo[]): Promise<FontLoadResult> {
  const name = basename(path);
  const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
  try {
    let size: number;
    try {
      const info = await stat(path);
      if (info.isDirectory()) return { ok: false, name, problem: 'folder' };
      if (!info.isFile()) return { ok: false, name, problem: 'invalid' };
      size = info.size;
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      return code === 'ENOENT' || code === 'ENOTDIR' ? { ok: false, name, problem: 'missing' } : { ok: false, name, problem: 'unreadable', message: messageOf(err) };
    }
    const sizeProblem = fontFileSizeProblem(size);
    if (sizeProblem) return { ok: false, name, problem: sizeProblem };
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(path));
    } catch (err) {
      return { ok: false, name, problem: 'unreadable', message: messageOf(err) };
    }
    const checked = checkFontFile(bytes, path);
    if (!checked.ok) return { ok: false, name, problem: checked.problem };
    if (dir === null) return { ok: false, name, problem: 'storeFailed', message: 'The font folder is not available.' };
    try {
      const done = await storeCheckedFont(dir, bytes, checked.faces, name, existing);
      return { ok: true, name, stored: done.target, removed: done.removed, faces: done.faces };
    } catch (err) {
      return { ok: false, name, problem: 'storeFailed', message: messageOf(err) };
    }
  } catch (err) {
    return { ok: false, name, problem: 'unreadable', message: messageOf(err) };
  }
}
