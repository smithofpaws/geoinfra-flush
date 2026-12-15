// O ambiente de fontes do texto: catálogo, fontes de dispositivo, fallback CJK, escolha da face de cada trecho (pelo nome
// PostScript) e a Font Mapping (o que ao abrir um arquivo cuja fonte falta). ("Font Mapping").
import type { Doc } from '../document';
import { DEVICE_FONTS, isDeviceName, isDeviceRun } from './deviceFonts';
import { drawsInFirstFamily, type TextField, type TextRun } from './field';
import type { FontFaceInfo, FontFile } from './sfnt';
import { isSymbolFace, symbolCode, symbolSubstitute } from './symbolCharset';
import { fontFamilyEntries, type FontFamilyEntry, type FontListOptions } from './fontMenus';
import { forEachText, mapTexts } from './walk';

// As fontes de dispositivo moram em `deviceFonts.ts` (o `field.ts` as lê para decidir o desenho); repetidas aqui para quem já importa daqui.
export { DEVICE_FONTS, JAPANESE_DEVICE_FONTS, isDeviceName } from './deviceFonts';

/** A face que desenha a letra CJK que a fonte do trecho não tem (o SWF do original usa a MS PGothic). */
export const CJK_FALLBACK: readonly string[] = ['MS PGothic', 'MS Gothic', 'Yu Gothic', 'Noto Sans CJK JP', 'Noto Sans JP', 'IPAexGothic', 'Droid Sans Fallback'];
export const SYSTEM_DEFAULT_FONT = 'System Default Font';
/** O trecho que usa um símbolo de fonte da Library guarda "Nome*" no PostScript (fs-used.fla: face "Arial", postScript "Fonte A*"). */
export const isFontSymbolRef = (postScript: string): boolean => postScript.length > 1 && postScript.endsWith('*');
export type FontStyleName = 'Regular' | 'Italic' | 'Bold' | 'Bold Italic';
const STYLES: readonly FontStyleName[] = ['Regular', 'Italic', 'Bold', 'Bold Italic'];

/** Uma linha lembrada (preferência do programa), como o missfont.map do original: PostScript que falta → destino. */
export interface FontMappingEntry {
  readonly missing: string; // PostScript
  readonly to: string; // 'System Default Font', o nome de uma fonte de dispositivo ('_sans') ou o PostScript da substituta
  readonly style: FontStyleName;
}
export type FontMappingPrefs = readonly FontMappingEntry[];

export function parseFontMappingPrefs(text: string | null): FontMappingPrefs {
  if (!text) return [];
  try {
    const raw = JSON.parse(text) as { version?: unknown; entries?: unknown };
    if (raw.version !== 1 || !Array.isArray(raw.entries)) return [];
    const out: FontMappingEntry[] = [];
    for (const e of raw.entries as Record<string, unknown>[]) {
      if (typeof e?.missing !== 'string' || typeof e.to !== 'string' || !STYLES.includes(e.style as FontStyleName) || e.missing === '') return [];
      out.push({ missing: e.missing, to: e.to, style: e.style as FontStyleName });
    }
    return out;
  } catch {
    return [];
  }
}
export const fontMappingPrefsText = (prefs: FontMappingPrefs): string => JSON.stringify({ version: 1, entries: prefs }, null, 2);

export interface FontEnvironment {
  readonly catalog: readonly FontFaceInfo[];
  /** Os arquivos já lidos, por faceKey. */
  readonly files: ReadonlyMap<string, FontFile>;
  readonly mapping: FontMappingPrefs;
  /** Preferences > Text > Font mapping default (de fábrica '_sans'; a página é). */
  readonly defaultFont: string;
  /** Preferences > Text > Style da Font mapping default; '' (ou ausente) com a padrão de dispositivo. */
  readonly defaultStyle?: FontStyleName | '';
}
export const faceKey = (info: Pick<FontFaceInfo, 'file' | 'index'>): string => `${info.file}#${info.index}`;

export interface ResolvedFace {
  readonly info: FontFaceInfo;
  readonly syntheticBold: boolean;
  readonly syntheticItalic: boolean;
  /** O PostScript do trecho não está no catálogo (desenhado pela substituta). */
  readonly missing: boolean;
}

type Catalog = Omit<FontEnvironment, 'files'>;
type RunFont = Pick<TextRun, 'face' | 'postScript' | 'bold' | 'italic'>;
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
/** A face pertence à família `name`: pela família ID 1 ou pela tipográfica (pesos juntados: "Segoe UI" tem a Light). */
export const faceInFamily = (f: Pick<FontFaceInfo, 'family' | 'typographicFamily'>, name: string): boolean => same(f.family, name) || (f.typographicFamily !== undefined && same(f.typographicFamily, name));
/** O nome do estilo na lista Style: o da família tipográfica (ID 17) ou o ID 2. */
export const faceStyleName = (f: Pick<FontFaceInfo, 'style' | 'typographicStyle'>): string => f.typographicStyle ?? f.style;

/** A face da família com o estilo pedido; sem ela, a Regular (ou a mais perto) com o estilo sintético. */
function inFamily(families: readonly string[], bold: boolean, italic: boolean, catalog: readonly FontFaceInfo[]): { info: FontFaceInfo; syntheticBold: boolean; syntheticItalic: boolean } | null {
  for (const family of families) {
    const faces = catalog.filter((f) => faceInFamily(f, family));
    if (faces.length === 0) continue;
    const exact = faces.find((f) => f.bold === bold && f.italic === italic);
    if (exact) return { info: exact, syntheticBold: false, syntheticItalic: false };
    // A que mais se parece: o mesmo itálico, depois o mesmo negrito, e o resto sintético.
    const best = [...faces].sort((a, b) => Number(b.italic === italic) * 2 + Number(b.bold === bold) - (Number(a.italic === italic) * 2 + Number(a.bold === bold)))[0]!;
    return { info: best, syntheticBold: bold && !best.bold, syntheticItalic: italic && !best.italic };
  }
  return null;
}

const familiesOfDevice = (name: string): readonly string[] => (name in DEVICE_FONTS ? DEVICE_FONTS[name as keyof typeof DEVICE_FONTS] : name === '_等幅' ? ['MS Gothic'] : name === '_ゴシック' ? ['MS Gothic', 'MS PGothic'] : DEVICE_FONTS._sans);
const styleFlags = (s: FontStyleName): { bold: boolean; italic: boolean } => ({ bold: s === 'Bold' || s === 'Bold Italic', italic: s === 'Italic' || s === 'Bold Italic' });

/** O destino de um PostScript que falta: o lembrado, senão o padrão (Preferences, `_sans`). */
function destinationOf(postScript: string, env: Catalog): { families: readonly string[]; style: FontStyleName | null } {
  const entry = env.mapping.find((m) => m.missing === postScript);
  // "System Default Font" é a Font mapping default das Preferences com o Style dela (Times New Roman Bold desenha em Times New Roman Bold).
  if (!entry || entry.to === SYSTEM_DEFAULT_FONT) {
    const style = env.defaultStyle ? env.defaultStyle : null;
    if (isDeviceName(env.defaultFont)) return { families: familiesOfDevice(env.defaultFont), style };
    const face = env.catalog.find((f) => f.postScript === env.defaultFont);
    return { families: face ? [face.family] : [env.defaultFont], style };
  }
  if (isDeviceName(entry.to)) return { families: familiesOfDevice(entry.to), style: entry.style };
  const face = env.catalog.find((f) => f.postScript === entry.to);
  return { families: face ? [face.family] : [entry.to], style: entry.style };
}

/** A face de um trecho: pelo PostScript; fonte de dispositivo pela tabela; a que falta pelo lembrado ou pelo padrão; null se nem a substituta existe. */
export function resolveFace(run: RunFont, env: Catalog): ResolvedFace | null {
  if (isDeviceRun(run)) {
    const hit = inFamily(familiesOfDevice(isDeviceName(run.postScript) ? run.postScript : run.face), run.bold, run.italic, env.catalog);
    return hit && { ...hit, missing: false };
  }
  // A referência "Nome*" do símbolo de fonte resolve pela família e pelos flags do trecho; sem a família cai na System Default (sem janela).
  if (isFontSymbolRef(run.postScript)) {
    const hit = inFamily([run.face], run.bold, run.italic, env.catalog);
    if (hit) return { ...hit, missing: false };
    const dest = destinationOf('', env);
    const flags = dest.style ? styleFlags(dest.style) : { bold: run.bold, italic: run.italic };
    const fallback = inFamily(dest.families, flags.bold, flags.italic, env.catalog);
    return fallback && { ...fallback, missing: true };
  }
  const byPs = env.catalog.find((f) => f.postScript === run.postScript && run.postScript !== '');
  if (byPs) return { info: byPs, syntheticBold: run.bold && !byPs.bold, syntheticItalic: run.italic && !byPs.italic, missing: false };
  // O registro curto do .fla mais antigo só diz a face: a família a acha e, sem ela, a Font Mapping a chama pela face.
  const byFamily = catalogFaceOf(run, env.catalog);
  if (byFamily) return { info: byFamily.info, syntheticBold: run.bold && !byFamily.info.bold, syntheticItalic: run.italic && !byFamily.info.italic, missing: false };
  const dest = destinationOf(run.postScript || run.face, env);
  const flags = dest.style ? styleFlags(dest.style) : { bold: run.bold, italic: run.italic };
  const hit = inFamily(dest.families, flags.bold, flags.italic, env.catalog);
  return hit && { ...hit, missing: true };
}

/**
 * A face de um trecho que desenha na família do 1º trecho do parágrafo (`drawsInFirstFamily`). O Dynamic com Render as HTML pede ao Windows a família do 1º trecho com o negrito e o
 * itálico do próprio trecho (sai a face de verdade, e só o que a família não tem fica sintético); o Static com link troca só a fonte e deixa o estilo do trecho sintético sobre a face
 * do 1º trecho. Família que não está no catálogo (fonte de dispositivo, a que falta): a resolução comum com o nome do 1º trecho.
 */
export function resolveInFirstFamily(field: Pick<TextField, 'textType'>, run: RunFont, familyRun: Pick<TextRun, 'face' | 'postScript'>, env: Catalog): ResolvedFace | null {
  if (field.textType === 'dynamic') {
    const hit = inFamily([familyRun.face], run.bold, run.italic, env.catalog);
    if (hit) return { ...hit, missing: false };
  }
  return resolveFace({ ...run, face: familyRun.face, postScript: familyRun.postScript }, env);
}

/** O primeiro CJK_FALLBACK instalado. */
export const cjkFallbackFace = (catalog: readonly FontFaceInfo[]): FontFaceInfo | null => {
  for (const family of CJK_FALLBACK) {
    const hit = catalog.find((f) => same(f.family, family));
    if (hit) return hit;
  }
  return null;
};

/** Letra que as fontes latinas não têm e o fallback desenha. */
export const isCjk = (code: number): boolean => (code >= 0x2e80 && code <= 0xd7ff) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xffef);

/**
 * A face da substituta de uma fonte de símbolo (a família que `symbolSubstitute` escolhe, pelas listas das fontes de dispositivo), com o negrito e o itálico pedidos; null
 * sem substituta (classe que não é de símbolo) ou sem a família instalada.
 */
export function symbolSubstituteFace(info: FontFaceInfo, bold: boolean, italic: boolean, catalog: readonly FontFaceInfo[]): ResolvedFace | null {
  const kind = symbolSubstitute(info);
  const hit = kind && inFamily(DEVICE_FONTS[kind], bold, italic, catalog);
  return hit ? { ...hit, missing: false } : null;
}

/** As faces que o layout de um campo pede (cada trecho, a do 1º trecho do parágrafo onde ela manda, as substitutas das fontes de símbolo e o fallback CJK quando alguma letra o pede), sem repetir. */
export function fieldFaces(field: TextField, env: Catalog): readonly FontFaceInfo[] {
  const out = new Map<string, FontFaceInfo>();
  const add = (info: FontFaceInfo | null | undefined): void => {
    if (info) out.set(faceKey(info), info);
  };
  const firstFamily = drawsInFirstFamily(field);
  // O 1º trecho com letra do parágrafo corrente: as letras dos outros trechos saem da família dele.
  let familyRun: TextRun | null = null;
  for (const run of field.runs) {
    const own = resolveFace(run, env);
    add(own?.info);
    let unsearched = false;
    let cjk = false;
    let usesFamily = false;
    for (let k = 0; k < run.characters.length; k++) {
      const unit = run.characters.charCodeAt(k);
      if (unit === 13) {
        familyRun = null;
        continue;
      }
      if (!familyRun) familyRun = run;
      else if (familyRun !== run) usesFamily = true;
      if (symbolCode(unit) === null) unsearched = true;
      if (isCjk(unit)) cjk = true;
    }
    const family = firstFamily && usesFamily && familyRun ? resolveInFirstFamily(field, run, familyRun, env) : null;
    add(family?.info);
    // A fonte de símbolo (a do trecho ou a da família) só procura parte das letras; as outras saem da substituta.
    if (unsearched) {
      for (const drawn of [own, family]) if (drawn && isSymbolFace(drawn.info)) add(symbolSubstituteFace(drawn.info, run.bold, run.italic, env.catalog)?.info);
    }
    if (cjk) add(cjkFallbackFace(env.catalog));
  }
  return [...out.values()];
}

/** As faces que o layout do documento pede (trechos, substitutas, fallback CJK quando alguma letra o pede), sem repetir: o renderer as lê antes do layout. */
export function facesNeeded(doc: Doc, env: Catalog): readonly FontFaceInfo[] {
  const out = new Map<string, FontFaceInfo>();
  forEachText(doc, (e) => {
    for (const face of fieldFaces(e.text!, env)) out.set(faceKey(face), face);
  });
  return [...out.values()];
}

/**
 * A face do catálogo de um trecho. 1º o PostScript exato (`byFamily: false`); senão, para o `face` do XFL (que grava o mesmo texto em `face` e `postScript`), a
 * família exata (ID 1 ou tipográfica, diferenciando maiúsculas) com a face do estilo do trecho (`bold`/`italic`; sem ela, a mais perto, como `inFamily`) (`byFamily: true`).
 * null = falta. Dispositivo e referência "Nome*": null (quem chama já os trata à parte). O .fla com PostScript que falta e família que existe
 * continua faltando: a família só vale quando `face` e `postScript` são o mesmo texto (ou o PostScript é vazio, como no registro curto do .fla mais antigo).
 */
export function catalogFaceOf(run: Pick<TextRun, 'face' | 'postScript' | 'bold' | 'italic'>, catalog: readonly FontFaceInfo[]): { readonly info: FontFaceInfo; readonly byFamily: boolean } | null {
  if (isFontSymbolRef(run.postScript) || isDeviceRun(run)) return null;
  // PostScript vazio = o registro curto (só a face): vale a família, como no `face` igual ao PostScript do XFL.
  if (run.postScript === '' && run.face === '') return null;
  const byPs = run.postScript === '' ? undefined : catalog.find((f) => f.postScript === run.postScript);
  if (byPs) return { info: byPs, byFamily: false };
  if (run.postScript !== '' && run.face !== run.postScript) return null;
  const exact = catalog.filter((f) => f.family === run.face || f.typographicFamily === run.face);
  const hit = inFamily([run.face], run.bold, run.italic, exact);
  return hit ? { info: hit.info, byFamily: true } : null;
}

/** PostScripts que faltam, sem as de dispositivo (pelo nome) e sem a referência "Nome*"; o tipo de fonte do trecho não entra. Na ordem do primeiro uso nas cenas e nos símbolos, sem repetir. */
export function missingFonts(doc: Doc, catalog: readonly FontFaceInfo[]): readonly string[] {
  const out: string[] = [];
  forEachText(doc, (e) => {
    for (const run of e.text!.runs) {
      if (isFontSymbolRef(run.postScript) || isDeviceRun(run)) continue;
      // O trecho do registro curto (PostScript vazio) entra pelo nome da face; sem face, nada a mapear.
      const key = run.postScript || run.face;
      if (key === '') continue;
      if (catalogFaceOf(run, catalog) === null && !out.includes(key)) out.push(key);
    }
  });
  return out;
}

export interface FontMappingRow {
  readonly missing: string;
  readonly mappedTo: string;
  readonly style: FontStyleName | '';
  /** Veio do Load Font File... (só com a janela aberta; nunca gravado). `exact`: a face tem o PostScript da linha (linha resolvida, sem substituta). */
  readonly loaded?: { readonly path: string; readonly postScript: string; readonly styleLabel: string; readonly exact: boolean };
}

/** As linhas da janela: o destino lembrado (nome da família, '_sans', …) ou 'System Default Font' com estilo vazio. */
export function fontMappingRows(missing: readonly string[], prefs: FontMappingPrefs, catalog: readonly FontFaceInfo[]): readonly FontMappingRow[] {
  return missing.map((ps) => {
    const entry = prefs.find((m) => m.missing === ps);
    if (!entry || entry.to === SYSTEM_DEFAULT_FONT) return { missing: ps, mappedTo: SYSTEM_DEFAULT_FONT, style: '' };
    if (isDeviceName(entry.to)) return { missing: ps, mappedTo: entry.to, style: entry.style };
    const face = catalog.find((f) => f.postScript === entry.to);
    return face ? { missing: ps, mappedTo: face.family, style: entry.style } : { missing: ps, mappedTo: SYSTEM_DEFAULT_FONT, style: '' };
  });
}

export const fontMappingMessage = (fileName: string): string =>
  `The document "${fileName}" uses fonts that this computer does not have. Its text is shown and published with the substitutes below:`;

export interface SubstituteFontEntry {
  readonly group: 'device' | 'japaneseDevice' | 'installed';
  /** O que vai no trecho e na lista Style (FontFamilyEntry.key). */
  readonly family: string;
  /** O texto da lista (inglês ou local). */
  readonly label: string;
  readonly kind: 'device' | 'truetype' | 'opentype';
}

/** A lista Substitute font (e Family, Font mapping default): as de dispositivo, as japonesas e as instaladas por grupo de escrita (fontMenus.ts). */
export function substituteFonts(catalog: readonly FontFaceInfo[], opts: FontListOptions = { english: false }): readonly SubstituteFontEntry[] {
  return fontFamilyEntries(catalog, { english: opts.english }).flatMap((e: FontFamilyEntry) =>
    e.group === 'symbol' || e.kind === 'symbol' ? [] : [{ group: e.group as SubstituteFontEntry['group'], family: e.key, label: e.label, kind: e.kind as SubstituteFontEntry['kind'] }],
  );
}

/** Os estilos da lista de estilo para a família (Regular, Italic, Bold, Bold Italic que ela tem; as de dispositivo, os quatro). */
export function substituteStyles(family: string, catalog: readonly FontFaceInfo[]): readonly FontStyleName[] {
  if (isDeviceName(family)) return STYLES;
  const faces = catalog.filter((f) => faceInFamily(f, family));
  return STYLES.filter((s) => {
    const { bold, italic } = styleFlags(s);
    return faces.some((f) => f.bold === bold && f.italic === italic);
  });
}

/** As linhas da janela gravadas (OK ou Cancel): uma entrada por PostScript, a mais nova vence; o destino escolhido vai como PostScript da face. */
export function rememberFontMapping(prefs: FontMappingPrefs, rows: readonly FontMappingRow[], catalog: readonly FontFaceInfo[]): FontMappingPrefs {
  const kept = prefs.filter((p) => !rows.some((r) => r.missing === p.missing));
  // A linha resolvida pelo arquivo carregado (PostScript igual) não grava entrada: a fonte deixa de faltar.
  const fresh = rows.filter((r) => !r.loaded?.exact).map((r): FontMappingEntry => {
    if (r.mappedTo === SYSTEM_DEFAULT_FONT) return { missing: r.missing, to: SYSTEM_DEFAULT_FONT, style: 'Regular' };
    const style = r.style === '' ? 'Regular' : r.style;
    if (isDeviceName(r.mappedTo)) return { missing: r.missing, to: r.mappedTo, style };
    const { bold, italic } = styleFlags(style);
    const hit = inFamily([r.mappedTo], bold, italic, catalog);
    return { missing: r.missing, to: hit ? hit.info.postScript : r.mappedTo, style };
  });
  return [...kept, ...fresh];
}

/** O Family do Properties (o usa): a família, ou "(ZyxwvMT) System Default Font" / "(ZyxwvMT) Times New Roman" quando falta. */
export function fontFamilyLabel(run: Pick<TextRun, 'face' | 'postScript'>, env: Catalog): string {
  if (isFontSymbolRef(run.postScript)) return run.postScript;
  if (isDeviceRun(run) || run.postScript === '' || env.catalog.some((f) => f.postScript === run.postScript)) return run.face;
  const entry = env.mapping.find((m) => m.missing === run.postScript);
  const to = entry && entry.to !== SYSTEM_DEFAULT_FONT ? entry.to : null;
  if (!to) return `(${run.postScript}) ${SYSTEM_DEFAULT_FONT}`;
  if (isDeviceName(to)) return `(${run.postScript}) ${to}`;
  return `(${run.postScript}) ${env.catalog.find((f) => f.postScript === to)?.family ?? to}`;
}

/**
 * Ao abrir: o trecho cuja face o catálogo acha ganha a família verdadeira. Pelo PostScript o estilo da face soma ao do trecho (Arial-BoldMT → Arial negrito; Arial-Black
 * fica sem negrito); pela família, o trecho ganha o PostScript da face e os flags ficam. O que falta fica como veio. Novo documento (ou o mesmo, sem mudança).
 */
export function withTrueFamilies(doc: Doc, catalog: readonly FontFaceInfo[]): Doc {
  return mapTexts(doc, (e) => {
    let changed = false;
    const runs = e.text!.runs.map((run) => {
      const hit = catalogFaceOf(run, catalog);
      if (!hit) return run;
      const { info } = hit;
      const next = hit.byFamily
        ? { ...run, face: info.family === '' ? run.face : info.family, postScript: info.postScript }
        : { ...run, face: info.family === '' ? run.face : info.family, bold: run.bold || info.bold, italic: run.italic || info.italic };
      if (next.face === run.face && next.postScript === run.postScript && next.bold === run.bold && next.italic === run.italic) return run;
      changed = true;
      return next;
    });
    return changed ? { ...e, text: { ...e.text!, runs } } : e;
  });
}

// ---- Edit > Font Mapping... e a lista guardada ----

export type FontMappingMode = 'open' | 'document' | 'global';
export const GLOBAL_FONT_MAPPING_MESSAGE = 'Text set in fonts that are missing from this computer is shown and published with the substitutes below:';

/** As linhas com System Default Font do arquivo lido ao abrir o programa: ficam escondidas da janela sem documento. */
export const startupHiddenMappings = (prefs: FontMappingPrefs): ReadonlySet<string> => new Set(prefs.filter((m) => m.to === SYSTEM_DEFAULT_FONT).map((m) => m.missing));

/** Tira do conjunto escondido o que a sessão gravou de novo (qualquer janela): a linha que voltou a ser escolhida aparece até fechar o programa. */
export function unhideMappings(hidden: ReadonlySet<string>, rows: readonly FontMappingRow[]): ReadonlySet<string> {
  if (!rows.some((r) => hidden.has(r.missing))) return hidden;
  return new Set([...hidden].filter((m) => !rows.some((r) => r.missing === m)));
}

export interface FontMappingDialogPlan {
  readonly mode: FontMappingMode;
  readonly message: string;
  readonly rows: readonly FontMappingRow[];
  /** O botão Delete: só na janela sem documento. */
  readonly showDelete: boolean;
  /** Com documento e sem fonte que falta: lista vazia, OK e System Default cinza. */
  readonly okEnabled: boolean;
}

/** Edit > Font Mapping...: com documento, as que faltam nele (missingFonts); sem documento, a lista guardada sem as escondidas. */
export function editFontMappingPlan(
  doc: { readonly doc: Doc; readonly fileName: string } | null,
  env: Pick<FontEnvironment, 'catalog' | 'mapping'>,
  hidden: ReadonlySet<string>,
): FontMappingDialogPlan {
  if (doc) {
    const rows = fontMappingRows(missingFonts(doc.doc, env.catalog), env.mapping, env.catalog);
    return { mode: 'document', message: fontMappingMessage(doc.fileName), rows, showDelete: false, okEnabled: rows.length > 0 };
  }
  const kept = env.mapping.filter((m) => !hidden.has(m.missing)).map((m) => m.missing);
  return { mode: 'global', message: GLOBAL_FONT_MAPPING_MESSAGE, rows: fontMappingRows(kept, env.mapping, env.catalog), showDelete: true, okEnabled: true };
}

export const deleteFontMappingRow = (rows: readonly FontMappingRow[], index: number): readonly FontMappingRow[] => rows.filter((_, i) => i !== index);

/** OK da janela sem documento: a lista guardada passa a ser exatamente as linhas (destino em PostScript, como rememberFontMapping). */
export const replaceFontMapping = (rows: readonly FontMappingRow[], catalog: readonly FontFaceInfo[]): FontMappingPrefs => rememberFontMapping([], rows, catalog);

/** Abrir: 'dialog' (há fonte que falta e Show for missing fonts), 'silent' (falta, sem a janela: nada é gravado) ou 'none'. */
export const openFontMappingAction = (missing: readonly string[], showForMissing: boolean): 'dialog' | 'silent' | 'none' => (missing.length === 0 ? 'none' : showForMissing ? 'dialog' : 'silent');
