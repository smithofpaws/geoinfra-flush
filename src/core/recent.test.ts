import { describe, expect, it } from 'vitest';
import { addRecent, parseRecent, RECENT_LIMIT, recentMenuLabels, removeRecent, serializeRecent } from './recent';

const names = (n: number) => Array.from({ length: n }, (_, i) => `/p/a${i + 1}.nfl`);

describe('Open Recent', () => {
  it('põe no topo, sem repetição', () => {
    expect(addRecent(['/p/a.nfl'], '/p/b.nfl', false)).toEqual(['/p/b.nfl', '/p/a.nfl']);
  });
  it('corta em 10', () => {
    expect(RECENT_LIMIT).toBe(10);
    let list: string[] = [];
    for (const p of names(12)) list = addRecent(list, p, false);
    expect(list).toHaveLength(10);
    expect(list[0]).toBe('/p/a12.nfl');
    expect(list.at(-1)).toBe('/p/a3.nfl');
  });
  it('repetido sobe para o topo', () => {
    expect(addRecent(['/p/a.nfl', '/p/b.nfl', '/p/c.nfl'], '/p/c.nfl', false)).toEqual(['/p/c.nfl', '/p/a.nfl', '/p/b.nfl']);
  });
  it('removeRecent tira o arquivo sumido', () => {
    expect(removeRecent(['/p/a.nfl', '/p/b.nfl'], '/p/a.nfl', false)).toEqual(['/p/b.nfl']);
  });
  it('não muta a lista recebida', () => {
    const list = Object.freeze(['/p/a.nfl']);
    expect(() => addRecent(list, '/p/b.nfl', false)).not.toThrow();
    expect(() => removeRecent(list, '/p/a.nfl', false)).not.toThrow();
  });
  it('ignoreCase compara C:\\A.nfl e c:/a.nfl como o mesmo no Windows', () => {
    expect(addRecent(['C:\\A.nfl', 'C:\\B.nfl'], 'c:/a.nfl', true)).toEqual(['c:/a.nfl', 'C:\\B.nfl']);
    expect(addRecent(['C:\\A.nfl'], 'c:/a.nfl', false)).toHaveLength(2);
    expect(removeRecent(['C:\\A.nfl'], 'c:/a.nfl', true)).toEqual([]);
  });
  it('rótulos "1 nome.nfl" sem a pasta', () => {
    expect(recentMenuLabels(['C:\\x y\\um.nfl', '/h/dois.nfl'])).toEqual(['1 um.nfl', '2 dois.nfl']);
  });
  it('serializeRecent/parseRecent ida e volta; texto inválido vira []', () => {
    const list = ['C:\\Pasta é\\a.nfl', '/h/b.nfl'];
    expect(parseRecent(serializeRecent(list))).toEqual(list);
    expect(parseRecent('não é json')).toEqual([]);
    expect(parseRecent('{"recent": 3}')).toEqual([]);
    expect(parseRecent('null')).toEqual([]);
    expect(parseRecent('{"recent": ["/a.nfl", 5, null, "/b.nfl"]}')).toEqual(['/a.nfl', '/b.nfl']);
    expect(parseRecent(JSON.stringify({ recent: names(15) }))).toHaveLength(10);
  });
});
