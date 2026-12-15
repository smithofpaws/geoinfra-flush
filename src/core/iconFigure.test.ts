import { describe, expect, it } from 'vitest';
import { figureBox, figureComponents, flatFigure, type FigureBox } from './iconFigure';
import type { RgbaImage } from './png';

const COLOURS: Record<string, number> = { '.': 0xd6d6d6, '#': 0x000000, w: 0xffffff, g: 0x808080, v: 0x63639c, x: 0x222222, y: 0x111111 };
/** A imagem de um desenho em texto: cada letra é uma cor de COLOURS, '.' é o fundo. */
function imageOf(rows: readonly string[]): RgbaImage {
  const width = rows[0]!.length;
  const data = new Uint8Array(width * rows.length * 4);
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const c = COLOURS[ch]!;
    data.set([(c >> 16) & 255, (c >> 8) & 255, c & 255, 255], (y * width + x) * 4);
  }));
  return { width, height: rows.length, data };
}
const whole = (rows: readonly string[]): FigureBox => [0, 0, rows[0]!.length - 1, rows.length - 1];
const transpose = (rows: readonly string[]): string[] => [...rows[0]!].map((_, x) => rows.map((row) => row[x]).join(''));
/** O desenho com uma folga de fundo de 1 px em volta (o anel da área é só fundo, como numa captura com folga). */
const padded = (rows: readonly string[]): string[] => {
  const edge = '.'.repeat(rows[0]!.length + 2);
  return [edge, ...rows.map((row) => `.${row}.`), edge];
};
const figure = (rows: readonly string[], lines?: 'rows' | 'columns') => {
  const p = padded(rows);
  return flatFigure(imageOf(p), whole(p), lines);
};
const raw = (rows: readonly string[]) => flatFigure(imageOf(rows), whole(rows));

describe('flatFigure', () => {
  it('acha os preenchimentos 4-conexos por cor e os elementos de anel todo preto', () => {
    const rows = [
      '..........',
      '.#####....',
      '.#www#.vv.',
      '.#www#.vv.',
      '.#####....',
      '..........',
      '...######.',
      '...#gggg#.',
      '...######.',
    ];
    const f = raw(rows);
    expect(f.box).toEqual([1, 1, 8, 8]);
    // As áreas ficam em ordem de cima para baixo e da esquerda para a direita, com a caixa relativa ao canto do desenho.
    expect(f.fills).toEqual([
      { colour: '#ffffff', box: [1, 1, 3, 2], pixels: 6, size: [3, 2] },
      { colour: '#63639c', box: [6, 1, 7, 2], pixels: 4, size: [2, 2] },
      { colour: '#808080', box: [3, 6, 6, 6], pixels: 4, size: [4, 1] },
    ]);
    // A área sem contorno preto em volta (a do meio) é preenchimento, não elemento.
    expect(f.elements).toEqual([
      { fill: '#ffffff', outline: [0, 0, 4, 3], size: [5, 4] },
      { fill: '#808080', outline: [2, 5, 7, 7], size: [6, 3] },
    ]);
    expect(f.lines).toBeUndefined();
    expect(f.marks).toBeUndefined();
    // Duas áreas da mesma cor que só se tocam na diagonal são duas áreas (4-conexo).
    const diagonal = raw(['.....', '.w...', '..w..', '.....']);
    expect(diagonal.fills.map((p) => p.pixels)).toEqual([1, 1]);
    // Um anel que não fecha deixa de ser elemento.
    expect(raw(['.....', '.##..', '.#w#.', '.###.', '.....']).elements).toEqual([]);
  });

  it('as linhas de referência dizem onde cortam cada elemento e se passam por trás', () => {
    // Horizontais: uma linha na borda de cima de cada elemento, esticada além dele.
    const top = [
      '##########',
      '..#wwww#..',
      '..#wwww#..',
      '..######..',
      '..........',
      '##########',
      '.#gggggg#.',
      '.########.',
    ];
    const f = figure(top, 'rows');
    expect(f.elements.map((e) => e.fill)).toEqual(['#ffffff', '#808080']);
    expect(f.lines).toEqual([
      { y: 0, x: [0, 9], length: 10, cuts: ['top', null], behindElement: false },
      { y: 5, x: [0, 9], length: 10, cuts: [null, 'top'], behindElement: false },
    ]);
    // Na borda de baixo.
    const bottom = ['..######..', '..#wwww#..', '..#wwww#..', '##########', '..........', '.########.', '.#gggggg#.', '##########'];
    expect(figure(bottom, 'rows').lines).toEqual([
      { y: 3, x: [0, 9], length: 10, cuts: ['bottom', null], behindElement: false },
      { y: 7, x: [0, 9], length: 10, cuts: [null, 'bottom'], behindElement: false },
    ]);
    // No meio do elemento a linha passa por trás: o miolo cobre a linha e ela só aparece dos dois lados.
    const middle = ['..######..', '..#wwww#..', '###wwww###', '..#wwww#..', '..######..'];
    expect(figure(middle, 'rows').lines).toEqual([{ y: 2, x: [0, 9], length: 10, cuts: ['middle'], behindElement: true }]);
    // Verticais: a mesma conta com o desenho de lado (os elementos saem de cima para baixo: o cinza, agora mais alto, vem primeiro).
    const left = figure(transpose(top), 'columns');
    expect(left.elements.map((e) => e.fill)).toEqual(['#808080', '#ffffff']);
    expect(left.lines).toEqual([
      { x: 0, y: [0, 9], length: 10, cuts: [null, 'left'], behindElement: false },
      { x: 5, y: [0, 9], length: 10, cuts: ['left', null], behindElement: false },
    ]);
    expect(figure(transpose(bottom), 'columns').lines!.map((l) => l.cuts)).toEqual([[null, 'right'], ['right', null]]);
    expect(figure(transpose(middle), 'columns').lines).toEqual([{ x: 2, y: [0, 9], length: 10, cuts: ['center'], behindElement: true }]);
    // Com o parâmetro e sem linha nenhuma, a lista existe e é vazia.
    expect(figure(['.....', '.###.', '.#w#.', '.###.', '.....'], 'rows').lines).toEqual([]);
  });

  it('as marcas são os pretos fora dos elementos e das linhas, 8-conexos', () => {
    const rows = [
      '.#........#.',
      '##........##',
      '............',
      '...######...',
      '...#wwww#...',
      '...######...',
      '............',
      '#..........#',
      '.#........#.',
    ];
    const f = figure(rows);
    expect(f.box).toEqual([1, 1, 12, 9]);
    expect(f.marks).toEqual([
      { box: [0, 0, 1, 1], pixels: 3, at: [[1, 0], [0, 1], [1, 1]] },
      { box: [10, 0, 11, 1], pixels: 3, at: [[10, 0], [10, 1], [11, 1]] },
      { box: [0, 7, 1, 8], pixels: 2, at: [[0, 7], [1, 8]] },
      { box: [10, 7, 11, 8], pixels: 2, at: [[11, 7], [10, 8]] },
    ]);
    // O contorno do elemento não é marca.
    expect(f.elements).toHaveLength(1);
    // Sem preto solto, a chave `marks` nem aparece.
    expect('marks' in raw(['.....', '.###.', '.#w#.', '.###.', '.....'])).toBe(false);
  });

  it('o fundo é a cor mais comum no anel da área; no empate, a de menor valor', () => {
    // O miolo é quase todo cinza, mas o fundo é o que domina o anel.
    const rows = ['.......', '.ggggg.', '.ggggg.', '.ggggg.', '.......'];
    expect(raw(rows).box).toEqual([1, 1, 5, 3]);
    // Anel meio da cor y meio da cor x: vale a menor (y), e o que é x conta como desenho.
    const t = raw(['yyyy', 'xgyx', 'xyyx', 'xxyy']);
    expect(t.box).toEqual([0, 1, 3, 3]);
    expect(t.fills.map((p) => p.colour)).toEqual(['#222222', '#808080', '#222222']);
    // Só o fundo na área: não há figura.
    expect(() => raw(['...', '...'])).toThrow('nada desenhado');
  });

  it('a área é uma parte da imagem: o resto fora dela não conta', () => {
    const rows = ['gggggggg', 'g......g', 'g.#w#..g', 'g.###..g', 'g......g', 'gggggggg'];
    const f = flatFigure(imageOf(rows), [1, 1, 6, 4]);
    expect(f.box).toEqual([2, 2, 4, 3]);
  });
});

describe('figureBox e figureComponents', () => {
  it('a caixa cobre os pontos', () => {
    expect(figureBox([{ x: 3, y: 4 }, { x: 1, y: 9 }, { x: 7, y: 2 }])).toEqual([1, 2, 7, 9]);
  });

  it('os componentes saem em ordem e o 8-conexo junta a diagonal que o 4-conexo separa', () => {
    const ps = [{ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 6, y: 5 }];
    expect(figureComponents(ps, false).map((g) => g.map((p) => `${p.x},${p.y}`))).toEqual([['0,0', '0,1', '1,1'], ['5,5', '6,5']]);
    expect(figureComponents([{ x: 0, y: 0 }, { x: 1, y: 1 }], false)).toHaveLength(2);
    expect(figureComponents([{ x: 0, y: 0 }, { x: 1, y: 1 }], true)).toHaveLength(1);
  });
});
