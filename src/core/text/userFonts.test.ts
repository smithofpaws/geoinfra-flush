import { describe, expect, it } from 'vitest';
import { buildTrueType } from './fontBuilder';
import { substituteStyles, type FontMappingRow } from './fonts';
import type { FontFaceInfo } from './sfnt';
import {
  FONT_FILE_FILTERS, USER_FONT_MAX_BYTES, applyLoadedFont, cancelLoadedRows, checkFontFile, faceForRow, fontFileProblemText, fontFileSizeProblem, fontLoadFailureText, fontStoreFailureText,
  fontsToStore, loadFontButton, preferUserFaces, revertRowsOf, userFontPlan, withLoadedFaces, type FontFilePick, type FontLoadResult,
} from './userFonts';

const face = (family: string, style: string, postScript: string, file = `C:\\x\\${postScript}.ttf`, index = 0, over: Partial<FontFaceInfo> = {}): FontFaceInfo => ({
  file, index, family, style, postScript, fullName: `${family} ${style}`, bold: /Bold/.test(style), italic: /Italic/.test(style), outlines: 'truetype', ...over,
});
const pick = (path: string, faces: readonly FontFaceInfo[]): Extract<FontFilePick, { ok: true }> => ({ ok: true, path, name: path.split('\\').pop()!, faces });
const row = (missing: string, mappedTo = 'System Default Font', style: FontMappingRow['style'] = ''): FontMappingRow => ({ missing, mappedTo, style });

describe('loadFontButton', () => {
  it('escondido com a caixa desmarcada', () => {
    expect(loadFontButton(false, true, false)).toEqual({ visible: false, enabled: false });
  });
  it('ligado só com linha escolhida e sem Load em andamento', () => {
    expect(loadFontButton(true, false, false)).toEqual({ visible: true, enabled: false });
    expect(loadFontButton(true, true, true)).toEqual({ visible: true, enabled: false });
    expect(loadFontButton(true, true, false)).toEqual({ visible: true, enabled: true });
  });
});

describe('janela de abrir e conferência do arquivo', () => {
  it('FONT_FILE_FILTERS: fontes (otf, ttf, ttc, otc) e All Files', () => {
    expect(FONT_FILE_FILTERS.map((f) => f.extensions)).toEqual([['otf', 'ttf', 'ttc', 'otc'], ['*']]);
    expect(FONT_FILE_FILTERS[0]!.name).toBe('Font Files (*.otf, *.ttf, *.ttc, *.otc)');
  });
  it('checkFontFile: vazio, texto, WOFF, WOFF2, Type 1, cortado = invalid', () => {
    const ascii = (s: string) => new TextEncoder().encode(s.padEnd(64, ' '));
    const bad = [new Uint8Array(0), ascii('isto nao e uma fonte'), ascii('wOFF'), ascii('wOF2'), ascii('%!FontType1-1.0: Foo'), buildTrueType().subarray(0, 40)];
    for (const bytes of bad) expect(checkFontFile(bytes, 'a.ttf')).toEqual({ ok: false, problem: 'invalid' });
  });
  it('checkFontFile: fonte válida devolve as faces com o arquivo escolhido', () => {
    const r = checkFontFile(buildTrueType({ family: 'Frutiger', style: 'Black', postScript: 'FrutigerLTPro-Black' }), 'C:\\f\\a.otf');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.faces.map((f) => [f.file, f.postScript])).toEqual([['C:\\f\\a.otf', 'FrutigerLTPro-Black']]);
    const ttc = checkFontFile(buildTrueType({ collection: 2 }), 'c.ttc');
    expect(ttc.ok && ttc.faces.length).toBe(2);
  });
  it('fontFileSizeProblem: 0 e acima de 64 MiB', () => {
    expect(fontFileSizeProblem(0)).toBe('invalid');
    expect(fontFileSizeProblem(1)).toBeNull();
    expect(fontFileSizeProblem(USER_FONT_MAX_BYTES)).toBeNull();
    expect(fontFileSizeProblem(USER_FONT_MAX_BYTES + 1)).toBe('tooLarge');
  });
  it('fontFileProblemText', () => {
    expect(fontFileProblemText('nota.txt', 'invalid')).toBe('"nota.txt" is not a valid font file.');
    expect(fontFileProblemText('Big.ttc', 'tooLarge')).toBe('"Big.ttc" is too large to load as a font (the limit is 64 MB).');
  });
});

describe('fontLoadFailureText', () => {
  const fail = (name: string, problem: Extract<FontLoadResult, { ok: false }>['problem'], message?: string): Extract<FontLoadResult, { ok: false }> => ({ ok: false, name, problem, ...(message === undefined ? {} : { message }) });
  it('fontLoadFailureText: as mensagens do Load Font File e as do arquivo que falta, da pasta, da leitura e da gravação', () => {
    expect(fontLoadFailureText('C:\f\nota.txt', fail('nota.txt', 'invalid'))).toBe('"nota.txt" is not a valid font file.');
    expect(fontLoadFailureText('C:\f\Big.ttc', fail('Big.ttc', 'tooLarge'))).toBe('"Big.ttc" is too large to load as a font (the limit is 64 MB).');
    expect(fontLoadFailureText('C:\f\nao.ttf', fail('nao.ttf', 'missing'))).toBe('File "C:\f\nao.ttf" does not exist.');
    expect(fontLoadFailureText('C:\f\pasta', fail('pasta', 'folder'))).toBe('"C:\f\pasta" is a folder.');
    expect(fontLoadFailureText('C:\f\a.ttf', fail('a.ttf', 'unreadable', 'EACCES: permission denied'))).toBe('Could not read "a.ttf". EACCES: permission denied');
    expect(fontLoadFailureText('C:\f\a.ttf', fail('a.ttf', 'storeFailed', 'The font folder is not available.'))).toBe('Could not save the font file "a.ttf". The font folder is not available.');
  });
  it('fontStoreFailureText é o texto do aviso do OK da Font Mapping', () => {
    expect(fontStoreFailureText('a.ttf', 'The font folder is not available.')).toBe('Could not save the font file "a.ttf". The font folder is not available.');
  });
  it('sem message, a leitura e a gravação dão a frase sem o resto', () => {
    expect(fontLoadFailureText('C:\f\a.ttf', fail('a.ttf', 'unreadable'))).toBe('Could not read "a.ttf".');
    expect(fontLoadFailureText('C:\f\a.ttf', fail('a.ttf', 'storeFailed'))).toBe('Could not save the font file "a.ttf".');
  });
});

describe('face da linha e linha carregada', () => {
  const black = face('Frutiger LT Pro', '95 Black', 'FrutigerLTPro-Black', 'C:\\f\\fr.otf');
  it('faceForRow: PostScript igual é exata', () => {
    expect(faceForRow('FrutigerLTPro-Black', [face('A', 'Regular', 'A'), black])).toEqual({ face: black, exact: true });
    expect(faceForRow('Outra', [black])).toEqual({ face: black, exact: false });
    expect(faceForRow('Outra', [])).toBeNull();
  });
  it('applyLoadedFont exata: linha resolvida, sem substituta', () => {
    const rows = [row('A'), row('FrutigerLTPro-Black')];
    const out = applyLoadedFont(rows, 1, pick('C:\\f\\fr.otf', [black]));
    expect(out[0]).toBe(rows[0]);
    expect(out[1]).toEqual({ missing: 'FrutigerLTPro-Black', mappedTo: 'Frutiger LT Pro', style: '', loaded: { path: 'C:\\f\\fr.otf', postScript: 'FrutigerLTPro-Black', styleLabel: '95 Black', exact: true } });
    expect(rows[1]!.loaded).toBeUndefined();
  });
  it('applyLoadedFont sem o PostScript: a face vira substituta com família e estilo', () => {
    const f = face('Outra', 'Bold Italic', 'Outra-BoldItalic');
    const out = applyLoadedFont([row('Falta')], 0, pick('C:\\o.ttf', [f]));
    expect(out[0]).toMatchObject({ missing: 'Falta', mappedTo: 'Outra', style: 'Bold Italic', loaded: { path: 'C:\\o.ttf', postScript: 'Outra-BoldItalic', exact: false } });
  });
  it('coleção: vale a face do PostScript', () => {
    const faces = [face('Fam', 'Regular', 'Fam-Regular', 'c.ttc', 0), face('Fam', 'Bold', 'Fam-Bold', 'c.ttc', 1)];
    const out = applyLoadedFont([row('Fam-Bold')], 0, pick('c.ttc', faces));
    expect(out[0]).toMatchObject({ mappedTo: 'Fam', loaded: { postScript: 'Fam-Bold', exact: true } });
  });
  it('coleção sem o PostScript: a primeira face; o estilo lista as faces da coleção (substituteStyles no catálogo pendente)', () => {
    const faces = [face('Fam', 'Regular', 'Fam-Regular', 'c.ttc', 0), face('Fam', 'Bold', 'Fam-Bold', 'c.ttc', 1)];
    const p = pick('c.ttc', faces);
    const out = applyLoadedFont([row('Falta')], 0, p);
    expect(out[0]).toMatchObject({ mappedTo: 'Fam', style: 'Regular', loaded: { postScript: 'Fam-Regular', exact: false } });
    expect(substituteStyles('Fam', withLoadedFaces([], [p]))).toEqual(['Regular', 'Bold']);
  });
});

describe('catálogo com as carregadas', () => {
  it('preferUserFaces: carregada antes do sistema com o mesmo PostScript', () => {
    const user = face('T', 'Regular', 'T', 'U:\\t.ttf');
    const sys = [face('T', 'Regular', 'T', 'S:\\t.ttf'), face('Z', 'Regular', 'Z')];
    expect(preferUserFaces([user], sys).map((f) => f.file)).toEqual(['U:\\t.ttf', 'C:\\x\\Z.ttf']);
  });
  it('withLoadedFaces: o Load mais recente vence', () => {
    const a = pick('a.ttf', [face('T', 'Regular', 'T', 'a.ttf')]);
    const b = pick('b.ttf', [face('T', 'Regular', 'T', 'b.ttf')]);
    const base = [face('T', 'Regular', 'T', 's.ttf'), face('Z', 'Regular', 'Z')];
    expect(withLoadedFaces(base, [a, b]).filter((f) => f.postScript === 'T').map((f) => f.file)).toEqual(['b.ttf']);
    expect(withLoadedFaces(base, []).length).toBe(2);
  });
});

describe('OK, Cancel e o que guardar', () => {
  const loaded = (path: string, exact = true): FontMappingRow['loaded'] => ({ path, postScript: 'P', styleLabel: 'Regular', exact });
  it('cancelLoadedRows volta as linhas do Load', () => {
    const initial = [row('A'), row('B', 'Georgia', 'Regular')];
    const rows: FontMappingRow[] = [{ ...row('A', 'Tahoma', 'Bold'), loaded: loaded('x') }, { ...row('B', 'Arial', 'Bold') }];
    const out = cancelLoadedRows(initial, rows);
    expect(out[0]).toBe(initial[0]);
    expect(out[1]).toBe(rows[1]);
  });
  it('fontsToStore: só os arquivos que uma linha final usa', () => {
    const rows: FontMappingRow[] = [{ ...row('A'), loaded: loaded('x') }, row('B'), { ...row('C'), loaded: loaded('y', false) }, { ...row('D'), loaded: loaded('x') }];
    expect(fontsToStore(rows)).toEqual(['x', 'y']);
    expect(fontsToStore([row('A')])).toEqual([]);
  });
  it('revertRowsOf: falha ao guardar', () => {
    const initial = [row('A'), row('B')];
    const rows: FontMappingRow[] = [{ ...row('A', 'Tahoma', 'Bold'), loaded: loaded('x') }, { ...row('B', 'Arial', 'Bold'), loaded: loaded('y') }];
    const out = revertRowsOf(initial, rows, ['x']);
    expect(out[0]).toBe(initial[0]);
    expect(out[1]).toBe(rows[1]);
  });
});

describe('userFontPlan', () => {
  const inc = [face('Fr', 'Black', 'Fr/Black ç', 'C:\\origem\\Linotype Fr.otf')];
  it('o nome vem do PostScript saneado e da extensão do original', () => {
    expect(userFontPlan([], inc, 'Linotype Fr.OTF').fileName).toBe('Fr_Black__.OTF'.replace('.OTF', '.otf'));
    expect(userFontPlan([], inc, 'qualquer.bin').fileName).toBe('Fr_Black__.ttf');
    expect(userFontPlan([], [{ ...inc[0]!, outlines: 'cff' }], 'x').fileName.endsWith('.otf')).toBe(true);
    expect(userFontPlan([], [inc[0]!, { ...inc[0]!, index: 1 }], 'x').fileName.endsWith('.ttc')).toBe(true);
    expect(userFontPlan([], inc, 'x').fileName.length).toBeLessThanOrEqual(104);
  });
  it('userFontPlan: mesmo arquivo duas vezes = mesmo nome', () => {
    const first = userFontPlan([], inc, 'a.ttf');
    const again = userFontPlan([{ ...inc[0]!, file: `D:\\ud\\fonts\\${first.fileName}` }], inc, 'a.ttf');
    expect(again.fileName).toBe(first.fileName);
    expect(again.remove).toEqual([]);
  });
  it('outro arquivo com o mesmo PostScript apaga o anterior', () => {
    const old = { ...inc[0]!, file: 'D:\\ud\\fonts\\Antigo.ttf' };
    const other = face('Z', 'Regular', 'Z', 'D:\\ud\\fonts\\Z.ttf');
    expect(userFontPlan([old, other], inc, 'a.ttf').remove).toEqual(['D:\\ud\\fonts\\Antigo.ttf']);
  });
});
