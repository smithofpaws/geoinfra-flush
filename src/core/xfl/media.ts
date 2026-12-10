// Os bitmaps do XFL: `<media>` com DOMBitmapItem como FlaMedia, o mesmo registro que o leitor do original produz (o `libraryFromFla` faz o resto). O `.dat` de `bin/`
// é a stream `M n` do .fla; o `LIBRARY/<href>` vale quando falta o `.dat` ou quando o arquivo mudou depois dele. Regras como no original.
import { jpegSize } from '../bitmap';
import { crc32 } from '../crc32';
import { FlaReadError } from '../fla/archive';
import type { FlaMediaEntry, FlaMediaInfo } from '../fla/contents';
import { checkBitmapStream, type FlaBitmapStream, MEDIA_PIXEL_BUDGET, readBitmapStream, xflJpegLength } from '../fla/media';
import type { FlaMedia } from '../fla/tree';
import { inflateRaw } from '../inflate';
import { rgbaToLossless } from '../importMedia';
import { decodePng, pngInfo } from '../png';
import { textOf, type XmlElement } from '../xml';
import { zlibStored } from '../zlibStore';
import { normalizeXflName, xflLibraryPath } from './container';
import { attr, boolAttr, clamp, elementKids, intAttr, kid, kids, numAttr } from './dom';
import type { XflExtraKind } from './elements';
import { splitItemPath, XFL_LIBRARY_LIMITS } from './library';

export interface XflMediaRead {
  /** Só os que abriram (com `bitmap`), na ordem de `<media>`, n = 1, 2, … */
  readonly media: readonly FlaMedia[];
  /** Nome inteiro normalizado → n (o último de dois com o mesmo nome vence; o outro conta `libraryItem`). */
  readonly indexOf: ReadonlyMap<string, number>;
}

const MAX_SIDE = 8192;
/** Teto de pixels decodificados (largura x altura x 4) por documento: depois dele os bitmaps seguintes ficam fora (unreadableMedia), contra o XFL de milhares de .dat de 8192 x 8192. */
export const XFL_MEDIA_PIXEL_BUDGET = MEDIA_PIXEL_BUDGET;
type BitmapInfo = Extract<FlaMediaInfo, { kind: 'bitmap' }>;

/**
 * Os campos do .fla a partir dos atributos: `compressionType="lossless"` → 1 (Lossless); `useImportedJPEGData="false"` → 2 (Custom, `quality` de 0 a 100, 50 sem o
 * atributo); senão 0 (Photo com a qualidade do documento, ou os dados importados do JPEG). `allowSmoothing` e `useDeblocking` ligam as caixas.
 */
export function xflBitmapInfo(item: XmlElement): BitmapInfo {
  const lossless = attr(item, 'compressionType') === 'lossless';
  const custom = !lossless && attr(item, 'useImportedJPEGData')?.trim().toLowerCase() === 'false';
  return {
    kind: 'bitmap',
    compression: lossless ? 1 : custom ? 2 : 0,
    quality: custom ? Math.round(clamp(numAttr(item, 'quality', 50), 0, 100)) : 50,
    smoothing: boolAttr(item, 'allowSmoothing', false),
    jpegLength: 0,
    deblocking: boolAttr(item, 'useDeblocking', false),
  };
}

/** `PublishSettings.xml` → a Quality do perfil atual (`current="true"`, senão o primeiro) no elemento de propriedades da publicação do filme; null = ausente ou fora de 0 a 100. */
export function xflJpegQuality(publish: XmlElement): number | null {
  const profiles = kids(publish, 'flash_profile');
  const profile = profiles.find((p) => attr(p, 'current')?.trim().toLowerCase() === 'true') ?? profiles[0];
  const quality = kid(kid(profile, 'PublishFlashProperties'), 'Quality');
  const text = quality ? textOf(quality).trim() : '';
  return /^\d{1,3}$/.test(text) && Number(text) <= 100 ? Number(text) : null;
}

const isPng = (b: Uint8Array): boolean => b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isJpeg = (b: Uint8Array): boolean => b.length >= 2 && b[0] === 0xff && b[1] === 0xd8;

/**
 * O arquivo de `LIBRARY/`: PNG (cobra o orçamento pelo cabeçalho, inflate com teto → pixels → o bitmap sem perda, em zlib sem compressão) ou JPEG (os bytes). Outro formato ou lado de 0 ou acima de
 * 8192: FlaReadError. O PNG que o decodificador não abre (16 bits, zlib estragado) também.
 */
export function readLibraryImage(bytes: Uint8Array, charge: (pixelBytes: number) => void = () => {}): FlaBitmapStream {
  if (isJpeg(bytes)) {
    const size = jpegSize(bytes);
    if (size && (size.width > MAX_SIDE || size.height > MAX_SIDE)) throw new FlaReadError(`JPEG de ${size.width}x${size.height}`, 0);
    if (size) charge(size.width * size.height * 4);
    return readBitmapStream(bytes, { kind: 'bitmap', compression: 0, quality: 50, smoothing: false, jpegLength: 0, deblocking: false });
  }
  if (!isPng(bytes)) throw new FlaReadError('Arquivo de LIBRARY/ que não é PNG nem JPEG', 0);
  try {
    const { width, height } = pngInfo(bytes);
    if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) throw new FlaReadError(`PNG de ${width}x${height}`, 0);
    // Cobra antes do inflate: o PNG bomba que falha depois dele também gasta o orçamento.
    charge(width * height * 4);
    // O fluxo das linhas filtradas (com o byte de filtro e o acréscimo do Adam7) nunca passa disto.
    const cap = height * (width * 4 + 1) + 8 * height + 1024;
    const image = decodePng(bytes, (z) => inflateRaw(z.subarray(2), cap));
    const { raw, hasAlpha } = rgbaToLossless(image);
    return { width, height, data: { format: 'lossless', hasAlpha, zlib: zlibStored(raw) } };
  } catch (e) {
    if (e instanceof FlaReadError) throw e;
    if (e instanceof Error) throw new FlaReadError(`PNG de LIBRARY/ ilegível: ${e.message}`, 0);
    throw e;
  }
}

const decimal = (text: string | undefined): number | null => (text !== undefined && /^\d{1,15}$/.test(text.trim()) ? Number(text.trim()) : null);
const normalizePath = (path: string): string => path.split('/').filter((s) => s !== '').join('/');

interface Source {
  readonly stream: string;
  readonly bitmap: FlaBitmapStream;
}

/**
 * Lê `<media>` do DOMDocument. Só `DOMBitmapItem` vira bitmap; o resto de `<media>` (som, vídeo, desconhecido) conta `libraryItem`, e o excesso sobre o teto de itens
 * também. Item sem pixels legíveis (nem `.dat` nem `LIBRARY/<href>`, ou os dois estragados) conta `unreadableMedia` e fica fora do índice.
 */
export function readXflMedia(root: XmlElement, file: ((name: string) => Uint8Array | null) | null, count: (kind: XflExtraKind, n?: number) => void): XflMediaRead {
  const max = XFL_LIBRARY_LIMITS.maxItems;
  const listed: { readonly el: XmlElement; readonly name: string }[] = [];
  for (const el of elementKids(kid(root, 'media'))) {
    const name = normalizePath(attr(el, 'name') ?? '');
    if (el.local !== 'DOMBitmapItem' || listed.length >= max || name === '') count('libraryItem');
    else listed.push({ el, name });
  }
  // O último com o mesmo nome vence.
  const lastOf = new Map<string, number>();
  listed.forEach((l, i) => lastOf.set(l.name, i));
  const survivors = listed.filter((l, i) => lastOf.get(l.name) === i);
  if (survivors.length < listed.length) count('libraryItem', listed.length - survivors.length);

  // O mesmo arquivo (sem diferenciar caixa) é lido e conferido uma vez: dois itens no mesmo `.dat` dividem o BitmapData.
  const memo = new Map<string, FlaBitmapStream | null>();
  let spent = 0;
  const overBudget = (): void => {
    if (spent >= XFL_MEDIA_PIXEL_BUDGET) throw new FlaReadError('Orçamento de pixels do XFL esgotado', 0);
  };
  const once = (key: string, read: () => FlaBitmapStream): FlaBitmapStream | null => {
    const k = key.toLowerCase();
    if (memo.has(k)) return memo.get(k)!;
    let stream: FlaBitmapStream | null = null;
    try {
      stream = read();
    } catch (e) {
      if (!(e instanceof FlaReadError)) throw e;
    }
    memo.set(k, stream);
    return stream;
  };

  const media: FlaMedia[] = [];
  const indexOf = new Map<string, number>();
  for (const { el, name } of survivors) {
    const info = xflBitmapInfo(el);
    const datHref = attr(el, 'bitmapDataHRef');
    const datName = datHref ? normalizeXflName(datHref) : null;
    const dat = file && datName ? file(`bin/${datName}`) : null;
    const href = attr(el, 'href');
    const libPath = href ? xflLibraryPath(href) : null;
    const lib = file && libPath && /\.(png|jpe?g)$/i.test(libPath) ? file(libPath) : null;
    // O arquivo de LIBRARY/ vale mais que o `.dat` quando o CRC32 ou o tamanho gravados não batem com ele (o sucessor o reimporta).
    const crc = decimal(attr(el, 'externalFileCRC32'));
    const size = decimal(attr(el, 'externalFileSize'));
    const changed = lib !== null && ((crc !== null && crc32(lib) !== crc) || (size !== null && lib.length !== size));
    const fromDat = (): Source | null => {
      if (!dat || !datName) return null;
      const bitmap = once(`bin/${datName}`, () => {
        overBudget();
        // Cobra pelo cabeçalho, antes de alocar os pixels (o cru cortado vale 256 MB com 26 bytes).
        const stream = readBitmapStream(dat, { ...info, jpegLength: xflJpegLength(dat) }, (n) => {
          spent += n;
        });
        checkBitmapStream(stream);
        return stream;
      });
      return bitmap ? { stream: `bin/${datName}`, bitmap } : null;
    };
    const fromLib = (): Source | null => {
      if (!lib || !libPath) return null;
      const bitmap = once(libPath, () => {
        overBudget();
        return readLibraryImage(lib, (n) => {
          spent += n;
        });
      });
      return bitmap ? { stream: libPath, bitmap } : null;
    };
    const chosen = dat === null || changed ? (fromLib() ?? fromDat()) : (fromDat() ?? fromLib());
    if (!chosen) {
      count('unreadableMedia');
      continue;
    }
    const n = media.length + 1;
    const { folder, leaf } = splitItemPath(name);
    const modified = intAttr(el, 'sourceLastImported');
    const entry: FlaMediaEntry = {
      stream: chosen.stream,
      n,
      name: leaf,
      sourcePath: attr(el, 'sourceExternalFilepath') ?? href ?? '',
      modified: modified !== undefined && modified >= 0 ? modified : 0,
      folder,
      id: name,
      info: { ...info, jpegLength: chosen.bitmap.data.format === 'jpeg' ? chosen.bitmap.data.bytes.length : 0 },
    };
    media.push({ entry, bitmap: chosen.bitmap });
    indexOf.set(name, n);
  }
  return { media, indexOf };
}
