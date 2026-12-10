import { describe, expect, it } from 'vitest';
import type { Rgba } from '../color';
import { parseXml, type XmlElement } from '../xml';
import { computeStyle, CSS_COLORS, inheritedStyleKey, INITIAL_SVG_STYLE, parseDeclarations, parseFontFamily, parseStyleSheet, parseSvgColor, type CssRule, type SvgStyle } from './svgStyle';

const CURRENT: Rgba = { r: 10, g: 20, b: 30, a: 255 };
const rgba = (r: number, g: number, b: number, a = 255): Rgba => ({ r, g, b, a });
const color = (text: string) => parseSvgColor(text, CURRENT);

const rootOf = (xml: string): XmlElement => {
  const r = parseXml(xml);
  if (!r.ok) throw new Error(r.error.message);
  return r.root;
};
/** O estilo computado do elemento do texto (pai inicial por padrão), mais as propriedades ignoradas que ele avisou. */
function styleOf(xml: string, css = '', parent: SvgStyle = INITIAL_SVG_STYLE): SvgStyle & { ignored: string[] } {
  const ignored: string[] = [];
  const style = computeStyle(rootOf(xml), parent, parseStyleSheet(css).rules, (p) => ignored.push(p));
  return { ...style, ignored };
}
const solid = (r: number, g: number, b: number, a = 255) => ({ kind: 'color', rgba: rgba(r, g, b, a) });

describe('parseSvgColor', () => {
  it('cores: hex de 3, 4, 6 e 8 dígitos, rgb() e rgba(), hsl(), nomes, transparent e currentColor', () => {
    // Hex.
    expect(color('#f00')).toEqual(rgba(255, 0, 0));
    expect(color('#F00A')).toEqual(rgba(255, 0, 0, 0xaa));
    expect(color('#ff8000')).toEqual(rgba(255, 128, 0));
    expect(color(' #FF800080 ')).toEqual(rgba(255, 128, 0, 128));
    for (const bad of ['#ff', '#ggg', '#12345', '#1234567', '#', 'ff0000']) expect(color(bad), bad).toBeNull();
    // rgb() e rgba(): números e %, vírgulas e espaços, alfa depois da vírgula ou da barra.
    expect(color('rgb(255, 128, 0)')).toEqual(rgba(255, 128, 0));
    expect(color('rgb(100% 50% 0%)')).toEqual(rgba(255, 128, 0));
    expect(color('RGB( 1 , 2 , 3 )')).toEqual(rgba(1, 2, 3));
    expect(color('rgba(0,0,255,0.5)')).toEqual(rgba(0, 0, 255, 127.5));
    expect(color('rgb(0 0 255 / 25%)')).toEqual(rgba(0, 0, 255, 63.75));
    expect(color('rgb(0 0 255 / 0.5)')).toEqual(rgba(0, 0, 255, 127.5));
    expect(color('rgb(300, -5, 0)')).toEqual(rgba(255, 0, 0));
    expect(color('rgba(1,2,3,7)')).toEqual(rgba(1, 2, 3, 255));
    for (const bad of ['rgb(1 2)', 'rgb(a, b, c)', 'rgb(1,2,3,4,5)', 'rgb(1,2,3', 'rgb()']) expect(color(bad), bad).toBeNull();
    // hsl() e hsla().
    expect(color('hsl(0, 100%, 50%)')).toEqual(rgba(255, 0, 0));
    expect(color('hsl(120 100% 50%)')).toEqual(rgba(0, 255, 0));
    expect(color('hsl(240deg, 100%, 50%)')).toEqual(rgba(0, 0, 255));
    expect(color('hsl(0.5turn 100% 50%)')).toEqual(rgba(0, 255, 255));
    expect(color('hsl(0, 0%, 100%)')).toEqual(rgba(255, 255, 255));
    expect(color('hsla(0, 0%, 0%, 0.5)')).toEqual(rgba(0, 0, 0, 127.5));
    expect(color('hsl(60, 100%, 25%)')).toEqual(rgba(128, 128, 0));
    // Nomes (sem maiúsculas), transparent e currentColor.
    expect(color('red')).toEqual(rgba(255, 0, 0));
    expect(color(' CornflowerBlue ')).toEqual(rgba(0x64, 0x95, 0xed));
    expect(color('rebeccapurple')).toEqual(rgba(0x66, 0x33, 0x99));
    expect(color('gray')).toEqual(color('grey'));
    expect(color('reddish')).toBeNull();
    expect(color('constructor')).toBeNull();
    expect(color('transparent')).toEqual(rgba(0, 0, 0, 0));
    expect(color('currentColor')).toBe(CURRENT);
    expect(color('CURRENTCOLOR')).toBe(CURRENT);
    // O sufixo icc-color é ignorado.
    expect(color('#ff0000 icc-color(sRGB, 1, 0, 0)')).toEqual(rgba(255, 0, 0));
    expect(color('')).toBeNull();
    // A tabela tem os 148 nomes do CSS, todos de 24 bits.
    expect(Object.keys(CSS_COLORS)).toHaveLength(148);
    expect(Object.values(CSS_COLORS).every((v) => v >= 0 && v <= 0xffffff)).toBe(true);
    expect(Object.keys(CSS_COLORS).every((k) => k === k.toLowerCase())).toBe(true);
  });
});

describe('parseDeclarations', () => {
  it('declarações, !important, comentários e ponto e vírgula dentro de parênteses e aspas', () => {
    expect(parseDeclarations('fill: red; Stroke :blue !important;; ; bad; a:b:c; /* x */ opacity : .5 ; empty:; : v')).toEqual([
      { property: 'fill', value: 'red', important: false },
      { property: 'stroke', value: 'blue', important: true },
      { property: 'a', value: 'b:c', important: false },
      { property: 'opacity', value: '.5', important: false },
    ]);
    expect(parseDeclarations('fill: url(data:image/svg+xml;base64,AAA) red; stroke: "a;b"')).toEqual([
      { property: 'fill', value: 'url(data:image/svg+xml;base64,AAA) red', important: false },
      { property: 'stroke', value: '"a;b"', important: false },
    ]);
    expect(parseDeclarations('fill:red ! important')).toEqual([{ property: 'fill', value: 'red', important: true }]);
    expect(parseDeclarations('')).toEqual([]);
  });
});

describe('parseStyleSheet', () => {
  it('seletores tag, .classe, #id, *, compostos e listas; os outros contam selector e atRule', () => {
    const sheet = parseStyleSheet(`
      /* um comentário */
      rect, .a, #b, *, path.c#d { fill: red }
      g rect { fill: green }
      a:hover, .ok { fill: blue }
      @media print { rect { fill: red } }
      @import url("x.css");
      @font-face { font-family: x }
      text::before { fill: red }
      g > rect { fill: red }
      [x] { fill: red }
      path { stroke: blue; stroke-width: 2 }
    `);
    expect(sheet.atRules).toBe(2);
    expect(sheet.fontFaces).toBe(1);
    // Uma regra com algum seletor que não é suportado conta uma vez; os outros seletores dela valem.
    expect(sheet.unsupportedSelectors).toBe(5);
    expect(sheet.rules.map((r) => r.selectors.length)).toEqual([5, 1, 1]);
    expect(sheet.rules[0]!.selectors).toEqual([
      { tag: 'rect', id: null, classes: [], specificity: [0, 0, 1] },
      { tag: null, id: null, classes: ['a'], specificity: [0, 1, 0] },
      { tag: null, id: 'b', classes: [], specificity: [1, 0, 0] },
      { tag: null, id: null, classes: [], specificity: [0, 0, 0] },
      { tag: 'path', id: 'd', classes: ['c'], specificity: [1, 1, 1] },
    ]);
    expect(sheet.rules[1]!.selectors[0]!.classes).toEqual(['ok']);
    expect(sheet.rules[2]!.declarations).toEqual([
      { property: 'stroke', value: 'blue', important: false },
      { property: 'stroke-width', value: '2', important: false },
    ]);
    // A ordem das regras cresce.
    const orders = sheet.rules.map((r) => r.order);
    expect([...orders].sort((x, y) => x - y)).toEqual(orders);
    // Texto sem regra, bloco sem fechar e o invólucro <!-- --> não derrubam nada.
    expect(parseStyleSheet('')).toEqual({ rules: [], unsupportedSelectors: 0, atRules: 0, fontFaces: 0 });
    expect(parseStyleSheet('<!-- rect { fill: red } -->').rules).toHaveLength(1);
    expect(parseStyleSheet('rect { fill: red').rules).toHaveLength(0);
    expect(parseStyleSheet('lixo sem chaves').rules).toHaveLength(0);
    expect(parseStyleSheet('.a.b { fill: red } #x#y { fill: blue }')).toMatchObject({ unsupportedSelectors: 1, rules: [{ selectors: [{ classes: ['a', 'b'] }] }] });
  });
});

describe('computeStyle', () => {
  it('estilo inicial: preenchimento preto, sem traço, opacidades 1', () => {
    expect(styleOf('<rect/>')).toMatchObject({
      fill: solid(0, 0, 0),
      fillOpacity: 1,
      fillRule: 'nonzero',
      stroke: { kind: 'none' },
      strokeOpacity: 1,
      strokeWidth: 1,
      linecap: 'butt',
      linejoin: 'miter',
      miterlimit: 4,
      dashed: false,
      nonScaling: false,
      opacity: 1,
      display: true,
      visible: true,
      color: rgba(0, 0, 0),
    });
  });

  it('alfa: fill-opacity, stroke-opacity e opacity da cadeia', () => {
    expect(styleOf('<rect fill-opacity="0.5" stroke-opacity="25%" opacity=".75"/>')).toMatchObject({ fillOpacity: 0.5, strokeOpacity: 0.25, opacity: 0.75 });
    // Fora de 0–1 vira o limite; valor inválido some; style vence o atributo.
    expect(styleOf('<rect fill-opacity="7" stroke-opacity="-1" opacity="x"/>')).toMatchObject({ fillOpacity: 1, strokeOpacity: 0, opacity: 1 });
    expect(styleOf('<rect fill-opacity="0.5" style="fill-opacity: 0.2"/>').fillOpacity).toBe(0.2);
    // A opacity do contêiner não passa para o filho (o importador multiplica a cadeia); as outras duas passam.
    const g = styleOf('<g opacity="0.5" fill-opacity="0.4" stroke-opacity="0.3"/>');
    const child = styleOf('<rect/>', '', g);
    expect(child).toMatchObject({ opacity: 1, fillOpacity: 0.4, strokeOpacity: 0.3 });
    expect(styleOf('<rect opacity="inherit"/>', '', g).opacity).toBe(0.5);
  });

  it('cascata: atributo < style sheet por especificidade e ordem < style inline; !important; inherit e herança pelo g', () => {
    const fillOf = (xml: string, css = '') => styleOf(xml, css).fill;
    // O atributo é o mais fraco.
    expect(fillOf('<rect fill="red"/>', 'rect { fill: blue }')).toEqual(solid(0, 0, 255));
    // Especificidade: id > classe > tipo > *.
    const rules = 'rect { fill: blue } .a { fill: green } #i { fill: purple } * { fill: yellow }';
    expect(fillOf('<rect class="a" id="i"/>', rules)).toEqual(solid(128, 0, 128));
    expect(fillOf('<rect class="a"/>', rules)).toEqual(solid(0, 128, 0));
    expect(fillOf('<rect/>', rules)).toEqual(solid(0, 0, 255));
    expect(fillOf('<path/>', rules)).toEqual(solid(255, 255, 0));
    // Mesma especificidade: a regra de depois vence.
    expect(fillOf('<rect class="a b"/>', '.a { fill: red } .b { fill: green }')).toEqual(solid(0, 128, 0));
    expect(fillOf('<rect class="a b"/>', '.b { fill: green } .a { fill: red }')).toEqual(solid(255, 0, 0));
    expect(fillOf('<rect class="b"/>', '.a { fill: red } .b { fill: green }')).toEqual(solid(0, 128, 0));
    // O style inline vence a folha, mesmo a de id.
    expect(fillOf('<rect id="i" style="fill: orange"/>', '#i { fill: purple }')).toEqual(solid(255, 165, 0));
    // !important: o da folha vence o inline comum, o inline !important vence tudo.
    expect(fillOf('<rect style="fill: orange"/>', 'rect { fill: blue !important }')).toEqual(solid(0, 0, 255));
    expect(fillOf('<rect style="fill: orange !important"/>', 'rect { fill: blue !important }')).toEqual(solid(255, 165, 0));
    expect(fillOf('<rect style="fill: orange"/>', '#i { fill: blue } rect { fill: red !important }')).toEqual(solid(255, 0, 0));
    // Valor inválido é como se a declaração não existisse: vale a próxima na ordem de força.
    expect(fillOf('<rect fill="notacolor" style="fill: #00f"/>')).toEqual(solid(0, 0, 255));
    expect(fillOf('<rect fill="red" style="fill: notacolor"/>')).toEqual(solid(255, 0, 0));
    expect(fillOf('<rect fill="red"/>', 'rect { fill: ???? }')).toEqual(solid(255, 0, 0));
    // A seleção também vale nas propriedades que não são cor.
    expect(styleOf('<rect class="t"/>', '.t { stroke: blue; stroke-width: 3; stroke-linecap: round; stroke-linejoin: bevel; stroke-miterlimit: 2; fill-rule: evenodd }')).toMatchObject({
      stroke: solid(0, 0, 255),
      strokeWidth: 3,
      linecap: 'round',
      linejoin: 'bevel',
      miterlimit: 2,
      fillRule: 'evenodd',
    });

    // Herança pelo g: fill, stroke e companhia passam; opacity, display e vector-effect não.
    const g = styleOf('<g fill="red" stroke="blue" stroke-width="3" stroke-linecap="round" opacity="0.5" vector-effect="non-scaling-stroke" color="green"/>');
    expect(g).toMatchObject({ opacity: 0.5, nonScaling: true });
    const child = styleOf('<rect/>', '', g);
    expect(child).toMatchObject({ fill: solid(255, 0, 0), stroke: solid(0, 0, 255), strokeWidth: 3, linecap: 'round', opacity: 1, nonScaling: false, color: rgba(0, 128, 0) });
    // O elemento sobrescreve o que o g deu.
    expect(styleOf('<rect fill="blue"/>', '', g).fill).toEqual(solid(0, 0, 255));
    // inherit, initial e unset.
    expect(styleOf('<rect fill="inherit"/>', '', g).fill).toEqual(solid(255, 0, 0));
    expect(styleOf('<rect fill="initial"/>', '', g).fill).toEqual(solid(0, 0, 0));
    expect(styleOf('<rect fill="unset"/>', '', g).fill).toEqual(solid(255, 0, 0));
    expect(styleOf('<rect opacity="unset"/>', '', g).opacity).toBe(1);
    expect(styleOf('<rect style="opacity: inherit"/>', '', g).opacity).toBe(0.5);
    expect(styleOf('<rect fill="red"/>', 'rect { fill: inherit }', styleOf('<g fill="blue"/>')).fill).toEqual(solid(0, 0, 255));
    // currentColor: a cor do próprio elemento (herdada do g).
    expect(styleOf('<rect fill="currentColor" stroke="currentcolor"/>', '', g)).toMatchObject({ fill: solid(0, 128, 0), stroke: solid(0, 128, 0) });
    expect(styleOf('<rect fill="currentColor" color="red"/>', '', g).fill).toEqual(solid(255, 0, 0));
    expect(styleOf('<rect color="currentColor"/>', '', g).color).toEqual(rgba(0, 128, 0));
  });

  it('pinturas url(), none e as demais propriedades de traço', () => {
    expect(styleOf('<rect fill="url(#g) red"/>').fill).toEqual({ kind: 'server', id: 'g', fallback: solid(255, 0, 0) });
    expect(styleOf('<rect fill="url(#g)"/>').fill).toEqual({ kind: 'server', id: 'g', fallback: null });
    expect(styleOf('<rect fill="url(&quot;#g&quot;) none"/>').fill).toEqual({ kind: 'server', id: 'g', fallback: { kind: 'none' } });
    expect(styleOf(`<rect fill="url('#g2')"/>`).fill).toMatchObject({ kind: 'server', id: 'g2' });
    expect(styleOf('<rect fill="url(#g) notacolor"/>').fill).toEqual(solid(0, 0, 0));
    expect(styleOf('<rect fill="none" stroke="none"/>')).toMatchObject({ fill: { kind: 'none' }, stroke: { kind: 'none' } });
    // stroke-width: unidades, porcentagem do viewport, negativo é inválido.
    const width = (value: string) => styleOf(`<rect stroke-width="${value}"/>`).strokeWidth;
    expect(width('2px')).toBe(2);
    expect(width('12pt')).toBeCloseTo(16, 9);
    expect(width('-3')).toBe(1);
    expect(width('0')).toBe(0);
    const pct = computeStyle(rootOf('<rect stroke-width="10%"/>'), INITIAL_SVG_STYLE, [], () => {}, { width: 200, height: 100 });
    expect(pct.strokeWidth).toBeCloseTo((Math.sqrt((200 ** 2 + 100 ** 2) / 2) * 10) / 100, 9);
    // Pontas, cantos e miter.
    expect(styleOf('<rect stroke-linejoin="miter-clip"/>').linejoin).toBe('miter');
    expect(styleOf('<rect stroke-linejoin="arcs"/>').linejoin).toBe('miter');
    expect(styleOf('<rect stroke-linejoin="round" stroke-linecap="square"/>')).toMatchObject({ linejoin: 'round', linecap: 'square' });
    expect(styleOf('<rect stroke-linecap="triangle"/>').linecap).toBe('butt');
    expect(styleOf('<rect stroke-miterlimit="0.5"/>').miterlimit).toBe(4);
    expect(styleOf('<rect stroke-miterlimit="100"/>').miterlimit).toBe(100);
    // Tracejado: só vale com algum traço positivo; o negativo é inválido.
    const dashed = (value: string, parent?: SvgStyle) => styleOf(`<rect stroke-dasharray="${value}"/>`, '', parent).dashed;
    expect([dashed('5,3'), dashed('4 2 1'), dashed('none'), dashed('0'), dashed('0 0'), dashed('2px 1mm')]).toEqual([true, true, false, false, false, true]);
    expect(dashed('-1', styleOf('<g stroke-dasharray="3"/>'))).toBe(true);
    expect(dashed('x')).toBe(false);
    // display, visibility (herdada) e vector-effect.
    expect(styleOf('<rect display="none"/>').display).toBe(false);
    expect(styleOf('<rect display="inline"/>').display).toBe(true);
    expect(styleOf('<rect style="display:none"/>').display).toBe(false);
    const hidden = styleOf('<g visibility="hidden"/>');
    expect(hidden.visible).toBe(false);
    expect(styleOf('<rect/>', '', hidden).visible).toBe(false);
    expect(styleOf('<rect visibility="visible"/>', '', hidden).visible).toBe(true);
    expect(styleOf('<rect visibility="collapse"/>').visible).toBe(false);
    expect(styleOf('<rect visibility="bogus"/>').visible).toBe(true);
    expect(styleOf('<rect vector-effect="non-scaling-stroke"/>').nonScaling).toBe(true);
    expect(styleOf('<rect vector-effect="none"/>').nonScaling).toBe(false);
  });

  it('stop-color e stop-opacity pela cascata, não herdadas; color-interpolation herdada', () => {
    // Os valores iniciais: preto, opaco e sRGB.
    expect(INITIAL_SVG_STYLE).toMatchObject({ stopColor: rgba(0, 0, 0), stopOpacity: 1, linearRGB: false });
    expect(styleOf('<stop/>')).toMatchObject({ stopColor: rgba(0, 0, 0), stopOpacity: 1, linearRGB: false });
    // Atributo, folha de estilo, inline e !important, na ordem de força de sempre.
    expect(styleOf('<stop stop-color="#f00" stop-opacity="0.5"/>')).toMatchObject({ stopColor: rgba(255, 0, 0), stopOpacity: 0.5 });
    expect(styleOf('<stop class="a" stop-color="#f00"/>', '.a{stop-color:#00f;stop-opacity:25%}')).toMatchObject({ stopColor: rgba(0, 0, 255), stopOpacity: 0.25 });
    expect(styleOf('<stop class="a" stop-color="#f00" style="stop-color:#0f0"/>', '.a{stop-color:#00f}')).toMatchObject({ stopColor: rgba(0, 255, 0) });
    expect(styleOf('<stop style="stop-color:#0f0"/>', 'stop{stop-color:#00f !important}').stopColor).toEqual(rgba(0, 0, 255));
    // O alfa da cor fica na cor (a multiplicação pela stop-opacity é de quem monta a parada); a opacidade é presa em 0–1.
    expect(styleOf('<stop stop-color="rgba(0,0,0,0.5)" stop-opacity="3"/>')).toMatchObject({ stopColor: rgba(0, 0, 0, 127.5), stopOpacity: 1 });
    expect(styleOf('<stop stop-opacity="-1"/>').stopOpacity).toBe(0);
    expect(styleOf('<stop stop-opacity="bogus" stop-color="bogus"/>')).toMatchObject({ stopColor: rgba(0, 0, 0), stopOpacity: 1 });
    // Não são herdadas (o valor do pai só vale com inherit); currentColor é a `color` do próprio elemento.
    const parent = styleOf('<linearGradient color="#102030" stop-color="#f00" stop-opacity="0.5" color-interpolation="linearRGB"/>');
    expect(parent).toMatchObject({ stopColor: rgba(255, 0, 0), stopOpacity: 0.5, linearRGB: true });
    expect(styleOf('<stop/>', '', parent)).toMatchObject({ stopColor: rgba(0, 0, 0), stopOpacity: 1, color: rgba(16, 32, 48) });
    expect(styleOf('<stop stop-color="inherit" stop-opacity="inherit"/>', '', parent)).toMatchObject({ stopColor: rgba(255, 0, 0), stopOpacity: 0.5 });
    expect(styleOf('<stop stop-color="currentColor"/>', '', parent).stopColor).toEqual(rgba(16, 32, 48));
    expect(styleOf('<stop stop-color="currentColor" color="#0f0"/>', '', parent).stopColor).toEqual(rgba(0, 255, 0));
    // color-interpolation é herdada: sRGB e auto desligam, linearRGB liga, o inválido fica o herdado.
    expect(styleOf('<stop/>', '', parent).linearRGB).toBe(true);
    expect(styleOf('<stop color-interpolation="sRGB"/>', '', parent).linearRGB).toBe(false);
    expect(styleOf('<stop color-interpolation="auto"/>', '', parent).linearRGB).toBe(false);
    expect(styleOf('<stop color-interpolation="LINEARRGB"/>').linearRGB).toBe(true);
    expect(styleOf('<stop color-interpolation="bogus"/>', '', parent).linearRGB).toBe(true);
    expect(styleOf('<stop style="color-interpolation:srgb"/>', '', parent).linearRGB).toBe(false);
    // As três são lidas: não geram nota de propriedade ignorada.
    expect(styleOf('<stop stop-color="red" stop-opacity="0.5" color-interpolation="linearRGB"/>', 'stop{stop-color:blue}').ignored).toEqual([]);
  });

  it('propriedades ignoradas avisam pelo nome, só quando têm valor', () => {
    const r = styleOf(
      '<path clip-path="circle(40%)" mask="url(other.svg#m)" filter="url(#f)" marker-end="url(#x)" paint-order="stroke" mix-blend-mode="multiply" vector-effect="fixed-position" style="transform: rotate(10deg); cx: 5; width: 3px"/>',
      'path { marker: url(#q); r: 4 }',
    );
    expect(r.ignored.sort()).toEqual(['clip-path', 'cx', 'filter', 'marker', 'marker-end', 'mask', 'mix-blend-mode', 'paint-order', 'r', 'transform', 'vector-effect', 'width'].sort());
    // none, normal e auto são o valor inicial: nada a avisar. Geometria e transform como atributo não são propriedades ignoradas.
    expect(styleOf('<path clip-path="none" mask="none" filter="none" paint-order="normal" mix-blend-mode="normal" vector-effect="none" style="transform: none; x: auto"/>').ignored).toEqual([]);
    expect(styleOf('<rect x="1" y="2" width="3" height="4" rx="1" transform="rotate(5)" d="M0 0"/>').ignored).toEqual([]);
    // O que vem do CSS conta uma vez por elemento mesmo com a folha e o inline.
    expect(styleOf('<rect style="filter: blur(2px)"/>', 'rect { filter: url(#f) }').ignored).toEqual(['filter']);
  });
});

describe('clip-path, mask, clip-rule, mask-type e overflow', () => {
  const url = (id: string) => ({ kind: 'url', id });
  it('clip-path e mask: url(#id) e none lidos, forma básica e url externa com a nota property; clip-rule herdada, mask-type e overflow não; inheritedStyleKey', () => {
    // O url(#id) (com aspas, espaços e como CSS) é lido e não avisa nada; o que não é lido avisa pelo nome.
    const read = styleOf('<rect clip-path="url(#c)" mask=" url( &quot;#m&quot; ) "/>');
    expect(read.clipPath).toEqual(url('c'));
    expect(read.mask).toEqual(url('m'));
    expect(read.ignored).toEqual([]);
    expect(styleOf('<rect style="clip-path: url(\'#a\'); mask: url(#b)"/>', 'rect { clip-path: url(#z) }')).toMatchObject({ clipPath: url('a'), mask: url('b'), ignored: [] });
    expect(styleOf('<rect clip-path="none" mask="none"/>')).toMatchObject({ clipPath: { kind: 'none' }, mask: { kind: 'none' }, ignored: [] });
    for (const bad of ['circle(40%)', 'inset(1px)', 'url(outro.svg#x)', 'url(#a) url(#b)', 'url(#)', 'url(x']) {
      const r = styleOf(`<rect clip-path="${bad}" mask="${bad}"/>`);
      expect(r.clipPath, bad).toEqual({ kind: 'none' });
      expect(r.ignored.sort(), bad).toEqual(['clip-path', 'mask']);
    }
    // Nenhuma das duas herda: o filho não leva o recorte do pai, e `inherit` pega o do pai.
    const parent = styleOf('<g clip-path="url(#c)" mask="url(#m)"/>');
    expect(styleOf('<rect/>', '', parent).clipPath).toEqual({ kind: 'none' });
    expect(styleOf('<rect clip-path="inherit" mask="inherit"/>', '', parent)).toMatchObject({ clipPath: url('c'), mask: url('m') });
    // clip-rule herda (inicial nonzero); mask-type e overflow não.
    const evenodd = styleOf('<g clip-rule="evenodd" mask-type="alpha" overflow="hidden"/>');
    expect(evenodd).toMatchObject({ clipRule: 'evenodd', maskType: 'alpha', overflowClips: true });
    expect(styleOf('<rect/>', '', evenodd)).toMatchObject({ clipRule: 'evenodd', maskType: 'luminance', overflowClips: false });
    expect(styleOf('<rect clip-rule="bogus" mask-type="bogus" overflow="bogus"/>').clipRule).toBe('nonzero');
    // O overflow do svg e do symbol recorta por padrão (a folha do navegador); visible e auto não; os outros elementos não recortam por padrão.
    expect(styleOf('<svg/>').overflowClips).toBe(true);
    expect(styleOf('<symbol/>').overflowClips).toBe(true);
    expect(styleOf('<g/>').overflowClips).toBe(false);
    expect(styleOf('<svg overflow="visible"/>').overflowClips).toBe(false);
    expect(styleOf('<symbol style="overflow: auto"/>').overflowClips).toBe(false);
    expect(styleOf('<svg overflow="scroll"/>').overflowClips).toBe(true);
    expect(styleOf('<svg overflow="clip"/>').overflowClips).toBe(true);
    expect(styleOf('<g overflow="hidden"/>').overflowClips).toBe(true);
    // O valor inicial do INITIAL_SVG_STYLE.
    expect(INITIAL_SVG_STYLE).toMatchObject({ clipPath: { kind: 'none' }, mask: { kind: 'none' }, clipRule: 'nonzero', maskType: 'luminance', overflowClips: false });
    // A chave: a mesma para a mesma parte herdada, outra quando uma propriedade que herda muda; as que não herdam não entram.
    const base = styleOf('<g fill="red" stroke="blue"/>');
    expect(inheritedStyleKey(styleOf('<g fill="red" stroke="blue" opacity="0.5" display="inline" clip-path="url(#c)" mask="url(#m)" mask-type="alpha" overflow="hidden"/>'))).toBe(inheritedStyleKey(base));
    expect(inheritedStyleKey(styleOf('<g fill="red" stroke="green"/>'))).not.toBe(inheritedStyleKey(base));
    expect(inheritedStyleKey(styleOf('<g fill="red" stroke="blue" clip-rule="evenodd"/>'))).not.toBe(inheritedStyleKey(base));
    expect(inheritedStyleKey(styleOf('<g fill="red" stroke="blue" stroke-width="3"/>'))).not.toBe(inheritedStyleKey(base));
    expect(inheritedStyleKey(styleOf('<g fill="red" stroke="blue" fill-opacity="0.5"/>'))).not.toBe(inheritedStyleKey(base));
    expect(inheritedStyleKey(INITIAL_SVG_STYLE)).toBe(inheritedStyleKey({ ...INITIAL_SVG_STYLE }));
  });
});

describe('CssRule', () => {
  it('uma folha sem regras não muda nada', () => {
    const rules: readonly CssRule[] = [];
    expect(computeStyle(rootOf('<rect fill="red"/>'), INITIAL_SVG_STYLE, rules, () => {}).fill).toEqual(solid(255, 0, 0));
  });

  it('duas declarações da mesma propriedade na mesma regra: a de depois vence, como no style inline (o Chromium pinta a segunda)', () => {
    const fillOf = (css: string, attrs = 'class="a"') => styleOf(`<rect ${attrs}/>`, css).fill;
    expect(fillOf('.a{fill:#ff0000;fill:#0000ff}')).toEqual(solid(0, 0, 255));
    // O padrão de reserva: a segunda entra se o valor vale; se não vale (rgba antigo, palavra solta), fica a primeira.
    expect(fillOf('.a{fill:#fff;fill:rgba(0,0,0,0.5)}')).toEqual(solid(0, 0, 0, 127.5));
    expect(fillOf('.a{fill:#ff0000;fill:bogus}')).toEqual(solid(255, 0, 0));
    // A regra de depois vence a de antes mesmo com menos declarações, e a de antes com mais declarações não passa por cima dela.
    expect(fillOf('.a{fill:#111111;fill:#222222} .a{fill:#333333}')).toEqual(solid(0x33, 0x33, 0x33));
    expect(fillOf('.a{fill:#111111} .a{fill:#222222;fill:#333333}')).toEqual(solid(0x33, 0x33, 0x33));
    // O !important da primeira vence a repetida sem !important; a especificidade continua antes da ordem.
    expect(fillOf('.a{fill:#ff0000 !important;fill:#0000ff}')).toEqual(solid(255, 0, 0));
    expect(fillOf('rect{fill:#111111;fill:#222222} .a{fill:#333333;fill:#444444}')).toEqual(solid(0x44, 0x44, 0x44));
    expect(fillOf('.a{fill:#111111;fill:#222222} rect{fill:#333333}')).toEqual(solid(0x22, 0x22, 0x22));
    // O inline com a mesma repetição, como sempre.
    expect(fillOf('', 'style="fill:#ff0000;fill:#0000ff"')).toEqual(solid(0, 0, 255));
  });

  it('o índice das regras acha as mesmas regras que percorrer a folha toda: id, classes (a primeira ou não), tag, lista de seletores e *', () => {
    const css =
      '* { stroke-width: 7 } rect { fill: #010101 } .b { fill: #020202 } .a.b { fill: #030303 } #x { fill: #040404 } circle, .z { fill: #050505 } rect.b#x { stroke: #060606 } ' +
      '.a, .a.b { opacity: .5 } path { fill: #070707 } .q { fill: #080808 }';
    const styled = (tag: string, attrs: string) => styleOf(`<${tag} ${attrs}/>`, css);
    // Só a tag e o *.
    expect(styled('rect', '').fill).toEqual(solid(1, 1, 1));
    expect(styled('rect', '').strokeWidth).toBe(7);
    // Classe que não é a primeira do seletor nem do atributo (`class="b a"` casa `.a.b`, que a primeira classe do atributo não acharia sozinha).
    expect(styled('rect', 'class="b a"').fill).toEqual(solid(3, 3, 3));
    expect(styled('circle', 'class="a"').fill).toEqual(solid(5, 5, 5));
    // A regra que só se acha pela 2ª classe do atributo (`.z`) e pela lista (`circle, .z`).
    expect(styled('path', 'class="m z"').fill).toEqual(solid(5, 5, 5));
    expect(styled('path', 'class="m"').fill).toEqual(solid(7, 7, 7));
    // O id, o seletor composto que o usa e a especificidade acima da ordem.
    expect(styled('rect', 'id="x"').fill).toEqual(solid(4, 4, 4));
    expect(styled('rect', 'id="x" class="b"').stroke).toEqual(solid(6, 6, 6));
    expect(styled('circle', 'id="x" class="b"').stroke).toEqual(INITIAL_SVG_STYLE.stroke);
    // A mesma regra achada por duas chaves (`.a, .a.b` em quem tem `a` e `b`) vale uma vez, e a que não casa com nada não entra.
    expect(styled('rect', 'class="a b"').opacity).toBe(0.5);
    expect(styled('g', 'class="nada"').fill).toEqual(INITIAL_SVG_STYLE.fill);
    // O aviso das propriedades ignoradas segue a ordem da folha (não a das chaves do índice): a da folha primeiro, depois a do inline.
    const noted = styleOf('<rect class="q" id="x" style="mask: url(x.svg#m)"/>', '#x { filter: url(#f) } rect { clip-path: inset(1px) } .q { marker: url(#k) }');
    expect(noted.ignored).toEqual(['filter', 'clip-path', 'marker', 'mask']);
  });

  it('folha de 20.000 regras e árvore de 10.000 elementos leem em menos de 3 s (antes: 18,7 s, cada elemento percorria todas as regras)', () => {
    const rules = parseStyleSheet(Array.from({ length: 20_000 }, (_, k) => `.c${k}{fill:#${(k + 1).toString(16).padStart(6, '0')}}`).join('')).rules;
    const root = rootOf(`<g>${Array.from({ length: 10_000 }, (_, k) => `<rect class="c${k * 2}"/>`).join('')}</g>`);
    const started = Date.now();
    let wrong = 0;
    root.children.forEach((child, k) => {
      if (child.kind !== 'element') return;
      const fill = computeStyle(child, INITIAL_SVG_STYLE, rules, () => {}).fill;
      const expected = (k * 2 + 1) & 0xffffff;
      if (fill.kind !== 'color' || fill.rgba.r !== (expected >> 16) || fill.rgba.g !== ((expected >> 8) & 255) || fill.rgba.b !== (expected & 255)) wrong++;
    });
    expect(wrong).toBe(0);
    expect(Date.now() - started).toBeLessThan(3000);
  }, 60_000);
});

describe('texto hostil: leitura em tempo linear', () => {
  const N = 200_000;
  const quick = (what: string, run: () => void): void => {
    const started = Date.now();
    run();
    expect(Date.now() - started, what).toBeLessThan(1000);
  };

  it('cor, declaração e preenchimento com 200.000 espaços leem em menos de 1 s (o regex que começava num espaço-qualquer era quadrático)', () => {
    const blanks = ' '.repeat(N);
    quick('parseSvgColor com espaços no meio', () => expect(color(`a${blanks}b`)).toBeNull());
    quick('parseSvgColor com icc-color sem fechar', () => expect(color(`#f00${blanks}icc-color(${blanks}`)).toBeNull());
    quick('parseSvgColor com muitos icc-color(', () => expect(color(`#f00 ${'icc-color('.repeat(N / 10)})`)).toEqual(rgba(255, 0, 0)));
    quick('parseDeclarations com espaços no meio', () => expect(parseDeclarations(`fill:a${blanks}b`)).toEqual([{ property: 'fill', value: `a${blanks}b`, important: false }]));
    quick('parseDeclarations com ! seguido de espaços', () => expect(parseDeclarations(`fill:a !${blanks}b`)).toHaveLength(1));
    quick('fill com url( e espaços', () => expect(styleOf(`<rect fill="url(${blanks}x"/>`).fill).toEqual(INITIAL_SVG_STYLE.fill));
    quick('fill com url( e uma referência', () => expect(styleOf(`<rect fill="url(${blanks}#g${blanks})"/>`).fill).toEqual({ kind: 'server', id: 'g', fallback: null }));
    quick('style com espaços no meio', () => expect(styleOf(`<rect style="fill:red;stroke:a${blanks}b"/>`).fill).toEqual(solid(255, 0, 0)));
  });

  it('as regras de cor continuam as mesmas: icc-color só depois de espaço e no fim, !important com espaço, url( com espaços', () => {
    expect(color('#ff0000 icc-color(sRGB, 1, 0, 0)')).toEqual(rgba(255, 0, 0));
    expect(color('red   ICC-COLOR(x)')).toEqual(rgba(255, 0, 0));
    expect(color('red\ticc-color()')).toEqual(rgba(255, 0, 0));
    expect(color('red icc-color(a(b)')).toEqual(rgba(255, 0, 0));
    // Sem espaço antes, com `)` no meio ou sem fechar no fim, o sufixo não é de icc-color.
    for (const bad of ['redicc-color(x)', 'red icc-color(x)y', 'red icc-color(x', 'red icc-color(a)b)', 'red icc-color(a) icc-color(b)', 'icc-color(x)', ')']) expect(color(bad), bad).toBeNull();
    expect(parseDeclarations('fill:red!important;stroke:blue ! important ;opacity:1 !IMPORTANT')).toEqual([
      { property: 'fill', value: 'red', important: true },
      { property: 'stroke', value: 'blue', important: true },
      { property: 'opacity', value: '1', important: true },
    ]);
    expect(parseDeclarations('fill:red !important x')).toEqual([{ property: 'fill', value: 'red !important x', important: false }]);
    expect(styleOf('<rect fill="url(  #g  )"/>').fill).toEqual({ kind: 'server', id: 'g', fallback: null });
    expect(styleOf('<rect fill="url()"/>').fill).toEqual({ kind: 'server', id: '', fallback: null });
    expect(styleOf('<rect fill=\'url( "#g" ) blue\'/>').fill).toEqual({ kind: 'server', id: 'g', fallback: { kind: 'color', rgba: rgba(0, 0, 255) } });
    expect(styleOf('<rect fill="url(#g) nope"/>').fill).toEqual(INITIAL_SVG_STYLE.fill);
  });

  it('fill com 50.000 `url(#a) ` seguidos lê em menos de 1 s e sem lançar (a reserva do url() não é outro url(): sem recursão)', () => {
    const many = 'url(#a) '.repeat(50_000);
    quick('fill com url( repetido', () => expect(styleOf(`<rect fill="${many}"/>`).fill).toEqual(INITIAL_SVG_STYLE.fill));
    quick('fill com url( repetido e cor no fim', () => expect(styleOf(`<rect fill="${many}red"/>`).fill).toEqual(INITIAL_SVG_STYLE.fill));
    quick('stroke com url( repetido', () => expect(styleOf(`<rect stroke="${many}"/>`).stroke).toEqual(INITIAL_SVG_STYLE.stroke));
    // A reserva continua valendo com `none`, `currentColor` e cor; outro url() como reserva é valor inválido (a declaração some).
    expect(styleOf('<rect fill="url(#a) none"/>').fill).toEqual({ kind: 'server', id: 'a', fallback: { kind: 'none' } });
    expect(styleOf('<rect fill="url(#a) NONE"/>').fill).toEqual({ kind: 'server', id: 'a', fallback: { kind: 'none' } });
    expect(styleOf('<rect color="#102030" fill="url(#a) currentColor"/>').fill).toEqual({ kind: 'server', id: 'a', fallback: solid(16, 32, 48) });
    expect(styleOf('<rect fill="url(#a) #00f"/>').fill).toEqual({ kind: 'server', id: 'a', fallback: solid(0, 0, 255) });
    expect(styleOf('<rect fill="url(#a) url(#b)"/>').fill).toEqual(INITIAL_SVG_STYLE.fill);
  });

  it('folha com 200.000 at-rules sem `;` e sem `{` lê em menos de 1 s (o indexOf a cada at-rule varria o resto do texto)', () => {
    quick('at-rules com bloco e sem ponto e vírgula', () => expect(parseStyleSheet('@a{}'.repeat(N))).toEqual({ rules: [], unsupportedSelectors: 0, atRules: N, fontFaces: 0 }));
    quick('at-rules com ponto e vírgula e sem chave', () => expect(parseStyleSheet('@a;'.repeat(N))).toEqual({ rules: [], unsupportedSelectors: 0, atRules: N, fontFaces: 0 }));
    quick('at-rules e regras alternadas', () => expect(parseStyleSheet('@a{}rect{fill:red}'.repeat(N / 10))).toMatchObject({ atRules: N / 10, rules: { length: N / 10 } }));
    // Com o `;` só no fim, as at-rules com bloco continuam valendo, e a de ponto e vírgula também.
    expect(parseStyleSheet('@a{} @b{} rect{fill:red} @import x;')).toMatchObject({ atRules: 3, rules: [{ selectors: [{ tag: 'rect' }] }] });
    expect(parseStyleSheet('@import x; @a{} rect{fill:red} @import y; ')).toMatchObject({ atRules: 3, rules: [{ order: 0 }] });
  });
});

describe('o texto', () => {
  const size = (xml: string, parent?: SvgStyle, css = ''): number => styleOf(xml, css, parent).fontSize;

  it('font-family: lista com aspas e sem, genéricas só sem aspas, teto de famílias e de nome; inicial serif', () => {
    expect(styleOf('<text/>').fontFamily).toEqual([{ name: 'serif', generic: true }]);
    expect(parseFontFamily('Arial, "Times New Roman", \'Fonte Que Falta\', sans-serif')).toEqual([
      { name: 'Arial', generic: false },
      { name: 'Times New Roman', generic: false },
      { name: 'Fonte Que Falta', generic: false },
      { name: 'sans-serif', generic: true },
    ]);
    // Palavras soltas juntam os espaços; a genérica não diferencia maiúsculas; entre aspas é nome comum.
    expect(parseFontFamily('  Comic   Sans MS , SERIF ')).toEqual([{ name: 'Comic Sans MS', generic: false }, { name: 'serif', generic: true }]);
    expect(parseFontFamily('"serif", "Monospace", Monospace')).toEqual([{ name: 'serif', generic: false }, { name: 'Monospace', generic: false }, { name: 'monospace', generic: true }]);
    for (const word of ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace']) expect(parseFontFamily(word), word).toEqual([{ name: word, generic: true }]);
    expect(parseFontFamily('"A\\"B"')).toEqual([{ name: 'A"B', generic: false }]);
    // Nada lido: null (e a declaração não existe).
    for (const none of ['', '   ', ' , ,', '""']) expect(parseFontFamily(none), none).toBeNull();
    // Tetos: 32 famílias, 4.096 caracteres do valor, 128 do nome.
    expect(parseFontFamily(Array.from({ length: 40 }, (_, k) => `F${k}`).join(','))!.map((f) => f.name)).toEqual(Array.from({ length: 32 }, (_, k) => `F${k}`));
    expect(parseFontFamily('a,'.repeat(3000))).toHaveLength(32);
    expect(parseFontFamily('x'.repeat(300))![0]!.name).toHaveLength(128);
    expect(parseFontFamily(`"${'y'.repeat(5000)}"`)![0]!.name).toBe('y'.repeat(128));
    expect(parseFontFamily(`${'z'.repeat(4096)}, Depois`)).toEqual([{ name: 'z'.repeat(128), generic: false }]);
    // No estilo: atributo, folha, inline; herda do pai; valor sem nada lido não vale.
    expect(styleOf('<text font-family="Arial, sans-serif"/>').fontFamily).toEqual([{ name: 'Arial', generic: false }, { name: 'sans-serif', generic: true }]);
    expect(styleOf('<text font-family="Arial" style="font-family: Courier New, monospace"/>').fontFamily[0]).toEqual({ name: 'Courier New', generic: false });
    const parent = styleOf('<g font-family="Georgia"/>');
    expect(styleOf('<text/>', '', parent).fontFamily).toEqual([{ name: 'Georgia', generic: false }]);
    expect(styleOf('<text font-family=" , "/>', '', parent).fontFamily).toEqual([{ name: 'Georgia', generic: false }]);
    expect(styleOf('<text font-family="initial"/>', '', parent).fontFamily).toEqual(INITIAL_SVG_STYLE.fontFamily);
  });

  it('font-size: px, pt, em e % do pai, palavras de xx-small a xxx-large, larger e smaller; negativo inválido; herdado em px', () => {
    expect(size('<text/>')).toBe(16);
    expect(size('<text font-size="20"/>')).toBe(20);
    expect(size('<text font-size="20px"/>')).toBe(20);
    expect(size('<text font-size="15pt"/>')).toBeCloseTo(20, 9);
    expect(size('<text font-size="1.5pc"/>')).toBe(24);
    expect(size('<text font-size="1in"/>')).toBe(96);
    expect(size('<text font-size="2.54cm"/>')).toBeCloseTo(96, 9);
    // em, ex e % são do tamanho do pai.
    const ten = styleOf('<g font-size="10"/>');
    expect(size('<text font-size="2em"/>', ten)).toBe(20);
    expect(size('<text font-size="2ex"/>', ten)).toBe(10);
    expect(size('<text font-size="150%"/>', ten)).toBe(15);
    expect(size('<text font-size="0"/>', ten)).toBe(0);
    // As palavras.
    const words: Record<string, number> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 };
    for (const [word, px] of Object.entries(words)) expect(size(`<text font-size="${word}"/>`, ten), word).toBe(px);
    expect(size('<text font-size="LARGE"/>', ten)).toBe(18);
    expect(size('<text font-size="larger"/>', styleOf('<g font-size="20"/>'))).toBeCloseTo(24, 9);
    expect(size('<text font-size="smaller"/>', styleOf('<g font-size="24"/>'))).toBeCloseTo(20, 9);
    // Negativo e o que não lê: a declaração não existe (o herdado vale).
    for (const bad of ['-5', '-1em', '10foo', 'huge', '', '1 2']) expect(size(`<text font-size="${bad}"/>`, ten), bad).toBe(10);
    // Herdado já em px: o em de um filho conta o tamanho computado do pai, não o texto do pai.
    const g = styleOf('<g font-size="1.5em"/>');
    expect(g.fontSize).toBe(24);
    expect(size('<text/>', g)).toBe(24);
    expect(size('<text font-size="2em"/>', g)).toBe(48);
    expect(size('<text font-size="50%"/>', g)).toBe(12);
    expect(size('<text font-size="inherit"/>', g)).toBe(24);
    expect(size('<text font-size="initial"/>', g)).toBe(16);
    // A folha e o style vencem o atributo.
    expect(size('<text font-size="20" class="a"/>', undefined, '.a { font-size: 30px }')).toBe(30);
    expect(size('<text font-size="20" style="font-size: 12pt"/>')).toBe(16);
  });

  it('font-weight e font-style: números, bold, bolder e lighter pela tabela do CSS; italic e oblique', () => {
    const weight = (xml: string, parentWeight = 400): number => styleOf(xml, '', { ...INITIAL_SVG_STYLE, fontWeight: parentWeight }).fontWeight;
    expect(weight('<text/>')).toBe(400);
    expect(weight('<text font-weight="normal"/>', 700)).toBe(400);
    expect(weight('<text font-weight="bold"/>')).toBe(700);
    expect(weight('<text font-weight="600"/>')).toBe(600);
    expect(weight('<text font-weight="1"/>')).toBe(1);
    expect(weight('<text font-weight="1000"/>')).toBe(1000);
    for (const bad of ['0', '1001', '-3', 'heavy', 'bold bold']) expect(weight(`<text font-weight="${bad}"/>`, 300), bad).toBe(300);
    // bolder: menos de 350 vai a 400, menos de 550 a 700, senão 900; lighter: menos de 550 a 100, menos de 750 a 400, senão 700.
    const bolder = [[100, 400], [300, 400], [349, 400], [350, 700], [400, 700], [549, 700], [550, 900], [700, 900], [900, 900]];
    for (const [from, to] of bolder) expect(weight('<text font-weight="bolder"/>', from!), `bolder de ${from}`).toBe(to);
    const lighter = [[100, 100], [400, 100], [549, 100], [550, 400], [700, 400], [749, 400], [750, 700], [900, 700]];
    for (const [from, to] of lighter) expect(weight('<text font-weight="lighter"/>', from!), `lighter de ${from}`).toBe(to);
    // Herdado.
    expect(styleOf('<text/>', '', styleOf('<g font-weight="bold"/>')).fontWeight).toBe(700);
    // font-style: italic e oblique (com ou sem ângulo) são itálico.
    const italic = (xml: string): boolean => styleOf(xml).italic;
    expect(italic('<text/>')).toBe(false);
    for (const word of ['italic', 'oblique', 'oblique 14deg', 'OBLIQUE 0.2turn', 'Italic']) expect(italic(`<text font-style="${word}"/>`), word).toBe(true);
    expect(italic('<text font-style="normal"/>')).toBe(false);
    expect(styleOf('<text font-style="slanted"/>', '', styleOf('<g font-style="italic"/>')).italic).toBe(true);
    expect(styleOf('<text font-style="normal"/>', '', styleOf('<g font-style="italic"/>')).italic).toBe(false);
  });

  it('text-anchor, letter-spacing (normal, px, em do próprio font-size), font-kerning e writing-mode herdados', () => {
    for (const anchor of ['start', 'middle', 'end'] as const) expect(styleOf(`<text text-anchor="${anchor}"/>`).textAnchor).toBe(anchor);
    expect(styleOf('<text/>').textAnchor).toBe('start');
    const middle = styleOf('<g text-anchor="middle"/>');
    expect(styleOf('<text/>', '', middle).textAnchor).toBe('middle');
    expect(styleOf('<text text-anchor="end"/>', '', middle).textAnchor).toBe('end');
    expect(styleOf('<text text-anchor="center"/>', '', middle).textAnchor).toBe('middle');
    // letter-spacing.
    const spacing = (xml: string, parent?: SvgStyle): number => styleOf(xml, '', parent).letterSpacing;
    expect(spacing('<text/>')).toBe(0);
    expect(spacing('<text letter-spacing="normal"/>', styleOf('<g letter-spacing="9"/>'))).toBe(0);
    expect(spacing('<text letter-spacing="6"/>')).toBe(6);
    expect(spacing('<text letter-spacing="-2px"/>')).toBe(-2);
    expect(spacing('<text letter-spacing="0.1em" font-size="40"/>')).toBeCloseTo(4, 9);
    expect(spacing('<text letter-spacing="1ex" font-size="20"/>')).toBe(10);
    // O em é o do próprio elemento, computado e herdado em px.
    const g = styleOf('<g letter-spacing="0.1em" font-size="40"/>');
    expect(g.letterSpacing).toBeCloseTo(4, 9);
    expect(spacing('<text font-size="20"/>', g)).toBeCloseTo(4, 9);
    expect(spacing('<text letter-spacing="10%"/>', g)).toBeCloseTo(4, 9);
    // font-kerning.
    expect(styleOf('<text/>').kerning).toBe(true);
    expect(styleOf('<text font-kerning="none"/>').kerning).toBe(false);
    for (const word of ['auto', 'normal']) expect(styleOf(`<text font-kerning="${word}"/>`).kerning, word).toBe(true);
    expect(styleOf('<text/>', '', styleOf('<g font-kerning="none"/>')).kerning).toBe(false);
    // writing-mode.
    for (const mode of ['lr', 'lr-tb', 'rl', 'rl-tb', 'horizontal-tb']) expect(styleOf(`<text writing-mode="${mode}"/>`).vertical, mode).toBe(false);
    for (const mode of ['tb', 'tb-rl', 'vertical-rl', 'vertical-lr', 'sideways-rl', 'sideways-lr']) expect(styleOf(`<text writing-mode="${mode}"/>`).vertical, mode).toBe(true);
    expect(styleOf('<text/>').vertical).toBe(false);
    expect(styleOf('<tspan/>', '', styleOf('<text writing-mode="tb"/>')).vertical).toBe(true);
  });

  it('atalho font na folha e no style: estilo, peso, tamanho e família; a declaração seguinte vence; atalho inválido não conta', () => {
    const font = (value: string, css = ''): SvgStyle & { ignored: string[] } => styleOf(`<text class="a" style="font: ${value.replace(/"/g, '&quot;')}"/>`, css);
    const a = font('italic bold 40px "Times New Roman", serif');
    expect(a).toMatchObject({ italic: true, fontWeight: 700, fontSize: 40, fontFamily: [{ name: 'Times New Roman', generic: false }, { name: 'serif', generic: true }], ignored: [] });
    // Na folha, com a altura da linha colada ou separada.
    const sheet = (value: string): SvgStyle => styleOf('<text class="a"/>', `.a { font: ${value} }`);
    expect(sheet('12px/1.5 Arial')).toMatchObject({ fontSize: 12, fontFamily: [{ name: 'Arial', generic: false }], fontWeight: 400, italic: false });
    expect(sheet('12px /1.5 Arial').fontSize).toBe(12);
    expect(sheet('12px / 1.5 Arial').fontFamily).toEqual([{ name: 'Arial', generic: false }]);
    expect(sheet('300 20px Arial').fontWeight).toBe(300);
    expect(sheet('oblique 10deg 20px Arial').italic).toBe(true);
    expect(sheet('large Arial').fontSize).toBe(18);
    expect(sheet('150% Arial').fontSize).toBe(24);
    // O que o atalho não traz volta ao inicial (o pai e o atributo não valem).
    const bold = styleOf('<g font-weight="bold" font-style="italic" font-size="30"/>');
    expect(styleOf('<text style="font: 20px Arial"/>', '', bold)).toMatchObject({ fontWeight: 400, italic: false, fontSize: 20 });
    // A declaração seguinte da mesma regra vence; a anterior perde.
    expect(font('20px Arial; font-size: 30px').fontSize).toBe(30);
    expect(font('20px Arial; font-weight: 600').fontWeight).toBe(600);
    expect(styleOf('<text style="font-size: 30px; font: 20px Arial"/>').fontSize).toBe(20);
    expect(styleOf('<text style="font-weight: 900; font: 20px Arial"/>').fontWeight).toBe(400);
    // A folha com atalho ganha do atributo; o inline ganha da folha.
    expect(styleOf('<text class="a" font-size="50"/>', '.a { font: 20px Arial }').fontSize).toBe(20);
    expect(styleOf('<text class="a" style="font-size: 33px"/>', '.a { font: 20px Arial }').fontSize).toBe(33);
    // Atalho inválido (sem tamanho, sem família, fonte do sistema, tamanho sem unidade): a declaração não existe.
    for (const bad of ['bold Arial', '20px', 'caption', 'menu', 'bold', '20 Arial', 'italic bold']) {
      expect(styleOf(`<text style="font-size: 33px; font: ${bad}"/>`), bad).toMatchObject({ fontSize: 33, fontWeight: 400, italic: false });
    }
    // Como atributo o `font` não é lido.
    expect(styleOf('<text font="bold 40px Arial"/>')).toMatchObject({ fontSize: 16, fontWeight: 400 });
    // Variante e stretch do atalho dão a nota de propriedade ignorada.
    expect(font('small-caps 20px Arial').ignored).toEqual(['font-variant']);
    expect(font('condensed 20px Arial').ignored).toEqual(['font-stretch']);
    expect(font('italic 20px Arial').ignored).toEqual([]);
  });

  it('propriedades de texto não lidas dão property só com valor que muda o desenho; @font-face conta em fontFaces, fora de atRules', () => {
    const ignored = (attrs: string, css = ''): string[] => styleOf(`<text ${attrs}/>`, css).ignored;
    expect(ignored('text-decoration="underline" word-spacing="5" font-variant="small-caps" font-stretch="condensed" font-size-adjust="0.5"')).toEqual(['text-decoration', 'word-spacing', 'font-variant', 'font-stretch', 'font-size-adjust']);
    expect(ignored('baseline-shift="super" dominant-baseline="middle" alignment-baseline="middle" direction="rtl" unicode-bidi="embed"')).toEqual(['baseline-shift', 'dominant-baseline', 'alignment-baseline', 'direction', 'unicode-bidi']);
    // O valor que não muda nada não dá nota.
    expect(ignored('text-decoration="none" word-spacing="normal" font-variant="normal" font-stretch="normal" font-size-adjust="none" baseline-shift="baseline" dominant-baseline="auto" alignment-baseline="auto" direction="ltr" unicode-bidi="normal"')).toEqual([]);
    expect(ignored('word-spacing="0" baseline-shift="0" dominant-baseline="alphabetic" alignment-baseline="baseline" text-decoration="inherit"')).toEqual([]);
    // Pelo CSS também; `white-space` só pelo CSS (não é atributo de apresentação).
    expect(ignored('', '.x { text-decoration: line-through }')).toEqual([]);
    expect(ignored('class="x"', '.x { text-decoration: line-through }')).toEqual(['text-decoration']);
    expect(ignored('style="white-space: pre"')).toEqual(['white-space']);
    expect(ignored('style="white-space: normal"')).toEqual([]);
    expect(ignored('white-space="pre"')).toEqual([]);
    // Dica ou sem efeito no horizontal: sem nota.
    expect(ignored('text-rendering="geometricPrecision" glyph-orientation-vertical="0" glyph-orientation-horizontal="90" lengthAdjust="spacingAndGlyphs" style="text-orientation: upright"')).toEqual([]);
    // As propriedades lidas não dão nota.
    expect(ignored('font-family="Arial" font-size="20" font-weight="bold" font-style="italic" text-anchor="end" letter-spacing="2" font-kerning="none" writing-mode="tb"')).toEqual([]);
    // @font-face à parte.
    const sheet = parseStyleSheet('@font-face { font-family: x; src: url(a.woff) } @media print { rect { fill: red } } @FONT-FACE{font-family:y} @font-faces { a: b } rect { fill: red }');
    expect(sheet.fontFaces).toBe(2);
    expect(sheet.atRules).toBe(2);
    expect(sheet.rules).toHaveLength(1);
    expect(parseStyleSheet('@font-face;').fontFaces).toBe(1);
  });

  it('inheritedStyleKey muda com cada propriedade de texto herdada', () => {
    const base = inheritedStyleKey(styleOf('<g/>'));
    for (const attrs of ['font-family="Arial"', 'font-size="20"', 'font-weight="bold"', 'font-style="italic"', 'text-anchor="end"', 'letter-spacing="3"', 'font-kerning="none"', 'writing-mode="tb"']) {
      expect(inheritedStyleKey(styleOf(`<g ${attrs}/>`)), attrs).not.toBe(base);
    }
    expect(inheritedStyleKey(styleOf('<g font-size="16" font-family="serif"/>'))).toBe(base);
  });
});
