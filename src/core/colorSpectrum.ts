// O espectro e a barra de brilho do painel Color. O Color guarda a escolha como três posições
// inteiras e a cor sai delas por HSL; tudo aqui é puro: o renderer só traduz o ponteiro em pixels do miolo e desenha.

import { alphaOf, opaqueColor, parseColor, toHex, withAlpha, type Rgb } from './color';
import type { PaintTarget } from './repaint';
import type { Fill } from './shape';

/** As três posições do painel Color: coluna e linha da marca no espectro e linha do ponteiro da barra, inteiros de 0 a 60. */
export interface SpectrumPositions {
  readonly mx: number;
  readonly my: number;
  readonly ly: number;
}

/** Miolo do espectro (60×60) e altura da barra; largura do miolo da barra; x da ponta do ponteiro a partir do miolo da barra. */
export const SPECTRUM_SIZE = 60;
export const BRIGHTNESS_BAR_WIDTH = 18;
export const BRIGHTNESS_POINTER_TIP_X = 20;
/** Aperto na barra a esta distância (px) do ponteiro ou menos é a alça: não move o ponteiro. */
export const BRIGHTNESS_HANDLE_REACH = 3;

const clamp60 = (v: number): number => Math.max(0, Math.min(SPECTRUM_SIZE, v));

/**
 * A cor das posições, '#rrggbb'. HSL com matiz 6·mx graus, saturação 1 − my/60 e luminosidade 1 − ly/60, tudo em inteiros: em ponto
 * flutuante 0,1·255 dá 25,4999… e o canal cairia para baixo, enquanto o original arredonda o meio para cima.
 */
export function spectrumColor(p: SpectrumPositions): string {
  const l60 = SPECTRUM_SIZE - p.ly;
  const s60 = SPECTRUM_SIZE - p.my;
  const c = (SPECTRUM_SIZE - Math.abs(SPECTRUM_SIZE - 2 * p.ly)) * s60; // croma em 1/3600
  const f = p.mx % 20;
  const x = c * (10 - Math.abs(f - 10)); // em 1/36000
  const m = l60 * 600 - c * 5;
  const cc = c * 10;
  const sector = Math.floor(p.mx / 10) % 6;
  const [r, g, b] = [
    [cc, x, 0],
    [x, cc, 0],
    [0, cc, x],
    [0, x, cc],
    [x, 0, cc],
    [cc, 0, x],
  ][sector]!;
  const byte = (v: number) => Math.floor(((v + m) * 255 + 18000) / 36000);
  return toHex({ r: byte(r!), g: byte(g!), b: byte(b!) });
}

/**
 * Cor de fora → posições (o alfa é ignorado). mx = floor(H/6), my = 1 + floor(59·(1 − S)) (S = 1 cai na linha 1), cinza, preto e branco
 * com a marca em (0, 60). O `ly` é um ajuste, não a regra do original (que não foi isolada): floor(60·(1 − L) + 0,8), que bate as 21 cores
 * medidas.
 */
export function positionsFromColor(color: string): SpectrumPositions {
  const c = parseColor(color) ?? { r: 255, g: 255, b: 255, a: 255 };
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const d = max - min;
  const ly = Math.max(0, Math.min(SPECTRUM_SIZE, Math.floor((10200 - 20 * (max + min) + 136) / 170)));
  if (d === 0) return { mx: 0, my: SPECTRUM_SIZE, ly };
  let t: number; // matiz em sextos de volta, vezes d
  if (max === c.r) t = c.g - c.b + (c.g < c.b ? 6 * d : 0);
  else if (max === c.g) t = 2 * d + (c.b - c.r);
  else t = 4 * d + (c.r - c.g);
  const mx = Math.floor((10 * t) / d);
  const den = 255 - Math.abs(max + min - 255);
  const my = 1 + Math.floor((59 * (den - d)) / den);
  return { mx: Math.min(SPECTRUM_SIZE, mx), my, ly };
}

/** O pixel (x, y), relativo ao canto do miolo, recebe o aperto do espectro: a borda de 1 px conta. */
export const onSpectrum = (x: number, y: number): boolean => x >= -1 && x <= SPECTRUM_SIZE && y >= -1 && y <= SPECTRUM_SIZE;

/** O pixel recebe o aperto da barra: a borda esquerda, o miolo e o triângulo do ponteiro (alça). */
export const onBrightnessBar = (x: number, y: number): boolean =>
  y >= -1 && y <= SPECTRUM_SIZE && x >= -1 && x <= BRIGHTNESS_POINTER_TIP_X + 4;

/** Clique ou arraste no espectro: mx e my presos a 0..60, ly igual. Vale para qualquer (x, y): o arraste segue fora da área. */
export const spectrumAt = (p: SpectrumPositions, x: number, y: number): SpectrumPositions => ({ mx: clamp60(x), my: clamp60(y), ly: p.ly });

/** O gesto da barra: as posições do aperto, o y do aperto e se ele pegou a alça. */
export interface BarGesture {
  readonly start: SpectrumPositions;
  readonly pressY: number;
  readonly handle: boolean;
}

/** Aperto na barra em y: alça se |y − ly| ≤ 3 (o ponteiro fica), senão o ponteiro vai a y (preso). */
export function barPress(p: SpectrumPositions, y: number): BarGesture {
  const handle = Math.abs(y - p.ly) <= BRIGHTNESS_HANDLE_REACH;
  return { start: handle ? p : { ...p, ly: clamp60(y) }, pressY: y, handle };
}

/** As posições com o mouse em y: pela alça, o ly do aperto mais o deslocamento; senão o próprio y; preso a 0..60. */
export const barAt = (g: BarGesture, y: number): SpectrumPositions => ({
  ...g.start,
  ly: clamp60(g.handle ? g.start.ly + (y - g.pressY) : y),
});

// --- desenho (diferença aceita do original: a função do original não foi isolada; medido contra os recortes) ---

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hh = ((h % 360) + 360) % 360;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + hh / 30) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return { r: byte(f(0)), g: byte(f(8)), b: byte(f(4)) };
}

/** O desenho do quadrado no pixel (x, y) do miolo; não depende da cor atual. */
export function spectrumPaint(x: number, y: number): Rgb {
  return hslToRgb(6 * Math.max(0, x - 1.5), 1 - Math.max(0, y - 1.5) / SPECTRUM_SIZE, 0.5 - (0.233 * y) / 59);
}

/** O desenho da barra na linha y (0..59) com a matiz e a saturação de `p`: do branco, pela cor, até quase preto. */
export function brightnessPaint(p: SpectrumPositions, y: number): Rgb {
  return hslToRgb(6 * p.mx, 1 - p.my / SPECTRUM_SIZE, Math.min(1, Math.max(1 / 15, 1 - (y - 1.5) / SPECTRUM_SIZE)));
}

/** Um pedaço da marca, em pixels do miolo; `light` é a cruz clara e `dark` a escura (desenhada por cima). */
export interface MarkerRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly tone: 'light' | 'dark';
}

/** A marca: cruz clara centrada em (mx − 1, my − 1) e escura em (mx, my), braços de 4 px que começam 2 px depois do centro, cortados pelo miolo. */
export function spectrumMarker(p: SpectrumPositions): MarkerRect[] {
  const out: MarkerRect[] = [];
  const cross = (cx: number, cy: number, tone: MarkerRect['tone']) => {
    const arms: [number, number, number, number][] = [
      [cx + 2, cy, 4, 1],
      [cx - 5, cy, 4, 1],
      [cx, cy + 2, 1, 4],
      [cx, cy - 5, 1, 4],
    ];
    for (const [x, y, w, h] of arms) {
      const x0 = Math.max(0, x);
      const y0 = Math.max(0, y);
      const x1 = Math.min(SPECTRUM_SIZE, x + w);
      const y1 = Math.min(SPECTRUM_SIZE, y + h);
      if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, tone });
    }
  };
  cross(p.mx - 1, p.my - 1, 'light');
  cross(p.mx, p.my, 'dark');
  return out;
}

/** Linha da ponta do ponteiro a partir do topo do miolo (ly 0 na borda de cima, ly 60 na última linha). */
export const brightnessPointerRow = (ly: number): number => ly - 1;

// --- estado do painel ---

/** O espectro do painel: as posições e a chave do que o Color mostrava quando elas foram feitas (caixa, ponteiro, cor opaca). */
export interface SpectrumPanel {
  readonly key: string;
  readonly positions: SpectrumPositions;
}

/** `stop`: índice do ponteiro selecionado do gradiente, null com cor sólida. A cor entra opaca: o alfa não muda as posições. */
export const spectrumPanelKey = (target: PaintTarget, stop: number | null, color: string): string =>
  `${target}|${stop ?? 'solid'}|${opaqueColor(color)}`;

/** Mesma chave: o mesmo painel; chave nova (cor de fora, troca de caixa ou de ponteiro): as posições da cor. */
export function syncSpectrumPanel(panel: SpectrumPanel | null, key: string, color: string): SpectrumPanel {
  return panel && panel.key === key ? panel : { key, positions: positionsFromColor(color) };
}

/** A cor que um gesto entrega ao soltar: a das posições com o alfa da cor que o Color mostrava. */
export const spectrumGestureColor = (p: SpectrumPositions, shown: string): string => withAlpha(spectrumColor(p), alphaOf(shown));

/**
 * Um gesto do espectro ou da barra grava linha mesmo sem mudança quando a seleção tem o atributo da caixa ativa (traço preto + espectro
 * grava "Stroke Color"); sem seleção ou sem o atributo, só se algo mudou (a regra do applyPaint).
 */
export const spectrumRecordsUnchanged = (selectionPaint: Fill | null): boolean => selectionPaint !== null;
