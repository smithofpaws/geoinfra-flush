// O que um passo do History guarda para ser repetido: o Replay e o Ctrl+V de passos copiados rodam estes ops na seleção do
// momento. Só tipos e a soma das setas, sem depender de history.ts (ele importa este módulo).
import type { TransformCommand } from './freeTransform';
import { quantize } from './geometry';

/** O que um passo guarda para ser repetido pelo Replay ou pelo Ctrl+V de passos copiados. Imutável; coordenadas em px do palco (já no twip). */
export type ReplayOp =
  | { readonly kind: 'move'; readonly dx: number; readonly dy: number }
  | { readonly kind: 'fillColor'; readonly color: string }
  | { readonly kind: 'transform'; readonly command: TransformCommand };

/**
 * A soma das setas: `a` seguido de `b`, com Moves vizinhas somadas numa só (o arredondamento é o de `quantize`). Como no original, a linha
 * Move de várias setas guarda o deslocamento total. Não muda `a` nem `b`.
 */
export function combineReplay(a: readonly ReplayOp[], b: readonly ReplayOp[]): readonly ReplayOp[] {
  const out: ReplayOp[] = [];
  for (const op of [...a, ...b]) {
    const last = out.at(-1);
    if (op.kind === 'move' && last?.kind === 'move') {
      const [dx, dy] = quantize([last.dx + op.dx, last.dy + op.dy]);
      out[out.length - 1] = { kind: 'move', dx, dy };
    } else out.push(op);
  }
  return out;
}
