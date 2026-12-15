import { describe, expect, it } from 'vitest';
import { checkDocument, DOCUMENT_RULES } from '../checkDocument';
import { blankKeyframe, createDocument, createLayer, frameContentAt, setFrameContent, type SymbolItem } from '../document';
import { groupBounds } from '../group';
import { parseDocument, serializeDocument } from '../nfl';
import { emptyShape } from '../shape';
import { symbolAllocator } from '../svg/svgPlacement';
import { fakeEnvironment, fakeFont } from '../text/fixtures';
import { faceKey, type FontEnvironment } from '../text/fonts';
import { resolveTexts, lineMetricsOf } from '../text/layout';
import type { FontFile } from '../text/sfnt';
import { block, dxfFile, insert, line, mtext, style, text, withPaint } from './dxfFixtures';
import { DXF_BLOCK_NESTING_LIMIT, readDxf, type DxfDrawing } from './dxfImport';
import { dxfGroup, dxfPlaced, dxfStageOffset, dxfSymbols, dxfTextFaces, dxfTextNotes, type DxfPlaced } from './dxfPlacement';

/** A fonte falsa é o destino da fonte que falta (o estilo `txt` de todo desenho antigo): cada A avança 600 de 1000 por em, o ascent é 800. */
const env: FontEnvironment = { ...fakeEnvironment(), defaultFont: 'Fake' };
const drawingOf = (source: string): DxfDrawing => {
  const r = readDxf(source);
  if (!r.ok) throw new Error(`recusado: ${r.failure.kind}`);
  return r.drawing;
};
/** Um TEXT de 20 px de tamanho (altura 20/1,4 numa escala 1). */
const one = (options: Parameters<typeof text>[4] = {}, content = 'AAA', at: [number, number] = [100, 288 - 200]): DxfDrawing =>
  drawingOf(dxfFile(text(content, at[0], at[1], 20 / 1.4, options), [0, 0, 288, 288]));
const ascent = (d: DxfDrawing): number => lineMetricsOf({ ...dxfGroup(d, env)!.elements[0]!.text!.runs[0]! }, env).ascentExact / 20;

describe('o campo do TEXT', () => {
  it('Static, Anti-alias for animation, a fonte do estilo (a que falta leva o nome dele para a Font Mapping), linha de base no ponto de inserção', () => {
    const d = one();
    const group = dxfGroup(d, env)!;
    const [field] = group.elements;
    expect(field!.text).toMatchObject({ textType: 'static', renderingMode: 'standard', autoExpand: true, orientation: 'horizontal', selectable: false });
    const run = field!.text!.runs[0]!;
    expect(run).toMatchObject({ characters: 'AAA', face: 'txt', postScript: 'txt', size: 20, fillColor: '#000000', alignment: 'left', bold: false, italic: false, autoKern: false });
    expect(field!.matrix).toMatchObject({ a: 1, b: 0, c: 0, d: 1, tx: 100 });
    // A linha de base (o topo do campo mais o ascent) passa pelo ponto de inserção (100, 200).
    expect(field!.matrix!.ty + ascent(d)).toBeCloseTo(200, 1);
    expect(field!.matrix!.ty).toBeCloseTo(200 - 16, 1);
    // A área sai do layout (3 letras de 12 px mais 4 twips).
    expect(field!.text!.area.maxX - field!.text!.area.minX).toBeCloseTo(36.2, 1);
  });

  it('o alinhamento pela largura recua metade (centro) ou a largura inteira (direita) ao longo da linha de base', () => {
    // 'AAA' mede 36 px (três A de 12); a largura do campo é isso mais 4 twips.
    const centered = dxfGroup(one({ halign: 1, align: [100, 88] }), env)!.elements[0]!;
    expect(centered.matrix!.tx).toBeCloseTo(100 - 36 / 2, 1);
    const right = dxfGroup(one({ halign: 2, align: [100, 88] }), env)!.elements[0]!;
    expect(right.matrix!.tx).toBeCloseTo(100 - 36, 1);
    // O alinhado (3) cobre os dois pontos, centrado entre eles (50 px de comprimento para 36 de texto): o começo cai no ponto de inserção.
    const aligned = dxfGroup(one({ halign: 3, align: [150, 88] }), env)!.elements[0]!;
    expect(aligned.matrix!.tx).toBeCloseTo(100, 1);
    expect(aligned.matrix!.a).toBeCloseTo(50 / 36, 3);
  });

  it('o giro e a largura vão na matriz; o ponto da linha de base segue o giro', () => {
    const d = one({ rotation: 90 });
    const rotated = dxfGroup(d, env)!.elements[0]!.matrix!;
    // Giro anti-horário no desenho = horário na tela: o eixo do texto aponta para cima na tela.
    expect(rotated).toMatchObject({ a: 0, b: -1, c: 1, d: 0 });
    // O ponto (0, ascent) do campo cai na âncora (100, 200).
    expect(rotated.tx + rotated.c * ascent(d)).toBeCloseTo(100, 1);
    expect(rotated.ty + rotated.d * ascent(d)).toBeCloseTo(200, 1);
    const wide = dxfGroup(one({ widthFactor: 2 }), env)!.elements[0]!.matrix!;
    expect(wide).toMatchObject({ a: 2, b: 0, c: 0, d: 1 });
    // A largura dobrada também recua o centro pelo dobro.
    const wideCentered = dxfGroup(one({ widthFactor: 2, halign: 1, align: [100, 88] }), env)!.elements[0]!.matrix!;
    expect(wideCentered.tx).toBeCloseTo(100 - 36, 1);
    // Girado e alinhado ao centro: o recuo vai ao longo da linha de base girada (metade dos 36 px, para baixo na tela).
    const spin = dxfGroup(one({ rotation: 90, halign: 1, align: [100, 88] }), env)!.elements[0]!.matrix!;
    expect(spin.ty + spin.d * ascent(d) + spin.b * 18).toBeCloseTo(200, 1);
    expect(spin.ty).toBeCloseTo(200 + 18, 1);
  });

  it('a matriz cai na grade do original', () => {
    const m = dxfGroup(one({ rotation: 33.3, widthFactor: 1.7, halign: 1, align: [101.234, 88.777] }), env)!.elements[0]!.matrix!;
    for (const v of [m.tx, m.ty]) expect(Math.abs(v * 20 - Math.round(v * 20))).toBeLessThan(1e-6);
    for (const v of [m.a, m.b, m.c, m.d]) expect(Math.abs(v * 65536 - Math.round(v * 65536))).toBeLessThan(1e-6);
  });

  it('os textos entram na ordem do arquivo, por cima da forma, e o grupo não é Drawing Object nem tem matriz', () => {
    const d = drawingOf(dxfFile(text('um', 10, 10, 5) + line(0, 0, 100, 100) + text('dois', 20, 20, 5) + text('tres', 30, 30, 5), [0, 0, 100, 100]));
    const group = dxfGroup(d, env)!;
    expect(group.shape.edges).toHaveLength(1);
    expect(group.elements.map((e) => e.text!.runs[0]!.characters)).toEqual(['um', 'dois', 'tres']);
    expect(group.matrix).toBeUndefined();
    expect(group.drawingObject).toBeUndefined();
  });

  it('nada desenhado dá null; só texto ou só traço dão o grupo', () => {
    expect(dxfGroup(drawingOf(dxfFile('', [0, 0, 10, 10])), env)).toBeNull();
    expect(dxfGroup(drawingOf(dxfFile(line(0, 0, 1, 1), null)), env)).toBeNull();
    expect(dxfGroup(one(), env)!.shape.edges).toEqual([]);
    expect(dxfGroup(drawingOf(dxfFile(line(0, 0, 10, 10), [0, 0, 10, 10])), env)!.elements).toEqual([]);
  });

  it('as faces do layout são as de cada trecho e a substituta da que falta, sem repetir; sem texto, nenhuma', () => {
    expect(dxfTextFaces(one(), env).map((f) => f.postScript)).toEqual(['Fake']);
    expect(dxfTextFaces(drawingOf(dxfFile(line(0, 0, 10, 10), [0, 0, 10, 10])), env)).toEqual([]);
    // Dois textos usam a mesma face uma vez só.
    expect(dxfTextFaces(drawingOf(dxfFile(text('a', 0, 0, 5) + text('b', 5, 5, 5), [0, 0, 10, 10])), env)).toHaveLength(1);
    // A fonte instalada de cada trecho (pelo nome do arquivo do estilo e pelo \f do MTEXT) e a substituta da que falta (a padrão), na ordem do uso.
    const fake = fakeFont();
    const courier: FontFile = { ...fake, info: { ...fake.info, file: 'C:\\Fonts\\cour.ttf', family: 'Courier New', postScript: 'CourierNewPSMT', fullName: 'Courier New' } };
    const gothic: FontFile = { ...fake, info: { ...fake.info, file: 'C:\\Fonts\\msgothic.ttc', family: 'MS Gothic', postScript: 'MS-Gothic', fullName: 'MS Gothic' } };
    const fonts: FontEnvironment = { catalog: [fake.info, courier.info, gothic.info], files: new Map([[faceKey(fake.info), fake], [faceKey(courier.info), courier]]), mapping: [], defaultFont: 'Fake' };
    const styles = [style('Standard', { font: 'romans.shx' }), style('Corpo', { font: 'cour.ttf' })];
    const sources = dxfFile(text('A', 10, 10, 5, { style: 'Corpo' }) + text('B', 20, 20, 5) + mtext('A\\fCourier New;B', 30, 30, 5) + text('日本', 40, 40, 5, { style: 'Corpo' }), [0, 0, 100, 100], [], { styles });
    expect(dxfTextFaces(drawingOf(sources), fonts).map((f) => f.postScript)).toEqual(['CourierNewPSMT', 'Fake', 'MS-Gothic']);
  });

  it('as notas da colocação somam por tipo na ordem do arquivo', () => {
    const styles = [style('Standard', { font: 'romans.shx' })];
    const d = drawingOf(dxfFile(text('A', 10, 10, 5) + mtext('B', 20, 20, 5) + text('C', 30, 30, 5), [0, 0, 100, 100], [], { styles }));
    expect(dxfTextNotes(d, env)).toEqual([
      { kind: 'missingFont', type: 'TEXT', count: 2 },
      { kind: 'missingFont', type: 'MTEXT', count: 1 },
    ]);
    expect(dxfTextNotes(drawingOf(dxfFile(line(0, 0, 10, 10), [0, 0, 10, 10])), env)).toEqual([]);
  });

  it('o grupo com TEXT, MTEXT e sublinhado passa no checkDocument e reabre igual pelo .nfl', () => {
    const group = dxfGroup(drawingOf(dxfFile(text('AAA', 10, 10, 5, { rotation: 20 }) + text('A', 20, 20, 5, { color: 1 }) + mtext('A\\PAA\\L A\\l', 30, 30, 5, { width: 30 }) + text('%%uAA%%u', 40, 40, 5) + line(0, 0, 100, 100), [0, 0, 100, 100])), env)!;
    // O sublinhado vira grupo com o campo; os outros textos são o campo.
    expect(group.elements.filter((e) => e.text === undefined)).toHaveLength(2);
    const doc = setFrameContent(createDocument(), 0, 0, { shape: emptyShape(), elements: [group] });
    expect(checkDocument(doc, 10, DOCUMENT_RULES)).toEqual([]);
    const reopened = parseDocument(serializeDocument(doc), 'dxf.nfl');
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    expect(frameContentAt(resolveTexts(reopened.doc, env), 0, 0)!.elements).toEqual(frameContentAt(doc, 0, 0)!.elements);
  });
});

describe('o deslocamento do Import to Stage', () => {
  it('o centro da caixa vai ao centro da vista, no twip', () => {
    expect(dxfStageOffset({ minX: 0, minY: 0, maxX: 288, maxY: 68.2 }, [275.45, 199.95])).toEqual([131.45, 165.85]);
  });

  it('a esquerda e o topo não ficam abaixo de 0, cada eixo à parte; a direita e a de baixo passam', () => {
    expect(dxfStageOffset({ minX: 0, minY: 0, maxX: 576, maxY: 288 }, [275.45, 199.95])).toEqual([0, 55.95]);
    expect(dxfStageOffset({ minX: 0, minY: 0, maxX: 288, maxY: 288 }, [-1000, 5000])).toEqual([0, 4856]);
    expect(dxfStageOffset({ minX: 0, minY: 0, maxX: 100, maxY: 100 }, [10, 10])).toEqual([0, 0]);
    // A caixa que já tem esquerda positiva e passaria de 0 também prende.
    expect(dxfStageOffset({ minX: 5, minY: 5, maxX: 105, maxY: 105 }, [20, 300])).toEqual([-5, 245]);
  });

  it('com a caixa fora da grade o piso 0 arredonda ao twip', () => {
    const [dx] = dxfStageOffset({ minX: 0.123, minY: 0, maxX: 500, maxY: 10 }, [10, 5]);
    expect(Math.abs(dx * 20 - Math.round(dx * 20))).toBeLessThan(1e-6);
    expect(Math.abs(dx + 0.123)).toBeLessThanOrEqual(0.025);
  });

  it('o grupo de texto tem caixa com a margem do campo', () => {
    const box = groupBounds(dxfGroup(one(), env)!)!;
    expect(box.maxX - box.minX).toBeCloseTo(36.2 + 4, 1);
  });
});

describe('os Graphics dos blocos', () => {
  const byBlock = (e: string): string => withPaint(e, { color: 0 });
  /** O arquivo com um bloco BYBLOCK inserido em duas cores: dois Graphics de nome B. */
  const twoColors = (): DxfDrawing => drawingOf(dxfFile(insert('B', { x: 10, y: 10, color: 1 }) + insert('B', { x: 60, y: 10, color: 5 }), [0, 0, 100, 100], [block('B', [0, 0], byBlock(line(0, 0, 20, 0)))]));
  const placedOf = (d: DxfDrawing): DxfPlaced => {
    const placed = dxfPlaced(d, env);
    if (!placed) throw new Error('nada posto');
    return placed;
  };

  it('os Graphics dos blocos levam o nome do bloco e o repetido vira copy sem janela', () => {
    const { symbols, group } = dxfSymbols(placedOf(twoColors()), symbolAllocator([], new Set()), 7);
    expect(symbols.map((s) => s.name)).toEqual(['B', 'B copy']);
    expect(symbols.map((s) => s.id)).toEqual(['sym-1', 'sym-2']);
    for (const symbol of symbols) {
      expect(symbol).toMatchObject({ symbolType: 'graphic', modified: 7 });
      expect(symbol.folder).toBeUndefined();
      expect(symbol.timeline.layers).toHaveLength(1);
      expect(symbol.timeline.layers[0]!.name).toBe('Layer 1');
      expect(symbol.timeline.layers[0]!.keyframes).toHaveLength(1);
      expect(symbol.timeline.layers[0]!.keyframes[0]!.shape.edges).toHaveLength(1);
    }
    // O grupo do arquivo: duas instâncias, cada uma do Graphic dela, sem forma própria e sem ser Drawing Object.
    expect(group.shape.edges).toEqual([]);
    expect(group.drawingObject).toBeUndefined();
    expect(group.elements.map((e) => e.instance)).toEqual([{ symbolId: 'sym-1', type: 'graphic' }, { symbolId: 'sym-2', type: 'graphic' }]);
    // O quadro de 100 unidades cabe em 288 px (escala 2,88) e o Y é invertido; a escala do bloco não está na matriz (a forma do Graphic já vem em px).
    expect(group.elements.map((e) => e.matrix)).toEqual([{ a: 1, b: 0, c: 0, d: 1, tx: 28.8, ty: 259.2 }, { a: 1, b: 0, c: 0, d: 1, tx: 172.8, ty: 259.2 }]);
    // As cores de cada Graphic.
    expect(symbols.map((s) => s.timeline.layers[0]!.keyframes[0]!.shape.edges[0]!.stroke!.color)).toEqual(['#ff0000', '#0000ff']);
  });

  it('o nome que a Library já usa vira copy também para o primeiro, sem diferenciar maiúsculas', () => {
    const library: SymbolItem[] = [{ id: 'sym-4', name: 'b', symbolType: 'graphic', timeline: { name: 'b', layers: [] } }];
    const { symbols } = dxfSymbols(placedOf(twoColors()), symbolAllocator(library, new Set(['b'])));
    expect(symbols.map((s) => [s.id, s.name])).toEqual([['sym-5', 'B copy'], ['sym-6', 'B copy 2']]);
    expect(symbols[0]!.modified).toBeUndefined();
  });

  it('bloco de nome vazio depois da limpeza vira Symbol N', () => {
    const d = drawingOf(dxfFile(insert('\u0001') + insert('\u0002', { x: 5 }), [0, 0, 100, 100], [block('\u0001', [0, 0], line(0, 0, 10, 0)), block('\u0002', [0, 0], line(0, 5, 10, 5))]));
    expect(d.graphics.map((g) => g.name)).toEqual(['', '']);
    const { symbols } = dxfSymbols(placedOf(d), symbolAllocator([], new Set()));
    expect(symbols.map((s) => s.name)).toEqual(['Symbol 1', 'Symbol 2']);
  });

  it('o Graphic de bloco com texto leva o campo dentro e o bloco dentro de bloco leva a instância', () => {
    const d = drawingOf(
      dxfFile(insert('Fora', { x: 20, y: 20 }), [0, 0, 100, 100], [block('Fora', [0, 0], line(0, 0, 30, 0) + insert('Dentro', { x: 5, y: 5 }) + text('oi', 2, 2, 3)), block('Dentro', [0, 0], line(0, 0, 10, 0))]),
    );
    const { symbols, group } = dxfSymbols(placedOf(d), symbolAllocator([], new Set()));
    expect(symbols.map((s) => s.name)).toEqual(['Dentro', 'Fora']);
    const fora = symbols[1]!.timeline.layers[0]!.keyframes[0]!;
    expect(fora.elements.map((e) => (e.instance ? 'instance' : e.text ? 'text' : 'group'))).toEqual(['instance', 'text']);
    expect(fora.elements[0]!.instance!.symbolId).toBe(symbols[0]!.id);
    expect(group.elements.map((e) => e.instance!.symbolId)).toEqual([symbols[1]!.id]);
  });

  it('o arquivo sem nada no grupo do arquivo não entra, mesmo que um bloco desse Graphic', () => {
    const d = drawingOf(dxfFile(text('x', 10, 10, 1e12), [0, 0, 100, 100], [block('B', [0, 0], line(0, 0, 10, 0))]));
    expect(dxfPlaced(d, env)).toBeNull();
    expect(dxfPlaced(drawingOf(dxfFile(line(0, 0, 10, 0), [0, 0, 100, 100])), env)).toMatchObject({ members: [], graphics: [] });
  });

  it('dxfGroup é o grupo do arquivo com os blocos já postos, e null sem nada', () => {
    const group = dxfGroup(twoColors(), env)!;
    expect(group.elements).toHaveLength(2);
    expect(group.elements.every((e) => e.instance !== undefined)).toBe(true);
    expect(dxfGroup(drawingOf(dxfFile('', [0, 0, 10, 10])), env)).toBeNull();
  });

  it('as faces e as notas olham também os textos dos Graphics', () => {
    const styles = [style('Standard', { font: 'romans.shx' })];
    const d = drawingOf(dxfFile(insert('B') + text('A', 10, 10, 5), [0, 0, 100, 100], [block('B', [0, 0], text('Z', 1, 1, 3) + mtext('Y', 2, 2, 3))], { styles }));
    expect(dxfTextFaces(d, env).map((f) => f.postScript)).toEqual(['Fake']);
    expect(dxfTextNotes(d, env)).toEqual([
      { kind: 'missingFont', type: 'TEXT', count: 2 },
      { kind: 'missingFont', type: 'MTEXT', count: 1 },
    ]);
  });

  it('a cadeia mais funda aceita passa na regra depth do checkDocument no palco e na Library, com texto sublinhado no fundo', () => {
    const count = DXF_BLOCK_NESTING_LIMIT + 3;
    const blocks = Array.from({ length: count }, (_, k) => block(`N${k + 1}`, [0, 0], (k + 1 === DXF_BLOCK_NESTING_LIMIT ? mtext('\\Lab\\l', 5, 5, 3) : line(0, k, 5, k)) + (k + 1 < count ? insert(`N${k + 2}`) : '')));
    const d = drawingOf(dxfFile(insert('N1'), [0, 0, 100, 100], blocks));
    // A cadeia aceita tem DXF_BLOCK_NESTING_LIMIT Graphics, o último com o texto sublinhado (grupo e campo).
    expect(d.graphics).toHaveLength(DXF_BLOCK_NESTING_LIMIT);
    const { symbols, group } = dxfSymbols(placedOf(d), symbolAllocator([], new Set()));
    const base = createDocument();
    const onStage = setFrameContent({ ...base, library: [...symbols] }, 0, 0, { shape: emptyShape(), elements: [group] });
    expect(checkDocument(onStage, 10, ['depth'])).toEqual([]);
    expect(checkDocument(onStage, 10, DOCUMENT_RULES)).toEqual([]);
    const inLibrary = { ...base, library: [...symbols, { id: 'sym-999', name: 'arquivo', symbolType: 'graphic' as const, timeline: { name: 'arquivo', layers: [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements: [group] }] }] } }] };
    expect(checkDocument(inLibrary, 10, ['depth'])).toEqual([]);
    expect(checkDocument(inLibrary, 10, DOCUMENT_RULES)).toEqual([]);
    // O texto sublinhado do fundo é de fato um grupo com campo (dois níveis a mais).
    const deepest = symbols[0]!.timeline.layers[0]!.keyframes[0]!;
    expect(deepest.elements.some((e) => e.text === undefined && e.elements.some((c) => c.text !== undefined))).toBe(true);
  });
});
