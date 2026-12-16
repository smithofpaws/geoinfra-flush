// "Load Font File..." da Font Mapping (só do Flush, sem comparação possível no original): o usuário escolhe um .otf/.ttf/.ttc/.otc, a linha se resolve (PostScript
// igual) ou a fonte vira a substituta, e no OK o arquivo é copiado para <userData>/fonts e passa a valer como uma instalada. Toda a regra mora aqui (puro, sem Node:
// extensão e nome por texto); o main só lê, guarda e apaga. Regra registrada ("Load Font File.").
import { faceStyleName, type FontMappingRow, type FontStyleName } from './fonts';
import { parseFontFile, readFontFaces, type FontFaceInfo } from './sfnt';

export const LOAD_FONT_FILE_LABEL = 'Load Font File...';
export const USER_FONTS_FOLDER = 'fonts';
/** Cabe qualquer fonte de texto comum; a Noto CJK super-OTC fica de fora. */
export const USER_FONT_MAX_BYTES = 64 * 1024 * 1024;
export const FONT_FILE_EXTENSIONS: readonly string[] = ['otf', 'ttf', 'ttc', 'otc'];
export const FONT_FILE_FILTERS: readonly { readonly name: string; readonly extensions: readonly string[] }[] = [
  { name: 'Font Files (*.otf, *.ttf, *.ttc, *.otc)', extensions: FONT_FILE_EXTENSIONS },
  { name: 'All Files (*.*)', extensions: ['*'] },
];

export type FontFileProblem = 'invalid' | 'tooLarge';
/** O que o main devolve do Load Font File... (null = Cancel). `faces[].file` = o caminho escolhido. */
export type FontFilePick =
  | { readonly ok: true; readonly path: string; readonly name: string; readonly faces: readonly FontFaceInfo[] }
  | { readonly ok: false; readonly name: string; readonly problem: FontFileProblem };
type OkPick = Extract<FontFilePick, { ok: true }>;

/** Antes de ler (stat): 0 bytes = 'invalid', acima do teto = 'tooLarge'. */
export function fontFileSizeProblem(size: number): FontFileProblem | null {
  if (!(size > 0)) return 'invalid';
  return size > USER_FONT_MAX_BYTES ? 'tooLarge' : null;
}

/** Os bytes inteiros: as faces (readFontFaces) que parseFontFile abre; nenhuma = 'invalid'. Nunca lança. */
export function checkFontFile(bytes: Uint8Array, file: string): { readonly ok: true; readonly faces: readonly FontFaceInfo[] } | { readonly ok: false; readonly problem: FontFileProblem } {
  try {
    const size = fontFileSizeProblem(bytes.length);
    if (size) return { ok: false, problem: size };
    const faces = readFontFaces((offset, length) => bytes.subarray(offset, offset + length), bytes.length, file).filter((f) => parseFontFile(bytes, f.index, file) !== null);
    return faces.length > 0 ? { ok: true, faces } : { ok: false, problem: 'invalid' };
  } catch {
    return { ok: false, problem: 'invalid' };
  }
}

export function fontFileProblemText(name: string, problem: FontFileProblem): string {
  return problem === 'tooLarge' ? `"${name}" is too large to load as a font (the limit is ${USER_FONT_MAX_BYTES / (1024 * 1024)} MB).` : `"${name}" is not a valid font file.`;
}

/** O que pode dar errado ao carregar uma fonte por um caminho dado (sem janela), além do que a janela de abrir já confere. */
export type FontLoadProblem = FontFileProblem | 'missing' | 'folder' | 'unreadable' | 'storeFailed';

/** O que o main devolve ao carregar uma fonte por caminho. `stored` = o arquivo em <userData>/fonts, `removed` = os que o mais recente substituiu, `faces[].file` = `stored`. `name` = o nome do arquivo dado. */
export type FontLoadResult =
  | { readonly ok: true; readonly name: string; readonly stored: string; readonly removed: readonly string[]; readonly faces: readonly FontFaceInfo[] }
  | { readonly ok: false; readonly name: string; readonly problem: FontLoadProblem; readonly message?: string };

/** O aviso de um arquivo de fonte que não foi guardado (o OK da Font Mapping e o carregamento por caminho dizem o mesmo). */
export function fontStoreFailureText(name: string, message: string): string {
  return `Could not save the font file "${name}".${message === '' ? '' : ` ${message}`}`;
}

/** A recusa em inglês: as da janela de abrir, e o arquivo que não existe, a pasta, a leitura e a gravação. */
export function fontLoadFailureText(path: string, failure: Extract<FontLoadResult, { ok: false }>): string {
  switch (failure.problem) {
    case 'invalid':
    case 'tooLarge':
      return fontFileProblemText(failure.name, failure.problem);
    case 'missing':
      return `File "${path}" does not exist.`;
    case 'folder':
      return `"${path}" is a folder.`;
    case 'unreadable':
      return `Could not read "${failure.name}".${failure.message ? ` ${failure.message}` : ''}`;
    case 'storeFailed':
      return fontStoreFailureText(failure.name, failure.message ?? '');
  }
}

/** A face que vale para a linha: a do PostScript igual (exact), senão a primeira. null sem faces. */
export function faceForRow(missing: string, faces: readonly FontFaceInfo[]): { readonly face: FontFaceInfo; readonly exact: boolean } | null {
  const hit = faces.find((f) => f.postScript === missing && missing !== '');
  if (hit) return { face: hit, exact: true };
  return faces[0] ? { face: faces[0], exact: false } : null;
}

const styleOf = (f: Pick<FontFaceInfo, 'bold' | 'italic'>): FontStyleName => (f.bold ? (f.italic ? 'Bold Italic' : 'Bold') : f.italic ? 'Italic' : 'Regular');

/**
 * A linha `index` depois do Load: PostScript igual resolve a linha (família da face, estilo da face em `loaded.styleLabel`, sem substituta); senão a face vira a
 * substituta (família e estilo pelos flags, como uma instalada escolhida na lista). As outras linhas ficam iguais. Novo array.
 */
export function applyLoadedFont(rows: readonly FontMappingRow[], index: number, pick: OkPick): readonly FontMappingRow[] {
  const target = rows[index];
  const hit = target && faceForRow(target.missing, pick.faces);
  if (!target || !hit) return [...rows];
  const { face, exact } = hit;
  const loaded = { path: pick.path, postScript: face.postScript, styleLabel: faceStyleName(face), exact };
  const next: FontMappingRow = { missing: target.missing, mappedTo: face.family, style: exact ? '' : styleOf(face), loaded };
  return rows.map((r, i) => (i === index ? next : r));
}

/** Carregadas na frente; as do catálogo com o mesmo PostScript saem (main: usuário sobre sistema; janela: pendentes sobre o catálogo). */
export function preferUserFaces(user: readonly FontFaceInfo[], rest: readonly FontFaceInfo[]): readonly FontFaceInfo[] {
  const taken = new Set(user.map((f) => f.postScript));
  return [...user, ...rest.filter((f) => !taken.has(f.postScript))];
}

/** O catálogo da janela aberta: as faces de cada Load (o mais recente vence) sobre o catálogo. */
export function withLoadedFaces(catalog: readonly FontFaceInfo[], picks: readonly OkPick[]): readonly FontFaceInfo[] {
  const seen = new Set<string>();
  const user: FontFaceInfo[] = [];
  for (const p of [...picks].reverse()) {
    const mine = p.faces.filter((f) => !seen.has(f.postScript));
    for (const f of p.faces) seen.add(f.postScript);
    user.push(...mine);
  }
  return preferUserFaces(user, catalog);
}

/** Os caminhos que o OK guarda: os `loaded.path` das linhas finais, sem repetir, na ordem das linhas. */
export function fontsToStore(rows: readonly FontMappingRow[]): readonly string[] {
  return [...new Set(rows.flatMap((r) => (r.loaded ? [r.loaded.path] : [])))];
}

/** Cancel da janela de abrir: linha com `loaded` volta à de `initial` com o mesmo `missing`. */
export function cancelLoadedRows(initial: readonly FontMappingRow[], rows: readonly FontMappingRow[]): readonly FontMappingRow[] {
  return rows.map((r) => (r.loaded ? (initial.find((i) => i.missing === r.missing) ?? r) : r));
}

/** Linhas cujo arquivo não foi guardado voltam ao valor inicial (falha do OK). */
export function revertRowsOf(initial: readonly FontMappingRow[], rows: readonly FontMappingRow[], failed: readonly string[]): readonly FontMappingRow[] {
  return rows.map((r) => (r.loaded && failed.includes(r.loaded.path) ? (initial.find((i) => i.missing === r.missing) ?? r) : r));
}

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

/**
 * O nome do arquivo guardado e o que apagar: nome = PostScript da 1ª face só com [A-Za-z0-9._-] (o resto vira '_', até 100 letras) + a extensão do original se for de
 * fonte, senão .ttc/.otf/.ttf pelo conteúdo; `remove` = os `file` de `existing` (carregadas já guardadas) com alguma face de mesmo PostScript, menos o próprio destino.
 * O mais recente vence.
 */
export function userFontPlan(existing: readonly FontFaceInfo[], incoming: readonly FontFaceInfo[], sourceName: string): { readonly fileName: string; readonly remove: readonly string[] } {
  const stem = (incoming[0]?.postScript ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100) || 'font';
  const dot = sourceName.lastIndexOf('.');
  const original = dot >= 0 ? sourceName.slice(dot + 1).toLowerCase() : '';
  const ext = FONT_FILE_EXTENSIONS.includes(original) ? original : incoming.length > 1 ? 'ttc' : incoming[0]?.outlines === 'cff' ? 'otf' : 'ttf';
  const fileName = `${stem}.${ext}`;
  const posts = new Set(incoming.map((f) => f.postScript));
  const remove = [...new Set(existing.filter((f) => posts.has(f.postScript) && baseName(f.file).toLowerCase() !== fileName.toLowerCase()).map((f) => f.file))];
  return { fileName, remove };
}

/** O botão: visível só com a caixa do Flush; ligado com linha escolhida e sem Load em andamento. */
export function loadFontButton(extrasEnabled: boolean, rowSelected: boolean, busy: boolean): { readonly visible: boolean; readonly enabled: boolean } {
  return { visible: extrasEnabled, enabled: extrasEnabled && rowSelected && !busy };
}
