// Leitor de arquivo .ico. Sem imports: o scripts/dist.mts lê este módulo direto pelo Node.

/** O diretório de um .ico: lado (0 = 256), bytes e posição de cada imagem. */
export function readIcoDirectory(ico: Uint8Array): { size: number; bytes: number; offset: number }[] {
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  if (ico.length < 6 || view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) throw new Error('.ico inválido');
  const count = view.getUint16(4, true);
  if (ico.length < 6 + 16 * count) throw new Error('.ico inválido');
  const list: { size: number; bytes: number; offset: number }[] = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + 16 * i;
    list.push({ size: ico[at] === 0 ? 256 : ico[at]!, bytes: view.getUint32(at + 8, true), offset: view.getUint32(at + 12, true) });
  }
  return list;
}

/** As imagens de um .ico na ordem do diretório: lado (0 = 256) e os bytes da imagem como estão no arquivo (DIB ou PNG). Lança Error se o .ico for inválido ou uma imagem passar do fim. */
export function icoImages(ico: Uint8Array): { size: number; bytes: Uint8Array }[] {
  return readIcoDirectory(ico).map((d) => {
    if (d.offset + d.bytes > ico.length) throw new Error('.ico inválido: imagem passa do fim do arquivo');
    return { size: d.size, bytes: ico.subarray(d.offset, d.offset + d.bytes) };
  });
}
