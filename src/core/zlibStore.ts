// Stream zlib sem compressão (blocos *stored*): serve para pôr pixels já prontos num campo que pede zlib (o `BitmapData` sem perda) sem depender de um deflate.
// RFC 1950 e 1951; escrito a partir delas.

const MAX_BLOCK = 65535;

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i += 3800) {
    const end = Math.min(data.length, i + 3800);
    for (let j = i; j < end; j++) {
      a += data[j]!;
      b += a;
    }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** Cabeçalho `78 01`, blocos stored de até 65535 bytes (o último com a marca de fim) e o Adler-32. */
export function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + blocks * 5 + raw.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let at = 2;
  for (let i = 0; i < blocks; i++) {
    const chunk = raw.subarray(i * MAX_BLOCK, Math.min(raw.length, (i + 1) * MAX_BLOCK));
    out[at++] = i === blocks - 1 ? 1 : 0;
    out[at++] = chunk.length & 255;
    out[at++] = chunk.length >> 8;
    out[at++] = ~chunk.length & 255;
    out[at++] = (~chunk.length >> 8) & 255;
    out.set(chunk, at);
    at += chunk.length;
  }
  const sum = adler32(raw);
  out[at++] = sum >>> 24;
  out[at++] = (sum >>> 16) & 255;
  out[at++] = (sum >>> 8) & 255;
  out[at] = sum & 255;
  return out;
}
