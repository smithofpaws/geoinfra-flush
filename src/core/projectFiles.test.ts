// Os arquivos da página do repositório (README, LICENSE, TERCEIROS.md) e a licença do package.json.
// Só lê arquivos públicos, o package-lock.json e node_modules/ (o teste vai junto na árvore pública).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUNDLED_DICTIONARY_IDS, PACKAGE_ARCHES, PROGRAM_LICENSE, packageFileName } from './packaging';

const ROOT = join(import.meta.dirname, '..', '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(read('package.json')) as { license?: string; author?: string; version: string; scripts: Record<string, string> };
const readme = read('README.md');
const terceiros = read('TERCEIROS.md');

/** Os títulos "## ..." do README. */
const headings = (text: string): string[] => [...text.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!.trim());

describe('README', () => {
  it('README.md em português com as seções O que faz, Instalar, Compilar a partir do código e Licença', () => {
    expect(headings(readme)).toEqual(['O que faz', 'Instalar', 'Compilar a partir do código', 'Licença']);
    expect(readme).toContain('Ferramenta de desenho e animação vetorial para Windows e Linux');
  });

  it('README.md abre com o banner de icone/banner/ (SVG que existe, alt "Flush — ", width 100%, centrado), sem # Flush e sem o ícone de icone/png/, e logo abaixo o parágrafo em negrito que começa por "Ferramenta de desenho e animação vetorial para Windows e Linux"', () => {
    const [banner, bold] = readme.split(/\n\n/);
    const img = /^<p align="center"><img src="([^"]+)" alt="([^"]*)" width="([^"]*)"><\/p>$/.exec(banner!);
    expect(img, 'a primeira linha é o banner centrado').not.toBeNull();
    const [, src, alt, width] = img!;
    expect(src).toMatch(/^icone\/banner\/[^/]+\.svg$/);
    expect(existsSync(join(ROOT, src!)), src).toBe(true);
    expect(read(src!).trimStart()).toMatch(/^<svg[\s>]/);
    expect(alt!.startsWith('Flush — ')).toBe(true);
    expect(width).toBe('100%');
    expect(bold!.startsWith('**Ferramenta de desenho e animação vetorial para Windows e Linux')).toBe(true);
    expect(readme).not.toMatch(/^# Flush$/m);
    expect(readme).not.toContain('icone/png/');
    expect(readme).not.toMatch(/align="right"/);
  });

  it('README.md diz o que o Flush faz: formas que se fundem, timeline, símbolos, Classic Tween, Shape Tween, .fla, XFL e exportar', () => {
    const faz = readme.split(/^## O que faz$/m)[1]!.split(/^## /m)[0]!;
    for (const word of ['formas que se fundem', 'Timeline', 'camadas', 'keyframes', 'onion skin', 'Símbolos', 'Library', 'Classic Tween', 'Shape Tween', '.fla', 'XFL', 'Exportar']) expect(faz, word).toContain(word);
  });

  it('README.md cita os quatro pacotes (packageFileName com <versão>) e os comandos npm ci, npm run dev, npm test e npm run dist, que existem nos scripts do package.json', () => {
    for (const platform of ['win', 'linux'] as const) for (const arch of PACKAGE_ARCHES) expect(readme).toContain(packageFileName(platform, arch, '<versão>'));
    expect(readme).toContain('https://github.com/smithofpaws/geoinfra-flush/releases');
    for (const command of ['npm ci', 'npm run dev', 'npm test', 'npm run dist']) expect(readme, command).toContain(command);
    for (const script of ['dev', 'test', 'dist']) expect(pkg.scripts[script], script).toBeTruthy();
    expect(readme).toContain('Node.js 24');
    expect(readme).toContain('chmod +x');
  });

  it('README.md mostra uma ou duas capturas de docs/img/ que existem e são PNG, e cita LICENSE e TERCEIROS.md', () => {
    const images = [...readme.matchAll(/!\[[^\]]*\]\((docs\/img\/[^)]+)\)/g)].map((m) => m[1]!);
    expect(images.length).toBeGreaterThanOrEqual(1);
    expect(images.length).toBeLessThanOrEqual(2);
    for (const rel of images) {
      expect(existsSync(join(ROOT, rel)), rel).toBe(true);
      expect([...readFileSync(join(ROOT, rel)).subarray(0, 8)], rel).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    }
    expect(readme).toContain('[LICENSE](LICENSE)');
    expect(readme).toContain('[TERCEIROS.md](TERCEIROS.md)');
    expect(readme).not.toMatch(/smithofpaws\/(?!geoinfra-flush\b)/);
  });
});

describe('licença', () => {
  it('LICENSE é o texto da GPL-3.0 de gnu.org (SHA-256 fixo) e o package.json tem license GPL-3.0-or-later', () => {
    const bytes = readFileSync(join(ROOT, 'LICENSE'));
    expect(bytes.length).toBe(35149);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986');
    expect(bytes.toString('utf8')).toMatch(/^\s+GNU GENERAL PUBLIC LICENSE\n\s+Version 3, 29 June 2007/);
    expect(pkg.license).toBe('GPL-3.0-or-later');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// TERCEIROS.md
// ---------------------------------------------------------------------------------------------------------------------------

interface Row {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly inPackage: string;
  readonly text: string;
}
/** A tabela do TERCEIROS.md: Componente | Versão | Licença | No pacote | Texto da licença. */
function rows(): Row[] {
  const out: Row[] = [];
  for (const line of terceiros.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line.slice(1, -1).split('|').map((c) => c.trim());
    if (cells[0] === 'Componente' || /^-+$/.test(cells[0]!)) continue;
    expect(cells, line).toHaveLength(5);
    out.push({ name: cells[0]!, version: cells[1]!, license: cells[2]!, inPackage: cells[3]!, text: cells[4]! });
  }
  return out;
}

/** As licenças que a GPL-3.0 aceita no que vai junto (a lista que o teste fixa; cada linha da tabela começa por uma). */
const COMPATIBLE = ['MIT OR Apache-2.0', 'MIT', 'SCOWL', 'LGPL-3.0', 'LGPL-2.1'];

const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { version: string; dependencies?: Record<string, string>; license?: string }> };
const lockVersion = (name: string): string => lock.packages[`node_modules/${name}`]!.version;
const packageNameOf = (specifier: string): string => (specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!);

/** Os especificadores nus (pacotes) que o código do programa importa: src/ fora dos testes e dos benchmarks. */
function bareImports(): Set<string> {
  const found = new Set<string>();
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (/\.(?:ts|tsx|mts)$/.test(entry.name) && !/\.(?:test|bench)\.ts$/.test(entry.name)) {
        const text = read(rel);
        for (const m of text.matchAll(/^\s*(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]/gm)) found.add(m[1]!);
        for (const m of text.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) found.add(m[1]!);
        for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) found.add(m[1]!);
      }
    }
  };
  walk('src');
  return new Set([...found].filter((s) => !s.startsWith('.') && !s.startsWith('node:') && !s.startsWith('virtual:')).map(packageNameOf));
}

/** O fecho das dependências de execução no package-lock, sem o Electron (o executável vem pronto, não é código nosso). */
function closure(roots: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const visit = (name: string): void => {
    if (seen.has(name) || name === 'electron') return;
    seen.add(name);
    for (const dep of Object.keys(lock.packages[`node_modules/${name}`]?.dependencies ?? {})) visit(dep);
  };
  for (const r of roots) visit(r);
  return seen;
}

describe('TERCEIROS.md', () => {
  it('o vite.config.ts copia o Ruffle por isRuffleCopyFile e ruffleScriptCopy, e o TERCEIROS.md tem a seção do que mudou na cópia (ruffle.js: textos trocados, painel de falha sem rodapé e detalhes; README.md, package.json e o .map fora) e a linha do Ruffle diz que a cópia é modificada', () => {
    const vite = read('vite.config.ts');
    expect(vite).toContain('isRuffleCopyFile');
    expect(vite).toContain('ruffleScriptCopy');
    expect(vite).toContain('node_modules/@ruffle-rs/ruffle');
    expect(vite).not.toMatch(/cpSync\(ruffleRoot/);
    const at = terceiros.indexOf('## Mudanças na cópia do Ruffle\n');
    expect(at).toBeGreaterThan(0);
    const section = terceiros.slice(at).split(/^## /m)[1]!;
    for (const word of ['ruffle.js', 'panic-title', 'error-*', 'en-US', 'View Error Details', 'README.md', 'package.json', 'ruffle.js.map', 'LICENSE_APACHE', 'LICENSE_MIT']) expect(section, word).toContain(word);
    const ruffleRow = rows().find((r) => r.name.startsWith('@ruffle-rs/ruffle'))!;
    expect(ruffleRow.inPackage).toContain('cópia modificada');
  });

  it('TERCEIROS.md lista cada componente que vai no pacote (especificadores nus de src/ fora dos testes, fecho das dependências no package-lock, o Ruffle do vite.config.ts, o Electron e os quatro dicionários) com a versão do package-lock e licença compatível com a GPL-3.0', () => {
    const table = rows();
    const byName = new Map(table.map((r) => [r.name.replace(/ \(.*\)$/, ''), r]));
    expect(byName.size).toBe(table.length);

    // o que o código importa: só react, react-dom e electron
    const bare = bareImports();
    expect([...bare].sort()).toEqual(['electron', 'react', 'react-dom']);
    const needed = new Set<string>([...closure([...bare]), 'electron']);
    // o Ruffle é copiado para out/renderer/ruffle pelo vite.config.ts
    expect(read('vite.config.ts')).toContain('node_modules/@ruffle-rs/ruffle');
    needed.add('@ruffle-rs/ruffle');
    expect([...needed].sort()).toEqual(['@ruffle-rs/ruffle', 'electron', 'react', 'react-dom', 'scheduler']);

    for (const name of needed) {
      const row = table.find((r) => r.name.toLowerCase() === name || r.name.toLowerCase().startsWith(`${name} `));
      expect(row, name).toBeDefined();
      expect(row!.version, name).toBe(lockVersion(name));
    }
    // os dicionários embutidos: um por id, com a licença junto
    for (const id of BUNDLED_DICTIONARY_IDS) {
      const row = table.find((r) => r.name.startsWith('Dicionário ') && r.name.includes(id));
      expect(row, id).toBeDefined();
      expect(row!.text, id).toContain(`README_${id}.txt`);
      expect(existsSync(join(ROOT, 'resources', 'dictionaries', id, `README_${id}.txt`)), id).toBe(true);
    }
    expect(table.filter((r) => r.name.startsWith('Dicionário '))).toHaveLength(BUNDLED_DICTIONARY_IDS.length);
    // o ícone entra, fora da GPL
    expect(table.some((r) => r.name.startsWith('Ícone'))).toBe(true);
    // só dependência de execução: nada de ferramenta de desenvolvimento
    for (const dev of ['vite', 'vitest', 'typescript', 'electron-builder', 'fast-check', '@modelcontextprotocol/sdk']) expect(table.some((r) => r.name.startsWith(dev)), dev).toBe(false);
    // licença compatível com a GPL-3.0 em toda linha, e a do package-lock (quando diz) é a mesma do react
    for (const r of table.filter((x) => !x.name.startsWith('Ícone'))) expect(COMPATIBLE.some((l) => r.license.startsWith(l)), `${r.name}: ${r.license}`).toBe(true);
    for (const name of ['react', 'react-dom', 'scheduler']) expect(lock.packages[`node_modules/${name}`]!.license, name).toBe('MIT');
    // dicionário pt_PT pela LGPL-2.1 e pt_BR pela LGPL-3.0, como o design confere
    expect(byName.get('Dicionário pt_PT')?.license).toContain('LGPL-2.1');
    expect(byName.get('Dicionário pt_BR')?.license).toContain('LGPL-3.0');
  });

  it('TERCEIROS.md traz o texto inteiro das licenças MIT empacotadas sem aviso no código (react, react-dom, scheduler)', () => {
    expect(terceiros).toMatch(/^## Textos das licenças MIT empacotadas no código$/m);
    for (const name of ['react', 'react-dom', 'scheduler']) {
      const text = read(`node_modules/${name}/LICENSE`).replace(/\n+$/, '\n');
      expect(text, name).toContain('MIT License');
      const block = '```\n' + text + '```';
      const at = terceiros.indexOf(`### ${name} ${lockVersion(name)}\n`);
      expect(at, name).toBeGreaterThan(0);
      expect(terceiros.slice(at).includes(block), name).toBe(true);
      expect(terceiros.slice(at).indexOf(block), name).toBeLessThan(`### ${name} ${lockVersion(name)}\n\n`.length + 10);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------
// O titular e a licença do ícone (o nome vem do author do package.json, nunca escrito neste teste)
// ---------------------------------------------------------------------------------------------------------------------------

const author = pkg.author ?? '';
const licencaIcone = read('LICENCA-ICONE.md');
/** O texto de uma seção "## Título" do README, até o próximo "## " ou o fim. */
const section = (text: string, title: string): string => text.split(new RegExp(`^## ${title}$`, 'm'))[1]!.split(/^## /m)[0]!;

describe('titular e licença do ícone', () => {
  it('README, seção Licença: Copyright (C) 2026 <author do package.json> numa linha só, o aviso curto da GPL-3.0-or-later com palavras próprias (software livre, redistribuir e modificar, versão 3 ou posterior, sem garantia, LICENSE) e a exceção do ícone com link para LICENCA-ICONE.md', () => {
    const licenca = section(readme, 'Licença');
    expect(licenca.split('\n')).toContain(`Copyright (C) 2026 ${author}`);
    for (const word of ['software livre', 'redistribu', 'modific', 'versão 3', 'posterior', 'garantia', '[LICENSE](LICENSE)']) expect(licenca, word).toContain(word);
    expect(licenca).toContain('todos os direitos reservados');
    expect(licenca).toContain('[LICENCA-ICONE.md](LICENCA-ICONE.md)');
    expect(licenca).toContain('[TERCEIROS.md](TERCEIROS.md)');
    // palavras próprias: nada do aviso em inglês da FSF
    expect(licenca).not.toContain('free software: you can redistribute');
    expect(licenca).not.toContain('WITHOUT ANY WARRANTY');
  });

  it('TERCEIROS.md abre com Copyright (C) 2026 <author>; a linha do ícone diz todos os direitos reservados, <author>, aponta para LICENCA-ICONE.md e não cita repositório nem commit; a mesma titular saiu', () => {
    const lines = terceiros.split('\n');
    const first = lines.slice(lines.findIndex((l) => l.startsWith('# ')) + 1).find((l) => l.trim() !== '');
    expect(first).toBe(`Copyright (C) 2026 ${author}`);
    const icon = rows().find((r) => r.name.startsWith('Ícone'))!;
    expect(icon).toBeDefined();
    expect(icon.license.toLowerCase()).toContain(`todos os direitos reservados, ${author.toLowerCase()}`);
    expect(icon.text).toContain('LICENCA-ICONE.md');
    expect(`${icon.name} ${icon.version} ${icon.license} ${icon.inPackage} ${icon.text}`).not.toMatch(/geoinfra|smithofpaws|github\.com|\b[0-9a-f]{7,40}\b/i);
    expect(terceiros).not.toContain('mesma titular');
  });

  it('LICENCA-ICONE.md em português: titular, todos os direitos reservados, a GPL do código não cobre o ícone, a permissão de redistribuir dentro dos pacotes não modificados e outro ícone para versão modificada ou derivada', () => {
    expect(existsSync(join(ROOT, 'LICENCA-ICONE.md'))).toBe(true);
    expect(licencaIcone).toContain(`Copyright (C) 2026 ${author}`);
    expect(licencaIcone).toContain('Todos os direitos reservados');
    expect(licencaIcone).toMatch(/GPL[^\n]*não cobre/);
    expect(licencaIcone).toContain('redistribuído dentro dos pacotes oficiais');
    expect(licencaIcone).toContain('não seja modificado');
    expect(licencaIcone).toContain('outro ícone');
    expect(licencaIcone).not.toContain('All rights reserved');
  });

  it('LICENCA-ICONE.md cita o banner do README entre os arquivos do ícone, com todos os direitos reservados', () => {
    // o parágrafo quebra a linha onde cair: compara com os espaços e as quebras reduzidos a um espaço
    const vale = licencaIcone.split('\n\n').find((p) => p.startsWith('Vale para o ícone do Flush'))?.replace(/\s+/g, ' ')!;
    expect(vale).toBeDefined();
    expect(vale).toContain('o banner do README');
    expect(vale).toContain('a pasta `icone/`');
    expect(licencaIcone).toContain('Todos os direitos reservados');
    // o banner está na pasta que o README diz ter todos os direitos reservados
    expect(section(readme, 'Licença')).toContain('todos os direitos reservados');
  });

  it('package.json tem author (o titular: texto com duas palavras ou mais) e license GPL-3.0-or-later (PROGRAM_LICENSE)', () => {
    expect(typeof pkg.author).toBe('string');
    expect(author.trim().split(/\s+/).length).toBeGreaterThanOrEqual(2);
    expect(pkg.license).toBe(PROGRAM_LICENSE);
    expect(pkg.license).toBe('GPL-3.0-or-later');
  });

  it('README diz, antes da primeira seção, que o Flush foi desenvolvido com auxílio de ferramentas de IA, numa frase curta sem produto nem fornecedor', () => {
    const abertura = readme.split(/^## /m)[0]!;
    const frase = abertura.split('\n').find((l) => /\bIA\b/.test(l));
    expect(frase).toBe('O Flush foi desenvolvido com auxílio de ferramentas de IA.');
    expect(frase!.length).toBeLessThan(80);
    expect(readme).not.toMatch(/claude|anthropic|openai|chatgpt|copilot/i);
  });
});
