// A tela inicial sem o vermelho do original: as cores dos dois blocos de tokens, o cabeçalho sem degradê e os ícones só com token.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ICONOGRAPHY_PALETTE } from '../core/appIcon';

const ROOT = new URL('../../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, ROOT), 'utf8');
const css = read('src/renderer/styles.css');

/** Os tokens de um bloco de `css`, a partir da abertura `open` até o `}` seguinte (sem comentários). */
function tokensAt(open: string): Map<string, string> {
  const at = css.indexOf('{', css.indexOf(open));
  const body = css.slice(at + 1, css.indexOf('}', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  const map = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map.set(m[1]!, m[2]!.trim());
  return map;
}
const dark = tokensAt(':root {');
const light = tokensAt(':root[data-theme="light"] {');
const blocks: readonly [string, Map<string, string>][] = [['Dark', dark], ['Light', light]];
const PALETTE = new Set(Object.values(ICONOGRAPHY_PALETTE).map((c) => c.toLowerCase()));

/** Matiz (graus) e saturação HSL (0 a 1) de #rrggbb. */
function hueSaturation(hex: string): { hue: number; saturation: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { hue: 0, saturation: 0 };
  const saturation = d / (1 - Math.abs(2 * l - 1));
  const hue = max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return { hue, saturation };
}

describe('o cabeçalho da tela inicial', () => {
  it('o cabeçalho não tem degradê e o nome usa --welcome-header-text, #E9ECEF nos dois blocos', () => {
    for (const [name, tokens] of blocks) {
      expect(tokens.get('--welcome-header-text')?.toLowerCase(), `${name}: --welcome-header-text`).toBe('#e9ecef');
      expect(tokens.get('--welcome-header-bg')?.toLowerCase(), `${name}: --welcome-header-bg`).toBe('#23282d');
    }
    const rule = (selector: string): string => new RegExp(`^${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
    const header = rule('.welcome-header');
    expect(header).toMatch(/background:\s*var\(--welcome-header-bg\)/);
    expect(css.split('\n').filter((l) => /^\.welcome-/.test(l) && /gradient/.test(l))).toEqual([]);
    expect(rule('.welcome-brand')).toMatch(/color:\s*var\(--welcome-header-text\)/);
  });
});

describe('as cores da tela inicial', () => {
  it('os --welcome-icon-* e --welcome-header-* dos dois blocos estão na paleta do ícone', () => {
    for (const [name, tokens] of blocks) {
      const mine = [...tokens].filter(([t]) => /^--welcome-(icon|header)-/.test(t));
      expect(mine.length, `${name}: tokens`).toBeGreaterThanOrEqual(8);
      for (const [token, value] of mine) {
        expect(PALETTE.has(value.toLowerCase()), `${name}: ${token} ${value}`).toBe(true);
      }
    }
  });
  it('nenhum --welcome-* dos dois blocos é vermelho (matiz até 20° de 0, saturação HSL ≥ 0,4) e --welcome-header-top/-bottom não existem', () => {
    for (const [name, tokens] of blocks) {
      expect(tokens.has('--welcome-header-top'), `${name}: top`).toBe(false);
      expect(tokens.has('--welcome-header-bottom'), `${name}: bottom`).toBe(false);
      for (const [token, value] of tokens) {
        if (!token.startsWith('--welcome-') || !/^#[0-9a-f]{6}$/i.test(value)) continue;
        const { hue, saturation } = hueSaturation(value);
        const red = (hue <= 20 || hue >= 340) && saturation >= 0.4;
        expect(red, `${name}: ${token} ${value} é vermelho`).toBe(false);
      }
    }
    // o teste vê o vermelho que o tirou
    expect(hueSaturation('#c4281f').saturation).toBeGreaterThanOrEqual(0.4);
    expect(hueSaturation('#c4281f').hue).toBeLessThanOrEqual(20);
  });
  it('os ícones da tela pintam só com var(--welcome-icon-*) ou none', () => {
    const tsx = read('src/renderer/components/WelcomeScreen.tsx');
    const start = tsx.indexOf('function WelcomeIcon');
    expect(start).toBeGreaterThan(0);
    const body = tsx.slice(start, tsx.indexOf('\nfunction ', start + 10) > 0 ? tsx.indexOf('\nfunction ', start + 10) : undefined);
    const paints = [...body.matchAll(/\b(?:fill|stroke)\s*(?::\s*|=)\s*(?:'([^']*)'|"([^"]*)"|\{'([^']*)'\})/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
    expect(paints.length).toBeGreaterThan(6);
    for (const value of paints) expect(value, value).toMatch(/^(none|var\(--welcome-icon-[\w-]+\))$/);
    expect(body).not.toMatch(/--welcome-card/);
  });
});
