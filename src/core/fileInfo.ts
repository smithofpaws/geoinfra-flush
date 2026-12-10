// File > File Info: os dados do documento que vão na XMP do SWF. O dado, a janela (aba Description), a leitura/gravação no .nfl
// e a XMP. Puro e imutável.

import type { Doc } from './document';

export type CopyrightStatus = 'unknown' | 'copyrighted' | 'publicDomain';

export interface FileInfo {
  readonly title: string;
  readonly author: string;
  readonly authorTitle: string;
  readonly description: string;
  /** 0 a 5 (0 = sem xmp:Rating). */
  readonly rating: number;
  readonly descriptionWriter: string;
  /** Na ordem; sem vazios; cada um sem espaços nas pontas. */
  readonly keywords: readonly string[];
  readonly copyrightStatus: CopyrightStatus;
  readonly copyrightNotice: string;
  readonly copyrightUrl: string;
}

export const EMPTY_FILE_INFO: FileInfo = {
  title: '',
  author: '',
  authorTitle: '',
  description: '',
  rating: 0,
  descriptionWriter: '',
  keywords: [],
  copyrightStatus: 'unknown',
  copyrightNotice: '',
  copyrightUrl: '',
};

export const fileInfoOf = (doc: Doc): FileInfo => doc.fileInfo ?? EMPTY_FILE_INFO;

const TEXT_KEYS = ['title', 'author', 'authorTitle', 'description', 'descriptionWriter', 'copyrightNotice', 'copyrightUrl'] as const;
const same = (a: FileInfo, b: FileInfo): boolean =>
  TEXT_KEYS.every((k) => a[k] === b[k]) &&
  a.rating === b.rating &&
  a.copyrightStatus === b.copyrightStatus &&
  a.keywords.length === b.keywords.length &&
  a.keywords.every((k, i) => k === b.keywords[i]);

/** Igual → o mesmo doc (OK sem mudança não marca); vazio tira a chave. */
export function setFileInfo(doc: Doc, info: FileInfo): Doc {
  if (same(fileInfoOf(doc), info)) return doc;
  if (same(EMPTY_FILE_INFO, info)) {
    const { fileInfo: _off, ...rest } = doc;
    return rest;
  }
  return { ...doc, fileInfo: info };
}

/** O documento que o Desfazer/Refazer/History devolveu, com o File Info de agora (não é passo). */
export function keepFileInfo(present: Doc, restored: Doc): Doc {
  return setFileInfo(restored, fileInfoOf(present));
}

// ---- Arquivo .nfl ----

/** Só os campos diferentes do vazio; null = todos iguais. */
export function fileInfoToJson(info: FileInfo): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const k of TEXT_KEYS) if (info[k] !== EMPTY_FILE_INFO[k]) out[k] = info[k];
  if (info.rating !== 0) out.rating = info.rating;
  if (info.keywords.length) out.keywords = [...info.keywords];
  if (info.copyrightStatus !== 'unknown') out.copyrightStatus = info.copyrightStatus;
  return Object.keys(out).length ? out : null;
}

export function readFileInfo(raw: unknown): FileInfo | { readonly error: string } {
  if (raw === undefined) return EMPTY_FILE_INFO;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { error: 'fileInfo must be an object' };
  const out: Record<string, unknown> = { ...EMPTY_FILE_INFO };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const fail = (what: string) => ({ error: `fileInfo.${k} ${what}` });
    if ((TEXT_KEYS as readonly string[]).includes(k)) {
      if (typeof v !== 'string') return fail('must be text');
      out[k] = v;
    } else if (k === 'rating') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 5) return fail('must be a whole number from 0 to 5');
      out[k] = v;
    } else if (k === 'keywords') {
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) return fail('must be a list of text');
      out[k] = [...(v as string[])];
    } else if (k === 'copyrightStatus') {
      if (!COPYRIGHT_STATUS_LIST.some((c) => c.value === v)) return fail('is not one of the known values');
      out[k] = v;
    }
    // outras chaves: um Flush mais novo
  }
  const info = out as unknown as FileInfo;
  return same(info, EMPTY_FILE_INFO) ? EMPTY_FILE_INFO : info;
}

// ---- Keywords ----

/** "um; dois, tres" → ['um', 'dois', 'tres'] (; ou , separam; pontas sem espaço; vazios fora). */
export function parseKeywords(text: string): readonly string[] {
  return text
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** ['um', 'dois', 'tres'] → "um; dois; tres". */
export const keywordsText = (keywords: readonly string[]): string => keywords.join('; ');

// ---- A janela ----

/** As 13 abas na ordem do original; só Description funciona. */
export const FILE_INFO_TABS: readonly { readonly label: string; readonly enabled: boolean }[] = [
  'Description',
  'IPTC',
  'Camera Data',
  'Video Data',
  'Audio Data',
  'Mobile SWF',
  'Categories',
  'Origin',
  'DICOM',
  'History',
  'Illustrator',
  'Advanced',
  'Raw Data',
].map((label) => ({ label, enabled: label === 'Description' }));

export const COPYRIGHT_STATUS_LIST: readonly { readonly label: 'Unknown' | 'Copyrighted' | 'Public Domain'; readonly value: CopyrightStatus }[] = [
  { label: 'Unknown', value: 'unknown' },
  { label: 'Copyrighted', value: 'copyrighted' },
  { label: 'Public Domain', value: 'publicDomain' },
];

export interface FileInfoDialog {
  readonly info: FileInfo;
  readonly keywordsText: string;
}

export const openFileInfoDialog = (info: FileInfo): FileInfoDialog => ({ info, keywordsText: keywordsText(info.keywords) });

export const confirmFileInfo = (d: FileInfoDialog): FileInfo => ({ ...d.info, keywords: parseKeywords(d.keywordsText) });

// ---- XMP ----

/** Os namespaces do padrão XMP usados (dc, xmp, photoshop, xmpRights, rdf): identificadores técnicos do padrão, não interface. */
export const XMP_NS: Readonly<Record<'rdf' | 'dc' | 'xmp' | 'photoshop' | 'xmpRights', string>> = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/',
  xmpRights: 'http://ns.adobe.com/xap/1.0/rights/',
};

/** O texto como o original o grava: & < > como entidades, quebra de linha como &#xA; (e \r, \t), aspas literais, outros controles C0 fora. */
function escapeXmp(text: string): string {
  let out = '';
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if (c === 0x0a) out += '&#xA;';
    else if (c === 0x0d) out += '&#xD;';
    else if (c === 0x09) out += '&#x9;';
    else if (c < 0x20 || c === 0x7f) continue;
    else out += ch;
  }
  return out;
}

const alt = (tag: string, text: string): string => `<${tag}><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmp(text)}</rdf:li></rdf:Alt></${tag}>`;
const desc = (prefix: keyof typeof XMP_NS, body: string): string => `<rdf:Description rdf:about="" xmlns:${prefix}="${XMP_NS[prefix]}">${body}</rdf:Description>`;
const simple = (tag: string, text: string): string => (text === '' ? '' : `<${tag}>${escapeXmp(text)}</${tag}>`);

/**
 * O rdf:RDF da tag Metadata. Sem File Info (undefined ou vazio) é só o dc:format; com campos, um rdf:Description por namespace na ordem
 * dc (format, title, creator, description, subject, rights), xmp (Rating), photoshop (AuthorsPosition, CaptionWriter), xmpRights (Marked,
 * WebStatement); campo vazio não vai; sem espaços entre elementos. Determinístico (sem programa, datas nem ids).
 */
export function swfXmp(info: FileInfo | undefined): string {
  const i = info ?? EMPTY_FILE_INFO;
  const dc =
    '<dc:format>application/x-shockwave-flash</dc:format>' +
    (i.title ? alt('dc:title', i.title) : '') +
    (i.author ? `<dc:creator><rdf:Seq><rdf:li>${escapeXmp(i.author)}</rdf:li></rdf:Seq></dc:creator>` : '') +
    (i.description ? alt('dc:description', i.description) : '') +
    (i.keywords.length ? `<dc:subject><rdf:Bag>${i.keywords.map((k) => `<rdf:li>${escapeXmp(k)}</rdf:li>`).join('')}</rdf:Bag></dc:subject>` : '') +
    (i.copyrightNotice ? alt('dc:rights', i.copyrightNotice) : '');
  const xmp = i.rating > 0 ? desc('xmp', `<xmp:Rating>${i.rating}</xmp:Rating>`) : '';
  const photoshop = i.authorTitle || i.descriptionWriter ? desc('photoshop', simple('photoshop:AuthorsPosition', i.authorTitle) + simple('photoshop:CaptionWriter', i.descriptionWriter)) : '';
  const marked = i.copyrightStatus === 'copyrighted' ? '<xmpRights:Marked>True</xmpRights:Marked>' : i.copyrightStatus === 'publicDomain' ? '<xmpRights:Marked>False</xmpRights:Marked>' : '';
  const rights = marked || i.copyrightUrl ? desc('xmpRights', marked + simple('xmpRights:WebStatement', i.copyrightUrl)) : '';
  return `<rdf:RDF xmlns:rdf="${XMP_NS.rdf}">${desc('dc', dc)}${xmp}${photoshop}${rights}</rdf:RDF>`;
}

/** O XMP do SWF sem File Info: os SWF das versões anteriores continuam com os mesmos bytes. */
export const SWF_XMP = swfXmp(undefined);

const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
function unescapeXmp(text: string): string {
  return text.replace(ENTITY, (_m, e: string) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return String.fromCodePoint(code);
  });
}

/** Lê as dez propriedades de um rdf:RDF qualquer (o do original ou o nosso), decodificando entidades; o resto é ignorado. */
export function fileInfoFromXmp(rdf: string): FileInfo {
  const first = (re: RegExp): string => {
    const m = re.exec(rdf);
    return m ? unescapeXmp(m[1]!) : '';
  };
  const altText = (tag: string): string => first(new RegExp(`<${tag}>\\s*<rdf:Alt>\\s*<rdf:li[^>]*>([\\s\\S]*?)</rdf:li>`));
  const bag = /<dc:subject>\s*<rdf:Bag>([\s\S]*?)<\/rdf:Bag>/.exec(rdf);
  const keywords = bag ? [...bag[1]!.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/g)].map((m) => unescapeXmp(m[1]!)) : [];
  const marked = first(/<xmpRights:Marked>([\s\S]*?)<\/xmpRights:Marked>/);
  const rating = Number(first(/<xmp:Rating>([\s\S]*?)<\/xmp:Rating>/));
  return {
    title: altText('dc:title'),
    author: first(/<dc:creator>\s*<rdf:Seq>\s*<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/),
    authorTitle: first(/<photoshop:AuthorsPosition>([\s\S]*?)<\/photoshop:AuthorsPosition>/),
    description: altText('dc:description'),
    rating: Number.isInteger(rating) && rating >= 0 && rating <= 5 ? rating : 0,
    descriptionWriter: first(/<photoshop:CaptionWriter>([\s\S]*?)<\/photoshop:CaptionWriter>/),
    keywords,
    copyrightStatus: marked === 'True' ? 'copyrighted' : marked === 'False' ? 'publicDomain' : 'unknown',
    copyrightNotice: altText('dc:rights'),
    copyrightUrl: first(/<xmpRights:WebStatement>([\s\S]*?)<\/xmpRights:WebStatement>/),
  };
}
