import { describe, expect, it } from 'vitest';
import { IDENTITY } from './affine';
import { parseHex } from './color';
import { createDocument } from './document';
import type { Gradient } from './gradient';
import {
  CLEARED_SWATCHES,
  DEFAULT_SWATCHES,
  FACTORY_SWATCHES,
  GRADIENT_SWATCHES,
  SOLID_SWATCHES,
  SWATCHES_COMMAND_MARKS_CHANGED,
  SWATCHES_MENU_COMMANDS,
  addSwatchFromColor,
  addSwatches,
  appendSwatch,
  deleteSwatch,
  duplicateSwatch,
  keepSwatches,
  pickSwatch,
  replaceSwatches,
  setSwatches,
  sortSwatchesByColor,
  swatchHsl,
  swatchesGesture,
  swatchesOf,
  type SwatchList,
  type SwatchRef,
  type SwatchesState,
} from './swatches';

describe('grade padrão do Swatches e do seletor de cor', () => {
  it('grade padrão: 12 × 21, coluna das sólidas e as 216 em blocos de R', () => {
    expect(SOLID_SWATCHES).toEqual(['#000000', '#333333', '#666666', '#999999', '#cccccc', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff']);
    expect(DEFAULT_SWATCHES).toHaveLength(12);
    for (const row of DEFAULT_SWATCHES) expect(row).toHaveLength(21);
    // Colunas 0 e 2 pretas; a coluna 1 são as sólidas, de cima para baixo.
    expect(DEFAULT_SWATCHES.map((r) => r[0])).toEqual(Array(12).fill('#000000'));
    expect(DEFAULT_SWATCHES.map((r) => r[2])).toEqual(Array(12).fill('#000000'));
    expect(DEFAULT_SWATCHES.map((r) => r[1])).toEqual([...SOLID_SWATCHES]);
    // As 18 colunas seguintes têm as 216 cores web, sem repetir nenhuma.
    const web = DEFAULT_SWATCHES.flatMap((r) => r.slice(3));
    expect(web).toHaveLength(216);
    expect(new Set(web).size).toBe(216);
    for (const hex of web) {
      const c = parseHex(hex)!;
      for (const v of [c.r, c.g, c.b]) expect(v % 51).toBe(0);
    }
    // Em cima R = 00, 33, 66 (um bloco de 6 colunas cada); embaixo R = 99, CC, FF.
    expect(DEFAULT_SWATCHES[0]!.slice(3, 9)).toEqual(['#000000', '#003300', '#006600', '#009900', '#00cc00', '#00ff00']);
    expect(DEFAULT_SWATCHES[0]![9]).toBe('#330000');
    expect(DEFAULT_SWATCHES[0]![15]).toBe('#660000');
    expect(DEFAULT_SWATCHES[6]![3]).toBe('#990000');
    expect(DEFAULT_SWATCHES[6]![9]).toBe('#cc0000');
    expect(DEFAULT_SWATCHES[6]![15]).toBe('#ff0000');
    // Dentro do bloco a coluna é G (00→FF) e a linha é B (00→FF).
    expect(DEFAULT_SWATCHES[1]![3]).toBe('#000033');
    expect(DEFAULT_SWATCHES[5]![20]).toBe('#66ffff');
    expect(DEFAULT_SWATCHES[11]![20]).toBe('#ffffff');
    expect(DEFAULT_SWATCHES[7]![4]).toBe('#993333');
  });
});

// ---------- a lista do documento, os comandos e os gestos ----------

const deepFreeze = <T>(v: T): T => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
};
const list = (colors: string[], gradients: Gradient[] = [GRADIENT_SWATCHES[0]!]): SwatchList => ({ colors, gradients });
const state = (l: SwatchList, selected: SwatchRef | null = null): SwatchesState => ({ list: l, selected });

describe('lista de fábrica e H/S/L', () => {
  it('FACTORY_SWATCHES: 252 cores linha a linha e os 7 gradientes; CLEARED_SWATCHES: preto, branco e o linear', () => {
    expect(FACTORY_SWATCHES.colors).toHaveLength(252);
    expect(FACTORY_SWATCHES.colors.slice(0, 21)).toEqual(DEFAULT_SWATCHES[0]);
    expect(FACTORY_SWATCHES.colors[21]).toBe(DEFAULT_SWATCHES[1]![0]);
    expect(FACTORY_SWATCHES.gradients).toBe(GRADIENT_SWATCHES);
    expect(CLEARED_SWATCHES).toEqual({ colors: ['#000000', '#ffffff'], gradients: [GRADIENT_SWATCHES[0]] });
  });

  it('swatchHsl na escala 0..240 do .clr: cinza, primárias, mistura e o teto de S', () => {
    expect(swatchHsl('#000000')).toEqual([0, 0, 0]);
    expect(swatchHsl('#ffffff')).toEqual([0, 0, 240]);
    expect(swatchHsl('#808080')).toEqual([0, 0, 120]);
    expect(swatchHsl('#ff0000')).toEqual([0, 239, 120]);
    expect(swatchHsl('#00ff00')).toEqual([80, 239, 120]);
    expect(swatchHsl('#0000ff')).toEqual([160, 239, 120]);
    expect(swatchHsl('#ff00ff80')).toEqual(swatchHsl('#ff00ff'));
  });
});

describe('documento: setSwatches e keepSwatches', () => {
  it('documento novo: fábrica sem padrão, o padrão quando gravado; setSwatches não grava a fábrica', () => {
    const doc = createDocument();
    expect(swatchesOf(doc)).toBe(FACTORY_SWATCHES);
    expect('swatches' in doc).toBe(false);
    expect(setSwatches(doc, FACTORY_SWATCHES)).toBe(doc);
    const cleared = setSwatches(doc, CLEARED_SWATCHES);
    expect(swatchesOf(cleared)).toBe(CLEARED_SWATCHES);
    expect(setSwatches(cleared, CLEARED_SWATCHES)).toBe(cleared);
    const back = setSwatches(cleared, { colors: [...FACTORY_SWATCHES.colors], gradients: [...FACTORY_SWATCHES.gradients] });
    expect('swatches' in back).toBe(false);
    expect(back).toEqual(doc);
    // O padrão gravado vai para o documento novo pelo mesmo caminho.
    expect(swatchesOf(setSwatches(createDocument('b'), CLEARED_SWATCHES)).colors).toEqual(['#000000', '#ffffff']);
  });

  it('keepSwatches: Desfazer e Refazer não voltam a lista', () => {
    const before = createDocument();
    const now = setSwatches(before, CLEARED_SWATCHES);
    expect(swatchesOf(keepSwatches(now, before))).toBe(CLEARED_SWATCHES);
    expect('swatches' in keepSwatches(before, now)).toBe(false);
    expect(keepSwatches(before, before)).toBe(before);
  });

  it('Save as Default: o padrão volta como a lista do documento novo; Web 216 continua a fábrica', () => {
    const mine = list(['#123456', '#ff000080'], [GRADIENT_SWATCHES[2]!]);
    expect(swatchesOf(setSwatches(createDocument(), mine))).toBe(mine);
    expect(FACTORY_SWATCHES.colors).toHaveLength(252);
  });
});

describe('gestos e comandos', () => {
  const abc = list(['#111111', '#222222', '#333333']);

  it('swatchesGesture: direito nada, vazio acrescenta, Ctrl apaga, Shift e Alt são o clique simples', () => {
    const ref: SwatchRef = { part: 'colors', index: 1 };
    expect(swatchesGesture(abc, ref, { ctrl: false, button: 'right' })).toEqual({ kind: 'none' });
    expect(swatchesGesture(abc, 'empty', { ctrl: false, button: 'right' })).toEqual({ kind: 'none' });
    expect(swatchesGesture(abc, 'empty', { ctrl: false, button: 'left' })).toEqual({ kind: 'append' });
    expect(swatchesGesture(abc, ref, { ctrl: false, button: 'left' })).toEqual({ kind: 'pick', ref });
    expect(swatchesGesture(abc, ref, { ctrl: true, button: 'left' })).toEqual({ kind: 'delete', ref });
  });

  it('swatchesGesture: com 21 cores ou mais o canto (amostra 0) age como o vazio e o Ctrl+clique nele não faz nada', () => {
    const corner: SwatchRef = { part: 'colors', index: 0 };
    const many = (n: number) => list(Array.from({ length: n }, (_, i) => `#${(i + 1).toString(16).padStart(6, '0')}`));
    for (const n of [21, 22, 26, 252]) {
      expect(swatchesGesture(many(n), corner, { ctrl: false, button: 'left' })).toEqual({ kind: 'append' });
      expect(swatchesGesture(many(n), corner, { ctrl: true, button: 'left' })).toEqual({ kind: 'none' });
    }
    for (const n of [2, 3, 10, 20]) {
      expect(swatchesGesture(many(n), corner, { ctrl: false, button: 'left' })).toEqual({ kind: 'pick', ref: corner });
      expect(swatchesGesture(many(n), corner, { ctrl: true, button: 'left' })).toEqual({ kind: 'delete', ref: corner });
    }
    // Só a 1ª amostra de cima à esquerda; os gradientes e as outras amostras agem normalmente.
    expect(swatchesGesture(many(252), { part: 'colors', index: 1 }, { ctrl: false, button: 'left' }).kind).toBe('pick');
    expect(swatchesGesture(many(252), { part: 'gradients', index: 0 }, { ctrl: false, button: 'left' }).kind).toBe('pick');
  });

  it('pickSwatch: a clicada vira a selecionada, é aplicada e marca; a lista é a mesma', () => {
    const r = pickSwatch(state(abc), { part: 'colors', index: 2 });
    expect(r).toMatchObject({ state: { list: abc, selected: { part: 'colors', index: 2 } }, apply: { part: 'colors', index: 2 }, marksChanged: true });
  });

  it('appendSwatch: cor com alfa no fim das cores (mesmo repetida), gradiente com matriz identidade no fim dos gradientes; vira a selecionada', () => {
    const a = appendSwatch(state(abc), { color: '#ff000080' });
    expect(a.state.list.colors).toEqual([...abc.colors, '#ff000080']);
    expect(a.state.selected).toEqual({ part: 'colors', index: 3 });
    const twice = appendSwatch(appendSwatch(state(abc), { color: '#111111' }).state, { color: '#111111' });
    expect(twice.state.list.colors).toEqual(['#111111', '#222222', '#333333', '#111111', '#111111']);
    const moved = { ...GRADIENT_SWATCHES[2]!, matrix: { ...IDENTITY, tx: 9 } };
    const g = appendSwatch(state(abc), { gradient: moved });
    expect(g.state.list.gradients).toHaveLength(2);
    expect(g.state.list.gradients[1]!.matrix).toEqual(IDENTITY);
    expect(g.state.selected).toEqual({ part: 'gradients', index: 1 });
    expect(g.marksChanged).toBe(true);
  });

  it('Duplicate copia a selecionada para o fim da parte e a cópia vira a selecionada (cor e gradiente)', () => {
    const c = duplicateSwatch(state(abc, { part: 'colors', index: 0 }))!;
    expect(c.state.list.colors).toEqual(['#111111', '#222222', '#333333', '#111111']);
    expect(c.state.selected).toEqual({ part: 'colors', index: 3 });
    const g = duplicateSwatch(state(abc, { part: 'gradients', index: 0 }))!;
    expect(g.state.list.gradients).toHaveLength(2);
    expect(g.state.list.gradients[1]).toBe(abc.gradients[0]);
    expect(g.state.list.colors).toBe(abc.colors);
    expect(g.state.selected).toEqual({ part: 'gradients', index: 1 });
    expect(duplicateSwatch(state(abc))).toBeNull();
  });

  it('Delete: a anterior vira a selecionada e é aplicada; a primeira deixa a nova primeira; a última da parte fica', () => {
    const mid = deleteSwatch(state(abc, { part: 'colors', index: 2 }))!;
    expect(mid.state.list.colors).toEqual(['#111111', '#222222']);
    expect(mid.state.selected).toEqual({ part: 'colors', index: 1 });
    expect(mid.apply).toEqual({ part: 'colors', index: 1 });
    const first = deleteSwatch(state(abc, { part: 'colors', index: 0 }))!;
    expect(first.state.list.colors).toEqual(['#222222', '#333333']);
    expect(first.state.selected).toEqual({ part: 'colors', index: 0 });
    // Ctrl+clique: apaga a clicada, não a selecionada.
    const ctrl = deleteSwatch(state(abc, { part: 'colors', index: 0 }), { part: 'colors', index: 2 })!;
    expect(ctrl.state.list.colors).toEqual(['#111111', '#222222']);
    expect(ctrl.state.selected).toEqual({ part: 'colors', index: 1 });
    expect(deleteSwatch(state(list(['#111111']), { part: 'colors', index: 0 }))).toBeNull();
    expect(deleteSwatch(state(abc, { part: 'gradients', index: 0 }))).toBeNull();
    expect(deleteSwatch(state(abc))).toBeNull();
  });

  it('sem selecionada depois de Web 216 e Clear Colors: Duplicate e Delete não fazem nada', () => {
    expect(duplicateSwatch(state(CLEARED_SWATCHES))).toBeNull();
    expect(deleteSwatch(state(FACTORY_SWATCHES))).toBeNull();
  });

  it('o core não muda o que recebe (entradas congeladas) e devolve o mesmo objeto quando nada muda', () => {
    const frozen = deepFreeze(list(['#111111', '#222222', '#333333']));
    const s = deepFreeze(state(frozen, { part: 'colors', index: 1 }));
    expect(() => {
      duplicateSwatch(s);
      deleteSwatch(s);
      appendSwatch(s, { color: '#ffffff' });
      pickSwatch(s, { part: 'colors', index: 0 });
      addSwatches(frozen, { colors: ['#444444'] });
      replaceSwatches(frozen, { colors: ['#444444'], gradients: [GRADIENT_SWATCHES[1]!] });
      sortSwatchesByColor(frozen);
    }).not.toThrow();
    expect(addSwatches(frozen, { colors: ['#111111'] })).toBe(frozen);
    expect(replaceSwatches(frozen, { colors: [] })).toBe(frozen);
    expect(replaceSwatches(frozen, { colors: [...frozen.colors] })).toBe(frozen);
    expect(sortSwatchesByColor(frozen)).toBe(frozen);
  });
});

describe('Add, Replace, Sort', () => {
  const base = list(['#000000', '#ffffff'], [GRADIENT_SWATCHES[0]!]);

  it('addSwatches acrescenta no fim só o que falta, pulando também os repetidos do próprio arquivo e os gradientes iguais', () => {
    const r = addSwatches(base, { colors: ['#ffffff', '#123456', '#123456', '#ff000080'], gradients: [GRADIENT_SWATCHES[0]!, GRADIENT_SWATCHES[1]!] });
    expect(r.colors).toEqual(['#000000', '#ffffff', '#123456', '#ff000080']);
    expect(r.gradients).toEqual([GRADIENT_SWATCHES[0], GRADIENT_SWATCHES[1]]);
    // Uma cor igual de alfa diferente é outra cor.
    expect(addSwatches(base, { colors: ['#ffffff80'] }).colors).toEqual(['#000000', '#ffffff', '#ffffff80']);
  });

  it('replaceSwatches: .clr troca as duas partes; .act e .gif (sem gradients) só as cores, sem repetidas', () => {
    const clr = replaceSwatches(base, { colors: ['#111111', '#111111', '#222222'], gradients: [GRADIENT_SWATCHES[3]!] });
    expect(clr).toEqual({ colors: ['#111111', '#222222'], gradients: [GRADIENT_SWATCHES[3]] });
    const act = replaceSwatches(base, { colors: ['#111111', '#111111', '#222222'] });
    expect(act.colors).toEqual(['#111111', '#222222']);
    expect(act.gradients).toBe(base.gradients);
  });

  it('sortSwatchesByColor: cromáticas por H e L, cinzas no fim por L, gradientes iguais', () => {
    const l = list(['#ffffff', '#0000ff', '#808080', '#ff0000', '#00ff00', '#330000']);
    const s = sortSwatchesByColor(l);
    expect(s.colors).toEqual(['#330000', '#ff0000', '#00ff00', '#0000ff', '#808080', '#ffffff']);
    expect(s.gradients).toBe(l.gradients);
  });

  it('a tabela do menu cobre os dez comandos e só os que aplicam uma cor marcam o "*"', () => {
    expect(new Set(Object.values(SWATCHES_MENU_COMMANDS))).toEqual(new Set(['duplicate', 'delete', 'add', 'replace', 'loadDefault', 'save', 'saveAsDefault', 'clear', 'web216', 'sort']));
    expect(
      Object.entries(SWATCHES_COMMAND_MARKS_CHANGED)
        .filter(([, v]) => v)
        .map(([k]) => k)
        .sort(),
    ).toEqual(['append', 'delete', 'duplicate', 'pick']);
  });
});

describe('addSwatchFromColor', () => {
  const base: SwatchList = { colors: ['#000000', '#3366cc', '#ffffff'], gradients: [GRADIENT_SWATCHES[0]!] };
  const st = (selected: SwatchRef | null = null): SwatchesState => ({ list: base, selected });

  it('addSwatchFromColor: cor no fim das cores com alfa, repetida e já presente; selecionada = a primeira igual (nova: a acrescentada); gradiente no fim dos gradientes com matriz identidade e selecionada que não muda; sem cor = null; apply null e sem "*"', () => {
    const fresh = addSwatchFromColor(st(), { color: '#123457' })!;
    expect(fresh.state.list.colors).toEqual([...base.colors, '#123457']);
    expect(fresh.state.selected).toEqual({ part: 'colors', index: 3 });
    expect(fresh.apply).toBeNull();
    expect(fresh.marksChanged).toBe(false);
    expect(fresh.state.list.gradients).toBe(base.gradients);
    // Cor já presente: entra de novo no fim e a selecionada é a antiga (a primeira igual).
    const dup = addSwatchFromColor(st(), { color: '#3366cc' })!;
    expect(dup.state.list.colors).toEqual([...base.colors, '#3366cc']);
    expect(dup.state.selected).toEqual({ part: 'colors', index: 1 });
    // Alfa entra na cor canônica.
    expect(addSwatchFromColor(st(), { color: '#3366cc80' })!.state.list.colors.at(-1)).toBe('#3366cc80');
    // A lista de entrada não muda.
    expect(base.colors).toHaveLength(3);
    // Gradiente: no fim dos gradientes, com a matriz identidade; a selecionada não muda.
    const moved: Gradient = { ...GRADIENT_SWATCHES[1]!, matrix: { a: 2, b: 0, c: 0, d: 2, tx: 5, ty: 6 } };
    const sel: SwatchRef = { part: 'colors', index: 2 };
    const grad = addSwatchFromColor(st(sel), { color: '#000000', gradient: moved })!;
    expect(grad.state.list.gradients).toHaveLength(2);
    expect(grad.state.list.gradients[1]!.matrix).toEqual(IDENTITY);
    expect(grad.state.list.colors).toBe(base.colors);
    expect(grad.state.selected).toBe(sel);
    expect(grad.marksChanged).toBe(false);
    // Sem cor: nada.
    expect(addSwatchFromColor(st(), null)).toBeNull();
    // Lista limpa: depois do branco.
    expect(addSwatchFromColor({ list: CLEARED_SWATCHES, selected: null }, { color: '#ff8800' })!.state.list.colors).toEqual(['#000000', '#ffffff', '#ff8800']);
  });
});
