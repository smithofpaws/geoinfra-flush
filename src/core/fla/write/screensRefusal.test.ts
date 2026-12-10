import { describe, expect, it } from 'vitest';
import { createDocument } from '../../document';
import { screensDocument } from '../../screensScenario';
import { FLA_SCREENS_REFUSAL, flaTreeFromDocument } from './fromDocument';
import { writeFla } from './writeFla';

describe('gravar .fla de telas', () => {
  it('documento de telas: flaTreeFromDocument recusa com FLA_SCREENS_REFUSAL', () => {
    const doc = screensDocument();
    expect(() => flaTreeFromDocument(doc)).toThrow(FLA_SCREENS_REFUSAL);
    expect(() => writeFla(doc)).toThrow(FLA_SCREENS_REFUSAL);
  });

  it('documento comum continua gravando', () => {
    expect(() => flaTreeFromDocument(createDocument('a.fla'))).not.toThrow();
  });
});
