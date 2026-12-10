// A assinatura do gravador no fim do Contents (u16 5 + "Flush") e a leitura: só ela marca o .fla como gravado por este programa.
import { describe, expect, it } from 'vitest';
import { createDocument } from '../../document';
import { readCfb } from '../cfb';
import { writtenBySelf } from '../contents';
import { importFla } from '../import';
import { readFlaTree } from '../tree';
import { FLA_FILE_END } from './flaTemplates';
import { writeFla } from './writeFla';

const ascii = (s: string): number[] => Array.from(s, (c) => c.charCodeAt(0));
const withTail = (...tail: number[]): Uint8Array => new Uint8Array([...Array.from({ length: 200 }, (_, i) => i % 251), ...tail, ...FLA_FILE_END]);

function contentsOf(fla: Uint8Array): Uint8Array {
  return readCfb(fla).read('Contents');
}

describe('assinatura do .fla', () => {
  it('o .fla gravado termina com u16 5 + Flush; writtenBySelf só reconhece essa assinatura perto do fim', () => {
    const fla = writeFla(createDocument('a.nfl'));
    const contents = contentsOf(fla);
    const tail = Array.from(contents.subarray(contents.length - FLA_FILE_END.length - 7));
    expect(tail).toEqual([5, 0, ...ascii('Flush'), ...Array.from(FLA_FILE_END)]);
    expect(writtenBySelf(contents)).toBe(true);

    // tails sintéticos
    expect(writtenBySelf(withTail(5, 0, ...ascii('Flush')))).toBe(true);
    const original = 'Saved by Other Writer Windows 10.0 build 566 timecount = 1234567890';
    expect(writtenBySelf(withTail(original.length, 0, ...ascii(original), 0))).toBe(false);
    expect(writtenBySelf(withTail(8, 0, ...ascii('Otherapp')))).toBe(false);
    expect(writtenBySelf(withTail(5, 0, ...ascii('Other')))).toBe(false);
    expect(writtenBySelf(new Uint8Array(0))).toBe(false);
    // a assinatura longe do fim (mais de 40 bytes) não vale
    expect(writtenBySelf(new Uint8Array([5, 0, ...ascii('Flush'), ...Array.from({ length: 100 }, () => 1)]))).toBe(false);

    const tree = readFlaTree(fla);
    expect(tree.ok && tree.tree.writtenBy).toBe('self');
    expect(importFla(fla, 'a.fla').ok).toBe(true);
  });
});
