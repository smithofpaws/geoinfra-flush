import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { normalizeXflName, readXflZip, XFL_LIMITS, xflDocumentName, xflFolderPackage, xflWantsFile, type XflContainerProblem, type XflLimits } from './container';
import { buildZip, type ZipFixtureEntry, type ZipFixtureOptions } from './zipFixture';

const deflate = (d: Uint8Array): Uint8Array => new Uint8Array(deflateRawSync(d));
const zip = (entries: ZipFixtureEntry[], options: ZipFixtureOptions = {}): Uint8Array => buildZip(entries, { deflate, ...options });
const text = (b: Uint8Array | null): string | null => (b ? new TextDecoder().decode(b) : null);
const problemOf = (fn: () => unknown): XflContainerProblem | 'none' => {
  try {
    fn();
    return 'none';
  } catch (e) {
    return (e as { problem?: XflContainerProblem }).problem ?? 'none';
  }
};
const DOC = '<DOMDocument/>';

describe('contêiner zip', () => {
  it('lê entradas deflate e stored com CRC conferido', () => {
    const pkg = readXflZip(zip([{ name: 'DOMDocument.xml', data: DOC }, { name: 'LIBRARY/a.xml', data: '<a/>', method: 0 }]));
    expect(pkg.container).toBe('zip');
    expect(pkg.entries.map((e) => e.name)).toEqual(['DOMDocument.xml', 'LIBRARY/a.xml']);
    expect(text(pkg.file('DOMDocument.xml'))).toBe(DOC);
    expect(text(pkg.file('LIBRARY/a.xml'))).toBe('<a/>');
    expect(pkg.file('nao-existe')).toBeNull();
  });

  it('limites: entradas demais antes de ler registros', () => {
    // O registro de fim diz 9 entradas e o diretório é lixo: o teto vale antes de qualquer registro.
    const bytes = zip([{ name: 'a', data: 'x' }], { declaredCount: 9 });
    const limits: XflLimits = { ...XFL_LIMITS, maxEntries: 8 };
    expect(problemOf(() => readXflZip(bytes, limits))).toBe('too-many-entries');
    expect(problemOf(() => readXflZip(bytes))).toBe('cut');
  });

  it('soma e entrada acima do teto: too-big sem descompactar', () => {
    const bytes = zip([{ name: 'a', data: 'x', declaredSize: 600 }, { name: 'b', data: 'y', declaredSize: 600 }]);
    expect(problemOf(() => readXflZip(bytes, { ...XFL_LIMITS, maxTotalSize: 1000 }))).toBe('too-big');
    const one = readXflZip(zip([{ name: 'a', data: 'x', method: 0, declaredSize: 5000 }]), { ...XFL_LIMITS, maxEntrySize: 1000 });
    expect(problemOf(() => one.file('a'))).toBe('too-big');
  });

  it('razão acima de 1100: ratio', () => {
    const data = new Uint8Array(500_000);
    const pkg = readXflZip(zip([{ name: 'a', data, declaredCompressed: 100 }]));
    // O declarado (100 bytes para 500 000) é impossível em DEFLATE: recusa antes de abrir o fluxo.
    expect(problemOf(() => pkg.file('a'))).toBe('ratio');
  });

  it('saída maior que o declarado (bomba que mente o tamanho): too-big', () => {
    const big = new Uint8Array(5_000_000);
    const pkg = readXflZip(zip([{ name: 'a', data: big, declaredSize: 5000 }]));
    expect(problemOf(() => pkg.file('a'))).toBe('too-big');
    const short = readXflZip(zip([{ name: 'a', data: 'abc', declaredSize: 50 }]));
    expect(problemOf(() => short.file('a'))).toBe('inflate');
  });

  it('nome absoluto ou com ..: bad-path', () => {
    for (const name of ['/etc/x', '\\x', 'C:x', '//srv/x', '../x', 'a/../x', 'a\\..\\x']) expect(problemOf(() => readXflZip(zip([{ name, data: 'x' }]))), name).toBe('bad-path');
    expect(normalizeXflName('a..b/c')).toBe('a..b/c');
    expect(normalizeXflName('LIBRARY\\a.xml')).toBe('LIBRARY/a.xml');
  });

  it('diretório com tamanho declarado 54 bytes a mais e mimetype órfão no byte 0 (o defeito das três amostras): lê', () => {
    const orphan = zip([{ name: 'mimetype', data: 'application/x-xfl', method: 0 }]).subarray(0, 30 + 8 + 17);
    const pkg = readXflZip(zip([{ name: 'DOMDocument.xml', data: DOC }, { name: 'mimetype', data: 'application/x-xfl', method: 0 }], { prefix: orphan, directorySizeError: 54 }));
    expect(text(pkg.file('DOMDocument.xml'))).toBe(DOC);
    expect(pkg.entries).toHaveLength(2);
  });

  it('separador \\ vira /', () => {
    const pkg = readXflZip(zip([{ name: 'LIBRARY\\Símbolo 1.xml', data: '<s/>', utf8: true }]));
    expect(pkg.entries[0]!.name).toBe('LIBRARY/Símbolo 1.xml');
    expect(text(pkg.file('LIBRARY/Símbolo 1.xml'))).toBe('<s/>');
  });

  it('descritor de dados (bit 3): tamanhos do diretório', () => {
    const pkg = readXflZip(zip([{ name: 'DOMDocument.xml', data: DOC, dataDescriptor: true }]));
    expect(text(pkg.file('DOMDocument.xml'))).toBe(DOC);
  });

  it('mimetype no começo, no fim, ausente e com outro texto', () => {
    const doc: ZipFixtureEntry = { name: 'DOMDocument.xml', data: DOC };
    const variants: ZipFixtureEntry[][] = [
      [{ name: 'mimetype', data: 'application/x-xfl', method: 0 }, doc],
      [doc, { name: 'mimetype', data: 'application/x-xfl', method: 0 }],
      [doc],
      [{ name: 'mimetype', data: 'text/plain', method: 0 }, doc],
    ];
    for (const entries of variants) {
      const pkg = readXflZip(zip(entries));
      expect(xflDocumentName(pkg)).toBe('DOMDocument.xml');
      expect(text(pkg.file('DOMDocument.xml'))).toBe(DOC);
    }
  });

  it('entradas .xfl sobrando e nome com acento (UTF-8 e CP437)', () => {
    const latin = Uint8Array.from([...new TextEncoder().encode('LIBRARY/S'), 0xed, ...new TextEncoder().encode('mbolo.xml')]);
    const pkg = readXflZip(
      zip([
        { name: 'DOMDocument.xml', data: DOC },
        { name: 'Aula 06 - Estrutura.xfl', data: 'MOBILE', method: 0 },
        { name: 'LIBRARY/Símbolo 1.xml', data: '<s/>', utf8: true },
        { name: latin, data: '<t/>' },
        { name: 'LIBRARY/', data: '', method: 0 },
      ]),
    );
    expect(pkg.entries.map((e) => e.name)).toEqual(['DOMDocument.xml', 'Aula 06 - Estrutura.xfl', 'LIBRARY/Símbolo 1.xml', 'LIBRARY/Símbolo.xml']);
    expect(text(pkg.file('LIBRARY/Símbolo 1.xml'))).toBe('<s/>');
    expect(text(pkg.file('LIBRARY/Símbolo.xml'))).toBe('<t/>');
  });

  it('dois DOMDocument.xml: o primeiro', () => {
    const pkg = readXflZip(zip([{ name: 'x/DOMDocument.xml', data: 'sub' }, { name: 'domdocument.XML', data: 'primeiro' }, { name: 'DOMDocument.xml', data: 'segundo' }]));
    expect(xflDocumentName(pkg)).toBe('domdocument.XML');
    expect(zip([{ name: 'a/DOMDocument.xml', data: 'x' }]).length).toBeGreaterThan(0);
    expect(xflDocumentName(readXflZip(zip([{ name: 'a/DOMDocument.xml', data: 'x' }])))).toBeNull();
    expect(xflDocumentName(readXflZip(zip([])))).toBeNull();
  });

  it('CRC errado, criptografado, método 12, ZIP64', () => {
    expect(problemOf(() => readXflZip(zip([{ name: 'a', data: 'abc', declaredCrc: 1 }])).file('a'))).toBe('crc');
    expect(problemOf(() => readXflZip(zip([{ name: 'a', data: 'abc', flags: 1 }])).file('a'))).toBe('encrypted');
    expect(problemOf(() => readXflZip(zip([{ name: 'a', data: 'abc', method: 12 }])).file('a'))).toBe('method');
    const z = zip([{ name: 'a', data: 'abc' }]);
    const eocd = z.length - 22;
    const big = z.slice();
    big[eocd + 10] = 0xff;
    big[eocd + 11] = 0xff;
    expect(problemOf(() => readXflZip(big))).toBe('zip64');
  });

  it('sem registro de fim, cortado e cabeçalho local quebrado', () => {
    expect(problemOf(() => readXflZip(new Uint8Array(10)))).toBe('not-zip');
    expect(problemOf(() => readXflZip(new TextEncoder().encode('PK\u0003\u0004 não é zip')))).toBe('not-zip');
    const z = zip([{ name: 'a', data: 'abc' }, { name: 'b', data: 'def' }]);
    // O registro de fim aponta para depois do fim do arquivo (o corte já levou o diretório).
    const cut = z.slice();
    const eocd = cut.length - 22;
    const off = eocd - 70;
    cut[eocd + 16] = off & 255;
    cut[eocd + 17] = off >> 8;
    cut[eocd + 18] = 0xff;
    expect(problemOf(() => readXflZip(cut))).toBe('cut');
    const noSig = zip([{ name: 'a', data: 'abc' }]);
    noSig[0] = 0;
    expect(problemOf(() => readXflZip(noSig).file('a'))).toBe('bad-entry');
    const flip = zip([{ name: 'a', data: 'x'.repeat(100) }]);
    flip[32] = flip[32]! ^ 0xff;
    expect(['inflate', 'crc', 'too-big']).toContain(problemOf(() => readXflZip(flip).file('a')));
  });

  it('o comentário do zip não esconde o registro de fim', () => {
    const pkg = readXflZip(zip([{ name: 'DOMDocument.xml', data: DOC }], { comment: 'x'.repeat(1000) }));
    expect(text(pkg.file('DOMDocument.xml'))).toBe(DOC);
  });
});

describe('pasta XFL', () => {
  it('xflWantsFile pede o DOMDocument.xml da raiz, os .xml de LIBRARY/ e, bin/*.dat, PNG e JPEG de LIBRARY/ e PublishSettings.xml', () => {
    expect(xflWantsFile('DOMDocument.xml')).toBe(true);
    expect(xflWantsFile('domdocument.xml')).toBe(true);
    expect(xflWantsFile('LIBRARY/a.xml')).toBe(true);
    expect(xflWantsFile('library/Pasta A/b.XML')).toBe(true);
    expect(xflWantsFile('LIBRARY/a.png')).toBe(true);
    expect(xflWantsFile('LIBRARY/a.gif')).toBe(false);
    expect(xflWantsFile('bin/M 1 2.dat')).toBe(true);
    expect(xflWantsFile('PublishSettings.xml')).toBe(true);
    expect(xflWantsFile('sub/PublishSettings.xml')).toBe(false);
    expect(xflWantsFile('sub/LIBRARY/a.xml')).toBe(false);
    expect(xflWantsFile('sub/DOMDocument.xml')).toBe(false);
  });

  it('pacote da pasta: bytes só das entradas trazidas, nomes e limites', () => {
    const bytes = new TextEncoder().encode(DOC);
    const pkg = xflFolderPackage([
      { name: 'DOMDocument.xml', size: bytes.length, bytes },
      { name: 'LIBRARY\\a.xml', size: 4, bytes: null },
    ]);
    expect(pkg.container).toBe('folder');
    expect(pkg.entries.map((e) => e.name)).toEqual(['DOMDocument.xml', 'LIBRARY/a.xml']);
    expect(xflDocumentName(pkg)).toBe('DOMDocument.xml');
    expect(text(pkg.file('DOMDocument.xml'))).toBe(DOC);
    expect(pkg.file('LIBRARY/a.xml')).toBeNull();
    expect(problemOf(() => xflFolderPackage([{ name: '../x', size: 1, bytes: null }]))).toBe('bad-path');
    expect(problemOf(() => xflFolderPackage([{ name: 'a', size: 1, bytes: null }, { name: 'b', size: 1, bytes: null }], { ...XFL_LIMITS, maxEntries: 1 }))).toBe('too-many-entries');
    expect(problemOf(() => xflFolderPackage([{ name: 'a', size: 600, bytes: null }, { name: 'b', size: 600, bytes: null }], { ...XFL_LIMITS, maxTotalSize: 1000 }))).toBe('too-big');
    expect(problemOf(() => xflFolderPackage([{ name: 'a/b/c/d.xml', size: 1, bytes: null }], { ...XFL_LIMITS, maxFolderDepth: 2 }))).toBe('too-deep');
  });
});
