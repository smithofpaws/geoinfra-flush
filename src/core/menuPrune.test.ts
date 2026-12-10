import { describe, expect, it } from 'vitest';
import { pruneMenuEntries, pruneMenus, tidySeparators, type PrunableEntry } from './menuPrune';

const S = 'separator' as const;
const e = (label: string, extra: Partial<PrunableEntry> = {}): PrunableEntry => ({ label, ...extra });
const labels = (xs: readonly (PrunableEntry | 'separator')[]): string[] => xs.map((x) => (x === S ? '-' : x.label));

describe('menuPrune', () => {
  it('tidySeparators: sem separador no começo, no fim nem repetido', () => {
    expect(tidySeparators([S, 'a', S, S, 'b', S])).toEqual(['a', S, 'b']);
    expect(tidySeparators<string>([S, S])).toEqual([]);
  });

  it('pruneMenuEntries tira item, submenu-lista vazio e separadores no começo, no fim e repetidos; submenu true fica; nada a tirar = mesmo array', () => {
    const items = [e('X'), S, e('A'), e('X2', { command: 'x' }), S, e('B'), S, e('Sub', { submenu: [e('X'), S, e('x')] }), S, e('Aberto', { submenu: true }), e('X')];
    const out = pruneMenuEntries(items, new Set(['X', 'x']));
    expect(labels(out)).toEqual(['A', '-', 'B', '-', 'Aberto']);
    const keep = pruneMenuEntries([e('A'), e('Sub', { submenu: [e('X'), e('Y')] })], new Set(['X']));
    expect(labels(keep)).toEqual(['A', 'Sub']);
    expect(labels((keep[1] as PrunableEntry).submenu as PrunableEntry[])).toEqual(['Y']);
    // `command` vale mais que o rótulo; nada a tirar devolve o mesmo array.
    expect(labels(pruneMenuEntries([e('Q', { command: 'x' })], new Set(['Q'])))).toEqual(['Q']);
    expect(pruneMenuEntries(items, new Set(['Z']))).toBe(items);
    expect(pruneMenuEntries(items, new Set())).toBe(items);
    expect(items).toHaveLength(11);
  });

  it('pruneMenus: cada menu podado; o mesmo array sem mudança; o menu de cima nunca some', () => {
    const menus = [{ label: 'M1', items: [e('X')] }, { label: 'M2', items: [e('Y')] }];
    const out = pruneMenus(menus, new Set(['X']));
    expect(out.map((m) => m.label)).toEqual(['M1', 'M2']);
    expect(out[0]!.items).toEqual([]);
    expect(out[1]).toBe(menus[1]);
    expect(pruneMenus(menus, new Set(['Z']))).toBe(menus);
    expect(pruneMenus(menus, new Set())).toBe(menus);
  });
});
