import { describe, expect, it } from 'vitest';
import { createDocument, type GroupElement } from '../document';
import { dxfImportedFile, planImport, type ImportState } from '../importMedia';
import { fakeFont } from '../text/fixtures';
import { faceKey, type FontEnvironment } from '../text/fonts';
import { attdef, attrib, block, circle, dimension, dimstyle, dxfFile, hatch, insert, leader, line, mtext, pair, polyline, solid, spline, style, text, withPaint } from './dxfFixtures';
import { dxfGroup, dxfTextNotes } from './dxfPlacement';
import { DXF_COORD_LIMIT, DXF_CROSSING_LIMIT, DXF_EDGES_PER_WEIGHT, DXF_ENTITY_LIMIT, DXF_EXPANDED_LIMIT, DXF_FILL_SEGMENT_LIMIT, DXF_FONT_NAME_LIMIT, DXF_MAX_BYTES, DXF_SEGMENT_LIMIT, DXF_TEXT_CHARACTER_LIMIT, readDxf, readDxfBytes, type DxfDrawing } from './dxfImport';

const failure = (source: string) => {
  const r = readDxf(source);
  return r.ok ? null : r.failure.kind;
};

describe('arquivos hostis', () => {
  it('acima de DXF_MAX_BYTES recusado sem decodificar', () => {
    const big = new Uint8Array(DXF_MAX_BYTES + 1).fill(0x41);
    const started = Date.now();
    expect(readDxfBytes(big)).toEqual({ ok: false, failure: { kind: 'size' } });
    expect(Date.now() - started).toBeLessThan(500);
    // No teto exato o arquivo entra na leitura (e é recusado por não ser DXF).
    expect(readDxfBytes(new Uint8Array(DXF_MAX_BYTES).fill(0x41))).toEqual({ ok: false, failure: { kind: 'notDxf' } });
  });

  it('mais entidades que DXF_ENTITY_LIMIT recusado na hora', () => {
    expect(failure(dxfFile(line(0, 0, 1, 1).repeat(DXF_ENTITY_LIMIT + 1)))).toBe('entities');
    // No limite, a recusa é pelo que pesa depois (aqui, os segmentos).
    expect(failure(dxfFile(circle(5, 5, 1).repeat(DXF_ENTITY_LIMIT)))).toBe('segments');
  });

  it('polilinha com mais VERTEX que DXF_SEGMENT_LIMIT recusada', () => {
    const vertices = Array.from({ length: DXF_SEGMENT_LIMIT + 1 }, (_, i): [number, number] => [i, i % 2]);
    expect(failure(dxfFile(polyline(vertices)))).toBe('segments');
  });

  it('as curvas que passam do limite de segmentos são recusadas', () => {
    expect(failure(dxfFile(circle(50, 50, 10).repeat(DXF_SEGMENT_LIMIT / 8 + 1), [0, 0, 100, 100]))).toBe('segments');
  });

  it('traços cruzados além de DXF_CROSSING_LIMIT recusados antes da fusão', () => {
    const n = Math.ceil(Math.sqrt(DXF_CROSSING_LIMIT)) + 5;
    let grid = '';
    for (let i = 0; i < n; i++) grid += line(0, i, n, i) + line(i, 0, i, n);
    const started = Date.now();
    expect(failure(dxfFile(grid, [0, 0, n, n]))).toBe('crossings');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('ponto fora de ±DXF_COORD_LIMIT recusado; número não finito para a leitura como valor malformado', () => {
    // A escala é 288 / 100: um ponto a 1e9 cai a quase 3e9 px do símbolo.
    expect(failure(dxfFile(line(0, 0, 1e9, 0), [0, 0, 100, 100]))).toBe('coordinates');
    expect(failure(dxfFile(circle(50, 50, 1e9), [0, 0, 100, 100]))).toBe('coordinates');
    expect(failure(dxfFile(text('x', 1e9, 0, 5), [0, 0, 100, 100]))).toBe('coordinates');
    // Escala enorme: extensões minúsculas.
    expect(failure(dxfFile(line(0, 0, 100, 0), [0, 0, 1e-300, 1e-300]))).toBe('coordinates');
    // No limite ainda cabe.
    const inside = (DXF_COORD_LIMIT / 2.88) * 0.99;
    expect(failure(dxfFile(line(0, 0, inside, 0), [0, 0, 100, 100]))).toBeNull();
    // 1e999 não é número finito: a leitura pára e a entidade não entra.
    const r = readDxf(dxfFile(line(0, 0, 5, 5) + pair(0, 'LINE') + pair(10, '1e999') + pair(20, 0) + pair(11, 1) + pair(21, 1)));
    expect(r.ok && r.drawing.shape.edges.length).toBe(1);
  });

  it('mais letras que DXF_TEXT_CHARACTER_LIMIT recusado', () => {
    expect(failure(dxfFile(text('x'.repeat(DXF_TEXT_CHARACTER_LIMIT + 1), 0, 0, 5)))).toBe('characters');
    expect(failure(dxfFile(text('x'.repeat(DXF_TEXT_CHARACTER_LIMIT / 2), 0, 0, 5).repeat(2)))).toBeNull();
    expect(failure(dxfFile(text('x'.repeat(DXF_TEXT_CHARACTER_LIMIT / 2 + 1), 0, 0, 5).repeat(2)))).toBe('characters');
  });

  it('código de grupo malformado pára sem aviso e guarda o que veio antes', () => {
    const source = dxfFile(line(0, 0, 50, 50) + 'não é um código\n' + line(0, 50, 50, 0));
    const r = readDxf(source);
    expect(r.ok && r.drawing.shape.edges.length).toBe(1);
  });

  it('bloco que insere a si mesmo termina na hora', () => {
    const blocks = pair(0, 'SECTION') + pair(2, 'BLOCKS') + pair(0, 'BLOCK') + pair(2, 'A') + insert('A') + pair(0, 'ENDBLK') + pair(0, 'ENDSEC');
    const source = dxfFile(insert('A')).replace(pair(0, 'SECTION') + pair(2, 'ENTITIES'), blocks + pair(0, 'SECTION') + pair(2, 'ENTITIES'));
    const started = Date.now();
    expect(readDxf(source).ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('o pior caso que cabe nos limites lê em menos de 8 s', () => {
    // Curvas no teto de segmentos: 1250 círculos pequenos e disjuntos.
    let circles = '';
    for (let i = 0; i < DXF_SEGMENT_LIMIT / 8; i++) circles += circle((i % 100) * 10, Math.floor(i / 100) * 10, 2);
    let started = Date.now();
    expect(readDxf(dxfFile(circles, [0, 0, 1000, 130])).ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
    // Linhas longas empilhadas: não se tocam, mas todas se sobrepõem em x (o trabalho que a fusão mais paga).
    let stacked = '';
    for (let i = 0; i < 5500; i++) stacked += line(0, i * 0.05, 1000, i * 0.05);
    started = Date.now();
    expect(readDxf(dxfFile(stacked, [0, 0, 1000, 1000])).ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(8000);
    // Texto no teto de letras.
    started = Date.now();
    expect(readDxf(dxfFile(text('x'.repeat(DXF_TEXT_CHARACTER_LIMIT), 0, 0, 5))).ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(3000);
    // Mais entidades que o limite e que o limite de segmentos: a recusa vem na hora.
    started = Date.now();
    expect(failure(dxfFile(line(0, 0, 1, 1).repeat(DXF_ENTITY_LIMIT)))).toBe('segments');
    expect(Date.now() - started).toBeLessThan(3000);
  }, 30_000);
});

const drawingOf = (source: string): DxfDrawing => {
  const r = readDxf(source);
  if (!r.ok) throw new Error(`recusado: ${r.failure.kind}`);
  return r.drawing;
};
/** A leitura do texto e quanto ela levou, em ms. */
const timed = (source: string): { read: ReturnType<typeof readDxf>; ms: number } => {
  const started = Date.now();
  const read = readDxf(source);
  return { read, ms: Date.now() - started };
};
const triangle = (x: number, y: number): [number, number][] => [[x, y], [x + 4, y], [x + 2, y + 4]];

describe('arquivos hostis: curvas, polilinhas leves e preenchimentos', () => {
  it('spline de grau acima de 15 ou com nós malformados não entra, com a nota, e a leitura segue', () => {
    const controls = Array.from({ length: 30 }, (_, i): [number, number] => [i * 3, 50 + (i % 2) * 10]);
    const high = drawingOf(dxfFile(spline({ degree: 16, controls }) + line(0, 0, 10, 10)));
    expect(high.shape.edges).toHaveLength(1);
    expect(high.notes).toEqual([{ kind: 'degree', type: 'SPLINE', count: 1 }]);
    // Nós decrescentes, em número errado e de domínio vazio: inválidos, sem derrubar o arquivo.
    const knots = (list: number[]) => drawingOf(dxfFile(spline({ degree: 3, controls: controls.slice(0, 6), knots: list }) + line(0, 0, 10, 10)));
    for (const bad of [[0, 0, 0, 0, 2, 1, 3, 3, 3, 3], [0, 0, 0, 0, 1, 2, 3, 3, 3], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]]) {
      const d = knots(bad);
      expect(d.shape.edges, String(bad)).toHaveLength(1);
      expect(d.notes, String(bad)).toEqual([{ kind: 'invalid', type: 'SPLINE', count: 1 }]);
    }
    // Milhares de nós: a leitura guarda só um pouco além do que cabe e a spline é inválida, na hora.
    const flood = pair(0, 'SPLINE') + pair(8, '0') + pair(70, 8) + pair(71, 3) + pair(72, 2_000_000) + pair(73, 4) + pair(40, 0).repeat(300_000) + pair(10, 0) + pair(20, 0);
    const { read, ms } = timed(dxfFile(flood + line(0, 0, 10, 10)));
    expect(read.ok && read.drawing.notes).toEqual([{ kind: 'invalid', type: 'SPLINE', count: 1 }]);
    expect(ms).toBeLessThan(1000);
  });

  it('LWPOLYLINE, SPLINE e contorno de HATCH com milhões de pontos são recusados no limite, em menos de 1 s', () => {
    const sources: Record<string, string> = {
      lwpolyline: pair(0, 'LWPOLYLINE') + pair(8, '0') + pair(90, 3_000_000) + pair(70, 0) + (pair(10, 1) + pair(20, 2)).repeat(2_000_000),
      splineControls: pair(0, 'SPLINE') + pair(8, '0') + pair(70, 8) + pair(71, 3) + pair(72, 0) + pair(73, 3_000_000) + pair(74, 0) + (pair(10, 1) + pair(20, 2)).repeat(2_000_000),
      splineFit: pair(0, 'SPLINE') + pair(8, '0') + pair(70, 8) + pair(71, 3) + pair(72, 0) + pair(73, 0) + pair(74, 3_000_000) + (pair(11, 1) + pair(21, 2)).repeat(2_000_000),
      hatchPolyline: pair(0, 'HATCH') + pair(8, '0') + pair(70, 1) + pair(91, 1) + pair(92, 3) + pair(72, 0) + pair(73, 1) + pair(93, 3_000_000) + (pair(10, 1) + pair(20, 2)).repeat(2_000_000),
      hatchEdges: pair(0, 'HATCH') + pair(8, '0') + pair(70, 1) + pair(91, 1) + pair(92, 0) + pair(93, 3_000_000) + (pair(72, 1) + pair(10, 1) + pair(20, 2) + pair(11, 3) + pair(21, 4)).repeat(1_000_000),
    };
    for (const [name, entity] of Object.entries(sources)) {
      const { read, ms } = timed(dxfFile(entity, [0, 0, 100, 100]));
      expect(read.ok ? 'entrou' : read.failure.kind, name).toBe('segments');
      expect(ms, name).toBeLessThan(1000);
    }
  });

  it('contagens declaradas absurdas não reservam memória e o HATCH sem os dados não entra', () => {
    for (const code of [91, 93, 95, 96, 97, 73, 74, 72, 90]) {
      const declared = pair(0, 'HATCH') + pair(8, '0') + pair(70, 1) + pair(code, 2_000_000_000) + pair(0, 'LWPOLYLINE') + pair(8, '0') + pair(90, 2_000_000_000) + pair(10, 0) + pair(20, 0) + pair(10, 5) + pair(20, 5);
      const { read, ms } = timed(dxfFile(declared + line(0, 0, 10, 10), [0, 0, 100, 100]));
      expect(read.ok, String(code)).toBe(true);
      expect(read.ok && read.drawing.shape.edges.length, String(code)).toBeGreaterThanOrEqual(1);
      expect(ms, String(code)).toBeLessThan(1000);
    }
    // O HATCH que diz ter caminhos e não traz nenhum não entra, e o que vem depois entra.
    const empty = drawingOf(dxfFile(pair(0, 'HATCH') + pair(8, '0') + pair(70, 1) + pair(91, 2_000_000_000) + line(0, 0, 10, 10), [0, 0, 100, 100]));
    expect(empty.notes).toEqual([{ kind: 'hatchBoundary', type: 'HATCH', count: 1 }]);
    expect(empty.shape.edges).toHaveLength(1);
  });

  it('o preenchimento além de DXF_FILL_SEGMENT_LIMIT não entra, com a nota, e o resto do desenho entra', () => {
    // Triângulos disjuntos em um HATCH só, um a mais do que o teto comporta.
    const loops = Array.from({ length: DXF_FILL_SEGMENT_LIMIT / 3 + 1 }, (_, i) => ({ polyline: triangle((i % 70) * 6, Math.floor(i / 70) * 6) }));
    const small = hatch([{ polyline: triangle(50, 150) }]);
    const d = drawingOf(dxfFile(line(0, 0, 10, 10) + hatch(loops) + small + withPaint(hatch(loops), { color: 1 }), [0, 0, 430, 130]));
    expect(d.notes).toEqual([{ kind: 'fillBudget', type: 'FILL', count: 2 }]);
    // A linha e o triângulo pequeno entraram (o que veio depois do que passou do teto ainda cabe).
    expect(d.shape.edges.some((e) => e.stroke !== null)).toBe(true);
    expect(d.shape.edges.filter((e) => e.stroke === null)).toHaveLength(3);
    // No teto exato o preenchimento entra.
    const exact = drawingOf(dxfFile(hatch(Array.from({ length: DXF_FILL_SEGMENT_LIMIT / 4 }, (_, i) => ({ polyline: [[(i % 50) * 6, Math.floor(i / 50) * 6], [(i % 50) * 6 + 4, Math.floor(i / 50) * 6], [(i % 50) * 6 + 4, Math.floor(i / 50) * 6 + 4], [(i % 50) * 6, Math.floor(i / 50) * 6 + 4]] as [number, number][] }))), [0, 0, 300, 120]));
    expect(exact.notes).toEqual([]);
    expect(exact.shape.edges.length).toBeGreaterThan(DXF_FILL_SEGMENT_LIMIT / 2);
  });

  it('spline enorme pára no orçamento de segmentos, recusada na hora', () => {
    // Um zigue-zague de grau 4 não racional passa do teto de segmentos pelas curvas, não pelos pontos (que ficam abaixo dele).
    const controls = Array.from({ length: DXF_SEGMENT_LIMIT - 100 }, (_, i): [number, number] => [i % 100, (i % 2) * 90]);
    const { read, ms } = timed(dxfFile(spline({ degree: 4, controls }), [0, 0, 100, 100]));
    expect(read.ok ? 'entrou' : read.failure.kind).toBe('segments');
    expect(ms).toBeLessThan(3000);
    // A elipse achatada num eixo enorme também.
    const huge = timed(dxfFile(pair(0, 'ELLIPSE') + pair(8, '0') + pair(10, 0) + pair(20, 0) + pair(11, 1e9) + pair(21, 0) + pair(40, 1) + pair(41, 0) + pair(42, 6.28), [0, 0, 100, 100]));
    expect(huge.read.ok ? 'entrou' : huge.read.failure.kind).toBe('coordinates');
    expect(huge.ms).toBeLessThan(1000);
  });

  it('o pior caso de preenchimentos no teto lê em menos de 3 s', () => {
    // Muitos laços pequenos e disjuntos num HATCH só: cada pedaço da região testa os laços todos.
    const loops = Array.from({ length: DXF_FILL_SEGMENT_LIMIT / 4 }, (_, i) => ({ polyline: [[(i % 40) * 6, Math.floor(i / 40) * 6], [(i % 40) * 6 + 4, Math.floor(i / 40) * 6], [(i % 40) * 6 + 4, Math.floor(i / 40) * 6 + 4], [(i % 40) * 6, Math.floor(i / 40) * 6 + 4]] as [number, number][] }));
    const many = timed(dxfFile(hatch(loops), [0, 0, 240, 150]));
    expect(many.read.ok).toBe(true);
    expect(many.ms).toBeLessThan(3000);
    // Uma entidade por laço (cada uma é uma camada da região): o de cima por último.
    let layers = '';
    for (let i = 0; i < DXF_FILL_SEGMENT_LIMIT / 4; i++) layers += withPaint(hatch([loops[i]!]), { color: 1 + (i % 7) });
    const stacked = timed(dxfFile(layers, [0, 0, 240, 150]));
    expect(stacked.read.ok).toBe(true);
    expect(stacked.ms).toBeLessThan(3000);
    // Laços aninhados (ilhas dentro de ilhas): 1000 quadrados concêntricos de 4 lados.
    const nested = Array.from({ length: DXF_FILL_SEGMENT_LIMIT / 4 }, (_, i) => ({ polyline: [[i * 0.1, i * 0.1], [200 - i * 0.1, i * 0.1], [200 - i * 0.1, 200 - i * 0.1], [i * 0.1, 200 - i * 0.1]] as [number, number][] }));
    const rings = timed(dxfFile(hatch(nested), [0, 0, 200, 200]));
    expect(rings.read.ok).toBe(true);
    expect(rings.ms).toBeLessThan(3000);
  }, 30_000);

  it('contornos de preenchimento contam nos pares de caixas que se tocam', () => {
    // 330 retas horizontais soltas e 330 lados verticais de barras de um HATCH: cada lado toca todas as retas, 108 900 pares, acima do limite.
    const m = 330;
    let lines = '';
    for (let i = 0; i < m; i++) lines += line(0, i * 0.5, 200, i * 0.5);
    const bars = Array.from({ length: m / 2 }, (_, i) => ({ polyline: [[i * 2 + 0.2, 0], [i * 2 + 0.7, 0], [i * 2 + 0.7, 170], [i * 2 + 0.2, 170]] as [number, number][] }));
    expect(failure(dxfFile(lines, [0, 0, 330, 170]))).toBeNull();
    const started = Date.now();
    expect(failure(dxfFile(lines + hatch(bars), [0, 0, 330, 170]))).toBe('crossings');
    expect(Date.now() - started).toBeLessThan(1000);
    // Poucos traços sobre o preenchimento entram, e rápido (a fusão da forma preenchida com os cortes é o trabalho caro).
    const few = Array.from({ length: 12 }, (_, i) => line(0, 5 + i * 8, 100, 5 + i * 8)).join('');
    const ok = timed(dxfFile(few + hatch([{ polyline: [[10, 0], [90, 0], [90, 100], [10, 100]] }]), [0, 0, 100, 100]));
    expect(ok.read.ok).toBe(true);
    expect(ok.ms).toBeLessThan(1000);
  });

  it('preenchimentos que se cruzam muito entre si são recusados antes da região, na hora', () => {
    // 90 quadrados quase sobrepostos: cada contorno toca todos os outros.
    const squares = Array.from({ length: 90 }, (_, i) => ({ polyline: [[i * 0.5, 0], [i * 0.5 + 40, 0], [i * 0.5 + 40, 40], [i * 0.5, 40]] as [number, number][] }));
    const started = Date.now();
    expect(failure(dxfFile(hatch(squares), [0, 0, 100, 40]))).toBe('crossings');
    let layers = '';
    for (const l of squares) layers += hatch([l]);
    expect(failure(dxfFile(layers, [0, 0, 100, 40]))).toBe('crossings');
    expect(Date.now() - started).toBeLessThan(1500);
  });
});

describe('arquivos hostis: texto', () => {
  const FONT = fakeFont({ advances: { 120: 500, 65: 600 }, boxes: { 65: [0, 0, 600, 800], 120: [0, 0, 500, 500], 112: [0, -200, 500, 500] } });
  const ENV: FontEnvironment = { catalog: [FONT.info], files: new Map([[faceKey(FONT.info), FONT]]), mapping: [], defaultFont: 'Fake' };

  /** Os campos de texto do grupo, também os de dentro dos grupos de traços do sublinhado. */
  const fieldsOf = (g: GroupElement): GroupElement[] => g.elements.flatMap((e) => (e.text ? [e] : e.elements.filter((c) => c.text)));

  it('100 000 caracteres de MTEXT com formato trocado a cada letra, chaves aninhadas sem fim e milhares de estilos colocam em tempo linear (abaixo de 3 s, ambiente falso)', () => {
    // Uma letra por formato: dezenas de milhares de trechos num campo só.
    let flipped = '';
    for (let i = 0; flipped.length < 60_000; i++) flipped += `\\C${(i % 7) + 1};${i % 2 === 0 ? 'x' : 'A'}`;
    // Chaves abertas sem fim (além do limite de profundidade) e depois fechadas sem fim.
    const braces = '{\\C1;a'.repeat(3000) + '}'.repeat(3000);
    // Milhares de estilos, cada um num TEXT, e todos pedem o mesmo arquivo de fonte.
    const names = Array.from({ length: 3000 }, (_, i) => `ESTILO${i}`);
    const styles = names.map((n) => style(n, { font: 'fake.ttf' }));
    const texts = names.map((n, i) => text('x', i % 288, (i * 7) % 288, 2, { style: n })).join('');
    const source = dxfFile(mtext(flipped, 10, 10, 2) + mtext(braces, 20, 20, 2, { width: 100 }) + texts, [0, 0, 288, 288], [], { styles });
    const started = Date.now();
    const read = readDxf(source);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const group = dxfGroup(read.drawing, ENV);
    dxfTextNotes(read.drawing, ENV);
    const ms = Date.now() - started;
    expect(group).not.toBeNull();
    expect(fieldsOf(group!).length).toBeGreaterThan(3000);
    expect(ms).toBeLessThan(3000);
  }, 30_000);

  it('o nome da fonte de um estilo com milhões de caracteres e milhares de TEXT que o usam lê, coloca e dá as notas em menos de 3 s (o nome fica no limite)', () => {
    const huge = 'F'.repeat(4_000_000);
    const styles = [style('GRANDE', { font: `${huge}.ttf`, family: huge })];
    const texts = Array.from({ length: 2000 }, (_, i) => text('x', i % 288, (i * 7) % 288, 2, { style: 'GRANDE' })).join('');
    const started = Date.now();
    const read = readDxf(dxfFile(texts, [0, 0, 288, 288], [], { styles }));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const group = dxfGroup(read.drawing, ENV);
    dxfTextNotes(read.drawing, ENV);
    const ms = Date.now() - started;
    expect(group).not.toBeNull();
    expect(fieldsOf(group!)).toHaveLength(2000);
    expect(ms).toBeLessThan(3000);
    // O nome que a fonte que falta leva a cada trecho cabe no limite, e todos os TEXT do estilo dividem a mesma referência.
    const fonts = new Set(read.drawing.texts.map((t) => t.runs[0]!.font));
    expect(fonts.size).toBe(1);
    const [font] = [...fonts];
    expect(font!.file.length).toBeLessThanOrEqual(DXF_FONT_NAME_LIMIT);
    expect(font!.family.length).toBeLessThanOrEqual(DXF_FONT_NAME_LIMIT);
  }, 30_000);

  it('o nome de 50 000 letras no \\f e no \\F de um MTEXT com milhares de trocas de cor sai no limite em cada trecho e o grupo serializa em poucos MB', () => {
    const huge = 'F'.repeat(50_000);
    // O nome da fonte que falta vai como face e PostScript de cada trecho: sem o limite o grupo passava de 360 MB e o JSON.stringify lançava RangeError.
    let flips = '';
    for (let i = 0; flips.length < 40_000; i++) flips += `\\C${(i % 7) + 1};x`;
    const family = readDxf(dxfFile(mtext(`\\f${huge};${flips}`, 10, 10, 2), [0, 0, 288, 288]));
    const file = readDxf(dxfFile(mtext(`\\F${huge}.ttf;${flips}`, 10, 10, 2), [0, 0, 288, 288]));
    for (const read of [family, file]) {
      expect(read.ok).toBe(true);
      if (!read.ok) continue;
      const runs = read.drawing.texts.flatMap((t) => t.runs);
      expect(runs.length).toBeGreaterThan(5000);
      for (const r of runs) {
        expect(r.font.family.length).toBeLessThanOrEqual(DXF_FONT_NAME_LIMIT);
        expect(r.font.file.length).toBeLessThanOrEqual(DXF_FONT_NAME_LIMIT);
      }
      const started = Date.now();
      const group = dxfGroup(read.drawing, ENV);
      expect(group).not.toBeNull();
      const fields = fieldsOf(group!);
      for (const field of fields) {
        for (const r of field.text!.runs) {
          expect(r.face.length).toBeLessThanOrEqual(DXF_FONT_NAME_LIMIT);
          expect(r.postScript.length).toBeLessThanOrEqual(DXF_FONT_NAME_LIMIT);
        }
      }
      expect(JSON.stringify(group).length).toBeLessThan(30_000_000);
      expect(Date.now() - started).toBeLessThan(3000);
    }
  }, 30_000);

  it('altura, largura de caixa, fator de largura e giro absurdos não lançam: o texto entra com a matriz limitada ou sai com a nota textRange', () => {
    const absurd = [1e30, 1e300, 1e-300, 4e9, 1e7];
    for (const v of absurd) {
      const entities =
        text('AB', 10, 10, v) +
        text('AB', 10, 20, 5, { widthFactor: v }) +
        text('AB', 10, 30, 5, { rotation: v }) +
        text('AB', 10, 40, 5, { oblique: v }) +
        mtext('AB CD EF', 10, 50, v) +
        mtext('AB CD EF', 10, 60, 5, { width: v }) +
        mtext('AB CD EF', 10, 70, 5, { rotation: v, attachment: 5 }) +
        mtext('AB CD EF', 10, 80, 5, { lineSpacing: v });
      const read = readDxf(dxfFile(entities, [0, 0, 288, 288]));
      if (!read.ok) continue;
      let group: GroupElement | null = null;
      expect(() => (group = dxfGroup(read.drawing, ENV)), String(v)).not.toThrow();
      const notes = dxfTextNotes(read.drawing, ENV);
      for (const field of group ? fieldsOf(group) : []) {
        const m = field.matrix!;
        for (const n of [m.a, m.b, m.c, m.d]) expect(Math.abs(n), `${v}: a matriz`).toBeLessThan(32768);
        for (const n of [m.tx, m.ty]) expect(Math.abs(n), `${v}: o deslocamento`).toBeLessThanOrEqual(DXF_COORD_LIMIT);
      }
      // O que não coube na grade some com a nota, e o que ficou tem a matriz dentro dela.
      const fields = group ? fieldsOf(group).length : 0;
      const lost = notes.filter((n) => n.kind === 'textRange').reduce((sum, n) => sum + n.count, 0);
      expect(fields + lost, String(v)).toBeLessThanOrEqual(read.drawing.texts.length);
      if (v >= 1e7) expect(lost, `${v}: a nota do que não coube`).toBeGreaterThan(0);
    }
  });
});

// ---- Blocos: bombas de aninhamento e de MINSERT, ciclos longos, entradas embaralhadas ----

describe('arquivos hostis: blocos', () => {
  const EXT: [number, number, number, number] = [0, 0, 1000, 1000];
  const countOf = (d: DxfDrawing, kind: string): number => d.notes.filter((n) => n.kind === kind).reduce((sum, n) => sum + n.count, 0);
  /** Cada nível tem `width` referências ao anterior (a do nível 0 desenha uma reta). `anonymous` põe `*U` nos nomes. */
  const bomb = (levels: number, width: number, anonymous: boolean, leaf = line(0, 0, 1, 0)): string[] => {
    const name = (i: number): string => (anonymous ? `*U${i}` : `L${i}`);
    const blocks = [block(name(0), [0, 0], leaf, anonymous ? 1 : 0)];
    for (let i = 1; i <= levels; i++) blocks.push(block(name(i), [0, 0], Array.from({ length: width }, (_, k) => insert(name(i - 1), { x: k })).join(''), anonymous ? 1 : 0));
    return blocks;
  };

  it('blocos aninhados com muitos INSERT por nível param no peso expandido, com nota, em menos de 1 s', () => {
    for (const [levels, width] of [[8, 10], [60, 10], [90, 2], [15, 1000]] as const) {
      const { read, ms } = timed(dxfFile(insert(`L${levels}`) + line(0, 500, 500, 500), EXT, bomb(levels, width, false)));
      expect(ms, `${levels} × ${width}`).toBeLessThan(1000);
      expect(read.ok, `${levels} × ${width}`).toBe(true);
      if (!read.ok) continue;
      expect(countOf(read.drawing, 'blockLimit'), `${levels} × ${width}`).toBeGreaterThan(0);
      // O que veio no arquivo antes e depois entra.
      expect(read.drawing.shape.edges).toHaveLength(1);
      // As instâncias postas não passam do peso permitido.
      const total = [read.drawing, ...read.drawing.graphics].reduce((sum, g) => sum + g.items.length, 0);
      expect(total).toBeLessThanOrEqual(DXF_EXPANDED_LIMIT + read.drawing.graphics.length);
    }
  });

  it('blocos anônimos aninhados que se desenham no lugar param nos orçamentos, sem refazer o trabalho de cada ramo', () => {
    const cases: [string, string[]][] = [
      // Folha que não desenha nada: nenhum orçamento de saída gasta, só o de trabalho.
      ['vazio', bomb(40, 10, true, line(5, 5, 5, 5))],
      // Folha com um traço: o orçamento de segmentos acaba.
      ['traço', bomb(12, 10, true)],
      // Um ramo só, de 90 níveis, com 10 referências por nível ao mesmo bloco de baixo.
      ['fundo', bomb(90, 10, true, line(5, 5, 5, 5))],
    ];
    for (const [label, blocks] of cases) {
      const top = blocks.length - 1;
      const { read, ms } = timed(dxfFile(insert(`*U${top}`) + insert(`*U${top}`, { x: 1 }) + line(0, 500, 500, 500), EXT, blocks));
      expect(ms, label).toBeLessThan(1000);
      expect(read.ok, label).toBe(true);
      if (read.ok) expect(countOf(read.drawing, 'blockLimit') + countOf(read.drawing, 'blockDepth'), label).toBeGreaterThan(0);
    }
  });

  it('as cotas que desenham blocos anônimos dentro de blocos anônimos também param, em menos de 1 s', () => {
    const blocks = bomb(40, 10, true, line(5, 5, 5, 5));
    const entities = Array.from({ length: 500 }, (_, i) => dimension('*U40', { offset: [i, 0] })).join('');
    const { read, ms } = timed(dxfFile(entities, EXT, blocks));
    expect(ms).toBeLessThan(1000);
    expect(read.ok).toBe(true);
  });

  it('ciclo longo entre blocos não trava', () => {
    for (const anonymous of [false, true]) {
      for (const size of [3, 50, 96, 200]) {
        const name = (i: number): string => (anonymous ? `*U${i % size}` : `C${i % size}`);
        const blocks = Array.from({ length: size }, (_, i) => block(name(i), [0, 0], line(0, i, 5, i) + insert(name(i + 1)) + insert(name(i + 2)), anonymous ? 1 : 0));
        const { read, ms } = timed(dxfFile(insert(name(0)), EXT, blocks));
        expect(ms, `${anonymous ? 'anônimo' : 'nomeado'} ${size}`).toBeLessThan(1000);
        // O desenho no lugar de um anel de blocos anônimos empilha milhares de traços iguais: o limite de cruzamentos da forma recusa o arquivo, e é a recusa de sempre (na hora).
        if (!read.ok) {
          expect(anonymous && ['crossings', 'segments']).toContain(read.failure.kind);
          continue;
        }
        expect(countOf(read.drawing, 'blockCycle') + countOf(read.drawing, 'blockDepth') + countOf(read.drawing, 'blockLimit'), `${size}`).toBeGreaterThan(0);
      }
    }
  });

  it('o MINSERT de milhões de células, de bloco nomeado, anônimo, vazio ou com ATTRIB, termina na hora', () => {
    const grid = { columns: 32767, rows: 32767, columnSpacing: 1, rowSpacing: 1 };
    const cases: [string, string, string[]][] = [
      ['nomeado', insert('B', grid), [block('B', [0, 0], line(0, 0, 1, 0))]],
      ['anônimo', insert('*U1', grid), [block('*U1', [0, 0], line(0, 0, 1, 0), 1)]],
      ['anônimo vazio', insert('*U1', grid), [block('*U1', [0, 0], line(5, 5, 5, 5), 1)]],
      ['nomeado vazio', insert('B', grid), [block('B', [0, 0], line(5, 5, 5, 5))]],
      ['com ATTRIB', insert('B', { ...grid, attribs: [attrib('t', 1, 1, 1)] }), [block('B', [0, 0], line(0, 0, 1, 0))]],
    ];
    for (const [label, entities, blocks] of cases) {
      const { read, ms } = timed(dxfFile(entities + line(0, 500, 500, 500), EXT, blocks));
      expect(ms, label).toBeLessThan(1000);
      // O que passa dos orçamentos de texto ou de segmentos depois das células é a recusa de sempre (a entidade solta que não cabe mais); o resto entra até onde cabe, com a nota.
      if (!read.ok) {
        expect(['characters', 'segments'], label).toContain(read.failure.kind);
        continue;
      }
      expect(read.drawing.shape.edges.length + read.drawing.items.length, label).toBeGreaterThan(0);
      if (label !== 'anônimo vazio' && label !== 'nomeado vazio') expect(countOf(read.drawing, 'blockLimit'), label).toBeGreaterThan(0);
    }
  });

  it('milhares de MINSERT enormes, de bloco nomeado, anônimo, vazio ou com ATTRIB invisível, não alocam uma grade cada um', () => {
    const grid = { columns: 32767, rows: 32767, columnSpacing: 1, rowSpacing: 1 };
    const hidden = { ...grid, attribs: [attrib('t', 1, 1, 1, { flags: 1 })] };
    const many = (name: string, opts: Parameters<typeof insert>[1]): string => insert(name, opts).repeat(3000);
    const cases: [string, string, string[]][] = [
      ['nomeado', many('B', grid), [block('B', [0, 0], line(0, 0, 1, 0))]],
      ['nomeado vazio', many('B', grid), [block('B', [0, 0], line(5, 5, 5, 5))]],
      ['nomeado vazio com ATTRIB invisível', many('B', hidden), [block('B', [0, 0], line(5, 5, 5, 5))]],
      ['anônimo', many('*U1', grid), [block('*U1', [0, 0], line(0, 0, 1, 0), 1)]],
      ['anônimo vazio', many('*U1', grid), [block('*U1', [0, 0], line(5, 5, 5, 5), 1)]],
      ['anônimo vazio com ATTRIB invisível', many('*U1', hidden), [block('*U1', [0, 0], line(5, 5, 5, 5), 1)]],
      // Mil referências dentro de um bloco anônimo desenhado cem vezes: cada uma é uma visita do teto de trabalho.
      ['dentro de bloco anônimo', insert('*U9').repeat(100), [block('B', [0, 0], line(0, 0, 1, 0)), block('*U9', [0, 0], insert('B', grid).repeat(1000), 1)]],
    ];
    for (const [label, entities, blocks] of cases) {
      const { read, ms } = timed(dxfFile(entities + line(0, 500, 500, 500), EXT, blocks));
      expect(ms, label).toBeLessThan(2000);
      // O que passa dos orçamentos de segmentos depois das primeiras células é a recusa de sempre.
      if (!read.ok) expect(['characters', 'segments'], label).toContain(read.failure.kind);
      else expect(read.drawing.shape.edges.length + read.drawing.items.length, label).toBeGreaterThan(0);
    }
  });

  it('o bloco de milhares de arestas com MINSERT grande não multiplica instâncias × arestas: lê e entra no palco e na Library em poucos segundos', () => {
    // Uma polilinha em zigue-zague que se cruza muito: a forma do Graphic tem milhares de arestas depois da fusão.
    const zigzag = Array.from({ length: 2000 }, (_, i): [number, number] => [i % 2 === 0 ? i / 4 : i / 4 + 3, i % 2 === 0 ? 0 : 5 + (i % 7)]);
    const source = dxfFile(insert('B', { columns: 300, rows: 300, columnSpacing: 3, rowSpacing: 20 }) + line(0, 900, 900, 900), EXT, [block('B', [0, 0], polyline(zigzag))]);
    const started = Date.now();
    const read = readDxf(source);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const { drawing } = read;
    expect(drawing.graphics[0]!.shape.edges.length).toBeGreaterThan(5000);
    // O que a leitura põe expandido (cada instância com as arestas do Graphic dela) cabe no teto de peso: é o que o grupo do arquivo percorre e copia.
    const expandedEdges = drawing.items.reduce((sum, item) => sum + (item.kind === 'instance' ? drawing.graphics[item.graphic]!.shape.edges.length : 0), 0);
    expect(expandedEdges).toBeLessThanOrEqual(DXF_EXPANDED_LIMIT * DXF_EDGES_PER_WEIGHT);
    expect(drawing.items.length).toBeGreaterThan(0);
    expect(drawing.notes.some((n) => n.kind === 'blockLimit')).toBe(true);
    const NO_FONTS: FontEnvironment = { catalog: [], files: new Map(), mapping: [], defaultFont: '_sans' };
    const file = dxfImportedFile('a.dxf', 'C:\\a.dxf', 1, read, NO_FONTS).file!;
    const state: ImportState = { view: createDocument(), selection: null, layer: 0, frame: 0, inScope: false };
    expect(planImport(state, [file], { target: 'stage', center: [275, 200], sequence: false, now: 100 })?.kind).toBe('step');
    expect(planImport(state, [file], { target: 'library', center: null, sequence: false, now: 100 })?.kind).toBe('step');
    expect(Date.now() - started).toBeLessThan(5000);
  }, 30_000);

  it('mil INSERT de um bloco que desenha em muitas pinturas, e blocos de milhares de entidades que somem, não multiplicam o trabalho', () => {
    // Cada INSERT em uma cor própria de um bloco BYBLOCK com milhares de entidades degeneradas: um Graphic por cor, e cada um percorre o bloco inteiro.
    const body = withPaint(line(0, 0, 1, 0), { color: 0 }) + line(5, 5, 5, 5).repeat(5000);
    let inserts = '';
    for (let i = 0; i < 3000; i++) inserts += insert('B', { x: i % 100, y: Math.floor(i / 100), rgb: 0x010000 + i });
    const { read, ms } = timed(dxfFile(inserts, EXT, [block('B', [0, 0], body)]));
    expect(ms).toBeLessThan(2000);
    expect(read.ok).toBe(true);
    if (read.ok) expect(countOf(read.drawing, 'blockLimit')).toBeGreaterThan(0);
  });

  it('o bloco com milhares de DIMENSION e INSERT de blocos que faltam lê em menos de 1 s', () => {
    const body = Array.from({ length: 4000 }, (_, i) => (i % 2 === 0 ? insert(`FALTA${i}`) : dimension(`*D${i}`))).join('');
    const { read, ms } = timed(dxfFile(insert('B') + insert('B', { x: 1 }), EXT, [block('B', [0, 0], body + line(0, 0, 5, 0))]));
    expect(ms).toBeLessThan(1000);
    expect(read.ok).toBe(true);
    if (read.ok) expect(countOf(read.drawing, 'insertMissing')).toBeGreaterThan(0);
  });

  it('o LEADER com milhares de vértices e o DIMSTYLE absurdo não lançam e param no limite de segmentos', () => {
    const many = Array.from({ length: 4000 }, (_, i): [number, number] => [i % 1000, (i * 7) % 1000]);
    const started = Date.now();
    const r = readDxf(dxfFile(leader(many, { spline: true }) + leader(many.slice(0, 20), { dimstyle: 'Grande' }), EXT, [], { dimStyles: [dimstyle('Grande', { arrowSize: 1e30, scale: 1e30 })] }));
    expect(Date.now() - started).toBeLessThan(2000);
    if (r.ok) expect(r.drawing.shape.edges.length).toBeGreaterThan(0);
    else expect(['segments', 'coordinates', 'crossings']).toContain(r.failure.kind);
    // A seta de tamanho infinito não entra (só o caminho) e nada lança.
    expect(() => readDxf(dxfFile(leader([[0, 0], [10, 10]]), EXT, [], { dimasz: 1e308, dimscale: 1e308 }))).not.toThrow();
  });

  it('escala, giro e inserção absurdos nunca lançam: o INSERT entra, dá a nota ou recusa o arquivo por coordenada', () => {
    const absurd = [1e-300, 1e-12, 1e12, 1e300, -1e300, 4e9, Infinity, NaN];
    for (const v of absurd) {
      const entities =
        insert('B', { scale: v }) +
        insert('B', { scaleX: v, scaleY: 1 }) +
        insert('B', { rotation: v }) +
        insert('B', { x: v, y: 1 }) +
        insert('*U1', { scale: v }) +
        dimension('*U1', { offset: [v, v] });
      const blocks = [block('B', [v, v], line(0, 0, 1, 0)), block('*U1', [0, v], line(0, 0, 1, 0), 1)];
      expect(() => readDxf(dxfFile(entities, EXT, blocks)), String(v)).not.toThrow();
    }
  });

  it('entradas embaralhadas com blocos, MINSERT, ATTRIB, cotas e LEADER nunca lançam e voltam sempre em tempo curto', () => {
    const base =
      dxfFile(
        insert('B', { x: 10, y: 10, columns: 3, rows: 2, columnSpacing: 5, rowSpacing: 5, attribs: [attrib('a', 1, 1, 2), attrib('b', 2, 2, 2, { flags: 1 })] }) +
          dimension('*D1', { offset: [3, 4] }) +
          leader([[0, 0], [10, 10], [20, 0]], { dimstyle: 'Meu' }) +
          insert('*U2', { x: 30, rotation: 45, scale: 2, color: 1 }) +
          insert('Fora'),
        EXT,
        [
          block('B', [1, 1], withPaint(line(1, 1, 9, 9), { color: 0 }) + insert('Dentro', { x: 2 }) + attdef('t', 0, 0, 1)),
          block('Dentro', [0, 0], circle(3, 3, 2) + text('x', 1, 1, 2)),
          block('Fora', [0, 0], insert('Fora') + insert('B')),
          block('*D1', [0, 0], line(0, 0, 40, 0) + insert('Seta', { x: 40 }), 1),
          block('Seta', [0, 0], solid([0, 0], [1, 0.2], [1, -0.2])),
          block('*U2', [0, 0], line(0, 0, 5, 5) + insert('*U2'), 1),
        ],
        { dimStyles: [dimstyle('Meu', { arrowSize: 3, scale: 2 })] },
      );
    expect(readDxf(base).ok).toBe(true);
    let state = 12345;
    const next = (): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state / 0x100000000;
    };
    const tokens = ['0', '1', '-1', '1e30', '1e-30', 'NaN', 'abc', '', '32767', '65536', '*U2', 'B', 'Dentro', 'Fora', 'LINE', 'INSERT', 'ENDBLK', 'BLOCK', 'SEQEND', 'ATTRIB', 'DIMENSION', 'LEADER', '70', '1', '4', '8'];
    const lines = base.split('\n');
    const started = Date.now();
    for (let round = 0; round < 300; round++) {
      const copy = [...lines];
      for (let k = 0; k < 1 + Math.floor(next() * 6); k++) {
        const at = Math.floor(next() * copy.length);
        const kind = next();
        if (kind < 0.6) copy[at] = tokens[Math.floor(next() * tokens.length)]!;
        else if (kind < 0.8) copy.splice(at, 1);
        else copy.splice(at, 0, tokens[Math.floor(next() * tokens.length)]!);
      }
      const source = copy.join('\n');
      let result: ReturnType<typeof readDxf> | null = null;
      expect(() => (result = readDxf(source)), `rodada ${round}`).not.toThrow();
      const r = result as ReturnType<typeof readDxf> | null;
      if (r && r.ok) {
        for (const g of r.drawing.graphics) for (const item of g.items) if (item.kind === 'instance') expect(item.graphic).toBeLessThan(r.drawing.graphics.indexOf(g));
        for (const item of r.drawing.items) if (item.kind === 'instance') expect(item.graphic).toBeLessThan(r.drawing.graphics.length);
      }
    }
    expect(Date.now() - started).toBeLessThan(15_000);
  }, 30_000);
});
