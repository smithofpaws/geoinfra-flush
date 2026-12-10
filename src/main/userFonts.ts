// As fontes que o usuário carregou pela Font Mapping (Load Font File...), guardadas em <userData>/fonts. Só Node (sem Electron), para o Vitest testar com
// pasta temporária. A regra (nome do arquivo, o que apagar, conferência) é de src/core/text/userFonts.ts; aqui só se lê, grava (writeAtomic) e apaga.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { FONT_FILE_EXTENSIONS, checkFontFile, userFontPlan } from '../core/text/userFonts';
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
      const plan = userFontPlan(known, checked.faces, basename(path));
      const target = join(dir, plan.fileName);
      await mkdir(dir, { recursive: true });
      await writeAtomic(target, bytes);
      stored.push(target);
      for (const file of plan.remove) {
        try {
          await unlink(file);
          removed.push(file);
        } catch {
          // já tinha sumido
        }
      }
      known = [...known.filter((f) => !plan.remove.includes(f.file) && f.file !== target), ...readFacesOf(target)];
    } catch (err) {
      failed.push({ path, message: (err as Error).message });
    }
  }
  return { stored, removed, failed };
}
