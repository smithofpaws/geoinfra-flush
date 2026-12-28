// Export HTML Canvas de uma apresentação: o que a página usa para andar pelos slides e o core testa sem documento. A tabela de teclas, o comando de navegação, a parada depois de um
// comando, o quadro de cada tela num tique, o texto e a cor do número do slide e os tipos que o pintor recebe. Leve de propósito: a página o importa, e ele não puxa o documento.
// Puro e sem estado.

import type { Matrix } from '../affine';
import type { ExportFrame } from '../exportImage';

export type SlideCommand = 'next' | 'previous' | 'first' | 'last';
export type SlideKeyAction = SlideCommand | 'fullscreen';

/**
 * KeyboardEvent.key → ação. Direita, espaço e esquerda são as teclas de navegação do original (de fábrica); Page Down, Page Up, Home, End e F são do Flush. Page Down e Page Up são as
 * que os controles sem fio de apresentação mandam.
 */
export const SLIDE_KEYS: Readonly<Record<string, SlideKeyAction>> = {
  ArrowRight: 'next',
  ' ': 'next',
  PageDown: 'next',
  ArrowLeft: 'previous',
  PageUp: 'previous',
  Home: 'first',
  End: 'last',
  f: 'fullscreen',
  F: 'fullscreen',
};

/** As teclas que o original usa para andar de fábrica. As outras de SLIDE_KEYS são extras do Flush. */
export const ORIGINAL_SLIDE_KEYS: readonly string[] = ['ArrowRight', ' ', 'ArrowLeft'];

/**
 * A ação da tecla. Com Ctrl, Alt ou Meta a tecla é do navegador (Alt+Left volta a página, Ctrl+F procura) e fica sem ação; o Shift não conta. Enter, Esc, as setas de cima e de baixo, Tab
 * e Backspace não fazem nada, como no original.
 */
export function slideKeyAction(e: { readonly key: string; readonly ctrlKey: boolean; readonly altKey: boolean; readonly metaKey: boolean }): SlideKeyAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  return Object.prototype.hasOwnProperty.call(SLIDE_KEYS, e.key) ? SLIDE_KEYS[e.key]! : null;
}

/** A parada depois do comando: avançar no último e voltar no primeiro não fazem nada (sem volta ao começo, como o original). `count` < 1 conta como 1 parada. */
export function slideGo(stop: number, count: number, command: SlideCommand): number {
  const last = Math.max(0, Math.trunc(count) - 1);
  const at = Math.min(Math.max(0, Math.trunc(stop)), last);
  switch (command) {
    case 'next':
      return Math.min(at + 1, last);
    case 'previous':
      return Math.max(at - 1, 0);
    case 'first':
      return 0;
    case 'last':
      return last;
  }
}

/**
 * O quadro (a partir de 0) de uma timeline de `length` quadros no tique `tick`. `first` = o tique em que a tela apareceu pela primeira vez (-1 = ainda não): como o original, até aparecer ela
 * espera no segundo quadro, e dele anda em loop, à vista ou não. Com 0 (a tela à vista desde o começo do filme) é o tique mod os quadros.
 */
export function slideScreenFrame(length: number, tick: number, first = 0): number {
  const n = Math.max(1, Math.trunc(length));
  const t = Math.max(0, Math.trunc(tick));
  if (first < 0 || t <= first) return Math.min(t, 1) % n;
  return (1 + t - Math.max(first, 1)) % n;
}

/** "3 / 12" (a parada a partir de 0). */
export function slideNumberText(stop: number, count: number): string {
  return `${Math.trunc(stop) + 1} / ${Math.trunc(count)}`;
}

/** Preto ou branco, o que contrasta com o fundo '#rrggbb' do documento (luminância acima de 0,5 → preto); fundo inválido conta como branco. É cor tirada do documento, não da interface. */
export function slideNumberColor(background: string): string {
  const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(background);
  const [r, g, b] = m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : [255, 255, 255];
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.5 ? '#000000' : '#ffffff'; // doc-color
}

/** Uma tela pronta para o pintor: o quadro dela (o mesmo tipo do Export Image, com `screens` = a cadeia dela) e a translação dela no palco. */
export interface SlideScreenFrame {
  readonly frame: ExportFrame;
  readonly matrix: Matrix;
}

/** O que um slide mostra num tique: as telas, de baixo para cima. */
export interface SlideExportFrame {
  readonly screens: readonly SlideScreenFrame[];
}
