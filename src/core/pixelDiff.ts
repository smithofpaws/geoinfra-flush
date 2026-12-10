// Comparação exata (sem tolerância) de duas imagens já decodificadas: a conta que prova que as imagens de antes e de
// depois da troca das cores por tokens são iguais pixel a pixel. Só `import type`: o script carrega este arquivo direto pelo Node, que apaga tipos mas não resolve import
// sem extensão. Sem regra do original: a tela do Flush de antes é a referência.
import type { RgbaImage } from './png';

export interface PixelDiff {
  readonly sameSize: boolean;
  /** Pixels com qualquer canal (R, G, B ou A) diferente; com tamanhos diferentes, os pixels da maior. */
  readonly count: number;
  /** A menor caixa com todos os pixels diferentes; null se count é 0 ou os tamanhos diferem. */
  readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
}

/** Comparação exata (sem tolerância) de duas imagens decodificadas. */
export function exactPixelDiff(a: RgbaImage, b: RgbaImage): PixelDiff {
  if (a.width !== b.width || a.height !== b.height) {
    return { sameSize: false, count: Math.max(a.width * a.height, b.width * b.height), box: null };
  }
  let count = 0;
  let minX = a.width;
  let minY = a.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2] && a.data[i + 3] === b.data[i + 3]) continue;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { sameSize: true, count, box: count === 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
}
