import { describe, expect, it } from 'vitest';
import { ACAD_VERSION, acad, arc, attdef, attrib, block, circle, dimension, dimstyle, dxfFile, ellipse, hatch, insert, leader, line, lwpolyline, mtext, pair, polyline, seqend, solid, spline, style, text, withNormal, withPaint } from './dxfFixtures';
import { DXF_ENTITY_LIMIT, DXF_FONT_NAME_LIMIT, DXF_NOTE_TYPE_LIMIT, DXF_SEGMENT_LIMIT, DXF_SPLINE_MAX_DEGREE, DXF_TEXT_CHARACTER_LIMIT, dxfHeaderEncoding, parseDxf, type DxfEntity, type DxfParsed } from './dxfParse';

function parsed(source: string): DxfParsed {
  const r = parseDxf(source);
  if (!r.ok) throw new Error(`recusado: ${r.failure.kind}`);
  return r.parsed;
}

describe('pares do texto', () => {
  it('lê CRLF, LF, espaços antes do código e comentários 999 em qualquer lugar', () => {
    const base = dxfFile(line(0, 0, 100, 50));
    const crlf = base.replace(/\n/g, '\r\n');
    const padded = base.replace(/^(\d+)$/gm, '  $1');
    const noted = '999\nfeito por um programa\n' + base.replace('LINE\n', 'LINE\n999\ncomentário\n');
    for (const source of [base, crlf, padded, noted]) {
      const p = parsed(source);
      expect(p.entities).toEqual([{ kind: 'line', color: null, a: [0, 0], b: [100, 50] }]);
      expect(p.extents).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 100 });
    }
  });

  it('não pede a versão nem o EOF no fim', () => {
    const semEof = dxfFile(line(0, 0, 1, 1)).replace(pair(0, 'EOF'), '');
    expect(parsed(semEof).entities).toHaveLength(1);
    const semVersao = dxfFile(line(0, 0, 1, 1)).replace(pair(9, '$ACADVER') + pair(1, ACAD_VERSION), '');
    expect(parsed(semVersao).entities).toHaveLength(1);
    const inventada = dxfFile(line(0, 0, 1, 1)).replace(ACAD_VERSION, 'AC' + '9999');
    expect(parsed(inventada).entities).toHaveLength(1);
  });

  it('o primeiro par tem de ser 0 SECTION', () => {
    for (const source of ['', 'lixo qualquer\nnão é um arquivo', 'AutoCAD Binary DXF\r\n\u001a\u0000\u0000', pair(0, 'LINE') + pair(10, 0), pair(2, 'HEADER') + pair(0, 'SECTION'), '\n\n', '0\n']) {
      const r = parseDxf(source);
      expect(r.ok, JSON.stringify(source)).toBe(false);
      if (!r.ok) expect(r.failure).toEqual({ kind: 'notDxf' });
    }
    // O comentário antes não conta como primeiro par.
    expect(parseDxf('999\nx\n' + dxfFile('')).ok).toBe(true);
  });
});

describe('extensões do cabeçalho', () => {
  it('lê o mínimo e o máximo', () => {
    expect(parsed(dxfFile('', [-5, 2.5, 20, 10])).extents).toEqual({ minX: -5, minY: 2.5, maxX: 20, maxY: 10 });
  });

  it('ausentes, não finitas, invertidas ou de tamanho zero dão null', () => {
    expect(parsed(dxfFile('', null)).extents).toBeNull();
    expect(parsed(dxfFile('', [1e20, 1e20, -1e20, -1e20])).extents).toBeNull();
    expect(parsed(dxfFile('', [10, 0, 0, 100])).extents).toBeNull();
    expect(parsed(dxfFile('', [5, 5, 5, 5])).extents).toBeNull();
    expect(parsed(dxfFile('', [0, 0, 100, 100]).replace(pair(10, 100), pair(10, 'abc'))).extents).toBeNull();
    // Um eixo sem tamanho basta se o outro tem.
    expect(parsed(dxfFile('', [0, 5, 100, 5])).extents).toEqual({ minX: 0, minY: 5, maxX: 100, maxY: 5 });
  });

  it('só as variáveis das extensões contam: o 10 e o 20 de outras variáveis não', () => {
    const source = pair(0, 'SECTION') + pair(2, 'HEADER') + pair(9, '$INSBASE') + pair(10, 9) + pair(20, 9) + pair(9, '$EXTMIN') + pair(10, 1) + pair(20, 2) + pair(9, '$LIMMAX') + pair(10, 500) + pair(20, 500) + pair(9, '$EXTMAX') + pair(10, 11) + pair(20, 12) + pair(0, 'ENDSEC') + pair(0, 'EOF');
    expect(parsed(source).extents).toEqual({ minX: 1, minY: 2, maxX: 11, maxY: 12 });
  });
});

describe('entidades', () => {
  it('lê LINE, CIRCLE, ARC e TEXT com a cor do 62', () => {
    const p = parsed(dxfFile(line(1, 2, 3, 4, 5) + circle(10, 20, 30, 1) + arc(0, 0, 5, 10, 80) + text('Oi', 7, 8, 2.5, { halign: 1, align: [9, 9], rotation: 30, widthFactor: 2 })));
    expect(p.entities).toEqual([
      { kind: 'line', color: 5, a: [1, 2], b: [3, 4] },
      { kind: 'circle', color: 1, center: [10, 20], radius: 30 },
      { kind: 'arc', color: null, center: [0, 0], radius: 5, start: 10, end: 80 },
      { kind: 'text', color: null, text: 'Oi', style: '', height: 2.5, insert: [7, 8], align: [9, 9], halign: 1, valign: 0, rotation: 30, widthFactor: 2, oblique: 0, flags: 0 },
    ]);
  });

  it('o texto sem alinhamento, giro e largura tem os padrões; sem o segundo ponto, align é null', () => {
    const [t] = parsed(dxfFile(text('x', 1, 2, 3))).entities;
    expect(t).toMatchObject({ halign: 0, valign: 0, rotation: 0, widthFactor: 1, oblique: 0, flags: 0, style: '', align: null });
  });

  it('POLYLINE junta os VERTEX, fecha pelo bit 1 e ignora malha', () => {
    const open = parsed(dxfFile(polyline([[0, 0], [10, 0, 1], [10, 10]], { width: 3 }))).entities;
    expect(open).toEqual([{ kind: 'polyline', color: null, closed: false, width: 3, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10, bulge: 0 }] }]);
    const closed = parsed(dxfFile(polyline([[0, 0], [10, 0], [10, 10]], { closed: true }))).entities[0];
    expect(closed).toMatchObject({ kind: 'polyline', closed: true, width: 0 });
    // Malha (16) e polyface (64) não entram; a 3D (8) entra.
    const flagged = (flags: number): string => dxfFile(polyline([[0, 0], [10, 0]])).replace(pair(70, 0) + pair(0, 'VERTEX'), pair(70, flags) + pair(0, 'VERTEX'));
    expect(parsed(flagged(16)).entities).toEqual([]);
    expect(parsed(flagged(64)).entities).toEqual([]);
    expect(parsed(flagged(8)).entities).toHaveLength(1);
  });

  it('as entidades que não desenha são puladas e a leitura segue', () => {
    const skipped = pair(0, 'POINT') + pair(10, 1) + pair(20, 1) + pair(0, 'XLINE') + pair(1, 'x') + pair(0, 'HATCH');
    expect(parsed(dxfFile(skipped + line(0, 0, 5, 5))).entities).toEqual([{ kind: 'line', color: null, a: [0, 0], b: [5, 5] }]);
    // O SOLID e a LWPOLYLINE já entram, mesmo com poucos campos.
    const few = parsed(dxfFile(pair(0, 'SOLID') + pair(10, 0) + pair(20, 0) + pair(0, 'LWPOLYLINE') + pair(90, 2) + pair(10, 0) + pair(20, 0)));
    expect(few.entities.map((e) => e.kind)).toEqual(['solid', 'lwpolyline']);
  });

  it('o último valor de um código repetido vale e códigos que não conhece são pulados', () => {
    const source = dxfFile(pair(0, 'LINE') + pair(8, 'camada') + pair(6, 'DASHED') + pair(39, 5) + pair(210, 0) + pair(220, 0) + pair(230, -1) + pair(10, 1) + pair(10, 2) + pair(20, 3) + pair(30, 9) + pair(11, 4) + pair(21, 5) + pair(31, 9));
    expect(parsed(source).entities).toEqual([{ kind: 'line', color: null, a: [2, 3], b: [4, 5] }]);
  });
});

describe('INSERT', () => {
  it('a leitura segue depois do INSERT de bloco definido e guarda o que ele diz', () => {
    const p = parsed(dxfFile(line(0, 0, 1, 1) + insert('B', { x: 5, y: 6, scaleX: 2, scaleY: -3, rotation: 30 }) + line(5, 5, 6, 6), [0, 0, 100, 100], ['B']));
    expect(p.entities.map((e) => e.kind)).toEqual(['line', 'insert', 'line']);
    expect(p.entities[1]).toMatchObject({ kind: 'insert', block: 'B', insert: [5, 6], scale: [2, -3], rotation: 30, columns: 1, rows: 1, attribs: [] });
  });

  it('o INSERT sem escala vale 1, sem giro 0, e o nome é guardado como veio', () => {
    const p = parsed(dxfFile(insert('Bloco A')));
    expect(p.entities).toEqual([expect.objectContaining({ kind: 'insert', block: 'Bloco A', insert: [0, 0], scale: [1, 1], rotation: 0 })]);
  });

  it('a extrusão e a pintura do INSERT vão com ele', () => {
    const p = parsed(dxfFile(insert('B', { normal: [0, 0, -1], color: 1, rgb: 0x112233, transparency: 0x02000080 })));
    expect(p.entities[0]).toMatchObject({ kind: 'insert', normal: [0, 0, -1], color: 1, rgb: 0x112233, transparency: 0x02000080 });
  });

  it('o MINSERT guarda colunas, linhas e espaçamentos; o que é menor que 1 vale 1', () => {
    const p = parsed(dxfFile(insert('B', { columns: 3, rows: 2, columnSpacing: 10, rowSpacing: 20 }) + insert('B', { columns: 0, rows: -4, columnSpacing: 5 })));
    expect(p.entities[0]).toMatchObject({ columns: 3, rows: 2, columnSpacing: 10, rowSpacing: 20 });
    expect(p.entities[1]).toMatchObject({ columns: 1, rows: 1, columnSpacing: 5, rowSpacing: 0 });
  });

  it('os ATTRIB depois do INSERT vão com ele até o SEQEND; ATTDEF do bloco não entra', () => {
    const attribs = [attrib('um', 1, 2, 3, { tag: 'A' }), attrib('dois', 4, 5, 6, { tag: 'B', flags: 1 }), attrib('três', 7, 8, 9, { tag: 'C', valign: 3, multiline: true })];
    const source = dxfFile(insert('B', { attribs }) + line(0, 0, 1, 1), [0, 0, 100, 100], [block('B', [0, 0], line(0, 0, 10, 0) + attdef('molde', 0, 0, 2))]);
    const p = parsed(source);
    expect(p.entities.map((e) => e.kind)).toEqual(['insert', 'line']);
    const found = p.entities[0] as Extract<DxfEntity, { kind: 'insert' }>;
    expect(found.attribs.map((a) => [a.text, a.invisible, a.multiline, a.height])).toEqual([['um', false, false, 3], ['dois', true, false, 6], ['três', false, true, 9]]);
    expect(found.attribs[2]!.valign).toBe(3);
    // O ATTDEF dentro do bloco é só o molde: nem entra no bloco nem dá nota.
    expect(p.blocks.get('B')!.entities.map((e) => e.kind)).toEqual(['line']);
    expect(p.notes).toEqual([]);
  });

  it('o ATTDEF solto no ENTITIES continua não lido', () => {
    const p = parsed(dxfFile(attdef('molde', 0, 0, 2) + line(0, 0, 1, 1)));
    expect(p.entities.map((e) => e.kind)).toEqual(['line']);
    expect(p.notes).toEqual([{ kind: 'unread', type: 'ATTDEF', count: 1 }]);
  });

  it('o INSERT com o SEQEND sem ATTRIB e o sem SEQEND leem igual', () => {
    const a = parsed(dxfFile(insert('B') + seqend() + line(5, 5, 6, 6))).entities.map((e) => e.kind);
    const b = parsed(dxfFile(insert('B') + line(5, 5, 6, 6))).entities.map((e) => e.kind);
    expect(a).toEqual(['insert', 'line']);
    expect(b).toEqual(['insert', 'line']);
  });

  it('o bloco que insere a si mesmo é lido uma vez (o conteúdo é só dado)', () => {
    const source = dxfFile(insert('A'), [0, 0, 100, 100], [block('A', [0, 0], insert('A') + line(0, 0, 1, 1))]);
    const p = parsed(source);
    expect(p.blocks.get('A')!.entities.map((e) => e.kind)).toEqual(['insert', 'line']);
  });
});

describe('BLOCK', () => {
  it('lê o conteúdo dos blocos, o ponto base e as flags', () => {
    const blocks = [
      block('Um', [10, 20], line(0, 0, 5, 5) + circle(1, 1, 2)),
      block('*U1', [0, 0], line(1, 1, 2, 2), 1),
      block('Ext', [0, 0], '', 4, pair(1, 'c:\\x.dwg')),
    ];
    const p = parsed(dxfFile(line(0, 0, 1, 1), [0, 0, 100, 100], blocks));
    expect([...p.blocks.keys()]).toEqual(['UM', '*U1', 'EXT']);
    const um = p.blocks.get('UM')!;
    expect(um).toMatchObject({ name: 'Um', base: [10, 20], xref: false });
    expect(um.entities.map((e) => e.kind)).toEqual(['line', 'circle']);
    expect(p.blocks.get('*U1')!.entities).toHaveLength(1);
    expect(p.blocks.get('EXT')).toMatchObject({ xref: true, entities: [] });
  });

  it('os blocos de layout não são guardados', () => {
    const blocks = [block('*Model_Space', [0, 0], line(0, 0, 1, 1)), block('*Paper_Space', [0, 0], line(0, 0, 1, 1)), block('*PAPER_SPACE0', [0, 0], ''), block('$MODEL_SPACE', [0, 0], ''), block('A', [0, 0], line(0, 0, 1, 1))];
    expect([...parsed(dxfFile('', [0, 0, 1, 1], blocks)).blocks.keys()]).toEqual(['A']);
  });

  it('o nome do bloco vale sem maiúsculas e com espaços nas pontas; o último de nome igual vale', () => {
    const blocks = [block(' a ', [0, 0], line(0, 0, 1, 1)), block('A', [3, 3], line(0, 0, 2, 2) + line(1, 1, 3, 3))];
    const p = parsed(dxfFile('', [0, 0, 5, 5], blocks));
    expect(p.blocks.size).toBe(1);
    expect(p.blocks.get('A')).toMatchObject({ base: [3, 3] });
    expect(p.blocks.get('A')!.entities).toHaveLength(2);
  });

  it('o que o bloco não lê entra nas notas dele e só vale quando ele é alcançado', () => {
    const p = parsed(dxfFile(line(0, 0, 1, 1), [0, 0, 5, 5], [block('A', [0, 0], pair(0, 'WIPEOUT') + line(0, 0, 1, 1))]));
    expect(p.notes).toEqual([]);
    expect(p.blocks.get('A')!.notes).toEqual([{ kind: 'unread', type: 'WIPEOUT', count: 1 }]);
  });

  it('o bloco sem ENDBLK termina no ENDSEC e o seguinte começa onde o BLOCK aparece', () => {
    const cru = pair(0, 'SECTION') + pair(2, 'BLOCKS') + pair(0, 'BLOCK') + pair(2, 'A') + pair(10, 0) + pair(20, 0) + line(0, 0, 1, 1) + pair(0, 'BLOCK') + pair(2, 'B') + line(0, 0, 2, 2) + pair(0, 'ENDSEC');
    const source = dxfFile(line(0, 0, 1, 1)).replace(pair(0, 'SECTION') + pair(2, 'ENTITIES'), cru + pair(0, 'SECTION') + pair(2, 'ENTITIES'));
    const p = parsed(source);
    expect([...p.blocks.keys()]).toEqual(['A', 'B']);
    expect(p.entities).toHaveLength(1);
  });
});

describe('DIMENSION, LEADER e DIMSTYLE', () => {
  it('lê DIMENSION, ARC_DIMENSION e LEADER', () => {
    const entities =
      dimension('*D1', { offset: [3, 4] }) +
      dimension('*D2', { type: 'ARC_DIMENSION', color: 1 }) +
      dimension('*D3', { type: 'LARGE_RADIAL_DIMENSION' }) +
      leader([[0, 0], [10, 0], [10, 5]], { dimstyle: 'Meu', arrow: true }) +
      leader([[0, 0], [10, 0]], { arrow: false, spline: true });
    const p = parsed(dxfFile(entities));
    expect(p.entities).toEqual([
      expect.objectContaining({ kind: 'dimension', type: 'DIMENSION', block: '*D1', offset: [3, 4] }),
      expect.objectContaining({ kind: 'dimension', type: 'ARC_DIMENSION', block: '*D2', offset: [0, 0], color: 1 }),
      expect.objectContaining({ kind: 'dimension', type: 'LARGE_RADIAL_DIMENSION', block: '*D3' }),
      expect.objectContaining({ kind: 'leader', vertices: [[0, 0], [10, 0], [10, 5]], dimstyle: 'Meu', arrow: true, spline: false }),
      expect.objectContaining({ kind: 'leader', vertices: [[0, 0], [10, 0]], dimstyle: 'Standard', arrow: false, spline: true }),
    ]);
    expect(p.notes).toEqual([]);
  });

  it('o vértice do LEADER conta no limite de pontos', () => {
    const many: [number, number][] = [];
    for (let i = 0; i < 20; i++) many.push([i, i]);
    expect(parsed(dxfFile(leader(many))).entities).toHaveLength(1);
  });

  it('lê o DIMSTYLE: tamanho da seta e escala, com os padrões de 0,18 e 1; o nome vale sem maiúsculas', () => {
    const p = parsed(dxfFile('', [0, 0, 1, 1], [], { dimStyles: [dimstyle('Meu', { arrowSize: 3, scale: 2 }), dimstyle('Nu')] }));
    expect(p.dimStyles.get('MEU')).toEqual({ arrowSize: 3, scale: 2 });
    expect(p.dimStyles.get('NU')).toEqual({ arrowSize: 0.18, scale: 1 });
  });

  it('o $DIMASZ e o $DIMSCALE do cabeçalho valem para quem não tem estilo; sem eles, 2,5 e 1', () => {
    expect(parsed(dxfFile('', [0, 0, 1, 1], [], { dimasz: 4, dimscale: 3 })).dimDefaults).toEqual({ arrowSize: 4, scale: 3 });
    expect(parsed(dxfFile('')).dimDefaults).toEqual({ arrowSize: 2.5, scale: 1 });
  });
});

describe('malformado', () => {
  it('código que não é inteiro pára e guarda a entidade em leitura com o que veio', () => {
    const source = dxfFile(line(0, 0, 10, 0) + 'xx lixo\n' + pair(0, 'LINE'));
    expect(parsed(source).entities).toEqual([{ kind: 'line', color: null, a: [0, 0], b: [10, 0] }]);
    // O CIRCLE sem o 40 tem raio 0.
    const cortado = pair(0, 'SECTION') + pair(2, 'ENTITIES') + pair(0, 'CIRCLE') + pair(10, 5) + pair(20, 5) + 'x\n';
    expect(parsed(pair(0, 'SECTION') + pair(2, 'HEADER') + pair(0, 'ENDSEC') + cortado).entities).toEqual([{ kind: 'circle', color: null, center: [5, 5], radius: 0 }]);
  });

  it('o fim do texto no meio de um par pára com o que veio', () => {
    const source = dxfFile(line(0, 0, 10, 0) + pair(0, 'LINE') + pair(10, 3)).slice(0, -(pair(0, 'ENDSEC') + pair(0, 'EOF')).length) + '20\n';
    expect(parsed(source).entities).toHaveLength(2);
  });

  it('valor que não é número num código usado pára e descarta a entidade em leitura', () => {
    const source = dxfFile(line(0, 0, 10, 0) + pair(0, 'LINE') + pair(10, 'abc') + pair(20, 0) + pair(11, 5) + pair(21, 5) + line(1, 1, 2, 2));
    expect(parsed(source).entities).toEqual([{ kind: 'line', color: null, a: [0, 0], b: [10, 0] }]);
    for (const bad of ['NaN', 'Infinity', '1e999', '', '0x10', '1,5']) {
      expect(parsed(dxfFile(line(0, 0, 1, 1) + pair(0, 'LINE') + pair(10, bad) + pair(20, 0))).entities, JSON.stringify(bad)).toHaveLength(1);
    }
  });

  it('o número com espaços nas pontas e em notação científica vale', () => {
    expect(parsed(dxfFile(pair(0, 'LINE') + pair(10, '  1.5E+1 ') + pair(20, '-.5') + pair(11, '+2') + pair(21, '3.'))).entities).toEqual([{ kind: 'line', color: null, a: [15, -0.5], b: [2, 3] }]);
  });
});

describe('limites da contagem', () => {
  it('mais entidades que o limite é recusado na hora', () => {
    const many = line(0, 0, 1, 1).repeat(DXF_ENTITY_LIMIT + 1);
    const r = parseDxf(dxfFile(many));
    expect(r).toEqual({ ok: false, failure: { kind: 'entities' } });
    expect(parseDxf(dxfFile(line(0, 0, 1, 1).repeat(DXF_ENTITY_LIMIT))).ok).toBe(true);
  });

  it('mais VERTEX que o limite é recusado', () => {
    const vertices = Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i): [number, number] => [i, 0]);
    expect(parseDxf(dxfFile(polyline(vertices)))).toEqual({ ok: false, failure: { kind: 'segments' } });
  });

  it('mais letras de TEXT que o limite é recusado', () => {
    const r = parseDxf(dxfFile(text('x'.repeat(DXF_TEXT_CHARACTER_LIMIT + 1), 0, 0, 1)));
    expect(r).toEqual({ ok: false, failure: { kind: 'characters' } });
    expect(parseDxf(dxfFile(text('x'.repeat(DXF_TEXT_CHARACTER_LIMIT), 0, 0, 1))).ok).toBe(true);
  });
});

describe('versão e página de código (dxfHeaderEncoding)', () => {
  const latin = (version: string | null, codepage?: string): string => dxfFile(line(0, 0, 1, 1), [0, 0, 1, 1], [], { version, ...(codepage !== undefined ? { codepage } : {}) });

  it('UTF-8 de R2007 em diante, $DWGCODEPAGE até R2004, windows-1252 sem ele ou desconhecido', () => {
    for (const v of [acad(1021), acad(1024), acad(1027), acad(1032)]) expect(dxfHeaderEncoding(latin(v, 'ANSI_1251')), v).toBe('utf-8');
    for (const v of [acad(1009), acad(1015), acad(1018), null]) expect(dxfHeaderEncoding(latin(v, 'ANSI_1251')), String(v)).toBe('windows-1251');
    for (const [page, label] of [
      ['ANSI_874', 'windows-874'],
      ['ANSI_1250', 'windows-1250'],
      ['ANSI_1252', 'windows-1252'],
      ['ansi_1258', 'windows-1258'],
      ['ANSI_932', 'shift_jis'],
      ['ANSI_936', 'gbk'],
      ['ANSI_949', 'euc-kr'],
      ['ANSI_950', 'big5'],
    ] as const) {
      expect(dxfHeaderEncoding(latin(acad(1018), page)), page).toBe(label);
      // O rótulo vale para o decodificador do ambiente.
      expect(() => new TextDecoder(label), label).not.toThrow();
    }
    for (const odd of [undefined, 'ANSI_1259', 'ANSI_1', 'DOS850', 'lixo', 'ANSI_12521']) expect(dxfHeaderEncoding(latin(acad(1015), odd)), String(odd)).toBe('windows-1252');
    expect(dxfHeaderEncoding('')).toBe('windows-1252');
    expect(dxfHeaderEncoding('texto qualquer\nsem pares')).toBe('windows-1252');
  });

  it('só a seção HEADER conta e a leitura segue linear (a versão fora dele não vale)', () => {
    const outside = pair(0, 'SECTION') + pair(2, 'ENTITIES') + pair(9, '$ACADVER') + pair(1, acad(1032)) + pair(0, 'ENDSEC') + pair(0, 'EOF');
    expect(dxfHeaderEncoding(outside)).toBe('windows-1252');
    // O $ACADVER de uma entidade (código 1) não é o do cabeçalho.
    const text1 = dxfFile(text(acad(1032), 0, 0, 1));
    expect(dxfHeaderEncoding(text1.replace(pair(9, '$ACADVER') + pair(1, ACAD_VERSION), ''))).toBe('windows-1252');
    expect(dxfHeaderEncoding('0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1032\n0\nENDSEC\n'.repeat(1))).toBe('utf-8');
  });
});

describe('cor verdadeira e transparência', () => {
  it('420 e 440 entram nas entidades que desenham, ao lado do 62, e só quando vieram', () => {
    const p = parsed(
      dxfFile(
        withPaint(line(0, 0, 1, 1), { color: 3, rgb: 0x112233, transparency: 0x02000080 }) +
          withPaint(circle(5, 5, 2), { rgb: 0xff0000 }) +
          withPaint(arc(0, 0, 5, 0, 90), { transparency: 0x01000000 }) +
          withPaint(polyline([[0, 0], [5, 5]]), { rgb: 0x00ff00 }),
      ),
    );
    expect(p.entities).toEqual([
      { kind: 'line', color: 3, rgb: 0x112233, transparency: 0x02000080, a: [0, 0], b: [1, 1] },
      { kind: 'circle', color: null, rgb: 0xff0000, center: [5, 5], radius: 2 },
      { kind: 'arc', color: null, transparency: 0x01000000, center: [0, 0], radius: 5, start: 0, end: 90 },
      { kind: 'polyline', color: null, rgb: 0x00ff00, closed: false, width: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 5, y: 5, bulge: 0 }] },
    ]);
    // O 420 é 0xRRGGBB: o que passa de 24 bits é cortado.
    expect(parsed(dxfFile(withPaint(line(0, 0, 1, 1), { rgb: 0x7f112233 }))).entities[0]).toMatchObject({ rgb: 0x112233 });
  });

  it('o TEXT leva o índice, a cor verdadeira e a transparência como as outras entidades', () => {
    const [t] = parsed(dxfFile(withPaint(text('x', 0, 0, 1), { color: 1, rgb: 0x112233, transparency: 0x02000080 }))).entities;
    expect(t).toEqual({ kind: 'text', color: 1, rgb: 0x112233, transparency: 0x02000080, text: 'x', style: '', height: 1, insert: [0, 0], align: null, halign: 0, valign: 0, rotation: 0, widthFactor: 1, oblique: 0, flags: 0 });
  });

  it('420 ou 440 malformado pára a leitura como qualquer valor usado', () => {
    const bad = dxfFile(line(0, 0, 1, 1) + pair(0, 'LINE') + pair(420, 'cor') + pair(10, 3));
    expect(parsed(bad).entities).toHaveLength(1);
  });
});

describe('LWPOLYLINE', () => {
  it('vértices com o bulge do vértice, fechada pelo 70, largura 43, elevação e extrusão; 40 e 41 do vértice lidos e descartados', () => {
    const p = parsed(dxfFile(withNormal(lwpolyline([[0, 0, 1], [10, 0], [10, 10, -0.5]], { closed: true, width: 2, elevation: 7, vertexWidths: [3, 4] }), [0, 0, -1])));
    expect(p.entities).toEqual([
      {
        kind: 'lwpolyline',
        color: null,
        closed: true,
        width: 2,
        elevation: 7,
        normal: [0, 0, -1],
        vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0, bulge: 0 }, { x: 10, y: 10, bulge: -0.5 }],
      },
    ]);
    // Sem largura, elevação, extrusão nem fechamento: os padrões; a extrusão (0, 0, 1) não aparece.
    const plain = parsed(dxfFile(withNormal(lwpolyline([[0, 0], [5, 5]]), [0, 0, 1]))).entities[0]!;
    expect(plain).toEqual({ kind: 'lwpolyline', color: null, closed: false, width: 0, elevation: 0, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 5, y: 5, bulge: 0 }] });
  });

  it('o 42 e o 20 sem vértice aberto são ignorados; valor malformado pára a leitura', () => {
    const odd = parsed(dxfFile(pair(0, 'LWPOLYLINE') + pair(42, 1) + pair(20, 3) + pair(10, 1) + pair(20, 2)));
    expect(odd.entities).toEqual([{ kind: 'lwpolyline', color: null, closed: false, width: 0, elevation: 0, vertices: [{ x: 1, y: 2, bulge: 0 }] }]);
    expect(parsed(dxfFile(line(0, 0, 1, 1) + pair(0, 'LWPOLYLINE') + pair(10, 'x') + line(0, 0, 2, 2))).entities).toHaveLength(1);
    expect(parsed(dxfFile(line(0, 0, 1, 1) + pair(0, 'LWPOLYLINE') + pair(40, 'x') + line(0, 0, 2, 2))).entities).toHaveLength(1);
  });
});

describe('ELLIPSE, SPLINE e SOLID', () => {
  it('ELLIPSE: centro, eixo maior relativo, razão, parâmetros em radianos (a volta inteira por padrão) e extrusão', () => {
    const e = parsed(dxfFile(withNormal(ellipse(10, 20, 5, 0, 0.5, 0.25, 3), [0, 0, -1]) + ellipse(0, 0, 1, 1, 1) + pair(0, 'ELLIPSE'))).entities;
    expect(e[0]).toEqual({ kind: 'ellipse', color: null, center: [10, 20], major: [5, 0], ratio: 0.5, start: 0.25, end: 3, normal: [0, 0, -1] });
    expect(e[1]).toMatchObject({ start: 0, end: 2 * Math.PI, ratio: 1 });
    // Sem nenhum dado: a entidade entra com o que é padrão (a conversão a recusa).
    expect(e[2]).toMatchObject({ kind: 'ellipse', center: [0, 0], major: [0, 0], ratio: 0, end: 2 * Math.PI });
  });

  it('SPLINE: grau, bits do 70, nós, pesos, controles, ajustes e tangentes', () => {
    const s = parsed(
      dxfFile(
        spline({ degree: 2, controls: [[0, 0], [5, 10], [10, 0]], knots: [0, 0, 0, 1, 1, 1], weights: [1, 0.7, 1], rational: true, closed: true, periodic: true, startTangent: [1, 2], endTangent: [3, 4], fit: [[1, 1], [2, 2]] }),
      ),
    ).entities[0]!;
    expect(s).toEqual({
      kind: 'spline',
      color: null,
      spline: {
        degree: 2,
        closed: true,
        periodic: true,
        rational: true,
        knots: [0, 0, 0, 1, 1, 1],
        weights: [1, 0.7, 1],
        controls: [[0, 0], [5, 10], [10, 0]],
        fit: [[1, 1], [2, 2]],
        startTangent: [1, 2],
        endTangent: [3, 4],
      },
    });
    const open = parsed(dxfFile(spline({ degree: 3, fit: [[0, 0], [1, 1]] }))).entities[0]!;
    expect(open).toMatchObject({ spline: { closed: false, periodic: false, rational: false, controls: [], knots: [], weights: [], startTangent: null, endTangent: null, fit: [[0, 0], [1, 1]] } });
  });

  it('SPLINE solta: o 42, o 43 e o 44 são tolerâncias, não pesos (o peso é só o 41)', () => {
    const rational = { degree: 2, controls: [[0, 0], [5, 10], [10, 0]] as [number, number][], knots: [0, 0, 0, 1, 1, 1], weights: [1, 0.7071, 1], rational: true };
    for (const tolerances of [[1e-7, 1e-7], [1e-7, 1e-7, 1e-7]] as const) {
      const s = parsed(dxfFile(spline({ ...rational, tolerances }))).entities[0]!;
      if (s.kind !== 'spline') throw new Error('sem spline');
      expect(s.spline.weights, String(tolerances)).toEqual([1, 0.7071, 1]);
      expect(s.spline.knots).toEqual([0, 0, 0, 1, 1, 1]);
    }
    // O valor malformado da tolerância pára a leitura, como em qualquer código numérico.
    expect(parsed(dxfFile(line(0, 0, 1, 1) + pair(0, 'SPLINE') + pair(42, 'x') + line(0, 0, 2, 2))).entities).toHaveLength(1);
  });

  it('SOLID: os quatro cantos na ordem do arquivo; sem o quarto, o terceiro; elevação e extrusão', () => {
    const [a, b] = parsed(dxfFile(solid([0, 0], [10, 0], [0, 10], [10, 10]) + withNormal(solid([0, 0], [10, 0], [5, 8]), [0, 0, -1]))).entities;
    expect(a).toEqual({ kind: 'solid', color: null, corners: [[0, 0], [10, 0], [0, 10], [10, 10]], elevation: 0 });
    expect(b).toEqual({ kind: 'solid', color: null, corners: [[0, 0], [10, 0], [5, 8], [5, 8]], elevation: 0, normal: [0, 0, -1] });
  });

  it('SPLINE com nós ou pesos demais fica com um a mais que o limite: nenhuma curva aceita (sem guardar milhões)', () => {
    const many = pair(0, 'SPLINE') + pair(71, 3) + pair(40, 0).repeat(DXF_SEGMENT_LIMIT + DXF_SPLINE_MAX_DEGREE + 50) + pair(41, 1).repeat(DXF_SEGMENT_LIMIT + DXF_SPLINE_MAX_DEGREE + 50);
    const s = parsed(dxfFile(many)).entities[0]!;
    if (s.kind !== 'spline') throw new Error('sem spline');
    expect(s.spline.knots).toHaveLength(DXF_SEGMENT_LIMIT + DXF_SPLINE_MAX_DEGREE + 2);
    expect(s.spline.weights).toHaveLength(DXF_SEGMENT_LIMIT + DXF_SPLINE_MAX_DEGREE + 2);
  });
});

describe('HATCH', () => {
  const rect = (x: number, y: number, w: number, h: number) => ({ polyline: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as [number, number][] });

  it('cabeçalho, contornos de polilinha (com e sem bulge, fechada ou não), estilo, elevação, extrusão e cor', () => {
    const e = parsed(
      dxfFile(
        withPaint(hatch([rect(0, 0, 10, 10), { polyline: [[2, 2, 1], [4, 2]], closed: false }, { polyline: [[5, 5], [6, 5], [6, 6, 0.5]], closed: true, flags: 16 }], { style: 1, elevation: 3, normal: [0, 0, -1] }), { rgb: 0xabcdef, transparency: 0x02000040 }),
      ),
    ).entities[0]!;
    expect(e).toEqual({
      kind: 'hatch',
      color: null,
      rgb: 0xabcdef,
      transparency: 0x02000040,
      style: 1,
      elevation: 3,
      normal: [0, 0, -1],
      loops: [
        { kind: 'polyline', closed: true, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 10, y: 0, bulge: 0 }, { x: 10, y: 10, bulge: 0 }, { x: 0, y: 10, bulge: 0 }] },
        { kind: 'polyline', closed: false, vertices: [{ x: 2, y: 2, bulge: 1 }, { x: 4, y: 2, bulge: 0 }] },
        { kind: 'polyline', closed: true, vertices: [{ x: 5, y: 5, bulge: 0 }, { x: 6, y: 5, bulge: 0 }, { x: 6, y: 6, bulge: 0.5 }] },
      ],
    });
    // Estilo fora de 0 a 2: normal.
    expect(parsed(dxfFile(hatch([rect(0, 0, 1, 1)], { style: 7 }))).entities[0]).toMatchObject({ style: 0 });
  });

  it('contornos de arestas: reta, arco nos dois sentidos, elipse e spline (com a contagem de ajustes e as origens do AutoCAD)', () => {
    const e = parsed(
      dxfFile(
        hatch([
          {
            edges: [
              { line: [0, 0, 10, 0] },
              { arc: { cx: 10, cy: 5, r: 5, start: 270, end: 90 } },
              { arc: { cx: 5, cy: 10, r: 5, start: 0, end: 180, ccw: false } },
              { ellipse: { cx: 0, cy: 5, mx: 0, my: 5, ratio: 0.4, start: 90, end: 270, ccw: true } },
              { spline: { degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], controls: [[0, 0], [1, 2], [2, 2], [3, 0]], weights: [1, 2, 3, 4], rational: true, periodic: true, startTangent: [1, 0], endTangent: [0, 1], fit: [[0, 0], [3, 0]] } },
            ],
          },
        ]),
      ),
    ).entities[0]!;
    if (e.kind !== 'hatch') throw new Error('sem hatch');
    const edges = (e.loops[0] as { edges: readonly unknown[] }).edges;
    expect(edges.slice(0, 4)).toEqual([
      { kind: 'line', a: [0, 0], b: [10, 0] },
      { kind: 'arc', center: [10, 5], radius: 5, start: 270, end: 90, ccw: true },
      { kind: 'arc', center: [5, 10], radius: 5, start: 0, end: 180, ccw: false },
      { kind: 'ellipse', center: [0, 5], major: [0, 5], ratio: 0.4, start: 90, end: 270, ccw: true },
    ]);
    expect(edges[4]).toEqual({
      kind: 'spline',
      spline: {
        degree: 3,
        closed: false,
        periodic: true,
        rational: true,
        knots: [0, 0, 0, 0, 1, 1, 1, 1],
        weights: [1, 2, 3, 4],
        controls: [[0, 0], [1, 2], [2, 2], [3, 0]],
        fit: [[0, 0], [3, 0]],
        startTangent: [1, 0],
        endTangent: [0, 1],
      },
    });
  });

  it('as origens do contorno (97 e 330) são lidas e a geometria é a gravada, exista ou não a entidade', () => {
    const e = parsed(dxfFile(hatch([{ ...rect(0, 0, 4, 4), sources: ['1A', '1B'] }, { edges: [{ line: [0, 0, 1, 1] }, { line: [1, 1, 0, 1] }], sources: ['FF'] }]) + line(0, 0, 1, 1))).entities;
    expect(e.map((x) => x.kind)).toEqual(['hatch', 'line']);
    // Uma spline de aresta sem a contagem de ajustes do AutoCAD, seguida da contagem de origens do caminho.
    const bare = hatch([{ edges: [{ spline: { degree: 2, knots: [0, 0, 0, 1, 1, 1], controls: [[0, 0], [1, 1], [2, 0]] } }, { line: [2, 0, 0, 0] }], sources: ['A', 'B'] }]);
    const noFit = bare.replace(pair(97, 0), '');
    expect(parsed(dxfFile(noFit)).entities[0]).toMatchObject({ kind: 'hatch' });
    expect(parsed(dxfFile(bare)).entities[0]).toMatchObject({ kind: 'hatch' });
  });

  it('padrão de linhas e gradiente não entram, com a nota; a leitura segue no próximo 0', () => {
    const p = parsed(dxfFile(hatch([rect(0, 0, 5, 5)], { solid: false }) + hatch([rect(0, 0, 5, 5)], { gradient: true }) + hatch([rect(0, 0, 5, 5)]) + line(0, 0, 3, 3)));
    expect(p.entities.map((e) => e.kind)).toEqual(['hatch', 'line']);
    expect(p.notes).toEqual([
      { kind: 'hatchPattern', type: 'HATCH', count: 1 },
      { kind: 'hatchGradient', type: 'HATCH', count: 1 },
    ]);
  });

  it('estrutura que não bate com as contagens tira o HATCH com a nota hatchBoundary e a leitura segue', () => {
    const good = hatch([rect(0, 0, 5, 5)]);
    const cases: Record<string, string> = {
      'vértice a menos': good.replace(pair(93, 4), pair(93, 5)),
      'vértice a mais': good.replace(pair(93, 4), pair(93, 3)),
      'caminho a mais': good.replace(pair(91, 1), pair(91, 2)),
      'sem os dados': pair(0, 'HATCH') + pair(8, '0'),
      'sem o código 92': good.replace(pair(92, 2), pair(93, 4)),
      'origens a mais': good.replace(pair(97, 0), pair(97, 3)),
      'aresta de tipo desconhecido': hatch([{ edges: [{ line: [0, 0, 1, 1] }] }]).replace(pair(72, 1), pair(72, 9)),
      'arestas a mais': hatch([{ edges: [{ line: [0, 0, 1, 1] }] }]).replace(pair(93, 1), pair(93, 2)),
    };
    for (const [label, source] of Object.entries(cases)) {
      const p = parsed(dxfFile(source + line(0, 0, 3, 3)));
      expect(p.entities.map((e) => e.kind), label).toEqual(['line']);
      expect(p.notes, label).toEqual([{ kind: 'hatchBoundary', type: 'HATCH', count: 1 }]);
    }
  });

  it('valor malformado numa contagem ou num ponto do contorno pára a leitura, como qualquer valor usado', () => {
    const good = hatch([rect(0, 0, 5, 5)]);
    const stopped = parsed(dxfFile(line(0, 0, 1, 1) + good.replace(pair(93, 4), pair(93, 'x')) + line(0, 0, 3, 3)));
    expect(stopped.entities.map((e) => e.kind)).toEqual(['line']);
    expect(parsed(dxfFile(line(0, 0, 1, 1) + good.replace(pair(10, 5), pair(10, 'x')) + line(0, 0, 3, 3))).entities.map((e) => e.kind)).toEqual(['line']);
  });
});

describe('notas da leitura', () => {
  it('um tipo não lido por linha com a contagem, na ordem do arquivo; SEQEND solto e entidades lidas não contam', () => {
    const entities = pair(0, 'RAY') + pair(1, 'a') + pair(0, 'XLINE') + pair(0, 'RAY') + pair(0, 'SEQEND') + pair(0, 'mesh') + line(0, 0, 1, 1) + pair(0, 'XLINE');
    expect(parsed(dxfFile(entities)).notes).toEqual([
      { kind: 'unread', type: 'RAY', count: 2 },
      { kind: 'unread', type: 'XLINE', count: 2 },
      { kind: 'unread', type: 'MESH', count: 1 },
    ]);
    expect(parsed(dxfFile(line(0, 0, 1, 1))).notes).toEqual([]);
  });

  it('só o ENTITIES conta: tipos que não existem lá, em BLOCKS ou em HEADER, não geram nota', () => {
    const source = dxfFile(line(0, 0, 1, 1), [0, 0, 1, 1], ['B']);
    expect(parsed(source).notes).toEqual([]);
  });

  it('nomes de tipo estranhos viram "?" e os tipos além de DXF_NOTE_TYPE_LIMIT somam em "other"', () => {
    const odd = pair(0, 'MIN\u00dcSCULA') + pair(0, 'X'.repeat(33)) + pair(0, 'A B') + pair(0, 'ok_1*$');
    expect(parsed(dxfFile(odd)).notes).toEqual([
      { kind: 'unread', type: '?', count: 3 },
      { kind: 'unread', type: 'OK_1*$', count: 1 },
    ]);
    let many = '';
    for (let i = 0; i < DXF_NOTE_TYPE_LIMIT + 3; i++) many += pair(0, `T${i}`);
    many += pair(0, 'T0');
    const notes = parsed(dxfFile(many)).notes;
    expect(notes).toHaveLength(DXF_NOTE_TYPE_LIMIT + 1);
    expect(notes[0]).toEqual({ kind: 'unread', type: 'T0', count: 2 });
    expect(notes.at(-1)).toEqual({ kind: 'unread', type: 'other', count: 3 });
  });

  it('POLYLINE de malha vira mesh', () => {
    const mesh = dxfFile(polyline([[0, 0], [10, 0]])).replace(pair(70, 0) + pair(0, 'VERTEX'), pair(70, 16) + pair(0, 'VERTEX'));
    expect(parsed(mesh).notes).toEqual([{ kind: 'mesh', type: 'POLYLINE', count: 1 }]);
  });
});

describe('contador de pontos', () => {
  it('vértices de LWPOLYLINE e de contorno de HATCH, arestas de HATCH e controles e ajustes de SPLINE somam no limite (recusa na hora)', () => {
    const lw = lwpolyline(Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i): [number, number] => [i, 0]));
    expect(parseDxf(dxfFile(lw))).toEqual({ ok: false, failure: { kind: 'segments' } });
    const ctrl = spline({ degree: 3, controls: Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i): [number, number] => [i, 0]) });
    expect(parseDxf(dxfFile(ctrl))).toEqual({ ok: false, failure: { kind: 'segments' } });
    const fit = spline({ degree: 3, fit: Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i): [number, number] => [i, 0]) });
    expect(parseDxf(dxfFile(fit))).toEqual({ ok: false, failure: { kind: 'segments' } });
    const hatchPoly = hatch([{ polyline: Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i): [number, number] => [i, i % 2]) }]);
    expect(parseDxf(dxfFile(hatchPoly))).toEqual({ ok: false, failure: { kind: 'segments' } });
    const hatchEdges = hatch([{ edges: Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i) => ({ line: [i, 0, i + 1, 0] as [number, number, number, number] })) }]);
    expect(parseDxf(dxfFile(hatchEdges))).toEqual({ ok: false, failure: { kind: 'segments' } });
    // A soma, não cada um: VERTEX e LWPOLYLINE juntos.
    const half = Array.from({ length: DXF_SEGMENT_LIMIT / 2 + 1 }, (_, i): [number, number] => [i, 0]);
    expect(parseDxf(dxfFile(polyline(half) + lwpolyline(half)))).toEqual({ ok: false, failure: { kind: 'segments' } });
    // No limite ainda cabe.
    expect(parseDxf(dxfFile(lwpolyline(Array.from({ length: DXF_SEGMENT_LIMIT }, (_, i): [number, number] => [i, 0])))).ok).toBe(true);
  });
});

describe('TEXT, MTEXT e estilos de texto', () => {
  it('TEXT: estilo, oblíquo, espelho, alinhamento vertical, segundo ponto ausente, extrusão e cor verdadeira; o valor cru do conteúdo', () => {
    const full = text('Ab%%c\\U+00E9', 1, 2, 3, { style: 'Cota', oblique: 15, flags: 6, halign: 4, valign: 2, align: [9, 8], rotation: 30, widthFactor: 0.5, color: 1, rgb: 0x112233, transparency: 0x02000080, normal: [0, 0, -1] });
    // O 39 (espessura) e o 30 (elevação) são lidos e descartados.
    const [t] = parsed(dxfFile(full + pair(39, 2) + pair(30, 7))).entities;
    expect(t).toEqual({
      kind: 'text',
      color: 1,
      rgb: 0x112233,
      transparency: 0x02000080,
      text: 'Ab%%c\\U+00E9',
      style: 'Cota',
      height: 3,
      insert: [1, 2],
      align: [9, 8],
      halign: 4,
      valign: 2,
      rotation: 30,
      widthFactor: 0.5,
      oblique: 15,
      flags: 6,
      normal: [0, 0, -1],
    });
    // Só o 11 ou só o 21 já é um segundo ponto (o que falta vale 0); a extrusão (0, 0, 1) não é guardada.
    const only11 = parsed(dxfFile(text('x', 1, 2, 3) + pair(11, 5))).entities[0];
    expect(only11).toMatchObject({ align: [5, 0] });
    expect(only11).not.toHaveProperty('normal');
    expect(parsed(dxfFile(withNormal(text('x', 0, 0, 1), [0, 0, 1]))).entities[0]).not.toHaveProperty('normal');
    // O valor malformado de um código que a leitura usa pára a leitura; o que veio completo antes fica.
    const stopped = parsed(dxfFile(line(0, 0, 1, 1) + text('x', 0, 0, 1) + pair(51, 'inclinado') + line(0, 0, 3, 3)));
    expect(stopped.entities.map((e) => e.kind)).toEqual(['line']);
  });

  it('MTEXT: conteúdo dos 3 e do 1, estilo, altura, caixa, entrelinha, anexo, direção, giro, colunas e fundo; depois do Embedded Object nada muda', () => {
    const content = 'A'.repeat(300) + 'B';
    const [m] = parsed(dxfFile(mtext(content, 5, 6, 2.5, { style: 'Corpo', width: 120, attachment: 5, drawingDirection: 3, direction: [0, 1], rotation: 0.5, lineSpacing: 1.5, background: 1, color: 2, rgb: 0x445566, normal: [0, 0, -1] }))).entities;
    // Os pedaços dos `3` na ordem e o `1` por último, crus.
    expect(m).toEqual({
      kind: 'mtext',
      color: 2,
      rgb: 0x445566,
      text: content,
      style: 'Corpo',
      height: 2.5,
      insert: [5, 6],
      width: 120,
      lineSpacing: 1.5,
      attachment: 5,
      direction: [0, 1],
      rotation: 0.5,
      drawingDirection: 3,
      columns: false,
      background: true,
      normal: [0, 0, -1],
    });
    // Os padrões.
    expect(parsed(dxfFile(mtext('x', 1, 2, 3))).entities[0]).toEqual({
      kind: 'mtext',
      color: null,
      text: 'x',
      style: '',
      height: 3,
      insert: [1, 2],
      width: 0,
      lineSpacing: 1,
      attachment: 1,
      direction: null,
      rotation: 0,
      drawingDirection: 1,
      columns: false,
      background: false,
    });
    // O fundo: o bit 1 (cor de fundo), o 2 (cor da janela) ou o 16 (moldura); os outros bits não.
    for (const [bits, expected] of [[0, false], [1, true], [2, true], [3, true], [4, false], [8, false], [16, true], [32, false]] as const) {
      expect(parsed(dxfFile(mtext('x', 0, 0, 1, { background: bits }))).entities[0], String(bits)).toMatchObject({ background: expected });
    }
    // Colunas: o `75`; o `50` que vem depois dele é altura de coluna e não muda o giro.
    expect(parsed(dxfFile(mtext('x', 0, 0, 1, { rotation: 30, columns: true }))).entities[0]).toMatchObject({ columns: true, rotation: 30 });
    // Depois do `101` (Embedded Object) só o `71` conta, como tipo de coluna; o resto é do objeto embutido.
    const embedded = (columnType: number): string =>
      pair(101, 'Embedded Object') + pair(70, 1) + pair(10, 1) + pair(20, 0) + pair(30, 0) + pair(11, 99) + pair(21, 99) + pair(40, 77) + pair(41, 88) + pair(42, 5) + pair(71, columnType) + pair(1, 'lixo') + pair(72, 4) + pair(50, 9);
    const withColumns = parsed(dxfFile(mtext('abc', 5, 6, 2.5, { width: 120, attachment: 3, extra: embedded(2) }))).entities[0];
    expect(withColumns).toMatchObject({ text: 'abc', insert: [5, 6], height: 2.5, width: 120, attachment: 3, direction: null, drawingDirection: 1, rotation: 0, columns: true });
    expect(parsed(dxfFile(mtext('abc', 5, 6, 2.5, { extra: embedded(0) }))).entities[0]).toMatchObject({ text: 'abc', columns: false, attachment: 1 });
    // O valor malformado de um código usado pára a leitura.
    const bad = parsed(dxfFile(line(0, 0, 1, 1) + mtext('x', 0, 0, 1) + pair(41, 'larga') + line(0, 0, 3, 3)));
    expect(bad.entities.map((e) => e.kind)).toEqual(['line']);
  });

  it('as letras de TEXT e de MTEXT somam para o limite (o valor cru de cada um)', () => {
    const half = DXF_TEXT_CHARACTER_LIMIT / 2;
    expect(parseDxf(dxfFile(text('x'.repeat(half), 0, 0, 1) + mtext('y'.repeat(half), 0, 0, 1))).ok).toBe(true);
    expect(parseDxf(dxfFile(text('x'.repeat(half), 0, 0, 1) + mtext('y'.repeat(half + 1), 0, 0, 1)))).toEqual({ ok: false, failure: { kind: 'characters' } });
    expect(parseDxf(dxfFile(mtext('y'.repeat(DXF_TEXT_CHARACTER_LIMIT + 1), 0, 0, 1)))).toEqual({ ok: false, failure: { kind: 'characters' } });
  });

  it('a tabela STYLE: arquivo, família, negrito e itálico do XDATA, altura, largura, inclinação e vertical; o último de nome repetido vence; forma e sem nome não entram', () => {
    const styles = [
      style('Standard', { font: 'arial.ttf', family: 'Arial', bold: true, italic: true }),
      style('Estreito', { font: 'C:\\Fonts\\cour.ttf', height: 3, widthFactor: 0.8, oblique: 15, flags: 4 }),
      style('Forma', { font: 'txt', flags: 1 }),
      style('', { font: 'txt' }),
      style('Repetido', { font: 'a.ttf' }),
      style('REPETIDO', { font: 'b.ttf', height: -2, widthFactor: -1 }),
    ];
    const p = parsed(dxfFile(text('x', 0, 0, 1), [0, 0, 100, 100], [], { styles }));
    expect([...p.styles.keys()]).toEqual(['STANDARD', 'ESTREITO', 'REPETIDO']);
    expect(p.styles.get('STANDARD')).toEqual({ font: 'arial.ttf', family: 'Arial', bold: true, italic: true, height: 0, widthFactor: 1, oblique: 0, vertical: false });
    expect(p.styles.get('ESTREITO')).toEqual({ font: 'C:\\Fonts\\cour.ttf', family: '', bold: false, italic: false, height: 3, widthFactor: 0.8, oblique: 15, vertical: true });
    // O último vence; altura e largura inválidas viram os padrões (0 = não fixa; 1).
    expect(p.styles.get('REPETIDO')).toEqual({ font: 'b.ttf', family: '', bold: false, italic: false, height: 0, widthFactor: 1, oblique: 0, vertical: false });
    // Sem a tabela, o mapa é vazio.
    expect(parsed(dxfFile(text('x', 0, 0, 1))).styles.size).toBe(0);
  });

  it('o nome de fonte do estilo passa do limite: o arquivo guarda o fim do caminho e a família o começo', () => {
    const long = 'x'.repeat(DXF_FONT_NAME_LIMIT * 4);
    const styles = [
      style('Caminho', { font: `C:\\${long}\\cour.ttf`, family: `Courier${long}` }),
      style('Justo', { font: 'a'.repeat(DXF_FONT_NAME_LIMIT), family: 'b'.repeat(DXF_FONT_NAME_LIMIT) }),
    ];
    const p = parsed(dxfFile(text('x', 0, 0, 1), [0, 0, 100, 100], [], { styles }));
    const long1 = p.styles.get('CAMINHO')!;
    expect(long1.font).toHaveLength(DXF_FONT_NAME_LIMIT);
    expect(long1.font.endsWith('\\cour.ttf')).toBe(true);
    expect(long1.family).toHaveLength(DXF_FONT_NAME_LIMIT);
    expect(long1.family.startsWith('Courierxxx')).toBe(true);
    // No limite exato nada se perde.
    expect(p.styles.get('JUSTO')).toMatchObject({ font: 'a'.repeat(DXF_FONT_NAME_LIMIT), family: 'b'.repeat(DXF_FONT_NAME_LIMIT) });
  });

  it('o XDATA só vale com o aplicativo ACAD, um valor malformado não pára a leitura e só a tabela STYLE da seção TABLES é lida', () => {
    const foreign = style('Alheio', { font: 'x.ttf' }) + pair(1001, 'OUTRO') + pair(1000, 'Fonte') + pair(1071, 0x3000000);
    const brokenHeight = style('Quebrado', { font: 'y.ttf', height: 3 }).replace(pair(40, 3), pair(40, 'x'));
    const tables =
      pair(0, 'SECTION') + pair(2, 'TABLES') +
      pair(0, 'TABLE') + pair(2, 'LAYER') + pair(70, 1) + pair(0, 'LAYER') + pair(2, 'Camada') + pair(70, 0) + pair(0, 'ENDTAB') +
      pair(0, 'TABLE') + pair(2, 'STYLE') + pair(70, 2) + foreign + brokenHeight + pair(0, 'ENDTAB') +
      pair(0, 'ENDSEC');
    const source = dxfFile(line(0, 0, 1, 1)).replace(pair(0, 'SECTION') + pair(2, 'ENTITIES'), tables + pair(0, 'SECTION') + pair(2, 'ENTITIES'));
    const p = parsed(source);
    expect(p.entities).toHaveLength(1);
    expect([...p.styles.keys()]).toEqual(['ALHEIO', 'QUEBRADO']);
    expect(p.styles.get('ALHEIO')).toMatchObject({ family: '', bold: false, italic: false });
    expect(p.styles.get('QUEBRADO')).toMatchObject({ font: 'y.ttf', height: 0 });
  });

  it('$TEXTSIZE do cabeçalho (> 0 e finito) e o rótulo da página de código para o %%nnn', () => {
    const header = (vars: Parameters<typeof dxfFile>[3]): DxfParsed => parsed(dxfFile(line(0, 0, 1, 1), [0, 0, 1, 1], [], vars));
    expect(header({ textSize: 4 }).textSize).toBe(4);
    for (const bad of [0, -1, 'abc']) expect(header({ textSize: bad }).textSize, String(bad)).toBeNull();
    expect(header({}).textSize).toBeNull();
    // A página do cabeçalho até R2004; de R2007 em diante o arquivo é UTF-8 e o byte do %%nnn lê pela windows-1252.
    expect(header({ version: acad(1018), codepage: 'ANSI_1251' }).codepage).toBe('windows-1251');
    expect(header({ version: acad(1032), codepage: 'ANSI_1251' }).codepage).toBe('windows-1252');
    expect(header({}).codepage).toBe('windows-1252');
  });

  it('os objetos FIELD da seção OBJECTS são contados (o valor guardado no arquivo é o que o texto mostra); só o tipo exato, só em OBJECTS', () => {
    const objects = pair(0, 'DICTIONARY') + pair(0, 'FIELD') + pair(1, 'x') + pair(0, 'FIELD') + pair(0, 'FIELDLIST') + pair(0, 'field');
    const p = parsed(dxfFile(line(0, 0, 1, 1), [0, 0, 1, 1], [], { objects }));
    expect(p.notes).toEqual([{ kind: 'textField', type: 'FIELD', count: 3 }]);
    expect(parsed(dxfFile(line(0, 0, 1, 1) + pair(0, 'FIELD'))).notes).toEqual([{ kind: 'unread', type: 'FIELD', count: 1 }]);
  });
});
