// O arquivo do Export HTML Canvas: um.html só, com os dados e o player embutidos, sem nada externo.
import { describe, expect, it } from 'vitest';
import { buildHtmlMovie } from './build';
import { stillDocument, textDocument } from './htmlScenario';
import { HTML_MOVIE_VERSION, readHtmlMovie, type HtmlMovie } from './movie';
import { HTML_CANVAS_ID, HTML_MOVIE_SCRIPT_ID, htmlCanvasPage, scriptSafeJson } from './page';

const movieOf = (fit: boolean, title = 'x'): HtmlMovie => {
  const { movie } = buildHtmlMovie(textDocument());
  // Um texto com `</script>` e `<!--`: o que o escape dos dados tem de segurar.
  const withText = { ...movie, texts: movie.texts.map((t, i) => (i === 0 ? { ...t, runs: [{ ...t.runs[0]!, characters: `</script><!-- ${title} -->` }] } : t)) };
  return { ...withText, fit, bitmaps: [], fonts: { mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [], embedded: [] } };
};

/** Os <script> do arquivo: [atributos, texto]. */
const scriptsOf = (html: string): { attrs: string; text: string }[] => [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map((m) => ({ attrs: m[1]!, text: m[2]! }));

describe('page', () => {
  it('um arquivo só: dados em application/json com <, nenhum script com </script nem <!--, nada externo (src, href, url())', () => {
    const movie = movieOf(true);
    const html = htmlCanvasPage({ title: 'A <b>"Aula"</b> & cia', background: '#336699', fitToWindow: true, movie, player: 'window.__player = 1;' });
    // Exatamente dois scripts: os dados (application/json, com id) e o player (sem src).
    const scripts = scriptsOf(html);
    expect(scripts).toHaveLength(2);
    expect(scripts[0]!.attrs).toContain('type="application/json"');
    expect(scripts[0]!.attrs).toContain(`id="${HTML_MOVIE_SCRIPT_ID}"`);
    expect(scripts[1]!.attrs.trim()).toBe('');
    // O `<` do filme (o texto tem </script> e <!--) sai em escape: nenhum script tem </script nem <!--, e o JSON volta igual.
    expect(movie.texts[0]!.runs[0]!.characters).toContain('</script>');
    for (const s of scripts) {
      expect(s.text).not.toMatch(/<\/script/i);
      expect(s.text).not.toContain('<!--');
    }
    expect(scripts[0]!.text).toContain('\\u003c');
    expect(JSON.parse(scripts[0]!.text)).toEqual(JSON.parse(JSON.stringify(movie)));
    // Nada externo, nem no estilo.
    expect(html).not.toMatch(/\ssrc\s*=/i);
    expect(html).not.toMatch(/\shref\s*=/i);
    expect(html).not.toContain('url(');
    expect(html).not.toMatch(/@import|<link|<iframe|<img/i);
    // Estrutura: doctype, charset, título escapado, o fundo é a cor do palco, o canvas com papel e rótulo.
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<title>A &lt;b&gt;&quot;Aula&quot;&lt;/b&gt; &amp; cia</title>');
    expect(html).toContain('background:#336699');
    expect(html).toContain(`<canvas id="${HTML_CANVAS_ID}" role="img" aria-label="A &lt;b&gt;&quot;Aula&quot;&lt;/b&gt; &amp; cia">`);
    expect(html).toContain('<meta name="generator" content="Flush">');
    // Um fundo que não é '#rrggbb' não vai para o CSS.
    expect(htmlCanvasPage({ title: 't', background: 'red;}</style>', fitToWindow: false, movie: movieOf(false), player: '' })).toContain('background:#ffffff');
  });

  it('o player com </script ou <!-- é recusado; o Fit da página tem de bater com o dos dados', () => {
    const movie = movieOf(true);
    for (const player of ['a="</script>"', 'a="</SCRIPT"', 'a="<!--"']) expect(() => htmlCanvasPage({ title: 't', background: '#ffffff', fitToWindow: true, movie, player })).toThrow();
    expect(() => htmlCanvasPage({ title: 't', background: '#ffffff', fitToWindow: false, movie, player: '' })).toThrow();
    // scriptSafeJson: o valor volta igual, com U+2028 e U+2029 escapados.
    const odd = { a: '</script><!--', b: 'x\u2028y\u2029z', c: [1, 2, { d: '<' }] };
    const text = scriptSafeJson(odd);
    expect(text).not.toContain('<');
    expect(text).not.toContain('\u2028');
    expect(text).not.toContain('\u2029');
    expect(JSON.parse(text)).toEqual(odd);
  });
});

describe('versão', () => {
  it('os dados levam v = HTML_MOVIE_VERSION e a página leva o player recebido, inteiro', () => {
    const { movie } = buildHtmlMovie(stillDocument(3));
    expect(movie.v).toBe(HTML_MOVIE_VERSION);
    const full: HtmlMovie = { ...movie, fit: false, bitmaps: [], fonts: { mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [], embedded: [] } };
    const player = '(function(){var a=1;if(a<2){window.nfPlayer="ok:"+a}})();\n"unicode: á é ü 日本";';
    const html = htmlCanvasPage({ title: 'Aula', background: '#ffffff', fitToWindow: false, movie: full, player });
    const scripts = scriptsOf(html);
    // O player vai inteiro (o código de verdade tem `<` e não passa pelo escape dos dados).
    expect(scripts[1]!.text).toBe(player);
    const data = JSON.parse(scripts[0]!.text);
    expect(data.v).toBe(HTML_MOVIE_VERSION);
    expect(readHtmlMovie(data).ok).toBe(true);
  });
});

describe('generator', () => {
  it('generator Flush', () => {
    const html = htmlCanvasPage({ title: 't', background: '#ffffff', fitToWindow: false, movie: movieOf(false), player: '' });
    expect(html).toContain('<meta name="generator" content="Flush">');
  });
});
