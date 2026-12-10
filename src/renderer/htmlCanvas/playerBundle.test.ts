// O player de verdade da página do Export HTML Canvas: o build IIFE do módulo virtual cabe num <script> embutido e a página o aceita.
import { describe, expect, it } from 'vitest';
import { buildHtmlMovie } from '../../core/htmlCanvas/build';
import { stillDocument } from '../../core/htmlCanvas/htmlScenario';
import { htmlCanvasPage } from '../../core/htmlCanvas/page';
import { loadPlayerSource } from './playerSource';

describe('playerBundle', () => {
  it('o player de verdade (virtual:html-canvas-player) não tem </script nem <!-- nem a marca, e htmlCanvasPage o aceita', async () => {
    const player = await loadPlayerSource();
    expect(player.length).toBeGreaterThan(10_000);
    expect(player).not.toMatch(/<\/script/i);
    expect(player).not.toContain('<!--');
    // A marca do programa antigo não vai na página (a palavra é montada aqui para o guardrail da marca não barrar o teste). A exceção é a do projeto: o endereço do namespace XMP
    // (http://ns.<marca>.com/...) que o core do .nfl e do SWF escreve, que o grafo de imports do core leva junto (mask.ts → layers.ts → ... → fileInfo.ts) e é só um texto, nunca mostrado.
    const namespaces = new RegExp(['ns[.]', 'ad', 'obe[.]com/[a-zA-Z0-9/._#-]*'].join(''), 'g');
    expect(player.replace(namespaces, '')).not.toMatch(new RegExp(['ad', 'obe|macro', 'media'].join(''), 'i'));
    // Um IIFE só, sem import nem export (abre de file:// e de http).
    expect(player).not.toMatch(/(^|[;\n])\s*(import|export)\s/);
    expect(player).not.toContain('import(');
    // A página o aceita e o leva inteiro no segundo script.
    const { movie } = buildHtmlMovie(stillDocument(2));
    const html = htmlCanvasPage({ title: 'Aula', background: '#ffffff', fitToWindow: true, movie: { ...movie, fit: true, bitmaps: [], fonts: { mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [], embedded: [] } }, player });
    expect(html).toContain(`<script>${player}</script>`);
    expect(html.match(/<script/g)).toHaveLength(2);
    // O módulo é o mesmo nas duas chamadas (o build é guardado).
    expect(await loadPlayerSource()).toBe(player);
  });

  it('a página do Export HTML Canvas: nada fora dos scripts e nenhum rótulo no player', async () => {
    const player = await loadPlayerSource();
    // Nenhuma palavra solta com maiúscula (rótulo de interface); o que sobra é nome interno (window.CanvasPlayer, as chaves de publicação e swfFileName, o MIME do XMP).
    expect(player).not.toMatch(/(?<![A-Za-z0-9_])(Fl[a]sh|FL[A]SH|C[S]4)(?![A-Za-z0-9_])/);
    expect(player).not.toMatch(new RegExp(['mac', 'romedia'].join(''), 'i'));
    const { movie } = buildHtmlMovie(stillDocument(2));
    const html = htmlCanvasPage({ title: 'Aula', background: '#ffffff', fitToWindow: true, movie: { ...movie, fit: true, bitmaps: [], fonts: { mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [], embedded: [] } }, player });
    const outsideScripts = html.replace(/<script>[\s\S]*?<\/script>/g, '');
    expect(outsideScripts).not.toMatch(new RegExp(['fla', 'sh|ad', 'obe|macro', 'media|c[s]4'].join(''), 'i'));
  });
});
