// Base64 puro: o .nfl guarda os bytes das mídias em texto. Sem btoa/Buffer, para o core rodar em qualquer lugar.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const LOOKUP: Readonly<Record<string, number>> = Object.fromEntries(Array.from(ALPHABET, (c, i) => [c, i]));

export function bytesToBase64(bytes: Uint8Array): string {
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out.push(ALPHABET[(n >> 18) & 63]!, ALPHABET[(n >> 12) & 63]!, b === undefined ? '=' : ALPHABET[(n >> 6) & 63]!, c === undefined ? '=' : ALPHABET[n & 63]!);
  }
  return out.join('');
}

/** null se o texto não é base64 válido (tamanho que não fecha em 4, caractere fora do alfabeto, `=` fora do fim). */
export function base64ToBytes(text: string): Uint8Array | null {
  if (text.length % 4 !== 0) return null;
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const body = text.length - pad;
  const out = new Uint8Array((text.length / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const at = i + k;
      const v = at >= body ? 0 : LOOKUP[text[at]!];
      if (v === undefined) return null;
      n = (n << 6) | v;
    }
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}
