// Janela do Test Movie: a regra dos menus View e Control agindo no filme. Puro: a página do filme só executa os
// `PlayerEffect` no Ruffle (movieDriver.ts) e o main só traduz o menu descrito aqui para o Electron.

import { shortcutText, type ShortcutSet, type TestMovieKeys } from './shortcuts';
import type { SwfMovie } from './swfMovie';
import { DEVICE_FONTS, faceInFamily } from './text/fonts';
import type { FontFaceInfo } from './text/sfnt';

export type MovieQuality = 'low' | 'medium' | 'high';
/** Os itens da Magnification, na ordem do original. Só '100%' e 'showAll' ficam habilitados. */
export type MagnificationItem = '25%' | '50%' | '100%' | '200%' | '400%' | '800%' | 'showFrame' | 'showAll';
export type MagnificationMark = '100%' | 'showAll';

/** Zoom In para em 20. */
export const TEST_MOVIE_ZOOM_MAX = 20;

/**
 * As opções fixas do player na página do Test Movie (a página junta data, backgroundColor, fontSources e defaultFonts). contextMenu 'on' só para o driver chegar
 * aos itens embutidos da timeline; o botão direito de verdade é engolido pela página. allowNetworking/openUrlMode/allowScriptAccess: o clique num link precisa navegar (o main o
 * intercepta e entrega ao navegador padrão) e sem allowScriptAccess o Ruffle não navega links sem target ou _self. No border em cima à esquerda: o zoom vem do tamanho do elemento.
 */
export const TEST_MOVIE_PLAYER_OPTIONS = {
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
} as const;

export interface TestMovieState {
  /** Quadros do filme (a página lê do player depois de carregar). */
  readonly frames: number;
  /** 1..20; o filme desenhado em documento × zoom a partir do canto de cima à esquerda. */
  readonly zoom: number;
  /** O item marcado na Magnification; null com zoom ≠ 1. */
  readonly mark: MagnificationMark | null;
  /** A última escolhida entre 100% e Show All: o main a guarda e a passa ao próximo Test Movie da sessão. */
  readonly remembered: MagnificationMark;
  readonly quality: MovieQuality;
  /** A timeline principal do filme tocando (o item é Stop) ou parada (Play). */
  readonly playing: boolean;
  readonly loop: boolean;
}

export type TestMovieCommand =
  | { readonly kind: 'zoomIn' }
  | { readonly kind: 'zoomOut' }
  | { readonly kind: 'magnification'; readonly item: MagnificationItem }
  | { readonly kind: 'quality'; readonly quality: MovieQuality }
  | { readonly kind: 'play' }
  | { readonly kind: 'rewind' }
  | { readonly kind: 'loop' }
  | { readonly kind: 'stepForward' }
  | { readonly kind: 'stepBackward' };

/** Onde o filme está, lido do player no momento do comando ou a cada quadro desenhado. */
export interface MoviePosition {
  readonly playing: boolean;
  readonly atFirst: boolean;
  /** No último quadro, quando o player sabe (o Ruffle não diz tocando: aí vale `wrapped`). */
  readonly atLast: boolean;
  /** Tocando, o player passou do último quadro ao 1 sozinho desde a leitura anterior. */
  readonly wrapped: boolean;
}

/**
 * O que a página pede ao player. 'forward'/'back' andam um quadro e param; 'rewind' vai ao 1 e para; 'end' para e volta ao último quadro (o player que
 * recomeçou sozinho sem Loop).
 */
export type PlayerEffect = 'play' | 'stop' | 'rewind' | 'forward' | 'back' | 'end' | { readonly quality: MovieQuality };

export interface TestMovieStep {
  readonly state: TestMovieState;
  readonly effects: readonly PlayerEffect[];
}

/** Test Movie novo: zoom 1, a marca lembrada, High, Loop, tocando se tem mais de um quadro (control.openPlaying). */
export function initialTestMovieState(frames: number, remembered: MagnificationMark): TestMovieState {
  return { frames, zoom: 1, mark: remembered, remembered, quality: 'high', playing: frames > 1, loop: true };
}

export function testMovieZoomIn(zoom: number): number {
  return Math.min(TEST_MOVIE_ZOOM_MAX, zoom * 2);
}

export function testMovieZoomOut(zoom: number): number {
  return Math.max(1, zoom / 2);
}

/** O estado com os campos trocados; o mesmo objeto quando nada muda. */
function patched(state: TestMovieState, patch: Partial<TestMovieState>): TestMovieState {
  const keys = Object.keys(patch) as (keyof TestMovieState)[];
  return keys.every((k) => state[k] === patch[k]) ? state : { ...state, ...patch };
}

const nothing = (state: TestMovieState): TestMovieStep => ({ state, effects: [] });

/**
 * O comando contra o estado e a posição do filme. Comando sem efeito (Zoom Out a 1, item cinza da Magnification, Play sem Loop no último, qualquer comando de
 * Control num filme de um quadro, Step na ponta parado) devolve o mesmo `state` e [].
 */
export function applyTestMovieCommand(state: TestMovieState, cmd: TestMovieCommand, at: MoviePosition): TestMovieStep {
  switch (cmd.kind) {
    case 'zoomIn':
      return nothing(patched(state, { zoom: testMovieZoomIn(state.zoom), mark: null }));
    case 'zoomOut': {
      if (state.zoom <= 1) return nothing(state);
      const zoom = testMovieZoomOut(state.zoom);
      // Como no original, o Zoom Out que volta a 1 marca Show All.
      return nothing(patched(state, zoom === 1 ? { zoom, mark: 'showAll' } : { zoom }));
    }
    case 'magnification':
      if (cmd.item !== '100%' && cmd.item !== 'showAll') return nothing(state);
      return nothing(patched(state, { zoom: 1, mark: cmd.item, remembered: cmd.item }));
    case 'quality':
      if (cmd.quality === state.quality) return nothing(state);
      return { state: patched(state, { quality: cmd.quality }), effects: [{ quality: cmd.quality }] };
    case 'loop':
      return nothing(patched(state, { loop: !state.loop }));
    case 'play':
      if (state.frames <= 1) return nothing(state);
      if (state.playing) return { state: patched(state, { playing: false }), effects: ['stop'] };
      if (!state.loop && at.atLast) return nothing(state);
      return { state: patched(state, { playing: true }), effects: ['play'] };
    case 'rewind':
      if (state.frames <= 1) return nothing(state);
      return { state: patched(state, { playing: false }), effects: ['rewind'] };
    case 'stepForward':
    case 'stepBackward': {
      if (state.frames <= 1) return nothing(state);
      const forward = cmd.kind === 'stepForward';
      const edge = forward ? at.atLast : at.atFirst;
      const next = patched(state, { playing: false });
      // Na ponta o filme não anda (com Loop ou sem); tocando, só para.
      if (edge) return { state: next, effects: state.playing ? ['stop'] : [] };
      return { state: next, effects: [forward ? 'forward' : 'back'] };
    }
  }
}

/**
 * A cada quadro desenhado: sem Loop, tocando e no último → 'stop' (o item vira Play); se o player já recomeçou sozinho no 1, 'end' (o original para no último).
 * Também acerta `playing` com o player (filme de um quadro nunca toca).
 */
export function observeMovie(state: TestMovieState, at: MoviePosition): TestMovieStep {
  if (state.frames <= 1) return nothing(patched(state, { playing: false }));
  if (!state.loop && at.playing && at.atLast) return { state: patched(state, { playing: false }), effects: ['stop'] };
  if (!state.loop && at.playing && at.wrapped) return { state: patched(state, { playing: false }), effects: ['end'] };
  return nothing(patched(state, { playing: at.playing }));
}

/** Um item do menu da janela como dado (o main só o traduz para o Electron). */
export type TestMovieMenuItem =
  | { readonly kind: 'separator' }
  | {
      readonly kind: 'item';
      /** Com '&' do mnemônico, como o original (.txt). */
      readonly label: string;
      /** O nome da tecla para mostrar (o main registra com registerAccelerator: false). */
      readonly accelerator?: string;
      readonly enabled: boolean;
      readonly checked?: boolean;
      readonly command?: TestMovieCommand | { readonly kind: 'close' };
      readonly submenu?: readonly TestMovieMenuItem[];
      /** Estável para o e2e: 'zoomIn', 'magnification:100%', 'quality:low', 'play', 'loop', … */
      readonly id: string;
    };
export interface TestMovieMenu {
  readonly label: string;
  readonly items: readonly TestMovieMenuItem[];
}

const SEP: TestMovieMenuItem = { kind: 'separator' };

const MAGNIFICATION: readonly { readonly item: MagnificationItem; readonly label: string; readonly shortcut: string; readonly separatorBefore?: true }[] = [
  { item: '25%', label: '&25%', shortcut: 'View > Magnification > 25%' },
  { item: '50%', label: '&50%', shortcut: 'View > Magnification > 50%' },
  { item: '100%', label: '&100%', shortcut: 'View > Magnification > 100%' },
  { item: '200%', label: '&200%', shortcut: 'View > Magnification > 200%' },
  { item: '400%', label: '&400%', shortcut: 'View > Magnification > 400%' },
  { item: '800%', label: '&800%', shortcut: 'View > Magnification > 800%' },
  { item: 'showFrame', label: 'Show &Frame', shortcut: 'View > Magnification > Show Frame', separatorBefore: true },
  { item: 'showAll', label: 'Show &All', shortcut: 'View > Magnification > Show All' },
];

const QUALITIES: readonly { readonly quality: MovieQuality; readonly label: string }[] = [
  { quality: 'low', label: 'Low' },
  { quality: 'medium', label: 'Medium' },
  { quality: 'high', label: 'High' },
];

/** */
function inert(id: string, label: string, accelerator?: string, checked?: boolean): TestMovieMenuItem {
  return { kind: 'item', id, label, enabled: false, ...(accelerator ? { accelerator } : {}), ...(checked ? { checked } : {}) };
}

/**
 * `state` null = antes do filme carregar: tudo cinza
 * menos o Close.
 */
export function testMovieMenus(state: TestMovieState | null, keys: ShortcutSet): readonly TestMovieMenu[] {
  const key = (path: string) => shortcutText(keys, `Test Movie > ${path}`);
  const live = state !== null;
  const entry = (id: string, label: string, path: string | null, enabled: boolean, command: TestMovieCommand, checked?: boolean): TestMovieMenuItem => {
    const accelerator = path ? key(path) : undefined;
    return { kind: 'item', id, label, enabled, command, ...(accelerator ? { accelerator } : {}), ...(checked === undefined ? {} : { checked }) };
  };
  const closeKey = key('File > Close');
  const file: TestMovieMenu = {
    label: 'File',
    items: [{ kind: 'item', id: 'close', label: '&Close', enabled: true, command: { kind: 'close' }, ...(closeKey ? { accelerator: closeKey } : {}) }],
  };
  const magnification: TestMovieMenuItem[] = [];
  for (const m of MAGNIFICATION) {
    if (m.separatorBefore) magnification.push(SEP);
    const enabled = live && (m.item === '100%' || m.item === 'showAll');
    magnification.push(entry(`magnification:${m.item}`, m.label, m.shortcut, enabled, { kind: 'magnification', item: m.item }, live && state.mark === m.item));
  }
  const quality = QUALITIES.map((q) => entry(`quality:${q.quality}`, q.label, null, live, { kind: 'quality', quality: q.quality }, live && state.quality === q.quality));
  const view: TestMovieMenu = {
    label: 'View',
    items: [
      entry('zoomIn', 'Zoom In', 'View > Zoom In', live, { kind: 'zoomIn' }),
      entry('zoomOut', 'Zoom Out', 'View > Zoom Out', live && state.zoom > 1, { kind: 'zoomOut' }),
      { kind: 'item', id: 'magnification', label: 'Magnification', enabled: live, submenu: magnification },
      SEP,
      inert('bandwidthProfiler', '&Bandwidth Profiler', 'Ctrl+B'),
      inert('streamingGraph', '&Streaming Graph', 'Ctrl+G', true),
      inert('frameByFrameGraph', '&Frame By Frame Graph', 'Ctrl+F'),
      SEP,
      inert('simulateDownload', '&Simulate Download', 'Ctrl+Enter'),
      inert('downloadSettings', '&Download Settings'),
      SEP,
      { kind: 'item', id: 'quality', label: 'Quality', enabled: live, submenu: quality },
      SEP,
      inert('showRedrawRegions', 'Show &Redraw Regions', 'Ctrl+E'),
    ],
  };
  const control: TestMovieMenu = {
    label: 'Control',
    items: [
      entry('play', live && state.playing ? '&Stop' : '&Play', 'Control > Play', live, { kind: 'play' }),
      entry('rewind', '&Rewind', 'Control > Rewind', live, { kind: 'rewind' }),
      SEP,
      entry('loop', '&Loop', 'Control > Loop', live, { kind: 'loop' }, state?.loop ?? true),
      SEP,
      entry('stepForward', 'Step &Forward One Frame', 'Control > Step Forward One Frame', live, { kind: 'stepForward' }),
      entry('stepBackward', 'Step &Backward One Frame', 'Control > Step Backward One Frame', live, { kind: 'stepBackward' }),
      SEP,
      inert('disableKeyboardShortcuts', 'Disable Keyboard Shortcuts'),
    ],
  };
  return [file, view, control];
}

const MAGNIFICATION_ITEMS: Readonly<Record<string, MagnificationItem>> = {
  '25%': '25%', '50%': '50%', '100%': '100%', '200%': '200%', '400%': '400%', '800%': '800%', 'Show Frame': 'showFrame', 'Show All': 'showAll',
};

/** O comando do Test Movie de um id do catálogo ('Test Movie > View > Magnification > 100%'); null para o Close e ids de fora. */
export function testMovieCommandOf(shortcutId: string): TestMovieCommand | null {
  const prefix = 'Test Movie > ';
  if (!shortcutId.startsWith(prefix)) return null;
  const path = shortcutId.slice(prefix.length);
  switch (path) {
    case 'View > Zoom In': return { kind: 'zoomIn' };
    case 'View > Zoom Out': return { kind: 'zoomOut' };
    case 'View > Quality > Low': return { kind: 'quality', quality: 'low' };
    case 'View > Quality > Medium': return { kind: 'quality', quality: 'medium' };
    case 'View > Quality > High': return { kind: 'quality', quality: 'high' };
    case 'Control > Play': return { kind: 'play' };
    case 'Control > Rewind': return { kind: 'rewind' };
    case 'Control > Loop': return { kind: 'loop' };
    case 'Control > Step Forward One Frame': return { kind: 'stepForward' };
    case 'Control > Step Backward One Frame': return { kind: 'stepBackward' };
  }
  const mag = /^View > Magnification > (.+)$/.exec(path);
  const item = mag ? MAGNIFICATION_ITEMS[mag[1]!] : undefined;
  return item ? { kind: 'magnification', item } : null;
}

/**
 * A tecla do Test Movie: 'shortcut' = comando do Test Movie (a página a engole); 'movie' = vai para o player. Com um campo de texto do filme com o foco, a tecla sem
 * Ctrl e sem Alt vai para o filme (o Enter do Multiline, a vírgula e o ponto digitados); Ctrl+W, Ctrl+Q e as teclas com Ctrl seguem sendo do Test Movie.
 */
export function testMovieKeyRoute(name: string, textFocused: boolean): 'shortcut' | 'movie' {
  if (!textFocused) return 'shortcut';
  return name.split('+').some((part) => part === 'Ctrl' || part === 'Alt' || part === 'Cmd') ? 'shortcut' : 'movie';
}

export type SlidesWindowAction = 'close' | 'exit' | 'fullscreen';

/**
 * As teclas que a janela da apresentação trata antes da página, além das de Close e Exit do conjunto de atalhos: a tela cheia. O Ctrl+F não entra nas teclas da página (num navegador ele é
 * o Find); o F sozinho, sim, e a página o trata. A janela não tem menu, então as teclas de View e Control do Test Movie não valem nela.
 */
export const SLIDES_WINDOW_KEYS: Readonly<Record<string, 'fullscreen'>> = { 'Ctrl+F': 'fullscreen' };

/**
 * A tecla (keyName) na janela da apresentação: o Close e o Exit pelo conjunto de atalhos (TestMovieKeys), depois SLIDES_WINDOW_KEYS; o resto é da página (null). O Close e o Exit vencem a
 * tabela se o conjunto os der à mesma tecla.
 */
export function slidesWindowKey(name: string | null, keys: Pick<TestMovieKeys, 'close' | 'exit'>): SlidesWindowAction | null {
  if (name === null) return null;
  if (keys.close.includes(name)) return 'close';
  if (keys.exit.includes(name)) return 'exit';
  return SLIDES_WINDOW_KEYS[name] ?? null;
}

/** O endereço que o clique num link do filme entrega ao navegador do sistema: http, https e mailto absolutos; o resto (javascript:, file:, relativo, vazio) = null. */
export function movieLinkHref(url: string): string | null {
  const text = url.trim();
  if (text === '') return null;
  try {
    const parsed = new URL(text);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.hostname === '' ? null : parsed.href;
    if (parsed.protocol === 'mailto:') return parsed.pathname === '' ? null : text;
  } catch {
    // endereço relativo ou ilegível
  }
  return null;
}

/** As famílias que o Ruffle recebe para cada fonte de dispositivo: a primeira de cada lista de DEVICE_FONTS que o catálogo tem, e as outras de reserva. */
export function ruffleDefaultFonts(catalog: readonly FontFaceInfo[]): { readonly sans: readonly string[]; readonly serif: readonly string[]; readonly typewriter: readonly string[] } {
  const have = (list: readonly string[]): readonly string[] => list.filter((family) => catalog.some((f) => faceInFamily(f, family)));
  return { sans: have(DEVICE_FONTS._sans), serif: have(DEVICE_FONTS._serif), typewriter: have(DEVICE_FONTS._typewriter) };
}

/** As faces que o Ruffle precisa para as fontes de dispositivo do filme (as SwfFontDef sem glifos): `_sans`/`_serif`/`_typewriter` pelas listas de DEVICE_FONTS e as famílias nomeadas, com negrito e itálico, achadas no catálogo. */
export function testMovieDeviceFaces(movie: SwfMovie, catalog: readonly FontFaceInfo[]): readonly FontFaceInfo[] {
  const out = new Map<string, FontFaceInfo>();
  const add = (families: readonly string[], bold: boolean, italic: boolean): void => {
    for (const family of families) {
      const faces = catalog.filter((f) => faceInFamily(f, family));
      const hit = faces.find((f) => f.bold === bold && f.italic === italic) ?? faces.find((f) => !f.bold && !f.italic) ?? faces[0];
      if (hit) {
        out.set(`${hit.file}#${hit.index}`, hit);
        return;
      }
    }
  };
  // Um campo Dynamic/Input sem contornos (useOutlines falso) é desenhado pelo Player com a fonte do sistema, mesmo que a SwfFontDef traga glifos (os do texto estático
  // que usa a mesma fonte): o Ruffle também precisa da face.
  const deviceDrawn = new Set<string>();
  for (const def of movie.definitions.values()) if (def.kind === 'editText' && !def.useOutlines) deviceDrawn.add(def.font);
  for (const [key, def] of movie.definitions) {
    if (def.kind !== 'font' || (def.glyphs.length > 0 && !deviceDrawn.has(key))) continue;
    const named = def.name in DEVICE_FONTS ? DEVICE_FONTS[def.name as keyof typeof DEVICE_FONTS] : [def.name];
    add(named, def.bold, def.italic);
  }
  return [...out.values()];
}

export interface MovieSize {
  readonly width: number;
  readonly height: number;
}
/** A caixa CSS do elemento do player na área do filme. */
export interface MovieBox extends MovieSize {
  readonly left: number;
  readonly top: number;
}

/**
 * Onde fica o elemento do player. O player desenha em "No border" alinhado em cima à esquerda (escala = a maior entre largura/documento e altura/documento,
 * o canto (0, 0) do filme no canto do elemento): um elemento de documento × zoom inteiro (11000 × 8000 a 20×) passa do que a GPU aloca, e assim só o lado
 * menor do documento vai a × zoom, o outro fica do tamanho da área.
 * Zoom 1: encaixado e centrado na área (Show All; com a área do tamanho do documento, a área inteira). Zoom > 1: em (0, 0), o filme × zoom a partir do
 * canto de cima à esquerda.
 */
export function movieElementBox(state: TestMovieState, doc: MovieSize, area: MovieSize): MovieBox {
  const z = state.zoom;
  if (z === 1) {
    const s = Math.min(area.width / doc.width, area.height / doc.height);
    const width = doc.width * s;
    const height = doc.height * s;
    return { left: (area.width - width) / 2, top: (area.height - height) / 2, width, height };
  }
  // O lado que dá a escala vai inteiro; o outro só até onde a área mostra (nunca além do documento × zoom, senão a escala passaria do zoom).
  if (doc.height <= doc.width) return { left: 0, top: 0, width: Math.min(area.width, doc.width * z), height: doc.height * z };
  return { left: 0, top: 0, width: doc.width * z, height: Math.min(area.height, doc.height * z) };
}
