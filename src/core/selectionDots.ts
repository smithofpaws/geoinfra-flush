// A medida dos pontos do destaque do preenchimento: dadas a captura do palco sem seleção e a com seleção, conta o que mudou e por classe. No original, o clique no
// preenchimento troca, nos pixels de uma grade de 4 × 4 (dois pontos, na diagonal), a cor do preenchimento P por 255 − P, e o contorno é pintado depois, por
// cima: nenhum pixel com a cor pura do contorno nem do fundo muda, e o miolo do preenchimento vira exatamente 255 − P. Só lê as imagens (a ferramenta de
// resumo das capturas a carrega direto pelo Node, por isso só `import type`).
import type { RgbaImage } from './png';

export type DotRgb = readonly [number, number, number];

export interface DotRule {
  /** A cor exata do contorno (o pixel com ela na captura sem seleção não pode mudar); null = sem contorno a vigiar. */
  readonly stroke: DotRgb | null;
  /** P de cada preenchimento: ele pintado por inteiro sobre o que está embaixo (azul opaco (0, 0, 255); azul 50% sobre o branco (127, 127, 255)). */
  readonly fills: readonly DotRgb[];
  /** O fundo do documento (o pixel com ele exato não pode mudar). */
  readonly background: DotRgb;
  /** Diferença por canal até a qual duas capturas contam como iguais no mesmo pixel (0 = exato; arredondamento do antisserrilhado). Padrão 0. Contorno, fundo e miolo são sempre a cor exata. */
  readonly tolerance?: number;
}

export interface DotStats {
  /** Pixels comparados: opacos nas duas capturas (o que ficou fora da tela de desenho é transparente e não conta). */
  readonly compared: number;
  readonly changed: number;
  readonly strokeChanged: number;
  readonly backgroundChanged: number;
  /** Mudados com a cor exata de um preenchimento que não viraram 255 − P (±1). */
  readonly interiorOff: number;
  /** Mudados fora das duas fases da grade: a mais comum (a, b) e (a + 2, b + 2) módulo 4. */
  readonly offGrid: number;
  /** Fases (x mod 4, y mod 4) dos mudados, na imagem. */
  readonly phases: Readonly<Record<string, number>>;
  /** Classes dos mudados, nesta ordem: inteiro (255 − N ±1), parte do preenchimento (k × (255 − 2P)), parte do composto (k × (255 − 2N)), outro. */
  readonly whole: number;
  readonly fillShare: number;
  readonly composedShare: number;
  readonly other: number;
}

const GRID = 4;
/** Tolerância da fração nos três canais: o arredondamento de cada canal do pixel misturado. */
const SHARE_SLACK = 2;
/** Folga da fração k para fora de [0, 1] (o arredondamento do canal que a mede). */
const SHARE_RANGE = 0.01;

/** Fração k com delta = k × (255 − 2·base) nos três canais (±2), ou null. */
export function shareOf(none: ArrayLike<number>, selected: ArrayLike<number>, base: ArrayLike<number>): number | null {
  const ks = [0, 1, 2].map((c) => 255 - 2 * base[c]!);
  // A fração sai do canal de maior |255 − 2·base| (o de menor erro de arredondamento); os outros só conferem.
  const best = [0, 1, 2].reduce((m, c) => (Math.abs(ks[c]!) > Math.abs(ks[m]!) ? c : m), 0);
  if (ks[best] === 0) return null;
  const k = (selected[best]! - none[best]!) / ks[best]!;
  for (let c = 0; c < 3; c++) if (Math.abs(selected[c]! - none[c]! - k * ks[c]!) > SHARE_SLACK) return null;
  return k;
}

const inShare = (k: number | null): boolean => k !== null && k >= -SHARE_RANGE && k <= 1 + SHARE_RANGE;

function sameSize(...images: readonly RgbaImage[]): void {
  const [first, ...rest] = images;
  for (const image of rest) {
    if (image.width !== first!.width || image.height !== first!.height) {
      throw new Error(`imagens de tamanhos diferentes: ${images.map((i) => `${i.width}x${i.height}`).join(' e ')}`);
    }
  }
}

/** O pixel de `data` (a partir do byte i) está a no máximo `tol` de `rgb` em cada canal. */
function near(data: Uint8Array, i: number, rgb: DotRgb, tol: number): boolean {
  return Math.abs(data[i]! - rgb[0]) <= tol && Math.abs(data[i + 1]! - rgb[1]) <= tol && Math.abs(data[i + 2]! - rgb[2]) <= tol;
}

function differs(a: Uint8Array, b: Uint8Array, i: number, tol: number): boolean {
  return Math.abs(a[i]! - b[i]!) > tol || Math.abs(a[i + 1]! - b[i + 1]!) > tol || Math.abs(a[i + 2]! - b[i + 2]!) > tol;
}

export function dotStats(none: RgbaImage, selected: RgbaImage, rule: DotRule): DotStats {
  sameSize(none, selected);
  const tol = rule.tolerance ?? 0;
  const phaseCount = new Array<number>(GRID * GRID).fill(0);
  let compared = 0;
  let changed = 0;
  let strokeChanged = 0;
  let backgroundChanged = 0;
  let interiorOff = 0;
  let whole = 0;
  let fillShare = 0;
  let composedShare = 0;
  let other = 0;
  for (let y = 0; y < none.height; y++) {
    for (let x = 0; x < none.width; x++) {
      const i = (y * none.width + x) * 4;
      if (none.data[i + 3] !== 255 || selected.data[i + 3] !== 255) continue;
      compared++;
      if (!differs(none.data, selected.data, i, tol)) continue;
      changed++;
      phaseCount[(x % GRID) * GRID + (y % GRID)]!++;
      const n = none.data.subarray(i, i + 3);
      const s = selected.data.subarray(i, i + 3);
      // Contorno, fundo e miolo são a cor exata: o pixel de borda a 1% de uma delas é parte pintada, e o ponto inverte só a fração do preenchimento nele (253 vira 250, não 255 − P).
      if (rule.stroke && near(none.data, i, rule.stroke, 0)) strokeChanged++;
      if (near(none.data, i, rule.background, 0)) backgroundChanged++;
      const interior = rule.fills.find((f) => near(none.data, i, f, 0));
      if (interior && ![0, 1, 2].every((c) => Math.abs(s[c]! - (255 - interior[c]!)) <= 1)) interiorOff++;
      if ([0, 1, 2].every((c) => Math.abs(s[c]! - (255 - n[c]!)) <= 1)) whole++;
      else if (rule.fills.some((f) => inShare(shareOf(n, s, f)))) fillShare++;
      else if (inShare(shareOf(n, s, n))) composedShare++;
      else other++;
    }
  }
  const phases: Record<string, number> = {};
  phaseCount.forEach((count, p) => {
    if (count > 0) phases[`${Math.floor(p / GRID)},${p % GRID}`] = count;
  });
  // As duas fases da grade: a mais comum e a diagonal oposta (a + 2, b + 2).
  const main = phaseCount.reduce((m, count, p) => (count > phaseCount[m]! ? p : m), 0);
  const opposite = (((Math.floor(main / GRID) + 2) % GRID) * GRID) + ((main % GRID) + 2) % GRID;
  const offGrid = changed - phaseCount[main]! - phaseCount[opposite]!;
  return { compared, changed, strokeChanged, backgroundChanged, interiorOff, offGrid, phases, whole, fillShare, composedShare, other };
}

/**
 * Pixels que mudam do clique para o duplo clique a mais de `band` px de todo pixel de traço da captura sem seleção (o que não é fundo nem preenchimento
 * exato). O duplo clique engrossa o traço e acende os pontos junto dele; longe do traço o preenchimento tem de ficar igual ao do clique.
 */
export function doubleClickSpread(none: RgbaImage, click: RgbaImage, dbl: RgbaImage, rule: DotRule, band: number): number {
  sameSize(none, click, dbl);
  const tol = rule.tolerance ?? 0;
  const { width, height } = none;
  const stroke = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) {
    const i = p * 4;
    stroke[p] = none.data[i + 3] === 255 && !near(none.data, i, rule.background, tol) && !rule.fills.some((f) => near(none.data, i, f, tol)) ? 1 : 0;
  }
  const reach = Math.floor(band);
  const limit = band * band;
  let far = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (none.data[i + 3] !== 255 || click.data[i + 3] !== 255 || dbl.data[i + 3] !== 255 || !differs(click.data, dbl.data, i, tol)) continue;
      let close = false;
      for (let dy = -reach; dy <= reach && !close; dy++) {
        const py = y + dy;
        if (py < 0 || py >= height) continue;
        for (let dx = -reach; dx <= reach; dx++) {
          const px = x + dx;
          if (px >= 0 && px < width && dx * dx + dy * dy <= limit && stroke[py * width + px]) {
            close = true;
            break;
          }
        }
      }
      if (!close) far++;
    }
  }
  return far;
}

/** Os problemas da medida, em frases (vazio = como o original): nenhum ponto, contorno, fundo ou miolo mudado, ponto fora da grade, duplo clique longe do traço, `changed` fora da faixa. */
export function dotProblems(stats: DotStats, opts: { readonly spread?: number; readonly changed?: readonly [number, number] } = {}): string[] {
  const problems: string[] = [];
  if (stats.changed === 0) problems.push('nenhum ponto: a captura com seleção é igual à sem seleção');
  if (stats.strokeChanged > 0) problems.push(`${stats.strokeChanged} pixel(s) com a cor pura do contorno mudaram`);
  if (stats.backgroundChanged > 0) problems.push(`${stats.backgroundChanged} pixel(s) com a cor pura do fundo mudaram`);
  if (stats.interiorOff > 0) problems.push(`${stats.interiorOff} pixel(s) de miolo do preenchimento não viraram 255 − P`);
  if (stats.offGrid > 0) problems.push(`${stats.offGrid} pixel(s) mudaram fora das duas fases da grade de 4 × 4 (fases ${JSON.stringify(stats.phases)})`);
  if (opts.spread !== undefined && opts.spread > 0) problems.push(`o duplo clique muda ${opts.spread} pixel(s) longe do traço`);
  if (opts.changed && (stats.changed < opts.changed[0] || stats.changed > opts.changed[1])) {
    problems.push(`${stats.changed} pixel(s) mudaram, esperado de ${opts.changed[0]} a ${opts.changed[1]}`);
  }
  return problems;
}
