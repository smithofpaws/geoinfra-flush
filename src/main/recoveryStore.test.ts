import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseRecoveryMeta, recoveryKey, recoverySessionId, serializeRecoveryMeta } from '../core/autoRecovery';
import { writeAtomic } from './atomicWrite';
import { createRecoveryStore } from './recoveryStore';

let root = '';
let dir = '';
let userFiles = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'flush-recovery-'));
  dir = join(root, 'userData', 'recovery');
  userFiles = join(root, 'aulas');
  mkdirSync(userFiles, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const SESSION = recoverySessionId(1_700_000_000_000, 0.25);
const OTHER = recoverySessionId(1_600_000_000_000, 0.75);
const names = (): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);
const store = (over: Partial<Parameters<typeof createRecoveryStore>[0]> = {}) => createRecoveryStore({ dir, session: SESSION, now: () => 1_700_000_123_456, ...over });
const req = (docId: number, text = `texto ${docId}`, over: Record<string, unknown> = {}) => ({ docId, text, originalPath: null, name: `Untitled-${docId}`, ...over });

/** Uma cópia de outra sessão (uma queda) posta no disco como o store a deixaria. */
function seed(session: string, docId: number, over: { nfl?: string | null; json?: string | null; originalPath?: string | null; originalMtime?: number | null } = {}): string {
  mkdirSync(dir, { recursive: true });
  const key = recoveryKey(session, docId);
  if (over.nfl !== null) writeFileSync(join(dir, `${key}.nfl`), over.nfl ?? 'nfl-antigo');
  if (over.json !== null) {
    writeFileSync(join(dir, `${key}.json`), over.json ?? serializeRecoveryMeta({ originalPath: over.originalPath ?? null, name: `Antigo-${docId}`, copiedAt: 42, originalMtime: over.originalMtime ?? null }));
  }
  return key;
}

describe('recoveryStore: gravar', () => {
  it('write grava <key>.nfl e <key>.json só em recovery, por writeAtomic, com copiedAt e o mtime do original; o original fica com os mesmos bytes e mtime', async () => {
    const original = join(userFiles, 'Aula 02.nfl');
    writeFileSync(original, 'conteudo do arquivo');
    utimesSync(original, new Date(1_650_000_000_000), new Date(1_650_000_000_000));
    const before = { bytes: readFileSync(original, 'utf8'), mtime: statSync(original).mtimeMs };
    const calls: string[] = [];
    const s = store({ write: (p, d) => (calls.push(p), writeAtomic(p, d)) });
    const r = await s.write(req(4, 'o documento inteiro', { originalPath: original, name: 'Aula 02.nfl' }));
    const key = recoveryKey(SESSION, 4);
    expect(r).toEqual({ ok: true, key });
    expect(names()).toEqual([`${key}.json`, `${key}.nfl`]);
    expect(calls).toEqual([join(dir, `${key}.nfl`), join(dir, `${key}.json`)]);
    expect(readFileSync(join(dir, `${key}.nfl`), 'utf8')).toBe('o documento inteiro');
    const meta = parseRecoveryMeta(readFileSync(join(dir, `${key}.json`), 'utf8'));
    expect(meta).toEqual({ ok: true, meta: { originalPath: original, name: 'Aula 02.nfl', copiedAt: 1_700_000_123_456, originalMtime: Math.trunc(before.mtime) } });
    expect(readFileSync(original, 'utf8')).toBe(before.bytes);
    expect(statSync(original).mtimeMs).toBe(before.mtime);
    expect(readdirSync(userFiles)).toEqual(['Aula 02.nfl']);
    // Untitled: sem caminho e sem mtime; original que não existe: mtime null
    await s.write(req(5));
    expect(parseRecoveryMeta(readFileSync(join(dir, `${recoveryKey(SESSION, 5)}.json`), 'utf8'))).toMatchObject({ ok: true, meta: { originalPath: null, originalMtime: null } });
    await s.write(req(6, 'x', { originalPath: join(userFiles, 'sumiu.nfl') }));
    expect(parseRecoveryMeta(readFileSync(join(dir, `${recoveryKey(SESSION, 6)}.json`), 'utf8'))).toMatchObject({ ok: true, meta: { originalMtime: null } });
    expect(readdirSync(userFiles)).toEqual(['Aula 02.nfl']);
    // regravar o mesmo documento substitui o par (mesma chave)
    await s.write(req(4, 'segunda'));
    expect(readFileSync(join(dir, `${key}.nfl`), 'utf8')).toBe('segunda');
  });

  it('write recusa chave de replaces fora do padrão e queda no meio deixa a cópia anterior inteira (falha injetada no segundo arquivo)', async () => {
    const outside = join(root, 'fora.nfl');
    writeFileSync(outside, 'nao mexa');
    const bad = seed(OTHER, 1);
    const s = store();
    // replaces estranho (caminho, outro padrão) nunca apaga nada fora do par certo
    for (const replaces of ['../fora', outside, 'abc']) {
      expect((await s.write(req(1, 'a', { replaces }))).ok).toBe(true);
    }
    expect(readFileSync(outside, 'utf8')).toBe('nao mexa');
    expect(names()).toContain(`${bad}.nfl`);
    // replaces da própria sessão também não apaga
    const own = recoveryKey(SESSION, 1);
    await s.write(req(2, 'b', { replaces: own }));
    expect(names()).toContain(`${own}.nfl`);
    // replaces válido de outra sessão: apaga o par antigo depois de gravar o novo
    const ok = await s.write(req(3, 'c', { replaces: bad }));
    expect(ok.ok).toBe(true);
    expect(names()).not.toContain(`${bad}.nfl`);
    expect(names()).not.toContain(`${bad}.json`);

    // queda no meio: o primeiro arquivo (a cópia anterior) já estava inteiro, o segundo falha; nada ilegível fica
    let n = 0;
    const flaky = store({ write: (p, d) => (++n === 2 ? Promise.reject(new Error('disco cheio')) : writeAtomic(p, d)) });
    await flaky.write(req(7, 'v1'));
    n = 0;
    const failed = await flaky.write(req(7, 'v2'));
    expect(failed).toEqual({ ok: false, message: 'disco cheio' });
    const key7 = recoveryKey(SESSION, 7);
    expect(readFileSync(join(dir, `${key7}.nfl`), 'utf8')).toBe('v2');
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    // erro de disco não lança nem trava a fila: a gravação seguinte funciona
    n = 99;
    expect((await flaky.write(req(7, 'v3'))).ok).toBe(true);
    expect(readFileSync(join(dir, `${key7}.nfl`), 'utf8')).toBe('v3');
  });

  it('uma gravação por chave por vez, na ordem; remove espera a gravação em andamento', async () => {
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let first = true;
    const s = store({
      write: async (p, d) => {
        order.push(`inicio ${d}`);
        if (first) {
          first = false;
          await gate;
        }
        await writeAtomic(p, d);
        order.push(`fim ${d}`);
      },
    });
    const a = s.write(req(1, 'A'));
    const b = s.write(req(1, 'B'));
    const rm = s.remove(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(order).toEqual(['inicio A']);
    release();
    await Promise.all([a, b, rm]);
    expect(order.slice(0, 2)).toEqual(['inicio A', 'fim A']);
    expect(order.indexOf('inicio B')).toBeGreaterThan(order.indexOf('fim A'));
    expect(names()).toEqual([]); // o remove veio depois das duas gravações
  });
});

describe('recoveryStore: apagar e sair', () => {
  it('endSessionSync apaga as cópias desta sessão, guarda as de outras e recusa gravação nova; a gravação em andamento apaga o que gravou', async () => {
    const other = seed(OTHER, 1);
    const s = store();
    await s.write(req(1));
    await s.write(req(2));
    expect(names()).toHaveLength(2 + 4);
    // uma gravação em andamento quando a saída acontece
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let held = true;
    const slow = store({
      session: SESSION,
      write: async (p, d) => {
        if (held) {
          held = false;
          await gate;
        }
        await writeAtomic(p, d);
      },
    });
    const pending = slow.write(req(3, 'tarde'));
    s.endSessionSync();
    expect(names().filter((n) => n.includes(SESSION))).toEqual([]);
    expect(names()).toEqual([`${other}.json`, `${other}.nfl`]);
    slow.endSessionSync();
    release();
    expect(await pending).toMatchObject({ ok: false });
    expect(names().filter((n) => n.includes(SESSION))).toEqual([]);
    // depois da saída não grava mais
    expect(await s.write(req(9))).toMatchObject({ ok: false });
    expect(names()).toEqual([`${other}.json`, `${other}.nfl`]);
  });

  it('remove apaga só o par do documento e ignora o que não existe', async () => {
    const s = store();
    await s.write(req(1));
    await s.write(req(2));
    await s.remove(1);
    await s.remove(77);
    expect(names()).toEqual([`${recoveryKey(SESSION, 2)}.json`, `${recoveryKey(SESSION, 2)}.nfl`]);
  });

  it('endSessionSync sem a pasta não lança', () => {
    expect(() => store().endSessionSync()).not.toThrow();
  });
});

describe('recoveryStore: a janela', () => {
  it('list devolve só as cópias de outras sessões e apaga os temporários largados; discard apaga os pares e não toca na sessão de agora', async () => {
    const original = join(userFiles, 'a.nfl');
    writeFileSync(original, 'a');
    utimesSync(original, new Date(1_650_000_000_000), new Date(1_650_000_000_000));
    const k1 = seed(OTHER, 1, { originalPath: original, originalMtime: 7 });
    const k2 = seed(OTHER, 2, { json: null });
    const k3 = seed(OTHER, 3, { nfl: null });
    writeFileSync(join(dir, 'leia-me.txt'), 'ignorado');
    writeFileSync(join(dir, 'Aula.nfl'), 'ignorado');
    writeFileSync(join(dir, `.${k1}.nfl.0a1b2c3d.tmp`), 'meio');
    const s = store();
    await s.write(req(1, 'agora'));
    const own = recoveryKey(SESSION, 1);
    writeFileSync(join(dir, `.${own}.nfl.ffffffff.tmp`), 'gravacao em andamento');
    const listing = await s.list();
    expect(listing.map((l) => l.key)).toEqual([k1, k2, k3]);
    expect(listing[0]).toMatchObject({ key: k1, nflText: 'nfl-antigo', originalMtimeNow: 1_650_000_000_000 });
    expect(parseRecoveryMeta(listing[0]!.metaText!)).toMatchObject({ ok: true, meta: { originalPath: original } });
    expect(listing[0]!.nflMtime).toBeGreaterThan(0);
    expect(listing[1]).toMatchObject({ key: k2, metaText: null, nflText: 'nfl-antigo', originalMtimeNow: null });
    expect(listing[2]).toMatchObject({ key: k3, nflText: null, nflMtime: null });
    expect(names()).not.toContain(`.${k1}.nfl.0a1b2c3d.tmp`);
    expect(names()).toContain(`.${own}.nfl.ffffffff.tmp`);
    expect(names()).toContain('leia-me.txt');
    await s.discard([k1, k3, own, '../fora', 'nada']);
    expect(names()).toEqual(expect.arrayContaining([`${own}.nfl`, `${own}.json`, `${k2}.nfl`, 'Aula.nfl']));
    expect(names().filter((n) => n.includes(k1) || n.includes(k3))).toEqual([]);
    expect((await s.list()).map((l) => l.key)).toEqual([k2]);
    await s.discard([k2]);
    expect(await s.list()).toEqual([]);
    expect(readFileSync(original, 'utf8')).toBe('a');
  });

  it('list sem a pasta devolve lista vazia', async () => {
    expect(await store().list()).toEqual([]);
  });
});
