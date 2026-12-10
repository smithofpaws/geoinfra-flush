import { describe, expect, it } from 'vitest';
import { parseXml } from '../xml';
import { readXflDocument, XflDocumentError } from './document';
import { xflElements, xflShapeData, type XflExtraKind } from './elements';

const root = (xml: string) => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
const read = (inner: string, attrs = '') => readXflDocument(root(`<DOMDocument ${attrs}><timelines>${inner}</timelines></DOMDocument>`));
const layer = (attrs: string, frames = '') => `<DOMLayer ${attrs}>${frames ? `<frames>${frames}</frames>` : ''}</DOMLayer>`;
const scene = (layers: string, name = 'Scene 1') => `<DOMTimeline name="${name}"><layers>${layers}</layers></DOMTimeline>`;
const RECT = (x: number, y: number, w: number, h: number): string => `!${x} ${y}|${x + w} ${y}!${x + w} ${y}|${x + w} ${y + h}!${x + w} ${y + h}|${x} ${y + h}!${x} ${y + h}|${x} ${y}`;
const shape = (edges: string, extra = '', fills = '<fills><FillStyle index="1"><SolidColor color="#FF0000"/></FillStyle></fills>'): string =>
  `<DOMShape ${extra}>${fills}<edges><Edge fillStyle1="1" edges="${edges}"/></edges></DOMShape>`;
const tally = () => {
  const counts: Partial<Record<XflExtraKind, number>> = {};
  return { counts, count: (k: XflExtraKind, n = 1) => void (counts[k] = (counts[k] ?? 0) + n) };
};

describe('readXflDocument', () => {
  it('padrões 550 × 400 / 24 / branco', () => {
    const { tree, extra } = read(scene(layer('name="L"')), '');
    expect(tree.document).toEqual({ width: 550, height: 400, frameRate: 24, backgroundColor: '#ffffff' });
    expect(extra).toEqual({});
    expect(tree.scenesState).toEqual({ current: null, next: null });
  });

  it('palco decimal, fps decimal, fundo; palco e fps fora da faixa são presos e contados', () => {
    const ok = read(scene(layer('name="L"')), 'width="828.7" height="402.8" frameRate="29.97" backgroundColor="#336699"');
    expect(ok.tree.document).toEqual({ width: 828.7, height: 402.8, frameRate: 29.97, backgroundColor: '#336699' });
    const big = read(scene(layer('name="L"')), 'width="5000" height="0" frameRate="500"');
    expect(big.tree.document).toMatchObject({ width: 2880, height: 1, frameRate: 120 });
    expect(big.extra).toEqual({ stageClamped: 1, frameRateClamped: 1 });
  });

  it('index ignorado: começo = soma das durações', () => {
    const frames = '<DOMFrame index="9" duration="2"/><DOMFrame index="0"/><DOMFrame index="1" duration="4"/>';
    const { tree } = read(scene(layer('name="L"', frames)));
    expect(tree.scenes[0]!.layers[0]!.keyframes.map((k) => [k.start, k.duration])).toEqual([[0, 2], [2, 1], [3, 4]]);
  });

  it('camadas: tipo, mãe, olho, trava, contorno, cor padrão #4F4FFF, sem frames = 0 quadros', () => {
    const layers = [
      layer('name="Guia" layerType="guide"'),
      layer('name="Mascara" layerType="mask" locked="true"'),
      layer('name="Mascarada" parentLayerIndex="1"'),
      layer('name="Pasta" layerType="folder" color="#FF4F4F"'),
      layer('name="Filha" parentLayerIndex="3" visible="false" outline="true" heightMultiplier="2" current="true"'),
      layer('name="Estranha" layerType="camera"'),
    ].join('');
    const { tree, extra } = read(scene(layers));
    const ls = tree.scenes[0]!.layers;
    expect(ls.map((l) => [l.name, l.typeCode, l.parent])).toEqual([['Guia', 1, null], ['Mascara', 4, null], ['Mascarada', 0, 1], ['Pasta', 3, null], ['Filha', 0, 3], ['Estranha', 0, null]]);
    expect(ls[0]!.color).toBe('#4f4fff');
    expect(ls[3]!.color).toBe('#ff4f4f');
    expect(ls[1]!.locked).toBe(true);
    expect(ls[4]).toMatchObject({ visible: false, outline: true, height: 200, current: true });
    expect(ls[0]!.keyframes).toEqual([]);
    expect(extra).toEqual({ laterFeature: 1 });
  });

  it('a mãe tem de ser pasta, máscara ou guia acima; filha fora do bloco fica sem mãe', () => {
    const layers = [layer('name="Pasta" layerType="folder"'), layer('name="Solta"'), layer('name="Filha" parentLayerIndex="0"'), layer('name="Normal"'), layer('name="Abaixo" parentLayerIndex="3"'), layer('name="Acima" parentLayerIndex="9"')].join('');
    const ls = read(scene(layers)).tree.scenes[0]!.layers;
    expect(ls.map((l) => l.parent)).toEqual([null, null, null, null, null, null]);
  });

  it('pasta ganha o comprimento da cena', () => {
    const layers = layer('name="Pasta" layerType="folder"') + layer('name="A" parentLayerIndex="0"', '<DOMFrame index="0" duration="7"/>');
    const ls = read(scene(layers)).tree.scenes[0]!.layers;
    expect(ls[0]!.keyframes.map((k) => k.duration)).toEqual([7]);
  });

  it('rótulos: name, comment e anchor', () => {
    const frames = '<DOMFrame index="0" name="a" labelType="comment"/><DOMFrame index="1" name="b" labelType="anchor"/><DOMFrame index="2" name="c"/><DOMFrame index="3"/>';
    const ks = read(scene(layer('name="L"', frames))).tree.scenes[0]!.layers[0]!.keyframes;
    expect(ks.map((k) => k.label)).toEqual([{ name: 'a', type: 'comment' }, { name: 'b', type: 'anchor' }, { name: 'c', type: 'name' }, null]);
  });

  it('keyframe vazio, com <elements/> e sem', () => {
    const ks = read(scene(layer('name="L"', '<DOMFrame index="0"/><DOMFrame index="1"><elements/></DOMFrame>'))).tree.scenes[0]!.layers[0]!.keyframes;
    expect(ks.map((k) => k.elements)).toEqual([[], []]);
  });

  it('duração fora de 1..65535: failed-to-open', () => {
    for (const d of ['0', '-1', '65536', 'abc', '1.5']) {
      expect(() => read(scene(layer('name="L"', `<DOMFrame index="0" duration="${d}"/>`)))).toThrow(XflDocumentError);
    }
    expect(() => read(scene(layer('name="L"', '<DOMFrame index="0" duration="65535"/>')))).not.toThrow();
  });

  it('cenas na ordem, com o nome; sem DOMTimeline fica uma cena vazia', () => {
    const { tree } = read(scene(layer('name="L"'), 'Intro') + scene(layer('name="M"'), 'Acentuação'));
    expect(tree.scenes.map((s) => s.name)).toEqual(['Intro', 'Acentuação']);
    const empty = readXflDocument(root('<DOMDocument/>'));
    expect(empty.tree.scenes).toHaveLength(1);
    expect(empty.tree.scenes[0]!.layers).toHaveLength(1);
  });

  it('script, som e itens de <media> entram nas contagens; o tween é lido e <symbols> não conta mais', () => {
    const frames = '<DOMFrame index="0" tweenType="motion" soundName="x.mp3"><Actionscript><script><![CDATA[stop();]]></script></Actionscript></DOMFrame><DOMFrame index="1" tweenType="motion object"/><DOMFrame index="2" tweenType="shape"/>';
    const r = readXflDocument(root(`<DOMDocument><symbols><Include href="a.xml"/><Include href="b.xml"/></symbols><media><DOMSoundItem name="x"/></media><timelines>${scene(layer('name="L"', frames))}</timelines></DOMDocument>`));
    const ks = r.tree.scenes[0]!.layers[0]!.keyframes;
    expect(ks[0]).toMatchObject({ script: 'stop();', sound: true, tween: 'classic' });
    expect(ks.map((k) => k.tween)).toEqual(['classic', 'none', 'shape']);
    // Os dois Include sem arquivo viram itens que não abriram (aviso unreadableSymbol, no omittedCounts); só o <media> conta aqui.
    expect(r.extra).toEqual({ libraryItem: 1, laterFeature: 1 });
    expect(r.tree.symbols.map((s) => [s.entry.name, s.ok])).toEqual([['a', false], ['b', false]]);
  });
});

describe('pasta de camadas aberta ou fechada', () => {
  it('pasta com open="false" abre fechada (expanded false); sem o atributo, aberta', () => {
    const layers = [layer('name="Aberta" layerType="folder"'), layer('name="Fechada" layerType="folder" open="false"'), layer('name="Explícita" layerType="folder" open="true"'), layer('name="Normal" open="false"')].join('');
    const { tree } = read(scene(layers));
    expect(tree.scenes[0]!.layers.map((l) => l.expanded)).toEqual([undefined, false, undefined, undefined]);
  });
});

describe('xflShapeData e xflElements', () => {
  it('índice de estilo ausente = transparente e compacto', () => {
    const data = xflShapeData(
      root(`<DOMShape><fills><FillStyle index="7"><SolidColor color="#00AA00"/></FillStyle></fills><edges><Edge fillStyle1="7" fillStyle0="9" strokeStyle="4" edges="!0 0|20 0|20 20|0 0"/></edges></DOMShape>`),
      () => undefined,
    );
    expect(data.fills).toEqual([{ color: '#00aa00', gradient: null }, { color: '#00000000', gradient: null }]);
    expect(data.strokes).toHaveLength(1);
    expect(data.strokes[0]).toMatchObject({ thickness: 0, color: '#00000000' });
    expect(data.edges[0]).toMatchObject({ right: 1, left: 2, stroke: 1 });
  });

  it('ponta fora do meio twip arredondada; controle em 1/256; trecho de comprimento zero fora', () => {
    const data = xflShapeData(root(`<DOMShape><edges><Edge edges="!10.3 0|20 0[30.3 5 40.04 0|40 0"/></edges></DOMShape>`), () => undefined);
    expect(data.edges).toHaveLength(2);
    expect(data.edges[0]).toMatchObject({ from: [Math.round(10.3 * 256 / 128) * 128, 0], to: [5120, 0], control: null });
    expect(data.edges[1]!.control).toEqual([Math.floor(30.3 * 256), 1280]);
    expect(data.edges[1]!.to).toEqual([10240, 0]);
  });

  it('preenchimento aberto tirado; o traço fica', () => {
    const open = xflShapeData(root(`<DOMShape><fills><FillStyle index="1"><SolidColor/></FillStyle></fills><strokes><StrokeStyle index="1"><SolidStroke><fill><SolidColor/></fill></SolidStroke></StrokeStyle></strokes><edges><Edge fillStyle1="1" strokeStyle="1" edges="!0 0|100 0|100 100"/></edges></DOMShape>`), () => undefined);
    expect(open.edges.map((e) => [e.right, e.stroke])).toEqual([[0, 1], [0, 1]]);
    const closed = xflShapeData(root(`<DOMShape><fills><FillStyle index="1"><SolidColor/></FillStyle></fills><edges><Edge fillStyle1="1" edges="${RECT(0, 0, 100, 100)}"/></edges></DOMShape>`), () => undefined);
    expect(closed.edges.every((e) => e.right === 1)).toBe(true);
  });

  it('ponta solta de um lado de aresta é podada: a região fechada continua pintada (L azul da Library)', () => {
    const data = xflShapeData(
      root('<DOMShape><fills><FillStyle index="1"><SolidColor color="#3366CC"/></FillStyle><FillStyle index="2"><SolidColor color="#CC3333"/></FillStyle></fills><edges><Edge fillStyle1="1" edges="!400 0|1200 0!1200 0|1200 800!1200 800|0 800!0 800|0 400"/><Edge fillStyle0="1" fillStyle1="2" edges="!400 0|400 400!400 400|0 400!0 400|0 0"/><Edge fillStyle1="2" edges="!0 0|400 0"/></edges></DOMShape>'),
      () => undefined,
    );
    expect(data.fills).toHaveLength(2);
    // Azul: os 4 trechos de fillStyle1 e os 2 de fillStyle0 que fecham; o trecho (0,400)->(0,0) fica sem a cor. Vermelho: intacto.
    expect(data.edges.filter((e) => e.right === 1)).toHaveLength(4);
    expect(data.edges.filter((e) => e.left === 1)).toHaveLength(2);
    expect(data.edges.filter((e) => e.right === 2)).toHaveLength(4);
  });

  it('Edge só com cubics é ignorada sem contar; notação desconhecida conta uma vez por Edge', () => {
    const { counts, count } = tally();
    const data = xflShapeData(root(`<DOMShape><edges><Edge cubics="!0 0(;1 1,2 2,3 3);"/><Edge edges="!0 0|10 0X"/><Edge edges="!0 0Y"/></edges></DOMShape>`), count);
    expect(data.edges).toHaveLength(1);
    expect(counts).toEqual({ edgeNotation: 2 });
  });

  it('DOMShape comuns do quadro somam numa forma só, cada um com a sua tabela', () => {
    const els = xflElements(
      root(`<elements>${shape(RECT(0, 0, 100, 100), '', '<fills><FillStyle index="1"><SolidColor color="#FF0000"/></FillStyle></fills>')}${shape(RECT(200, 0, 100, 100), '', '<fills><FillStyle index="1"><SolidColor color="#0000FF"/></FillStyle></fills>')}</elements>`),
      () => undefined,
    );
    expect(els).toHaveLength(1);
    const first = els[0]!;
    expect(first.kind).toBe('shape');
    if (first.kind !== 'shape') return;
    expect(first.data.fills.map((f) => f.color)).toEqual(['#ff0000', '#0000ff']);
    expect(first.data.edges.map((e) => e.right)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it('DOMShape com matriz: translação exata em twips', () => {
    const els = xflElements(root(`<elements>${shape('!0 0|20 0!20 0|20 20!20 20|0 0', '').replace('<DOMShape >', '<DOMShape><matrix><Matrix tx="100" ty="-5"/></matrix>')}</elements>`), () => undefined);
    const first = els[0]!;
    if (first.kind !== 'shape') throw new Error('forma');
    expect(first.data.edges[0]!.from).toEqual([2000 * 256, -100 * 256]);
  });

  it('Drawing Object: arestas locais + matriz, ponto de transformação e trava', () => {
    const xml = `<elements><DOMShape isDrawingObject="true" locked="true"><matrix><Matrix tx="100"/></matrix><transformationPoint><Point x="10" y="20"/></transformationPoint><fills><FillStyle index="1"><SolidColor/></FillStyle></fills><edges><Edge fillStyle1="1" edges="${RECT(400, 400, 200, 200)}"/></edges></DOMShape></elements>`;
    const el = xflElements(root(xml), () => undefined)[0]!;
    expect(el).toMatchObject({ kind: 'drawingObject', matrix: [1, 0, 0, 1, 2000, 0], point: [2200, 400], locked: true, children: [] });
    if (el.kind !== 'drawingObject') return;
    expect(el.data.edges[0]!.from).toEqual([400 * 256, 400 * 256]);
  });

  it('grupo: só a matriz do membro conta (a do grupo e as dos aninhados não compõem)', () => {
    const member = (tx: number): string => shape(RECT(0, 0, 100, 100)).replace('<DOMShape >', `<DOMShape><matrix><Matrix tx="${tx}"/></matrix>`);
    const xml = `<elements><DOMGroup><matrix><Matrix tx="100"/></matrix><members>${member(0)}<DOMShape isDrawingObject="true"><matrix><Matrix tx="7"/></matrix><edges><Edge edges="!0 0|20 0"/></edges></DOMShape></members></DOMGroup></elements>`;
    const g = xflElements(root(xml), () => undefined)[0]!;
    if (g.kind !== 'group') throw new Error('grupo');
    expect(g.matrix).toEqual([1, 0, 0, 1, 2000, 0]);
    // O membro sem matriz fica onde está (a origem): nos dados do grupo ele recua pela matriz do grupo.
    expect(g.data.edges[0]!.from).toEqual([-2000 * 256, 0]);
    expect(g.children).toHaveLength(1);
    expect(g.children[0]).toMatchObject({ kind: 'drawingObject', matrix: [1, 0, 0, 1, 140, 0] });
  });

  it('o que não se lê vira contagem: instâncias, bitmaps, textos, filtros, primitivos e versão posterior', () => {
    const { counts, count } = tally();
    const els = xflElements(
      root(
        '<elements><DOMSymbolInstance><filters><BlurFilter/></filters></DOMSymbolInstance><DOMSymbolInstance/><DOMBitmapInstance/><DOMStaticText/><DOMDynamicText><filters><GlowFilter/></filters></DOMDynamicText><DOMTLFText/><DOMRectangleObject/><DOMOvalObject/><DOMVideoInstance/></elements>',
      ),
      count,
    );
    expect(counts).toEqual({ instance: 2, filters: 2, bitmap: 1, text: 3, laterFeature: 1 });
    expect(els.map((e) => e.kind)).toEqual(['rectanglePrimitive', 'ovalPrimitive']);
  });

  it('bitmap fill, perfil de largura e estilos desconhecidos contam', () => {
    const { counts, count } = tally();
    xflShapeData(
      root(
        '<DOMShape><fills><FillStyle index="1"><BitmapFill/></FillStyle><FillStyle index="2"><Odd/></FillStyle></fills><strokes><StrokeStyle index="1"><SolidStroke><fill><SolidColor/></fill><profile/></SolidStroke></StrokeStyle></strokes><edges><Edge fillStyle1="1" strokeStyle="1" edges="!0 0|10 0"/></edges></DOMShape>',
      ),
      count,
    );
    expect(counts).toEqual({ bitmapFill: 1, laterFeature: 1, variableWidth: 1 });
  });
});
