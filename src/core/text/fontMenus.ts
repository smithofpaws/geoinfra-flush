// As listas de fonte de todos os lugares (Family do Properties, Text > Font, Font Symbol Properties, Font Mapping, Font mapping default):
// grupos, separadores, nomes em inglês ou locais, pesos juntados, amostra e tamanhos da prévia. ("Detalhe") e na
// (decisão 8). Puro sobre o catálogo.
import type { Doc, FontItem } from '../document';
import type { TextRun } from './field';
import type { FontFaceInfo } from './sfnt';

export type FontScript = 'latin' | 'japanese' | 'chineseTraditional' | 'chineseSimplified' | 'korean' | 'thai';

/** Ordem dos grupos de escrita na lista. */
export const FONT_SCRIPT_ORDER: readonly FontScript[] = ['latin', 'japanese', 'chineseTraditional', 'chineseSimplified', 'korean', 'thai'];

/**
 * O grupo de escrita pelo OS/2 ulCodePageRange1: bit 17 japonesa, 20 chinesa tradicional, 18 chinesa simplificada, 19 ou 21 coreana; senão o bit 16
 * (tailandesa) só se nenhum dos bits 1 a 7 está ligado (Tahoma tem o 16 e fica latina; Leelawadee UI fica tailandesa); senão latina.
 */
export function fontScriptOf(info: Pick<FontFaceInfo, 'codePages'>): FontScript {
  const cp = info.codePages;
  if (cp === undefined) return 'latin';
  const bit = (n: number): boolean => ((cp >>> n) & 1) === 1;
  if (bit(17)) return 'japanese';
  if (bit(20)) return 'chineseTraditional';
  if (bit(18)) return 'chineseSimplified';
  if (bit(19) || bit(21)) return 'korean';
  if (bit(16) && ![1, 2, 3, 4, 5, 6, 7].some(bit)) return 'thai';
  return 'latin';
}

export interface FontFamilyEntry {
  /** O que vai no trecho (TextRun.face) e o que a lista Style usa: a família inglesa da face (ID 1) ou, com pesos juntados, a tipográfica inglesa. Nas de dispositivo, o nome delas; no símbolo, "Nome*". */
  readonly key: string;
  /** O texto da lista (inglês ou local; "_gothic"/"_gothicMono" com inglês). */
  readonly label: string;
  readonly group: 'device' | 'japaneseDevice' | 'symbol' | 'installed';
  readonly script: FontScript;
  readonly kind: 'device' | 'truetype' | 'opentype' | 'symbol';
  /** As faces do item (vazio nas de dispositivo e no símbolo). */
  readonly faces: readonly FontFaceInfo[];
  /** A amostra da coluna Sample. */
  readonly sample: string;
}

export interface FontListOptions {
  readonly english: boolean;
  /** Os itens de fonte do documento (grupo 'symbol'); ausente = nenhum. */
  readonly symbols?: readonly FontItem[];
}

const SAMPLE_BY_SCRIPT: Readonly<Record<FontScript, string>> = {
  latin: 'Sample',
  japanese: '文字もじモジ',
  chineseTraditional: '字體樣式',
  chineseSimplified: '字体样式',
  korean: 'Sample',
  thai: 'Sample',
};

/** As de dispositivo: o nome do trecho (o que `isDeviceName` conhece) e o rótulo em inglês das japonesas. */
const DEVICE_KEYS = ['_sans', '_serif', '_typewriter'] as const;
const JAPANESE_DEVICE: readonly (readonly [key: string, english: string])[] = [['_ゴシック', '_gothic'], ['_等幅', '_gothicMono']];

/**
 * A ordem do rótulo dentro do grupo: alfabética sem diferenciar caixa. O original põe "MingLiU-ExtB" antes de "MingLiU_HKSCS-ExtB", o
 * contrário do ICU, que põe o sublinhado antes do hífen: o sublinhado é comparado como um símbolo depois do hífen.
 */
const compare = (a: string, b: string): number => a.replace(/_/g, '~').localeCompare(b.replace(/_/g, '~'), 'en', { sensitivity: 'base' });

interface Naming {
  readonly key: string;
  readonly label: string;
}

/** O nome do item de uma face (decisão 8): chave (vai no trecho) e rótulo (só exibição). */
function namingOf(f: FontFaceInfo, script: FontScript, english: boolean): Naming {
  const joined = f.typographicFamily ?? f.family;
  if (english) return { key: joined, label: joined };
  if (f.localTypographicFamily) return { key: joined, label: f.localTypographicFamily };
  if (f.localFamily) return { key: f.family, label: f.localFamily };
  // Sem nome local: a latina junta os pesos (família tipográfica); a CJK usa a família ID 1 e deixa os pesos separados.
  return script === 'latin' ? { key: joined, label: joined } : { key: f.family, label: f.family };
}

/**
 * As instaladas por grupo de escrita: o agrupamento e a ordenação com localeCompare custam caro (centenas de famílias) e a lista é pedida a cada
 * desenho do painel, inclusive a cada quadro da reprodução. O resultado só depende do catálogo e de `english`: fica guardado por catálogo.
 */
const installedCache = new WeakMap<readonly FontFaceInfo[], { english?: readonly FontFamilyEntry[]; native?: readonly FontFamilyEntry[] }>();

function installedEntries(catalog: readonly FontFaceInfo[], english: boolean): readonly FontFamilyEntry[] {
  const slot = installedCache.get(catalog) ?? {};
  installedCache.set(catalog, slot);
  const hit = english ? slot.english : slot.native;
  if (hit) return hit;
  const items = new Map<string, { key: string; label: string; script: FontScript; faces: FontFaceInfo[] }>();
  for (const f of catalog) {
    if (f.family === '') continue;
    const script = fontScriptOf(f);
    const { key, label } = namingOf(f, script, english);
    const id = `${label.toLowerCase()}|${key.toLowerCase()}`;
    const hit = items.get(id);
    if (hit) hit.faces.push(f);
    else items.set(id, { key, label, script, faces: [f] });
  }
  const installed: FontFamilyEntry[] = [...items.values()]
    .sort((a, b) => FONT_SCRIPT_ORDER.indexOf(a.script) - FONT_SCRIPT_ORDER.indexOf(b.script) || compare(a.label, b.label))
    .map((i) => ({
      key: i.key,
      label: i.label,
      group: 'installed',
      script: i.script,
      kind: i.faces.some((f) => f.outlines === 'cff') ? 'opentype' : 'truetype',
      faces: i.faces,
      sample: SAMPLE_BY_SCRIPT[i.script],
    }));
  if (english) slot.english = installed;
  else slot.native = installed;
  return installed;
}

/** Device, japonesas de dispositivo, símbolos, instaladas por grupo de escrita (o separador entre grupos é a troca de group/script). */
export function fontFamilyEntries(catalog: readonly FontFaceInfo[], opts: FontListOptions): readonly FontFamilyEntry[] {
  const device: FontFamilyEntry[] = DEVICE_KEYS.map((key) => ({ key, label: key, group: 'device', script: 'latin', kind: 'device', faces: [], sample: SAMPLE_BY_SCRIPT.latin }));
  const japanese: FontFamilyEntry[] = JAPANESE_DEVICE.map(([key, english]) => ({ key, label: opts.english ? english : key, group: 'japaneseDevice', script: 'japanese', kind: 'device', faces: [], sample: SAMPLE_BY_SCRIPT.japanese }));
  // Dois itens com o mesmo nome (o XFL os aceita) são uma escolha só: a referência do trecho é o nome.
  const symbols: FontFamilyEntry[] = [];
  for (const s of opts.symbols ?? []) {
    const key = `${s.name}*`;
    if (symbols.some((e) => same(e.key, key))) continue;
    symbols.push({ key, label: key, group: 'symbol', script: 'latin', kind: 'symbol', faces: [], sample: SAMPLE_BY_SCRIPT.latin });
  }
  const installed = installedEntries(catalog, opts.english);
  return [...device, ...japanese, ...symbols, ...installed];
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** O item que contém a face do trecho (pelo PostScript; a referência "Nome*" pelo símbolo; a de dispositivo pelo nome). */
export function entryOfRun(entries: readonly FontFamilyEntry[], run: Pick<TextRun, 'face' | 'postScript'>): FontFamilyEntry | null {
  if (run.postScript.endsWith('*') && run.postScript.length > 1) {
    const sym = entries.find((e) => e.group === 'symbol' && same(e.key, run.postScript));
    if (sym) return sym;
  }
  const device = entries.find((e) => e.kind === 'device' && (e.key === run.postScript || e.key === run.face));
  if (device) return device;
  if (run.postScript !== '') {
    const byPs = entries.find((e) => e.faces.some((f) => f.postScript === run.postScript));
    if (byPs) return byPs;
  }
  return entries.find((e) => e.group === 'installed' && same(e.key, run.face)) ?? null;
}

const STANDARD = ['Regular', 'Italic', 'Bold', 'Bold Italic'] as const;

/** Os estilos do item: Regular, Italic, Bold, Bold Italic que ele tem e depois os outros em ordem alfabética (ID 17, senão ID 2); dispositivo os quatro; símbolo nenhum. */
export function entryStyles(entry: FontFamilyEntry): readonly string[] {
  if (entry.kind === 'device') return STANDARD;
  if (entry.kind === 'symbol') return [];
  const names = entry.faces.map((f) => f.typographicStyle ?? f.style);
  const known = STANDARD.filter((s) => names.includes(s));
  const others = [...new Set(names.filter((n) => !(STANDARD as readonly string[]).includes(n)))].sort(compare);
  return [...known, ...others];
}

export type FontPreviewSize = 'small' | 'medium' | 'large' | 'extraLarge' | 'huge';
export const FONT_PREVIEW_SIZE_LABELS: Readonly<Record<FontPreviewSize, string>> = { small: 'Small', medium: 'Medium', large: 'Large', extraLarge: 'Extra Large', huge: 'Huge' };
/** px da amostra e altura da linha: Small e Huge; os outros três por interpolação (não capturados). */
export const FONT_PREVIEW_SIZES: Readonly<Record<FontPreviewSize, { readonly samplePx: number; readonly rowPx: number }>> = {
  small: { samplePx: 13, rowPx: 23 },
  medium: { samplePx: 18, rowPx: 31 },
  large: { samplePx: 22, rowPx: 37 },
  extraLarge: { samplePx: 26, rowPx: 42 },
  huge: { samplePx: 30, rowPx: 47 },
};

/** Os itens de fonte do documento (para as listas). */
export const symbolsOf = (doc: Pick<Doc, 'media'> | null | undefined): readonly FontItem[] => (doc?.media ?? []).filter((m): m is FontItem => m.kind === 'font');

/** O item (de qualquer grupo) pela chave do trecho ou pelo rótulo: a escolha de uma família digitada ou guardada. */
export const entryByKey = (entries: readonly FontFamilyEntry[], key: string): FontFamilyEntry | null => entries.find((e) => same(e.key, key)) ?? entries.find((e) => same(e.label, key)) ?? null;
