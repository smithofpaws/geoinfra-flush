// Vista do palco: margem do pasteboard e rolagem e a regra.
import { describe, expect, it } from 'vitest';
import { createDocument, type Timeline } from './document';
import {
  DEFAULT_PREVIEW_MODE,
  INITIAL_ZOOM_STATE,
  MAX_SCREEN_SCALE,
  MAX_ZOOM,
  PHYSICAL_UNIT_SCALE,
  MIN_ZOOM,
  PASTEBOARD_MARGIN,
  centeredScroll,
  clampScroll,
  stageOffset,
  PREVIEW_MODE_ITEMS,
  SCROLLBAR_PX,
  ZOOM_LIST_ITEMS,
  clampFrame,
  clampZoom,
  clampZoomFor,
  maxZoomFor,
  screenPixel,
  screenScale,
  unitViewScale,
  frameScroll,
  hideEdgesAfterPress,
  hideEdgesAfterSelectAll,
  keepDocumentView,
  nextZoomState,
  outlinesTimeline,
  parseViewPrefs,
  parseZoomInput,
  pasteboardMargin,
  pasteboardOn,
  previewModeOf,
  resetFrame,
  runViewCommand,
  scrollFrame,
  scrollbarsAt,
  serializeViewPrefs,
  setPasteboard,
  setPreviewMode,
  showAllSource,
  viewShortcut,
  visibleSize,
  zoomIn,
  zoomListText,
  zoomOut,
  type ViewFrame,
  type ViewSpace,
  type ViewTargets,
  type ZoomState,
} from './view';
import type { SymbolLevel } from './symbolEdit';
import { translation } from './affine';

/** A vista do usuário: 1300 × 747 sem barras, 1283 × 730 com as duas. */
const space = (w = 550, h = 400, pasteboard = true): ViewSpace => ({ doc: { width: w, height: h }, pasteboard, outer: { width: 1300, height: 747 } });
const NONE: ViewTargets = { selection: null, content: null, isolated: null };
const state = (zoom: number, fitInWindow = false): ZoomState => ({ zoom, fitInWindow, listName: null });

describe('pasteboard de 720 px do documento', () => {
  it('a margem é 720·zoom de tela', () => {
    expect(PASTEBOARD_MARGIN).toBe(720);
    expect(pasteboardMargin(2)).toBe(1440);
    expect(pasteboardMargin(0.5)).toBe(360);
  });
  it('facts.stageScroll: o deslocamento fica em [−720z, palco·z + 720z − vista], −720z com a faixa vazia', () => {
    // 200%, palco de 400 px de altura = 800 na tela; a vista de 1696 de altura (sem barra) e a rolagem pedida.
    const big = (view: number): ViewSpace => ({ doc: { width: 550, height: 400 }, pasteboard: true, outer: { width: 5000, height: view } });
    const shift = (scrollTop: number, view: number) => frameScroll(big(view), scrollFrame(big(view), 200, [0, scrollTop], false), false)[1] - pasteboardMargin(2);
    expect(shift(1440 + 36, 1696)).toBe(36);
    expect(shift(5000, 2696)).toBe(-456);
    expect(shift(-100, 1696)).toBe(-1440);
    // Faixa vazia: o palco fica a −720z.
    expect(shift(300, 3896)).toBe(-1440);
  });
  it('centeredScroll vale para resetFrame: o palco a 366 e 165 do canto da vista de 1283×730', () => {
    const s = space();
    const f = resetFrame(s, 100, false);
    const scroll = frameScroll(s, f, false);
    expect(visibleSize(s, 100, false)).toEqual({ width: 1283, height: 730 });
    expect(pasteboardMargin(1) - scroll[0]).toBe(366);
    expect(pasteboardMargin(1) - scroll[1]).toBe(165);
  });
  it('palco maior que a vista: a rolagem começa no canto do palco', () => {
    const small: ViewSpace = { doc: { width: 550, height: 400 }, pasteboard: true, outer: { width: 300, height: 300 } };
    expect(frameScroll(small, resetFrame(small, 100, false), false)[0]).toBe(720);
  });
});

describe('limites do zoom', () => {
  it('limites: 7,8125% a 2000%, Ctrl+- de 12,5% vai a 7,8125%', () => {
    expect(MIN_ZOOM).toBe(7.8125);
    expect(MAX_ZOOM).toBe(2000);
    expect(zoomOut(12.5)).toBe(7.8125);
    expect(zoomOut(7.8125)).toBe(7.8125);
    expect(zoomIn(1600)).toBe(2000);
    expect(zoomIn(2000)).toBe(2000);
    expect(zoomIn(100)).toBe(200);
    expect(zoomOut(100)).toBe(50);
    expect(clampZoom(5)).toBe(7.8125);
    expect(clampZoom(3000)).toBe(2000);
  });

  it('viewShortcut: Ctrl+1/2/3/4/8, Ctrl+H, Ctrl+Shift+W e Ctrl+Alt+Shift+O/F/A/T', () => {
    const k = (code: string, mods: { alt?: boolean; shift?: boolean } = {}) => viewShortcut({ code, ctrl: true, alt: !!mods.alt, shift: !!mods.shift });
    expect([k('Digit1'), k('Digit2'), k('Digit3'), k('Digit4'), k('Digit8')]).toEqual(['100%', 'Show Frame', 'Show All', '400%', '800%']);
    expect(k('KeyH')).toBe('Hide Edges');
    expect(k('KeyW', { shift: true })).toBe('Pasteboard');
    const all = { alt: true, shift: true };
    expect([k('KeyO', all), k('KeyF', all), k('KeyA', all), k('KeyT', all)]).toEqual(['Outlines', 'Fast', 'Anti-Alias', 'Anti-Alias Text']);
    // Sem Ctrl, com modificador a mais ou com outra tecla: não é de vista.
    expect(viewShortcut({ code: 'Digit1', ctrl: false, alt: false, shift: false })).toBeNull();
    expect(k('Digit1', { shift: true })).toBeNull();
    expect(k('Digit5')).toBeNull();
    expect(k('KeyW')).toBeNull();
    expect(k('KeyO', { shift: true })).toBeNull();
    expect(viewShortcut({ code: 'Digit1', ctrl: true, alt: false, shift: false, meta: true })).toBeNull();
  });
});

describe('barras de rolagem e a vista', () => {
  it('scrollbarsAt: 25% sem barras, 50% só a vertical, 100% as duas, Fit nenhuma', () => {
    const s = space();
    expect(scrollbarsAt(s, 25, false)).toEqual({ horizontal: false, vertical: false });
    expect(scrollbarsAt(s, 50, false)).toEqual({ horizontal: false, vertical: true });
    expect(scrollbarsAt(s, 100, false)).toEqual({ horizontal: true, vertical: true });
    expect(scrollbarsAt(s, 100, true)).toEqual({ horizontal: false, vertical: false });
    expect(visibleSize(s, 100, false)).toEqual({ width: 1300 - SCROLLBAR_PX, height: 747 - SCROLLBAR_PX });
    expect(visibleSize(s, 50, false)).toEqual({ width: 1283, height: 747 });
    expect(visibleSize(s, 100, true)).toEqual({ width: 1300, height: 747 });
  });
  it('sem o Pasteboard o mundo é o palco: 100% de 550×400 não tem barras', () => {
    const off = space(550, 400, false);
    expect(scrollbarsAt(off, 100, false)).toEqual({ horizontal: false, vertical: false });
    expect(scrollbarsAt(off, 186.726, false)).toEqual({ horizontal: false, vertical: false });
    expect(scrollbarsAt(off, 400, false)).toEqual({ horizontal: true, vertical: true });
  });
  it('uma barra tira 17 px do outro eixo e pode acender a outra (largura em cima do limite)', () => {
    // Mundo em x de 1290: cabe em 1300, mas a barra vertical (altura 200 > 120) deixa 1283 e acende a horizontal.
    const s: ViewSpace = { doc: { width: 1290, height: 200 }, pasteboard: false, outer: { width: 1300, height: 120 } };
    expect(scrollbarsAt(s, 100, false)).toEqual({ horizontal: true, vertical: true });
  });
  it('clampFrame: a rolagem fica em [0, mundo − vista] e o eixo que cabe encosta no começo', () => {
    const s = space();
    const far = clampFrame(s, { zoom: 100, center: [5000, -5000] }, false);
    // Direita: mundo 1990, vista 1283 -> rolagem máxima 707, centro = (707 + 641,5) − 720.
    expect(far.center[0]).toBeCloseTo(707 + 641.5 - 720, 6);
    expect(far.center[1]).toBeCloseTo(0 + 365 - 720, 6);
    // 25%: o mundo cabe nos dois eixos, rolagem 0 e o centro é o da vista.
    const fits = clampFrame(s, { zoom: 25, center: [0, 0] }, false);
    expect(frameScroll(s, fits, false)).toEqual([0, 0]);
  });
  it('frameScroll e scrollFrame são inversos dentro da faixa', () => {
    const s = space();
    const frame: ViewFrame = { zoom: 200, center: [100, 300] };
    const scroll = frameScroll(s, frame, false);
    const back = scrollFrame(s, 200, scroll, false);
    expect(back.center[0]).toBeCloseTo(100, 9);
    expect(back.center[1]).toBeCloseTo(300, 9);
  });
});

describe('lista de zoom', () => {
  it('zoomListText: o nome só depois da lista, senão round(zoom)%', () => {
    expect(zoomListText(INITIAL_ZOOM_STATE)).toBe('100%');
    expect(zoomListText({ zoom: 178.92, fitInWindow: false, listName: null })).toBe('179%');
    expect(zoomListText({ zoom: 7.8125, fitInWindow: false, listName: null })).toBe('8%');
    expect(zoomListText({ zoom: 183, fitInWindow: true, listName: 'Fit in Window' })).toBe('Fit in Window');
    expect(zoomListText({ zoom: 839, fitInWindow: false, listName: 'Show All' })).toBe('Show All');
  });
  it('nextZoomState: refit com o modo mostra a porcentagem', () => {
    const fit: ZoomState = { zoom: 183, fitInWindow: true, listName: 'Fit in Window' };
    expect(nextZoomState(fit, { kind: 'refit' }, 159)).toEqual({ zoom: 159, fitInWindow: true, listName: null });
    // Sem o modo, nem a lista nem o zoom mudam (a Hand e a vista que cresce).
    const all: ZoomState = { zoom: 839, fitInWindow: false, listName: 'Show All' };
    expect(nextZoomState(all, { kind: 'refit' }, 839)).toBe(all);
  });
  it('a ordem da lista e o texto digitado', () => {
    expect(ZOOM_LIST_ITEMS).toEqual(['Fit in Window', 'Show Frame', 'Show All', '25%', '50%', '100%', '200%', '400%', '800%']);
    expect(parseZoomInput('150%')).toBe(150);
    expect(parseZoomInput(' 12.5 ')).toBe(12.5);
    expect(parseZoomInput('.5')).toBe(7.8125);
    expect(parseZoomInput('1e3')).toBeNull();
    expect(parseZoomInput('')).toBeNull();
  });
});

describe('runViewCommand', () => {
  it('zoomIn em volta do palco inteiro (centro do palco) e do ponto mantido quando o palco é cortado', () => {
    const s = space();
    // 100%, palco inteiro nos dois eixos, olhando o ponto (480, 300): o palco inteiro está na vista, o centro vira o do palco.
    const inside = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomIn' }, NONE);
    expect(inside.state).toEqual({ zoom: 200, fitInWindow: false, listName: null });
    expect(inside.frame.center[0]).toBeCloseTo(275, 6);
    expect(inside.frame.center[1]).toBeCloseTo(200, 6);
    // 400%: o palco não cabe, o ponto do centro continua (480, 320).
    const cut = runViewCommand(s, state(400), { zoom: 400, center: [480, 320] }, { kind: 'percent', zoom: 100, from: 'menu' }, NONE);
    expect(cut.frame.zoom).toBe(100);
    expect(cut.frame.center[0]).toBeCloseTo(480, 6);
    expect(cut.frame.center[1]).toBeCloseTo(320, 6);
  });

  it('zoomAnchor: a seleção é o centro com o palco inteiro na vista (430, 295 ±1)', () => {
    const s = space();
    const sel: ViewTargets = { selection: { minX: 379.5, minY: 259.5, maxX: 480.5, maxY: 330.5 }, content: null, isolated: null };
    for (const cmd of [{ kind: 'zoomIn' } as const, { kind: 'percent', zoom: 400, from: 'menu' } as const]) {
      const r = runViewCommand(s, state(100), { zoom: 100, center: [431, 296] }, cmd, sel);
      expect(Math.abs(r.frame.center[0] - 430)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.frame.center[1] - 295)).toBeLessThanOrEqual(1);
    }
    // Palco cortado em y (barra vertical): x vai à seleção, y mantém.
    const mixed = runViewCommand(s, state(100), { zoom: 100, center: [275, 380] }, { kind: 'zoomIn' }, sel);
    expect(mixed.frame.center[0]).toBeCloseTo(430, 6);
    expect(mixed.frame.center[1]).toBeCloseTo(380, 6);
  });

  it('zoomClick centra no ponto (dobra, ou metade) e zoomRect enquadra sem margem', () => {
    const s = space();
    const click = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomClick', at: [82, 63], out: false }, NONE);
    expect(click.frame.zoom).toBe(200);
    expect(click.frame.center[0]).toBeCloseTo(82, 6);
    expect(click.frame.center[1]).toBeCloseTo(63, 6);
    const out = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomClick', at: [400, 300], out: true }, NONE);
    expect(out.frame.zoom).toBe(50);
    // 200 × 150 do documento: 730/150 = 486,7% (vista com as barras de 100%), centrado no retângulo.
    const rect = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomRect', rect: { minX: 100, minY: 100, maxX: 300, maxY: 250 } }, NONE);
    expect(rect.frame.zoom).toBeCloseTo((730 / 150) * 100, 6);
    expect(rect.frame.center[0]).toBeCloseTo(200, 3);
    expect(rect.frame.center[1]).toBeCloseTo(175, 3);
    // Uma reta (altura 0) usa só a largura.
    const line = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomRect', rect: { minX: 100, minY: 100, maxX: 300, maxY: 100 } }, NONE);
    expect(line.frame.zoom).toBeCloseTo((1283 / 200) * 100, 6);
  });

  it('Fit in Window usa a vista sem barras e liga o modo; Show Frame a vista de agora', () => {
    const s = space();
    const fit = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'fitInWindow', from: 'menu' }, NONE);
    expect(fit.frame.zoom).toBeCloseTo((747 / 408) * 100, 6);
    expect(fit.state).toEqual({ zoom: fit.frame.zoom, fitInWindow: true, listName: null });
    const frame = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showFrame', from: 'menu' }, NONE);
    expect(frame.frame.zoom).toBeCloseTo((730 / 408) * 100, 6);
    expect(frame.state.fitInWindow).toBe(false);
    const listed = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showFrame', from: 'list' }, NONE);
    expect(listed.state.listName).toBe('Show Frame');
  });

  it('com o modo ligado Ctrl+2 e Ctrl+3 não o desligam, e a escolha na lista, as porcentagens e o Ctrl+= sim', () => {
    const s = space();
    const fit = state(183.059, true);
    const before: ViewFrame = { zoom: 183.059, center: [275, 200] };
    const on = (cmd: Parameters<typeof runViewCommand>[3]) => runViewCommand(s, fit, before, cmd, NONE).state.fitInWindow;
    expect(on({ kind: 'showFrame', from: 'menu' })).toBe(true);
    expect(on({ kind: 'showAll', from: 'menu' })).toBe(true);
    expect(on({ kind: 'fitInWindow', from: 'menu' })).toBe(true);
    expect(on({ kind: 'showAll', from: 'list' })).toBe(false);
    expect(on({ kind: 'showFrame', from: 'list' })).toBe(false);
    expect(on({ kind: 'percent', zoom: 100, from: 'menu' })).toBe(false);
    expect(on({ kind: 'percent', zoom: 100, from: 'typed' })).toBe(false);
    expect(on({ kind: 'percent', zoom: 100, from: 'toolButton' })).toBe(false);
    expect(on({ kind: 'zoomIn' })).toBe(false);
    expect(on({ kind: 'zoomOut' })).toBe(false);
    expect(on({ kind: 'zoomClick', at: [0, 0], out: false })).toBe(false);
    expect(on({ kind: 'zoomRect', rect: { minX: 0, minY: 0, maxX: 50, maxY: 50 } })).toBe(false);
    expect(on({ kind: 'pasteboard', on: false })).toBe(false);
    expect(on({ kind: 'pasteboard', on: true })).toBe(true);
  });

  it('refit com o modo refaz o Fit na vista nova; sem o modo só prende a rolagem', () => {
    const smaller: ViewSpace = { ...space(), outer: { width: 1300, height: 647 } };
    const fit = state(183.059, true);
    const r = runViewCommand(smaller, fit, { zoom: 183.059, center: [275, 200] }, { kind: 'refit' }, NONE);
    expect(r.frame.zoom).toBeCloseTo((647 / 408) * 100, 6);
    expect(r.state.listName).toBeNull();
    const free = runViewCommand(smaller, state(400), { zoom: 400, center: [500, 380] }, { kind: 'refit' }, NONE);
    expect(free.frame.zoom).toBe(400);
    expect(free.state).toEqual(state(400));
  });

  it('reset: o palco centrado e, com o modo, o Fit', () => {
    const s = space();
    const r = runViewCommand(s, state(100), { zoom: 100, center: [0, 0] }, { kind: 'reset' }, NONE);
    expect(r.frame).toEqual(resetFrame(s, 100, false));
    expect(runViewCommand(s, state(150, true), { zoom: 150, center: [0, 0] }, { kind: 'reset' }, NONE).frame.zoom).toBeCloseTo((747 / 408) * 100, 6);
  });

  it('Show All: caixa do conteúdo com margem 2m; sem conteúdo o palco sem margem; o limite de 2000%', () => {
    const s = space();
    const all = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showAll', from: 'menu' }, { selection: null, content: { minX: 379.5, minY: 259.5, maxX: 480.5, maxY: 330.5 }, isolated: null });
    expect(all.frame.zoom).toBeCloseTo((730 / 87) * 100, 6);
    expect(all.frame.center[0]).toBeCloseTo(430, 6);
    expect(all.frame.center[1]).toBeCloseTo(295, 6);
    const empty = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showAll', from: 'menu' }, NONE);
    expect(empty.frame.zoom).toBeCloseTo((730 / 400) * 100, 6);
    const tiny = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showAll', from: 'menu' }, { selection: null, content: { minX: 300, minY: 250, maxX: 302, maxY: 251 }, isolated: null });
    expect(tiny.frame.zoom).toBe(2000);
  });

  it('Show All sem o Pasteboard corta a caixa pelo palco; conteúdo todo fora vale como vazio', () => {
    const off = space(550, 400, false);
    const cut = runViewCommand(off, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showAll', from: 'menu' }, { selection: null, content: { minX: 49.5, minY: 49.5, maxX: 650.5, maxY: 450.5 }, isolated: null });
    // Caixa 49,5..550 × 49,5..400 com margem m = 4 de cada lado: 747 / (350,5 + 8).
    expect(cut.frame.zoom).toBeCloseTo((747 / 358.5) * 100, 6);
    const outside = runViewCommand(off, state(100), { zoom: 100, center: [275, 200] }, { kind: 'showAll', from: 'menu' }, { selection: null, content: { minX: 600, minY: 500, maxX: 700, maxY: 600 }, isolated: null });
    expect(outside.frame.zoom).toBeCloseTo((747 / 400) * 100, 6);
  });

  it('edição isolada: Show Frame e Fit dão 100% no registro; Show All usa o símbolo', () => {
    const s = space();
    const registration: [number, number] = [275, 200];
    const t: ViewTargets = { selection: null, content: { minX: 250, minY: 185, maxX: 300, maxY: 215 }, isolated: registration };
    const frame = runViewCommand(s, state(100), { zoom: 100, center: registration }, { kind: 'showFrame', from: 'menu' }, t);
    expect(frame.frame.zoom).toBe(100);
    expect(frame.frame.center).toEqual(registration);
    const fit = runViewCommand(s, state(400), { zoom: 400, center: [10, 10] }, { kind: 'fitInWindow', from: 'menu' }, t);
    expect(fit.frame.zoom).toBe(100);
    const all = runViewCommand(s, state(100), { zoom: 100, center: registration }, { kind: 'showAll', from: 'menu' }, t);
    expect(all.frame.zoom).toBeCloseTo((730 / 46) * 100, 6);
  });

  it('Pasteboard: desligar vai a 100% com o palco no canto; ligar é o Show Frame; sem mudança não faz nada', () => {
    const s = space();
    const off = runViewCommand(s, state(179), { zoom: 179, center: [275, 200] }, { kind: 'pasteboard', on: false }, NONE);
    expect(off.space.pasteboard).toBe(false);
    expect(off.frame.zoom).toBe(100);
    expect(frameScroll(off.space, off.frame, false)).toEqual([0, 0]);
    const on = runViewCommand(off.space, off.state, off.frame, { kind: 'pasteboard', on: true }, NONE);
    expect(on.space.pasteboard).toBe(true);
    expect(on.frame.zoom).toBeCloseTo((730 / 408) * 100, 6);
    const same = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'pasteboard', on: true }, NONE);
    expect(same.space).toBe(s);
    expect(same.state).toEqual(state(100));
  });

  it('runViewCommand não recebe documento nem seleção de documento (só a caixa, em ViewTargets)', () => {
    // A assinatura (space, state, before, cmd, targets) é toda de dados da vista: nada para gravar no History nem marcar o "*".
    expect(runViewCommand.length).toBe(5);
    const r = runViewCommand(space(), state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomIn' }, NONE);
    expect(Object.keys(r).sort()).toEqual(['frame', 'space', 'state']);
  });
});

describe('showAllSource', () => {
  const level = (symbolId: string, mode: 'isolated' | 'inPlace', tx = 0, ty = 0): SymbolLevel =>
    ({ symbolId, mode, entry: 1, view: translation(tx, ty), outer: {} as SymbolLevel['outer'] });
  it('showAllSource: cena, no lugar e isolada', () => {
    expect(showAllSource([])).toEqual({ symbolId: null, offset: [0, 0] });
    // Edição no lugar: a cena inteira.
    expect(showAllSource([level('s', 'inPlace', 10, 20)])).toEqual({ symbolId: null, offset: [0, 0] });
    // Isolada: o símbolo, com o deslocamento do registro.
    expect(showAllSource([level('s', 'isolated', 275, 200)])).toEqual({ symbolId: 's', offset: [275, 200] });
    // Isolada com uma edição no lugar dentro: continua o símbolo isolado de fora.
    expect(showAllSource([level('a', 'isolated', 275, 200), level('b', 'inPlace', 300, 230)])).toEqual({ symbolId: 'a', offset: [275, 200] });
  });
});

describe('Hide Edges', () => {
  it('hideEdgesAfterPress e hideEdgesAfterSelectAll', () => {
    const press = (tool: 'selection' | 'hand' | 'zoom' | 'brush', hadSelection: boolean, shift = false) => ({ tool, hadSelection, shift });
    // Desliga: aperto com seleção, sem Shift, com a Selection ou outra ferramenta.
    expect(hideEdgesAfterPress(true, press('selection', true))).toBe(false);
    expect(hideEdgesAfterPress(true, press('brush', true))).toBe(false);
    // Continua: sem seleção, com Shift, Hand e Zoom.
    expect(hideEdgesAfterPress(true, press('selection', false))).toBe(true);
    expect(hideEdgesAfterPress(true, press('selection', true, true))).toBe(true);
    expect(hideEdgesAfterPress(true, press('hand', true))).toBe(true);
    expect(hideEdgesAfterPress(true, press('zoom', true))).toBe(true);
    // Desligado continua desligado.
    expect(hideEdgesAfterPress(false, press('selection', false))).toBe(false);
    expect(hideEdgesAfterSelectAll(true, true)).toBe(false);
    expect(hideEdgesAfterSelectAll(true, false)).toBe(true);
    expect(hideEdgesAfterSelectAll(false, true)).toBe(false);
  });

  it('setPasteboard/pasteboardOn', () => {
    const doc = createDocument();
    expect(pasteboardOn(doc)).toBe(true);
    const off = setPasteboard(doc, false);
    expect(off.pasteboardOff).toBe(true);
    expect(pasteboardOn(off)).toBe(false);
    expect(setPasteboard(off, false)).toBe(off);
    expect(setPasteboard(doc, true)).toBe(doc);
    // Ligado de novo, o campo some do objeto (toEqual dos arquivos lidos).
    expect(setPasteboard(off, true)).toEqual(doc);
    expect('pasteboardOff' in setPasteboard(off, true)).toBe(false);
    expect(off.timelines).toBe(doc.timelines);
  });
});

describe('Preview Mode', () => {
  it('setPreviewMode/previewModeOf: o padrão some do objeto', () => {
    const doc = createDocument();
    expect(previewModeOf(doc)).toBe('antiAliasText');
    expect(DEFAULT_PREVIEW_MODE).toBe('antiAliasText');
    const outlines = setPreviewMode(doc, 'outlines');
    expect(outlines.previewMode).toBe('outlines');
    expect(previewModeOf(outlines)).toBe('outlines');
    expect(setPreviewMode(outlines, 'outlines')).toBe(outlines);
    expect(setPreviewMode(doc, 'antiAliasText')).toBe(doc);
    expect('previewMode' in setPreviewMode(outlines, 'antiAliasText')).toBe(false);
    expect(setPreviewMode(outlines, 'full').previewMode).toBe('full');
    expect(PREVIEW_MODE_ITEMS.map((i) => i.label)).toEqual(['Outlines', 'Fast', 'Anti-Alias', 'Anti-Alias Text', 'Full']);
    expect(PREVIEW_MODE_ITEMS.map((i) => i.shortcut)).toEqual(['Ctrl+Alt+Shift+O', 'Ctrl+Alt+Shift+F', 'Ctrl+Alt+Shift+A', 'Ctrl+Alt+Shift+T', undefined]);
  });

  it('outlinesTimeline: toda camada em contorno, pasta igual, mesmo objeto da segunda vez', () => {
    const base = createDocument().timelines[0]!;
    const folder = { ...base.layers[0]!, id: 'f', layerType: 'folder' as const };
    const t: Timeline = { ...base, layers: [base.layers[0]!, folder, { ...base.layers[0]!, id: 'o', outline: true }] };
    const out = outlinesTimeline(t);
    expect(out.layers.map((l) => l.outline)).toEqual([true, false, true]);
    expect(out.layers[1]).toBe(folder);
    expect(out.layers[2]).toBe(t.layers[2]);
    expect(outlinesTimeline(t)).toBe(out);
    // Nada a mudar: o mesmo objeto. E a de entrada não muda.
    const allOutline = { ...base, layers: [{ ...base.layers[0]!, outline: true }] };
    expect(outlinesTimeline(allOutline)).toBe(allOutline);
    expect(t.layers[0]!.outline).toBe(false);
  });

  it('parseViewPrefs: inválido volta ao padrão', () => {
    expect(parseViewPrefs(null)).toEqual({ previewMode: 'antiAliasText' });
    expect(parseViewPrefs('não é json')).toEqual({ previewMode: 'antiAliasText' });
    expect(parseViewPrefs('{"previewMode":"turbo"}')).toEqual({ previewMode: 'antiAliasText' });
    expect(parseViewPrefs('{"previewMode":"outlines"}')).toEqual({ previewMode: 'outlines' });
    expect(parseViewPrefs(serializeViewPrefs({ previewMode: 'full' }))).toEqual({ previewMode: 'full' });
  });
});

describe('o Desfazer não mexe na vista', () => {
  it('keepDocumentView: o Desfazer não volta Preview Mode nem Pasteboard', () => {
    const base = createDocument();
    const present = setPasteboard(setPreviewMode(base, 'outlines'), false);
    const restored = createDocument('outro');
    const kept = keepDocumentView(present, restored);
    expect(kept.previewMode).toBe('outlines');
    expect(kept.pasteboardOff).toBe(true);
    expect(kept.name).toBe('outro');
    expect(keepDocumentView(base, base)).toBe(base);
    // O passo de antes tinha outro modo: o documento restaurado recebe o de agora, nos dois sentidos.
    expect(keepDocumentView(base, present)).toEqual(base);
  });
});

describe('rolagem por eixo (ainda usada pelo Document Properties)', () => {
  it('a margem é 720·zoom de tela', () => {
    expect(PASTEBOARD_MARGIN).toBe(720);
    expect(pasteboardMargin(2)).toBe(1440);
    expect(pasteboardMargin(0.5)).toBe(360);
  });
  it('facts.stageScroll: o deslocamento fica em [−720z, palco·z + 720z − vista], −720z com a faixa vazia', () => {
    const shift = (scroll: number, view: number, stage: number, z: number) => clampScroll(scroll, view, stage, z) - pasteboardMargin(z);
    // 200%, palco de 400 px de altura = 800 na tela.
    expect(shift(1440 + 36, 1696, 800, 2)).toBe(36);
    expect(shift(5000, 2696, 800, 2)).toBe(-456);
    expect(shift(-100, 1696, 800, 2)).toBe(-1440);
    // Faixa vazia: o palco fica a −720z.
    expect(shift(300, 3896, 800, 2)).toBe(-1440);
    expect(shift(300, 4400, 1100, 2)).toBe(-1440);
    expect(shift(300, 4400, 275, 0.5)).toBe(-360);
  });
  it('o palco fica parado com a vista menor: a rolagem guardada só é presa', () => {
    expect(clampScroll(1000, 600, 1100, 1)).toBe(1000);
    expect(clampScroll(1000, 1000, 1100, 1)).toBe(1000);
    expect(clampScroll(1000, 1600, 1100, 1)).toBe(940);
  });
  it('centeredScroll dá o palco (a 366 e 165 do canto da vista de 1283×730)', () => {
    expect(pasteboardMargin(1) - centeredScroll(1283, 550, 1)).toBe(stageOffset(1283, 550, 0));
    expect(pasteboardMargin(1) - centeredScroll(1283, 550, 1)).toBe(366);
    expect(pasteboardMargin(1) - centeredScroll(730, 400, 1)).toBe(165);
  });
  it('palco maior que a vista: a rolagem começa no canto do palco', () => {
    expect(centeredScroll(300, 550, 1)).toBe(720);
  });
});

describe('escala de tela das unidades da régua', () => {
  const inches = 4 / 3;

  it('screenScale: Pixels = zoom, físicas = zoom × 4/3 com teto 20', () => {
    expect(screenScale(100)).toBe(1);
    expect(screenScale(200, 1)).toBe(2);
    expect(screenScale(100, inches)).toBeCloseTo(1.3333333, 6);
    expect(screenScale(1500, inches)).toBe(20);
    expect(screenScale(1600, inches)).toBe(20);
    expect(screenScale(2000)).toBe(20);
    expect(unitViewScale('pixels')).toBe(1);
    for (const u of ['inches', 'inchesDecimal', 'points', 'centimeters', 'millimeters'] as const) expect(unitViewScale(u)).toBe(PHYSICAL_UNIT_SCALE);
    expect(MAX_SCREEN_SCALE).toBe(20);
  });

  it('screenPixel: o inverso da escala de tela (1 px de tela em px do documento)', () => {
    expect(screenPixel(100)).toBe(1);
    expect(screenPixel(200)).toBe(0.5);
    expect(screenPixel(100, unitViewScale('pixels'))).toBe(100 / 100);
    expect(screenPixel(100, unitViewScale('centimeters'))).toBeCloseTo(0.75, 9);
    expect(screenPixel(200, unitViewScale('inches'))).toBeCloseTo(0.375, 9);
    expect(screenPixel(2000, 1)).toBe(0.05);
  });

  it('percent 2000 com Inches = 1500', () => {
    expect(maxZoomFor()).toBe(2000);
    expect(maxZoomFor(inches)).toBe(1500);
    expect(clampZoomFor(2000, inches)).toBe(1500);
    expect(clampZoomFor(1600, inches)).toBe(1500);
    expect(clampZoomFor(5, inches)).toBe(7.8125);
    const s: ViewSpace = { ...space(), unitScale: inches };
    const r = runViewCommand(s, state(100), { zoom: 100, center: [275, 200] }, { kind: 'percent', zoom: 2000, from: 'typed' }, NONE);
    expect(r.frame.zoom).toBe(1500);
    expect(runViewCommand(s, state(1000), { zoom: 1000, center: [275, 200] }, { kind: 'zoomIn' }, NONE).frame.zoom).toBe(1500);
  });

  it('unitScale mantém escala e centro (Pixels → Inches a 100% = 75%)', () => {
    const before: ViewFrame = { zoom: 100, center: [300, 150] };
    const r = runViewCommand(space(), state(100), before, { kind: 'unitScale', unitScale: inches }, NONE);
    expect(r.frame.zoom).toBeCloseTo(75, 9);
    expect(r.frame.center[0]).toBeCloseTo(300, 6);
    expect(r.space.unitScale).toBe(inches);
    expect(screenScale(r.frame.zoom, r.space.unitScale)).toBeCloseTo(1, 9);
    // De volta a Pixels: 100% de novo.
    const back = runViewCommand(r.space, r.state, r.frame, { kind: 'unitScale', unitScale: 1 }, NONE);
    expect(back.frame.zoom).toBeCloseTo(100, 9);
    expect(back.space.unitScale).toBe(1);
  });

  it('unitScale: a lista mostra o zoom novo (75%), o nome do item e o modo Fit continuam; zoom preso ao máximo', () => {
    const r = runViewCommand(space(), state(100), { zoom: 100, center: [275, 200] }, { kind: 'unitScale', unitScale: inches }, NONE);
    expect(zoomListText(r.state)).toBe('75%');
    const named: ZoomState = { zoom: 100, fitInWindow: false, listName: 'Show Frame' };
    expect(runViewCommand(space(), named, { zoom: 100, center: [275, 200] }, { kind: 'unitScale', unitScale: inches }, NONE).state.listName).toBe('Show Frame');
    // 2000% em Pixels → físicas: 2000 / (4/3) = 1500; e a escala de tela 20 fica.
    const big = runViewCommand(space(), state(2000), { zoom: 2000, center: [275, 200] }, { kind: 'unitScale', unitScale: inches }, NONE);
    expect(big.frame.zoom).toBeCloseTo(1500, 6);
  });

  it('Fit in Window e zoomRect dividem pela unidade', () => {
    const px = runViewCommand(space(), state(100), { zoom: 100, center: [275, 200] }, { kind: 'fitInWindow', from: 'menu' }, NONE);
    const phys = runViewCommand({ ...space(), unitScale: inches }, state(100), { zoom: 100, center: [275, 200] }, { kind: 'fitInWindow', from: 'menu' }, NONE);
    expect(phys.frame.zoom).toBeCloseTo(px.frame.zoom / inches, 6);
    // A mesma escala de tela nas duas.
    expect(screenScale(phys.frame.zoom, inches)).toBeCloseTo(screenScale(px.frame.zoom), 6);
    const rect = { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    const z1 = runViewCommand(space(), state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomRect', rect }, NONE).frame.zoom;
    const z2 = runViewCommand({ ...space(), unitScale: inches }, state(100), { zoom: 100, center: [275, 200] }, { kind: 'zoomRect', rect }, NONE).frame.zoom;
    expect(z2).toBeCloseTo(z1 / inches, 6);
  });

  it('unitScale com o Fit ligado refaz o Fit; barras de rolagem usam a escala de tela', () => {
    const fit = runViewCommand(space(), state(120, true), { zoom: 120, center: [275, 200] }, { kind: 'unitScale', unitScale: inches }, NONE);
    expect(fit.state.fitInWindow).toBe(true);
    expect(fit.space.unitScale).toBe(inches);
    // 75% em Inches = 100% de tela: as duas barras como em 100% de Pixels.
    expect(scrollbarsAt({ ...space(), unitScale: inches }, 75, false)).toEqual(scrollbarsAt(space(), 100, false));
  });
});

describe('atalhos da grade e do Edit Snapping', () => {
  const key = (e: Partial<Parameters<typeof viewShortcut>[0]> & { code: string }) => viewShortcut({ ctrl: true, alt: false, shift: false, ...e });

  it("viewShortcut: Ctrl+', Ctrl+Shift+', Ctrl+Alt+G e Ctrl+/ (também no ABNT2, sem roubar Ctrl+Alt+Shift+G nem Ctrl+;)", () => {
    // US: a aspa tem code Quote; com Shift o key é a aspa dupla.
    expect(key({ code: 'Quote', key: "'" })).toBe('Show Grid');
    expect(key({ code: 'Quote', key: '"', shift: true })).toBe('Snap to Grid');
    // ABNT2: o "'" fica na tecla de code Backquote; a tecla de code Quote é o "~" (Dead).
    expect(key({ code: 'Backquote', key: "'" })).toBe('Show Grid');
    expect(key({ code: 'Backquote', key: '"', shift: true })).toBe('Snap to Grid');
    expect(key({ code: 'Quote', key: 'Dead' })).toBe('Show Grid');
    // O code Quote com outro caractere impresso não é a aspa.
    expect(key({ code: 'Quote', key: 'ç' })).toBeNull();
    expect(key({ code: 'Quote', key: "'", alt: true })).toBeNull();
    // Sem o key o code Quote vale.
    expect(key({ code: 'Quote' })).toBe('Show Grid');
    expect(key({ code: 'KeyG', alt: true })).toBe('Edit Grid...');
    expect(key({ code: 'KeyG', alt: true, shift: true })).toBe('Edit Guides...');
    expect(key({ code: 'KeyG' })).toBeNull();
    // A barra pelo key (no ABNT2 o code Slash é o ";").
    expect(key({ code: 'Slash', key: '/' })).toBe('Edit Snapping...');
    expect(key({ code: 'IntlRo', key: '/' })).toBe('Edit Snapping...');
    expect(key({ code: 'Slash', key: ';' })).toBe('Show Guides');
    expect(key({ code: 'Slash', key: '/', shift: true })).toBeNull();
    expect(viewShortcut({ code: 'Quote', key: "'", ctrl: false, alt: false, shift: false })).toBeNull();
    expect(viewShortcut({ code: 'Quote', key: "'", ctrl: true, alt: false, shift: false, meta: true })).toBeNull();
  });
});

describe('atalhos de guias e réguas', () => {
  const key = (e: Partial<Parameters<typeof viewShortcut>[0]> & { code: string }) => viewShortcut({ ctrl: true, alt: false, shift: false, ...e });

  it('Ctrl+Alt+Shift+R → Rulers e Ctrl+Alt+Shift+G → Edit Guides...', () => {
    expect(key({ code: 'KeyR', alt: true, shift: true })).toBe('Rulers');
    expect(key({ code: 'KeyG', alt: true, shift: true })).toBe('Edit Guides...');
  });

  it('o ";" pelo e.key (ABNT2, onde o code é Slash, e US): Show, Lock e Snap to Guides', () => {
    expect(key({ code: 'Slash', key: ';' })).toBe('Show Guides');
    expect(key({ code: 'Semicolon', key: ';' })).toBe('Show Guides');
    expect(key({ code: 'Slash', key: ';', alt: true })).toBe('Lock Guides');
    expect(key({ code: 'Slash', key: ':', shift: true })).toBe('Snap to Guides');
    expect(key({ code: 'Semicolon', key: ':', shift: true })).toBe('Snap to Guides');
  });

  it('sem o e.key, o code Semicolon vale; "/" e "?" continuam do Snap to Objects (não são daqui)', () => {
    expect(key({ code: 'Semicolon' })).toBe('Show Guides');
    expect(key({ code: 'Slash', key: '/', shift: true })).toBeNull();
    expect(key({ code: 'Slash', key: '?', shift: true })).toBeNull();
    expect(key({ code: 'Slash' })).toBeNull();
    expect(viewShortcut({ code: 'Semicolon', key: ';', ctrl: false, alt: false, shift: false })).toBeNull();
  });
});
