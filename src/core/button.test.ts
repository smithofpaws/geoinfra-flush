import { describe, expect, it } from 'vitest';
import { BUTTON_POINTER_IDLE, BUTTON_STATE_LABELS, buttonHitElement, buttonPassages, buttonPressOf, type ButtonPointer, keepSimpleButtons, rulerMarks, setSimpleButtons, simpleButtonAt, timelineCellWidth } from './button';
import { createDocument, keyframeAt, type Doc, type FrameElement } from './document';
import { buttonStateFrame } from './looping';
import { loopingSceneOf } from './loopingScenario';

/** Um botão Btn de `states` quadros (Up vermelho 80×40, Over verde, Down azul, Hit preto maior) e uma instância do tipo dado em (100, 100). */
function buttonJson(states: number, instanceType = 'button', extra: Record<string, unknown> = {}) {
  const boxes = ['0 0 80 40', '0 0 80 40', '0 0 80 40', '-20 -20 120 80'];
  const keys = boxes.slice(0, states).map((b, k) => ({ start: k + 1, duration: 1, elements: [{ type: 'shape', raw: `${b} 1 0 0 1 40 20` }] }));
  return {
    colors: [],
    keyframes: [{ start: 1, duration: 6, elements: [{ type: 'instance', raw: '100 100 80 40 1 0 0 1 100 100', symbol: 'Btn', symbolType: instanceType, itemType: 'button', ...extra }] }],
    symbols: [{ name: 'Btn', itemType: 'button', layers: [{ name: 'Layer 1', keyframes: keys }] }],
  };
}
const sceneOf = (states = 4, type = 'button'): Doc => loopingSceneOf(buttonJson(states, type));
const elementOf = (doc: Doc): FrameElement => keyframeAt(doc.timelines[0]!.layers[0]!, 0)!.elements[0]!;

describe('button: Timeline do Button e estados', () => {
  it('timelineCellWidth e rulerMarks: 36 px e Up/Over/Down/Hit no Button, régua de hoje nas outras', () => {
    expect(timelineCellWidth('button')).toBe(36);
    expect([null, 'graphic', 'movieClip'].map((t) => timelineCellWidth(t as null))).toEqual([8, 8, 8]);
    expect(BUTTON_STATE_LABELS).toEqual(['Up', 'Over', 'Down', 'Hit']);
    // Símbolo de 10 quadros: Up, Over, Down, Hit e 5 a 10.
    const marks = rulerMarks('button', 10, 240);
    expect(marks.map((m) => m.text)).toEqual(['Up', 'Over', 'Down', 'Hit', '5', '6', '7', '8', '9', '10']);
    expect(marks.map((m) => m.frame)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Um quadro só: os quatro rótulos continuam e nada depois.
    expect(rulerMarks('button', 1, 240).map((m) => m.text)).toEqual(['Up', 'Over', 'Down', 'Hit']);
    // As outras: 1 e os múltiplos de 5 até o limite visível.
    const plain = rulerMarks(null, 10, 20);
    expect(plain.map((m) => m.text)).toEqual(['1', '5', '10', '15', '20']);
    expect(plain.map((m) => m.frame)).toEqual([0, 4, 9, 14, 19]);
    expect(rulerMarks('graphic', 3, 10)).toEqual(rulerMarks(null, 3, 10));
  });

  it('buttonStateFrame: estado que falta = último quadro que existe', () => {
    expect((['up', 'over', 'down', 'hit'] as const).map((s) => buttonStateFrame(s, 3))).toEqual([0, 1, 2, 2]);
    expect((['up', 'over', 'down', 'hit'] as const).map((s) => buttonStateFrame(s, 2))).toEqual([0, 1, 1, 1]);
  });
});

describe('button: área de Hit e botão sob o mouse', () => {
  it('buttonHitElement e simpleButtonAt: só instância do tipo Button com Hit não vazio, de cima para baixo, camadas visíveis e destravadas', () => {
    const doc = sceneOf();
    const e = elementOf(doc);
    const hit = buttonHitElement(e, doc.library!)!;
    expect(hit).not.toBeNull();
    expect(buttonHitElement(e, doc.library!)).toBe(hit);
    // O Hit é maior que o Up: reage a 10 px fora do desenho do Up.
    expect(simpleButtonAt(doc, 2, [110, 110])).toEqual({ layer: 0, index: 0 });
    expect(simpleButtonAt(doc, 2, [90, 90])).toEqual({ layer: 0, index: 0 });
    expect(simpleButtonAt(doc, 2, [400, 300])).toBeNull();
    // Hit faltando: o último quadro que existe (aqui o Down, de 0 a 80).
    const short = sceneOf(3);
    expect(simpleButtonAt(short, 2, [90, 90])).toBeNull();
    expect(simpleButtonAt(short, 2, [110, 110])).toEqual({ layer: 0, index: 0 });
    // Só um quadro: o Up inteiro é a área.
    expect(simpleButtonAt(sceneOf(1), 2, [110, 110])).toEqual({ layer: 0, index: 0 });
    // Button com instância Graphic e Movie Clip não reagem.
    expect(buttonHitElement(elementOf(sceneOf(4, 'graphic')), sceneOf(4, 'graphic').library!)).toBeNull();
    expect(simpleButtonAt(sceneOf(4, 'graphic'), 2, [110, 110])).toBeNull();
    expect(simpleButtonAt(sceneOf(4, 'movieClip'), 2, [110, 110])).toBeNull();
    // Camada travada ou escondida: nada.
    const layer = doc.timelines[0]!.layers[0]!;
    const hidden = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, visible: false }] }] };
    const locked = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, locked: true }] }] };
    expect(simpleButtonAt(hidden, 2, [110, 110])).toBeNull();
    expect(simpleButtonAt(locked, 2, [110, 110])).toBeNull();
    // Elemento travado também não conta.
    const key = layer.keyframes[0]!;
    const lockedEl = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...key, elements: [{ ...key.elements[0]!, locked: true as const }] }] }] }] };
    expect(simpleButtonAt(lockedEl, 2, [110, 110])).toBeNull();
  });

  it('buttonHitElement: Hit em keyframe vazio não reage', () => {
    const json = buttonJson(4);
    // O quadro 4 sem forma: keyframe vazio.
    (json.symbols[0]!.layers[0]!.keyframes[3]!.elements as unknown[]) = [];
    const doc = loopingSceneOf(json);
    expect(buttonHitElement(elementOf(doc), doc.library!)).toBeNull();
    expect(simpleButtonAt(doc, 2, [110, 110])).toBeNull();
  });

  it('simpleButtonAt: o de cima vence quando dois se sobrepõem', () => {
    const doc = sceneOf();
    const layer = doc.timelines[0]!.layers[0]!;
    const key = layer.keyframes[0]!;
    const two = { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [{ ...layer, keyframes: [{ ...key, elements: [key.elements[0]!, key.elements[0]!] }] }] }] };
    expect(simpleButtonAt(two, 2, [110, 110])).toEqual({ layer: 0, index: 1 });
  });
});

describe('button: Enable Simple Buttons é do documento', () => {
  it('setSimpleButtons e keepSimpleButtons: a chave some desligada e o Desfazer não a muda', () => {
    const off = createDocument();
    expect('simpleButtons' in off).toBe(false);
    const on = setSimpleButtons(off, true);
    expect(on.simpleButtons).toBe(true);
    expect(setSimpleButtons(on, true)).toBe(on);
    expect(setSimpleButtons(off, false)).toBe(off);
    const back = setSimpleButtons(on, false);
    expect('simpleButtons' in back).toBe(false);
    expect(back).toEqual(off);
    // O documento de antes do passo (desligado) volta com o item de agora.
    expect(keepSimpleButtons(on, off).simpleButtons).toBe(true);
    expect('simpleButtons' in keepSimpleButtons(off, on)).toBe(false);
    expect(keepSimpleButtons(off, off)).toBe(off);
  });
});

describe('passagens do mouse', () => {
  const A = { layer: 0, index: 0 };
  const B = { layer: 0, index: 1 };
  const free = (over: typeof A | null): ButtonPointer => ({ over, held: null });
  const held = (h: typeof A | 'outside', over: typeof A | null): ButtonPointer => ({ over, held: h });
  const names = (before: ButtonPointer, after: ButtonPointer) => buttonPassages(before, after).map((p) => `${p.target.index === 0 ? 'A' : 'B'} ${p.passage}`);

  it.each([
    ['entrar', BUTTON_POINTER_IDLE, free(A), ['A over']],
    ['sair', free(A), free(null), ['A up']],
    ['de um para outro', free(A), free(B), ['A up', 'B over']],
    ['apertar', free(A), held(A, A), ['A down']],
    ['sair apertado', held(A, A), held(A, null), []],
    ['voltar apertado', held(A, null), held(A, A), ['A down']],
    ['soltar dentro', held(A, A), free(A), ['A hit']],
    ['soltar fora', held(A, null), free(null), ['A up']],
    ['soltar sobre outro', held(A, B), free(B), ['A up', 'B over']],
    ['apertado de fora', held('outside', null), held('outside', A), []],
    ['soltar de fora sobre o botão', held('outside', A), free(A), ['A over']],
    ['soltar de fora em nada', held('outside', null), free(null), []],
    ['sem mudança', free(A), free(A), []],
  ] as const)('%s', (_, before, after, out) => {
    expect(names(before, after)).toEqual(out);
  });

  it('o estado desenhado continua o mesmo', () => {
    expect(buttonPressOf(free(A))).toEqual({ ...A, state: 'over' });
    expect(buttonPressOf(held(A, A))).toEqual({ ...A, state: 'down' });
    expect(buttonPressOf(held(A, B))).toBeNull();
    expect(buttonPressOf(held('outside', A))).toBeNull();
    expect(buttonPressOf(BUTTON_POINTER_IDLE)).toBeNull();
  });
});

it('as passagens valem para qualquer tipo de alvo', () => {
  const same = (a: string | null, b: string | null): boolean => a === b;
  expect(buttonPassages<string>({ over: null, held: null }, { over: 'x', held: null }, same)).toEqual([{ target: 'x', passage: 'over' }]);
  expect(buttonPassages<string>({ over: 'x', held: 'x' }, { over: 'x', held: null }, same)).toEqual([{ target: 'x', passage: 'hit' }]);
});
