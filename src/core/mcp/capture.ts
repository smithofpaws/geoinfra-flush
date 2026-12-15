// O plano da captura do palco do MCP: a fonte é a do Export Image (exportSource) e o tamanho é o do Full Document Size a 72 dpi,
// com a escala opcional por width/height. Puro: quem desenha e comprime é o renderer (renderExportImage, pngParts, deflate).
import { IDENTITY } from '../affine';
import { MAX_EXPORT_PX, exportPlan, exportSource, type ExportPlan, type ExportSource } from '../exportImage';
import { screenChain, screenMatrix } from '../screenTree';
import { failOutcome, okOutcome, resolveTarget, type McpOutcome, type McpWorld } from './world';

export interface McpCapturePlan {
  readonly source: ExportSource;
  /** Full Document Size; pixel = 1 / k. */
  readonly plan: ExportPlan;
  /** 1-based, para o structuredContent. */
  readonly frame: number;
  readonly timeline: { readonly kind: 'scene' | 'symbol'; readonly name: string };
}

/**
 * Sem width/height: exportPlan(source, 'full', 72) (k = 1). Só width → k = width / largura do documento; só height → k = height / altura;
 * os dois → k = o menor dos dois (cabe na caixa, proporção mantida). Lado da imagem = max(1, round(lado × k)). Maior que MAX_EXPORT_PX → erro.
 */
export function planCapture(world: McpWorld, args: Readonly<Record<string, unknown>>): McpOutcome<McpCapturePlan> {
  const t = resolveTarget(world, args, { frame: true });
  if (!t.ok) return t;
  const { doc, timeline } = t.value;
  let source = exportSource(doc, t.value.symbolId, t.value.frame, t.value.scene);
  const wanted = (v: unknown): number | null => (typeof v === 'number' ? v : null);
  const [w, h] = [wanted(args.width), wanted(args.height)];
  let plan: ExportPlan;
  if (w === null && h === null) {
    plan = exportPlan(source, 'full', 72);
  } else {
    const ks = [w === null ? Infinity : w / source.width, h === null ? Infinity : h / source.height];
    const k = Math.min(...ks);
    plan = {
      width: Math.max(1, Math.round(source.width * k)),
      height: Math.max(1, Math.round(source.height * k)),
      matrix: { ...IDENTITY, a: k, d: k },
      pixel: 1 / k,
    };
  }
  // Num documento de telas a tela atual fica no deslocamento dela (como no palco): a matriz soma a translação e a fonte leva a cadeia das telas, para a amostragem do bitmap sair
  // como a do palco. O fundo esmaecido das mães não entra na captura.
  if (doc.screens && t.value.kind === 'scene') {
    const at = screenMatrix(doc);
    source = { ...source, screens: screenChain(doc) };
    plan = { ...plan, matrix: { ...plan.matrix, tx: plan.matrix.tx + plan.matrix.a * at.tx, ty: plan.matrix.ty + plan.matrix.d * at.ty } };
  }
  if (plan.width > MAX_EXPORT_PX || plan.height > MAX_EXPORT_PX) return failOutcome(`The image would be ${plan.width} x ${plan.height} pixels; the limit is ${MAX_EXPORT_PX}.`);
  return okOutcome({ source, plan, frame: t.value.frame + 1, timeline: { kind: t.value.kind, name: timeline.name } });
}
