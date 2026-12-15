import { readdirSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Todo slider da interface tem o cursor em rubi: nenhum componente desenha um `input type="range"` por conta própria (passa pelo RubySlider) e o CSS do rubi só pinta com
// token, com um estado para o mouse em cima, o arraste, o foco do teclado e o desabilitado.

const ROOT = new URL('../../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, ROOT), 'utf8');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(new URL(`${dir}/`, ROOT)).sort()) {
    const path = `${dir}/${name}`;
    if (statSync(new URL(path, ROOT)).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

describe('slider com o cursor em rubi', () => {
  it('todo input range da interface passa pelo RubySlider', () => {
    const sources = walk('src/renderer').filter((p) => /\.(tsx|ts)$/.test(p) && !/\.test\.tsx?$/.test(p));
    expect(sources.length).toBeGreaterThan(50);
    const crude = sources.filter((p) => p !== 'src/renderer/components/RubySlider.tsx' && /type\s*=\s*(?:"range"|'range'|\{\s*['"]range['"]\s*\})|type\s*:\s*['"]range['"]/.test(read(p)));
    expect(crude, 'input range sem o RubySlider').toEqual([]);
    // O RubySlider é o único que o monta e os cinco lugares que tinham um input o usam.
    expect(read('src/renderer/components/RubySlider.tsx')).toMatch(/type="range"/);
    const users = sources.filter((p) => /<RubySlider\b/.test(read(p))).sort();
    expect(users).toEqual([
      'src/renderer/components/ColorEffectSection.tsx',
      'src/renderer/components/OvalOptionsSection.tsx',
      'src/renderer/components/PreferencesDialog.tsx',
      'src/renderer/components/RectangleOptionsSection.tsx',
      'src/renderer/components/SidePanels.tsx',
    ]);
  });

  it('o rubi só tem cor de token, com os estados no CSS', () => {
    const css = read('src/renderer/styles.css');
    const rules = css.split('\n').filter((l) => /^\.ui-slider/.test(l));
    expect(rules.length).toBeGreaterThanOrEqual(7);
    // Os estados: mouse em cima, arrastando, foco do teclado e desabilitado, cada um num seletor próprio.
    const state = (needle: RegExp): string => {
      const found = rules.filter((l) => needle.test(l.slice(0, l.indexOf('{'))));
      expect(found, String(needle)).toHaveLength(1);
      return found[0]!;
    };
    expect(state(/:hover.*:not\(:disabled\).*\.ui-slider-ruby path/)).toMatch(/fill:\s*var\(--slider-ruby-hover\)/);
    expect(state(/:active:not\(:disabled\).*\.ui-slider-ruby path/)).toMatch(/fill:\s*var\(--slider-ruby-active\)/);
    expect(state(/:focus-visible.*\.ui-slider-ruby path/)).toMatch(/stroke:\s*var\(--focus\)/);
    expect(state(/:disabled ~ .*\.ui-slider-ruby path/)).toMatch(/fill:\s*var\(--slider-ruby-disabled\);\s*stroke:\s*var\(--slider-ruby-disabled-edge\)/);
    // O foco do teclado é o contorno do rubi: o anel nativo do input cruzaria a caixa do rubi e seriam dois indicadores. O slider sem rubi (cantos diferentes do Rectangle) fica com o anel nativo, que é o único que ele tem.
    const ring = state(/:focus-visible:has\(~ \.ui-slider-ruby\)/);
    expect(ring).toMatch(/^\.ui-slider > input(?:\[type='range'\])?:focus-visible:has\(~ \.ui-slider-ruby\)\s*\{\s*outline:\s*none;\s*\}/);
    // O polegar nativo some sem sair do teste de acerto (com visibility: hidden o aperto no rubi fora do centro viraria clique no trilho e mudaria o valor) e o rubi não pega o mouse.
    const thumb = state(/::-webkit-slider-thumb/);
    expect(thumb).toMatch(/opacity:\s*0\s*;/);
    expect(thumb).not.toMatch(/visibility|display:\s*none|pointer-events/);
    expect(state(/^\.ui-slider-ruby/)).toMatch(/pointer-events:\s*none/);
    // Nenhuma cor fora de token nessas regras.
    for (const rule of rules) {
      const body = rule.slice(rule.indexOf('{') + 1, rule.lastIndexOf('}'));
      for (const m of body.matchAll(/(?:fill|stroke|background|color|border[\w-]*)\s*:\s*([^;]+)/g)) expect(m[1]!.trim(), rule).toMatch(/^var\(--[\w-]+\)$/);
      expect(body, rule).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
    }
    // O desenho do rubi pinta com tokens (o miolo e o contorno) e os tokens dos estados existem nos dois temas.
    const icons = read('src/renderer/icons.tsx');
    expect(icons).toMatch(/sliderRuby: px\(9, 15, <path [^>]*fill="var\(--slider-ruby\)" stroke="var\(--slider-ruby-edge\)"/);
    for (const token of ['--slider-ruby', '--slider-ruby-edge', '--slider-ruby-hover', '--slider-ruby-active', '--slider-ruby-disabled', '--slider-ruby-disabled-edge']) {
      expect(css.match(new RegExp(`^  ${token}:`, 'gm')), `${token} nos dois blocos`).toHaveLength(2);
    }
  });
});
