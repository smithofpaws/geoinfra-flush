import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aboutLines, packageVersion } from './about';
import { COPYRIGHT_YEAR, PROGRAM_LICENSE, packageAuthor } from './packaging';

describe('about', () => {
  it('packageVersion lê a versão do package.json do repositório', () => {
    const text = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    expect(packageVersion(text)).toBe((JSON.parse(text) as { version: string }).version);
    expect(packageVersion('{"version":"1.2.3-beta.1"}')).toBe('1.2.3-beta.1');
  });

  it('packageVersion recusa texto sem version válido', () => {
    expect(() => packageVersion('{}')).toThrow();
    expect(() => packageVersion('{"version":"1.2"}')).toThrow();
    expect(() => packageVersion('{"version":3}')).toThrow();
    expect(() => packageVersion('isto não é json')).toThrow();
  });

  it('aboutLines: About Flush, Flush e Version <versão>, sem marca de terceiros', () => {
    const lines = aboutLines('0.1.0', 'Ana Exemplo');
    expect(lines).toEqual({ title: 'About Flush', name: 'Flush', version: 'Version 0.1.0', copyright: 'Copyright © 2026 Ana Exemplo', license: 'Licensed under GPL-3.0-or-later' });
    expect(JSON.stringify(lines)).not.toMatch(new RegExp(['ad', 'obe|macro', 'media'].join(''), 'i'));
  });

  it('aboutLines: Copyright © 2026 <titular> e Licensed under GPL-3.0-or-later; packageAuthor lê o author do package.json e recusa sem author, author vazio, author objeto e JSON ilegível', () => {
    const lines = aboutLines('1.2.3', 'Ana Exemplo');
    expect(lines.copyright).toBe('Copyright © 2026 Ana Exemplo');
    expect(lines.license).toBe('Licensed under GPL-3.0-or-later');
    expect(COPYRIGHT_YEAR).toBe(2026);
    const text = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
    const pkg = JSON.parse(text) as { author: string; license: string };
    expect(PROGRAM_LICENSE).toBe(pkg.license);
    expect(packageAuthor(text)).toBe(pkg.author);
    expect(packageAuthor('{"author":"  Ana Exemplo "}')).toBe('Ana Exemplo');
    expect(() => packageAuthor('{}')).toThrow(/author/);
    expect(() => packageAuthor('{"author":"  "}')).toThrow(/author/);
    expect(() => packageAuthor('{"author":{"name":"Ana Exemplo"}}')).toThrow(/author/);
    expect(() => packageAuthor('{"author":3}')).toThrow(/author/);
    expect(() => packageAuthor('isto não é json')).toThrow(/ilegível/);
  });
});
