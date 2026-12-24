// Base64 puro: o .nfl guarda os bytes das mídias em texto e a página exportada leva os sons assim. Sem btoa/Buffer, para o core rodar em qualquer lugar.
// Por tabelas de bytes: três minutos de WAV são 30 MB, e um texto montado caractere a caractere levava segundos.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CODES = Uint8Array.from(ALPHABET, (c) => c.charCodeAt(0));
/** O valor de cada código ASCII; -1 = fora do alfabeto. */
const VALUES = new Int8Array(128).fill(-1);
CODES.forEach((code, i) => (VALUES[code] = i));
const PAD = 61;

export function bytesToBase64(bytes: Uint8Array): string {
  const n = bytes.length;
  const out = new Uint8Array(Math.ceil(n / 3) * 4);
  let o = 0;
  for (let i = 0; i < n; i += 3) {
    const v = (bytes[i]! << 16) | ((i + 1 < n ? bytes[i + 1]! : 0) << 8) | (i + 2 < n ? bytes[i + 2]! : 0);
    out[o++] = CODES[(v >> 18) & 63]!;
    out[o++] = CODES[(v >> 12) & 63]!;
    out[o++] = i + 1 < n ? CODES[(v >> 6) & 63]! : PAD;
    out[o++] = i + 2 < n ? CODES[v & 63]! : PAD;
  }
  return new TextDecoder().decode(out);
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
      let v = 0;
      if (at < body) {
        const code = text.charCodeAt(at);
        v = code < 128 ? VALUES[code]! : -1;
        if (v < 0) return null;
      }
      n = (n << 6) | v;
    }
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}
