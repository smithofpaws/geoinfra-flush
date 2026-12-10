import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as userData from './userData';
import { BATCH_USER_DATA_FOLDER, userDataDir } from './userData';

describe('a pasta da execução', () => {
  const env = { appData: join('C:', 'Roaming'), temp: join('C:', 'Temp') };
  it('userDataDir: FLUSH_USER_DATA manda, o lote usa <temp>/flush-batch e a partida normal <appData>/flush; o módulo só exporta userDataDir e BATCH_USER_DATA_FOLDER', () => {
    expect(userDataDir({ ...env, override: join('X', 'dados'), batch: false })).toBe(join('X', 'dados'));
    expect(userDataDir({ ...env, override: join('X', 'dados'), batch: true })).toBe(join('X', 'dados'));
    expect(userDataDir({ ...env, override: undefined, batch: true })).toBe(join('C:', 'Temp', BATCH_USER_DATA_FOLDER));
    expect(userDataDir({ ...env, override: '', batch: true })).toBe(join('C:', 'Temp', 'flush-batch'));
    expect(userDataDir({ ...env, override: undefined, batch: false })).toBe(join('C:', 'Roaming', 'flush'));
    expect(Object.keys(userData).sort()).toEqual(['BATCH_USER_DATA_FOLDER', 'userDataDir']);
  });
});
