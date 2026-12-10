import { describe, expect, it } from 'vitest';
import { attributeOf, decodeXmlBytes, parseXml, textOf, XML_LIMITS, xmlErrorText, XML_NS, type XmlElement } from './xml';

/** A raiz de um texto que tem de ser válido. */
function rootOf(text: string): XmlElement {
  const r = parseXml(text);
  if (!r.ok) throw new Error(xmlErrorText(r.error));
  return r.root;
}
const elementsOf = (el: XmlElement): XmlElement[] => el.children.filter((c): c is XmlElement => c.kind === 'element');
const errorOf = (text: string, limits?: Parameters<typeof parseXml>[1]) => {
  const r = parseXml(text, limits);
  if (r.ok) throw new Error('era para dar erro');
  return r.error;
};
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

describe('xml', () => {
  it('elementos, atributos, texto e CDATA; comentários, instruções e DOCTYPE não viram nós', () => {
    const r = parseXml(
      `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- um comentário -->
<?xml-stylesheet href="a.css"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg width="10" height='20'>
  <!-- outro -->
  <a id="1"/>
  <b>texto <![CDATA[<cru> & ]]>mais<?pi dados?> fim</b>
  <c></c>
</svg>
<!-- depois da raiz -->`,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.instructions).toEqual([
      { target: 'xml-stylesheet', data: 'href="a.css"' },
      // a instrução dentro do elemento também é lida (só a declaração <?xml ?> some).
      { target: 'pi', data: 'dados' },
    ]);
    const svg = r.root;
    expect([svg.name, svg.local, svg.ns]).toEqual(['svg', 'svg', null]);
    expect(svg.attributes.map((a) => [a.name, a.value])).toEqual([['width', '10'], ['height', '20']]);
    expect([svg.line, svg.column]).toEqual([5, 1]);
    const [a, b, c] = elementsOf(svg);
    expect([a!.name, attributeOf(a!, 'id'), a!.children]).toEqual(['a', '1', []]);
    expect([a!.line, a!.column]).toEqual([7, 3]);
    // o texto vizinho e o CDATA viram um nó só; o comentário e a instrução não separam nada.
    expect(b!.children).toEqual([{ kind: 'text', text: 'texto <cru> & mais fim' }]);
    expect(textOf(b!)).toBe('texto <cru> & mais fim');
    expect(c!.children).toEqual([]);
    // os espaços entre elementos ficam como texto do pai.
    expect(svg.children.filter((x) => x.kind === 'text').length).toBeGreaterThan(0);
    expect(attributeOf(svg, 'nada')).toBeUndefined();
  });

  it('entidades: as cinco do XML, &#n; e &#xh;, e as internas do DOCTYPE (o caso do Illustrator)', () => {
    const five = rootOf('<a t="&lt;&gt;&amp;&quot;&apos;">&lt;&gt;&amp;&quot;&apos; &#65;&#x42;&#x1F600;</a>');
    expect(attributeOf(five, 't')).toBe('<>&"\'');
    expect(textOf(five)).toBe('<>&"\' AB\u{1F600}');

    const ai = rootOf(`<?xml version="1.0"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
  <!ENTITY ns_svg "http://www.w3.org/2000/svg">
  <!ENTITY ns_xlink "http://www.w3.org/1999/xlink">
  <!ENTITY inner "dentro">
  <!ENTITY outer "fora &inner; &amp; fora">
  <!-- comentário e entidade de parâmetro são ignorados -->
  <!ENTITY % param "x">
  <!ELEMENT svg ANY>
]>
<svg xmlns="&ns_svg;" xmlns:xlink="&ns_xlink;" title="&outer;"><t>&outer;</t></svg>`);
    expect(ai.ns).toBe('http://www.w3.org/2000/svg');
    expect(attributeOf(ai, 'title')).toBe('fora dentro & fora');
    expect(textOf(elementsOf(ai)[0]!)).toBe('fora dentro & fora');
    // a primeira declaração vale; a referência de caractere dentro do literal entra no texto.
    expect(textOf(rootOf('<!DOCTYPE a [<!ENTITY e "um"><!ENTITY e "dois"><!ENTITY c "&#65;">]><a>&e;&c;</a>'))).toBe('umA');
  });

  it('namespaces: xmlns padrão e com prefixo, escopo, xml: e prefixo não declarado é erro', () => {
    const svg = rootOf(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:i="urn:i"><use xlink:href="#a" id="u" i:x="1"/><g xmlns=""><p/></g><i:m xml:space="preserve"><q xmlns="urn:q"/></i:m></svg>',
    );
    expect(svg.ns).toBe('http://www.w3.org/2000/svg');
    const [use, g, m] = elementsOf(svg);
    expect([use!.name, use!.local, use!.ns]).toEqual(['use', 'use', 'http://www.w3.org/2000/svg']);
    expect(use!.attributes.map((a) => [a.name, a.local, a.ns])).toEqual([
      ['xlink:href', 'href', 'http://www.w3.org/1999/xlink'],
      ['id', 'id', null],
      ['i:x', 'x', 'urn:i'],
    ]);
    expect(attributeOf(use!, 'href', 'http://www.w3.org/1999/xlink')).toBe('#a');
    expect(attributeOf(use!, 'href')).toBeUndefined();
    // o xmlns="" desfaz o padrão só dentro do elemento.
    expect([g!.ns, elementsOf(g!)[0]!.ns]).toEqual([null, null]);
    expect([m!.name, m!.local, m!.ns]).toEqual(['i:m', 'm', 'urn:i']);
    expect(attributeOf(m!, 'space', XML_NS)).toBe('preserve');
    expect(elementsOf(m!)[0]!.ns).toBe('urn:q');
    // o escopo acaba com o elemento que declarou.
    expect(errorOf('<a><b xmlns:p="urn:p"/><p:c/></a>').message).toMatch(/prefix "p"/);
    expect(errorOf('<svg><use xlink:href="#a"/></svg>').message).toMatch(/prefix "xlink"/);
    expect(errorOf('<x:a/>').message).toMatch(/prefix "x"/);
  });

  it.each([
    ['tag de fechamento trocada', '<a><b></a></b>', 1, 7, /does not match/],
    ['elemento sem fechar', '<a>\n  <b>', 2, 3, /not closed/],
    ['atributo repetido', '<a x="1" x="2"/>', 1, 10, /Duplicate attribute/],
    ['< no valor de atributo', '<a x="1<2"/>', 1, 8, /"<" is not allowed/],
    ['& solto', '<a>1 & 2</a>', 1, 6, /"&" must start/],
    ['entidade desconhecida', '<a>&nada;</a>', 1, 4, /Undefined entity/],
    ['entidade externa', '<!DOCTYPE a [<!ENTITY e SYSTEM "file:///etc/passwd">]><a>&e;</a>', 1, 58, /External entity/],
    ['entidade com marcação', '<!DOCTYPE a [<!ENTITY e "<b/>">]><a>&e;</a>', 1, 37, /contains markup/],
    ['duas raízes', '<a/>\n<b/>', 2, 1, /More than one root/],
    ['texto depois da raiz', '<a/>\ntexto', 2, 1, /outside the root/],
    ['vazio', '', 1, 1, /no root element/],
    ['só espaço e comentário', '  <!-- x -->\n', 1, 1, /no root element/],
    ['caractere de controle', '<a>\n\u0001</a>', 2, 1, /Invalid character U\+0001/],
    ['sem aspas no atributo', '<a x=1/>', 1, 6, /must be quoted/],
    ['comentário sem fechar', '<a><!-- x </a>', 1, 4, /Unterminated comment/],
    ['CDATA sem fechar', '<a><![CDATA[ x </a>', 1, 4, /Unterminated CDATA/],
    ['declaração XML fora do começo', '\n<?xml version="1.0"?><a/>', 2, 1, /only at the start/],
    ['fechamento sem abertura', '</a>', 1, 1, /Unexpected closing tag/],
    ['referência de caractere inválida', '<a>&#0;</a>', 1, 4, /Invalid character reference/],
    ['nome inválido', '<1a/>', 1, 2, /Invalid element name/],
    ['entidade recursiva', '<!DOCTYPE a [<!ENTITY e "&e;">]><a>&e;</a>', 1, 36, /recursive/],
  ])('malformado dá erro com linha e coluna (%s)', (_nome, texto, line, column, message) => {
    const e = errorOf(texto);
    expect(e.message).toMatch(message);
    expect([e.line, e.column]).toEqual([line, column]);
    expect(xmlErrorText(e)).toBe(`${e.message} (line ${line}, column ${column})`);
  });

  it('malformado dá erro com linha e coluna: \\r\\n e \\r contam como uma quebra, e o BOM do texto não conta', () => {
    expect(errorOf('<a>\r\n<b>\r\n</a>')).toMatchObject({ line: 3, column: 1 });
    expect(errorOf('<a>\r<b>\r</a>')).toMatchObject({ line: 3, column: 1 });
    expect(errorOf('﻿<a><b></a>')).toMatchObject({ line: 1, column: 7 });
    // o caractere proibido pelo XML 1.0 também pega os substitutos soltos e os não-caracteres.
    expect(errorOf(`<a>${String.fromCharCode(0xd800)}</a>`).message).toMatch(/Invalid character/);
    expect(errorOf(`<a>${String.fromCharCode(0xffff)}</a>`).message).toMatch(/Invalid character/);
    expect(parseXml('<a>\u{1F600}</a>').ok).toBe(true);
  });

  it('limites: profundidade e expansão de entidades dão erro sem travar', () => {
    const nest = (n: number) => '<a>'.repeat(n) + '</a>'.repeat(n);
    expect(parseXml(nest(XML_LIMITS.maxDepth)).ok).toBe(true);
    expect(errorOf(nest(XML_LIMITS.maxDepth + 1)).message).toMatch(/nested more than 256/);
    expect(errorOf(nest(5), { maxDepth: 4 }).message).toMatch(/nested more than 4/);
    // o bilhão de risadas: cada entidade vale dez da anterior.
    const lol = ['<!DOCTYPE lolz [<!ENTITY lol0 "lol">'];
    for (let k = 1; k <= 9; k++) lol.push(`<!ENTITY lol${k} "${`&lol${k - 1};`.repeat(10)}">`);
    lol.push(']><lolz>&lol9;</lolz>');
    const started = Date.now();
    expect(errorOf(lol.join('')).message).toMatch(/Entity expansion is too large/);
    expect(Date.now() - started).toBeLessThan(2000);
    // dentro do limite a expansão passa; o limite é a soma do arquivo todo.
    const small = '<!DOCTYPE a [<!ENTITY e "0123456789">]><a>' + '&e;'.repeat(10) + '</a>';
    expect(textOf(rootOf(small))).toHaveLength(100);
    expect(errorOf(small, { maxEntityExpansion: 99 }).message).toMatch(/too large/);
  });

  it('tempo linear: um arquivo de alguns MB com dezenas de milhares de elementos lê em segundos', () => {
    const rows: string[] = [];
    for (let k = 0; k < 60000; k++) rows.push(`<path id="p${k}" d="M${k} 0L10 10Z" fill="#ff0000" style="stroke:blue"/>`);
    const text = `<svg xmlns="http://www.w3.org/2000/svg">\n${rows.join('\n')}\n</svg>`;
    expect(text.length).toBeGreaterThan(4_000_000);
    const started = Date.now();
    const root = rootOf(text);
    expect(elementsOf(root)).toHaveLength(60000);
    expect(Date.now() - started).toBeLessThan(5000);
    // texto longo sem elementos e muitas quebras de linha também.
    const long = `<t>${'palavra &amp; outra\n'.repeat(200000)}</t>`;
    expect(textOf(rootOf(long))).toHaveLength(200000 * 'palavra & outra\n'.length);
  });

  it('tempo linear com namespaces: raiz com 20.000 prefixos e 40.000 filhos que declaram xmlns lê em menos de 2 s, com o mesmo escopo', () => {
    const P = 20000;
    const decls: string[] = [];
    for (let k = 0; k < P; k++) decls.push(`xmlns:p${k}="u${k}"`);
    const kids: string[] = [];
    for (let k = 0; k < P; k++) kids.push('<g xmlns:q="v"/>', `<g xmlns:q="w"><p${k}:a q:b="1"/></g>`);
    const started = Date.now();
    const root = rootOf(`<svg xmlns="http://www.w3.org/2000/svg" ${decls.join(' ')}>${kids.join('')}</svg>`);
    expect(Date.now() - started).toBeLessThan(2000);
    const gs = elementsOf(root);
    expect(gs).toHaveLength(2 * P);
    // o prefixo do pai aparece no filho, e o que o filho redeclara vale só dentro dele.
    const last = elementsOf(gs[2 * P - 1]!)[0]!;
    expect([last.name, last.ns]).toEqual([`p${P - 1}:a`, `u${P - 1}`]);
    expect(last.attributes.map((a) => [a.name, a.ns])).toEqual([['q:b', 'w']]);
    expect(elementsOf(gs[1]!)[0]!.ns).toBe('u0');
    // sem declaração própria, o padrão do pai segue valendo; o do filho (xmlns="") desfaz só dentro dele.
    expect(gs[0]!.ns).toBe('http://www.w3.org/2000/svg');
    // a redeclaração do prefixo no filho vence a do pai, e acaba com o filho.
    const nested = rootOf('<a xmlns:p="urn:um"><b xmlns:p="urn:dois"><p:c/></b><p:d/></a>');
    const [b, d] = elementsOf(nested);
    expect([elementsOf(b!)[0]!.ns, d!.ns]).toEqual(['urn:dois', 'urn:um']);
    expect(errorOf('<a><b xmlns:q="urn:q"><q:c/></b><q:d/></a>').message).toMatch(/prefix "q"/);
  });

  it('decodeXmlBytes: BOM UTF-8, UTF-16 LE e BE, encoding declarado e UTF-8 inválido', () => {
    const utf8 = new TextEncoder().encode('<a>é€</a>');
    expect(decodeXmlBytes(utf8)).toEqual({ ok: true, text: '<a>é€</a>' });
    expect(decodeXmlBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toEqual({ ok: true, text: '<a>é€</a>' });
    const units = [...'<a>é€</a>'].map((c) => c.charCodeAt(0));
    const le = new Uint8Array([0xff, 0xfe, ...units.flatMap((u) => [u & 255, u >> 8])]);
    const be = new Uint8Array([0xfe, 0xff, ...units.flatMap((u) => [u >> 8, u & 255])]);
    expect(decodeXmlBytes(le)).toEqual({ ok: true, text: '<a>é€</a>' });
    expect(decodeXmlBytes(be)).toEqual({ ok: true, text: '<a>é€</a>' });
    // UTF-16 sem BOM: o "<" mostra o sentido.
    expect(decodeXmlBytes(new Uint8Array(units.flatMap((u) => [u & 255, u >> 8])))).toEqual({ ok: true, text: '<a>é€</a>' });
    // encoding declarado: Latin-1 e Windows-1252 (0x80 é o euro), sem rigor de maiúsculas.
    const latin = new Uint8Array([...ascii('<?xml version="1.0" encoding="ISO-8859-1"?><a>'), 0xe9, ...ascii('</a>')]);
    expect(decodeXmlBytes(latin)).toEqual({ ok: true, text: '<?xml version="1.0" encoding="ISO-8859-1"?><a>é</a>' });
    const win = new Uint8Array([...ascii("<?xml version='1.0' encoding='windows-1252'?><a>"), 0x80, ...ascii('</a>')]);
    expect(decodeXmlBytes(win)).toMatchObject({ ok: true });
    expect((decodeXmlBytes(win) as { text: string }).text).toContain('€');
    // UTF-8 declarado e padrão; sem declaração é UTF-8.
    expect(decodeXmlBytes(new Uint8Array([...ascii('<?xml version="1.0" encoding="utf-8"?><a>'), 0xc3, 0xa9, ...ascii('</a>')]))).toMatchObject({ ok: true });
    // codificação que não é lida.
    const koi = decodeXmlBytes(new Uint8Array(ascii('<?xml version="1.0" encoding="KOI8-R"?><a/>')));
    expect(koi.ok).toBe(false);
    if (!koi.ok) expect(koi.error.message).toMatch(/Unsupported encoding "KOI8-R"/);
    // UTF-8 inválido: o byte solto dá erro com a linha e a coluna dele.
    const broken = decodeXmlBytes(new Uint8Array([...ascii('<a>\n  <b>'), 0xff, ...ascii('</b></a>')]));
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.error).toMatchObject({ line: 2, column: 6 });
    // O resultado entra no parseXml direto.
    const parsed = decodeXmlBytes(utf8);
    expect(parsed.ok && parseXml(parsed.text).ok).toBe(true);
    expect(decodeXmlBytes(new Uint8Array())).toEqual({ ok: true, text: '' });
  });

  it('nunca lança, qualquer que seja o texto', () => {
    const lixo = ['<', '<a', '<a x', '<a x=', '<a x="', '<!', '<!-', '<![CDATA[', '<?', '</', '<a></', '&', '<a>&', '<!DOCTYPE', '<!DOCTYPE a [', '<!DOCTYPE a [<!ENTITY', '<!DOCTYPE a [<!ENTITY e "', '<a/>>', '<a/><', '\u0000', '<a b="&#99999999999;"/>'];
    for (const t of lixo) expect(() => parseXml(t), t).not.toThrow();
    for (const t of lixo) expect(parseXml(t).ok, t).toBe(false);
  });
});
