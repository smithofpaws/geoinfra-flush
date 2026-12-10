// A tela à parte do desenho. O mesmo código que desenha o palco desenha as exportações dentro de um Worker, onde não há `document`: a tela nasce aqui,
// `document.createElement('canvas')` na janela e `OffscreenCanvas` no Worker. Nenhuma regra mora aqui; o desenho só usa o que as duas telas têm em comum.

export type ScratchCanvas = HTMLCanvasElement | OffscreenCanvas;

/** document.createElement('canvas') com o tamanho, ou new OffscreenCanvas(w, h) onde não há `document` (o Worker). Sem tamanho, o 300 × 150 do HTML. */
export function newCanvas(width = 300, height = 150): ScratchCanvas {
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width, height });
  return new OffscreenCanvas(width, height);
}

/**
 * getContext('2d', settings) dos dois tipos de tela, visto como CanvasRenderingContext2D (o único lugar do cast: o desenho só usa o que os dois têm). As opções
 * (willReadFrequently) ficam a cargo de quem chama: a escolha do Chromium entre desenhar na GPU e na CPU depende delas.
 */
export function context2d(canvas: ScratchCanvas, settings?: CanvasRenderingContext2DSettings): CanvasRenderingContext2D {
  const ctx = (canvas as HTMLCanvasElement).getContext('2d', settings);
  if (!ctx) throw new Error('A tela não deu o contexto 2D.');
  return ctx;
}

/**
 * Se a tela de `like` foi pedida com willReadFrequently (as de exportação são, nos dois lados; as do palco não). A tela de rascunho do desenho nasce com o mesmo valor:
 * sem isso o Chromium põe a da janela na GPU e a do Worker na CPU, e a borda suavizada sai diferente entre os dois caminhos.
 */
export function readsFrequently(like: CanvasRenderingContext2D): boolean {
  return like.getContextAttributes().willReadFrequently === true;
}
