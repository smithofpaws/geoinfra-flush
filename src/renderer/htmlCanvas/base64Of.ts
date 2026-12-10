// Export HTML Canvas: bytes em base64 para a API de teste da página (renderFrame devolve os pixels em texto). btoa em pedaços (um String.fromCharCode de uma vez estoura a pilha).

/** Os bytes em base64 (btoa em blocos de 32 KB). */
export function base64Of(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
