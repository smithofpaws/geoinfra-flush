// A janela Bitmap Properties editável: o formulário, o estado dos controles, a conferência da Quality, o OK, a troca da origem (Update e Import...)
// e o caminho relativo do arquivo de origem. Regra do original. Código puro e imutável:
// nada muda o que recebe; o mesmo `doc` = nada mudou (quem chama grava o passo assim mesmo, como o original).
import type { BitmapData, BitmapItem, Doc } from './document';
import { checkLibraryName } from './library';
import { resolveInstances } from './symbol';
import { INTEGER_ALERT, integerRangeAlert } from './fieldAlerts';

/** Uma origem lida pelo Update ou pelo Import... (ainda não aplicada). */
export interface BitmapSource {
  readonly width: number;
  readonly height: number;
  readonly data: BitmapData;
  /** Absoluto (o arquivo que foi lido). */
  readonly sourcePath: string;
  readonly modified?: number;
}

export interface BitmapPropertiesForm {
  readonly name: string;
  readonly smoothing: boolean;
  readonly compression: 'photo' | 'lossless';
  /** 'default' = o rádio de cima ("Use imported JPEG data" / "Use publish setting: N"); 'custom' = Custom. */
  readonly qualityMode: 'default' | 'custom';
  /** O campo Custom como digitado ("50" quando o item não tem qualidade própria). */
  readonly customText: string;
  readonly deblocking: boolean;
  readonly source?: BitmapSource;
}

export function bitmapPropertiesForm(item: BitmapItem): BitmapPropertiesForm {
  return {
    name: item.name,
    smoothing: item.smoothing === true,
    compression: item.compression,
    qualityMode: item.quality !== undefined ? 'custom' : 'default',
    customText: String(item.quality ?? 50),
    deblocking: item.deblocking === true,
  };
}

export interface BitmapDialogControls {
  /** "Use imported JPEG data" (dados de JPEG, os da origem nova se houver) ou `Use publish setting: ${documentQuality}`. */
  readonly defaultLabel: string;
  /** Quality, os rádios, o campo e o deblocking: só em Photo. */
  readonly qualityVisible: boolean;
  /** Campo Custom e "(100=highest)". */
  readonly customEnabled: boolean;
  readonly deblockingEnabled: boolean;
}

export function bitmapDialogControls(item: BitmapItem, form: BitmapPropertiesForm, documentQuality: number): BitmapDialogControls {
  return bitmapQualityControls((form.source?.data ?? item.data).format === 'jpeg', form, documentQuality);
}

/** O estado dos controles da Quality; `fromJpeg`: o rádio de cima fala dos dados importados. */
export function bitmapQualityControls(fromJpeg: boolean, form: Pick<BitmapPropertiesForm, 'compression' | 'qualityMode'>, documentQuality: number): BitmapDialogControls {
  const qualityVisible = form.compression === 'photo';
  // O campo e o deblocking só com Photo e Custom; a marca do deblocking fica (cinza) fora de Custom e escondida no Lossless.
  const custom = qualityVisible && form.qualityMode === 'custom';
  return {
    defaultLabel: fromJpeg ? 'Use imported JPEG data' : `Use publish setting: ${documentQuality}`,
    qualityVisible,
    customEnabled: custom,
    deblockingEnabled: custom,
  };
}

/** Os mesmos ajustes de compressão (compressão, qualidade, smoothing e deblocking). */
export function sameBitmapSettings(a: BitmapItem, b: BitmapItem): boolean {
  return a.compression === b.compression && a.quality === b.quality && a.smoothing === b.smoothing && a.deblocking === b.deblocking;
}

export const QUALITY_RANGE_TEXT = integerRangeAlert('0', '100');
export const QUALITY_INTEGER_TEXT = INTEGER_ALERT;
export const BITMAP_IMPORT_FAILED = 'The bitmap could not be imported.';

/** /^\s*-?\d+\s*$/ → o inteiro, ou 'range' fora de 0..100; o resto (vazio, letras) → 'integer'. */
export function parseBitmapQuality(text: string): number | 'range' | 'integer' {
  if (!/^\s*-?\d+\s*$/.test(text)) return 'integer';
  const n = Number(text.trim());
  return n >= 0 && n <= 100 ? n : 'range';
}

export type BitmapPropertiesResult = { readonly doc: Doc } | { readonly refused: 'empty' | 'taken' } | { readonly invalid: 'range' | 'integer' };

/**
 * O item que o formulário descreve (o que o OK gravaria, com `name`; o Test mede este): a compressão, a qualidade própria (só Photo com Custom, conferida),
 * Allow smoothing, Enable deblocking e a origem nova. A qualidade inválida volta como { invalid }.
 */
export function bitmapItemOfForm(item: BitmapItem, form: BitmapPropertiesForm, name = form.name): BitmapItem | { readonly invalid: 'range' | 'integer' } {
  let quality: number | undefined;
  if (form.compression === 'photo' && form.qualityMode === 'custom') {
    const parsed = parseBitmapQuality(form.customText);
    if (typeof parsed === 'string') return { invalid: parsed };
    quality = parsed;
  }
  const s = form.source;
  const from = s ?? item;
  const { quality: _q, smoothing: _s, deblocking: _d, modified: _m, ...rest } = item;
  return {
    ...rest,
    name,
    width: from.width,
    height: from.height,
    data: from.data,
    compression: form.compression,
    ...(s ? { sourcePath: s.sourcePath } : {}),
    ...(from.modified !== undefined ? { modified: from.modified } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(form.smoothing ? { smoothing: true as const } : {}),
    ...(form.deblocking ? { deblocking: true as const } : {}),
  };
}

/**
 * O OK. Confere a Quality (só com Photo e Custom) e depois o nome (checkLibraryName na pasta do item). Aplica: nome (o mesmo sem diferenciar caixa fica),
 * smoothing, compressão, quality (Photo + Custom; senão some), deblocking, a origem nova (data, width, height, sourcePath, modified) e resolveInstances
 * (as instâncias de todas as cenas e símbolos ganham a caixa nova; a matriz fica). Nada mudou → { doc } com o MESMO objeto. Não muta nada.
 */
export function applyBitmapProperties(doc: Doc, id: string, form: BitmapPropertiesForm): BitmapPropertiesResult {
  const item = doc.media?.find((m): m is BitmapItem => m.kind === 'bitmap' && m.id === id);
  if (!item) return { doc };
  const probe = bitmapItemOfForm(item, form);
  if ('invalid' in probe) return probe;
  const verdict = checkLibraryName(doc, item.folder, form.name, id);
  if (verdict !== 'ok') return { refused: verdict };
  const name = form.name.toLowerCase() === item.name.toLowerCase() ? item.name : form.name;
  const next = bitmapItemOfForm(item, form, name) as BitmapItem;
  const unchanged = !form.source && next.name === item.name && sameBitmapSettings(next, item);
  if (unchanged) return { doc };
  return { doc: resolveInstances({ ...doc, media: doc.media!.map((m) => (m.id === id ? next : m)) }) };
}

/** Relativo (".\ui-src\a.png", "sub/a.png") → junto da pasta de `documentPath` (separador do próprio caminho); absoluto ("C:\…", "\\srv\…", "/…") → igual; relativo sem documento → null. */
export function resolveSourcePath(sourcePath: string, documentPath: string | null): string | null {
  if (/^[A-Za-z]:[\\/]/.test(sourcePath) || sourcePath.startsWith('\\\\') || sourcePath.startsWith('/')) return sourcePath;
  if (documentPath === null) return null;
  const sep = documentPath.includes('\\') ? '\\' : '/';
  const cut = Math.max(documentPath.lastIndexOf('\\'), documentPath.lastIndexOf('/'));
  const folder = cut < 0 ? [] : documentPath.slice(0, cut).split(/[\\/]/);
  for (const part of sourcePath.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') folder.pop();
    else folder.push(part);
  }
  return folder.join(sep);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Wednesday, November 4, 2026  9:13:16 AM" (dia da semana e mês por extenso, dois espaços, hora sem zero à esquerda), hora local. */
export function mediaDialogDate(seconds: number): string {
  const d = new Date(seconds * 1000);
  const h = d.getHours();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}  ${h % 12 === 0 ? 12 : h % 12}:${two(d.getMinutes())}:${two(d.getSeconds())} ${h < 12 ? 'AM' : 'PM'}`;
}
