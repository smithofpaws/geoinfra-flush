// Export HTML Canvas: os bytes de uma mídia (bitmap e fonte) dentro do JSON da página, como data URI em base64. Puro (o base64 do core), então a exportação e a página usam o mesmo.

import { base64ToBytes, bytesToBase64 } from '../base64';

/** "data:<mime>;base64,<bytes>". */
export const toDataUri = (mime: string, bytes: Uint8Array): string => `data:${mime};base64,${bytesToBase64(bytes)}`;

/** Os bytes e o MIME de um data URI em base64; null se não é um (ou o base64 não fecha). Uri vazia = null (a mídia que não pôde ser lida). */
export function fromDataUri(uri: string): { readonly mime: string; readonly bytes: Uint8Array } | null {
  const match = /^data:([^;,]*);base64,/.exec(uri);
  if (!match) return null;
  const bytes = base64ToBytes(uri.slice(match[0].length));
  return bytes ? { mime: match[1]!, bytes } : null;
}
