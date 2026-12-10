import { describe, expect, it } from 'vitest';
import { createDocument } from './document';
import {
  confirmFileInfo,
  EMPTY_FILE_INFO,
  fileInfoFromXmp,
  fileInfoToJson,
  keepFileInfo,
  openFileInfoDialog,
  parseKeywords,
  readFileInfo,
  setFileInfo,
  swfXmp,
  SWF_XMP,
  type FileInfo,
} from './fileInfo';
import { parseDocument, serializeDocument } from './nfl';
import { buildSwfMovie } from './swfMovie';
import { SWF_XMP as WRITER_XMP } from './swfWriter';

const full: FileInfo = {
  title: 'Título & "um" <dois>',
  author: 'José',
  authorTitle: 'Cargo',
  description: 'linha 1\nlinha 2\tcom tab',
  rating: 4,
  descriptionWriter: 'Escritor',
  keywords: ['um', 'dois'],
  copyrightStatus: 'copyrighted',
  copyrightNotice: '© 2026',
  copyrightUrl: 'http://example.com/?a=1&b=2',
};

describe('File Info', () => {
  it('setFileInfo/keepFileInfo: igual devolve o mesmo documento, vazio tira a chave, o Desfazer não tira', () => {
    const doc = createDocument('t');
    expect(setFileInfo(doc, EMPTY_FILE_INFO)).toBe(doc);
    const set = setFileInfo(doc, full);
    expect(set.fileInfo).toEqual(full);
    expect(setFileInfo(set, { ...full })).toBe(set);
    expect('fileInfo' in setFileInfo(set, EMPTY_FILE_INFO)).toBe(false);
    expect(keepFileInfo(set, doc).fileInfo).toEqual(full);
    expect(keepFileInfo(doc, set).fileInfo).toBeUndefined();
  });

  it('readFileInfo: tipos inválidos dão erro com o campo', () => {
    expect(readFileInfo(undefined)).toBe(EMPTY_FILE_INFO);
    expect(readFileInfo({})).toBe(EMPTY_FILE_INFO);
    expect(readFileInfo({ title: 3 })).toEqual({ error: expect.stringContaining('fileInfo.title') });
    expect(readFileInfo({ rating: 6 })).toEqual({ error: expect.stringContaining('fileInfo.rating') });
    expect(readFileInfo({ keywords: 'a' })).toEqual({ error: expect.stringContaining('fileInfo.keywords') });
    expect(readFileInfo({ copyrightStatus: 'x' })).toEqual({ error: expect.stringContaining('fileInfo.copyrightStatus') });
    expect(readFileInfo([])).toEqual({ error: expect.any(String) });
  });

  it('texto com acentos, &, <, >, aspas e quebra de linha volta igual do .nfl', () => {
    const doc = setFileInfo(createDocument('t'), full);
    const r = parseDocument(serializeDocument(doc), 't');
    expect(r.ok && r.doc.fileInfo).toEqual(full);
    expect(readFileInfo(fileInfoToJson(full))).toEqual(full);
    expect(serializeDocument(createDocument('t'))).not.toContain('fileInfo');
  });

  it('janela: Keywords por ; ou , sem espaços nas pontas e sem vazios', () => {
    expect(parseKeywords('um; dois, tres')).toEqual(['um', 'dois', 'tres']);
    expect(parseKeywords(' ;a,, b ; ')).toEqual(['a', 'b']);
    expect(confirmFileInfo({ ...openFileInfoDialog(full), keywordsText: 'x , y' }).keywords).toEqual(['x', 'y']);
    expect(openFileInfoDialog(full).keywordsText).toBe('um; dois');
  });

  it('swfXmp: sem File Info é SWF_XMP; com campos, uma linha, entidades e volta pelo fileInfoFromXmp', () => {
    expect(swfXmp(undefined)).toBe(SWF_XMP);
    expect(swfXmp(EMPTY_FILE_INFO)).toBe(SWF_XMP);
    expect(WRITER_XMP).toBe(SWF_XMP);
    const x = swfXmp(full);
    expect(x).not.toMatch(/\n|>\s+</);
    expect(x).toContain('Título &amp; "um" &lt;dois&gt;');
    expect(x).toContain('linha 1&#xA;linha 2&#x9;com tab');
    expect(x).toContain('<xmpRights:Marked>True</xmpRights:Marked>');
    expect(x).toContain('<xmp:Rating>4</xmp:Rating>');
    expect(x).toBe(swfXmp({ ...full }));
    expect(fileInfoFromXmp(x)).toEqual(full);
    expect(swfXmp({ ...EMPTY_FILE_INFO, rating: 0, author: 'a\u0001b' })).toContain('<rdf:li>ab</rdf:li>');
  });

  it('buildSwfMovie leva o fileInfo (Export Movie, Publish e Test Movie passam pelo mesmo swfParts)', () => {
    const doc = setFileInfo(createDocument('t'), full);
    const opts = { includeHiddenLayers: true, player: 10 } as const;
    expect(buildSwfMovie(doc, opts).fileInfo).toEqual(full);
    expect(buildSwfMovie(createDocument('t'), opts).fileInfo).toBeUndefined();
  });
});
