// As fontes de dispositivo do texto (_sans, _serif, _typewriter e as duas japonesas). Módulo folha: só tipos de `./field`, porque o
// `field.ts` decide o desenho do trecho por aqui e o `fonts.ts` importa o `field.ts` (um ciclo se isto morasse no `fonts.ts`).
import type { TextRun } from './field';

/** Famílias de cada fonte de dispositivo, em ordem: a primeira que está instalada vence (Windows, depois Linux). */
export const DEVICE_FONTS: Readonly<Record<'_sans' | '_serif' | '_typewriter', readonly string[]>> = {
  _sans: ['Arial', 'Liberation Sans', 'DejaVu Sans'],
  _serif: ['Times New Roman', 'Liberation Serif', 'DejaVu Serif'],
  _typewriter: ['Courier New', 'Liberation Mono', 'DejaVu Sans Mono'],
};
/** As duas japonesas de dispositivo que a lista da janela mostra; desenham com a MS Gothic (não conferido). */
export const JAPANESE_DEVICE_FONTS: readonly string[] = ['_ゴシック', '_等幅'];

const DEVICE_NAMES: ReadonlySet<string> = new Set([...Object.keys(DEVICE_FONTS), ...JAPANESE_DEVICE_FONTS]);

/** O nome é de fonte de dispositivo (os três latinos e os dois japoneses). Busca exata num Set: 'constructor' e 'toString' não são. */
export const isDeviceName = (name: string): boolean => DEVICE_NAMES.has(name);

/**
 * O trecho é de fonte de dispositivo: pela família ou pelo PostScript. O tipo de fonte do trecho não entra: o original grava 1 em toda
 * família escolhida na interface e 0x40000000 nas outras, e o desenho e a publicação não mudam com o valor.
 */
export const isDeviceRun = (run: Pick<TextRun, 'face' | 'postScript'>): boolean => DEVICE_NAMES.has(run.postScript) || DEVICE_NAMES.has(run.face);
