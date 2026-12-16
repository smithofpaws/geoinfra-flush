import { describe, expect, it } from 'vitest';
import { CHROMIUM_SWITCHES, CLI_EXIT, CLI_FORMATS, cliFormatOf, cliHelpText, cliMissingInputText, cliUsageError, mergeParams, parseCommandLine, parseParamsJson, unescapeSetValue, type CliCommand } from './args';

const exportOf = (args: readonly string[]) => {
  const c = parseCommandLine(args);
  if (c.kind !== 'export') throw new Error(`esperava export, veio ${JSON.stringify(c)}`);
  return c.args;
};
const invalid = (args: readonly string[]): string => {
  const c: CliCommand = parseCommandLine(args);
  if (c.kind !== 'invalid') throw new Error(`esperava invalid, veio ${JSON.stringify(c)}`);
  return c.message;
};

describe('parseCommandLine', () => {
  it('sem chave da linha de comando é a partida de sempre', () => {
    expect(parseCommandLine([])).toEqual({ kind: 'none' });
    expect(parseCommandLine(['a.nfl'])).toEqual({ kind: 'none' });
    expect(parseCommandLine(['a.nfl', 'b.nfl'])).toEqual({ kind: 'none' });
    // chave que não é nossa não liga o modo (a partida abre os arquivos como sempre)
    expect(parseCommandLine(['a.nfl', '--desconhecida', '--outra=1'])).toEqual({ kind: 'none' });
    expect(parseCommandLine(['--no-sandbox', 'a.nfl'])).toEqual({ kind: 'none' });
  });

  it('o caso básico: documento, --set e --export', () => {
    expect(exportOf(['figura.nfl', '--set', 'area=12,5 m²', '--set', 'titulo=Lote 3', '--export', 'figura.png'])).toEqual({
      input: 'figura.nfl',
      output: 'figura.png',
      format: 'png',
      sources: [{ kind: 'set', name: 'area', value: '12,5 m²' }, { kind: 'set', name: 'titulo', value: 'Lote 3' }],
      frame: 1,
    });
  });

  it('--set várias vezes e na ordem; o último valor vale', () => {
    const args = exportOf(['--export', 'o.png', 'a.nfl', '--set', 'x=1', '--set', 'y=2', '--set', 'x=3']);
    expect(args.sources.map((s) => (s.kind === 'set' ? `${s.name}=${s.value}` : s.path))).toEqual(['x=1', 'y=2', 'x=3']);
    const merged = mergeParams(args.sources, new Map());
    expect(merged).toEqual({ ok: true, params: new Map([['x', '3'], ['y', '2']]) });
    expect(merged.ok && [...merged.params.keys()]).toEqual(['x', 'y']);
  });

  it('--set aceita = no valor, valor vazio e \\n como quebra de linha', () => {
    const args = exportOf(['a.nfl', '--export', 'o.png', '--set', 'q=a=b=c', '--set', 'v=', '--set', 'l=um\\ndois\\\\n\\t', '--set', 'u=ação "x" {{ y']);
    expect(args.sources).toEqual([
      { kind: 'set', name: 'q', value: 'a=b=c' },
      { kind: 'set', name: 'v', value: '' },
      { kind: 'set', name: 'l', value: 'um\ndois\\n\\t' },
      { kind: 'set', name: 'u', value: 'ação "x" {{ y' },
    ]);
    expect(unescapeSetValue('a\\nb')).toBe('a\nb');
    expect(unescapeSetValue('a\\\\nb')).toBe('a\\nb');
    expect(unescapeSetValue('fim\\')).toBe('fim\\');
    expect(unescapeSetValue('sem escape')).toBe('sem escape');
  });

  it('--set sem = ou com nome inválido é erro', () => {
    expect(invalid(['a.nfl', '--export', 'o.png', '--set', 'semigual'])).toMatch(/--set needs name=value/);
    expect(invalid(['a.nfl', '--export', 'o.png', '--set', '=x'])).toMatch(/not a valid parameter name/);
    expect(invalid(['a.nfl', '--export', 'o.png', '--set', '1a=x'])).toMatch(/"1a" is not a valid parameter name/);
    expect(invalid(['a.nfl', '--export', 'o.png', '--set', 'a b=x'])).toMatch(/not a valid parameter name/);
  });

  it('--chave=valor vale como --chave valor', () => {
    const args = exportOf(['a.nfl', '--export=o.jpg', '--set=x=1', '--params=p.json', '--frame=4']);
    expect(args).toEqual({ input: 'a.nfl', output: 'o.jpg', format: 'jpeg', sources: [{ kind: 'set', name: 'x', value: '1' }, { kind: 'file', path: 'p.json' }], frame: 4 });
  });

  it('opção com valor leva o argumento seguinte como está, mesmo começando com -', () => {
    expect(exportOf(['a.nfl', '--set', 'x=-1', '--export', '-saida.png']).output).toBe('-saida.png');
    expect(exportOf(['a.nfl', '--params', '-p.json', '--export', 'o.png']).sources).toEqual([{ kind: 'file', path: '-p.json' }]);
  });

  it('--params lê um objeto de textos e números e se mistura com --set na ordem', () => {
    const args = exportOf(['a.nfl', '--set', 'a=1', '--params', 'p.json', '--set', 'c=3', '--export', 'o.png']);
    const texts = new Map([['p.json', '\uFEFF{"a": "do arquivo", "b": 12.5, "c": "x", "d": "um\\ndois"}']]);
    expect(mergeParams(args.sources, texts)).toEqual({ ok: true, params: new Map([['a', 'do arquivo'], ['c', '3'], ['b', '12.5'], ['d', 'um\ndois']]) });
    expect(parseParamsJson('{"n": 7, "t": "ação"}', 'p.json')).toEqual({ ok: true, params: [['n', '7'], ['t', 'ação']] });
    expect(parseParamsJson('{}', 'p.json')).toEqual({ ok: true, params: [] });
    expect(mergeParams([{ kind: 'file', path: 'falta.json' }], new Map())).toMatchObject({ ok: false });
  });

  it('--params com JSON inválido, lista, objeto aninhado, null ou nome inválido é erro', () => {
    for (const text of ['{lixo', '', '[1,2]', 'null', '"texto"', '7', '{"a": {"b": 1}}', '{"a": null}', '{"a": true}', '{"a": [1]}', '{"1a": "x"}', '{"a b": "x"}', '{"": "x"}']) {
      const r = parseParamsJson(text, 'p.json');
      expect(r.ok, text).toBe(false);
      if (!r.ok) expect(r.message, text).toContain('p.json');
    }
    expect(mergeParams([{ kind: 'file', path: 'p.json' }], new Map([['p.json', '[1]']]))).toMatchObject({ ok: false });
  });

  it('o formato vem da extensão, sem diferença de maiúsculas', () => {
    for (const [file, format] of [['a.png', 'png'], ['a.PNG', 'png'], ['a.jpg', 'jpeg'], ['a.JPEG', 'jpeg'], ['a.gif', 'gif'], ['a.svg', 'svg'], ['a.pdf', 'pdf'], ['a.swf', 'swf'], ['a.mp4', 'mp4'], ['a.webm', 'webm'], ['a.html', 'html'], ['a.HTM', 'html'], ['a.dxf', 'dxf'], ['C:\\pasta.com.ponto\\a.Png', 'png'], ['dir.png/a.pdf', 'pdf']] as const) {
      expect(cliFormatOf(file), file).toBe(format);
      expect(exportOf(['d.nfl', '--export', file]).format).toBe(format);
    }
    expect(CLI_FORMATS.map((f) => f.format).sort()).toEqual(['dxf', 'gif', 'html', 'jpeg', 'mp4', 'pdf', 'png', 'svg', 'swf', 'webm']);
  });

  it('extensão desconhecida ou ausente é erro com a lista dos formatos', () => {
    for (const file of ['a.bmp', 'a', 'a.', '.png', 'dir.png/arquivo', 'a.png.txt']) {
      expect(cliFormatOf(file), file).toBeNull();
      const message = invalid(['d.nfl', '--export', file]);
      expect(message, file).toContain('.png');
      expect(message, file).toContain('.webm');
    }
  });

  it('--frame só com png, jpg, svg, pdf e dxf, inteiro a partir de 1', () => {
    for (const file of ['o.png', 'o.jpg', 'o.svg', 'o.pdf', 'o.dxf']) expect(exportOf(['d.nfl', '--export', file, '--frame', '3']).frame, file).toBe(3);
    expect(exportOf(['d.nfl', '--export', 'o.png']).frame).toBe(1);
    for (const file of ['o.gif', 'o.swf', 'o.mp4', 'o.webm', 'o.html']) expect(invalid(['d.nfl', '--export', file, '--frame', '2']), file).toMatch(/--frame only applies to/);
    for (const bad of ['0', '-1', '1.5', 'a', '', '01x', '99999999999999999999']) expect(invalid(['d.nfl', '--export', 'o.png', '--frame', bad]), bad).toMatch(/--frame needs a whole number from 1/);
    expect(invalid(['d.nfl', '--export', 'o.png', '--frame', '2', '--frame', '3'])).toMatch(/--frame was given more than once/);
  });

  it('--help e -h', () => {
    expect(parseCommandLine(['--help'])).toEqual({ kind: 'help' });
    expect(parseCommandLine(['-h'])).toEqual({ kind: 'help' });
    // ganha de tudo, inclusive de argumentos com erro
    expect(parseCommandLine(['a.nfl', 'b.nfl', '--frame', 'x', '--desconhecida', '--help'])).toEqual({ kind: 'help' });
    const help = cliHelpText();
    for (const part of ['flush', '--export', '--set', '--params', '--frame', '--help', '{{name}}', '.png', '.webm', '.html', 'Dynamic', 'Exit codes']) expect(help, part).toContain(part);
  });

  it('documento ausente, dois documentos, --export ausente ou repetido, opção sem valor e chave desconhecida são erro de uso', () => {
    expect(invalid(['--export', 'o.png'])).toMatch(/give the document/);
    expect(invalid(['a.nfl', 'b.nfl', '--export', 'o.png'])).toMatch(/only one document/);
    expect(invalid(['a.nfl', '--set', 'x=1'])).toMatch(/--export is required/);
    expect(invalid(['a.nfl', '--export', 'o.png', '--export', 'p.png'])).toMatch(/--export was given more than once/);
    for (const key of ['--export', '--set', '--params', '--frame']) expect(invalid(['a.nfl', key]), key).toBe(`${key} needs a value.`);
    expect(invalid(['a.nfl', '--export', 'o.png', '--desconhecida'])).toMatch(/unknown option "--desconhecida"/);
    expect(invalid(['a.nfl', '--export', 'o.png', '-x'])).toMatch(/unknown option "-x"/);
    expect(invalid(['a.nfl', '--export', 'o.png', '--sett', 'x=1'])).toMatch(/unknown option "--sett"/);
  });

  it('as chaves do Chromium passam', () => {
    expect(CHROMIUM_SWITCHES.length).toBeGreaterThan(5);
    const args = exportOf(['a.nfl', '--no-sandbox', '--ozone-platform=x11', '--disable-gpu', '--enable-features=Foo,Bar', '--set', 'x=1', '--export', 'o.png']);
    expect(args.input).toBe('a.nfl');
    expect(args.sources).toHaveLength(1);
    // a chave só passa inteira ou com =valor: um nome parecido não vale
    expect(invalid(['a.nfl', '--export', 'o.png', '--no-sandboxx'])).toMatch(/unknown option/);
  });

  it('mensagens de uso e de arquivo que falta', () => {
    expect(cliUsageError('boom')).toBe('Error: boom\nRun flush --help to see the options.');
    expect(cliMissingInputText('x.nfl')).toBe('Error: cannot open "x.nfl": the file does not exist.');
  });

  it('códigos de saída 0, 1 e 2', () => {
    expect(CLI_EXIT).toEqual({ written: 0, failed: 1, usage: 2 });
  });
});
