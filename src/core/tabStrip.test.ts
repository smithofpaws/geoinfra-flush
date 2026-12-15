import { describe, expect, it } from 'vitest';
import type { RgbaImage } from './png';
import { TAB_ROLE_TOKEN, tabLooks, tabStripProblems, tabStripRuns, type TabRun, type TabStripCheck, type TabStripRole } from './tabStrip';
import type { IconRgb } from './uiIcons';

/** As cores de teste: uma por papel, bem diferentes entre si (a faixa vazia e o corpo de trás são a mesma cor, como nos tokens). */
const COLORS: Record<TabStripRole, IconRgb> = {
  frontEdge: [0xe6, 0xe6, 0xe6],
  frontBody: [0xf0, 0xf0, 0xf0],
  backEdge: [0xa7, 0xa7, 0xa7],
  backBody: [0x92, 0x92, 0x92],
  hoverEdge: [0xb6, 0xb6, 0xb6],
  hoverBody: [0xa4, 0xa4, 0xa4],
  shadow: [0x75, 0x75, 0x75],
  separator: [0x66, 0x66, 0x66],
  empty: [0x92, 0x92, 0x92],
};
const INK: IconRgb = [0x10, 0x10, 0x10];
const CHECK: TabStripCheck = { colors: COLORS, until: 100 };

/** Pinta a faixa de 17 linhas por corridas, a partir da coluna `at` da imagem; `ink` ([coluna, linha]) põe um pixel de tinta por cima. */
function paint(runs: readonly TabRun[], width: number, at = 0, ink: readonly (readonly [number, number])[] = []): RgbaImage {
  const data = new Uint8Array(width * 17 * 4);
  for (const run of runs) {
    const c = COLORS[run.role];
    for (let x = run.x0; x <= run.x1; x++) {
      for (let y = 0; y < 17; y++) data.set([c[0], c[1], c[2], 255], (y * width + at + x) * 4);
    }
  }
  for (const [x, y] of ink) data.set([INK[0], INK[1], INK[2], 255], (y * width + at + x) * 4);
  return { width, height: 17, data };
}
const spans = (runs: readonly TabRun[]): string[] => runs.map((r) => `${r.x0}-${r.x1} ${r.role}${r.tab === null ? '' : ` #${r.tab}`}`);

describe('tabLooks', () => {
  it('aba de trás tem borda dos dois lados e escuro depois', () => {
    expect(tabLooks(3, 0, null)[2]).toEqual({ state: 'back', left: 'edge', separatorAfter: true });
    expect(tabLooks(3, 2, null)[0]).toEqual({ state: 'back', left: 'edge', separatorAfter: true });
  });

  it('depois da aba da frente a coluna seguinte é a sombra e não há escuro', () => {
    const looks = tabLooks(3, 0, null);
    expect(looks[0]).toEqual({ state: 'front', left: 'edge', separatorAfter: false });
    expect(looks[1]).toEqual({ state: 'back', left: 'shadow', separatorAfter: true });
    expect(looks[2]!.left).toBe('edge');
  });

  it('aba da frente na última posição é seguida do escuro', () => {
    expect(tabLooks(3, 2, null)[2]).toEqual({ state: 'front', left: 'edge', separatorAfter: true });
    expect(tabLooks(1, 0, null)).toEqual([{ state: 'front', left: 'edge', separatorAfter: true }]);
  });

  it('mouse sobre a aba de trás a deixa em hover; sobre a da frente não muda nada', () => {
    expect(tabLooks(3, 2, 0)[0]!.state).toBe('hover');
    expect(tabLooks(3, 2, 2)).toEqual(tabLooks(3, 2, null));
  });

  it('sem aba da frente todas são de trás, sem sombra', () => {
    for (const look of tabLooks(3, -1, null)) expect(look).toEqual({ state: 'back', left: 'edge', separatorAfter: true });
    expect(tabLooks(0, 0, null)).toEqual([]);
  });
});

describe('tabStripRuns', () => {
  it('uma aba de trás: borda, corpo, borda, o escuro e a faixa vazia', () => {
    expect(spans(tabStripRuns([10], -1, null, 20))).toEqual(['0-0 backEdge #0', '1-8 backBody #0', '9-9 backEdge #0', '10-10 separator', '11-19 empty']);
  });

  it('depois da aba da frente a coluna seguinte é a sombra e as abas seguintes andam 1 px', () => {
    const front = tabStripRuns([6, 8, 5], 0, null, 30);
    expect(spans(front)).toEqual([
      '0-0 frontEdge #0', '1-4 frontBody #0', '5-5 frontEdge #0',
      '6-6 shadow #1', '7-12 backBody #1', '13-13 backEdge #1', '14-14 separator',
      '15-15 backEdge #2', '16-18 backBody #2', '19-19 backEdge #2', '20-20 separator', '21-29 empty',
    ]);
    // Com a mesma frente na 2ª aba: o escuro depois da 1ª, e a sombra abre a 3ª.
    const middle = tabStripRuns([6, 8, 5], 1, null, 30);
    expect(middle.find((r) => r.role === 'shadow')).toMatchObject({ x0: 15, x1: 15, tab: 2 });
    expect(middle.filter((r) => r.role === 'separator').map((r) => r.x0)).toEqual([6, 20]);
  });

  it('aba da frente na última posição é seguida do escuro', () => {
    const runs = tabStripRuns([6, 8, 5], 2, null, 30);
    expect(runs.some((r) => r.role === 'shadow')).toBe(false);
    expect(runs.filter((r) => r.role === 'separator').map((r) => r.x0)).toEqual([6, 15, 21]);
    expect(runs.at(-1)).toEqual({ x0: 22, x1: 29, role: 'empty', tab: null });
  });

  it('mouse sobre uma aba de trás pinta corpo e bordas dela e deixa os escuros', () => {
    const runs = tabStripRuns([6, 8, 5], 2, 0, 30);
    expect(spans(runs).slice(0, 4)).toEqual(['0-0 hoverEdge #0', '1-4 hoverBody #0', '5-5 hoverEdge #0', '6-6 separator']);
    // Mouse sobre a da frente: igual a sem mouse.
    expect(tabStripRuns([6, 8, 5], 2, 2, 30)).toEqual(tabStripRuns([6, 8, 5], 2, null, 30));
  });

  it('a faixa mais estreita que as abas corta as corridas', () => {
    const runs = tabStripRuns([6, 8, 5], 0, null, 10);
    expect(spans(runs)).toEqual(['0-0 frontEdge #0', '1-4 frontBody #0', '5-5 frontEdge #0', '6-6 shadow #1', '7-9 backBody #1']);
    expect(tabStripRuns([6, 8], 0, null, 0)).toEqual([]);
  });

  it('sem abas só há a faixa vazia; largura menor que 3 vira 3', () => {
    expect(tabStripRuns([], -1, null, 5)).toEqual([{ x0: 0, x1: 4, role: 'empty', tab: null }]);
    expect(spans(tabStripRuns([1], 0, null, 6))).toEqual(['0-0 frontEdge #0', '1-1 frontBody #0', '2-2 frontEdge #0', '3-3 separator', '4-5 empty']);
  });

  it('as colunas das corridas cobrem a faixa inteira, sem falha nem sobreposição', () => {
    for (const front of [-1, 0, 1, 2]) {
      for (const hover of [null, 0, 2]) {
        const runs = tabStripRuns([58, 95, 53], front, hover, 160);
        let next = 0;
        for (const r of runs) {
          expect(r.x0).toBe(next);
          next = r.x1 + 1;
        }
        expect(next).toBe(160);
      }
    }
  });
});

describe('TAB_ROLE_TOKEN', () => {
  it('cada papel tem o token de uma cor só', () => {
    expect(Object.keys(TAB_ROLE_TOKEN).sort()).toEqual(Object.keys(COLORS).sort());
    expect(TAB_ROLE_TOKEN.backBody).toBe(TAB_ROLE_TOKEN.empty);
    for (const token of Object.values(TAB_ROLE_TOKEN)) expect(token).toMatch(/^--[a-z-]+$/);
  });
});

describe('tabStripProblems', () => {
  const runs = tabStripRuns([20, 30], 0, null, 60);

  it('a faixa pintada como o plano confere', () => {
    expect(tabStripProblems(paint(runs, 60), { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK)).toEqual([]);
  });

  it('a faixa fica numa posição qualquer da imagem', () => {
    const image = paint(runs, 90, 25);
    expect(tabStripProblems(image, { x: 25, y: 0, w: 60, h: 17 }, runs, CHECK)).toEqual([]);
    expect(tabStripProblems(image, { x: 24, y: 0, w: 60, h: 17 }, runs, CHECK)).not.toEqual([]);
  });

  it('acha coluna de borda, escuro ou corpo com a cor de outro papel', () => {
    // O escuro (coluna 50) pintado como corpo de trás, e a sombra (coluna 20) como borda de trás.
    const wrong: TabRun[] = runs.map((r) => (r.role === 'separator' ? { ...r, role: 'backBody' } : r.role === 'shadow' ? { ...r, role: 'backEdge' } : r));
    const problems = tabStripProblems(paint(wrong, 60), { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('shadow');
    expect(problems[0]).toContain('17 pixels');
    expect(problems[0]).toContain('#757575');
    expect(problems[1]).toContain('separator');
    expect(problems[1]).toContain('#666666');
    // Corpo de outra cor só conta nas linhas 0 a 2.
    const body = paint(runs, 60);
    for (let y = 0; y < 3; y++) body.data.set([0, 0, 0, 255], (y * 60 + 5) * 4);
    expect(tabStripProblems(body, { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK)).toHaveLength(1);
    const below = paint(runs, 60);
    below.data.set([0, 0, 0, 255], (10 * 60 + 5) * 4);
    expect(tabStripProblems(below, { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK)).toEqual([]);
    // Borda de 1 px: uma linha qualquer fora da cor já é problema.
    const edge = paint(runs, 60);
    edge.data.set([0, 0, 0, 255], (16 * 60 + 19) * 4);
    expect(tabStripProblems(edge, { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK)).toHaveLength(1);
  });

  it('a tolerância é por canal e a medida para em `until`', () => {
    const image = paint(runs, 60);
    image.data.set([COLORS.separator[0] + 2, COLORS.separator[1], COLORS.separator[2], 255], (3 * 60 + 50) * 4);
    expect(tabStripProblems(image, { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK)).toEqual([]);
    image.data.set([COLORS.separator[0] + 3, COLORS.separator[1], COLORS.separator[2], 255], (3 * 60 + 50) * 4);
    expect(tabStripProblems(image, { x: 0, y: 0, w: 60, h: 17 }, runs, CHECK)).toHaveLength(1);
    expect(tabStripProblems(image, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, until: 50 })).toEqual([]);
    expect(tabStripProblems(image, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, tolerance: 3 })).toEqual([]);
  });

  it('a faixa que passa da imagem é problema', () => {
    const image = paint(runs, 60);
    expect(tabStripProblems(image, { x: 0, y: 5, w: 60, h: 17 }, runs, CHECK).join('\n')).toContain('fora da imagem');
  });

  it('rótulo da cor do corpo da aba não tem tinta e vira problema; rótulo legível passa', () => {
    const labels = { names: ['TIMELINE', 'OUTPUT'], minContrast: 1.8, minInk: 10 };
    const empty = paint(runs, 60);
    const problems = tabStripProblems(empty, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, labels });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('TIMELINE');
    expect(problems[1]).toContain('OUTPUT');
    // Uma linha de tinta escura em cada corpo (14 pixels), nas linhas 5 a 11.
    const dots = [...Array.from({ length: 14 }, (_, i) => [3 + i, 8] as const), ...Array.from({ length: 14 }, (_, i) => [28 + i, 8] as const)];
    const readable = paint(runs, 60, 0, dots);
    expect(tabStripProblems(readable, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, labels })).toEqual([]);
    // Tinta fora das linhas 3 a 13 (na linha 15) não é rótulo.
    const low = paint(runs, 60, 0, dots.map(([x]) => [x, 15] as const));
    expect(tabStripProblems(low, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, labels })).toHaveLength(2);
    // Tinta de contraste baixo não conta.
    expect(tabStripProblems(readable, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, labels: { ...labels, minContrast: 20 } })).toHaveLength(2);
    // A aba cortada (sem a borda da direita dentro de `until`) não é conferida, nem tem rótulo cobrado.
    expect(tabStripProblems(empty, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, until: 40, labels })).toHaveLength(1);
    expect(tabStripProblems(empty, { x: 0, y: 0, w: 60, h: 17 }, tabStripRuns([20, 30], 0, null, 45), { ...CHECK, labels })).toHaveLength(1);
    // Nomes a menos que abas: frase própria.
    expect(tabStripProblems(readable, { x: 0, y: 0, w: 60, h: 17 }, runs, { ...CHECK, labels: { ...labels, names: ['TIMELINE'] } }).join('\n')).toContain('1 rótulo(s) para 2 aba(s)');
  });
});
