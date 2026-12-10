// As telas de apoio do palco em camadas. O documento desenhado fica numa imagem (`shot`) e, quando só a seleção anda, o que está parado vira
// imagens (`still0..2`); cada quadro copia a imagem e desenha só o que muda. Aqui ficam o estado de desenho do contexto (que os auxílios herdam do que o
// documento deixou), a cópia exata e a composição de uma imagem, e as telas.

import { sizeCanvas } from './canvasSize';

type Paint = string | CanvasGradient | CanvasPattern;

/** O que save/restore guarda, menos transformação e recorte. */
export interface CtxState {
  readonly fillStyle: Paint;
  readonly strokeStyle: Paint;
  readonly lineWidth: number;
  readonly lineCap: CanvasLineCap;
  readonly lineJoin: CanvasLineJoin;
  readonly miterLimit: number;
  readonly lineDash: readonly number[];
  readonly lineDashOffset: number;
  readonly globalAlpha: number;
  readonly globalCompositeOperation: GlobalCompositeOperation;
  readonly font: string;
  readonly textAlign: CanvasTextAlign;
  readonly textBaseline: CanvasTextBaseline;
  readonly direction: CanvasDirection;
  readonly fontKerning: CanvasFontKerning;
  readonly letterSpacing: string;
  readonly wordSpacing: string;
  readonly imageSmoothingEnabled: boolean;
  readonly imageSmoothingQuality: ImageSmoothingQuality;
  readonly filter: string;
  readonly shadowBlur: number;
  readonly shadowColor: string;
  readonly shadowOffsetX: number;
  readonly shadowOffsetY: number;
}

/** Os campos de texto que um navegador mais velho pode não ter: ficam como vieram (ausentes) em vez de virarem `undefined` escrito de volta. */
type Loose = Record<string, unknown>;
const OPTIONAL_TEXT: readonly string[] = ['fontKerning', 'letterSpacing', 'wordSpacing'];

export function captureCtxState(ctx: CanvasRenderingContext2D): CtxState {
  const c = ctx as unknown as Loose;
  const out: Loose = {
    fillStyle: ctx.fillStyle,
    strokeStyle: ctx.strokeStyle,
    lineWidth: ctx.lineWidth,
    lineCap: ctx.lineCap,
    lineJoin: ctx.lineJoin,
    miterLimit: ctx.miterLimit,
    lineDash: [...ctx.getLineDash()],
    lineDashOffset: ctx.lineDashOffset,
    globalAlpha: ctx.globalAlpha,
    globalCompositeOperation: ctx.globalCompositeOperation,
    font: ctx.font,
    textAlign: ctx.textAlign,
    textBaseline: ctx.textBaseline,
    direction: ctx.direction,
    imageSmoothingEnabled: ctx.imageSmoothingEnabled,
    imageSmoothingQuality: ctx.imageSmoothingQuality,
    filter: ctx.filter,
    shadowBlur: ctx.shadowBlur,
    shadowColor: ctx.shadowColor,
    shadowOffsetX: ctx.shadowOffsetX,
    shadowOffsetY: ctx.shadowOffsetY,
  };
  for (const k of OPTIONAL_TEXT) if (c[k] !== undefined) out[k] = c[k];
  return out as unknown as CtxState;
}

/** Repõe o estado capturado. A transformação, o recorte e a pilha do save/restore não são tocados. */
export function applyCtxState(ctx: CanvasRenderingContext2D, s: CtxState): void {
  const c = ctx as unknown as Loose;
  const state = s as unknown as Loose;
  for (const k of Object.keys(state)) {
    if (k === 'lineDash') continue;
    // Os de texto opcionais só se escrevem se o contexto os conhece.
    if (OPTIONAL_TEXT.includes(k) && c[k] === undefined) continue;
    c[k] = state[k];
  }
  ctx.setLineDash([...s.lineDash]);
}

/** Cópia exata (mesmo tamanho): save, identidade, 'copy', alfa 1, drawImage(from, 0, 0), restore. O estado de `to` não muda. Sem recorte ativo em `to`. */
export function copyCanvas(to: CanvasRenderingContext2D, from: HTMLCanvasElement): void {
  to.save();
  to.setTransform(1, 0, 0, 1, 0, 0);
  to.globalCompositeOperation = 'copy';
  to.globalAlpha = 1;
  to.filter = 'none';
  to.shadowColor = 'rgba(0, 0, 0, 0)'; // doc-color: sombra transparente (estado do contexto)
  to.drawImage(from, 0, 0);
  to.restore();
}

/** Composição (source-over, alfa 1, identidade, sem filtro nem sombra) com save/restore. */
export function compositeCanvas(to: CanvasRenderingContext2D, from: HTMLCanvasElement): void {
  to.save();
  to.setTransform(1, 0, 0, 1, 0, 0);
  to.globalCompositeOperation = 'source-over';
  to.globalAlpha = 1;
  to.filter = 'none';
  to.shadowColor = 'rgba(0, 0, 0, 0)'; // doc-color: sombra transparente (estado do contexto)
  to.drawImage(from, 0, 0);
  to.restore();
}

export type StillRole = 'shot' | 'still0' | 'still1' | 'still2';
const canvases = new Map<StillRole, HTMLCanvasElement>();

/** A tela de apoio do papel, do tamanho pedido (sizeCanvas: troca de tamanho limpa; mesmo tamanho, reset). Fora do DOM. */
export function stillCanvas(role: StillRole, width: number, height: number): HTMLCanvasElement {
  let canvas = canvases.get(role);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvases.set(role, canvas);
  }
  sizeCanvas(canvas, width, height);
  return canvas;
}

/** A tela de apoio do papel como está (sem mudar o tamanho), ou undefined se nunca foi pedida. */
export function peekStillCanvas(role: StillRole): HTMLCanvasElement | undefined {
  return canvases.get(role);
}

/** Zera as telas `still*` (width = height = 0) e libera a memória; o `shot` fica. */
export function releaseStillCanvases(): void {
  for (const [role, canvas] of canvases) {
    if (role === 'shot') continue;
    canvas.width = 0;
    canvas.height = 0;
  }
}
