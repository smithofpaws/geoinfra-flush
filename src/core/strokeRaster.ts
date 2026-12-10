// Rasterizador puro das marcas dos estilos Ragged, Stipple e Hatched, para os testes medirem o Flush em Vitest sem canvas; a comparação visual mede o canvas de verdade.

import { alphaOf } from './color';
import type { RgbaImage } from './png';
import type { RoughPaint } from './roughStroke';

/** Amostras por lado de pixel (4 × 4 = 16 por pixel). */
const SUB = 4;

/**
 * A cobertura das marcas num quadro `width` × `height` de pixels de tela (palco × zoom), com 4×4 amostras por pixel: cada
 * RoughPaint é pintado de uma vez (a união das marcas dele, depois o alfa da cor por cima do que já está: sem escurecer onde as
 * marcas do mesmo lote se encostam). Linhas: cápsulas (ou retângulos com 'butt') de largura lineWidth; junção em ponta tratada
 * como redonda. Pontos: elipses do círculo de raio r pela `linear`. Saída RGBA preta com o alfa = cobertura (a do exportPNG).
 */
export function rasterizeRough(width: number, height: number, paints: readonly RoughPaint[], zoom = 1): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  const gw = width * SUB;
  const gh = height * SUB;
  const mask = new Uint8Array(gw * gh);
  const alpha = new Float64Array(width * height);
  for (const paint of paints) {
    mask.fill(0);
    // Caixa (em amostras) do que o lote tocou, para somar só ela.
    let x0 = gw;
    let y0 = gh;
    let x1 = 0;
    let y1 = 0;
    const touch = (ax: number, ay: number, bx: number, by: number) => {
      x0 = Math.min(x0, Math.max(0, Math.floor(ax)));
      y0 = Math.min(y0, Math.max(0, Math.floor(ay)));
      x1 = Math.max(x1, Math.min(gw, Math.ceil(bx)));
      y1 = Math.max(y1, Math.min(gh, Math.ceil(by)));
    };
    /** Marca as amostras do retângulo [ax, bx] × [ay, by] (em amostras) em que `inside(cx, cy)` vale, com o centro da amostra. */
    const stamp = (ax: number, ay: number, bx: number, by: number, inside: (cx: number, cy: number) => boolean) => {
      const sx0 = Math.max(0, Math.floor(ax));
      const sx1 = Math.min(gw, Math.ceil(bx));
      const sy0 = Math.max(0, Math.floor(ay));
      const sy1 = Math.min(gh, Math.ceil(by));
      for (let y = sy0; y < sy1; y++) for (let x = sx0; x < sx1; x++) if (inside(x + 0.5, y + 0.5)) mask[y * gw + x] = 1;
      touch(sx0, sy0, sx1, sy1);
    };
    const half = (paint.lineWidth * zoom * SUB) / 2;
    const round = (px: number, py: number) => stamp(px - half, py - half, px + half, py + half, (cx, cy) => (cx - px) ** 2 + (cy - py) ** 2 <= half * half);
    for (const line of paint.lines) {
      const pts = line.points.map((p) => [p[0] * zoom * SUB, p[1] * zoom * SUB] as const);
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i]!;
        const [bx, by] = pts[i + 1]!;
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const len = Math.sqrt(len2);
        if (paint.cap === 'round') {
          stamp(Math.min(ax, bx) - half, Math.min(ay, by) - half, Math.max(ax, bx) + half, Math.max(ay, by) + half, (cx, cy) => {
            const u = len2 > 0 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / len2)) : 0;
            const ex = cx - (ax + u * dx);
            const ey = cy - (ay + u * dy);
            return ex * ex + ey * ey <= half * half;
          });
        } else {
          // Ponta reta ('butt'): retângulo de comprimento len e largura lineWidth, sem as pontas redondas.
          stamp(Math.min(ax, bx) - half, Math.min(ay, by) - half, Math.max(ax, bx) + half, Math.max(ay, by) + half, (cx, cy) => {
            if (len2 === 0) return false;
            const u = ((cx - ax) * dx + (cy - ay) * dy) / len2;
            if (u < 0 || u > 1) return false;
            const across = Math.abs(((cx - ax) * dy - (cy - ay) * dx) / len);
            return across <= half;
          });
          if (i > 0) round(ax, ay);
        }
      }
    }
    if (paint.discs.length) {
      const [a, b, c, d] = paint.linear;
      const det = a * d - b * c;
      for (const disc of paint.discs) {
        if (Math.abs(det) < 1e-12) continue;
        const cx0 = disc.center[0] * zoom * SUB;
        const cy0 = disc.center[1] * zoom * SUB;
        const r = disc.r * zoom * SUB;
        // O círculo de raio r levado pela parte linear: caixa pelos extremos, teste pela inversa.
        const ex = r * Math.hypot(a, c);
        const ey = r * Math.hypot(b, d);
        stamp(cx0 - ex, cy0 - ey, cx0 + ex, cy0 + ey, (sx, sy) => {
          const vx = sx - cx0;
          const vy = sy - cy0;
          const ux = (d * vx - c * vy) / det;
          const uy = (-b * vx + a * vy) / det;
          return ux * ux + uy * uy <= r * r;
        });
      }
    }
    // O alfa da cor do lote por cima do que já está (um passo por lote).
    const colorAlpha = alphaOf(paint.stroke.color) / 255;
    const px0 = Math.floor(x0 / SUB);
    const py0 = Math.floor(y0 / SUB);
    const px1 = Math.min(width, Math.ceil(x1 / SUB));
    const py1 = Math.min(height, Math.ceil(y1 / SUB));
    for (let py = py0; py < py1; py++) {
      for (let px = px0; px < px1; px++) {
        let n = 0;
        for (let sy = 0; sy < SUB; sy++) for (let sx = 0; sx < SUB; sx++) n += mask[(py * SUB + sy) * gw + px * SUB + sx]!;
        if (!n) continue;
        const a = (n / (SUB * SUB)) * colorAlpha;
        const old = alpha[py * width + px]!;
        alpha[py * width + px] = old + a * (1 - old);
      }
    }
  }
  for (let i = 0; i < alpha.length; i++) data[i * 4 + 3] = Math.round(alpha[i]! * 255);
  return { width, height, data };
}
