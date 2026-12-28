// As camadas Mask no desenho: a ordem de baixo para cima, a camada escondida pelo cadeado e a mascarada cortada pela silhueta da máscara.
// Quem decide o que corta e quando é core/mask.ts (maskRoles, maskClipAt); aqui só se pinta: a mascarada vai para uma tela à parte, a silhueta
// (os preenchimentos do elemento de baixo da máscara, opacos: cor, alfa e gradiente não contam) para outra, e `destination-in` deixa só o que está
// dentro dela. O traço da máscara não entra na silhueta.

import type { GroupElement, SymbolItem, Timeline } from '../core/document';
import { groupBounds, maskingClip, strokePad } from '../core/group';
import { isTweenPart, maskClipAt, maskRoles, type MaskClip, type MaskRole } from '../core/mask';
import { fillLoops, type Shape } from '../core/shape';
import type { Segment } from '../core/geometry';
import { context2d, newCanvas, readsFrequently, type ScratchCanvas } from './canvasFactory';

/** Desenha a linha `index` inteira (o onion de baixo, o quadro, o onion de cima) no contexto dado. */
export type PaintLayer = (target: CanvasRenderingContext2D, index: number) => void;

/**
 * Duas telas reaproveitadas entre um desenho e outro: a da camada cortada e a da silhueta. Um par por valor de willReadFrequently: o contexto de uma tela
 * fica com as opções do primeiro getContext, então o palco e a exportação não podem dividir a tela, senão quem pedir primeiro decide para o outro.
 */
const scratch: (ScratchCanvas | undefined)[][] = [[], []];

/** A tela `slot` do tamanho de `like`, limpa, com a mesma transformação, o mesmo willReadFrequently e sem estado sobrando. */
function scratchLike(slot: number, like: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const frequent = readsFrequently(like);
  const pool = scratch[frequent ? 1 : 0]!;
  const canvas = (pool[slot] ??= newCanvas());
  if (canvas.width !== like.canvas.width || canvas.height !== like.canvas.height) {
    canvas.width = like.canvas.width;
    canvas.height = like.canvas.height;
  }
  const ctx = context2d(canvas, frequent ? { willReadFrequently: true } : undefined);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(like.getTransform());
  return ctx;
}

/** Os laços de uma forma como um caminho só: todos os preenchimentos, de todas as cores. */
function addLoops(path: Path2D, loops: readonly (readonly Segment[])[]) {
  for (const loop of loops) {
    if (loop.length === 0) continue;
    path.moveTo(loop[0]!.a[0], loop[0]!.a[1]);
    for (const seg of loop) {
      if (seg.line) path.lineTo(seg.b[0], seg.b[1]);
      else path.quadraticCurveTo(seg.c[0], seg.c[1], seg.b[0], seg.b[1]);
    }
    path.closePath();
  }
}

/**
 * A silhueta opaca da máscara: forma = os laços de fillLoops de todas as cores num caminho só, 'nonzero' (os laços têm o preenchimento à direita, então
 * a soma é a união); quadro interpolado de um Shape Tween = cada cor com 'evenodd' (o contorno de fora e o buraco do tween), como cada cor marcada (Fill.evenOdd) de uma forma.
 */
export function drawMaskSilhouette(ctx: CanvasRenderingContext2D, clip: MaskClip): void {
  ctx.fillStyle = '#000000'; // doc-color: silhueta da máscara
  for (const part of clip.parts) {
    if (isTweenPart(part)) {
      for (const fill of part.fills) {
        const path = new Path2D();
        addLoops(path, fill.loops);
        ctx.fill(path, 'evenodd');
      }
      continue;
    }
    const path = new Path2D();
    const loops = fillLoops(part as Shape);
    addLoops(path, loops.filter((f) => !f.fill.evenOdd).flatMap((f) => f.loops));
    ctx.fill(path, 'nonzero');
    for (const f of loops.filter((x) => x.fill.evenOdd)) {
      const own = new Path2D();
      addLoops(own, f.loops);
      ctx.fill(own, 'evenodd');
    }
  }
}

/**
 * Desenha as linhas de baixo para cima (a última da lista primeiro). Papel 'hidden' (máscara travada com todas as mascaradas travadas): não
 * desenha. Papel 'clipped' com corte: `paint` numa tela à parte, a silhueta noutra, `destination-in` e o resultado composto em `ctx`; sem corte
 * (null: keyframe vazio na máscara) ou 'plain': `paint(ctx, i)` direto. O corte de cada máscara é pedido uma vez por chamada.
 * `skip` pula as linhas que o quadro de edição não redesenha (as de baixo, que estão na imagem de baixo).
 * Com uma função no lugar do contexto, ela devolve o contexto NA VEZ da linha `index` (o palco em camadas troca de imagem entre uma linha e outra):
 * a tela de apoio da mascarada e a composição dela usam esse contexto; quem passa o contexto de sempre não muda.
 * O corte vem de fora (`clipOf`): o palco o calcula pela Timeline (paintLayers) e o Export Image e a página do Export HTML Canvas o trazem pronto no ExportFrame.
 */
export function paintLayerStack(ctx: CanvasRenderingContext2D | ((index: number) => CanvasRenderingContext2D), roles: readonly MaskRole[], clipOf: (mask: number) => MaskClip | null, paint: PaintLayer, skip?: (index: number) => boolean): void {
  const at = (index: number): CanvasRenderingContext2D => (typeof ctx === 'function' ? ctx(index) : ctx);
  const clips = new Map<number, MaskClip | null>();
  for (let i = roles.length - 1; i >= 0; i--) {
    const role = roles[i]!;
    if (role.kind === 'hidden' || skip?.(i)) continue;
    if (role.kind === 'clipped') {
      if (!clips.has(role.mask)) clips.set(role.mask, clipOf(role.mask));
      const clip = clips.get(role.mask)!;
      if (clip) {
        const target = at(i);
        const layerCtx = scratchLike(0, target);
        paint(layerCtx, i);
        const maskCtx = scratchLike(1, target);
        drawMaskSilhouette(maskCtx, clip);
        layerCtx.setTransform(1, 0, 0, 1, 0, 0);
        layerCtx.globalCompositeOperation = 'destination-in';
        layerCtx.drawImage(maskCtx.canvas, 0, 0);
        layerCtx.globalCompositeOperation = 'source-over';
        target.save();
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.drawImage(layerCtx.canvas, 0, 0);
        target.restore();
        continue;
      }
    }
    paint(at(i), i);
  }
}

/** As linhas de `t` no quadro `frame` pelo paintLayerStack: os papéis são os do palco (ou os dados) e o corte vem do maskClipAt. */
export function paintLayers(ctx: CanvasRenderingContext2D | ((index: number) => CanvasRenderingContext2D), t: Timeline, frame: number, paint: PaintLayer, library?: readonly SymbolItem[], maskRolesOverride?: readonly MaskRole[], skip?: (index: number) => boolean): void {
  paintLayerStack(ctx, maskRolesOverride ?? maskRoles(t), (mask) => maskClipAt(t, mask, frame, library), paint, skip);
}

// ---- A máscara dentro de uma instância ----

/**
 * As telas de apoio do grupo `masking`, por valor de willReadFrequently, por profundidade (uma máscara dentro de outra) e por uso (0 = o desenho, 1 = a silhueta): separadas das do paintLayers, que a
 * mesma instância pode estar usando por fora. Cada uma só cresce; o desenho usa o canto de cima à esquerda do tamanho da caixa do grupo.
 */
const maskScreens: (ScratchCanvas | undefined)[][][] = [[], []];
/** Quantos grupos `masking` estão sendo desenhados um dentro do outro agora. */
let maskDepth = 0;

/** A tela de apoio `slot` da profundidade `depth`, com pelo menos w × h, limpa nesse tamanho e com a transformação de `like` deslocada para o canto (ox, oy) da tela de fora. */
function maskScreen(depth: number, slot: number, like: CanvasRenderingContext2D, w: number, h: number, ox: number, oy: number): CanvasRenderingContext2D {
  const frequent = readsFrequently(like);
  const perDepth = ((maskScreens[frequent ? 1 : 0]![depth] ??= []) as (ScratchCanvas | undefined)[]);
  const canvas = (perDepth[slot] ??= newCanvas());
  if (canvas.width < w) canvas.width = w;
  if (canvas.height < h) canvas.height = h;
  const ctx = context2d(canvas, frequent ? { willReadFrequently: true } : undefined);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  const t = like.getTransform();
  ctx.setTransform(t.a, t.b, t.c, t.d, t.e - ox, t.f - oy);
  return ctx;
}

/**
 * O grupo `masking` já posto (D12: o último dos `elements` é a camada Mask, as de antes as mascaradas): `drawInner(alvo)` desenha o solto e os de dentro menos o último numa tela de apoio, a silhueta de
 * maskingClip (a silhueta da Mask, drawMaskSilhouette) noutra, `destination-in` deixa só o que está dentro dela, e o resultado vai para `ctx`. Sem silhueta (`contentClip` null: a máscara sem preenchimento ou só texto)
 * os de dentro saem sem corte e o último não é desenhado. As telas são do tamanho da caixa do grupo na tela, presas à tela, e do mesmo willReadFrequently de `ctx`.
 */
export function paintMaskedGroup(ctx: CanvasRenderingContext2D, group: GroupElement, drawInner: (target: CanvasRenderingContext2D) => void): void {
  const clip = maskingClip(group);
  if (!clip) {
    drawInner(ctx);
    return;
  }
  const box = groupBounds(group);
  if (!box) return;
  // A caixa do grupo na tela (os quatro cantos pela transformação atual), com a espessura do traço mais uma folga de suavização, presa à tela.
  const t = ctx.getTransform();
  const margin = strokePad(group) * Math.hypot(t.a, t.b) + 2;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x, y] of [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]] as const) {
    xs.push(t.a * x + t.c * y + t.e);
    ys.push(t.b * x + t.d * y + t.f);
  }
  const left = Math.max(0, Math.floor(Math.min(...xs) - margin));
  const top = Math.max(0, Math.floor(Math.min(...ys) - margin));
  const right = Math.min(ctx.canvas.width, Math.ceil(Math.max(...xs) + margin));
  const bottom = Math.min(ctx.canvas.height, Math.ceil(Math.max(...ys) + margin));
  const [w, h] = [right - left, bottom - top];
  if (!(w > 0) || !(h > 0)) return;
  const depth = maskDepth++;
  try {
    const inner = maskScreen(depth, 0, ctx, w, h, left, top);
    drawInner(inner);
    // O que está dentro (uma máscara dentro de outra) usou as telas de uma profundidade a mais; a silhueta daqui fica na tela da nossa.
    const shape = maskScreen(depth, 1, ctx, w, h, left, top);
    drawMaskSilhouette(shape, clip);
    inner.setTransform(1, 0, 0, 1, 0, 0);
    inner.globalCompositeOperation = 'destination-in';
    inner.drawImage(shape.canvas, 0, 0, w, h, 0, 0, w, h);
    inner.globalCompositeOperation = 'source-over';
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(inner.canvas, 0, 0, w, h, left, top, w, h);
    ctx.restore();
  } finally {
    maskDepth = depth;
  }
}
