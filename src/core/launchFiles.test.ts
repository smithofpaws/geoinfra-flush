import { describe, expect, it } from 'vitest';
import { argumentPaths, openArgumentFiles, pathsToOpen, samePath, untitledCounterAfterStartupOpen, type ArgumentOpenIo, type OpenRequest } from './launchFiles';

/** E/S falsa: `existing` são os arquivos que existem, `open` os já abertos (id = posição); o log guarda o que foi chamado, na ordem. */
function fakeIo(opts: { open: string[]; existing: string[] }) {
  const log: string[] = [];
  const open = [...opts.open];
  let front: string | null = open.at(-1) ?? null;
  let counter = 1;
  const io: ArgumentOpenIo<string> = {
    openWith: (p) => {
      const at = open.indexOf(p);
      return at < 0 ? null : at;
    },
    activate: (id) => {
      log.push(`ativa ${open[id]}`);
      front = open[id]!;
    },
    load: async (p) => {
      log.push(`load ${p}`);
      if (!opts.existing.includes(p)) {
        log.push(`aviso ${p}`);
        return null;
      }
      return `doc:${p}`;
    },
    show: async (_d, p) => {
      log.push(`show ${p}`);
      open.push(p);
      front = p;
    },
    releaseStartupUntitled: () => {
      counter = untitledCounterAfterStartupOpen(counter);
    },
  };
  return { io, log, front: () => front, open: () => open, counter: () => counter };
}

describe('argumentPaths', () => {
  it('argumentPaths pula o executável, o app do npm start e as chaves', () => {
    expect(argumentPaths(['C:\\Flush.exe', 'a b.nfl', '--flag', 'ação.nfl'], 1)).toEqual(['a b.nfl', 'ação.nfl']);
    expect(argumentPaths(['electron.exe', '.', 'x.nfl'], 2)).toEqual(['x.nfl']);
    expect(argumentPaths(['Flush.exe'], 1)).toEqual([]);
  });
});

describe('pathsToOpen', () => {
  it('pathsToOpen: na partida só o primeiro, com o programa aberto todos', () => {
    const paths = ['a.nfl', 'b.nfl'];
    expect(pathsToOpen({ paths, startup: true })).toEqual(['a.nfl']);
    expect(pathsToOpen({ paths, startup: false })).toEqual(['a.nfl', 'b.nfl']);
    expect(pathsToOpen({ paths: [], startup: true })).toEqual([]);
  });
});

describe('samePath', () => {
  it('samePath ignora maiúsculas e a barra no Windows e não no Linux', () => {
    expect(samePath('C:/Dir/A.nfl', 'c:\\dir\\a.nfl', true)).toBe(true);
    expect(samePath('/data/a.nfl', '/data/A.nfl', false)).toBe(false);
    expect(samePath('/data/a.nfl', '/data/a.nfl', false)).toBe(true);
    expect(samePath('a.nfl', null, true)).toBe(false);
  });
});

describe('openArgumentFiles', () => {
  const running = (...paths: string[]): OpenRequest => ({ paths, startup: false });
  it('já aberto vira o da frente sem ler nem perguntar', async () => {
    const f = fakeIo({ open: ['/a', '/b'], existing: ['/a', '/b'] });
    await openArgumentFiles(running('/a'), f.io);
    expect(f.log).toEqual(['ativa /a']);
    expect(f.front()).toBe('/a');
    expect(f.open()).toEqual(['/a', '/b']);
  });
  it('abre em aba nova sem perguntar (vários ficam na ordem e o último na frente)', async () => {
    const f = fakeIo({ open: ['/x'], existing: ['/a', '/b'] });
    await openArgumentFiles(running('/a', '/b'), f.io);
    expect(f.log).toEqual(['load /a', 'show /a', 'load /b', 'show /b']);
    expect(f.open()).toEqual(['/x', '/a', '/b']);
    expect(f.front()).toBe('/b');
  });
  it('arquivo que não existe avisa e segue com os outros', async () => {
    const f = fakeIo({ open: ['/x'], existing: ['/b'] });
    await openArgumentFiles(running('/falta', '/b'), f.io);
    expect(f.log).toEqual(['load /falta', 'aviso /falta', 'load /b', 'show /b']);
    const g = fakeIo({ open: ['/x'], existing: [] });
    await openArgumentFiles(running('/falta'), g.io);
    expect(g.front()).toBe('/x');
  });
  it('na partida o Untitled-1 intocado sai (só o primeiro caminho abre)', async () => {
    const f = fakeIo({ open: [], existing: ['/a', '/b'] });
    await openArgumentFiles({ paths: ['/a', '/b'], startup: true }, f.io);
    expect(f.log).toEqual(['load /a', 'show /a']);
    expect(f.counter()).toBe(0);
  });
});

describe('untitledCounterAfterStartupOpen', () => {
  it('untitledCounterAfterStartupOpen: só o 1 da partida volta a 0', () => {
    expect(untitledCounterAfterStartupOpen(1)).toBe(0);
    expect(untitledCounterAfterStartupOpen(3)).toBe(3);
  });
});
