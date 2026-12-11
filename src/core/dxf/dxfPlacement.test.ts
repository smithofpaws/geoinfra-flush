import { describe, expect, it } from 'vitest';
import { checkDocument, DOCUMENT_RULES } from '../checkDocument';
import { createDocument, frameContentAt, setFrameContent } from '../document';
import { groupBounds } from '../group';
import { parseDocument, serializeDocument } from '../nfl';
import { emptyShape } from '../shape';
import { fakeEnvironment, fakeFont } from '../text/fixtures';
import { faceKey, type FontEnvironment } from '../text/fonts';
import { resolveTexts, lineMetricsOf } from '../text/layout';
import type { FontFile } from '../text/sfnt';
import { dxfFile, line, mtext, style, text } from './dxfFixtures';
import { readDxf, type DxfDrawing } from './dxfImport';
import { dxfGroup, dxfStageOffset, dxfTextFaces, dxfTextNotes } from './dxfPlacement';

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
