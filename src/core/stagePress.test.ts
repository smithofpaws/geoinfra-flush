import { describe, expect, it } from 'vitest';
import { stagePressStep, type StagePressAct, type StagePressInput, type StagePressState } from './stagePress';

const down = (button: number, inView = true, busy = false): StagePressInput => ({ kind: 'down', button, inView, busy });
const move = (buttons: number, busy = false): StagePressInput => ({ kind: 'move', buttons, busy });
const up = (button: number): StagePressInput => ({ kind: 'up', button });
const cancel: StagePressInput = { kind: 'cancel' };
const LEFT = 1;
const RIGHT = 2;
const MIDDLE = 4;

function expectStep(state: StagePressState, input: StagePressInput, next: StagePressState, act: StagePressAct): void {
  expect(stagePressStep(state, input)).toEqual({ state: next, act });
}

describe('stagePressStep', () => {
  it('o botão do meio na vista, sem gesto da ferramenta, começa a rolagem', () => {
    expectStep('idle', down(1), 'pan', 'panStart');
    expectStep('spent', down(1), 'pan', 'panStart');
  });
  it('o botão do meio é ignorado com um gesto da ferramenta em curso', () => {
    expectStep('idle', down(1, true, true), 'idle', 'ignore');
    expectStep('spent', down(1, true, true), 'idle', 'ignore');
  });
  it('a barra de rolagem não começa o gesto', () => {
    expectStep('idle', down(1, false), 'idle', 'ignore');
    expectStep('spent', down(1, false), 'idle', 'ignore');
  });
  it('outro botão sem rolagem segue para a ferramenta', () => {
    expectStep('idle', down(0), 'idle', 'pass');
    expectStep('idle', down(2), 'idle', 'pass');
    expectStep('spent', down(0), 'idle', 'pass');
    expectStep('idle', up(0), 'idle', 'pass');
    expectStep('idle', up(2), 'idle', 'pass');
  });
  it('com o meio apertado os outros botões são ignorados até ele soltar', () => {
    expectStep('pan', down(0), 'pan', 'ignore');
    expectStep('pan', down(2), 'pan', 'ignore');
    expectStep('pan', down(1), 'pan', 'ignore');
    expectStep('pan', move(MIDDLE | LEFT), 'pan', 'panMove');
  });
  it('o gesto da ferramenta termina quando o botão dela solta, mesmo com o meio apertado', () => {
    expectStep('idle', move(MIDDLE, true), 'spent', 'toolEnd');
    expectStep('idle', move(RIGHT, true), 'spent', 'toolEnd');
  });
  it('movimento sem botão não encerra o gesto da ferramenta', () => {
    expectStep('idle', move(0, true), 'idle', 'pass');
    expectStep('idle', move(LEFT, true), 'idle', 'pass');
    expectStep('idle', move(LEFT | MIDDLE, true), 'idle', 'pass');
    expectStep('idle', move(MIDDLE, false), 'idle', 'pass');
    expectStep('idle', move(0, false), 'idle', 'pass');
  });
  it('o gesto da vista termina ao soltar, ao cancelar e no movimento sem o botão do meio', () => {
    expectStep('pan', up(1), 'idle', 'panEnd');
    expectStep('pan', up(0), 'idle', 'panEnd');
    expectStep('pan', cancel, 'idle', 'panEnd');
    expectStep('pan', move(0), 'idle', 'panEnd');
    expectStep('pan', move(LEFT), 'spent', 'panEnd');
    expectStep('pan', move(RIGHT), 'spent', 'panEnd');
    expectStep('pan', move(MIDDLE), 'pan', 'panMove');
  });
  it('depois do gesto nada age até todos os botões soltarem', () => {
    expectStep('spent', move(LEFT), 'spent', 'ignore');
    expectStep('spent', move(MIDDLE | LEFT), 'spent', 'ignore');
    expectStep('spent', move(0), 'idle', 'pass');
    expectStep('spent', up(0), 'idle', 'ignore');
    expectStep('spent', up(1), 'idle', 'ignore');
  });
  it('o aperto do meio solto sem gesto é ignorado', () => {
    expectStep('idle', up(1), 'idle', 'ignore');
  });
  it('cancelar sem rolagem segue adiante', () => {
    expectStep('idle', cancel, 'idle', 'pass');
    expectStep('spent', cancel, 'idle', 'pass');
  });
});
