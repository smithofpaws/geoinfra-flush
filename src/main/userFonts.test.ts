import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTrueType } from '../core/text/fontBuilder';
import { USER_FONT_MAX_BYTES, preferUserFaces, type FontLoadResult } from '../core/text/userFonts';
import type { FontFaceInfo } from '../core/text/sfnt';
import { invalidateUserFonts, listLoadedFonts, setUserFontsDir } from './fonts';
import { listUserFonts, loadUserFontFile, storeUserFonts } from './userFonts';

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

type Refused = Extract<FontLoadResult, { ok: false }>;
const refused = (r: FontLoadResult): Refused => {
  expect(r.ok).toBe(false);
  return r as Refused;
};

describe('main/userFonts: carregar por caminho', () => {
  it('loadUserFontFile guarda .ttf, .otf, .ttc e .otc na pasta das fontes carregadas, sem escrever fora dela, e devolve as faces do arquivo guardado', async () => {
    const collection = buildTrueType({ collection: 2, family: 'Sans Duo', postScript: 'SansDuo-Regular' });
    const cases: readonly (readonly [file: string, bytes: Uint8Array, stored: string, faces: number])[] = [
      ['A.ttf', fontA, 'FrutigerLTPro-Black.ttf', 1],
      ['B.otf', buildTrueType({ family: 'Outline', postScript: 'Outline-Regular', style: 'Regular', selection: 0 }), 'Outline-Regular.otf', 1],
      ['C.ttc', collection, 'SansDuo-Regular.ttc', 2],
      ['D.otc', buildTrueType({ collection: 2, family: 'Other Duo', postScript: 'OtherDuo-Regular' }), 'OtherDuo-Regular.otc', 2],
    ];
    for (const [file, bytes, stored, faces] of cases) {
      const r = await loadUserFontFile(dir, put(file, bytes), await listUserFonts(dir));
      expect(r.ok, file).toBe(true);
      if (!r.ok) continue;
      expect(r.name).toBe(file);
      expect(r.stored).toBe(join(dir, stored));
      expect(r.removed).toEqual([]);
      expect(r.faces).toHaveLength(faces);
      expect(r.faces.every((f) => f.file === join(dir, stored))).toBe(true);
      expect(Array.from(readFileSync(join(dir, stored)))).toEqual(Array.from(bytes));
    }
    expect(names()).toEqual(['FrutigerLTPro-Black.ttf', 'OtherDuo-Regular.otc', 'Outline-Regular.otf', 'SansDuo-Regular.ttc']);
    // Nada fora da pasta das fontes: o userData só tem ela e a origem dos arquivos fica como estava.
    expect(readdirSync(join(root, 'userData'))).toEqual(['fonts']);
    expect(readdirSync(join(root, 'origem')).sort()).toEqual(['A.ttf', 'B.otf', 'C.ttc', 'D.otc']);
  });

  it('loadUserFontFile recusa vazio, texto, WOFF, WOFF2 e corrompido como fonte inválida, acima de 64 MB como grande demais, o que não existe e a pasta, sem gravar nada', async () => {
    const ascii = (s: string): Uint8Array => new TextEncoder().encode(s.padEnd(64, ' '));
    const invalid: readonly (readonly [string, Uint8Array | string])[] = [
      ['vazio.ttf', ''],
      ['nota.txt', 'isto nao e uma fonte'],
      ['a.woff', ascii('wOFF')],
      ['b.woff2', ascii('wOF2')],
      ['quebrada.ttf', fontA.subarray(0, 40)],
    ];
    for (const [file, bytes] of invalid) {
      const r = refused(await loadUserFontFile(dir, put(file, bytes), []));
      expect([r.name, r.problem], file).toEqual([file, 'invalid']);
    }
    const big = put('grande.ttf', '');
    truncateSync(big, USER_FONT_MAX_BYTES + 1);
    expect(refused(await loadUserFontFile(dir, big, []))).toEqual({ ok: false, name: 'grande.ttf', problem: 'tooLarge' });
    const missing = join(root, 'origem', 'nao-existe.ttf');
    expect(refused(await loadUserFontFile(dir, missing, []))).toEqual({ ok: false, name: 'nao-existe.ttf', problem: 'missing' });
    // O caminho que passa por um arquivo (ENOTDIR) também é arquivo que não existe.
    expect(refused(await loadUserFontFile(dir, join(big, 'dentro.ttf'), [])).problem).toBe('missing');
    expect(refused(await loadUserFontFile(dir, join(root, 'origem'), []))).toEqual({ ok: false, name: 'origem', problem: 'folder' });
    expect(existsSync(dir)).toBe(false);
  });

  it('loadUserFontFile sem pasta de fontes ou com a pasta que não dá para criar recusa a gravação, sem apagar nada', async () => {
    const a = put('a.ttf', fontA);
    expect(refused(await loadUserFontFile(null, a, []))).toEqual({ ok: false, name: 'a.ttf', problem: 'storeFailed', message: 'The font folder is not available.' });
    // A "pasta" é um arquivo: criar falha e o que já estava guardado fica.
    const blocked = join(root, 'userData-arquivo');
    writeFileSync(blocked, 'x');
    const r = refused(await loadUserFontFile(join(blocked, 'fonts'), a, []));
    expect([r.name, r.problem]).toEqual(['a.ttf', 'storeFailed']);
    expect(r.message).toBeTruthy();
    expect(readFileSync(blocked, 'utf8')).toBe('x');
  });

  it('a fonte carregada fica na pasta: a leitura da sessão seguinte a devolve', async () => {
    setUserFontsDir(dir);
    try {
      const r = await loadUserFontFile(dir, put('a.ttf', fontA), await listLoadedFonts());
      expect(r.ok).toBe(true);
      invalidateUserFonts();
      expect((await listLoadedFonts()).map((f) => [f.postScript, f.file])).toEqual([['FrutigerLTPro-Black', join(dir, 'FrutigerLTPro-Black.ttf')]]);
      // O programa fechado e aberto de novo: a pasta é lida do zero.
      setUserFontsDir(dir);
      expect((await listLoadedFonts()).map((f) => f.family)).toEqual(['Frutiger']);
    } finally {
      setUserFontsDir(null);
    }
  });

  it('carregar de novo o mesmo arquivo ou outro com o mesmo PostScript deixa um arquivo só, o mais recente', async () => {
    const first = put('Linotype Frutiger.otf', fontA);
    const r1 = await loadUserFontFile(dir, first, await listUserFonts(dir));
    expect(r1.ok && r1.stored).toBe(join(dir, 'FrutigerLTPro-Black.otf'));
    // O mesmo arquivo: o mesmo nome e nada apagado.
    const r2 = await loadUserFontFile(dir, first, await listUserFonts(dir));
    expect(r2.ok && [r2.stored, r2.removed]).toEqual([join(dir, 'FrutigerLTPro-Black.otf'), []]);
    expect(names()).toEqual(['FrutigerLTPro-Black.otf']);
    // Outro arquivo com o mesmo PostScript (outra extensão e outros bytes): o anterior sai.
    const newer = buildTrueType({ family: 'Frutiger', style: 'Black', postScript: 'FrutigerLTPro-Black', selection: 0, copyright: 'nova' });
    const r3 = await loadUserFontFile(dir, put('outra.ttf', newer), await listUserFonts(dir));
    expect(r3.ok && [r3.stored, r3.removed]).toEqual([join(dir, 'FrutigerLTPro-Black.ttf'), [join(dir, 'FrutigerLTPro-Black.otf')]]);
    expect(names()).toEqual(['FrutigerLTPro-Black.ttf']);
    expect(Array.from(readFileSync(join(dir, 'FrutigerLTPro-Black.ttf')))).toEqual(Array.from(newer));
  });
});
