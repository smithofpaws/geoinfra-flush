// Zlib (o formato que o corpo do CWS e o PNG pedem) pelo CompressionStream('deflate') do Chromium. Existe na janela e no Worker de exportação, e é a mesma
// função nos dois: o SWF e o PNG saem iguais byte a byte de qualquer lado.

export async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
