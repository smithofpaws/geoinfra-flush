// O plano da captura do palco do MCP: a fonte é a do Export Image (exportSource) e o tamanho é o do Full Document Size a 72 dpi,
// com a escala opcional por width/height. Puro: quem desenha e comprime é o renderer (renderExportImage, pngParts, deflate).
import { IDENTITY } from '../affine';
import { MAX_EXPORT_PX, exportPlan, exportSource, type ExportPlan, type ExportSource } from '../exportImage';
import { timelineFrameCount } from '../document';
import type { SlideExportFrame } from '../htmlCanvas/slides';
import { screenChain, screenMatrix, screenTimeline } from '../screenTree';
import { slideShowPlan, slideViewFrame } from '../slideshow';
import { resolveSlide, slidesProblem } from './slides';
import { failOutcome, okOutcome, resolveDocument, resolveTarget, savedDoc, type McpOutcome, type McpWorld } from './world';

export interface McpCapturePlan {
  readonly source: ExportSource;
  /** Full Document Size; pixel = 1 / k. */
  readonly plan: ExportPlan;
  /** 1-based, para o structuredContent. */
  readonly frame: number;
  readonly timeline: { readonly kind: 'scene' | 'symbol' | 'slide'; readonly name: string };
  /** Só com `slide`: o que o renderer pinta no lugar de `source`. */
  readonly slide?: SlideExportFrame;
}

/**
 * Sem width/height: exportPlan(source, 'full', 72) (k = 1). Só width → k = width / largura do documento; só height → k = height / altura;
 * os dois → k = o menor dos dois (cabe na caixa, proporção mantida). Lado da imagem = max(1, round(lado × k)). Maior que MAX_EXPORT_PX → erro.
 */
export function planCapture(world: McpWorld, args: Readonly<Record<string, unknown>>): McpOutcome<McpCapturePlan> {
  if (typeof args.slide === 'string') return planSlideCapture(world, args, args.slide);
  const t = resolveTarget(world, args, { frame: true });
  if (!t.ok) return t;
  const { doc, timeline } = t.value;
  let source = exportSource(doc, t.value.symbolId, t.value.frame, t.value.scene);
  let plan = sizedPlan(source, args);
  // Num documento de telas a tela atual fica no deslocamento dela (como no palco): a matriz soma a translação e a fonte leva a cadeia das telas, para a amostragem do bitmap sair
  // como a do palco. O fundo esmaecido das mães não entra na captura.
  if (doc.screens && t.value.kind === 'scene') {
    const at = screenMatrix(doc);
    source = { ...source, screens: screenChain(doc) };
    plan = { ...plan, matrix: { ...plan.matrix, tx: plan.matrix.tx + plan.matrix.a * at.tx, ty: plan.matrix.ty + plan.matrix.d * at.ty } };
  }
  const big = tooBig(plan);
  if (big !== null) return failOutcome(big);
  return okOutcome({ source, plan, frame: t.value.frame + 1, timeline: { kind: t.value.kind, name: timeline.name } });
}

/** O tamanho e a matriz do plano pelo width/height pedido. */
function sizedPlan(source: ExportSource, args: Readonly<Record<string, unknown>>): ExportPlan {
  const wanted = (v: unknown): number | null => (typeof v === 'number' ? v : null);
  const [w, h] = [wanted(args.width), wanted(args.height)];
  if (w === null && h === null) return exportPlan(source, 'full', 72);
  const k = Math.min(w === null ? Infinity : w / source.width, h === null ? Infinity : h / source.height);
  return { width: Math.max(1, Math.round(source.width * k)), height: Math.max(1, Math.round(source.height * k)), matrix: { ...IDENTITY, a: k, d: k }, pixel: 1 / k };
}

const tooBig = (plan: ExportPlan): string | null =>
  plan.width > MAX_EXPORT_PX || plan.height > MAX_EXPORT_PX ? `The image would be ${plan.width} x ${plan.height} pixels; the limit is ${MAX_EXPORT_PX}.` : null;

/** O slide pedido como a página o mostra (a raiz e as mães por baixo), sem trocar o slide atual: o quadro padrão é o 1 e as translações das telas vão no quadro pintado. */
function planSlideCapture(world: McpWorld, args: Readonly<Record<string, unknown>>, name: string): McpOutcome<McpCapturePlan> {
  if (args.scene !== undefined || args.symbol !== undefined) return failOutcome('Invalid arguments: slide cannot be combined with scene or symbol.');
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const doc = savedDoc(found.value.editor);
  const problem = slidesProblem(doc, found.value.file.name);
  if (problem !== null) return failOutcome(problem);
  const screen = resolveSlide(doc, found.value.file.name, name);
  if (!screen.ok) return screen;
  const frame = typeof args.frame === 'number' ? args.frame : 1;
  const count = Math.max(1, timelineFrameCount(screenTimeline(doc, screen.value.id)!));
  if (frame < 1 || frame > count) return failOutcome(`Frame ${frame} is outside the timeline (1 to ${count}).`);
  const source = exportSource(doc, null, 0, 0);
  const plan = sizedPlan(source, args);
  const big = tooBig(plan);
  if (big !== null) return failOutcome(big);
  const slide = slideViewFrame(doc, slideShowPlan(doc)!, screen.value.id, frame - 1)!;
  return okOutcome({ source, plan, frame, timeline: { kind: 'slide', name: screen.value.name }, slide });
}
