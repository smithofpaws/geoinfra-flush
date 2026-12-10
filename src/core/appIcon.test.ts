// O ícone do programa: a cópia de icone/, os caminhos e a escolha do arquivo do logo.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as appIcon from './appIcon';
import {
  ICON_HICOLOR_SIZES,
  ICON_ICO,
  ICON_ICO_SIZES,
  ICON_PNG_SIZES,
  logoFile,
  logoPx,
} from './appIcon';
import { icoImages } from './ico';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const bytes = (rel: string) => new Uint8Array(readFileSync(join(ROOT, rel)));
const blobSha = (b: Uint8Array) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');

const pngSize = (png: Uint8Array): [number, number] => {
  const view = new DataView(png.buffer, png.byteOffset);
  return [view.getUint32(16), view.getUint32(20)];
};

describe('o conferidor da cópia saiu do módulo público', () => {
  it('appIcon.ts não exporta o conferidor da cópia (ICON_SOURCE, ICON_MANIFEST, isIconCopyPath, iconCopyProblems, parseIconManifest, manifestProblems)', () => {
    for (const name of ['ICON_SOURCE', 'ICON_MANIFEST', 'isIconCopyPath', 'iconCopyProblems', 'parseIconManifest', 'manifestProblems']) {
      expect(name in appIcon, name).toBe(false);
    }
  });
});

describe('a cópia do ícone', () => {
  it('a cópia tem o ícone da pasta flush/: flush.svg, os 11 PNG do tamanho do nome, o .ico de 9 imagens e o hicolor de 9 tamanhos com o scalable', () => {
    const svg = readFileSync(join(ROOT, 'icone/flush.svg'), 'utf8');
    expect(svg).toContain('viewBox="0 0 512 512"');
    expect(svg).not.toMatch(/<text/i);
    for (const n of ICON_PNG_SIZES) expect(pngSize(bytes(`icone/png/flush-${n}.png`)), `png ${n}`).toEqual([n, n]);
    expect(icoImages(bytes(ICON_ICO)).map((i) => i.size)).toEqual([...ICON_ICO_SIZES]);
    for (const n of ICON_HICOLOR_SIZES) {
      expect(pngSize(bytes(appIcon.iconHicolorPath(n))), `hicolor ${n}`).toEqual([n, n]);
      // o hicolor tem os mesmos bytes do png/ de mesmo tamanho
      expect(blobSha(bytes(appIcon.iconHicolorPath(n)))).toBe(blobSha(bytes(`icone/png/flush-${n}.png`)));
    }
    expect(blobSha(bytes('icone/linux/hicolor/scalable/apps/flush.svg'))).toBe(blobSha(bytes('icone/flush.svg')));
  });
  it('o desenho em código saiu: appIcon.ts não exporta appIconSvg nem APP_ICON_LETTERS, scripts/icon-render.mjs e build/icon.svg, build/icon.ico e build/icons/ não existem, e nenhum bloco do styles.css tem --logo-top, --logo-bottom ou --logo-letter', () => {
    expect('appIconSvg' in appIcon).toBe(false);
    expect('APP_ICON_LETTERS' in appIcon).toBe(false);
    for (const gone of ['scripts/icon-render.mjs', 'build/icon.svg', 'build/icon.ico', 'build/icons']) expect(existsSync(join(ROOT, gone)), gone).toBe(false);
    const css = readFileSync(join(ROOT, 'src/renderer/styles.css'), 'utf8');
    for (const token of ['--logo-top', '--logo-bottom', '--logo-letter']) expect(css).not.toContain(token);
  });
});

describe('a paleta do ícone', () => {
  it('a paleta do ícone: as seis cores do cabeçalho e dos ícones da tela inicial', () => {
    expect(appIcon.ICONOGRAPHY_PALETTE).toEqual({ tile: '#23282D', light: '#E9ECEF', green: '#00A04E', road: '#9AA0A6', soil: '#B8742A', panel: '#3A4047' });
  });});

describe('o arquivo do logo', () => {
  it('logoFile: PNG do tamanho exato quando existe; até 32 px o menor PNG simplificado maior; acima de 32 o SVG', () => {
    const png = (n: number) => `png/flush-${n}.png`;
    const casos: [number, string][] = [
      [10, png(16)],
      [16, png(16)],
      [21, png(22)],
      [26, png(32)],
      [30, png(32)],
      [32, png(32)],
      [33, 'flush.svg'],
      [36, 'flush.svg'],
      [37, 'flush.svg'],
      [40, png(40)],
      [42, 'flush.svg'],
      [60, 'flush.svg'],
      [64, png(64)],
      [72, 'flush.svg'],
      [96, 'flush.svg'],
      [128, png(128)],
      [512, png(512)],
    ];
    for (const [px, file] of casos) expect(logoFile(px), `${px}px`).toBe(file);
    // todo arquivo escolhido existe na cópia
    for (const [, file] of casos) expect(existsSync(join(ROOT, 'icone', file)), file).toBe(true);
  });
  it('logoPx arredonda lado × devicePixelRatio', () => {
    expect(logoPx(21, 1)).toBe(21);
    expect(logoPx(21, 1.25)).toBe(26);
    expect(logoPx(21, 1.5)).toBe(32);
    expect(logoPx(21, 1.75)).toBe(37);
    expect(logoPx(21, 2)).toBe(42);
    expect(logoPx(64, 1.5)).toBe(96);
    expect(logoPx(0.1, 1)).toBe(1);
  });
});
