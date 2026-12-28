// A navegação da apresentação na página: teclas, comandos, quadro de cada tela no tique e o número do slide.
import { describe, expect, it } from 'vitest';
import { ORIGINAL_SLIDE_KEYS, SLIDE_KEYS, slideGo, slideKeyAction, slideNumberColor, slideNumberText, slideScreenFrame } from './slides';

const press = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean }> = {}) => slideKeyAction({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods });

describe('teclas da apresentação', () => {
  it('Right e Space avançam, Left volta', () => {
    expect(press('ArrowRight')).toBe('next');
    expect(press(' ')).toBe('next');
    expect(press('ArrowLeft')).toBe('previous');
    expect([...ORIGINAL_SLIDE_KEYS].sort()).toEqual(['ArrowLeft', 'ArrowRight', ' '].sort());
  });

  it('Page Down avança e Page Up volta: são as teclas que os controles sem fio de apresentação mandam', () => {
    expect(press('PageDown')).toBe('next');
    expect(press('PageUp')).toBe('previous');
    expect(ORIGINAL_SLIDE_KEYS).not.toContain('PageDown');
    expect(ORIGINAL_SLIDE_KEYS).not.toContain('PageUp');
  });

  it('Home e End vão ao primeiro e ao último', () => {
    expect(press('Home')).toBe('first');
    expect(press('End')).toBe('last');
  });

  it('F liga e desliga a tela cheia', () => {
    expect(press('f')).toBe('fullscreen');
    expect(press('F')).toBe('fullscreen');
  });

  it('com Ctrl, Alt ou Meta a tecla fica com o navegador', () => {
    for (const key of Object.keys(SLIDE_KEYS)) {
      expect(press(key, { ctrlKey: true }), `Ctrl+${key}`).toBeNull();
      expect(press(key, { altKey: true }), `Alt+${key}`).toBeNull();
      expect(press(key, { metaKey: true }), `Meta+${key}`).toBeNull();
    }
  });

  it('Shift não conta: Shift+Right avança', () => {
    expect(slideKeyAction({ key: 'ArrowRight', ctrlKey: false, altKey: false, metaKey: false, shiftKey: true } as never)).toBe('next');
  });

  it('Enter, Esc, Down, Up, Tab e Backspace não fazem nada', () => {
    for (const key of ['Enter', 'Escape', 'ArrowDown', 'ArrowUp', 'Tab', 'Backspace', 'a', '', 'constructor', '__proto__', 'toString']) expect(press(key), key).toBeNull();
  });
});

describe('a parada depois do comando', () => {
  it('avançar e voltar andam uma parada', () => {
    expect(slideGo(0, 4, 'next')).toBe(1);
    expect(slideGo(2, 4, 'previous')).toBe(1);
  });

  it('no último avançar e no primeiro voltar não fazem nada', () => {
    expect(slideGo(3, 4, 'next')).toBe(3);
    expect(slideGo(0, 4, 'previous')).toBe(0);
  });

  it('o primeiro e o último', () => {
    expect(slideGo(2, 4, 'first')).toBe(0);
    expect(slideGo(1, 4, 'last')).toBe(3);
  });

  it('uma parada só e contagens sem sentido ficam na parada 0', () => {
    for (const command of ['next', 'previous', 'first', 'last'] as const) {
      expect(slideGo(0, 1, command)).toBe(0);
      expect(slideGo(0, 0, command)).toBe(0);
      expect(slideGo(5, 1, command)).toBe(0);
    }
  });
});

describe('o quadro de cada tela no tique', () => {
  it('toca em loop desde o tique 0', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((t) => slideScreenFrame(3, t))).toEqual([0, 1, 2, 0, 1, 2, 0]);
  });

  it('a tela espera no segundo quadro até aparecer', () => {
    // Ainda não vista: o quadro 1 só no tique 0, depois parada no 2.
    expect([0, 1, 2, 9].map((t) => slideScreenFrame(5, t, -1))).toEqual([0, 1, 1, 1]);
    // Vista no tique 7: espera no 2 até ele e anda dali.
    expect([6, 7, 8, 10, 11, 12].map((t) => slideScreenFrame(5, t, 7))).toEqual([1, 1, 2, 4, 0, 1]);
    expect(slideScreenFrame(1, 9, -1)).toBe(0);
  });

  it('uma tela de um quadro fica no 0; comprimento 0 conta como 1; tique negativo conta como 0', () => {
    expect([0, 1, 9].map((t) => slideScreenFrame(1, t))).toEqual([0, 0, 0]);
    expect(slideScreenFrame(0, 7)).toBe(0);
    expect(slideScreenFrame(4, -3)).toBe(0);
  });
});

describe('o número do slide', () => {
  it('o número conta as paradas: 3 / 12', () => {
    expect(slideNumberText(2, 12)).toBe('3 / 12');
    expect(slideNumberText(0, 1)).toBe('1 / 1');
  });

  it('a cor do número contrasta com o fundo', () => {
    expect(slideNumberColor('#ffffff')).toBe('#000000');
    expect(slideNumberColor('#000000')).toBe('#ffffff');
    expect(slideNumberColor('#999999')).toBe('#000000');
    expect(slideNumberColor('#336699')).toBe('#ffffff');
    expect(slideNumberColor('#FFFF00')).toBe('#000000');
  });

  it('fundo inválido conta como branco: o número sai preto', () => {
    for (const bad of ['', 'red', '#fff', '#12345', 'rgb(0,0,0)']) expect(slideNumberColor(bad), bad).toBe('#000000');
  });
});
