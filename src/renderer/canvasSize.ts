/**
 * Põe a tela no tamanho pedido e a deixa limpa e com o estado padrão, como a atribuição de `width`/`height` fazia, mas só realoca
 * quando o tamanho muda: atribuir a largura de uma tela do tamanho do palco a cada desenho (e a cada quadro da reprodução)
 * descarta e recria o buffer de pixels, o que custa caro em software e cresce com a escala.
 */
export function sizeCanvas(canvas: HTMLCanvasElement, width: number, height: number): void {
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    return;
  }
  const ctx = canvas.getContext('2d');
  // reset(): limpa os pixels e repõe transformação, alfa, composição, filtro e a pilha do save/restore.
  if (ctx && typeof ctx.reset === 'function') ctx.reset();
  else canvas.width = width;
}
