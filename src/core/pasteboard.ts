// O cinza fora do palco: quem o trata quando o aperto cai nele, se ele recebe o mouse e a conversão janela -> documento.
// Puro: o StageArea passa booleanos e pontos; nada aqui sabe de DOM.
import type { Point } from './geometry';
import type { ToolId } from './tools';

/** O que decide se o cinza fora do palco recebe o mouse: o View > Pasteboard do documento e a edição isolada de símbolo. */
export interface PasteboardInput {
  /** View > Pasteboard ligado (o `props.pasteboard` do StageArea; `!doc.pasteboardOff`). */
  readonly pasteboard: boolean;
  /** Edição isolada de símbolo: não há palco, a vista toda é área de desenho. */
  readonly isolated: boolean;
}

/** O cinza recebe o mouse: Pasteboard ligado, ou edição isolada (desligado, o #c0c0c0 não recebe nada). */
export function grayReceivesMouse(v: PasteboardInput): boolean {
  return v.pasteboard || v.isolated;
}

/**
 * Quem trata o aperto (e o duplo clique, e o mover sem botão) que cai no cinza, fora do elemento do palco:
 * 'stage' = os mesmos tratadores do palco, como se o aperto fosse nele (todas as ferramentas..a3);
 * 'view'  = o tratador da própria vista (Hand sempre; Lasso e Pen com o cinza recebendo o mouse, que já agiam no cinza);
 * 'ignore'= nada acontece.
 */
export type GrayPress = 'stage' | 'view' | 'ignore';

/** Ferramentas que não seguem o tratador do palco quando o cinza recebe o mouse; o resto cai em 'stage'. */
const GRAY_WHEN_RECEIVING: Partial<Record<ToolId, GrayPress>> = {
  hand: 'view',
  lasso: 'view',
  pen: 'view',
  text: 'ignore',
};

export function grayPress(tool: ToolId, v: PasteboardInput): GrayPress {
  // A Hand rola nos dois modos (com o Pasteboard desligado não há o que rolar).
  if (tool === 'hand') return 'view';
  if (!grayReceivesMouse(v)) return 'ignore';
  return GRAY_WHEN_RECEIVING[tool] ?? 'stage';
}

/**
 * O ponto (nas coordenadas do `toStage` do StageArea: as do palco menos o deslocamento da edição) está sobre o palco?
 * Meio aberto, [0, width) x [0, height), como o elemento que recebe o ponteiro.
 */
export function onStage(p: Point, stage: { readonly width: number; readonly height: number }, offset: Point = [0, 0]): boolean {
  const x = p[0] + offset[0];
  const y = p[1] + offset[1];
  return x >= 0 && y >= 0 && x < stage.width && y < stage.height;
}

/**
 * O deslocamento que o soltar do mover (Selection) aplica: com o cinza sem mouse e o soltar fora do palco, [0, 0] (a seleção volta
 * ao lugar; `moveRelease` decide se o passo some), senão o próprio deslocamento (/ move-near / move-grey).
 */
export function moveReleaseOffset(offset: Point, v: PasteboardInput, releasedOnStage: boolean): Point {
  return grayReceivesMouse(v) || releasedOnStage ? offset : [0, 0];
}

/**
 * O ponto da vista sob um ponto da janela: `client` e `stageOrigin` (o canto de cima à esquerda do elemento do palco) em px de tela,
 * `scale` a escala de tela (zoom x unidade), `offset` o deslocamento da edição de símbolo. Vale igual dentro e fora do palco:
 * coordenadas negativas e além do tamanho do palco são pontos do documento como os outros.
 */
export function viewToDocument(client: Point, stageOrigin: Point, scale: number, offset: Point = [0, 0]): Point {
  return [(client[0] - stageOrigin[0]) / scale - offset[0], (client[1] - stageOrigin[1]) / scale - offset[1]];
}
