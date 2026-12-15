// As fontes de dispositivo do texto: o nome é que as diz, nunca o tipo de fonte do trecho.
import { describe, expect, it } from 'vitest';
import { DEVICE_FONTS, isDeviceName, isDeviceRun, JAPANESE_DEVICE_FONTS } from './deviceFonts';
import * as fonts from './fonts';
import { sampleRun } from './fixtures';

describe('isDeviceName', () => {
  it('só os três nomes latinos e os dois japoneses; nome com o tipo 1 ou herdado do Object.prototype não é de dispositivo', () => {
    for (const name of ['_sans', '_serif', '_typewriter', '_ゴシック', '_等幅']) expect(isDeviceName(name)).toBe(true);
    for (const name of ['Arial', 'sans', '_Sans', '_SANS', '', '1', ' _sans', '_sans ']) expect(isDeviceName(name)).toBe(false);
    // `in` acharia as chaves herdadas do Object.prototype: família chamada assim não é de dispositivo.
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) expect(isDeviceName(name)).toBe(false);
  });

  it('as famílias de cada dispositivo e as japonesas vêm do mesmo módulo e o de fonts as repete', () => {
    expect(Object.keys(DEVICE_FONTS)).toEqual(['_sans', '_serif', '_typewriter']);
    expect(JAPANESE_DEVICE_FONTS).toEqual(['_ゴシック', '_等幅']);
    expect(fonts.DEVICE_FONTS).toBe(DEVICE_FONTS);
    expect(fonts.JAPANESE_DEVICE_FONTS).toBe(JAPANESE_DEVICE_FONTS);
    expect(fonts.isDeviceName).toBe(isDeviceName);
  });
});

describe('isDeviceRun', () => {
  it('pela família ou pelo PostScript, com qualquer tipo de fonte', () => {
    for (const fontKind of [0x40000000, 1, 0, 7]) {
      expect(isDeviceRun(sampleRun({ face: '_sans', postScript: '_sans', fontKind }))).toBe(true);
      expect(isDeviceRun(sampleRun({ face: '_serif', postScript: 'ArialMT', fontKind }))).toBe(true);
      expect(isDeviceRun(sampleRun({ face: 'Arial', postScript: '_typewriter', fontKind }))).toBe(true);
      expect(isDeviceRun(sampleRun({ face: '_等幅', postScript: '', fontKind }))).toBe(true);
      expect(isDeviceRun(sampleRun({ face: 'Symbol', postScript: 'SymbolMT', fontKind }))).toBe(false);
      expect(isDeviceRun(sampleRun({ face: 'Arial', postScript: 'ArialMT', fontKind }))).toBe(false);
      expect(isDeviceRun(sampleRun({ face: 'constructor', postScript: 'toString', fontKind }))).toBe(false);
    }
  });
});
