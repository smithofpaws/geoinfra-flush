// As fontes do sistema. O processo principal só lista os arquivos e entrega os bytes; ler os nomes (readFontFaces) e tudo o mais
// é do core (src/core/text). Windows: %WINDIR%\Fonts e as fontes do usuário; Linux: fc-list, senão as pastas do fontconfig.
import { execFile } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFontFaces, type FontFaceInfo } from '../core/text/sfnt';
import { preferUserFaces } from '../core/text/userFonts';
import { listUserFonts, positionalReader } from './userFonts';

const EXTENSIONS = /\.(ttf|otf|ttc|otc)$/i;

/** Os arquivos de fonte de uma pasta, com as subpastas. Nunca lança. */
async function walk(dir: string, out: string[], depth = 0): Promise<void> {
  if (depth > 6) return;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory()) await walk(path, out, depth + 1);
    else if (EXTENSIONS.test(e.name)) out.push(path);
  }
}

/** Linux: o que o fontconfig diz que está instalado; sem fc-list, volta vazio (quem chama cai nas pastas). */
function fcList(): Promise<string[]> {
  return new Promise((resolve) => {
    execFile('fc-list', ['--format', '%{file}\n'], { timeout: 8000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve([]);
      resolve([...new Set(stdout.split('\n').map((l) => l.trim()).filter((l) => EXTENSIONS.test(l)))]);
    });
  });
}

async function fontFiles(): Promise<string[]> {
  const out: string[] = [];
  if (process.platform === 'win32') {
    const windir = process.env.WINDIR ?? process.env.SystemRoot ?? 'C:\\Windows';
    await walk(join(windir, 'Fonts'), out);
    if (process.env.LOCALAPPDATA) await walk(join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'), out);
    return out;
  }
  const listed = process.platform === 'linux' ? await fcList() : [];
  if (listed.length > 0) return listed;
  const home = homedir();
  for (const d of ['/usr/share/fonts', '/usr/local/share/fonts', '/Library/Fonts', '/System/Library/Fonts', join(home, '.fonts'), join(home, '.local', 'share', 'fonts'), join(home, 'Library', 'Fonts')]) await walk(d, out);
  return out;
}

let catalog: Promise<readonly FontFaceInfo[]> | null = null;
const known = new Set<string>();
/** Famílias escondidas (só o roteiro e2e: a máquina "sem a fonte" para provar as embutidas); minúsculas. */
const hidden = new Set<string>();

/** Esconde as famílias do catálogo (e dos arquivos que o renderer pode ler) até o próximo pedido; o catálogo é lido de novo. Só o roteiro e2e chama (ação `hideFonts`). */
export function setHiddenFontFamilies(families: readonly string[]): void {
  hidden.clear();
  for (const f of families) hidden.add(f.toLowerCase());
  catalog = null;
  known.clear();
  userCatalog = null;
  userKnown.clear();
}

// As fontes que o usuário carregou (<userData>/fonts), com cache à parte: guardar uma não relê %WINDIR%\Fonts. As famílias escondidas (e2e) não valem aqui:
// a máquina "sem a fonte" é a do sistema, a carregada é a escolha explícita do usuário.
let userDir: string | null = null;
let userCatalog: Promise<readonly FontFaceInfo[]> | null = null;
const userKnown = new Set<string>();

/** A pasta das fontes carregadas (null = desligada: screenshot e compare sem userData próprio). */
export function setUserFontsDir(dir: string | null): void {
  userDir = dir;
  userCatalog = null;
  userKnown.clear();
}
export const userFontsDir = (): string | null => userDir;

/** As faces das fontes carregadas, lidas de novo depois de `invalidateUserFonts`. Nunca rejeita. */
export function listLoadedFonts(): Promise<readonly FontFaceInfo[]> {
  userCatalog ??= (async () => {
    const faces = userDir === null ? [] : await listUserFonts(userDir);
    userKnown.clear();
    for (const f of faces) userKnown.add(f.file);
    return faces;
  })();
  return userCatalog;
}

/** Depois de guardar ou apagar arquivo da pasta. */
export function invalidateUserFonts(): void {
  userCatalog = null;
}

/** O catálogo do IPC: as carregadas na frente, o sistema atrás (o mesmo PostScript: vale a carregada). */
export async function listAllFonts(): Promise<readonly FontFaceInfo[]> {
  const [user, system] = await Promise.all([listLoadedFonts(), listSystemFonts()]);
  return user.length === 0 ? system : preferUserFaces(user, system);
}

/** As faces das fontes do sistema, lidas uma vez por sessão. Nunca rejeita. */
export function listSystemFonts(): Promise<readonly FontFaceInfo[]> {
  catalog ??= (async () => {
    const faces: FontFaceInfo[] = [];
    try {
      for (const file of await fontFiles()) {
        let fd = -1;
        try {
          fd = openSync(file, 'r');
          const kept = readFontFaces(positionalReader(fd), fstatSync(fd).size, file).filter((f) => !hidden.has(f.family.toLowerCase()));
          faces.push(...kept);
          if (kept.length > 0) known.add(file);
        } catch {
          // arquivo ilegível ou em uso: fica de fora
        } finally {
          if (fd >= 0) closeSync(fd);
        }
      }
    } catch {
      // o catálogo vazio faz o texto cair nas fontes de dispositivo que existirem
    }
    return faces;
  })();
  return catalog;
}

/** Os bytes de um arquivo que está no catálogo; outro caminho → null (o renderer não lê o disco por aqui). Nunca rejeita. */
export async function readCatalogFont(file: string): Promise<Uint8Array | null> {
  try {
    await Promise.all([listSystemFonts(), listLoadedFonts()]);
    if (typeof file !== 'string' || !(known.has(file) || userKnown.has(file)) || !existsSync(file)) return null;
    return new Uint8Array(await readFile(file));
  } catch {
    return null;
  }
}
