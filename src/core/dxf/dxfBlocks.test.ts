import { describe, expect, it } from 'vitest';
import { applyMatrix, IDENTITY } from '../affine';
import type { Point } from '../geometry';
import { blockPaintDependence, blockScaleHints, dxfBlockName, DXF_BLOCK_NESTING_LIMIT, DXF_EDGES_PER_WEIGHT, DXF_EXPANDED_LIMIT, insertMatrix, isAnonymousBlock, isLayoutBlock, largestScale, leaderGeometry, minsertCells, minsertOffsets } from './dxfBlocks';
import { parseDxf, type DxfBlock, type DxfEntity, type InsertEntity, type LeaderEntity } from './dxfParse';
import { attrib, block, dxfFile, insert, line, mtext, dimension, withPaint } from './dxfFixtures';

const near = (p: Point, q: readonly number[], digits = 9): void => {
  expect(p[0]).toBeCloseTo(q[0]!, digits);
  expect(p[1]).toBeCloseTo(q[1]!, digits);
};
const insertOf = (o: Partial<InsertEntity> = {}): InsertEntity => ({ kind: 'insert', color: null, block: 'B', insert: [0, 0], scale: [1, 1], rotation: 0, columns: 1, rows: 1, columnSpacing: 0, rowSpacing: 0, attribs: [], ...o });
const matrixOf = (o: Partial<InsertEntity>, base: Point = [0, 0]) => {
  const r = insertMatrix(insertOf(o), base);
  if (!r.ok) throw new Error(r.reason);
  return r.matrix;
};

/** Lê um DXF e devolve os blocos e as entidades do arquivo. */
function read(source: string): { blocks: ReadonlyMap<string, DxfBlock>; entities: readonly DxfEntity[] } {
  const r = parseDxf(source);
  if (!r.ok) throw new Error(r.failure.kind);
  return { blocks: r.parsed.blocks, entities: r.parsed.entities };
}

describe('a matriz do INSERT', () => {
  it('a matriz do INSERT leva o ponto base à inserção com escala, giro e extrusão', () => {
    const m = matrixOf({ insert: [10, 20], scale: [2, 3], rotation: 90 }, [1, 1]);
    // O ponto base vai à inserção.
    near(applyMatrix(m, [1, 1]), [10, 20]);
    // Um ponto a (1, 0) do base: escala (2, 0), giro de 90° → (0, 2), mais a inserção.
    near(applyMatrix(m, [2, 1]), [10, 22]);
    near(applyMatrix(m, [1, 2]), [7, 20]);
    // Sem giro nem escala só translada.
    near(applyMatrix(matrixOf({ insert: [5, 6] }, [1, 2]), [3, 4]), [7, 8]);
  });

  it('o giro é em graus, anti-horário, com Y para cima; os múltiplos de 90° saem exatos', () => {
    const m = matrixOf({ rotation: 30 });
    near(applyMatrix(m, [1, 0]), [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
    for (const [deg, want] of [[90, [0, 1]], [180, [-1, 0]], [270, [0, -1]], [360, [1, 0]], [-90, [0, -1]]] as const) {
      const m90 = matrixOf({ rotation: deg });
      expect(applyMatrix(m90, [1, 0]), String(deg)).toEqual(want.map((v) => v + 0));
    }
  });

  it('escala negativa em x espelha e nos dois eixos é o giro de 180°', () => {
    const mirror = matrixOf({ scale: [-1, 1] });
    near(applyMatrix(mirror, [3, 4]), [-3, 4]);
    const turn = matrixOf({ scale: [-1, -1] });
    near(applyMatrix(turn, [3, 4]), [-3, -4]);
    const spin = matrixOf({ rotation: 180 });
    expect([turn.a, turn.b, turn.c, turn.d, turn.tx, turn.ty].map((v) => v + 0)).toEqual([spin.a, spin.b, spin.c, spin.d, spin.tx, spin.ty].map((v) => v + 0));
    // Escalas diferentes em x e y.
    near(applyMatrix(matrixOf({ scale: [2, -3], insert: [1, 1] }), [1, 1]), [3, -2]);
  });

  it('escala 0 não entra', () => {
    expect(insertMatrix(insertOf({ scale: [0, 1] }), [0, 0])).toEqual({ ok: false, reason: 'scale' });
    expect(insertMatrix(insertOf({ scale: [1, 0] }), [0, 0])).toEqual({ ok: false, reason: 'scale' });
    expect(insertMatrix(insertOf({ scale: [0, 0] }), [0, 0])).toEqual({ ok: false, reason: 'scale' });
  });

  it('a extrusão (0, 0, −1) espelha o x da inserção', () => {
    const m = matrixOf({ insert: [10, 5], normal: [0, 0, -1] });
    // O ponto (x, y) do OCS vai a (−x, y) no mundo: a inserção e o desenho do bloco.
    near(applyMatrix(m, [0, 0]), [-10, 5]);
    near(applyMatrix(m, [2, 1]), [-12, 6]);
    // A extrusão nula não vale.
    expect(insertMatrix(insertOf({ normal: [0, 0, 0] }), [0, 0])).toEqual({ ok: false, reason: 'invalid' });
  });

  it('o nome do bloco perde os caracteres de controle', () => {
    expect(dxfBlockName('Porta\u0001 \u007f dupla\n')).toBe('Porta  dupla');
    expect(dxfBlockName('\u0000\u001f')).toBe('');
    expect(dxfBlockName('Janela 2')).toBe('Janela 2');
  });

  it('os blocos de layout e os anônimos se distinguem pelo nome', () => {
    for (const name of ['*Model_Space', '*MODEL_SPACE', '*Paper_Space', '*Paper_Space0', '*PAPER_SPACE12', '$Model_Space', '$PAPER_SPACE']) {
      expect(isLayoutBlock(name), name).toBe(true);
      expect(isAnonymousBlock(name), name).toBe(false);
    }
    for (const name of ['*D1', '*U5', '*X', '*T3']) {
      expect(isLayoutBlock(name), name).toBe(false);
      expect(isAnonymousBlock(name), name).toBe(true);
    }
    for (const name of ['Porta', 'MODEL_SPACE', 'Paper_Space', '$Meu']) expect(isAnonymousBlock(name), name).toBe(false);
  });
});

describe('o MINSERT', () => {
  it('as células do MINSERT andam pelos espaçamentos girados, sem a escala', () => {
    const cells = minsertOffsets(insertOf({ columns: 3, rows: 2, columnSpacing: 10, rowSpacing: 20, rotation: 90, scale: [5, 5] }), 100);
    expect(cells).toHaveLength(6);
    // Linha a linha: a coluna 1 vai a (10, 0) → girada (0, 10); a linha 1 vai a (0, 20) → girada (−20, 0).
    near(cells[0]!, [0, 0]);
    near(cells[1]!, [0, 10]);
    near(cells[2]!, [0, 20]);
    near(cells[3]!, [-20, 0]);
    near(cells[5]!, [-20, 20]);
  });

  it('a extrusão vira as células junto com o desenho', () => {
    const cells = minsertOffsets(insertOf({ columns: 2, rows: 1, columnSpacing: 10, normal: [0, 0, -1] }), 100);
    near(cells[1]!, [-10, 0]);
  });

  it('espaçamento 0 não repete a posição', () => {
    expect(minsertOffsets(insertOf({ columns: 5, rows: 1, columnSpacing: 0, rowSpacing: 0 }), 100)).toEqual([[0, 0]]);
    expect(minsertOffsets(insertOf({ columns: 5, rows: 3, columnSpacing: 0, rowSpacing: 7 }), 100)).toHaveLength(3);
    expect(minsertOffsets(insertOf({ columns: 5, rows: 3, columnSpacing: 7, rowSpacing: 0 }), 100)).toHaveLength(5);
    expect(minsertOffsets(insertOf({ columns: 5, rows: 3, columnSpacing: 7, rowSpacing: 7 }), 100)).toHaveLength(15);
  });

  it('a grade enorme para no limite sem varrer o resto', () => {
    const start = performance.now();
    const cells = minsertOffsets(insertOf({ columns: 32767, rows: 32767, columnSpacing: 1, rowSpacing: 1 }), 1000);
    expect(cells).toHaveLength(1000);
    expect(performance.now() - start).toBeLessThan(200);
    expect(minsertOffsets(insertOf({ columns: 3, rows: 3, columnSpacing: 1, rowSpacing: 1 }), 4)).toHaveLength(4);
  });

  it('extrusão nula: nenhuma célula', () => {
    expect(minsertOffsets(insertOf({ columns: 2, rows: 2, columnSpacing: 1, rowSpacing: 1, normal: [0, 0, 0] }), 10)).toEqual([]);
  });

  it('as células saem uma por vez: quem pára de pedir não paga pelas outras', () => {
    const start = performance.now();
    for (let n = 0; n < 3000; n++) {
      const cells = minsertCells(insertOf({ columns: 32767, rows: 32767, columnSpacing: 1, rowSpacing: 1 }), 100_001);
      expect(cells.next().value).toEqual([0, 0]);
      expect(cells.next().value).toEqual([1, 0]);
    }
    expect(performance.now() - start).toBeLessThan(500);
    expect(Array.from(minsertCells(insertOf({ columns: 3, rows: 2, columnSpacing: 1, rowSpacing: 1 }), 100))).toEqual(minsertOffsets(insertOf({ columns: 3, rows: 2, columnSpacing: 1, rowSpacing: 1 }), 100));
    expect(Array.from(minsertCells(insertOf({ columns: 3, rows: 3, columnSpacing: 1, rowSpacing: 1 }), 0))).toEqual([]);
  });
});

describe('quais blocos dependem da pintura de fora', () => {
  const byBlock = (e: string): string => withPaint(e, { color: 0 });
  const depends = (blocks: string[], entities = ''): ((name: string) => boolean) => blockPaintDependence(read(dxfFile(entities, [0, 0, 100, 100], blocks)).blocks);

  it('o bloco com entidade BYBLOCK depende, o que tem só cor própria não', () => {
    const d = depends([block('A', [0, 0], byBlock(line(0, 0, 1, 1))), block('B', [0, 0], withPaint(line(0, 0, 1, 1), { color: 1 })), block('C', [0, 0], line(0, 0, 1, 1))]);
    expect(d('A')).toBe(true);
    expect(d('a ')).toBe(true);
    expect(d('B')).toBe(false);
    expect(d('C')).toBe(false);
    expect(d('NAO EXISTE')).toBe(false);
  });

  it('a transparência BYBLOCK também conta', () => {
    const d = depends([block('A', [0, 0], withPaint(line(0, 0, 1, 1), { color: 1, transparency: 0x01000000 }))]);
    expect(d('A')).toBe(true);
  });

  it('BYBLOCK passa por INSERT BYBLOCK de dentro, mas não por INSERT de cor própria', () => {
    const inner = block('Dentro', [0, 0], byBlock(line(0, 0, 1, 1)));
    const viaByBlock = block('Fora', [0, 0], byBlock(insert('Dentro')));
    const viaOwn = block('Fixo', [0, 0], withPaint(insert('Dentro'), { color: 3 }));
    const d = depends([inner, viaByBlock, viaOwn]);
    expect(d('Dentro')).toBe(true);
    expect(d('Fora')).toBe(true);
    expect(d('Fixo')).toBe(false);
  });

  it('o ATTRIB BYBLOCK de um INSERT de dentro faz o bloco depender', () => {
    const d = depends([block('A', [0, 0], insert('X', { attribs: [attrib('t', 0, 0, 1, { color: 0 })] })), block('B', [0, 0], insert('X', { attribs: [attrib('t', 0, 0, 1, { color: 1 })] }))]);
    expect(d('A')).toBe(true);
    expect(d('B')).toBe(false);
  });

  it('o MTEXT com \\C0; no texto depende', () => {
    const d = depends([block('A', [0, 0], mtext('\\C0;vermelho', 0, 0, 1)), block('B', [0, 0], mtext('\\C1;vermelho', 0, 0, 1))]);
    expect(d('A')).toBe(true);
    expect(d('B')).toBe(false);
  });

  it('a cota BYBLOCK de dentro cujo bloco depende faz o bloco depender', () => {
    const d = depends([block('*D1', [0, 0], byBlock(line(0, 0, 1, 1))), block('A', [0, 0], byBlock(dimension('*D1'))), block('B', [0, 0], dimension('*D1'))]);
    expect(d('*D1')).toBe(true);
    expect(d('A')).toBe(true);
    expect(d('B')).toBe(false);
  });

  it('o ciclo entre blocos BYBLOCK converge', () => {
    const d = depends([block('A', [0, 0], byBlock(insert('B'))), block('B', [0, 0], byBlock(insert('A')) + byBlock(line(0, 0, 1, 1)))]);
    expect(d('A')).toBe(true);
    expect(d('B')).toBe(true);
  });
});

describe('a seta e o caminho do LEADER', () => {
  const leaderOf = (vertices: Point[], o: Partial<LeaderEntity> = {}): LeaderEntity => ({ kind: 'leader', color: null, vertices, spline: false, arrow: true, dimstyle: 'Standard', ...o });

  it('a seta cheia fica na ponta, aponta para fora do segundo vértice e o caminho sai da base dela', () => {
    const g = leaderGeometry(leaderOf([[0, 0], [10, 0], [10, 5]]), 2)!;
    expect(g.spline).toBe(false);
    const [c1, tip, c2] = g.arrow!;
    near(tip, [0, 0]);
    // A base fica a `size` da ponta, para o lado do segundo vértice; as duas pontas da base simétricas.
    expect(c1[0]).toBeCloseTo(2, 9);
    expect(c2[0]).toBeCloseTo(2, 9);
    expect(c1[1]).toBeCloseTo(-c2[1], 9);
    // A meia largura é o seno de metade do ângulo da seta (18,92°) vezes o comprimento.
    expect(Math.abs(c1[1])).toBeCloseTo(Math.sin(((18.924644 / 2) * Math.PI) / 180) * 2, 9);
    near(g.path[0]!, [2, 0]);
    expect(g.path).toHaveLength(3);
  });

  it('com a seta maior que o primeiro segmento, o caminho não troca o primeiro vértice', () => {
    const g = leaderGeometry(leaderOf([[0, 0], [1, 0]]), 5)!;
    near(g.path[0]!, [0, 0]);
    expect(g.arrow).not.toBeNull();
  });

  it('sem seta, ou com seta de tamanho 0, só o caminho', () => {
    expect(leaderGeometry(leaderOf([[0, 0], [10, 0]], { arrow: false }), 2)!.arrow).toBeNull();
    const none = leaderGeometry(leaderOf([[0, 0], [10, 0]]), 0)!;
    expect(none.arrow).toBeNull();
    near(none.path[0]!, [0, 0]);
  });

  it('a spline por ajuste tem o caminho todo e a seta, sem mexer no primeiro vértice', () => {
    const g = leaderGeometry(leaderOf([[0, 0], [10, 10], [20, 0]], { spline: true }), 2)!;
    expect(g.spline).toBe(true);
    near(g.path[0]!, [0, 0]);
    expect(g.arrow).not.toBeNull();
  });

  it('vértices repetidos contam um só; menos de dois distintos não dão nada', () => {
    expect(leaderGeometry(leaderOf([[1, 1], [1, 1]]), 2)).toBeNull();
    expect(leaderGeometry(leaderOf([[1, 1]]), 2)).toBeNull();
    expect(leaderGeometry(leaderOf([[0, 0], [0, 0], [10, 0]]), 2)!.path).toHaveLength(2);
  });

  it('a seta que aponta na vertical e na diagonal tem a mesma forma, girada', () => {
    const v = leaderGeometry(leaderOf([[0, 0], [0, 10]]), 2)!.arrow!;
    near(v[0], [Math.abs(v[0][0]), 2]);
    expect(Math.abs(v[0][0])).toBeCloseTo(Math.sin(((18.924644 / 2) * Math.PI) / 180) * 2, 9);
    const d = leaderGeometry(leaderOf([[0, 0], [10, 10]]), 2)!.arrow!;
    expect(Math.hypot(d[0][0] - d[1][0], d[0][1] - d[1][1])).toBeCloseTo(Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]), 9);
  });
});

describe('a dica de escala das curvas', () => {
  const hints = (blocks: string[], entities: string): ReadonlyMap<string, number> => {
    const r = read(dxfFile(entities, [0, 0, 100, 100], blocks));
    return blockScaleHints(r.blocks, r.entities);
  };

  it('o expoente cobre a maior escala em que o bloco é usado, e o que não passa de 1 fica em 0', () => {
    const blocks = [block('A', [0, 0], line(0, 0, 1, 1)), block('B', [0, 0], line(0, 0, 1, 1))];
    const h = hints(blocks, insert('A') + insert('A', { scale: 3 }) + insert('B', { scale: 0.25 }));
    expect(h.get('A')).toBe(2);
    expect(h.get('B')).toBe(0);
  });

  it('a escala se multiplica pelos blocos aninhados e passa pelo bloco anônimo', () => {
    const blocks = [block('Folha', [0, 0], line(0, 0, 1, 1)), block('Meio', [0, 0], insert('Folha', { scale: 4 })), block('*U1', [0, 0], insert('Meio', { scale: 2 }))];
    const h = hints(blocks, insert('*U1', { scale: 2 }));
    // Meio: 2 · 2 = 4 → 2^2; Folha: 4 · 4 = 16 → 2^4.
    expect(h.get('MEIO')).toBe(2);
    expect(h.get('FOLHA')).toBe(4);
  });

  it('o ciclo e o bloco que falta não travam', () => {
    const blocks = [block('A', [0, 0], insert('B', { scale: 2 })), block('B', [0, 0], insert('A', { scale: 2 }))];
    const h = hints(blocks, insert('A') + insert('FALTA', { scale: 9 }));
    expect(h.get('A')).toBe(0);
    expect(h.get('B')).toBe(1);
    expect(h.has('FALTA')).toBe(false);
  });

  it('o expoente tem teto', () => {
    const h = hints([block('A', [0, 0], line(0, 0, 1, 1))], insert('A', { scale: 1e9 }));
    expect(h.get('A')).toBe(16);
  });
});

describe('os limites e a escala', () => {
  it('largestScale dá o maior valor singular da parte linear', () => {
    expect(largestScale(IDENTITY)).toBeCloseTo(1, 12);
    expect(largestScale({ a: 3, b: 0, c: 0, d: 2, tx: 0, ty: 0 })).toBeCloseTo(3, 12);
    expect(largestScale({ a: 0, b: 2, c: -5, d: 0, tx: 9, ty: 9 })).toBeCloseTo(5, 12);
  });

  it('o limite de aninhamento deixa folga para o grupo do arquivo e o texto sublinhado', () => {
    expect(DXF_BLOCK_NESTING_LIMIT).toBe(96);
    expect(DXF_EXPANDED_LIMIT).toBe(100_000);
    expect(DXF_EDGES_PER_WEIGHT).toBe(5);
  });
});
