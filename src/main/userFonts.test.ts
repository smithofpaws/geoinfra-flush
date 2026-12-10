import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTrueType } from '../core/text/fontBuilder';
import { preferUserFaces } from '../core/text/userFonts';
import type { FontFaceInfo } from '../core/text/sfnt';
import { listUserFonts, storeUserFonts } from './userFonts';

let root = '';
let dir = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'flush-userfonts-'));
  dir = join(root, 'userData', 'fonts');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const fontA = buildTrueType({ family: 'Frutiger', style: 'Black', postScript: 'FrutigerLTPro-Black', selection: 0 });
const put = (name: string, bytes: Uint8Array | string): string => {
  mkdirSync(join(root, 'origem'), { recursive: true });
  const p = join(root, 'origem', name);
  writeFileSync(p, bytes);
  return p;
};
const names = (): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

describe('main/userFonts', () => {
  it('listUserFonts lê as faces da pasta', async () => {
    expect(await listUserFonts(dir)).toEqual([]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.ttf'), fontA);
    writeFileSync(join(dir, 'lixo.txt'), 'x');
    writeFileSync(join(dir, 'quebrada.ttf'), 'nao e fonte');
    const faces = await listUserFonts(dir);
    expect(faces.map((f) => [f.postScript, f.file])).toEqual([['FrutigerLTPro-Black', join(dir, 'a.ttf')]]);
  });

  it('storeUserFonts grava por writeAtomic e apaga os substituídos', async () => {
    const first = put('Linotype Frutiger.otf', fontA);
    const r1 = await storeUserFonts(dir, [first], await listUserFonts(dir));
    expect(r1.failed).toEqual([]);
    expect(names()).toEqual(['FrutigerLTPro-Black.otf']);
    expect(Array.from(readFileSync(join(dir, 'FrutigerLTPro-Black.otf')))).toEqual(Array.from(fontA));
    // o mesmo arquivo de novo: o mesmo nome, nada apagado
    const r2 = await storeUserFonts(dir, [first], await listUserFonts(dir));
    expect(r2.removed).toEqual([]);
    expect(names()).toEqual(['FrutigerLTPro-Black.otf']);
    // outro arquivo com o mesmo PostScript (outra extensão): o anterior sai
    const second = put('outra.ttf', fontA);
    const r3 = await storeUserFonts(dir, [second], await listUserFonts(dir));
    expect(r3.removed).toEqual([join(dir, 'FrutigerLTPro-Black.otf')]);
    expect(names()).toEqual(['FrutigerLTPro-Black.ttf']);
  });

  it('arquivo inválido ou ausente vai em failed e não impede os outros', async () => {
    const bad = put('x.ttf', 'texto');
    const ok = put('ok.ttf', fontA);
    const r = await storeUserFonts(dir, [bad, join(root, 'nao-existe.ttf'), ok], []);
    expect(r.failed.map((f) => f.path)).toEqual([bad, join(root, 'nao-existe.ttf')]);
    expect(r.stored).toEqual([join(dir, 'FrutigerLTPro-Black.ttf')]);
  });

  it('arquivo apagado à mão some do catálogo', async () => {
    await storeUserFonts(dir, [put('a.ttf', fontA)], []);
    rmSync(join(dir, 'FrutigerLTPro-Black.ttf'));
    expect(await listUserFonts(dir)).toEqual([]);
  });

  it('preferUserFaces: carregada antes do sistema com o mesmo PostScript', async () => {
    await storeUserFonts(dir, [put('a.ttf', fontA)], []);
    const user = await listUserFonts(dir);
    const sys: FontFaceInfo[] = [{ ...user[0]!, file: 'C:\\Windows\\Fonts\\f.ttf' }];
    expect(preferUserFaces(user, sys).map((f) => f.file)).toEqual([join(dir, 'FrutigerLTPro-Black.ttf')]);
  });
});
