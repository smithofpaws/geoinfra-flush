import { describe, expect, it } from 'vitest';
import {
  acceptsHsbText,
  hsbColor,
  hsbFieldCommit,
  hsbFieldText,
  hsbShown,
  parseHsbField,
  syncHsbPanel,
  HSB_NOT_INTEGER_MESSAGE,
  HSB_RANGE_MESSAGE,
} from './hsb';

const shown = (c: string) => {
  const n = hsbShown(c);
  return [n.h, n.s, n.v];
};

describe('conta HSB', () => {
  it('hsbShown: as cores de referência (#ff0000 0/100/100, #808080 0/0/50, #7b7b7b 0/0/48, #0066fd 217/100/99, #000000, #ffffff) e as bordas (#00ffff 179°, #ffff00 59°, #ff00ff 301°, #ff0001 0°, #f6ee86 S 46, #404041 B 26)', () => {
    expect(shown('#ff0000')).toEqual([0, 100, 100]);
    expect(shown('#808080')).toEqual([0, 0, 50]);
    expect(shown('#7b7b7b')).toEqual([0, 0, 48]);
    expect(shown('#0066fd')).toEqual([217, 100, 99]);
    expect(shown('#000000')).toEqual([0, 0, 0]);
    expect(shown('#ffffff')).toEqual([0, 0, 100]);
    expect(shown('#00ffff')[0]).toBe(179);
    expect(shown('#ffff00')[0]).toBe(59);
    expect(shown('#ff00ff')[0]).toBe(301);
    expect(shown('#ff0001')[0]).toBe(0);
    expect(shown('#f6ee86')[1]).toBe(46);
    expect(shown('#404041')[2]).toBe(26);
    // O alfa não entra na conta.
    expect(shown('#ff000080')).toEqual([0, 100, 100]);
  });

  it('hsbColor: os seis setores e os exemplos (H 1 e 2 → #ff0700, H 60 → #f9ff00, H 330 → #ff007a, S 50 → #ff7f7f, B 10 → #1a0000, 17/50/50 → #80523f, 360 = 0)', () => {
    const c = (h: number, s: number, v: number, a = 255) => hsbColor({ h, s, v }, a);
    expect(c(1, 100, 100)).toBe('#ff0700');
    expect(c(2, 100, 100)).toBe('#ff0700');
    expect(c(60, 100, 100)).toBe('#f9ff00');
    expect(c(330, 100, 100)).toBe('#ff007a');
    expect(c(0, 50, 100)).toBe('#ff7f7f');
    expect(c(0, 100, 10)).toBe('#1a0000');
    expect(c(17, 50, 50)).toBe('#80523f');
    expect(c(360, 100, 100)).toBe(c(0, 100, 100));
    expect(c(120, 100, 100)).toBe('#00ff00');
    expect(c(240, 100, 100)).toBe('#0000ff');
    // O alfa entra na cor e some quando opaco.
    expect(c(0, 100, 100, 128)).toBe('#ff000080');
  });

  it('ida e volta: trocar o modo e Enter sem editar não mudam a cor; redigitar refaz pelos números (#0066fd H 217 → #005afc, #7b7b7b B 48 → #7a7a7a, #3366cc B 0 → B 80 → #3363cc)', () => {
    const redo = (color: string, ch: 'h' | 's' | 'v') => {
      const n = hsbShown(color);
      const r = hsbFieldCommit(n, ch, String(n[ch]), color);
      return r.kind === 'color' ? r.color : null;
    };
    expect(hsbFieldCommit(hsbShown('#0066fd'), 'h', null, '#0066fd')).toEqual({ kind: 'none' });
    expect(redo('#0066fd', 'h')).toBe('#005afc');
    expect(redo('#7b7b7b', 'v')).toBe('#7a7a7a');
    const base = hsbShown('#3366cc');
    const zero = hsbFieldCommit(base, 'v', '0', '#3366cc');
    expect(zero).toMatchObject({ kind: 'color', color: '#000000' });
    // S e H ficam guardados com o B em 0: B 80 volta a matiz e a saturação de antes.
    const numbers = zero.kind === 'color' ? zero.numbers : base;
    expect(numbers).toEqual({ h: 220, s: 75, v: 0 });
    expect(hsbFieldCommit(numbers, 'v', '80', '#000000')).toMatchObject({ kind: 'color', color: '#3363cc' });
  });
});

describe('campos H, S e B', () => {
  it("parseHsbField e acceptsHsbText: faixas 0–360 e 0–100, '40%' vale 40, '12.5' e vazio pedem inteiro, -5 e 361 dão o aviso da faixa, letras não entram; hsbFieldText", () => {
    expect(parseHsbField('h', '360')).toEqual({ ok: true, value: 360 });
    expect(parseHsbField('h', '361')).toEqual({ ok: false, message: HSB_RANGE_MESSAGE.h });
    expect(parseHsbField('h', '-5')).toEqual({ ok: false, message: 'Type a whole number from 0 to 360.' });
    expect(parseHsbField('s', '101')).toEqual({ ok: false, message: 'Type a whole number from 0 to 100.' });
    expect(parseHsbField('v', '100')).toEqual({ ok: true, value: 100 });
    expect(parseHsbField('s', '40%')).toEqual({ ok: true, value: 40 });
    expect(parseHsbField('h', '219°')).toEqual({ ok: true, value: 219 });
    expect(parseHsbField('h', '12.5')).toEqual({ ok: false, message: HSB_NOT_INTEGER_MESSAGE });
    expect(parseHsbField('h', '')).toEqual({ ok: false, message: 'Type a whole number.' });
    expect(acceptsHsbText('12.5')).toBe(true);
    expect(acceptsHsbText('40%')).toBe(true);
    expect(acceptsHsbText('219°')).toBe(true);
    expect(acceptsHsbText('-5')).toBe(true);
    expect(acceptsHsbText('abc')).toBe(false);
    expect(acceptsHsbText('1a')).toBe(false);
    expect(hsbFieldText('h', 219)).toBe('219°');
    expect(hsbFieldText('s', 75)).toBe('75%');
    expect(hsbFieldText('v', 0)).toBe('0%');
  });

  it('hsbFieldCommit: Enter sem editar = none; aviso = invalid; o campo fica com o número digitado e o Alpha fica; seleção e gradiente: #3366CC → H 0 #cc3333 → S 50 #cc6565 → B 50 #803f3f, B 50 de novo dá a mesma cor; ponteiro vermelho → H 120 #00ff00 → B 50 #008000', () => {
    expect(hsbFieldCommit(hsbShown('#ff0000'), 's', null, '#ff0000')).toEqual({ kind: 'none' });
    expect(hsbFieldCommit(hsbShown('#ff0000'), 'h', '361', '#ff0000')).toEqual({ kind: 'invalid', message: HSB_RANGE_MESSAGE.h });
    expect(hsbFieldCommit(hsbShown('#ff0000'), 'h', '', '#ff0000')).toEqual({ kind: 'invalid', message: HSB_NOT_INTEGER_MESSAGE });
    // O Alpha da cor atual fica.
    const withAlpha50 = hsbFieldCommit(hsbShown('#ff0000'), 'h', '120', '#ff000080');
    expect(withAlpha50).toMatchObject({ kind: 'color', color: '#00ff0080' });

    const first = hsbFieldCommit(hsbShown('#3366cc'), 'h', '0', '#3366cc');
    expect(first).toMatchObject({ color: '#cc3333', numbers: { h: 0, s: 75, v: 80 } });
    const second = hsbFieldCommit(first.kind === 'color' ? first.numbers : hsbShown('#3366cc'), 's', '50', '#cc3333');
    expect(second).toMatchObject({ color: '#cc6565', numbers: { h: 0, s: 50, v: 80 } });
    const third = hsbFieldCommit(second.kind === 'color' ? second.numbers : hsbShown('#3366cc'), 'v', '50', '#cc6565');
    expect(third).toMatchObject({ color: '#803f3f', numbers: { h: 0, s: 50, v: 50 } });
    const again = hsbFieldCommit(third.kind === 'color' ? third.numbers : hsbShown('#3366cc'), 'v', '50', '#803f3f');
    expect(again).toMatchObject({ kind: 'color', color: '#803f3f' });

    const red = hsbFieldCommit(hsbShown('#ff0000'), 'h', '120', '#ff0000');
    expect(red).toMatchObject({ color: '#00ff00' });
    expect(hsbFieldCommit(red.kind === 'color' ? red.numbers : hsbShown('#ff0000'), 'v', '50', '#00ff00')).toMatchObject({ color: '#008000' });
  });

  it('syncHsbPanel: mesma chave guarda o texto (S 0 e B 0 guardam H e S); cor de fora refaz; só o Alpha não refaz', () => {
    const p1 = syncHsbPanel(null, 'fill|solid|#3366cc', '#3366cc');
    expect(p1.numbers).toEqual({ h: 220, s: 75, v: 80 });
    // Mesma chave: o painel (com os números digitados) continua, mesmo que a cor tenha mudado por baixo.
    const typed = { key: p1.key, numbers: { h: 220, s: 0, v: 80 } };
    expect(syncHsbPanel(typed, p1.key, '#cccccc')).toBe(typed);
    // Só o Alpha mudou: a chave usa a cor opaca, então é a mesma.
    expect(syncHsbPanel(typed, 'fill|solid|#3366cc', '#3366cc80')).toBe(typed);
    // Cor de fora: chave nova refaz os três.
    const fresh = syncHsbPanel(typed, 'fill|solid|#ff0000', '#ff0000');
    expect(fresh).toEqual({ key: 'fill|solid|#ff0000', numbers: { h: 0, s: 100, v: 100 } });
  });
});
