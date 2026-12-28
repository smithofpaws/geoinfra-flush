// Regras do Align em cenas sintéticas: caixa de cada alvo, alinhar, distribuir, espaçar, igualar, To stage, atalhos, preferência e a
// seleção depois.
import { describe, expect, it } from 'vitest';
import {
  ALIGN_COMMANDS,
  ALIGN_MENU_COMMANDS,
  FACTORY_ALIGN_PREFS,
  alignFrameSelection,
  alignParts,
  alignShortcut,
  alignStageRect,
  alignStageSelection,
  alignStepAction,
  alignTargets,
  parseAlignPrefs,
  serializeAlignPrefs,
  type AlignCommand,
  type AlignPart,
  type TwipRect,
} from './align';
import { buildAlignScene } from './alignScenario';
import { createDocument, frameContentAt } from './document';
import { hasShapeParts, groupBounds } from './group';
import { commitStageSelection } from './multiLayer';
import { stageParts } from './selection';
import { shapeBounds } from './shape';
import { buildSymbolScene } from './symbolScenario';
import { multiFrameScene } from './multiFrameScenario';

/** Monta a cena pelos passos do original e devolve o que o Align lê no passo 'p'. */
function scene(steps: unknown[]) {
  const { probes } = buildAlignScene([...steps, ['probe', 'p']]);
  return probes.p!;
}
type Probe = ReturnType<typeof scene>;
const rects = (parts: readonly AlignPart[], basis?: Probe['basis']) => alignTargets(parts, { basis }).map((t) => [t.box.left, t.box.top, t.box.right, t.box.bottom]);
const run = (p: Probe, cmd: AlignCommand, stage: TwipRect | null = null) => {
  const next = alignParts(p.parts, cmd, stage, { basis: p.basis });
  return next && rects(next, p.basis);
};
const STAGE: TwipRect = { left: 0, top: 0, right: 11000, bottom: 8000 };

/** Três grupos de tamanhos diferentes (traço grosso no do meio), todos selecionados. Ordem da seleção: g3 (topo da pilha), g2, g1. */
const THREE: unknown[] = [
  ['rect', [100, 100, 160, 140], '#ff0000', null], ['marquee', [95, 95, 165, 145]], ['group'], ['deselect'],
  ['rect', [250, 200, 330, 260], '#00ff00', '#000000', 10], ['marquee', [240, 190, 340, 270]], ['group'], ['deselect'],
  ['rect', [400, 50, 430, 90], '#0000ff', null], ['marquee', [395, 45, 435, 95]], ['group'], ['deselect'],
  ['all'],
];
// Caixas em twips [left, top, right, bottom]: g1 [2000,2000,3200,2800], g2 [5000,4000,6600,5200] (sem o traço), g3 [8000,1000,8600,1800].

describe('caixa e alinhar', () => {
  it('caixa: forma solta = parte selecionada sem traço, em twips meio para cima', () => {
    const p = scene([['rect', [10, 10, 60, 40], '#ff0000', '#000000', 6], ['marquee', [0, 0, 70, 50]]]);
    expect(rects(p.parts)).toEqual([[200, 200, 1200, 800]]);
    // Só a parte selecionada conta: o clique no preenchimento pega a região, sem o traço.
    const fill = scene([['rect', [10, 10, 60, 40], '#ff0000', '#000000', 6], ['click', [30, 20]]]);
    expect(rects(fill.parts)).toEqual([[200, 200, 1200, 800]]);
  });

  it('caixa: grupo e Drawing Object = conteúdo transformado, instância = cantos da caixa do símbolo, filtro e traço não contam', () => {
    const p = scene([
      ['rect', [10, 10, 50, 30], '#ff0000', '#000000', 8], ['marquee', [0, 0, 60, 40]], ['group'], ['deselect'],
      ['on'], ['rect', [100, 10, 150, 30], '#00ff00', '#000000', 10], ['off'], ['deselect'],
      ['rect', [200, 10, 240, 30], '#0000ff', '#000000', 6], ['marquee', [190, 0, 250, 40]], ['symbol', 'movie clip', 'Mc', 'top left'],
      ['filters', [['dropShadowFilter', { distance: 20, blurX: 10, blurY: 10, angle: 45, strength: 100, quality: 1 }]]], ['deselect'],
      ['all'],
    ]);
    // Ordem: instância (topo da pilha), Drawing Object, grupo.
    expect(rects(p.parts)).toEqual([[4000, 200, 4800, 600], [2000, 200, 3000, 600], [200, 200, 1000, 600]]);
    // Girado: a caixa é a alinhada aos eixos dos quatro cantos, não a do conteúdo.
    const rot = scene([['rect', [10, 10, 50, 30], '#ff0000', null], ['marquee', [0, 0, 60, 40]], ['group'], ['rotate', 90]]);
    const [l, t, r, b] = rects(rot.parts)[0]!;
    expect([r! - l!, b! - t!]).toEqual([400, 800]);
  });

  it('alinhar: bordas exatas e centro com divisões truncadas para o zero (também negativos)', () => {
    const p = scene(THREE);
    expect(run(p, 'al-left')).toEqual([[2000, 1000, 2600, 1800], [2000, 4000, 3600, 5200], [2000, 2000, 3200, 2800]]);
    expect(run(p, 'al-right')).toEqual([[8000, 1000, 8600, 1800], [7000, 4000, 8600, 5200], [7400, 2000, 8600, 2800]]);
    expect(run(p, 'al-top')).toEqual([[8000, 1000, 8600, 1800], [5000, 1000, 6600, 2200], [2000, 1000, 3200, 1800]]);
    expect(run(p, 'al-bottom')).toEqual([[8000, 5200 - 800, 8600, 5200], [5000, 4000, 6600, 5200], [2000, 4400, 3200, 5200]]);
    // Centro: tdiv(L + R, 2) dos dois lados: caixa dos alvos [2000, 8600] → 5300; g1 (centro 2600) anda 2700.
    expect(run(p, 'al-hcenter')![2]).toEqual([4700, 2000, 5900, 2800]);
    // Negativo: tdiv(-101, 2) = -50 (para o zero, não -51): g1 de centro 2600 vai a -50, a esquerda a -650.
    const negative = alignFrameSelection(p.parts[0]!.content, p.parts[0]!.selection, 'al-hcenter', { left: -101, top: 0, right: 0, bottom: 0 });
    expect(rects([{ layer: 0, content: negative!.content, selection: negative!.selection! }])[2]![0]).toBe(-650);
  });

  it('um alvo sem To stage: null (sem passo); nenhum alvo: null', () => {
    const one = scene([['rect', [10, 10, 50, 30], '#ff0000', null], ['marquee', [0, 0, 60, 40]], ['group']]);
    expect(alignParts(one.parts, 'al-left', null)).toBeNull();
    expect(alignParts(one.parts, 'ma-w', null)).toBeNull();
    expect(alignParts([], 'al-left', STAGE)).toBeNull();
    expect(alignParts(one.parts, 'al-left', STAGE)).not.toBeNull();
  });
});

describe('distribuir, espaçar e igualar', () => {
  it('distribuir: ordem pela borda, empate pela ordenação do original (maior para o fim), extremos parados, passo truncado', () => {
    const p = scene(THREE);
    // Centros 2600, 5800 e 8300: o do meio vai a 2600 + tdiv(5700, 2) = 5450; esquerda 4650.
    expect(run(p, 'di-hcenter')).toEqual([[8000, 1000, 8600, 1800], [4650, 4000, 6250, 5200], [2000, 2000, 3200, 2800]]);
    // Bordas de cima 1000 (g3), 2000 (g1), 4000 (g2): o do meio é g1, que vai a 1000 + tdiv(3000, 2) = 2500.
    expect(run(p, 'di-top')![2]).toEqual([2000, 2500, 3200, 3300]);
    // Três com a mesma chave: a ordem do original é a 2ª da seleção, a 1ª, a 3ª (nada anda no passo 0, todos na mesma chave).
    const tie = scene([
      ['rect', [100, 10, 120, 30], '#ff0000', null], ['marquee', [95, 5, 125, 35]], ['group'], ['deselect'],
      ['rect', [100, 60, 140, 80], '#00ff00', null], ['marquee', [95, 55, 145, 85]], ['group'], ['deselect'],
      ['rect', [100, 110, 160, 130], '#0000ff', null], ['marquee', [95, 105, 165, 135]], ['group'], ['deselect'],
      ['all'],
    ]);
    // Centros em y: 400+..., todas as larguras diferentes e a mesma esquerda: espaçar na horizontal pelos centros (diferentes: 2200, 2400, 2600).
    expect(run(tie, 'di-left')).toEqual(rects(tie.parts));
  });

  it('distribuir e espaçar com dois alvos sem To stage: nada muda, mas a edição volta (passo)', () => {
    const two = scene([
      ['rect', [100, 100, 160, 140], '#ff0000', null], ['marquee', [95, 95, 165, 145]], ['group'], ['deselect'],
      ['rect', [250, 200, 330, 260], '#00ff00', null], ['marquee', [245, 195, 335, 265]], ['group'], ['deselect'],
      ['all'],
    ]);
    for (const cmd of ['di-left', 'di-hcenter', 'sp-h', 'sp-v'] as const) {
      const next = alignParts(two.parts, cmd, null);
      expect(next).not.toBeNull();
      expect(rects(next!)).toEqual(rects(two.parts));
      expect(next![0]!.content).toBe(two.parts[0]!.content);
    }
  });

  it('distribuir com To stage: todos em f + k·passo; um alvo = alinhar aquela borda', () => {
    const p = scene(THREE);
    // Esquerdas: f = 0, l = 11000 - 600 (g3 é o último), passo 5200: 0, 5200, 10400.
    expect(run(p, 'di-left', STAGE)!.map((r) => r[0])).toEqual([10400, 5200, 0]);
    // Um alvo: o mesmo que alinhar a borda (centro: tdiv(11000, 2) = 5500; centro de g1 2600; esquerda 4900).
    const one = scene([['rect', [100, 100, 160, 140], '#ff0000', null], ['marquee', [95, 95, 165, 145]], ['group']]);
    expect(run(one, 'di-hcenter', STAGE)).toEqual([[4900, 2000, 6100, 2800]]);
    expect(run(one, 'di-hcenter', STAGE)).toEqual(run(one, 'al-hcenter', STAGE));
    expect(run(one, 'di-right', STAGE)).toEqual(run(one, 'al-right', STAGE));
  });

  it('espaçar: ordem pelo centro, vão truncado (também negativo), o último também anda; com To stage parte de 0 e um alvo centraliza', () => {
    const p = scene(THREE);
    // Σ = 1200 + 1600 + 600; vão = tdiv(8600 - 2000 - 3400, 2) = 1600: esquerdas 2000, 4800, 8000.
    expect(run(p, 'sp-h')!.map((r) => r[0])).toEqual([8000, 4800, 2000]);
    // Com To stage: vão = tdiv(11000 - 3400, 2) = 3800: 0, 5000, 10400.
    expect(run(p, 'sp-h', STAGE)!.map((r) => r[0])).toEqual([10400, 5000, 0]);
    // Vão negativo: o palco (largura 2000) é menor que a soma, as caixas se sobrepõem e o truncamento é para o zero.
    expect(Math.trunc((2001 - 3400) / 2)).toBe(-699);
    expect(run(p, 'sp-h', { left: 0, top: 0, right: 2001, bottom: 0 })!.map((r) => r[0])).toEqual([1402, 501, 0]);
    const one = scene([['rect', [100, 100, 160, 140], '#ff0000', null], ['marquee', [95, 95, 165, 145]], ['group']]);
    expect(run(one, 'sp-h', STAGE)).toEqual(run(one, 'al-hcenter', STAGE));
    expect(run(one, 'sp-v', STAGE)).toEqual(run(one, 'al-vcenter', STAGE));
  });

  it('igualar: alvo = o maior ou o palco; escala no eixo do palco em volta do centro da caixa; grupo, Drawing Object e instância só na matriz 16.16; forma solta na geometria com o traço da mesma espessura; ponto de transformação não conta; tamanho 0 ou palco 0 não muda', () => {
    const p = scene(THREE);
    const w = run(p, 'ma-w')!.map((r) => r[2]! - r[0]!);
    w.forEach((v) => expect(Math.abs(v - 1600)).toBeLessThanOrEqual(2));
    const h = run(p, 'ma-h')!.map((r) => r[3]! - r[1]!);
    h.forEach((v) => expect(Math.abs(v - 1200)).toBeLessThanOrEqual(2));
    // Em volta do centro da própria caixa: g1 (centro x 2600) continua com o centro em 2600.
    const g1 = run(p, 'ma-w')![2]!;
    expect(Math.abs((g1[0]! + g1[2]!) / 2 - 2600)).toBeLessThanOrEqual(1);
    // Só a matriz: o conteúdo do grupo não é refeito e a matriz fica na grade 16.16.
    const next = alignParts(p.parts, 'ma-w', null)!;
    const moved = next[0]!.content.elements[0]!;
    expect(moved.shape).toBe(p.parts[0]!.content.elements[0]!.shape);
    expect(moved.matrix!.a * 65536).toBeCloseTo(Math.round(moved.matrix!.a * 65536), 9);
    // To stage: a largura do palco.
    run(p, 'ma-w', STAGE)!.forEach((r) => expect(Math.abs(r[2]! - r[0]! - 11000)).toBeLessThanOrEqual(2));
    // Palco de largura 0 (símbolo) e um alvo sem largura: nada muda.
    expect(run(p, 'ma-w', { left: 0, top: 0, right: 0, bottom: 0 })).toEqual(rects(p.parts));
    // Forma solta: a geometria é escalada e o traço mantém a espessura.
    const loose = scene([
      ['rect', [100, 100, 160, 140], '#ff0000', '#000000', 6], ['marquee', [90, 90, 170, 150]], ['deselect'],
      ['rect', [300, 100, 400, 160], '#00ff00', null], ['marquee', [290, 90, 410, 170]], ['group'], ['deselect'],
      ['all'],
    ]);
    const mixed = alignParts(loose.parts, 'ma-w', null)!;
    const edges = mixed[0]!.selection.lifted.floating.edges;
    expect(edges.some((e) => e.stroke)).toBe(true);
    edges.forEach((e) => e.stroke && expect(e.stroke.thickness).toBe(6));
    expect(mixed[0]!.content.shape).toBe(loose.parts[0]!.content.shape);
    const width = rects(mixed).map((r) => r[2]! - r[0]!);
    width.forEach((v) => expect(Math.abs(v - 2000)).toBeLessThanOrEqual(2));
  });
});

describe('To stage', () => {
  it('alignStageRect: documento (twips) na cena e na edição de grupo, (0,0,0,0) na edição de símbolo', () => {
    const doc = createDocument();
    expect(alignStageRect(doc, false)).toEqual({ left: 0, top: 0, right: 11000, bottom: 8000 });
    expect(alignStageRect(doc, true)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(alignStageRect({ ...doc, width: 100.05, height: 20 }, false)).toEqual({ left: 0, top: 0, right: 2001, bottom: 400 });
  });

  it('parseAlignPrefs e serializeAlignPrefs: ausente, inválido ou de outra versão = desligado; ida e volta', () => {
    expect(parseAlignPrefs(null)).toEqual(FACTORY_ALIGN_PREFS);
    expect(FACTORY_ALIGN_PREFS).toEqual({ toStage: false });
    expect(parseAlignPrefs('{"nao-json')).toEqual(FACTORY_ALIGN_PREFS);
    expect(parseAlignPrefs('{"version":2,"toStage":true}')).toEqual(FACTORY_ALIGN_PREFS);
    expect(parseAlignPrefs('{"version":1,"toStage":"sim"}')).toEqual(FACTORY_ALIGN_PREFS);
    expect(parseAlignPrefs('null')).toEqual(FACTORY_ALIGN_PREFS);
    expect(serializeAlignPrefs({ toStage: true })).toBe('{"version":1,"toStage":true}');
    expect(parseAlignPrefs(serializeAlignPrefs({ toStage: true }))).toEqual({ toStage: true });
    expect(parseAlignPrefs(serializeAlignPrefs({ toStage: false }))).toEqual({ toStage: false });
  });

  it('com To stage um alvo alinha, distribui, espaça e iguala pelo palco', () => {
    const one = scene([['rect', [100, 100, 160, 140], '#ff0000', null], ['marquee', [95, 95, 165, 145]], ['group']]);
    expect(run(one, 'al-left', STAGE)).toEqual([[0, 2000, 1200, 2800]]);
    expect(run(one, 'al-bottom', STAGE)).toEqual([[2000, 7200, 3200, 8000]]);
    const [l, , r] = run(one, 'ma-w', STAGE)![0]!;
    expect(Math.abs(r! - l! - 11000)).toBeLessThanOrEqual(2);
    expect(run(one, 'sp-v', STAGE)![0]![1]).toBe(Math.trunc((0 + 8000) / 2) - 400);
  });
});

describe('atalhos e menu', () => {
  const key = (code: string, shift = false, ctrl = true, alt = true) => alignShortcut({ code, ctrl, alt, shift });

  it('alignShortcut: Ctrl+Alt+1..6, 7, 9, Shift+7, Shift+9 e 8; outras combinações null', () => {
    expect(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].map((c) => key(c))).toEqual(['al-left', 'al-hcenter', 'al-right', 'al-top', 'al-vcenter', 'al-bottom']);
    expect(key('Digit7')).toBe('di-hcenter');
    expect(key('Digit9')).toBe('di-vcenter');
    expect(key('Digit7', true)).toBe('ma-w');
    expect(key('Digit9', true)).toBe('ma-h');
    expect(key('Digit8')).toBe('toStage');
    expect(key('Digit8', true)).toBeNull();
    expect(key('Digit1', true)).toBeNull();
    expect(key('Digit0')).toBeNull();
    expect(key('Digit1', false, true, false)).toBeNull();
    expect(key('Digit1', false, false, true)).toBeNull();
    expect(alignShortcut({ code: 'Digit1', ctrl: true, alt: true, shift: false, meta: true })).toBeNull();
    expect(key('KeyA')).toBeNull();
  });

  it('ALIGN_MENU_COMMANDS: Distribute Widths = di-hcenter, Distribute Heights = di-vcenter, Make Same Width = ma-w, Make Same Height = ma-h', () => {
    expect(ALIGN_MENU_COMMANDS).toEqual({
      Left: 'al-left',
      'Horizontal Center': 'al-hcenter',
      Right: 'al-right',
      Top: 'al-top',
      'Vertical Center': 'al-vcenter',
      Bottom: 'al-bottom',
      'Distribute Widths': 'di-hcenter',
      'Distribute Heights': 'di-vcenter',
      'Make Same Width': 'ma-w',
      'Make Same Height': 'ma-h',
    });
    expect(new Set(ALIGN_COMMANDS).size).toBe(17);
  });
});

describe('passo, seleção e camadas', () => {
  it('alignStepAction: Align, Distribute, Match Size, Space', () => {
    expect(ALIGN_COMMANDS.map(alignStepAction)).toEqual([
      ...Array(6).fill('align.align'),
      ...Array(6).fill('align.distribute'),
      ...Array(3).fill('align.match'),
      ...Array(2).fill('align.space'),
    ]);
  });

  it('alinhar não funde: content.shape é o mesmo objeto, a parte solta continua levantada e soltar funde onde ela está; os mesmos elementos selecionados', () => {
    const { doc, selection } = buildSymbolScene([
      ['rect', [100, 100, 160, 140], '#ff0000', '#000000', 4], ['marquee', [90, 90, 170, 150]], ['deselect'],
      ['rect', [300, 200, 360, 260], '#00ff00', null], ['marquee', [290, 190, 370, 270]], ['group'], ['deselect'],
      ['all'],
    ]);
    const before = frameContentAt(doc, 0, 0)!;
    const edit = alignStageSelection(doc, selection!, 'al-left', null)!;
    const content = frameContentAt(edit.doc, 0, 0)!;
    expect(content.shape).toBe(before.shape);
    expect(edit.selection!.groups).toEqual(selection!.groups);
    expect(hasShapeParts({ lifted: edit.selection!.lifted, groups: [] })).toBe(true);
    expect(edit.selection!.lifted.dx).toBe(0);
    // O grupo (esquerda 300) vai à esquerda da forma (100); a forma não anda.
    expect(groupBounds(content.elements[0]!)!.minX).toBe(100);
    // Soltar funde onde ela está.
    const merged = commitStageSelection(edit.doc, edit.selection);
    expect(shapeBounds(frameContentAt(merged, 0, 0)!.shape)!.minX).toBe(100);
  });

  it('várias camadas: cada alvo na própria camada, referência = caixa de todos; current = camada da parte solta (a de maior índice), null só com elementos', () => {
    const steps = [
      ['rect', [40, 40, 120, 100], '#ff0000', null], ['marquee', [30, 30, 130, 110]], ['group'], ['deselect'],
      ['rect', [60, 250, 160, 330], '#999999', null], ['deselect'],
      ['layer'],
      ['rect', [250, 120, 330, 220], '#0000ff', null], ['marquee', [240, 110, 340, 230]], ['group'], ['deselect'],
      ['all'],
    ];
    const { doc, selection } = buildSymbolScene(steps);
    expect(stageParts(selection).map((p) => p.layer)).toEqual([0, 1]);
    const edit = alignStageSelection(doc, selection!, 'al-left', null)!;
    // A forma solta e o primeiro grupo ficam na camada de baixo (índice 1); a referência é a caixa de todos (esquerda 40).
    expect(edit.current).toBe(1);
    expect(groupBounds(frameContentAt(edit.doc, 0, 0)!.elements[0]!)!.minX).toBe(40);
    expect(groupBounds(frameContentAt(edit.doc, 1, 0)!.elements[0]!)!.minX).toBe(40);
    expect(stageParts(edit.selection).find((p) => p.layer === 1)!.selection.lifted.dx).toBe(-20);
    expect(edit.selection!.layer).toBe(1);
    // Só elementos: a camada atual não muda.
    const onlyGroups = buildSymbolScene([
      ['rect', [40, 40, 120, 100], '#ff0000', null], ['marquee', [30, 30, 130, 110]], ['group'], ['deselect'],
      ['layer'],
      ['rect', [250, 120, 330, 220], '#0000ff', null], ['marquee', [240, 110, 340, 230]], ['group'], ['deselect'],
      ['all'],
    ]);
    const edit2 = alignStageSelection(onlyGroups.doc, onlyGroups.selection!, 'al-left', null)!;
    expect(edit2.current).toBeNull();
  });

  it('edição de símbolo girada: com basis as contas são nos eixos do símbolo', () => {
    const p = scene([
      ['rect', [100, 100, 160, 140], '#ff0000', null], ['marquee', [95, 95, 165, 145]], ['group'], ['deselect'],
      ['rect', [250, 200, 330, 260], '#00ff00', null], ['marquee', [245, 195, 335, 265]], ['group'], ['deselect'],
      ['all'], ['symbol', 'graphic', 'Box', 'top left'], ['rotate', 30], ['edit'], ['all'],
    ]);
    expect(p.level).toBe('symbol');
    expect(p.basis).not.toBeNull();
    // Nos eixos do símbolo (sem a rotação): as caixas são as dos retângulos, 1200×800 e 1600×1200 twips.
    expect(rects(p.parts, p.basis).map((r) => [r[2]! - r[0]!, r[3]! - r[1]!])).toEqual([[1600, 1200], [1200, 800]]);
    const [first] = run(p, 'al-left', p.stage)!;
    expect(first![0]).toBe(0);
  });

  it('não muta as entradas', () => {
    const p = scene(THREE);
    const freeze = (o: unknown): void => {
      if (!o || typeof o !== 'object' || Object.isFrozen(o)) return;
      Object.freeze(o);
      for (const v of Object.values(o as Record<string, unknown>)) freeze(v);
    };
    p.parts.forEach((part) => {
      freeze(part.content);
      freeze(part.selection.groups);
    });
    const snapshot = JSON.stringify(p.parts.map((x) => [x.content, x.selection.groups]));
    for (const cmd of ALIGN_COMMANDS) {
      expect(() => alignParts(p.parts, cmd, null)).not.toThrow();
      expect(() => alignParts(p.parts, cmd, STAGE)).not.toThrow();
    }
    expect(JSON.stringify(p.parts.map((x) => [x.content, x.selection.groups]))).toBe(snapshot);
  });
});

describe('Align com vários keyframes', () => {
  const two = () => multiFrameScene([['rect', [100, 100, 140, 140], '#ff0000', null], ['keyframe', 2], ['selectall'], ['delete'], ['rect', [200, 160, 260, 220], '#00ff00', null], ['frame', 1]]);
  const left = (doc: ReturnType<typeof two>['doc'], at: number) => shapeBounds(frameContentAt(doc, 0, at)!.shape)!.minX;
  it('elementos de keyframes diferentes são uma lista só e cada um anda no próprio keyframe', () => {
    const { doc, sel } = two();
    const edit = alignStageSelection(doc, sel, 'al-left', null, { library: [] })!;
    const done = commitStageSelection(edit.doc, edit.selection);
    expect([left(done, 0), left(done, 1)]).toEqual([100, 100]);
    expect(done.timelines[0]!.layers[0]!.keyframes).toHaveLength(2);
  });
  it('a parte noutro keyframe sai do Align com o mesmo keyframe', () => {
    const { doc, sel } = two();
    const edit = alignStageSelection(doc, sel, 'al-right', null, { library: [] })!;
    expect(stageParts(edit.selection!).map((p) => p.frame ?? edit.selection!.frame).sort()).toEqual([0, 1]);
  });
});
