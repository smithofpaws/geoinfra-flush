import { deflateSync } from 'node:zlib';
import { encodePng, type RgbaImage } from '../core/png';

/** O tipo MIME pela extensão: jpeg, svg+xml, gif, senão png. */
export const mimeOf = (path: string): string => (/\.jpe?g$/i.test(path) ? 'image/jpeg' : /\.svg$/i.test(path) ? 'image/svg+xml' : /\.gif$/i.test(path) ? 'image/gif' : 'image/png');

export const pngOf = (image: RgbaImage): Buffer => Buffer.from(encodePng(image, { colors: 'bit24alpha', filter: 'none', interlaced: false }, (raw) => new Uint8Array(deflateSync(raw))));
