// O CRC-32 do zip e do PNG (polinômio 0xEDB88320), num lugar só: o contêiner do XFL confere o CRC de cada entrada lida.
let table: Uint32Array | null = null;

/** CRC-32 do zip e do PNG, sem sinal. A tabela nasce no primeiro uso. */
export function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]!) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
