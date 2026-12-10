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
  it('a faixa vazia da barra arrasta a janela', () => {
    expect(ruleBody('.app-bar-drag')).toMatch(/-webkit-app-region:\s*drag/);
  });

  it('controle sobre a faixa de arrastar declara no-drag', () => {
    // No Windows o sistema decide a área de arrastar antes do clique chegar à página: o que fica por cima
    // da faixa e não se declara no-drag perde o clique para o arraste da janela.
    const after = appBar.split('<div className="app-bar-drag" />')[1] ?? '';
    const header = after.split("</header>")[0] ?? "";
    // filhos diretos do header: linhas com 6 espaços de recuo que abrem um elemento com className
    const classes = [...header.matchAll(/^ {6}<\w+[^>]*className="([^"]+)"/gm)].map((m) => (m[1] ?? '').split(/\s+/)[0] ?? '');
    expect(classes).toContain('workspace-wrap');
    expect(classes).toContain('help-search');
    for (const cls of classes) {
      if (cls === 'app-sep') continue;
      const body = ruleBody(`.${cls}`);
      if (body && /position:\s*absolute/.test(body)) {
        expect(body, `.${cls}`).toMatch(/-webkit-app-region:\s*no-drag/);
      }
    }
  });
});
