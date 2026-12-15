// A medida do texto sobre o cinza numa captura da vista. O palco é branco e opaco, o cinza é outra cor: o mesmo campo de texto aparece nos dois, a um número inteiro de
// pixels um do outro, com a mesma cobertura nas letras. Sem caixa branca, cada pixel do campo é a mistura `fundo × (1 − cobertura) + tinta`, canal a canal;
// no palco o fundo é 255 (s = 255·m + k) e no cinza `g` (p = g·m + k), com m = 1 − cobertura e k = tinta. Logo s − p = (255 − g)·m, que fica entre 0 e 255 − g.
// Puro: só lê as imagens que recebe.

import type { RgbaImage } from './png';

export type Rgb = readonly [number, number, number];
/** Uma captura da vista e o cinza dela. Todas do mesmo tamanho e da mesma vista; o palco (branco) é o mesmo em todas. */
export interface BackdropShot {
  readonly image: RgbaImage;
  readonly gray: Rgb;
}
/** Retângulo em pixels da imagem: x, y inclusive; x + w, y + h exclusive. */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * O retângulo do documento (left, top, largura, altura) em pixels da imagem: `origin` é onde o canto (0, 0) do documento cai na imagem e `scale` os pixels por unidade do
 * documento. Floor no canto de cima e ceil no de baixo: a caixa cobre todo pixel que o campo toca.
 */
export function pixelRectOf(at: readonly [number, number, number, number], origin: readonly [number, number], scale: number): PixelRect {
  const x = Math.floor(origin[0] + at[0] * scale);
  const y = Math.floor(origin[1] + at[1] * scale);
  return { x, y, w: Math.ceil(origin[0] + (at[0] + at[2]) * scale) - x, h: Math.ceil(origin[1] + (at[1] + at[3]) * scale) - y };
}

export interface TextBackdropStats {
  /** Pixels da caixa inteira (linha da caixa incluída) com os três canais ≥ 250, na 1ª captura: o fundo branco (o cinza e as tintas da cena nunca chegam lá). */
  readonly nearWhite: number;
  /** Pixels do miolo medidos: a caixa menos 2 px de cada lado (fora da linha e do pontilhado, que no par do palco tem outra fase). */
  readonly pixels: number;
  /** Com `dx`: pixels do miolo (alguma captura, algum canal) em que palco − cinza sai de [−tol, (255 − cinza) + tol]: fora de qualquer mistura com cobertura 0 a 1. */
  readonly outOfRange: number;
  /** Com `dx` e duas capturas de cinzas diferentes: o maior erro, em níveis, do pixel do palco previsto pelas duas (m = (p1 − p2) / (g1 − g2), k = p1 − g1·m, 255·m + k) contra o medido; null sem isso. */
  readonly twinError: number | null;
  /** Com `dx`: pixels do miolo iguais (±1 em cada canal) ao par no palco, na 1ª captura. */
  readonly sameAsTwin: number;
}

/** Tinta mais clara que isto em todo canal é o branco do fundo. */
const NEAR_WHITE = 250;
/** Quantos pixels de cada lado da caixa ficam fora da medida (a linha e o pontilhado). */
const EDGE = 2;
const CHANNELS = [0, 1, 2] as const;

/** `dx` = distância em pixels da imagem até o mesmo campo no palco (null: só `nearWhite`). `tol` (padrão 2) só vale para `outOfRange`. */
export function textBackdropStats(shots: readonly BackdropShot[], box: PixelRect, dx: number | null, tol = 2): TextBackdropStats {
  const first = shots[0]!.image;
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < first.width && y < first.height;
  const at = (image: RgbaImage, x: number, y: number): number => (y * image.width + x) * 4;

  let nearWhite = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      if (!inside(x, y)) continue;
      const i = at(first, x, y);
      if (first.data[i]! >= NEAR_WHITE && first.data[i + 1]! >= NEAR_WHITE && first.data[i + 2]! >= NEAR_WHITE) nearWhite++;
    }
  }

  // Os canais em que as duas primeiras capturas têm cinzas diferentes: só neles a mistura se separa em m e k.
  const second = shots[1];
  const spread = second ? CHANNELS.filter((c) => second.gray[c] !== shots[0]!.gray[c]) : [];
  const predicts = dx !== null && spread.length > 0;

  let pixels = 0;
  let outOfRange = 0;
  let sameAsTwin = 0;
  let twinError = predicts ? 0 : null;
  if (dx !== null) {
    for (let y = box.y + EDGE; y < box.y + box.h - EDGE; y++) {
      for (let x = box.x + EDGE; x < box.x + box.w - EDGE; x++) {
        if (!inside(x, y) || !inside(x + dx, y)) continue;
        pixels++;
        let out = false;
        for (const shot of shots) {
          const p = at(shot.image, x, y);
          const s = at(shot.image, x + dx, y);
          for (const c of CHANNELS) {
            const diff = shot.image.data[s + c]! - shot.image.data[p + c]!;
            if (diff < -tol || diff > 255 - shot.gray[c] + tol) out = true;
          }
        }
        if (out) outOfRange++;
        const p = at(first, x, y);
        const s = at(first, x + dx, y);
        if (CHANNELS.every((c) => Math.abs(first.data[s + c]! - first.data[p + c]!) <= 1)) sameAsTwin++;
        if (predicts && second) {
          const q = at(second.image, x, y);
          for (const c of spread) {
            const g1 = shots[0]!.gray[c];
            const p1 = first.data[p + c]!;
            const m = (p1 - second.image.data[q + c]!) / (g1 - second.gray[c]);
            const k = p1 - g1 * m;
            const predicted = 255 * m + k;
            // O palco é o mesmo nas duas capturas: vale a medida de cada uma.
            for (const shot of [shots[0]!, second]) twinError = Math.max(twinError!, Math.abs(predicted - shot.image.data[at(shot.image, x + dx, y) + c]!));
          }
        }
      }
    }
  } else {
    // Sem par no palco só se conta o miolo, para o "nada medido" do `textBackdropProblems`.
    for (let y = box.y + EDGE; y < box.y + box.h - EDGE; y++) for (let x = box.x + EDGE; x < box.x + box.w - EDGE; x++) if (inside(x, y)) pixels++;
  }
  return { nearWhite, pixels, outOfRange, twinError, sameAsTwin };
}

/** 'glyphs': só as letras (nearWhite 0, outOfRange 0, twinError ≤ tolerance quando medido). 'opaque': o fundo do campo é do original (todo o miolo igual ao par). */
export type TextBackdropKind = 'glyphs' | 'opaque';

/** Os problemas em frases (vazio = passou). `tolerance` (padrão 3) é o teto do twinError. */
export function textBackdropProblems(stats: TextBackdropStats, kind: TextBackdropKind, tolerance = 3): string[] {
  if (stats.pixels === 0) return ['a caixa está fora da imagem (ou é pequena demais): nada foi medido'];
  const problems: string[] = [];
  if (kind === 'opaque') {
    if (stats.sameAsTwin !== stats.pixels) problems.push(`o fundo do campo devia ser igual ao do palco: só ${stats.sameAsTwin} de ${stats.pixels} pixels do miolo são iguais ao par (ou falta o dx)`);
    return problems;
  }
  if (stats.nearWhite > 0) problems.push(`caixa branca em volta das letras: ${stats.nearWhite} pixels brancos (nearWhite)`);
  if (stats.outOfRange > 0) problems.push(`${stats.outOfRange} pixels do miolo fora de qualquer mistura com o palco (outOfRange)`);
  if (stats.twinError !== null && stats.twinError > tolerance) problems.push(`a cor no cinza erra até ${stats.twinError.toFixed(2)} níveis o que o palco prevê (twinError, teto ${tolerance})`);
  return problems;
}
