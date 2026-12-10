// O plano da barra do Publish e a ordem das gravações (.swf antes do .html, o Yes de cada fase). Sem disco nem Worker: as dependências entram por parâmetro.
import { describe, expect, it } from 'vitest';
import { publishPlan, runPublish, type PublishDeps } from './publishRun';

const SWF = 'C:\out\a.swf';
const HTML = 'C:\out\a.html';
const BYTES = new Uint8Array([1, 2, 3]);

/** Dependências falsas: `answers` dá o que cada settle() devolve, na ordem; `swf` o que o Worker devolve. */
function depsOf(over: Partial<PublishDeps> = {}, answers: ('go' | 'stop')[] = []) {
  const log: string[] = [];
  let n = 0;
  const deps: PublishDeps = {
    swf: async (progress) => {
      log.push('swf');
      progress(1);
      progress(5);
      return BYTES;
    },
    write: async (path, data) => {
      log.push(`write:${path}:${typeof data === 'string' ? data : data.length}`);
    },
    html: () => '<html/>',
    settle: async () => {
      const answer = answers[n++] ?? 'go';
      log.push(`settle:${answer}`);
      return answer;
    },
    progress: (done, total) => log.push(`progress:${done}/${total}`),
    ...over,
  };
  return { deps, log };
}

describe('publishPlan', () => {
  it('publishPlan: o .swf primeiro e o .html depois, partes iguais da barra; só HTML, total 1; nada marcado, vazio', () => {
    // Os dois formatos: 0 a 125 e 125 a 250 de 250 no original, aqui em passos do SWF.
    expect(publishPlan({ swf: SWF, html: HTML }, 40)).toEqual({
      steps: [
        { format: 'swf', path: SWF, from: 0, to: 40 },
        { format: 'html', path: HTML, from: 40, to: 80 },
      ],
      total: 80,
    });
    // Só o .swf: a barra inteira é dele.
    expect(publishPlan({ swf: SWF, html: null }, 40)).toEqual({ steps: [{ format: 'swf', path: SWF, from: 0, to: 40 }], total: 40 });
    // Só o .html: um passo.
    expect(publishPlan({ swf: null, html: HTML }, 40)).toEqual({ steps: [{ format: 'html', path: HTML, from: 0, to: 1 }], total: 1 });
    // Nada marcado.
    expect(publishPlan({ swf: null, html: null }, 40)).toEqual({ steps: [], total: 0 });
  });

  it('as duas partes têm o mesmo tamanho, qualquer que seja o filme', () => {
    for (const n of [3, 13, 241, 1200]) {
      const { steps } = publishPlan({ swf: SWF, html: HTML }, n);
      expect(steps[0]!.to - steps[0]!.from).toBe(steps[1]!.to - steps[1]!.from);
    }
  });
});

describe('runPublish', () => {
  it('runPublish: sem Cancel grava o .swf e depois o .html; Yes durante o .swf não grava nada; Yes depois do .swf gravado não grava o .html', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    expect(await runPublish(plan, depsOf().deps)).toEqual([SWF, HTML]);
    expect(await runPublish(plan, depsOf({ swf: async () => null }).deps)).toEqual([]);
    expect(await runPublish(plan, depsOf({}, ['go', 'go', 'stop']).deps)).toEqual([SWF]);
  });

  it('runPublish: sem Cancel grava o .swf e depois o .html (a ordem de tudo)', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    const { deps, log } = depsOf();
    expect(await runPublish(plan, deps)).toEqual([SWF, HTML]);
    expect(log).toEqual([
      'settle:go',
      'swf',
      'progress:1/10',
      'progress:5/10',
      'settle:go',
      `write:${SWF}:3`,
      'progress:5/10',
      'settle:go',
      `write:${HTML}:<html/>`,
      'progress:10/10',
    ]);
  });

  it('runPublish: Yes durante o .swf não grava nada (o Worker devolve null; o .html antigo fica)', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    const { deps, log } = depsOf({ swf: async () => null });
    expect(await runPublish(plan, deps)).toEqual([]);
    expect(log.some((l) => l.startsWith('write:'))).toBe(false);
  });

  it('runPublish: Yes com o .swf pronto e antes de gravá-lo (a pergunta aberta na hora) não grava o .swf nem o .html', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    // 1º settle go (antes do .swf), 2º stop (depois do .swf pronto).
    const { deps, log } = depsOf({}, ['go', 'stop']);
    expect(await runPublish(plan, deps)).toEqual([]);
    expect(log.some((l) => l.startsWith('write:'))).toBe(false);
  });

  it('runPublish: Yes depois do .swf gravado não grava o .html (o .swf novo e o .html antigo)', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    // settle antes do .swf: go; depois do .swf: go; antes do .html: stop.
    const { deps, log } = depsOf({}, ['go', 'go', 'stop']);
    expect(await runPublish(plan, deps)).toEqual([SWF]);
    expect(log.filter((l) => l.startsWith('write:'))).toEqual([`write:${SWF}:3`]);
  });

  it('um Yes antes de tudo não pede o .swf', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    const { deps, log } = depsOf({}, ['stop']);
    expect(await runPublish(plan, deps)).toEqual([]);
    expect(log).toEqual(['settle:stop']);
  });

  it('só o .html: grava e leva a barra a 1 de 1', async () => {
    const plan = publishPlan({ swf: null, html: HTML }, 5);
    const { deps, log } = depsOf();
    expect(await runPublish(plan, deps)).toEqual([HTML]);
    expect(log).toEqual(['settle:go', `write:${HTML}:<html/>`, 'progress:1/1']);
  });

  it('plano vazio: nada a gravar', async () => {
    const { deps, log } = depsOf();
    expect(await runPublish(publishPlan({ swf: null, html: null }, 5), deps)).toEqual([]);
    expect(log).toEqual([]);
  });

  it('um write que falha rejeita e o que já foi gravado fica', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    const written: string[] = [];
    const deps = depsOf({
      write: async (path) => {
        if (path === HTML) throw new Error('disco cheio');
        written.push(path);
      },
    }).deps;
    await expect(runPublish(plan, deps)).rejects.toThrow('disco cheio');
    expect(written).toEqual([SWF]);
  });

  it('o .html só é pedido depois de o .swf estar gravado', async () => {
    const plan = publishPlan({ swf: SWF, html: HTML }, 5);
    const { deps, log } = depsOf();
    await runPublish(plan, deps);
    expect(log.findIndex((l) => l === `write:${HTML}:<html/>`)).toBeGreaterThan(log.findIndex((l) => l === `write:${SWF}:3`));
  });
});
