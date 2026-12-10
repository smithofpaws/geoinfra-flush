import { describe, expect, it } from 'vitest';
import {
  CONTROLLER_BUTTONS,
  FACTORY_TOOLBARS,
  MAIN_TOOLBAR_BUTTONS,
  closeToolbar,
  controllerAction,
  controllerState,
  fitToolbarPlace,
  fitToolbars,
  mainToolbarState,
  moveToolbar,
  parseToolbars,
  raiseToolbar,
  serializeToolbars,
  toggleToolbar,
  toolbarBox,
  toolbarShown,
} from './toolbars';

describe('toolbars', () => {
  it('FACTORY_TOOLBARS: só a Edit Bar visível; Main e Controller em (1,12)', () => {
    expect(toolbarShown(FACTORY_TOOLBARS, 'editBar')).toBe(true);
    expect(toolbarShown(FACTORY_TOOLBARS, 'main')).toBe(false);
    expect(toolbarShown(FACTORY_TOOLBARS, 'controller')).toBe(false);
    expect(FACTORY_TOOLBARS.main).toEqual({ shown: false, x: 1, y: 12 });
    expect(FACTORY_TOOLBARS.controller).toEqual({ shown: false, x: 1, y: 12 });
    expect(FACTORY_TOOLBARS.order).toEqual(['main', 'controller']);
  });

  it('toggleToolbar e closeToolbar; mostrar põe a flutuante por cima', () => {
    const a = toggleToolbar(FACTORY_TOOLBARS, 'main');
    expect(a.main.shown).toBe(true);
    expect(a.order).toEqual(['controller', 'main']);
    const b = toggleToolbar(a, 'controller');
    expect(b.order).toEqual(['main', 'controller']);
    expect(toggleToolbar(b, 'main').main.shown).toBe(false);
    expect(toggleToolbar(FACTORY_TOOLBARS, 'editBar').editBar).toBe(false);
    const closed = closeToolbar(moveToolbar(b, 'main', 40, 50), 'main');
    expect(closed.main).toEqual({ shown: false, x: 40, y: 50 });
    expect(toggleToolbar(closed, 'main').main).toEqual({ shown: true, x: 40, y: 50 });
    expect(closeToolbar(FACTORY_TOOLBARS, 'main')).toBe(FACTORY_TOOLBARS);
    expect(FACTORY_TOOLBARS.main.shown).toBe(false);
  });

  it('raiseToolbar: vai para cima; já por cima é o mesmo objeto', () => {
    expect(raiseToolbar(FACTORY_TOOLBARS, 'controller')).toBe(FACTORY_TOOLBARS);
    expect(raiseToolbar(FACTORY_TOOLBARS, 'main').order).toEqual(['controller', 'main']);
  });

  it('serializeToolbars/parseToolbars: ida e volta; inválido, versão errada ou null dão o de fábrica', () => {
    const s = moveToolbar(toggleToolbar(toggleToolbar(FACTORY_TOOLBARS, 'editBar'), 'controller'), 'controller', 30, 44);
    expect(parseToolbars(serializeToolbars(s))).toEqual(s);
    expect(parseToolbars(null)).toBe(FACTORY_TOOLBARS);
    expect(parseToolbars('não é json')).toBe(FACTORY_TOOLBARS);
    expect(parseToolbars('{"version":2}')).toBe(FACTORY_TOOLBARS);
    expect(parseToolbars(serializeToolbars(s).replace('"editBar":false', '"editBar":"x"'))).toBe(FACTORY_TOOLBARS);
    expect(parseToolbars(serializeToolbars(s).replace(/"order":\[[^\]]*\]/, '"order":["main"]'))).toBe(FACTORY_TOOLBARS);
  });

  it('moveToolbar e fitToolbars: empurrada para dentro; área menor que a barra fica em 0', () => {
    expect(fitToolbarPlace({ x: -5, y: 2000 }, { w: 100, h: 50 }, { w: 800, h: 600 })).toEqual({ x: 0, y: 550 });
    expect(fitToolbarPlace({ x: 900, y: 10 }, { w: 100, h: 50 }, { w: 800, h: 600 })).toEqual({ x: 700, y: 10 });
    expect(fitToolbarPlace({ x: 30, y: 30 }, { w: 100, h: 50 }, { w: 80, h: 40 })).toEqual({ x: 0, y: 0 });
    const s = moveToolbar(FACTORY_TOOLBARS, 'main', 5000, 5000);
    const fit = fitToolbars(s, { w: 1000, h: 700 });
    expect(fit.main).toEqual({ shown: false, x: 1000 - toolbarBox('main').w, y: 700 - toolbarBox('main').h });
    expect(fitToolbars(FACTORY_TOOLBARS, { w: 1000, h: 700 })).toBe(FACTORY_TOOLBARS);
    expect(toolbarBox('main')).toEqual({ w: 447, h: 52 });
    expect(toolbarBox('controller')).toEqual({ w: 165, h: 52 });
  });

  it('mainToolbarState: cinza sem seleção, sem passo e sem cópia; afundados pelo ímã e pelo modo', () => {
    const none = mainToolbarState({ hasSelection: false, canUndo: false, canRedo: false, canPaste: false, snapToObjects: false, transformMode: null });
    for (const id of ['cut', 'copy', 'smooth', 'straighten', 'rotateSkew', 'scale', 'undo', 'redo', 'paste'] as const) expect(none[id].enabled).toBe(false);
    for (const id of ['new', 'open', 'bridge', 'save', 'print', 'snap', 'align'] as const) expect(none[id].enabled).toBe(true);
    expect(MAIN_TOOLBAR_BUTTONS.every((b) => none[b.id].pressed === false)).toBe(true);
    const all = mainToolbarState({ hasSelection: true, canUndo: true, canRedo: true, canPaste: true, snapToObjects: true, transformMode: 'scale' });
    expect(all.cut.enabled && all.smooth.enabled && all.undo.enabled && all.paste.enabled).toBe(true);
    expect(all.snap.pressed).toBe(true);
    expect(all.scale.pressed).toBe(true);
    expect(all.rotateSkew.pressed).toBe(false);
  });

  it('mainToolbarState: Cut e Copy seguem o item do Edit quando ele vem (seleção com o item cinza: camada travada, várias camadas)', () => {
    const base = { hasSelection: true, canUndo: false, canRedo: false, canPaste: false, snapToObjects: false, transformMode: null } as const;
    const greyed = mainToolbarState({ ...base, canCut: false, canCopy: false });
    expect(greyed.cut.enabled || greyed.copy.enabled).toBe(false);
    // A seleção continua habilitando o resto (Smooth, Straighten, os modos da Free Transform).
    expect(greyed.smooth.enabled && greyed.scale.enabled).toBe(true);
    const onlyCopy = mainToolbarState({ ...base, canCut: false, canCopy: true });
    expect([onlyCopy.cut.enabled, onlyCopy.copy.enabled]).toEqual([false, true]);
  });

  it('MAIN_TOOLBAR_BUTTONS: 16 botões, três grupos fechados em Print, Paste e Redo', () => {
    expect(MAIN_TOOLBAR_BUTTONS).toHaveLength(16);
    expect(MAIN_TOOLBAR_BUTTONS.filter((b) => b.groupEnd).map((b) => b.id)).toEqual(['print', 'paste', 'redo']);
  });

  it('controllerState segue o controlEnabled e afunda o Play tocando', () => {
    const off = controllerState({ controlEnabled: false, playing: false });
    expect(CONTROLLER_BUTTONS.every((b) => !off[b.id].enabled && !off[b.id].pressed)).toBe(true);
    const on = controllerState({ controlEnabled: true, playing: true });
    expect(CONTROLLER_BUTTONS.every((b) => on[b.id].enabled)).toBe(true);
    expect(on.play.pressed).toBe(true);
    expect(on.stop.pressed).toBe(false);
  });

  it('controllerAction: Stop só tocando, Play só parado, os outros pelo control', () => {
    expect(controllerAction('stop', true)).toEqual({ kind: 'halt' });
    expect(controllerAction('stop', false)).toBeNull();
    expect(controllerAction('play', false)).toEqual({ kind: 'play' });
    expect(controllerAction('play', true)).toBeNull();
    expect(controllerAction('first', true)).toEqual({ kind: 'control', command: 'rewind' });
    expect(controllerAction('back', false)).toEqual({ kind: 'control', command: 'stepBackward' });
    expect(controllerAction('forward', true)).toEqual({ kind: 'control', command: 'stepForward' });
    expect(controllerAction('last', false)).toEqual({ kind: 'control', command: 'goToEnd' });
  });
});
