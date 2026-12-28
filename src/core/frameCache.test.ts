import { describe, expect, it } from 'vitest';
import {
  FRAME_CACHE_MAX,
  belowBuildAllowed,
  type BelowGate,
  FRAME_CACHE_MIN,
  ImageLru,
  MIB,
  PREFETCH_IDLE_MS,
  editingKey,
  frameCacheBudget,
  frameCacheKey,
  frameCacheable,
  frameViewKey,
  nextPrefetchFrame,
  objectId,
  prefetchAllowed,
  prefetchOrder,
  type EditKeyInput,
  type FrameKeyInput,
  type PrefetchGate,
} from './frameCache';

const doc = { nome: 'a' };
const base: FrameKeyInput = {
  owner: 1,
  doc,
  scene: -1,
  frame: 3,
  view: { cw: 1111, ch: 607, stageX: 10, stageY: 20, scale: 1, dpr: 1, pasteboard: true },
  onion: null,
  previewMode: 'ordinary',
  editing: null,
  extra: ['grid', 0, false, null],
};
const shape = {};
const elements = {};
const edit: EditKeyInput = { layer: 0, offset: [0, 0], isolated: false, registration: null, parts: [[{ shape, elements }], [], [], []] };

describe('objectId', () => {
  it('o mesmo objeto dá o mesmo número e objetos diferentes nunca repetem', () => {
    const a = {};
    const b = {};
    expect(objectId(a)).toBe(objectId(a));
    expect(objectId(a)).not.toBe(objectId(b));
  });
});

describe('frameCacheKey', () => {
  it('a mesma entrada dá a mesma chave e cada campo da chave dá outra (documento, cena, quadro, zoom, rolagem, tamanho da vista, escala de tela, Onion Skin, Preview Mode, edição no lugar, camada escondida, camada em Outline)', () => {
    const k = frameCacheKey(base);
    expect(frameCacheKey({ ...base })).toBe(k);
    const outros: FrameKeyInput[] = [
      { ...base, owner: 2 },
      { ...base, doc: { nome: 'a' } }, // camada escondida ou em Outline = outro documento (Layer.visible/outline)
      { ...base, scene: 0 },
      { ...base, frame: 4 },
      { ...base, view: { ...base.view, scale: 2 } },
      { ...base, view: { ...base.view, stageX: 11 } },
      { ...base, view: { ...base.view, stageY: 21 } },
      { ...base, view: { ...base.view, cw: 1112 } },
      { ...base, view: { ...base.view, ch: 608 } },
      { ...base, view: { ...base.view, dpr: 2 } },
      { ...base, view: { ...base.view, pasteboard: false } },
      { ...base, onion: { before: 2, after: 0 } },
      { ...base, previewMode: 'outlines' },
      { ...base, editing: edit },
      { ...base, extra: ['grid', 0, true, null] },
    ];
    const chaves = new Set([k, ...outros.map(frameCacheKey)]);
    expect(chaves.size).toBe(outros.length + 1);
  });

  it('o Onion Skin entra por valor', () => {
    expect(frameCacheKey({ ...base, onion: { a: 1 } })).toBe(frameCacheKey({ ...base, onion: { a: 1 } }));
    expect(frameCacheKey({ ...base, onion: { a: 1 } })).not.toBe(frameCacheKey({ ...base, onion: { a: 2 } }));
  });

  it('frameViewKey é a chave sem o quadro: igual para quadros diferentes, outra para vista diferente', () => {
    const { frame: _f, ...semQuadro } = base;
    const { frame: _g, ...outro } = { ...base, frame: 9 };
    expect(frameViewKey(semQuadro)).toBe(frameViewKey(outro));
    expect(frameViewKey({ ...semQuadro, view: { ...base.view, scale: 3 } })).not.toBe(frameViewKey(semQuadro));
    expect(frameCacheKey(base)).not.toBe(frameViewKey(semQuadro));
  });

  it('o documento desfeito (o mesmo objeto) dá a chave de antes e acha a imagem guardada; a edição no lugar refeita com as mesmas formas também', () => {
    const lru = new ImageLru<string>(10 * MIB, () => {});
    const antes = frameCacheKey({ ...base, editing: edit });
    lru.put(antes, 1, 100, 'img');
    const outroDoc = { nome: 'b' };
    expect(lru.has(frameCacheKey({ ...base, doc: outroDoc }))).toBe(false);
    const refeita: EditKeyInput = { ...edit, offset: [0, 0], parts: [[{ shape, elements }], [], [], []] };
    expect(lru.get(frameCacheKey({ ...base, editing: refeita }))).toBe('img');
    expect(lru.get(frameCacheKey({ ...base, editing: { ...refeita, parts: [[{ shape: {}, elements }], [], [], []] } }))).toBeUndefined();
  });

  it('editingKey separa o contorno, o recuo e a ordem das partes', () => {
    expect(editingKey(null)).not.toBe(editingKey(edit));
    expect(editingKey(edit)).toBe(editingKey({ ...edit }));
    expect(editingKey({ ...edit, parts: [[{ shape, elements, outline: '#f00' }], [], [], []] })).not.toBe(editingKey(edit));
    expect(editingKey({ ...edit, parts: [[], [{ shape, elements }], [], []] })).not.toBe(editingKey(edit));
    expect(editingKey({ ...edit, isolated: true })).not.toBe(editingKey(edit));
    expect(editingKey({ ...edit, registration: [1, 2] })).not.toBe(editingKey(edit));
  });
});

describe('frameCacheable', () => {
  it('ferramenta, Hide Edges e seleção não entram na chave; seleção, arraste, botão apertado, Edit Multiple Frames, texto em edição e guia arrastada deixam o quadro fora do cache (frameCacheable)', () => {
    const livre = { selection: false, drag: false, buttonPress: false, multiFrame: false, textSession: false, guideDrag: false };
    expect(frameCacheable(livre)).toBe(true);
    for (const campo of Object.keys(livre) as (keyof typeof livre)[]) expect(frameCacheable({ ...livre, [campo]: true })).toBe(false);
    //
    expect(Object.keys(base).sort()).toEqual(['doc', 'editing', 'extra', 'frame', 'onion', 'owner', 'previewMode', 'scene', 'view']);
  });
});

describe('frameCacheBudget', () => {
  it('1/8 da RAM entre 256 MiB e 1 GiB; sem RAM, 256 MiB', () => {
    const GIB = 1024 * MIB;
    expect(frameCacheBudget(8 * GIB)).toBe(GIB);
    expect(frameCacheBudget(23.9 * GIB)).toBe(FRAME_CACHE_MAX);
    expect(frameCacheBudget(4 * GIB)).toBe(512 * MIB);
    expect(frameCacheBudget(1 * GIB)).toBe(FRAME_CACHE_MIN);
    expect(frameCacheBudget(6 * GIB)).toBe(Math.floor((6 * GIB) / 8));
    expect(frameCacheBudget(null)).toBe(FRAME_CACHE_MIN);
    expect(frameCacheBudget(undefined)).toBe(FRAME_CACHE_MIN);
    expect(frameCacheBudget(NaN)).toBe(FRAME_CACHE_MIN);
    expect(frameCacheBudget(0)).toBe(FRAME_CACHE_MIN);
    expect(frameCacheBudget(-5)).toBe(FRAME_CACHE_MIN);
  });
});

describe('ImageLru', () => {
  it('passa do limite e sai o usado há mais tempo; get conta como uso; dropOwner solta só as do dono; release em cada saída', () => {
    const soltas: string[] = [];
    const lru = new ImageLru<string>(300, (_v, k) => soltas.push(k));
    expect(lru.put('a', 1, 100, 'A')).toBe(true);
    expect(lru.put('b', 1, 100, 'B')).toBe(true);
    expect(lru.put('c', 2, 100, 'C')).toBe(true);
    expect(lru.get('a')).toBe('A'); // a passa a ser a mais nova; b é a mais velha
    expect(lru.peek('b')).toBe('B'); // peek não conta
    expect(lru.put('d', 2, 100, 'D')).toBe(true);
    expect(soltas).toEqual(['b']);
    expect(lru.usedBytes).toBe(300);
    expect(lru.size).toBe(3);
    expect(lru.has('b')).toBe(false);
    expect(lru.owners()).toBe(2);
    lru.dropOwner(2);
    expect([...soltas].sort()).toEqual(['b', 'c', 'd']);
    expect(lru.size).toBe(1);
    expect(lru.owners()).toBe(1);
    lru.delete('a');
    expect(lru.size).toBe(0);
    expect(lru.usedBytes).toBe(0);
    lru.put('x', 1, 10, 'X');
    lru.clear();
    expect(lru.size).toBe(0);
    expect(soltas).toContain('x');
  });

  it('nunca passa do limite, nem por um instante depois de um put; maior que o limite não entra; chave existente é trocada', () => {
    const lru = new ImageLru<number>(250, () => {});
    expect(lru.put('grande', 1, 251, 0)).toBe(false);
    for (let i = 0; i < 20; i++) {
      lru.put('k' + i, 1, 70, i);
      expect(lru.usedBytes).toBeLessThanOrEqual(250);
    }
    expect(lru.size).toBe(3);
    lru.put('k19', 1, 100, 99);
    expect(lru.peek('k19')).toBe(99);
    expect(lru.usedBytes).toBeLessThanOrEqual(250);
  });

  it('com since só sai o que não foi usado na rodada; se não basta, recusa e nada sai', () => {
    const soltas: string[] = [];
    const lru = new ImageLru<string>(300, (_v, k) => soltas.push(k));
    lru.put('velha', 1, 100, 'V');
    const since = lru.now();
    lru.put('r1', 1, 100, 'R1', { since });
    lru.put('r2', 1, 100, 'R2', { since });
    // cheio: a próxima da rodada pode tirar só a velha
    expect(lru.put('r3', 1, 100, 'R3', { since })).toBe(true);
    expect(soltas).toEqual(['velha']);
    // agora só há imagens da rodada: recusa e nada sai
    expect(lru.put('r4', 1, 100, 'R4', { since })).toBe(false);
    expect(soltas).toEqual(['velha']);
    expect(lru.size).toBe(3);
    // sem since (o quadro mostrado) sempre entra
    expect(lru.put('mostrado', 1, 100, 'M')).toBe(true);
    expect(soltas).toEqual(['velha', 'r1']);
    // uma da rodada relida (get) deixa de poder sair
    const since2 = lru.now();
    for (const k of ['r2', 'r3', 'mostrado']) lru.get(k);
    expect(lru.put('r5', 1, 100, 'R5', { since: since2 })).toBe(false);
  });
});

describe('prefetch', () => {
  it('prefetchOrder em volta; nextPrefetchFrame pula o que está no cache e devolve null no fim', () => {
    expect(prefetchOrder(2, 5)).toEqual([3, 4, 0, 1]);
    expect(prefetchOrder(0, 3)).toEqual([1, 2]);
    expect(prefetchOrder(4, 5)).toEqual([0, 1, 2, 3]);
    expect(prefetchOrder(0, 1)).toEqual([]);
    expect(prefetchOrder(0, 0)).toEqual([]);
    const ordem = prefetchOrder(2, 5);
    expect(nextPrefetchFrame(ordem, (f) => f === 3 || f === 4)).toBe(0);
    expect(nextPrefetchFrame(ordem, () => false)).toBe(3);
    expect(nextPrefetchFrame(ordem, () => true)).toBeNull();
    expect(nextPrefetchFrame([], () => false)).toBeNull();
  });

  it('prefetchAllowed falso tocando, no gesto, com texto em edição e antes de 300 ms', () => {
    const ok: PrefetchGate = { now: 1000, lastActivity: 1000 - PREFETCH_IDLE_MS, playing: false, gesture: false, textSession: false, cacheOn: true, prefetchOn: true, cacheable: true, testMovie: false, exporting: false };
    expect(PREFETCH_IDLE_MS).toBe(300);
    expect(prefetchAllowed(ok)).toBe(true);
    expect(prefetchAllowed({ ...ok, lastActivity: ok.lastActivity + 1 })).toBe(false);
    for (const campo of ['playing', 'gesture', 'textSession'] as const) expect(prefetchAllowed({ ...ok, [campo]: true })).toBe(false);
    for (const campo of ['cacheOn', 'prefetchOn', 'cacheable'] as const) expect(prefetchAllowed({ ...ok, [campo]: false })).toBe(false);
  });

  it('prefetchAllowed falso com o Test Movie aberto (o player toca o filme) e com uma exportação em curso, mesmo parado há mais de 300 ms', () => {
    const ok: PrefetchGate = { now: 5000, lastActivity: 0, playing: false, gesture: false, textSession: false, cacheOn: true, prefetchOn: true, cacheable: true, testMovie: false, exporting: false };
    expect(prefetchAllowed(ok)).toBe(true);
    expect(prefetchAllowed({ ...ok, testMovie: true })).toBe(false);
    expect(prefetchAllowed({ ...ok, exporting: true })).toBe(false);
  });
});

describe('imagem de baixo', () => {
  it('ImageLru: imagem de baixo conta no mesmo limite e sai pelo LRU', () => {
    const soltas: string[] = [];
    const lru = new ImageLru<string>(300, (_v, k) => soltas.push(k));
    expect(lru.put('quadro', 1, 100, 'q', { kind: 'frame' })).toBe(true);
    expect(lru.put('baixo', 1, 150, 'b', { kind: 'below' })).toBe(true);
    expect(lru.usedBytes).toBe(250);
    // Entra outra: sai a menos usada (o quadro), a de baixo fica.
    expect(lru.put('outro', 1, 100, 'o')).toBe(true);
    expect(soltas).toEqual(['quadro']);
    expect(lru.has('baixo')).toBe(true);
    // Usar a de baixo a deixa por último na fila.
    lru.get('baixo');
    expect(lru.put('mais', 1, 100, 'm')).toBe(true);
    expect(soltas).toEqual(['quadro', 'outro']);
    lru.dropOwner(1);
    expect(lru.size).toBe(0);
  });

  it('belowBuildAllowed: 300 ms parado, sem reprodução, gesto, texto ou seleção, independe do cache', () => {
    const ok: BelowGate = { now: 1000, lastActivity: 1000 - PREFETCH_IDLE_MS, playing: false, gesture: false, textSession: false, stillOn: true, selection: false };
    expect(belowBuildAllowed(ok)).toBe(true);
    expect(belowBuildAllowed({ ...ok, lastActivity: ok.lastActivity + 1 })).toBe(false);
    for (const campo of ['playing', 'gesture', 'textSession', 'selection'] as const) expect(belowBuildAllowed({ ...ok, [campo]: true })).toBe(false);
    expect(belowBuildAllowed({ ...ok, stillOn: false })).toBe(false);
  });
});

describe('ImageLru com chaves seguras', () => {
  it('a chave segura não sai, entra mesmo acima do limite, e o trim volta para dentro dele', () => {
    const out: string[] = [];
    const keep = new Set(['a', 'b', 'c']);
    const lru = new ImageLru<number>(20, (_v, key) => void out.push(key), (key) => keep.has(key));
    expect(lru.put('x', 0, 10, 0)).toBe(true);
    expect(lru.put('a', 0, 10, 1)).toBe(true);
    expect(lru.put('b', 0, 10, 2)).toBe(true);
    expect(lru.put('c', 0, 30, 3)).toBe(true);
    expect(out).toEqual(['x']);
    expect(lru.usedBytes).toBe(50);
    expect(lru.put('y', 0, 10, 4)).toBe(false);
    expect(out).toEqual(['x']);
    keep.clear();
    lru.trim();
    expect(lru.usedBytes).toBeLessThanOrEqual(20);
    expect(out).toEqual(['x', 'a', 'b', 'c']);
  });
});
