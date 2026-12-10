// O símbolo de fonte da Library (Library > New Font...): a janela Font Symbol Properties (estado puro), o item, a referência "Nome*" nos
// trechos e o que o SWF levará dele.
import type { Doc, FontItem } from '../document';
import { checkLibraryName, libraryEntries, nextLibraryId } from '../library';
import { resolveInstances } from '../symbol';
import { DEVICE_FONT_KIND, type TextRun } from './field';
import { entryByKey, entryStyles, fontFamilyEntries, type FontFamilyEntry } from './fontMenus';
import { catalogFaceOf, faceStyleName, isDeviceName, isFontSymbolRef, type FontEnvironment } from './fonts';
import type { FontFaceInfo } from './sfnt';
import { styleFlagsOf, FONT_SIZE_RANGE, type TextChange } from './textProps';
import type { TextToolAttributes } from './textTool';
import { forEachText, mapTexts } from './walk';

export { isFontSymbolRef };

/** O que o trecho guarda no PostScript: o nome do item com asterisco. */
export const fontSymbolRef = (item: Pick<FontItem, 'name'>): string => `${item.name}*`;

export const fontItemsOf = (doc: Doc): readonly FontItem[] => (doc.media ?? []).filter((m): m is FontItem => m.kind === 'font');

export interface FontSymbolDialog {
  /** null = New Font. */
  readonly itemId: string | null;
  readonly name: string;
  /** Key de FontFamilyEntry. */
  readonly family: string;
  /** '' na de dispositivo. */
  readonly style: string;
  readonly fauxBold: boolean;
  readonly fauxItalic: boolean;
  readonly bitmapText: boolean;
  readonly sizeText: string;
  /** O botão Advanced aberto (Linkage e Sharing, visíveis e inertes). */
  readonly advanced: boolean;
}

const sizeTextOf = (size: number): string => String(Number(size.toFixed(2)));
const installedEntries = (catalog: readonly FontFaceInfo[], english = false): readonly FontFamilyEntry[] => fontFamilyEntries(catalog, { english });

/** O estilo com que a janela abre: o da Text se a família o tem (pela face ou pelos flags), senão Regular, senão o primeiro; '' nas de dispositivo. */
function defaultStyle(entry: FontFamilyEntry | null, attrs: Pick<TextToolAttributes, 'postScript' | 'bold' | 'italic'>): string {
  if (!entry || entry.kind === 'device') return '';
  const styles = entryStyles(entry);
  const byFace = entry.faces.find((f) => f.postScript === attrs.postScript);
  if (byFace && styles.includes(faceStyleName(byFace))) return faceStyleName(byFace);
  const flagged = attrs.bold ? (attrs.italic ? 'Bold Italic' : 'Bold') : attrs.italic ? 'Italic' : 'Regular';
  return styles.includes(flagged) ? flagged : styles.includes('Regular') ? 'Regular' : (styles[0] ?? '');
}

/** "Font N": o primeiro N livre na pasta do item novo, a partir de 1. */
function freeFontName(doc: Doc, folder: string | undefined): string {
  for (let n = 1; ; n++) if (checkLibraryName(doc, folder, `Font ${n}`) === 'ok') return `Font ${n}`;
}

/** New Font...: "Font N", a família da Text (ou a Font mapping default se ela não existe), o estilo e o Size da Text. */
export function openNewFontDialog(doc: Doc, attrs: TextToolAttributes, env: Pick<FontEnvironment, 'catalog' | 'defaultFont' | 'defaultStyle'>, folder: string | undefined): FontSymbolDialog {
  const entries = installedEntries(env.catalog);
  const wanted = entryByKey(entries, attrs.face);
  const entry = wanted ?? entryByKey(entries, env.defaultFont) ?? entries[0] ?? null;
  const fromTool = wanted !== null;
  return {
    itemId: null,
    name: freeFontName(doc, folder),
    family: entry?.key ?? env.defaultFont,
    style: fromTool ? defaultStyle(entry, attrs) : defaultStyle(entry, { postScript: '', bold: env.defaultStyle === 'Bold' || env.defaultStyle === 'Bold Italic', italic: env.defaultStyle === 'Italic' || env.defaultStyle === 'Bold Italic' }),
    fauxBold: false,
    fauxItalic: false,
    bitmapText: false,
    sizeText: sizeTextOf(attrs.size),
    advanced: false,
  };
}

/** O duplo clique no ícone do item: a janela com os valores guardados. */
export function openFontItemDialog(item: FontItem): FontSymbolDialog {
  return { itemId: item.id, name: item.name, family: item.family, style: item.style, fauxBold: item.fauxBold, fauxItalic: item.fauxItalic, bitmapText: item.bitmapText, sizeText: sizeTextOf(item.size), advanced: false };
}

export interface FontSymbolDialogView {
  /** A lista Font: sem o grupo 'symbol'. */
  readonly fonts: readonly FontFamilyEntry[];
  readonly styles: readonly string[];
  /** Família com 2 ou mais estilos. */
  readonly styleEnabled: boolean;
  /** Família instalada com 1 estilo só. */
  readonly fauxEnabled: boolean;
}

export function fontSymbolDialogView(d: FontSymbolDialog, catalog: readonly FontFaceInfo[], english: boolean): FontSymbolDialogView {
  const fonts = installedEntries(catalog, english);
  const entry = entryByKey(fonts, d.family);
  const device = !entry || entry.kind === 'device';
  const styles = device ? [] : entryStyles(entry!);
  return { fonts, styles, styleEnabled: styles.length >= 2, fauxEnabled: !device && styles.length === 1 };
}

/** Trocar a fonte: Style volta a Regular (ou o primeiro; '' na de dispositivo); as Faux desmarcam quando ficam desligadas. */
export function pickFontSymbolFamily(d: FontSymbolDialog, family: string, catalog: readonly FontFaceInfo[]): FontSymbolDialog {
  const view = fontSymbolDialogView({ ...d, family }, catalog, false);
  const style = view.styles.includes('Regular') ? 'Regular' : (view.styles[0] ?? '');
  return { ...d, family: entryByKey(view.fonts, family)?.key ?? family, style, fauxBold: view.fauxEnabled ? d.fauxBold : false, fauxItalic: view.fauxEnabled ? d.fauxItalic : false };
}

/** A face do item pelo estilo escolhido; nas de dispositivo, o próprio nome. */
function fontOf(d: FontSymbolDialog, catalog: readonly FontFaceInfo[], previous: FontItem | undefined): { family: string; font: string } {
  const entry = entryByKey(installedEntries(catalog), d.family);
  if (!entry) return { family: d.family, font: previous && previous.family === d.family ? previous.font : d.family };
  if (entry.kind === 'device') return { family: entry.key, font: entry.key };
  const face = entry.faces.find((f) => faceStyleName(f) === d.style) ?? entry.faces[0];
  return { family: entry.key, font: face?.postScript ?? entry.key };
}

/**
 * OK: nome vazio ou tomado na pasta (checkLibraryName) e Size fora de FONT_SIZE_RANGE recusam (a janela continua). Novo: item no fim de doc.media, id
 * nextLibraryId('media'). Existente: o item trocado e as referências dos trechos reescritas (renomear e mudar a fonte), no mesmo passo.
 */
export function confirmFontSymbolDialog(
  doc: Doc,
  d: FontSymbolDialog,
  catalog: readonly FontFaceInfo[],
  folder: string | undefined,
  now: number,
): { doc: Doc; id: string; step: 'font.new' | 'font.properties' } | { refused: 'empty' | 'taken' | 'size' } {
  const previous = d.itemId === null ? undefined : fontItemsOf(doc).find((m) => m.id === d.itemId);
  const where = previous ? previous.folder : folder;
  const verdict = checkLibraryName(doc, where, d.name, previous?.id);
  if (verdict !== 'ok') return { refused: verdict };
  const size = d.sizeText.trim() === '' ? Number.NaN : Number(d.sizeText);
  if (!Number.isFinite(size) || size < FONT_SIZE_RANGE[0] || size > FONT_SIZE_RANGE[1]) return { refused: 'size' };
  const { family, font } = fontOf(d, catalog, previous);
  const fields = {
    name: d.name,
    family,
    font,
    style: d.style,
    fauxBold: d.fauxBold,
    fauxItalic: d.fauxItalic,
    bitmapText: d.bitmapText,
    size: Math.round(size * 20) / 20,
  };
  if (!previous) {
    const id = nextLibraryId('media', libraryEntries(doc).map((e) => e.id));
    const item: FontItem = { kind: 'font', id, ...(folder !== undefined ? { folder } : {}), modified: now, ...fields };
    return { doc: { ...doc, media: [...(doc.media ?? []), item] }, id, step: 'font.new' };
  }
  const item: FontItem = { ...previous, ...fields, modified: now };
  const replaced: Doc = { ...doc, media: (doc.media ?? []).map((m) => (m.id === item.id ? item : m)) };
  const next = rewriteFontSymbolRuns(replaced, fontSymbolRef(previous), { ...fontItemRunFont(item, catalog), postScript: fontSymbolRef(item) });
  return { doc: next, id: item.id, step: 'font.properties' };
}

/** O que o trecho leva ao escolher o símbolo: face = a família do item (a de dispositivo: o nome), postScript = "Nome*", negrito e itálico da face mais as Faux. */
export function fontItemRunFont(item: FontItem, catalog: readonly FontFaceInfo[]): Pick<TextRun, 'face' | 'postScript' | 'bold' | 'italic'> {
  const device = isDeviceName(item.font) || isDeviceName(item.family);
  const face = device ? undefined : catalog.find((f) => f.postScript === item.font);
  const flags = face ? { bold: face.bold, italic: face.italic } : (styleFlagsOf(item.style) ?? { bold: false, italic: false });
  return { face: item.family, postScript: fontSymbolRef(item), bold: flags.bold || item.fauxBold, italic: flags.italic || item.fauxItalic };
}

/** A mudança do Properties ou do Text > Font ao escolher "Nome*". */
export function fontSymbolChange(item: FontItem, catalog: readonly FontFaceInfo[], via: 'panel' | 'menu'): TextChange {
  const f = fontItemRunFont(item, catalog);
  return { kind: 'fontSymbol', ref: f.postScript, face: f.face, bold: f.bold, italic: f.italic, via };
}

/** Reescreve os trechos de todas as cenas e símbolos que usam `fromRef`; o mesmo documento quando nenhum usa. */
export function rewriteFontSymbolRuns(doc: Doc, fromRef: string, font: Partial<Pick<TextRun, 'face' | 'postScript' | 'bold' | 'italic'>>): Doc {
  const next = mapTexts(doc, (e) => {
    if (!e.text!.runs.some((r) => r.postScript === fromRef)) return e;
    const runs = e.text!.runs.map((r) => {
      if (r.postScript !== fromRef) return r;
      const face = font.face ?? r.face;
      const fontKind = isDeviceName(face) ? DEVICE_FONT_KIND : r.fontKind === DEVICE_FONT_KIND ? 0x40000000 : r.fontKind;
      return { ...r, ...font, face, fontKind };
    });
    return { ...e, text: { ...e.text!, runs } };
  });
  // As instâncias guardam uma cópia do conteúdo do símbolo: refeitas a partir do símbolo já reescrito.
  return next === doc ? doc : resolveInstances(next);
}

/**
 * Negrito e itálico que o registro do .fla grava para o item: os da face pelo nome do estilo (styleFlagsOf; nome desconhecido = falso) ou as Faux. O original grava um bit só
 * ("negrito = estilo ou Faux") e deduz o Faux da face ao abrir.
 */
export function fontItemFlags(item: Pick<FontItem, 'style' | 'fauxBold' | 'fauxItalic'>): { readonly bold: boolean; readonly italic: boolean } {
  const style = styleFlagsOf(item.style);
  return { bold: (style?.bold ?? false) || item.fauxBold, italic: (style?.italic ?? false) || item.fauxItalic };
}

/**
 * O item lido do .fla ou do XFL acertado com o catálogo (o leitor do core não tem fontes e só diz "negrito = estilo ou Faux"): achada a face pelo PostScript (ou pela família exata,
 * o caso do XFL, que só tem o PostScript), font = o PostScript dela, family = a chave da família do catálogo que a contém (só quando a atual não a acha), style = o nome do estilo
 * dela e Faux = flag ligado numa face que não o tem. Face não achada, de dispositivo ou referência: o item como está. Devolve o mesmo documento quando nada muda; nunca é passo de Desfazer.
 */
export function resolveFontItems(doc: Doc, catalog: readonly FontFaceInfo[]): Doc {
  let changed = false;
  let entries: readonly FontFamilyEntry[] | null = null;
  const media = (doc.media ?? []).map((m) => {
    if (m.kind !== 'font' || isDeviceName(m.font) || isDeviceName(m.family)) return m;
    const flags = fontItemFlags(m);
    const hit = catalogFaceOf({ face: m.family, postScript: m.font, ...flags }, catalog);
    if (!hit) return m;
    const face = hit.info;
    entries ??= fontFamilyEntries(catalog, { english: false });
    const holds = (e: FontFamilyEntry | null): boolean => e !== null && e.faces.some((f) => f.postScript === face.postScript);
    const family = holds(entryByKey(entries, m.family)) ? m.family : (entries.find((e) => holds(e))?.key ?? m.family);
    const style = faceStyleName(face);
    const fauxBold = m.fauxBold || (flags.bold && !face.bold);
    const fauxItalic = m.fauxItalic || (flags.italic && !face.italic);
    if (family === m.family && face.postScript === m.font && style === m.style && fauxBold === m.fauxBold && fauxItalic === m.fauxItalic) return m;
    changed = true;
    return { ...m, family, font: face.postScript, style, fauxBold, fauxItalic };
  });
  return changed ? { ...doc, media } : doc;
}

/** Para o escritor do SWF: o nome da fonte real ("Arial"), negrito e itálico da face (mais as Faux) e a face do catálogo. */
export function fontSymbolSwfFont(item: FontItem, catalog: readonly FontFaceInfo[]): { readonly name: string; readonly bold: boolean; readonly italic: boolean; readonly face: FontFaceInfo | null } {
  const face = catalog.find((f) => f.postScript === item.font) ?? null;
  const flags = fontItemRunFont(item, catalog);
  return { name: face?.typographicFamily ?? face?.family ?? item.family, bold: flags.bold, italic: flags.italic, face };
}

/** As letras que os campos com "Nome*" usam, sem '\r', em ordem crescente de código, sem repetir. */
export function fontSymbolGlyphCodes(doc: Doc, item: FontItem): readonly number[] {
  const ref = fontSymbolRef(item);
  const codes = new Set<number>();
  forEachText(doc, (e) => {
    for (const run of e.text!.runs) {
      if (run.postScript !== ref) continue;
      for (const ch of run.characters) {
        const c = ch.codePointAt(0)!;
        if (c !== 13) codes.add(c);
      }
    }
  });
  return [...codes].sort((a, b) => a - b);
}

/** Os controles da janela de cima para baixo; a interface os percorre. */
export const FONT_SYMBOL_CONTROLS: readonly { readonly id: string; readonly kind: 'edit' | 'list' | 'check' | 'button'; readonly label: string }[] = [
  { id: 'name', kind: 'edit', label: 'Name' },
  { id: 'font', kind: 'list', label: 'Font' },
  { id: 'style', kind: 'list', label: 'Style' },
  { id: 'fauxBold', kind: 'check', label: 'Faux Bold' },
  { id: 'fauxItalic', kind: 'check', label: 'Faux Italic' },
  { id: 'bitmapText', kind: 'check', label: 'Bitmap text' },
  { id: 'size', kind: 'edit', label: 'Size' },
  { id: 'ok', kind: 'button', label: 'OK' },
  { id: 'cancel', kind: 'button', label: 'Cancel' },
  { id: 'advanced', kind: 'button', label: 'Advanced' },
];

/** O que o Advanced mostra embaixo (ActionScript e compartilhamento: fora do escopo, visíveis e inertes). Basic é o rótulo do botão com ele aberto. */
export const FONT_SYMBOL_ADVANCED: readonly { readonly group: 'Linkage' | 'Sharing'; readonly kind: 'check' | 'edit'; readonly label: string }[] = [
  { group: 'Linkage', kind: 'check', label: 'Export for ActionScript' },
  { group: 'Linkage', kind: 'check', label: 'Export in frame 1' },
  { group: 'Linkage', kind: 'edit', label: 'Identifier' },
  { group: 'Linkage', kind: 'edit', label: 'Class' },
  { group: 'Linkage', kind: 'edit', label: 'Base class' },
  { group: 'Sharing', kind: 'check', label: 'Export for runtime sharing' },
  { group: 'Sharing', kind: 'check', label: 'Import for runtime sharing' },
  { group: 'Sharing', kind: 'edit', label: 'URL' },
];
