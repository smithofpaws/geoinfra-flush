import { describe, expect, it } from 'vitest';
import type { GroupElement } from '../document';
import { fakeFont } from '../text/fixtures';
import { faceKey, type FontEnvironment } from '../text/fonts';
import { circle, dxfFile, hatch, insert, line, mtext, pair, polyline, spline, style, text, withPaint } from './dxfFixtures';
import { dxfGroup, dxfTextNotes } from './dxfPlacement';
import { DXF_COORD_LIMIT, DXF_CROSSING_LIMIT, DXF_ENTITY_LIMIT, DXF_FILL_SEGMENT_LIMIT, DXF_FONT_NAME_LIMIT, DXF_MAX_BYTES, DXF_SEGMENT_LIMIT, DXF_TEXT_CHARACTER_LIMIT, readDxf, readDxfBytes, type DxfDrawing } from './dxfImport';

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
