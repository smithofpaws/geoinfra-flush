import { describe, expect, it } from 'vitest';
import { shapeFromDrag } from './drawingTools';
import { grayPress, grayReceivesMouse, moveReleaseOffset, onStage, viewToDocument, type PasteboardInput } from './pasteboard';
import { quantize } from './geometry';
import { rectangleShape } from './shape';
import { NO_SNAP_TARGETS, snapDrawEnd, snapDrawStart, snapTargets, snapToGuides, type DrawSnap } from './snap';
import { FACTORY_SNAP_DISTANCES } from './snap';
import { TOOL_GROUPS, type ToolId } from './tools';

const ON: PasteboardInput = { pasteboard: true, isolated: false };
const OFF: PasteboardInput = { pasteboard: false, isolated: false };
const ISOLATED_OFF: PasteboardInput = { pasteboard: false, isolated: true };

describe('grayReceivesMouse', () => {
  it('com o Pasteboard ligado o cinza recebe o mouse', () => expect(grayReceivesMouse(ON)).toBe(true));
  it('desligado o #c0c0c0 não recebe nada', () => expect(grayReceivesMouse(OFF)).toBe(false));
  it('na edição isolada de símbolo a vista toda é área de desenho', () => expect(grayReceivesMouse(ISOLATED_OFF)).toBe(true));
});

describe('grayPress', () => {
  const tools = TOOL_GROUPS.flatMap((g) => g ?? []).map((t) => t.id);
  it('com o cinza recebendo, a Hand, o Lasso e a Pen usam o tratador da vista', () => {
    for (const t of ['hand', 'lasso', 'pen'] as ToolId[]) expect(grayPress(t, ON)).toBe('view');
  });
  it('o Text age no cinza como no palco', () => expect(grayPress('text', ON)).toBe('stage'));
  it('as demais ferramentas usam os tratadores do palco', () => {
    for (const t of tools.filter((x) => !['hand', 'lasso', 'pen'].includes(x))) expect(grayPress(t, ON), t).toBe('stage');
  });
  it('Pasteboard desligado: nada age no cinza, salvo a Hand', () => {
    for (const t of tools) expect(grayPress(t, OFF), t).toBe(t === 'hand' ? 'view' : 'ignore');
  });
  it('edição isolada: o cinza recebe o mouse mesmo com o Pasteboard desligado', () => {
    expect(grayPress('selection', ISOLATED_OFF)).toBe('stage');
    expect(grayPress('lasso', ISOLATED_OFF)).toBe('view');
  });
  it('edição isolada: o Text age no cinza mesmo com o Pasteboard desligado', () => expect(grayPress('text', ISOLATED_OFF)).toBe('stage'));
});

describe('onStage', () => {
  const stage = { width: 550, height: 400 };
  it('meio aberto: o canto de cima à esquerda está, o de baixo à direita não', () => {
    expect(onStage([0, 0], stage)).toBe(true);
    expect(onStage([549.95, 399.95], stage)).toBe(true);
    expect(onStage([550, 200], stage)).toBe(false);
    expect(onStage([200, 400], stage)).toBe(false);
  });
  it('o cinza à esquerda e acima fica fora', () => {
    expect(onStage([-0.05, 10], stage)).toBe(false);
    expect(onStage([10, -300], stage)).toBe(false);
  });
  it('com o deslocamento da edição o ponto da vista volta ao palco', () => {
    expect(onStage([-10, -10], stage, [20, 20])).toBe(true);
    expect(onStage([-30, -10], stage, [20, 20])).toBe(false);
  });
});

describe('moveReleaseOffset', () => {
  it('Pasteboard ligado: o deslocamento vale solto onde for', () => expect(moveReleaseOffset([5, 7], ON, false)).toEqual([5, 7]));
  it('desligado, solto no palco: anda', () => expect(moveReleaseOffset([5, 7], OFF, true)).toEqual([5, 7]));
  it('desligado, solto no cinza: a seleção volta', () => expect(moveReleaseOffset([5, 7], OFF, false)).toEqual([0, 0]));
});

describe('viewToDocument', () => {
  it('a 100% o cinza dá coordenadas negativas exatas', () => {
    expect(viewToDocument([100, 80], [400, 300], 1)).toEqual([-300, -220]);
  });
  it('a 50% cada pixel de tela vale 2', () => {
    expect(viewToDocument([100, 80], [200, 120], 0.5)).toEqual([-200, -80]);
  });
  it('a 200% meio pixel por pixel de tela', () => {
    expect(viewToDocument([31, 500], [112, 262], 2)).toEqual([-40.5, 119]);
    expect(viewToDocument([80, 561], [112, 262], 2)).toEqual([-16, 149.5]);
  });
  it('rolagem e réguas só mudam a origem do palco na janela', () => {
    expect(viewToDocument([500, 400], [450, 350], 1)).toEqual([50, 50]);
    expect(viewToDocument([500, 400], [450 - 100, 350 + 30], 1)).toEqual([150, 20]);
  });
  it('com a edição de símbolo o deslocamento sai do ponto', () => {
    expect(viewToDocument([100, 100], [0, 0], 2, [10, -5])).toEqual([40, 55]);
  });
  it('os pontos negativos de fora do palco caem na grade de twips sem desvio', () => {
    expect(quantize(viewToDocument([37, 55], [337, 155], 1))).toEqual([-300, -100]);
  });
});

describe('desenhar no cinza', () => {
  const style = { fill: { color: '#3366cc' }, stroke: { color: '#000000', thickness: 1 } };
  it('o Rectangle de fora do palco é uma forma inteira', () => {
    const shape = shapeFromDrag('rectangle', [-300, -100], [-200, -40], false, style);
    expect(shape?.edges.length).toBe(4);
  });
  const sq = rectangleShape({ left: -300, top: -100, right: -200, bottom: -40 }, null, { color: '#000000', thickness: 1 });
  const snap: DrawSnap = { targets: snapTargets([{ shape: sq, elements: [] } as never]), distances: FACTORY_SNAP_DISTANCES, pixel: 1 };
  it('Snap to Objects gruda num canto de forma no cinza', () => {
    const start = snapDrawStart(snap, [-197, -43]);
    expect(start.snapped).toBe(true);
    expect(start.point).toEqual([-200, -40]);
    expect(snapDrawEnd(snap, 'rectangle', [0, 0], [-302, -102], false).point).toEqual([-300, -100]);
  });
  it('sem alvos o ponto do cinza fica como está', () => {
    expect(snapDrawStart({ ...snap, targets: NO_SNAP_TARGETS }, [-197, -43]).snapped).toBe(false);
  });
  it('Snap to Guides gruda numa guia em x e y negativos', () => {
    const r = snapToGuides({ vertical: [-120], horizontal: [-60], radius: 10 }, [-117, -64]);
    expect(r).toEqual({ point: [-120, -60], x: true, y: true });
  });
});
