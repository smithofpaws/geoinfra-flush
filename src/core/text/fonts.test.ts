import { describe, expect, it } from 'vitest';
import { createDocument, type Doc } from '../document';
import { DEVICE_FONT_KIND } from './field';
import { catalogFaceOf, facesNeeded, fieldFaces, fontFamilyLabel, fontMappingMessage, fontMappingPrefsText, fontMappingRows, missingFonts, parseFontMappingPrefs, rememberFontMapping, resolveFace, resolveInFirstFamily, substituteFonts, substituteStyles, symbolSubstituteFace, withTrueFamilies, type FontMappingPrefs } from './fonts';
import type { FontFaceInfo } from './sfnt';
import { sampleField, sampleRun, textElement } from './fixtures';

const face = (family: string, style: string, postScript: string, over: Partial<FontFaceInfo> = {}): FontFaceInfo => ({
  file: `${postScript}.ttf`, index: 0, family, style, postScript, fullName: `${family} ${style}`, bold: /Bold/.test(style), italic: /Italic/.test(style), outlines: 'truetype', ...over,
});
const catalog = [
  face('Arial', 'Regular', 'ArialMT'),
  face('Arial', 'Bold', 'Arial-BoldMT'),
  face('Times New Roman', 'Regular', 'TimesNewRomanPSMT'),
  face('Times New Roman', 'Italic', 'TimesNewRomanPS-ItalicMT'),
  face('Impact', 'Regular', 'Impact'),
  face('Source Serif', 'Regular', 'SourceSerif-Regular', { outlines: 'cff' }),
  face('MS PGothic', 'Regular', 'MS-PGothic'),
];
const env = { catalog, mapping: [] as FontMappingPrefs, defaultFont: '_sans' };
const docWith = (...runs: ReturnType<typeof sampleRun>[]): Doc => {
  const doc = createDocument('t.fla');
  const t = doc.timelines[0]!;
  return { ...doc, timelines: [{ ...t, layers: t.layers.map((l, i) => (i === 0 ? { ...l, keyframes: [{ ...l.keyframes[0]!, elements: [textElement(sampleField({ runs }))] }] } : l)) }] };
};

describe('fonts: escolha da face de um trecho', () => {
  it('acha a face pelo PostScript e engrossa ou inclina o que a face não tem', () => {
    expect(resolveFace(sampleRun(), env)).toMatchObject({ info: { postScript: 'ArialMT' }, syntheticBold: false, missing: false });
    expect(resolveFace(sampleRun({ face: 'Impact', postScript: 'Impact', bold: true, italic: true }), env)).toMatchObject({ syntheticBold: true, syntheticItalic: true });
  });

  it('fonte de dispositivo pela tabela de famílias (_sans = Arial, _serif = Times New Roman)', () => {
    expect(resolveFace(sampleRun({ face: '_sans', postScript: '_sans', fontKind: DEVICE_FONT_KIND, bold: true }), env)?.info.postScript).toBe('Arial-BoldMT');
    expect(resolveFace(sampleRun({ face: '_serif', postScript: '_serif', fontKind: DEVICE_FONT_KIND }), env)?.info.family).toBe('Times New Roman');
    expect(resolveFace(sampleRun({ face: '_typewriter', postScript: '_typewriter' }), env)).toBeNull();
  });

  it('PostScript que falta: o lembrado, senão a fonte de dispositivo padrão (System Default = _sans = Arial)', () => {
    const lost = sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' });
    expect(resolveFace(lost, env)).toMatchObject({ info: { family: 'Arial' }, missing: true });
    const remembered: FontMappingPrefs = [{ missing: 'ZyxwvMT', to: 'TimesNewRomanPSMT', style: 'Regular' }];
    expect(resolveFace(lost, { ...env, mapping: remembered })).toMatchObject({ info: { postScript: 'TimesNewRomanPSMT' }, missing: true });
    // o estilo lembrado vale mesmo que o trecho seja negrito
    expect(resolveFace({ ...lost, bold: true }, { ...env, mapping: [{ missing: 'ZyxwvMT', to: 'TimesNewRomanPSMT', style: 'Italic' }] })?.info.italic).toBe(true);
  });
});

describe('fonts: Font Mapping', () => {
  const lost = docWith(sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' }), sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' }), sampleRun({ face: '_sans', postScript: '_sans', fontKind: 1 }), sampleRun({ face: 'Nadaxx', postScript: 'Nadaxx' }), sampleRun());

  it('missingFonts: sem repetir, sem as de dispositivo, na ordem do primeiro uso', () => {
    expect(missingFonts(lost, catalog)).toEqual(['ZyxwvMT', 'Nadaxx']);
    expect(missingFonts(docWith(sampleRun()), catalog)).toEqual([]);
  });

  it('linhas da janela: System Default Font sem estilo, ou o lembrado', () => {
    expect(fontMappingRows(['ZyxwvMT', 'Nadaxx'], [{ missing: 'ZyxwvMT', to: 'TimesNewRomanPSMT', style: 'Regular' }], catalog)).toEqual([
      { missing: 'ZyxwvMT', mappedTo: 'Times New Roman', style: 'Regular' },
      { missing: 'Nadaxx', mappedTo: 'System Default Font', style: '' },
    ]);
    expect(fontMappingRows(['A'], [{ missing: 'A', to: '_sans', style: 'Regular' }], catalog)[0]).toMatchObject({ mappedTo: '_sans' });
  });

  it('mensagem com o nome do arquivo', () => {
    expect(fontMappingMessage('a.fla')).toBe('The document "a.fla" uses fonts that this computer does not have. Its text is shown and published with the substitutes below:');
  });

  it('lembra por PostScript: o destino vai como PostScript da face, a mais nova vence', () => {
    const first = rememberFontMapping([], [{ missing: 'ZyxwvMT', mappedTo: 'Times New Roman', style: 'Regular' }, { missing: 'Nadaxx', mappedTo: 'System Default Font', style: '' }], catalog);
    expect(first).toEqual([{ missing: 'ZyxwvMT', to: 'TimesNewRomanPSMT', style: 'Regular' }, { missing: 'Nadaxx', to: 'System Default Font', style: 'Regular' }]);
    const second = rememberFontMapping(first, [{ missing: 'ZyxwvMT', mappedTo: 'Arial', style: 'Bold' }], catalog);
    expect(second).toEqual([{ missing: 'Nadaxx', to: 'System Default Font', style: 'Regular' }, { missing: 'ZyxwvMT', to: 'Arial-BoldMT', style: 'Bold' }]);
  });

  it('preferência: ida e volta, e texto inválido volta vazio', () => {
    const prefs: FontMappingPrefs = [{ missing: 'A', to: '_sans', style: 'Bold Italic' }];
    expect(parseFontMappingPrefs(fontMappingPrefsText(prefs))).toEqual(prefs);
    expect(parseFontMappingPrefs('{')).toEqual([]);
    expect(parseFontMappingPrefs(null)).toEqual([]);
    expect(parseFontMappingPrefs('{"version":2,"entries":[]}')).toEqual([]);
    expect(parseFontMappingPrefs('{"version":1,"entries":[{"missing":"A","to":"x","style":"Medium"}]}')).toEqual([]);
  });

  it('lista de substitutas: dispositivo, japonesas, instaladas (O para OpenType) e os estilos da família', () => {
    const list = substituteFonts(catalog);
    expect(list.slice(0, 5).map((f) => f.family)).toEqual(['_sans', '_serif', '_typewriter', '_ゴシック', '_等幅']);
    expect(list.filter((f) => f.group === 'installed').map((f) => [f.family, f.kind])).toEqual([['Arial', 'truetype'], ['Impact', 'truetype'], ['MS PGothic', 'truetype'], ['Source Serif', 'opentype'], ['Times New Roman', 'truetype']]);
    expect(substituteStyles('Times New Roman', catalog)).toEqual(['Regular', 'Italic']);
    expect(substituteStyles('Arial', catalog)).toEqual(['Regular', 'Bold']);
    expect(substituteStyles('_sans', catalog)).toEqual(['Regular', 'Italic', 'Bold', 'Bold Italic']);
  });

  it('rótulo do Properties: "(PostScript) substituta"', () => {
    const run = sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' });
    expect(fontFamilyLabel(run, env)).toBe('(ZyxwvMT) System Default Font');
    expect(fontFamilyLabel(run, { ...env, mapping: [{ missing: 'ZyxwvMT', to: 'TimesNewRomanPSMT', style: 'Regular' }] })).toBe('(ZyxwvMT) Times New Roman');
    expect(fontFamilyLabel(sampleRun(), env)).toBe('Arial');
  });

  it('família verdadeira ao abrir: só quando o PostScript existe com outra família; o que falta fica como veio', () => {
    const doc = docWith(sampleRun({ face: 'Arial Gótico', postScript: 'ArialMT' }), sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' }));
    const out = withTrueFamilies(doc, catalog);
    const runs = out.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs;
    expect(runs.map((r) => r.face)).toEqual(['Arial', 'Zyxwv']);
    expect(withTrueFamilies(out, catalog)).toBe(out);
    expect(doc.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs[0]!.face).toBe('Arial Gótico');
  });

  it('facesNeeded: trechos, substituta e fallback CJK, sem repetir', () => {
    const doc = docWith(sampleRun(), sampleRun({ face: 'Zyxwv', postScript: 'ZyxwvMT' }), sampleRun({ characters: '中' }));
    expect(facesNeeded(doc, env).map((f) => f.postScript)).toEqual(['ArialMT', 'MS-PGothic']);
  });
});

describe('fonts: a face do XFL pelo PostScript ou pela família exata', () => {
  const faces = [
    face('Arial', 'Regular', 'ArialMT'),
    face('Arial', 'Bold', 'Arial-BoldMT'),
    face('Arial Black', 'Regular', 'Arial-Black'),
    face('Times New Roman', 'Regular', 'TimesNewRomanPSMT'),
  ];
  const xfl = (name: string, over: Partial<ReturnType<typeof sampleRun>> = {}) => sampleRun({ face: name, postScript: name, ...over });

  it('catalogFaceOf: Arial-BoldMT pelo PostScript; Arial Black e Arial pela família exata com o estilo do trecho; arial-black e NaoExiste-Bold faltam; _sans e "" de fora', () => {
    expect(catalogFaceOf(xfl('Arial-BoldMT'), faces)).toMatchObject({ info: { postScript: 'Arial-BoldMT' }, byFamily: false });
    expect(catalogFaceOf(xfl('Arial Black'), faces)).toMatchObject({ info: { postScript: 'Arial-Black' }, byFamily: true });
    expect(catalogFaceOf(xfl('Arial'), faces)).toMatchObject({ info: { postScript: 'ArialMT' }, byFamily: true });
    expect(catalogFaceOf(xfl('Arial', { bold: true }), faces)?.info.postScript).toBe('Arial-BoldMT');
    expect(catalogFaceOf(xfl('arial-black'), faces)).toBeNull();
    expect(catalogFaceOf(xfl('NaoExiste-Bold'), faces)).toBeNull();
    expect(catalogFaceOf(xfl('_sans'), faces)).toBeNull();
    expect(catalogFaceOf(xfl(''), faces)).toBeNull();
    expect(catalogFaceOf(xfl('Fonte A*'), faces)).toBeNull();
  });

  it('catalogFaceOf: o .fla com PostScript que falta e família que existe continua faltando', () => {
    expect(catalogFaceOf(sampleRun({ face: 'Arial', postScript: 'ArialInventada' }), faces)).toBeNull();
  });

  it('missingFonts: só o que catalogFaceOf não acha', () => {
    const doc = docWith(xfl('Arial Black'), xfl('arial-black'), xfl('NaoExiste-Bold'), xfl('Arial-BoldMT'), xfl('_sans'), xfl(''));
    expect(missingFonts(doc, faces)).toEqual(['arial-black', 'NaoExiste-Bold']);
  });

  it('withTrueFamilies: Arial-BoldMT → Arial negrito; Arial-Black → Arial Black sem negrito; ArialMT com bold e italic fica com os dois; família → PostScript da face; .fla não muda', () => {
    const doc = docWith(
      xfl('Arial-BoldMT'),
      xfl('Arial-Black'),
      xfl('ArialMT', { bold: true, italic: true }),
      xfl('Arial Black'),
      xfl('Arial', { bold: true }),
      xfl('NaoExiste-Bold'),
    );
    const runs = withTrueFamilies(doc, faces).timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs;
    expect(runs.map((r) => [r.face, r.postScript, r.bold, r.italic])).toEqual([
      ['Arial', 'Arial-BoldMT', true, false],
      ['Arial Black', 'Arial-Black', false, false],
      ['Arial', 'ArialMT', true, true],
      ['Arial Black', 'Arial-Black', false, false],
      ['Arial', 'Arial-BoldMT', true, false],
      ['NaoExiste-Bold', 'NaoExiste-Bold', false, false],
    ]);
    const fla = docWith(sampleRun({ face: 'Arial', postScript: 'Arial-BoldMT', bold: true }));
    expect(withTrueFamilies(fla, faces)).toBe(fla);
  });
});

describe('fontes carregadas de arquivo', () => {
  const frutiger = face('Frutiger LT Pro', '95 Black', 'FrutigerLTPro-Black', { file: 'U:/fonts/FrutigerLTPro-Black.otf', outlines: 'cff' });
  const withLoaded = [frutiger, ...catalog];
  it('resolveFace com a carregada no catálogo: não falta, sem substituta', () => {
    const run = sampleRun({ face: 'FrutigerLTPro-Black', postScript: 'FrutigerLTPro-Black' });
    expect(resolveFace(run, env)?.missing).toBe(true);
    const hit = resolveFace(run, { ...env, catalog: withLoaded })!;
    expect(hit.missing).toBe(false);
    expect(hit.info.file).toBe('U:/fonts/FrutigerLTPro-Black.otf');
    expect(missingFonts(docWith(run), withLoaded)).toEqual([]);
  });
  it('substituteFonts e substituteStyles listam a carregada como instalada', () => {
    const entry = substituteFonts(withLoaded).find((f) => f.family === 'Frutiger LT Pro');
    expect(entry).toMatchObject({ group: 'installed', kind: 'opentype' });
    expect(substituteStyles('Frutiger LT Pro', withLoaded)).toEqual(['Regular']);
    expect(substituteStyles('Arial', withLoaded)).toEqual(['Regular', 'Bold']);
  });
});

describe('registro curto do .fla mais antigo (só a face, PostScript vazio)', () => {
  const short = (family: string, over: Partial<ReturnType<typeof sampleRun>> = {}) => sampleRun({ face: family, postScript: '', ...over });

  it('registro curto (só a face): a família acha a face com negrito e itálico; a que falta entra no missingFonts pelo nome da face e desenha pela substituta', () => {
    expect(catalogFaceOf(short('Arial'), catalog)).toMatchObject({ info: { postScript: 'ArialMT' }, byFamily: true });
    expect(catalogFaceOf(short('Arial', { bold: true }), catalog)).toMatchObject({ info: { postScript: 'Arial-BoldMT' }, byFamily: true });
    expect(catalogFaceOf(short('Times New Roman', { italic: true }), catalog)?.info.postScript).toBe('TimesNewRomanPS-ItalicMT');
    expect(catalogFaceOf(short('Fonte Que Nao Existe'), catalog)).toBeNull();
    expect(catalogFaceOf(short(''), catalog)).toBeNull();
    // A família achada dá o PostScript ao trecho ao abrir (o desenho usa a fonte certa).
    const doc = docWith(short('Times New Roman'), short('Fonte Que Nao Existe'));
    expect(missingFonts(doc, catalog)).toEqual(['Fonte Que Nao Existe']);
    const opened = withTrueFamilies(doc, catalog);
    const runs = opened.timelines[0]!.layers[0]!.keyframes[0]!.elements[0]!.text!.runs;
    expect(runs[0]).toMatchObject({ face: 'Times New Roman', postScript: 'TimesNewRomanPSMT' });
    expect(runs[1]).toMatchObject({ face: 'Fonte Que Nao Existe', postScript: '' });
    // O que falta desenha pela substituta (System Default = Arial) e é chamado pela face na Font Mapping.
    expect(resolveFace(runs[1]!, env)).toMatchObject({ info: { family: 'Arial' }, missing: true });
    const remembered: FontMappingPrefs = [{ missing: 'Fonte Que Nao Existe', to: 'Impact', style: 'Regular' }];
    expect(resolveFace(runs[1]!, { ...env, mapping: remembered })).toMatchObject({ info: { family: 'Impact' }, missing: true });
    // A fonte de dispositivo e a face vazia nunca entram.
    expect(missingFonts(docWith(short('_sans', { fontKind: DEVICE_FONT_KIND }), short('')), catalog)).toEqual([]);
  });
});

describe('fonts: face de um trecho na família do 1º trecho', () => {
  const timesRun = sampleRun({ face: 'Times New Roman', postScript: 'TimesNewRomanPSMT', bold: true });
  const arialRun = sampleRun();

  it('Dynamic: a família do 1º trecho com o estilo do próprio trecho (a face Bold de verdade); Static com link: a face do 1º trecho com o estilo sintético', () => {
    expect(resolveInFirstFamily({ textType: 'dynamic' }, timesRun, arialRun, env)).toMatchObject({ info: { postScript: 'Arial-BoldMT' }, syntheticBold: false, missing: false });
    expect(resolveInFirstFamily({ textType: 'static' }, timesRun, arialRun, env)).toMatchObject({ info: { postScript: 'ArialMT' }, syntheticBold: true, missing: false });
    // o estilo que a família não tem fica sintético (só a Times normal e itálica no catálogo)
    expect(resolveInFirstFamily({ textType: 'dynamic' }, sampleRun({ bold: true }), sampleRun({ face: 'Times New Roman', postScript: 'TimesNewRomanPSMT' }), env)).toMatchObject({ info: { postScript: 'TimesNewRomanPSMT' }, syntheticBold: true });
  });

  it('Dynamic com a família fora do catálogo (fonte de dispositivo): a resolução comum com o estilo do trecho', () => {
    const device = sampleRun({ face: '_sans', postScript: '_sans', fontKind: DEVICE_FONT_KIND });
    expect(resolveInFirstFamily({ textType: 'dynamic' }, timesRun, device, env)).toMatchObject({ info: { postScript: 'Arial-BoldMT' }, syntheticBold: false });
  });

  it('as faces do campo trazem a Bold da família do Dynamic com HTML, e não a do Static com link', () => {
    const names = (over = {}): string[] => fieldFaces(sampleField({ runs: [arialRun, timesRun], ...over }), env).map((f) => f.postScript);
    expect(names({ textType: 'dynamic', renderAsHTML: true })).toEqual(['ArialMT', 'TimesNewRomanPSMT', 'Arial-BoldMT']);
    expect(names({ runs: [{ ...arialRun, url: 'x' }, { ...timesRun, url: 'x' }] })).toEqual(['ArialMT', 'TimesNewRomanPSMT']);
  });
});

describe('fontes de símbolo: a substituta', () => {
  const symbolFace = face('Symbol', 'Regular', 'SymbolMT', { codePages: 0x80000000, familyClass: 0x0c03, serifStyle: 5 });
  const wingdings = face('Wingdings', 'Regular', 'Wingdings-Regular', { codePages: 0x80000000, familyClass: 0x0c00, serifStyle: 0 });
  const marlett = face('Marlett', 'Regular', 'Marlett', { codePages: 0x80000000, familyClass: 0, serifStyle: 0 });
  const all = [...catalog, symbolFace, wingdings, marlett];
  const symbolEnv = { catalog: all, mapping: [] as FontMappingPrefs, defaultFont: '_sans' };
  const times = sampleRun({ face: 'Times New Roman', postScript: 'TimesNewRomanPSMT' });
  const symbol = (characters: string, over = {}): ReturnType<typeof sampleRun> => sampleRun({ characters, face: 'Symbol', postScript: 'SymbolMT', ...over });

  it('symbolSubstituteFace: serifada (Times New Roman) no Symbol, sem serifa (Arial) no Wingdings, nenhuma no Marlett, com o estilo pedido', () => {
    expect(symbolSubstituteFace(symbolFace, false, false, all)?.info.postScript).toBe('TimesNewRomanPSMT');
    expect(symbolSubstituteFace(symbolFace, false, true, all)).toMatchObject({ info: { postScript: 'TimesNewRomanPS-ItalicMT' }, syntheticItalic: false });
    expect(symbolSubstituteFace(symbolFace, true, false, all)).toMatchObject({ info: { postScript: 'TimesNewRomanPSMT' }, syntheticBold: true });
    expect(symbolSubstituteFace(wingdings, false, false, all)?.info.postScript).toBe('ArialMT');
    expect(symbolSubstituteFace(wingdings, true, false, all)?.info.postScript).toBe('Arial-BoldMT');
    expect(symbolSubstituteFace(marlett, false, false, all)).toBeNull();
    // sem a família instalada, nenhuma
    expect(symbolSubstituteFace(symbolFace, false, false, all.filter((f) => f.family !== 'Times New Roman'))).toBeNull();
  });

  it('as faces do campo pedem a substituta da fonte de símbolo quando alguma letra sai da tabela dela', () => {
    const names = (runs: ReturnType<typeof sampleRun>[], over = {}): string[] => fieldFaces(sampleField({ runs, ...over }), symbolEnv).map((f) => f.postScript);
    // só letras da tabela (0x20 a 0x7E): sem substituta
    expect(names([times, symbol('abg')])).toEqual(['TimesNewRomanPSMT', 'SymbolMT']);
    // o é (0xE9) não é procurado no Symbol: Times New Roman já está no campo e nada se repete
    expect(names([symbol('é')])).toEqual(['SymbolMT', 'TimesNewRomanPSMT']);
    // Wingdings pede a Arial; a sem serifa
    expect(names([times, sampleRun({ characters: 'é', face: 'Wingdings', postScript: 'Wingdings-Regular' })])).toEqual(['TimesNewRomanPSMT', 'Wingdings-Regular', 'ArialMT']);
    // sem substituta (Marlett) e CJK: só o CJK
    expect(names([sampleRun({ characters: 'é', face: 'Marlett', postScript: 'Marlett' })])).toEqual(['Marlett']);
    expect(names([symbol('一')])).toEqual(['SymbolMT', 'TimesNewRomanPSMT', 'MS-PGothic']);
    // negrito do trecho: a substituta da família com o estilo dele
    expect(names([symbol('é', { italic: true })])).toEqual(['SymbolMT', 'TimesNewRomanPS-ItalicMT']);
  });

  it('as faces do campo com a família do 1º trecho (Static com link, Dynamic com HTML): a face do 1º trecho de cada parágrafo e a substituta dela', () => {
    const names = (runs: ReturnType<typeof sampleRun>[], over = {}): string[] => fieldFaces(sampleField({ runs, ...over }), symbolEnv).map((f) => f.postScript);
    const dynamic = { textType: 'dynamic', renderAsHTML: true } as const;
    // Times depois do Symbol que abre o parágrafo: as letras do Times saem do Symbol (e as que ele não procura, da substituta)
    expect(names([symbol('ab'), sampleRun({ characters: ' é', face: 'Arial', postScript: 'ArialMT' })], dynamic)).toEqual(['SymbolMT', 'ArialMT', 'TimesNewRomanPSMT']);
  });
});

describe('missingFonts e o tipo de fonte do trecho', () => {
  it('missingFonts: a família que falta entra com qualquer tipo de fonte; as de dispositivo ficam fora pelo nome, com qualquer tipo', () => {
    const lost = (face: string, postScript: string, fontKind: number) => sampleRun({ face, postScript, fontKind });
    for (const fontKind of [0x40000000, 1]) {
      // Symbol e Frutiger fora do catálogo (a máquina sem a fonte: Linux, ou o Frutiger do arquivo do original).
      expect(missingFonts(docWith(lost('Symbol', 'SymbolMT', fontKind)), catalog)).toEqual(['SymbolMT']);
      expect(missingFonts(docWith(lost('Frutiger LT Pro', 'FrutigerLTPro-Roman', fontKind), lost('Qwxyz', 'QwxyzMT', fontKind)), catalog)).toEqual(['FrutigerLTPro-Roman', 'QwxyzMT']);
      for (const name of ['_sans', '_serif', '_typewriter', '_ゴシック', '_等幅']) expect(missingFonts(docWith(lost(name, name, fontKind)), catalog)).toEqual([]);
      // A que está no catálogo nunca falta, com o tipo que for.
      expect(missingFonts(docWith(lost('Arial', 'ArialMT', fontKind)), catalog)).toEqual([]);
    }
    // O tipo 1 e o 0x40000000 do mesmo PostScript dão uma linha só na janela.
    expect(missingFonts(docWith(lost('Qwxyz', 'QwxyzMT', 1), lost('Qwxyz', 'QwxyzMT', 0x40000000)), catalog)).toEqual(['QwxyzMT']);
  });
});
