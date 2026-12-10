// A ponte da janela do Test Movie com o Ruffle. Sem regra: executa os `PlayerEffect` que o core pede (testMovieControl.ts) e lê onde o filme está.
// A API pública do Ruffle só tem resume/suspend (param o player inteiro, não a timeline, e tiram do menu os itens da timeline) e não vai a quadro; o que ele
// tem são os itens embutidos do menu de contexto do player do original para a timeline principal (Play, Rewind, Forward, Back e Quality). O driver abre esse menu
// com um `contextmenu` sintético e lê os itens no shadow DOM. O menu nunca aparece: um estilo no shadow DOM o deixa invisível e sem mouse.
// O Ruffle executa o item clicado de forma assíncrona (o callback devolve uma Promise e só depois ele fecha o menu). Fechar o menu (clear_custom_menu_items)
// ou reabri-lo antes disso descarta o comando: foi o que deixava o Stop sem efeito. Por isso `run` espera o Ruffle fechar o menu, e quem usa o driver não lê
// a posição enquanto um `run` não termina.
// O menu só diz se o filme está no quadro 1 (Rewind e Back cinza); Forward nunca fica cinza, nem no último. O driver guarda o quadro quando sabe qual é
// (Rewind, Step, 'end') para dizer `atLast` parado, e tocando avisa a volta sozinha ao 1 (`wrapped`: a leitura anterior, tocando, não estava no 1).

import type { MoviePosition, PlayerEffect } from '../core/testMovieControl';

export interface MovieDriver {
  /** Quadros do filme (metadata do Ruffle). */
  readonly frames: number;
  /** Lê na hora; não chamar com um `run` em andamento (reabrir o menu descartaria o comando). */
  position(): MoviePosition;
  /** Termina quando o Ruffle já executou o comando. */
  run(effect: PlayerEffect): Promise<void>;
  /** Um campo de texto do filme tem o foco do teclado (o Ruffle põe o campo editável num <input> ou <textarea> dentro do player). */
  textFocused(): boolean;
}

interface MenuItem {
  readonly el: HTMLElement;
  readonly checked: boolean;
  readonly disabled: boolean;
}
/** Os itens embutidos, achados pela posição no menu do Ruffle (o texto segue o idioma do sistema). */
interface BuiltIns {
  readonly play: MenuItem;
  readonly rewind: MenuItem;
  readonly forward: MenuItem;
  readonly back: MenuItem;
  /** Low, Medium e High, nessa ordem. */
  readonly quality: readonly MenuItem[];
}

interface RuffleElement extends HTMLElement {
  metadata?: { numFrames?: number } | null;
}

/** Limite da espera pelo Ruffle (o comando costuma terminar em 1 ou 2 ms); passado, o menu é fechado assim mesmo. */
const COMMAND_TIMEOUT_MS = 1000;

function readItem(li: Element): MenuItem {
  return { el: li as HTMLElement, checked: li.classList.contains('checked'), disabled: li.classList.contains('disabled') };
}

/** Separa a lista do menu em grupos pelos separadores. */
function groupsOf(menu: Element): MenuItem[][] {
  const groups: MenuItem[][] = [[]];
  for (const li of Array.from(menu.children)) {
    if (li.classList.contains('menu-separator')) groups.push([]);
    else if (li.classList.contains('menu-item')) groups[groups.length - 1]!.push(readItem(li));
  }
  return groups.filter((g) => g.length > 0);
}

/**
 * Quality = o grupo de 3 itens com exatamente um marcado; Play, Rewind, Forward e Back = os quatro primeiros itens que sobram (os embutidos vêm antes dos do
 * Ruffle: tela cheia, volume, sobre).
 */
function findBuiltIns(menu: Element): BuiltIns | null {
  const groups = groupsOf(menu);
  const qualityGroup = groups.find((g) => g.length === 3 && g.filter((i) => i.checked).length === 1);
  if (!qualityGroup) return null;
  const rest = groups.filter((g) => g !== qualityGroup).flat();
  const [play, rewind, forward, back] = rest;
  if (!play || !rewind || !forward || !back) return null;
  return { play, rewind, forward, back, quality: qualityGroup };
}

/** Resolve quando o overlay do menu ganha a classe `hidden` (o Ruffle fecha o menu depois de executar o item) ou no limite de tempo. */
function menuClosed(overlay: Element): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      observer.disconnect();
      clearTimeout(timer);
      resolve();
    };
    const observer = new MutationObserver(() => {
      if (overlay.classList.contains('hidden')) done();
    });
    observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    const timer = setTimeout(done, COMMAND_TIMEOUT_MS);
  });
}

/**
 * Liga (uma vez, antes do load) o ouvinte em captura que engole o `contextmenu` de verdade (isTrusted). O filme não tem menu de contexto (como): só o
 * `contextmenu` sintético do driver chega ao Ruffle. Vale também para o filme que falhou, por isso não mora no ruffleDriver.
 */
export function swallowRealContextMenu(): void {
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (!e.isTrusted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}

/**
 * Espera a metadata do filme ('loaded') ou o painel de falha do player (#panic no shadow root: 'failed'), até o limite de 2 s; sem nenhum dos dois, 'loaded'
 * (o comportamento de antes: o driver segue com um quadro).
 */
export async function movieOutcome(player: HTMLElement): Promise<'loaded' | 'failed'> {
  const element = player as RuffleElement;
  for (let i = 0; i < 100; i++) {
    if (element.shadowRoot?.getElementById('panic')) return 'failed';
    if (element.metadata) return 'loaded';
    await new Promise((r) => setTimeout(r, 20));
  }
  return element.shadowRoot?.getElementById('panic') ? 'failed' : 'loaded';
}

export async function ruffleDriver(player: HTMLElement): Promise<MovieDriver> {
  const element = player as RuffleElement;
  // A metadata chega um pouco depois do load.
  for (let i = 0; i < 100 && !element.metadata; i++) await new Promise((r) => setTimeout(r, 20));
  const frames = Math.max(1, Math.round(element.metadata?.numFrames ?? 1));
  const shadow = element.shadowRoot;
  // O menu fica aberto entre o clique e o fim do comando (uma ou duas tarefas): nunca pintado nem no caminho do mouse.
  if (shadow) {
    const hide = document.createElement('style');
    hide.textContent = '#context-menu-overlay { visibility: hidden !important; pointer-events: none !important; }';
    shadow.appendChild(hide);
  }

  /** Abre o menu do Ruffle (ele monta os itens com o estado atual do filme). */
  function openMenu(): BuiltIns | null {
    const menu = shadow?.getElementById('context-menu');
    if (!menu) return null;
    const rect = element.getBoundingClientRect();
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 1, clientY: rect.top + 1 }));
    const items = findBuiltIns(menu);
    if (!items) console.warn('Test Movie: os itens do menu do Ruffle não foram reconhecidos', Array.from(menu.children).map((c) => c.textContent));
    return items;
  }

  function closeMenu(): void {
    // O clique no documento é o que o Ruffle espera para fechar o menu (desfaz também os ouvintes que cada contextmenu deixou).
    document.documentElement.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    shadow?.getElementById('context-menu-overlay')?.classList.add('hidden');
  }

  /** Abre o menu, clica o item que `pick` escolher e espera o Ruffle executá-lo; sem item (ou cinza), só fecha. */
  async function press(pick: (items: BuiltIns) => MenuItem | null): Promise<void> {
    const items = openMenu();
    const item = items ? pick(items) : null;
    const overlay = shadow?.getElementById('context-menu-overlay');
    if (!item || item.disabled || !overlay) {
      closeMenu();
      return;
    }
    const finished = menuClosed(overlay);
    item.el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await finished;
    closeMenu();
  }

  /** O quadro em que o filme está, quando o driver sabe; null tocando ou depois de parar num quadro que ninguém contou. */
  let known: number | null = null;
  /** A leitura anterior, para ver a volta ao 1. */
  let last: { playing: boolean; atFirst: boolean } | null = null;
  const stopIfPlaying = () => press((m) => (m.play.checked ? m.play : null));

  return {
    frames,
    textFocused() {
      // O campo editável do Ruffle é um <input> ou <textarea> dentro do player; com o foco nele a tecla é do filme. Não conferido no Ruffle: o roteiro test-movie-texto decide.
      const active = (shadow?.activeElement ?? document.activeElement) as HTMLElement | null;
      return active !== null && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');
    },
    position() {
      const m = openMenu();
      closeMenu();
      if (!m) return { playing: false, atFirst: true, atLast: true, wrapped: false };
      const playing = m.play.checked;
      const atFirst = m.back.disabled;
      const wrapped = playing && atFirst && !!last && last.playing && !last.atFirst;
      last = { playing, atFirst };
      if (atFirst) known = 1;
      else if (playing) known = null;
      return { playing, atFirst, atLast: !playing && known === frames, wrapped };
    },
    async run(effect) {
      if (typeof effect === 'object') {
        const index = { low: 0, medium: 1, high: 2 }[effect.quality];
        await press((m) => m.quality[index]!);
        return;
      }
      // O item Play alterna: marcado = a timeline principal tocando.
      if (effect === 'play') return press((m) => (m.play.checked ? null : m.play));
      if (effect === 'stop') return stopIfPlaying();
      if (effect === 'end') {
        // O Ruffle recomeçou no 1 (no máximo um quadro adiante): para, volta ao 1 e anda até o último. Não há item que vá direto ao fim.
        await stopIfPlaying();
        for (let i = 0; i < frames; i++) {
          const m = openMenu();
          closeMenu();
          if (!m || m.back.disabled) break;
          await press((items) => items.back);
        }
        for (let i = 1; i < frames; i++) await press((m) => m.forward);
        known = frames;
        return;
      }
      // Rewind, Forward e Back andam o quadro e param o filme; o Ruffle os deixa cinza na ponta, onde só falta parar.
      await press((m) => ({ rewind: m.rewind, forward: m.forward, back: m.back })[effect]);
      // Depois de andar, o filme tem de estar parado (o original para no Step e no Rewind).
      await stopIfPlaying();
      if (effect === 'rewind') known = 1;
      else if (known !== null) known = effect === 'forward' ? Math.min(frames, known + 1) : Math.max(1, known - 1);
    },
  };
}
