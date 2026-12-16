// A regra dos menus View e Control do Test Movie (testMovieControl.ts).
import { describe, expect, it } from 'vitest';
import { assignKey, FACTORY_SHORTCUT_SET, testMovieKeys } from './shortcuts';
import type { SwfDefinition, SwfFontDef, SwfMovie } from './swfMovie';
import type { FontFaceInfo } from './text/sfnt';
import {
  applyTestMovieCommand,
  initialTestMovieState,
  movieElementBox,
  observeMovie,
  movieLinkHref,
  ruffleDefaultFonts,
  SLIDES_WINDOW_KEYS,
  slidesWindowKey,
  testMovieCommandOf,
  testMovieDeviceFaces,
  testMovieKeyRoute,
  testMovieMenus,
  testMovieZoomIn,
  testMovieZoomOut,
  TEST_MOVIE_PLAYER_OPTIONS,
  type MoviePosition,
  type TestMovieCommand,
  type TestMovieState,
} from './testMovieControl';

const mid: MoviePosition = { playing: true, atFirst: false, atLast: false, wrapped: false };
const parked = (at: Partial<MoviePosition>): MoviePosition => ({ playing: false, atFirst: false, atLast: false, wrapped: false, ...at });
const run = (s: TestMovieState, cmd: TestMovieCommand, at: MoviePosition = mid) => applyTestMovieCommand(s, cmd, at);

describe('estado inicial e zoom', () => {
  it('abre a 1x, High, com Loop e tocando se tem mais de um quadro', () => {
    expect(initialTestMovieState(10, '100%')).toEqual({ frames: 10, zoom: 1, mark: '100%', remembered: '100%', quality: 'high', playing: true, loop: true });
    expect(initialTestMovieState(1, 'showAll').playing).toBe(false);
    expect(initialTestMovieState(10, 'showAll').mark).toBe('showAll');
  });
  it('zoom in dobra até 20 e zoom out divide até 1', () => {
    expect(testMovieZoomIn(16)).toBe(20);
    expect(testMovieZoomIn(20)).toBe(20);
    expect(testMovieZoomOut(1.25)).toBe(1);
    expect(testMovieZoomOut(1)).toBe(1);
  });
});

describe('applyTestMovieCommand', () => {
  const s0 = initialTestMovieState(10, '100%');

  it('Zoom In tira a marca; Zoom Out a 1 não faz nada; Zoom Out que chega a 1 marca Show All', () => {
    const z = run(s0, { kind: 'zoomIn' }).state;
    expect(z).toMatchObject({ zoom: 2, mark: null });
    expect(run(s0, { kind: 'zoomOut' }).state).toBe(s0);
    expect(run(z, { kind: 'zoomOut' }).state).toMatchObject({ zoom: 1, mark: 'showAll' });
  });
  it('Magnification: 100% e Show All voltam a 1x e viram a lembrança; os cinza não fazem nada', () => {
    const z = run(s0, { kind: 'zoomIn' }).state;
    expect(run(z, { kind: 'magnification', item: 'showAll' }).state).toMatchObject({ zoom: 1, mark: 'showAll', remembered: 'showAll' });
    expect(run(z, { kind: 'magnification', item: '400%' }).state).toBe(z);
    expect(run(z, { kind: 'magnification', item: 'showFrame' }).state).toBe(z);
  });
  it('Quality muda a marca e pede o efeito uma vez', () => {
    const low = run(s0, { kind: 'quality', quality: 'low' });
    expect(low.state.quality).toBe('low');
    expect(low.effects).toEqual([{ quality: 'low' }]);
    expect(run(low.state, { kind: 'quality', quality: 'low' })).toEqual({ state: low.state, effects: [] });
  });
  it('Play alterna Stop e Play; sem Loop no último o Play não faz nada; com Loop toca', () => {
    const stopped = run(s0, { kind: 'play' });
    expect(stopped).toMatchObject({ state: { playing: false }, effects: ['stop'] });
    const noLoop = run(stopped.state, { kind: 'loop' }).state;
    expect(noLoop.loop).toBe(false);
    expect(run(noLoop, { kind: 'play' }, parked({ atLast: true }))).toEqual({ state: noLoop, effects: [] });
    expect(run(noLoop, { kind: 'play' }, parked({}))).toMatchObject({ state: { playing: true }, effects: ['play'] });
    expect(run(stopped.state, { kind: 'play' }, parked({ atLast: true }))).toMatchObject({ state: { playing: true }, effects: ['play'] });
  });
  it('Rewind para no 1; Step anda um quadro e para; na ponta parado não faz nada, tocando só para', () => {
    expect(run(s0, { kind: 'rewind' })).toMatchObject({ state: { playing: false }, effects: ['rewind'] });
    expect(run(s0, { kind: 'stepForward' })).toMatchObject({ state: { playing: false }, effects: ['forward'] });
    expect(run(s0, { kind: 'stepBackward' })).toMatchObject({ state: { playing: false }, effects: ['back'] });
    const stopped = { ...s0, playing: false };
    expect(run(stopped, { kind: 'stepForward' }, parked({ atLast: true }))).toEqual({ state: stopped, effects: [] });
    expect(run(stopped, { kind: 'stepBackward' }, parked({ atFirst: true }))).toEqual({ state: stopped, effects: [] });
    expect(run(s0, { kind: 'stepForward' }, { ...mid, atLast: true })).toMatchObject({ state: { playing: false }, effects: ['stop'] });
    expect(run(s0, { kind: 'stepBackward' }, { ...mid, atFirst: true })).toMatchObject({ state: { playing: false }, effects: ['stop'] });
  });
  it('filme de um quadro: nenhum comando de Control muda nada', () => {
    const one = initialTestMovieState(1, '100%');
    for (const kind of ['play', 'rewind', 'stepForward', 'stepBackward'] as const) expect(run(one, { kind })).toEqual({ state: one, effects: [] });
  });
});

describe('observeMovie', () => {
  const s0 = initialTestMovieState(10, '100%');
  it('sem Loop, tocando e no último → stop', () => {
    const noLoop = { ...s0, loop: false };
    expect(observeMovie(noLoop, { ...mid, atLast: true })).toMatchObject({ state: { playing: false }, effects: ['stop'] });
    expect(observeMovie(noLoop, mid)).toEqual({ state: noLoop, effects: [] });
    expect(observeMovie(s0, { ...mid, atLast: true })).toEqual({ state: s0, effects: [] });
  });
  it('sem Loop, o player que recomeçou sozinho no 1 → end (para e volta ao último); com Loop, nada', () => {
    const noLoop = { ...s0, loop: false };
    expect(observeMovie(noLoop, { ...mid, atFirst: true, wrapped: true })).toMatchObject({ state: { playing: false }, effects: ['end'] });
    expect(observeMovie(s0, { ...mid, atFirst: true, wrapped: true })).toEqual({ state: s0, effects: [] });
  });
  it('acerta playing com o player; um quadro nunca toca', () => {
    expect(observeMovie(s0, parked({})).state.playing).toBe(false);
    expect(observeMovie(initialTestMovieState(1, '100%'), mid).state.playing).toBe(false);
  });
});

describe('movieElementBox e testMovieCommandOf', () => {
  const doc = { width: 550, height: 400 };
  const s = initialTestMovieState(10, '100%');
  it('zoom 1: encaixado e centrado na área (Show All)', () => {
    expect(movieElementBox(s, doc, doc)).toEqual({ left: 0, top: 0, width: 550, height: 400 });
    expect(movieElementBox(s, doc, { width: 800, height: 400 })).toEqual({ left: 125, top: 0, width: 550, height: 400 });
    expect(movieElementBox(s, doc, { width: 1100, height: 1000 })).toEqual({ left: 0, top: 100, width: 1100, height: 800 });
  });
  it('zoom > 1: em (0, 0), só o lado menor do documento vai a x zoom (No border, a escala sai dele)', () => {
    expect(movieElementBox({ ...s, zoom: 20 }, doc, doc)).toEqual({ left: 0, top: 0, width: 550, height: 8000 });
    expect(movieElementBox({ ...s, zoom: 16 }, doc, doc)).toEqual({ left: 0, top: 0, width: 550, height: 6400 });
    // Área maior que o filme ampliado (aba): a largura para no documento x zoom.
    expect(movieElementBox({ ...s, zoom: 4 }, doc, { width: 3000, height: 2000 })).toEqual({ left: 0, top: 0, width: 2200, height: 1600 });
    // Documento em pé: a largura dá a escala.
    expect(movieElementBox({ ...s, zoom: 20 }, { width: 400, height: 550 }, { width: 400, height: 550 })).toEqual({ left: 0, top: 0, width: 8000, height: 550 });
  });
  it('a escala No border do elemento é sempre o zoom', () => {
    for (const zoom of [2, 4, 8, 16, 20]) {
      for (const area of [doc, { width: 300, height: 900 }, { width: 5000, height: 200 }]) {
        const box = movieElementBox({ ...s, zoom }, doc, area);
        expect(Math.max(box.width / doc.width, box.height / doc.height)).toBe(zoom);
        expect(box.width).toBeGreaterThanOrEqual(Math.min(area.width, doc.width * zoom));
        expect(box.height).toBeGreaterThanOrEqual(Math.min(area.height, doc.height * zoom));
      }
    }
  });
  it('testMovieCommandOf mapeia os ids do catálogo', () => {
    expect(testMovieCommandOf('Test Movie > View > Zoom In')).toEqual({ kind: 'zoomIn' });
    expect(testMovieCommandOf('Test Movie > View > Magnification > Show All')).toEqual({ kind: 'magnification', item: 'showAll' });
    expect(testMovieCommandOf('Test Movie > View > Magnification > 800%')).toEqual({ kind: 'magnification', item: '800%' });
    expect(testMovieCommandOf('Test Movie > View > Quality > Medium')).toEqual({ kind: 'quality', quality: 'medium' });
    expect(testMovieCommandOf('Test Movie > Control > Step Backward One Frame')).toEqual({ kind: 'stepBackward' });
    expect(testMovieCommandOf('Test Movie > File > Close')).toBeNull();
    expect(testMovieCommandOf('File > Exit')).toBeNull();
  });
});

describe('testMovieMenus', () => {
  const find = (menus: ReturnType<typeof testMovieMenus>, id: string) => {
    const walk = (items: readonly import('./testMovieControl').TestMovieMenuItem[]): import('./testMovieControl').TestMovieMenuItem | undefined => {
      for (const it of items) {
        if (it.kind !== 'item') continue;
        if (it.id === id) return it;
        const inner = it.submenu ? walk(it.submenu) : undefined;
        if (inner) return inner;
      }
      return undefined;
    };
    for (const m of menus) {
      const hit = walk(m.items);
      if (hit) return hit;
    }
    return undefined;
  };
  it('antes do filme carregar tudo fica cinza menos o Close', () => {
    const menus = testMovieMenus(null, FACTORY_SHORTCUT_SET);
    expect(menus.map((m) => m.label)).toEqual(['File', 'View', 'Control']);
    expect(find(menus, 'close')).toMatchObject({ enabled: true });
    expect(find(menus, 'zoomIn')).toMatchObject({ enabled: false });
    expect(find(menus, 'play')).toMatchObject({ enabled: false });
  });
  it('o primeiro item do Control é Stop tocando e Play parado', () => {
    const s = initialTestMovieState(10, '100%');
    expect(find(testMovieMenus(s, FACTORY_SHORTCUT_SET), 'play')).toMatchObject({ label: '&Stop', accelerator: 'Enter', enabled: true });
    expect(find(testMovieMenus({ ...s, playing: false }, FACTORY_SHORTCUT_SET), 'play')).toMatchObject({ label: '&Play' });
  });
  it('as teclas vêm do conjunto atual', () => {
    const s = initialTestMovieState(10, '100%');
    expect(find(testMovieMenus(s, FACTORY_SHORTCUT_SET), 'zoomIn')).toMatchObject({ accelerator: 'Ctrl+=' });
  });
});

describe('Test Movie com texto', () => {
  it('testMovieKeyRoute: com um campo com o foco, Enter, vírgula e ponto vão para o filme; Ctrl+W, Ctrl+Q e as teclas com Ctrl seguem do Test Movie', () => {
    for (const key of ['Enter', ',', '.', 'a']) expect(testMovieKeyRoute(key, true)).toBe('movie');
    for (const key of ['Ctrl+W', 'Ctrl+Q', 'Ctrl+=', 'Ctrl+Alt+X', 'Alt+Enter']) expect(testMovieKeyRoute(key, true)).toBe('shortcut');
    for (const key of ['Enter', ',', '.']) expect(testMovieKeyRoute(key, false)).toBe('shortcut');
  });

  it('movieLinkHref: http, https e mailto abrem; javascript:, file:, relativo e vazio não', () => {
    expect(movieLinkHref('http://127.0.0.1:8765/s-none')).toBe('http://127.0.0.1:8765/s-none');
    expect(movieLinkHref('https://exemplo.com/x')).toBe('https://exemplo.com/x');
    expect(movieLinkHref('mailto:a@b.c')).toBe('mailto:a@b.c');
    for (const bad of ['javascript:alert(1)', 'file:///C:/x', '/relativo', 'x.html', '', '   ', 'data:text/html,hi']) expect(movieLinkHref(bad), bad).toBeNull();
  });

  const face = (family: string, bold = false, italic = false): FontFaceInfo => ({ file: `${family}${bold ? 'b' : ''}${italic ? 'i' : ''}.ttf`, index: 0, family, style: 'Regular', postScript: family, fullName: family, bold, italic, outlines: 'truetype' });
  const catalog = [face('Arial'), face('Arial', true), face('Times New Roman'), face('Courier New'), face('Verdana')];
  const fontDef = (name: string, over: Partial<SwfFontDef> = {}): SwfFontDef => ({ kind: 'font', name, bold: false, italic: false, smallText: false, language: 1, glyphs: [], layout: null, zones: [], copyright: null, ...over });
  const movieWith = (...fonts: SwfFontDef[]): SwfMovie => ({ width: 1, height: 1, frameRate: 12, background: '#ffffff', scenes: [], frames: [], definitions: new Map(fonts.map((f, i) => [`f${i}`, f])) });

  it('testMovieDeviceFaces: _sans, _serif, _typewriter e a Arial do Use device fonts achadas no catálogo', () => {
    const movie = movieWith(fontDef('_sans'), fontDef('_serif'), fontDef('_typewriter'), fontDef('Arial', { bold: true }), fontDef('Arial', { glyphs: [{ code: 65, contours: [], advance: 0 }] }));
    expect(testMovieDeviceFaces(movie, catalog).map((f) => `${f.family}${f.bold ? ' bold' : ''}`).sort()).toEqual(['Arial', 'Arial bold', 'Courier New', 'Times New Roman']);
  });

  it('testMovieDeviceFaces: a fonte com glifos de um campo sem contornos também entra (o Input do x-input mostra o texto com a Arial do sistema)', () => {
    const edit = (font: string, useOutlines: boolean): SwfDefinition => ({ kind: 'editText', font, useOutlines } as unknown as SwfDefinition);
    const glyph = { code: 65, contours: [], advance: 0 };
    const fonts = [fontDef('Verdana', { glyphs: [glyph] }), fontDef('Arial', { bold: true, glyphs: [glyph] })];
    const movie = (outlines: boolean): SwfMovie => ({ ...movieWith(...fonts), definitions: new Map<string, SwfDefinition>([['f0', fonts[0]!], ['f1', fonts[1]!], ['e0', edit('f0', outlines)]]) });
    expect(testMovieDeviceFaces(movie(false), catalog).map((f) => f.family)).toEqual(['Verdana']);
    expect(testMovieDeviceFaces(movie(true), catalog)).toEqual([]);
  });

  it('ruffleDefaultFonts pelas listas de DEVICE_FONTS', () => {
    expect(ruffleDefaultFonts(catalog)).toEqual({ sans: ['Arial'], serif: ['Times New Roman'], typewriter: ['Courier New'] });
    expect(ruffleDefaultFonts([])).toEqual({ sans: [], serif: [], typewriter: [] });
  });
});

describe('opções do player', () => {
  it('TEST_MOVIE_PLAYER_OPTIONS tem os valores de antes', () => {
    expect(TEST_MOVIE_PLAYER_OPTIONS).toEqual({
      autoplay: 'on',
      unmuteOverlay: 'hidden',
      splashScreen: false,
      contextMenu: 'on',
      letterbox: 'off',
      scale: 'noBorder',
      forceScale: true,
      salign: 'TL',
      forceAlign: true,
      quality: 'high',
      allowNetworking: 'all',
      openUrlMode: 'allow',
      allowScriptAccess: true,
      warnOnUnsupportedContent: false,
      showSwfDownload: false,
    });
  });
});

describe('as teclas da janela da apresentação', () => {
  const factory = testMovieKeys(FACTORY_SHORTCUT_SET);

  it('a janela da apresentação: Close e Exit pelo conjunto de atalhos, Ctrl+F a tela cheia e o resto fica com a página', () => {
    expect(SLIDES_WINDOW_KEYS).toEqual({ 'Ctrl+F': 'fullscreen' });
    expect(slidesWindowKey('Ctrl+W', factory)).toBe('close');
    expect(slidesWindowKey('Ctrl+Q', factory)).toBe('exit');
    expect(slidesWindowKey('Ctrl+F', factory)).toBe('fullscreen');
    // O resto é da página: as teclas dos slides, o F sozinho (tela cheia da página), as dos menus do Test Movie (a janela não tem menu) e o que não tem nome.
    for (const name of ['Right', 'Left', 'Spacebar', 'Home', 'End', 'F', 'Enter', 'Ctrl+Enter', 'Ctrl+=', 'Ctrl+Shift+F', 'Shift+F', 'Ctrl+B', 'Page Down']) expect(slidesWindowKey(name, factory), name).toBeNull();
    expect(slidesWindowKey(null, factory)).toBeNull();
    // Com o Close trocado no conjunto (Edit > Keyboard Shortcuts): vale a tecla nova e a de fábrica deixa de fechar.
    const moved = testMovieKeys(assignKey({ ...FACTORY_SHORTCUT_SET, name: 'Meu conjunto' }, 'Test Movie > File > Close', 0, 'Ctrl+Alt+X', false));
    expect(moved.close).toContain('Ctrl+Alt+X');
    expect(slidesWindowKey('Ctrl+Alt+X', moved)).toBe('close');
    expect(slidesWindowKey('Ctrl+W', moved)).toBeNull();
    // O Exit do programa também vem do conjunto; o Close vence o Ctrl+F se o conjunto o der a ele.
    expect(slidesWindowKey('Ctrl+F', { close: ['Ctrl+F'], exit: [] })).toBe('close');
    expect(slidesWindowKey('Ctrl+F', { close: [], exit: ['Ctrl+F'] })).toBe('exit');
  });
});
