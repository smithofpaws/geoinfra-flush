import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const file = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const css = file('src/renderer/styles.css');
const appBar = file('src/renderer/components/AppBar.tsx');

/** Corpo da regra cujo seletor é exatamente `selector` (começa a linha), ou null. */
function ruleBody(selector: string): string | null {
  const esc = selector.split('.').join('[.]');
  const m = new RegExp('^' + esc + ' [{]([^}]*)[}]', 'm').exec(css);
  return m?.[1] ?? null;
}

describe('barra do aplicativo: logo afastado da borda', () => {
  it('o logo fica centrado na altura da barra com folga em cima e à esquerda', () => {
    const px = (s: string | undefined) => Number.parseFloat(s ?? 'NaN');
    const brand = ruleBody('.brand') ?? '';
    const w = px(/width:\s*([\d.]+)px/.exec(brand)?.[1]);
    const h = px(/height:\s*([\d.]+)px/.exec(brand)?.[1]);
    const m = /margin:\s*([\d.]+)(?:px)?\s+([\d.]+)(?:px)?\s+([\d.]+)(?:px)?\s+([\d.]+)(?:px)?/.exec(brand);
    const [top, right, bottom, left] = [px(m?.[1]), px(m?.[2]), px(m?.[3]), px(m?.[4])];
    const barH = px(/height:\s*([\d.]+)px/.exec(ruleBody('.app-bar') ?? '')?.[1]);
    expect([w, h]).toEqual([21, 21]);
    expect([top, left]).toEqual([3, 8]);
    expect(2 * top + h).toBe(barH);
    expect(bottom).toBe(0);
    // o File continua onde estava (x 37)
    expect(left + w + right).toBe(37);
    expect(top).toBeGreaterThanOrEqual(3);
    expect(left).toBeGreaterThanOrEqual(3);
  });
});

describe('barra do aplicativo: área de arrastar', () => {
  const noDrag = /-webkit-app-region:\s*no-drag/;
  /** O que fica dentro da faixa de arrastar: da abertura dela até o separador que vem depois (appbar.sep3). */
  const strip = appBar.slice(appBar.indexOf('<div className="app-bar-drag">'), appBar.indexOf('data-layout="appbar.sep3"'));

  it('a faixa vazia da barra arrasta a janela', () => {
    expect(ruleBody('.app-bar-drag')).toMatch(/-webkit-app-region:\s*drag/);
    // vai até a borda direita da barra (os controles absolutos não ocupam o fluxo) e alinha o grupo à direita
    expect(ruleBody('.app-bar-drag')).toMatch(/flex:\s*1[;\s]/);
    expect(ruleBody('.app-bar-drag')).toMatch(/justify-content:\s*flex-end/);
  });

  it('o grupo do seletor de tema e do workspace fica dentro da faixa e declara no-drag', () => {
    // No Windows o sistema decide a área de arrastar antes do clique chegar à página: o que fica por cima
    // da faixa e não se declara no-drag perde o clique para o arraste da janela.
    expect(strip).toMatch(/<div className="app-bar-drag">\s*<div className="app-bar-switchers">/);
    const order = ['app-bar-switchers', 'theme-sep', 'theme-wrap', 'theme-switcher', 'data-layout="appbar.sep2"', 'workspace-wrap', 'workspace-switcher'].map((t) => strip.indexOf(t));
    expect(order.every((i) => i >= 0), JSON.stringify(order)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    expect(ruleBody('.app-bar-switchers')).toMatch(noDrag);
    // dentro da faixa nada se posiciona por right: o grupo anda com o botão
    for (const cls of ['app-bar-switchers', 'theme-wrap', 'workspace-wrap']) expect(ruleBody(`.${cls}`) ?? '', `.${cls}`).not.toMatch(/position:\s*absolute/);
    expect(appBar).not.toMatch(/style=\{\{ right: 423 \}\}/);
  });

  it('o seletor de tema e a lista dele declaram no-drag', () => {
    for (const cls of ['app-bar-switchers', 'theme-wrap', 'workspace-wrap', 'theme-menu']) expect(ruleBody(`.${cls}`) ?? '', `.${cls}`).toMatch(noDrag);
    expect(strip).toContain('theme-menu');
  });

  it('controle absoluto depois da faixa declara no-drag', () => {
    const after = appBar.split('data-layout="appbar.sep3"')[1] ?? '';
    const header = after.split('</header>')[0] ?? '';
    // filhos diretos do header: linhas com 6 espaços de recuo que abrem um elemento com className
    const classes = [...header.matchAll(/^ {6}<\w+[^>]*className="([^"]+)"/gm)].map((m) => (m[1] ?? '').split(/\s+/)[0] ?? '');
    expect(classes).toContain('help-search');
    for (const cls of classes) {
      if (cls === 'app-sep') continue;
      const body = ruleBody(`.${cls}`);
      if (body && /position:\s*absolute/.test(body)) {
        expect(body, `.${cls}`).toMatch(noDrag);
      }
    }
  });
});
