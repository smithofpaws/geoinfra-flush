import { describe, expect, it } from 'vitest';
import { combineReplay, type ReplayOp } from './replayOp';

const move = (dx: number, dy: number): ReplayOp => ({ kind: 'move', dx, dy });
const fill: ReplayOp = { kind: 'fillColor', color: '#ff0000' };

describe('combineReplay', () => {
  it('soma Moves vizinhas', () => {
    expect(combineReplay([move(10, 0)], [move(10, 0)])).toEqual([move(20, 0)]);
    expect(combineReplay([move(1, 2), move(3, 4)], [move(0.5, 0)])).toEqual([move(4.5, 6)]);
  });
  it('não soma Move com Fill Color', () => {
    expect(combineReplay([fill], [move(1, 0)])).toEqual([fill, move(1, 0)]);
    expect(combineReplay([move(1, 0)], [fill, move(2, 0)])).toEqual([move(1, 0), fill, move(2, 0)]);
  });
  it('arredonda para o twip e não muda os argumentos', () => {
    const a = Object.freeze([Object.freeze(move(0.1, 0))]);
    const b = Object.freeze([Object.freeze(move(0.2, 0))]);
    expect(combineReplay(a, b)).toEqual([move(0.3, 0)]);
    expect(a).toEqual([move(0.1, 0)]);
  });
  it('lista vazia à esquerda devolve a da direita', () => {
    expect(combineReplay([], [move(1, 1)])).toEqual([move(1, 1)]);
  });
});
