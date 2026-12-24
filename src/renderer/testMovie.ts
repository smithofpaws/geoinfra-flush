// A página da janela do Test Movie: o Ruffle tocando os bytes que o main recebeu do gesto Control > Test Movie, ajustado à janela (Show all),
// sem tela de abertura, botão de som nem rede. Avisa o main depois do primeiro quadro desenhado (os roteiros e2e capturam a página nesse ponto).
// Close (Ctrl+W) fecha a janela e volta ao documento; Exit (Ctrl+Q) pede o Exit do programa, sem repetir com a tecla segurada. As teclas são as do conjunto
// escolhido em Edit > Keyboard Shortcuts, que o main manda junto com o filme.
// Os menus View e Control agem no filme. A regra é do core (testMovieControl.ts); a página liga o teclado e o menu do main ao core e executa os efeitos no
// player pelo movieDriver. Depois de cada comando manda o estado ao main, que reconstrói o menu da janela.

import { keyName } from '../core/shortcuts';
import {
  applyTestMovieCommand,
  initialTestMovieState,
  TEST_MOVIE_PLAYER_OPTIONS,
  movieElementBox,
  observeMovie,
  testMovieCommandOf,
  type MagnificationMark,
  type MovieBox,
  type TestMovieCommand,
  type TestMovieState,
  type TestMovieStep,
} from '../core/testMovieControl';
import { movieOutcome, ruffleDriver, swallowRealContextMenu, type MovieDriver } from './movieDriver';
import { testMovieKeyRoute } from '../core/testMovieControl';
import { installTestMovieSoundProbe } from './testMovieSoundProbe';

interface RufflePlayerElement extends HTMLElement {
  ruffle(): { load(options: Record<string, unknown>): Promise<void> };
}
interface RuffleGlobal {
  newest(): { createPlayer(): RufflePlayerElement };
}

async function start(): Promise<void> {
  const api = window.host;
  // Antes de o filme chegar valem as teclas de fábrica (Ctrl+W e Ctrl+Q).
  let keys: { close: readonly string[]; exit: readonly string[]; commands: Readonly<Record<string, readonly string[]>> } = { close: ['Ctrl+W'], exit: ['Ctrl+Q'], commands: {} };
  /** Preenchido quando o filme carrega; antes disso os comandos do View e do Control não fazem nada. */
  let dispatch: ((cmd: TestMovieCommand) => void) | null = null;
  /** Um campo de texto do filme tem o foco (o driver diz depois de o filme carregar): a tecla sem Ctrl e sem Alt é do filme. */
  let textFocused: () => boolean = () => false;
  window.addEventListener('keydown', (e) => {
    const name = keyName({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
    if (name === null) return;
    if (testMovieKeyRoute(name, textFocused()) === 'movie') return;
    if (keys.close.includes(name)) {
      e.preventDefault();
      api.closeTestMovie();
    } else if (keys.exit.includes(name)) {
      e.preventDefault();
      if (!e.repeat) api.requestExit();
    } else {
      // Tecla de comando do Test Movie (mesmo a de um item cinza): a página a engole, o menu só mostra o nome (registerAccelerator: false), então nunca age duas vezes.
      const id = Object.keys(keys.commands).find((k) => keys.commands[k]!.includes(name));
      const cmd = id ? testMovieCommandOf(id) : null;
      if (!cmd) return;
      e.preventDefault();
      // O player (foco no canvas) trata as teclas sem Ctrl e não deixa chegar à janela: o comando é do Test Movie, não do filme.
      e.stopPropagation();
      // Enter e Loop não repetem com a tecla segurada.
      if (e.repeat && (cmd.kind === 'play' || cmd.kind === 'loop')) return;
      dispatch?.(cmd);
    }
    // Captura: roda antes do player, que engole Enter e as vírgulas quando o canvas tem o foco.
  }, true);
  const data = await api.testMovieData();
  if (!data) return;
  keys = data.keys;
  // Só do e2e: antes de o player existir, para nenhuma ligação de som escapar.
  if (data.recordSound) installTestMovieSoundProbe();
  const ruffle = (window as unknown as { RufflePlayer: RuffleGlobal }).RufflePlayer.newest();
  const player = ruffle.createPlayer();
  const area = document.getElementById('movie')!;
  // Fora do elemento do player (as margens do Show All numa área de outro formato) vale a cor de fundo do filme.
  area.style.background = data.background;
  const doc = { width: data.width, height: data.height };
  const areaSize = () => ({ width: area.clientWidth, height: area.clientHeight });
  placePlayer(player, movieElementBox(initialTestMovieState(1, 'showAll'), doc, areaSize()));
  area.appendChild(player);
  // As fontes de dispositivo do filme (o Ruffle não tem as do sistema): cada face por um endereço blob.
  const fontUrls = (data.deviceFonts ?? []).map((f) => URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: 'font/ttf' })));
  swallowRealContextMenu();
  // O filme que não carrega (o load rejeita, ou o player mostra o painel de falha): sem driver e sem estado, os comandos do View e do Control ficam inertes.
  // O testMovieReady sai assim mesmo, senão a captura do e2e e o ready do main esperariam para sempre.
  let outcome: 'loaded' | 'failed' = 'loaded';
  try {
    await player.ruffle().load({
      data: data.bytes,
      ...TEST_MOVIE_PLAYER_OPTIONS,
      backgroundColor: data.background,
      ...(fontUrls.length ? { fontSources: fontUrls } : {}),
      ...(data.defaultFonts ? { defaultFonts: data.defaultFonts } : {}),
    });
    outcome = await movieOutcome(player);
  } catch {
    outcome = 'failed';
  }
  if (outcome === 'failed') {
    requestAnimationFrame(() => requestAnimationFrame(() => api.testMovieReady()));
    return;
  }
  const driver: MovieDriver = await ruffleDriver(player);
  textFocused = () => driver.textFocused();
  let state: TestMovieState = initialTestMovieState(driver.frames, data.remembered as MagnificationMark);
  const publish = () => api.testMovieState(state);
  // O Ruffle executa cada efeito de forma assíncrona e ler a posição no meio descartaria o efeito (movieDriver.ts): os comandos entram numa fila, um de cada
  // vez, na ordem das teclas, e o watch não lê enquanto a fila trabalha.
  let queue: Promise<void> = Promise.resolve();
  let pending = 0;
  const enqueue = (job: () => Promise<void>) => {
    pending++;
    queue = queue
      .then(job)
      .catch((err: unknown) => console.error('Test Movie:', err))
      .finally(() => pending--);
  };
  const take = async (step: TestMovieStep) => {
    state = step.state;
    for (const effect of step.effects) await driver.run(effect);
  };
  dispatch = (cmd) =>
    enqueue(async () => {
      await take(applyTestMovieCommand(state, cmd, driver.position()));
      // Os efeitos já rodaram: a posição lida agora é a de depois do comando (sem Loop, o Play que chega ao último quadro para ali).
      await take(observeMovie(state, driver.position()));
      placePlayer(player, movieElementBox(state, doc, areaSize()));
      publish();
    });
  api.onTestMovieCommand((cmd) => dispatch?.(cmd));
  // A área muda com a janela redimensionada ou a aba movida: o elemento acompanha.
  window.addEventListener('resize', () => placePlayer(player, movieElementBox(state, doc, areaSize())));
  // Sem Loop o Ruffle recomeça sozinho no último quadro: a cada quadro desenhado o core confere e manda parar. Não dá para espaçar a leitura: o último quadro
  // fica na tela só 1/fps segundo e passaria despercebido.
  const watch = () => {
    if (pending === 0 && state.playing && !state.loop) {
      const step = observeMovie(state, driver.position());
      if (step.state !== state)
        enqueue(async () => {
          await take(step);
          publish();
        });
    }
    requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);
  publish();
  // Dois quadros de desenho depois de carregar: o primeiro quadro do filme já está na tela.
  requestAnimationFrame(() => requestAnimationFrame(() => api.testMovieReady()));
}

/** Põe o elemento do player na caixa (posição absoluta na área do filme, que recorta o que passa dela). */
function placePlayer(player: HTMLElement, box: MovieBox): void {
  player.style.position = 'absolute';
  player.style.left = `${box.left}px`;
  player.style.top = `${box.top}px`;
  player.style.width = `${box.width}px`;
  player.style.height = `${box.height}px`;
}

void start();
