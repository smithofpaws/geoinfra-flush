// O atualizador com portas falsas: rede com respostas combinadas, disco na memória, temporizador e processos anotados.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FACTORY_EXTRA_PREFS } from '../core/extraOptions';
import { buildUpdateManifest, packageFileName, updateManifestName } from '../core/packaging';
import type { PackageArch, PackagePlatform } from '../core/packaging';
import { FACTORY_PREFERENCES, serializePreferences } from '../core/preferences';
import { UPDATE_TIMING, expectedAssetUrl, latestReleaseUrl, releasePageUrl, serializeUpdateState } from '../core/update';
import type { UpdateEndpoint, UpdateMode, UpdateNotice } from '../core/update';
import { linuxTarget, parseSwapResult, stagedMarker, windowsTarget } from '../core/updateSwap';
import type { LinuxTarget, WindowsTarget } from '../core/updateSwap';
import type { ChunkWriter } from './atomicWrite';
import { createUpdater } from './updater';
import type { UpdateFiles, UpdateNet, UpdaterPorts } from './updater';

const GITHUB: UpdateEndpoint = { kind: 'github', apiBase: 'https://api.github.com', downloadBase: 'https://github.com', testOrigin: null };
const LIVE: UpdateMode = { kind: 'live', endpoint: GITHUB, apply: 'real', timers: true };
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const buf = (s: string | number[], fill = 0) => (typeof s === 'string' ? Buffer.from(s) : Buffer.alloc(s[0]!, fill));

const WIN = windowsTarget('C:\\Apps\\Flush 0.10.0\\Flush.exe')!;
const LIN = linuxTarget('/opt/ana/Apps/Flush-0.10.0-x86_64.AppImage')!;
const UPDATES = 'C:\\Data\\flush\\updates';
const UPDATES_LINUX = '/opt/ana/.config/flush/updates';

/** Cabeçalho PE mínimo que o peInfo lê. */
function pe(arch: PackageArch = 'x64', gui = true): Uint8Array {
  const b = new Uint8Array(0x200);
  b[0] = 0x4d;
  b[1] = 0x5a;
  b[0x3c] = 0x80;
  b.set([0x50, 0x45, 0, 0], 0x80);
  const machine = arch === 'x64' ? 0x8664 : 0xaa64;
  b[0x84] = machine & 255;
  b[0x85] = machine >> 8;
  b[0x80 + 24 + 68] = gui ? 2 : 3;
  return b;
}

interface Fixture {
  platform: PackagePlatform;
  version: string;
  /** Os bytes do pacote x64. */
  payload: Buffer;
}
const fixture = (over: Partial<Fixture> = {}): Fixture => ({ platform: 'win', version: '0.11.0', payload: buf([5000], 7), ...over });

interface Scenario {
  releaseStatus?: number;
  releaseHeaders?: Record<string, string>;
  /** Tag do release (padrão v<version>); draft/prerelease. */
  tag?: string;
  draft?: boolean;
  prerelease?: boolean;
  noManifest?: boolean;
  noPackage?: boolean;
  manifestStatus?: number;
  /** O manifesto mente o hash / o tamanho. */
  badHash?: boolean;
  badSize?: boolean;
  /** O pacote corta a conexão depois de n bytes (1ª vez). */
  cutAfter?: number;
  ignoreRange?: boolean;
  downloadStatus?: number;
  /** Rejeita a rede inteira. */
  offline?: boolean;
  downloadError?: string;
}

interface World {
  ports: UpdaterPorts;
  store: Map<string, Uint8Array>;
  calls: { url: string; from?: number }[];
  spawned: { file: string; args: readonly string[]; env: Record<string, string>; cwd: string }[];
  notices: (UpdateNotice | null)[];
  log: { event: string; data?: Record<string, unknown> }[];
  timers: { ms: number; fn: () => void }[];
  opened: string[];
  replaced: [string, string][];
  extracted: string[];
  scenario: Scenario;
  writable: { value: boolean };
  prefs: { text: string | null };
  fx: Fixture;
}

function world(opts: { fx?: Fixture; scenario?: Scenario; mode?: UpdateMode; current?: string; target?: WindowsTarget | LinuxTarget; env?: Record<string, string | undefined> } = {}): World {
  const fx = opts.fx ?? fixture();
  const target = opts.target ?? (fx.platform === 'win' ? WIN : LIN);
  const updatesDir = fx.platform === 'win' ? UPDATES : UPDATES_LINUX;
  const store = new Map<string, Uint8Array>();
  const w = { store, calls: [], spawned: [], notices: [], log: [], timers: [], opened: [], replaced: [], extracted: [], scenario: opts.scenario ?? {}, writable: { value: true }, prefs: { text: null as string | null }, fx } as unknown as World;
  const arch: PackageArch = 'x64';
  const pkgName = packageFileName(fx.platform, arch, fx.version);
  const other = packageFileName(fx.platform, 'arm64', fx.version);
  const tag = () => w.scenario.tag ?? `v${fx.version}`;

  const underDir = (key: string, dir: string) => key === dir || key.startsWith(`${dir}\\`) || key.startsWith(`${dir}/`);
  const files: UpdateFiles = {
    read: async (p) => (store.has(p) ? Buffer.from(store.get(p)!).toString('utf8') : null),
    exists: async (p) => [...store.keys()].some((k) => underDir(k, p)),
    rm: async (p) => {
      for (const k of [...store.keys()]) if (underDir(k, p)) store.delete(k);
    },
    mkdir: async () => undefined,
    stat: async (p) => (store.has(p) ? { size: store.get(p)!.length } : null),
    sha256: async (p) => sha(store.get(p)!),
    openChunkWriter: async (p, offset): Promise<ChunkWriter> => {
      const head = offset > 0 ? store.get(p)!.slice(0, offset) : new Uint8Array(0);
      store.set(p, head);
      let written = 0;
      return {
        get written() {
          return written;
        },
        write: async (chunk) => {
          store.set(p, Buffer.concat([store.get(p)!, chunk]));
          written += chunk.length;
        },
        close: async () => undefined,
      };
    },
    writeAtomic: async (p, text) => void store.set(p, Buffer.from(text)),
    writeAtomicSync: (p, text) => void store.set(p, Buffer.from(text)),
    replaceFileAtomic: async (a, b) => {
      store.set(b, store.get(a)!);
      store.delete(a);
    },
    replaceFileAtomicSync: (a, b) => {
      w.replaced.push([a, b]);
      store.set(b, store.get(a)!);
      store.delete(a);
    },
    copyTo: async (a, b) => void store.set(b, store.get(a)!),
    extractZip: async (zip, dest) => {
      w.extracted.push(dest);
      if (!store.has(zip)) throw new Error('sem zip');
      const list = ['Flush.exe', 'resources/app.asar', 'LICENSE.txt'];
      for (const f of list) store.set(`${dest}\\${f.replace(/\//g, '\\')}`, f === 'Flush.exe' ? pe('x64') : Buffer.from(f));
      return { files: list };
    },
    readExecutableHead: async (p) => store.get(p) ?? null,
  };

  const manifestText = () => {
    const x64 = { arch: 'x64' as const, name: pkgName, size: w.scenario.badSize ? fx.payload.length + 1 : fx.payload.length, sha256: w.scenario.badHash ? 'f'.repeat(64) : sha(fx.payload) };
    const arm = { arch: 'arm64' as const, name: other, size: 4000, sha256: 'e'.repeat(64) };
    return buildUpdateManifest(fx.version, fx.platform, w.scenario.noPackage ? [arm] : [x64, arm]);
  };
  const releaseJson = () => {
    const assets = [
      ...(w.scenario.noManifest ? [] : [{ name: updateManifestName(fx.platform), size: 500, browser_download_url: expectedAssetUrl(GITHUB, tag(), updateManifestName(fx.platform)) }]),
      { name: pkgName, size: w.scenario.badSize ? fx.payload.length + 1 : fx.payload.length, browser_download_url: expectedAssetUrl(GITHUB, tag(), pkgName) },
      { name: other, size: 4000, browser_download_url: expectedAssetUrl(GITHUB, tag(), other) },
    ];
    return JSON.stringify({ tag_name: tag(), draft: !!w.scenario.draft, prerelease: !!w.scenario.prerelease, assets });
  };

  let cutDone = false;
  const net: UpdateNet = {
    getText: async (url) => {
      w.calls.push({ url });
      if (w.scenario.offline) throw Object.assign(new Error('offline'), { code: 'offline' });
      if (url === latestReleaseUrl(GITHUB)) return { status: w.scenario.releaseStatus ?? 200, headers: w.scenario.releaseHeaders ?? {}, body: releaseJson() };
      if (url === expectedAssetUrl(GITHUB, tag(), updateManifestName(fx.platform))) return { status: w.scenario.manifestStatus ?? 200, headers: {}, body: manifestText() };
      return { status: 404, headers: {}, body: '' };
    },
    download: async (url, writer, from, max) => {
      w.calls.push({ url, from });
      if (w.scenario.offline) throw Object.assign(new Error('offline'), { code: 'offline' });
      if (w.scenario.downloadError) throw Object.assign(new Error(w.scenario.downloadError), { code: w.scenario.downloadError });
      if (w.scenario.downloadStatus) return { status: w.scenario.downloadStatus, bytes: 0 };
      if (from > 0 && w.scenario.ignoreRange) return { status: 200, bytes: 0 };
      const body = fx.payload.subarray(from);
      if (body.length > max) throw Object.assign(new Error('size'), { code: 'size' });
      if (w.scenario.cutAfter !== undefined && !cutDone) {
        cutDone = true;
        await writer.write(body.subarray(0, w.scenario.cutAfter));
        throw Object.assign(new Error('cortou'), { code: 'offline' });
      }
      await writer.write(body);
      return { status: from > 0 ? 206 : 200, bytes: body.length };
    },
  };

  w.ports = {
    mode: opts.mode ?? LIVE,
    current: opts.current ?? '0.10.0',
    platform: fx.platform,
    arch,
    updatesDir,
    target,
    pid: 4242,
    env: opts.env ?? { PATH: 'p', FLUSH_ACTIONS: 'x', FLUSH_USER_DATA: 'd' },
    net,
    readPrefs: () => w.prefs.text,
    writable: async () => w.writable.value,
    files,
    spawnDetached: (file, args, env, cwd) => void w.spawned.push({ file, args, env, cwd }),
    timers: { set: (ms, fn) => (w.timers.push({ ms, fn }), w.timers.length), clear: () => undefined },
    notify: (n) => void w.notices.push(n),
    openExternal: (u) => void w.opened.push(u),
    log: (event, data) => void w.log.push({ event, data }),
    systemRoot: 'C:\\Windows',
  };
  return w;
}

const prefsWith = (checkAutomatically: boolean) =>
  serializePreferences({ ...FACTORY_PREFERENCES, extras: { ...FACTORY_EXTRA_PREFS, options: { ...FACTORY_EXTRA_PREFS.options, updates: { checkAutomatically } } } });
const pkgOf = (w: World, name = packageFileName(w.fx.platform, 'x64', w.fx.version)) => `${w.ports.updatesDir}${w.fx.platform === 'win' ? '\\' : '/'}${name}`;
const events = (w: World, name: string) => w.log.filter((l) => l.event === name);

afterEach(() => vi.restoreAllMocks());

describe('updater: temporizador e ciclo', () => {
  it('o 1º ciclo 10 s depois do start e depois a cada 6 h, sem ler relógio de parede; simulate não agenda', async () => {
    const wall = vi.spyOn(Date, 'now');
    const w = world();
    const u = createUpdater(w.ports);
    u.start();
    expect(w.timers.map((t) => t.ms)).toEqual([UPDATE_TIMING.firstCheckMs]);
    expect(UPDATE_TIMING).toEqual({ firstCheckMs: 10_000, everyMs: 21_600_000 });
    // Nada de rede antes do temporizador disparar (a janela não espera por isso).
    expect(w.calls).toEqual([]);
    w.timers[0]!.fn();
    await u.whenIdle();
    await new Promise((r) => setTimeout(r, 0));
    expect(w.calls.length).toBeGreaterThan(0);
    expect(w.timers.map((t) => t.ms)).toEqual([10_000, 21_600_000]);
    // O ciclo seguinte marca o próximo (encadeado).
    w.timers[1]!.fn();
    await u.whenIdle();
    await new Promise((r) => setTimeout(r, 0));
    expect(w.timers.map((t) => t.ms)).toEqual([10_000, 21_600_000, 21_600_000]);
    expect(wall).not.toHaveBeenCalled();

    const sim = world({ mode: { kind: 'live', endpoint: GITHUB, apply: 'simulate', timers: false } });
    createUpdater(sim.ports).start();
    expect(sim.timers).toEqual([]);
  });

  it('sem rede, HTTP 500, limite da API, release sem manifesto ou sem o pacote: nenhum aviso, phase idle, e o próximo ciclo consulta de novo', async () => {
    const cases: [string, Scenario, string][] = [
      ['offline', { offline: true }, 'offline'],
      ['http 500', { releaseStatus: 500 }, 'http'],
      ['limite da API', { releaseStatus: 403, releaseHeaders: { 'x-ratelimit-remaining': '0' } }, 'rate-limit'],
      ['sem manifesto', { noManifest: true }, 'no-manifest'],
      ['sem o pacote da arquitetura', { noPackage: true }, 'no-package'],
      ['manifesto com HTTP 404', { manifestStatus: 404 }, 'http'],
    ];
    for (const [why, scenario, kind] of cases) {
      const w = world({ scenario });
      const u = createUpdater(w.ports);
      u.start();
      await u.cycle();
      expect(w.notices, why).toEqual([]);
      expect(u.snapshot().phase, why).toBe('idle');
      expect(u.snapshot().lastError, why).toBe(kind);
      const first = u.snapshot().requests;
      await u.cycle();
      expect(u.snapshot().requests, why).toBeGreaterThan(first);
    }
  });

  it('modo off não cria rede: requests = 0 depois de cycle e checkNow', async () => {
    const w = world({ mode: { kind: 'off', reason: 'automation' } });
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    const r = await u.checkNow();
    expect(r).toEqual({ kind: 'error', message: 'Updates are off during automated runs.' });
    expect(u.snapshot()).toMatchObject({ mode: 'off', reason: 'automation', requests: 0, apply: null });
    expect(w.calls).toEqual([]);
    expect(w.timers).toEqual([]);
    expect(u.applyOnExit()).toBe('none');
  });

  it('release igual, mais antigo, rascunho ou prerelease: nada acontece', async () => {
    for (const scenario of [{ tag: 'v0.10.0' }, { tag: 'v0.9.0' }, { draft: true }, { prerelease: true }, { tag: 'v0.11.0-rc.1' }] as Scenario[]) {
      const w = world({ scenario });
      const u = createUpdater(w.ports);
      u.start();
      await u.cycle();
      expect(w.notices).toEqual([]);
      expect(w.calls.filter((c) => c.from !== undefined)).toEqual([]);
      expect(u.snapshot()).toMatchObject({ phase: 'idle', lastError: null });
    }
  });
});

describe('updater: download e preparo', () => {
  it('Windows: extrai em <pasta>.update, confere o executável e grava o marcador antes do aviso; preparo de sessão anterior é apagado, nunca instalado', async () => {
    const w = world();
    // Um preparo que sobrou de outra sessão, com marcador: é apagado no start.
    w.store.set(`${WIN.staged}\\Flush.exe`, Buffer.from('lixo'));
    w.store.set(`${WIN.staged}\\.flush-update.json`, Buffer.from(stagedMarker('0.9.0', 'a'.repeat(64))));
    const u = createUpdater(w.ports);
    u.start();
    await u.whenIdle();
    expect(w.store.has(`${WIN.staged}\\Flush.exe`)).toBe(false);
    await u.cycle();
    expect(w.extracted).toEqual([WIN.staged]);
    const marker = Buffer.from(w.store.get(`${WIN.staged}\\.flush-update.json`)!).toString('utf8');
    expect(JSON.parse(marker)).toEqual({ version: '0.11.0', sha256: sha(w.fx.payload) });
    expect(w.store.has(pkgOf(w))).toBe(true);
    expect(w.store.has(`${pkgOf(w)}.part`)).toBe(false);
    // O marcador foi gravado antes do aviso.
    expect(w.log.findIndex((l) => l.event === 'staged')).toBeLessThan(w.log.findIndex((l) => l.event === 'notice'));
    expect(w.notices).toEqual([{ kind: 'ready', version: '0.11.0' }]);
    expect(u.snapshot()).toMatchObject({ phase: 'ready', version: '0.11.0', notice: 'ready', lastError: null });
  });

  it('executável de outra arquitetura ou de console na pasta preparada: apaga o preparo, silêncio e a versão sai do ciclo', async () => {
    const w = world();
    const files = w.ports.files;
    const bad = { ...files, extractZip: async (zip: string, dest: string) => {
      const r = await files.extractZip(zip, dest);
      w.store.set(`${dest}\\Flush.exe`, pe('arm64'));
      return r;
    } };
    const u = createUpdater({ ...w.ports, files: bad });
    u.start();
    await u.cycle();
    expect(w.notices).toEqual([]);
    expect(u.snapshot()).toMatchObject({ phase: 'idle', lastError: 'staged' });
    expect(w.store.has(`${WIN.staged}\\Flush.exe`)).toBe(false);
    // Nesta sessão o ciclo automático não baixa nem extrai de novo.
    const before = w.calls.filter((c) => c.from !== undefined).length;
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined).length).toBe(before);
    expect(w.extracted).toHaveLength(1);
  });

  it('tamanho ou SHA-256 diferente apaga o arquivo, não prepara e não tenta de novo na sessão', async () => {
    for (const [why, scenario, kind] of [['hash', { badHash: true }, 'hash'], ['tamanho', { badSize: true }, 'size']] as [string, Scenario, string][]) {
      const w = world({ scenario });
      const u = createUpdater(w.ports);
      u.start();
      await u.cycle();
      expect(w.notices, why).toEqual([]);
      expect(u.snapshot().lastError, why).toBe(kind);
      expect(w.extracted, why).toEqual([]);
      expect([...w.store.keys()].filter((k) => k.includes('.zip')), why).toEqual([]);
      const downloads = w.calls.filter((c) => c.from !== undefined).length;
      await u.cycle();
      expect(w.calls.filter((c) => c.from !== undefined).length, why).toBe(downloads);
      // O Updates... é pedido explícito: tenta de novo.
      const r = await u.checkNow();
      expect(r.kind, why).toBe('available');
      await u.whenIdle();
      expect(w.calls.filter((c) => c.from !== undefined).length, why).toBe(downloads + 1);
    }
  });

  it('redirecionamento para http ou host fora do GitHub interrompe o download', async () => {
    const w = world({ scenario: { downloadError: 'redirect' } });
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.notices).toEqual([]);
    expect(u.snapshot().lastError).toBe('redirect');
    expect(u.snapshot().phase).toBe('idle');
    expect(w.extracted).toEqual([]);
  });

  it('download que cai deixa o parcial descrito no state; o próximo ciclo continua com Range e o servidor que ignora recomeça', async () => {
    const w = world({ scenario: { cutAfter: 1200 } });
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(u.snapshot()).toMatchObject({ phase: 'idle', lastError: 'offline', resumedFrom: null });
    expect(w.notices).toEqual([]);
    const part = `${pkgOf(w)}.part`;
    expect(w.store.get(part)!.length).toBe(1200);
    expect(JSON.parse(Buffer.from(w.store.get(`${UPDATES}\\state.json`)!).toString('utf8')).download).toMatchObject({ version: '0.11.0', size: 5000 });
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined).map((c) => c.from)).toEqual([0, 1200]);
    expect(u.snapshot()).toMatchObject({ phase: 'ready', resumedFrom: 1200, lastError: null });
    expect(w.notices).toEqual([{ kind: 'ready', version: '0.11.0' }]);

    // Servidor que ignora o Range (responde 200): recomeça do zero e termina certo.
    const w2 = world({ scenario: { cutAfter: 700, ignoreRange: true } });
    const u2 = createUpdater(w2.ports);
    u2.start();
    await u2.cycle();
    await u2.cycle();
    expect(w2.calls.filter((c) => c.from !== undefined).map((c) => c.from)).toEqual([0, 700, 0]);
    expect(u2.snapshot()).toMatchObject({ phase: 'ready', resumedFrom: null });
  });

  it('um parcial de outra sessão: descrito e do mesmo pacote continua; sem descrição ou de outro pacote recomeça; maior que o pacote nunca é instalado', async () => {
    const mk = (state: unknown, partBytes: number) => {
      const w = world();
      const part = `${pkgOf(w)}.part`;
      w.store.set(part, w.fx.payload.subarray(0, partBytes));
      if (state) w.store.set(`${UPDATES}\\state.json`, Buffer.from(JSON.stringify(state)));
      return w;
    };
    const desc = (over: object = {}) => ({ version: 1, failedVersion: null, download: { version: '0.11.0', name: packageFileName('win', 'x64', '0.11.0'), size: 5000, sha256: '', ...over } });
    // Continua.
    let w = mk(null, 2000);
    w.store.set(`${UPDATES}\\state.json`, Buffer.from(JSON.stringify(desc({ sha256: sha(w.fx.payload) }))));
    let u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined).map((c) => c.from)).toEqual([2000]);
    expect(u.snapshot().phase).toBe('ready');
    // Sem descrição: do zero.
    w = mk(null, 2000);
    u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined).map((c) => c.from)).toEqual([0]);
    // Descrição de outro pacote (hash diferente): do zero.
    w = mk(desc({ sha256: 'b'.repeat(64) }), 2000);
    u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined).map((c) => c.from)).toEqual([0]);
    // Parcial maior que o pacote: descartado.
    w = mk(null, 0);
    w.store.set(`${pkgOf(w)}.part`, Buffer.alloc(9000, 1));
    w.store.set(`${UPDATES}\\state.json`, Buffer.from(JSON.stringify(desc({ sha256: sha(w.fx.payload) }))));
    u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined).map((c) => c.from)).toEqual([0]);
    expect(u.snapshot().phase).toBe('ready');
    // O pacote já inteiro e conferido em updates/ não baixa de novo.
    w = mk(null, 0);
    w.store.delete(`${pkgOf(w)}.part`);
    w.store.set(pkgOf(w), w.fx.payload);
    u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined)).toEqual([]);
    expect(u.snapshot().phase).toBe('ready');
    // O pacote inteiro mas adulterado é apagado e baixado de novo.
    w = mk(null, 0);
    w.store.delete(`${pkgOf(w)}.part`);
    w.store.set(pkgOf(w), Buffer.alloc(5000, 9));
    u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined)).toHaveLength(1);
    expect(u.snapshot().phase).toBe('ready');
  });

  it('pasta sem gravação: aviso blocked com o link antes de qualquer download', async () => {
    const w = world();
    w.writable.value = false;
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(w.calls.filter((c) => c.from !== undefined)).toEqual([]);
    expect(w.notices).toEqual([{ kind: 'blocked', version: '0.11.0', releasePage: releasePageUrl('v0.11.0') }]);
    expect(u.snapshot()).toMatchObject({ phase: 'blocked', notice: 'blocked', lastError: 'not-writable' });
    // Uma vez por sessão.
    u.answer('close');
    await u.cycle();
    expect(w.notices).toEqual([{ kind: 'blocked', version: '0.11.0', releasePage: releasePageUrl('v0.11.0') }, null]);
    expect(w.extracted).toEqual([]);
  });
});

describe('updater: aviso, Later e a troca', () => {
  it('Later fecha o aviso, nenhum ciclo automático o mostra de novo na sessão, e applyOnExit instala sem reabrir', async () => {
    const w = world();
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(u.notice()).toEqual({ kind: 'ready', version: '0.11.0' });
    u.answer('later');
    expect(u.notice()).toBeNull();
    expect(w.notices.at(-1)).toBeNull();
    const count = w.notices.length;
    await u.cycle();
    await u.cycle();
    expect(w.notices).toHaveLength(count);
    // O Updates... mostra de novo (pedido explícito).
    const r = await u.checkNow();
    expect(r).toEqual({ kind: 'available', version: '0.11.0' });
    await u.whenIdle();
    expect(u.notice()).toEqual({ kind: 'ready', version: '0.11.0' });
    u.answer('later');
    // Fechar o programa instala, sem abrir o executável novo.
    expect(u.applyOnExit()).toBe('later');
    expect(w.spawned).toHaveLength(1);
    const cmd = w.spawned[0]!;
    expect(cmd.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(cmd.args).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', `${UPDATES}\\swap.ps1`]);
    const script = Buffer.from(w.store.get(`${UPDATES}\\swap.ps1`)!).toString('utf8').replace(/^\uFEFF/, '');
    expect(script).toContain('$restart = $false');
    expect(script).toContain('$waitPid = 4242');
    expect(script).toContain(`$install = '${WIN.install}'`);
    expect(script).toContain("$version = '0.11.0'");
    expect(script).toContain(`$resultFile = '${UPDATES}\\result.json'`);
    expect(cmd.cwd).toBe(UPDATES);
    // O ambiente de teste não vai para o ajudante.
    expect(cmd.env).toEqual({ PATH: 'p', FLUSH_USER_DATA: 'd' });
    expect(u.snapshot().exitIntent).toBe('later');
    // Uma vez só.
    expect(u.applyOnExit()).toBe('later');
    expect(w.spawned).toHaveLength(1);
  });

  it('Restart now: armRestart + applyOnExit mandam o ajudante reabrir; sem pacote pronto nada acontece', async () => {
    const none = world();
    expect(createUpdater(none.ports).applyOnExit()).toBe('none');
    expect(none.spawned).toEqual([]);

    const w = world();
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    u.armRestart();
    expect(u.applyOnExit()).toBe('restart');
    const script = Buffer.from(w.store.get(`${UPDATES}\\swap.ps1`)!).toString('utf8');
    expect(script).toContain('$restart = $true');
  });

  it('simulate: o aviso e a intenção existem mas nada é lançado', async () => {
    const w = world({ mode: { kind: 'live', endpoint: GITHUB, apply: 'simulate', timers: false } });
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(u.snapshot()).toMatchObject({ mode: 'live', apply: 'simulate', notice: 'ready' });
    u.armRestart();
    expect(u.applyOnExit()).toBe('restart');
    expect(w.spawned).toEqual([]);
    expect(events(w, 'apply')[0]!.data).toMatchObject({ intent: 'restart', apply: 'simulate' });
  });

  it('start: result ok → apaga .old só depois de a versão nova abrir; result falho → aviso failed com o link e failedVersion gravada', async () => {
    // Versão nova aberta: result ok com a versão de agora → limpeza.
    const w = world({ current: '0.11.0' });
    w.store.set(`${WIN.old}\\Flush.exe`, Buffer.from('velho'));
    w.store.set(`${WIN.old}\\marca.txt`, Buffer.from('x'));
    w.store.set(`${UPDATES}\\result.json`, Buffer.from(JSON.stringify({ ok: true, version: '0.11.0', step: 'done', message: '', restart: true })));
    w.store.set(pkgOf(w), w.fx.payload);
    w.store.set(`${UPDATES}\\state.json`, Buffer.from(serializeUpdateState({ failedVersion: '0.10.5', download: { version: '0.11.0', name: packageFileName('win', 'x64', '0.11.0'), size: 5000, sha256: 'a'.repeat(64) } })));
    const u = createUpdater(w.ports);
    u.start();
    expect(w.store.has(`${WIN.old}\\Flush.exe`)).toBe(true); // nada apagado antes do start
    await u.whenIdle();
    expect(w.store.has(`${WIN.old}\\Flush.exe`)).toBe(false);
    expect(w.store.has(`${WIN.old}\\marca.txt`)).toBe(false);
    expect(w.store.has(`${UPDATES}\\result.json`)).toBe(false);
    expect(w.store.has(pkgOf(w))).toBe(false);
    expect(JSON.parse(Buffer.from(w.store.get(`${UPDATES}\\state.json`)!).toString('utf8'))).toMatchObject({ failedVersion: null, download: null });
    expect(events(w, 'cleanup')).toHaveLength(1);
    expect(events(w, 'started')[0]!.data).toEqual({ version: '0.11.0' });
    expect(w.notices).toEqual([]);

    // Troca que falhou: aviso failed com o link, failedVersion gravada; a pasta .old não é tocada.
    const f = world();
    f.store.set(`${WIN.old}\\Flush.exe`, Buffer.from('velho'));
    f.store.set(`${UPDATES}\\result.json`, Buffer.from(JSON.stringify({ ok: false, version: '0.11.0', step: 'move-old', message: 'preso', restart: false })));
    const uf = createUpdater(f.ports);
    uf.start();
    await uf.whenIdle();
    expect(f.notices).toEqual([{ kind: 'failed', version: '0.11.0', releasePage: releasePageUrl('v0.11.0') }]);
    expect(JSON.parse(Buffer.from(f.store.get(`${UPDATES}\\state.json`)!).toString('utf8')).failedVersion).toBe('0.11.0');
    expect(f.store.has(`${WIN.old}\\Flush.exe`)).toBe(true);
    expect(f.store.has(`${UPDATES}\\result.json`)).toBe(false);
    // O ciclo automático pula essa versão; o Updates... ainda a oferece.
    await uf.cycle();
    expect(f.calls.filter((c) => c.from !== undefined)).toEqual([]);
    expect(await uf.checkNow()).toEqual({ kind: 'available', version: '0.11.0' });
    await uf.whenIdle();
    // Open release page: abre a página do release (e só ela); Close fecha.
    uf.answer('open-release');
    expect(uf.snapshot().opened).toBeNull(); // o aviso de ready tomou o lugar do failed
  });

  it('o aviso failed: Open release page abre só a página calculada pelo core; em simulate só anota', async () => {
    for (const apply of ['real', 'simulate'] as const) {
      const w = world({ mode: { kind: 'live', endpoint: GITHUB, apply, timers: false } });
      w.store.set(`${UPDATES}\\result.json`, Buffer.from(JSON.stringify({ ok: false, version: '0.11.0', step: 'move-old', message: 'preso', restart: false })));
      const u = createUpdater(w.ports);
      u.start();
      await u.whenIdle();
      u.answer('open-release');
      expect(u.snapshot().opened).toBe('https://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0');
      expect(w.opened).toEqual(apply === 'real' ? ['https://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0'] : []);
      u.answer('close');
      expect(u.notice()).toBeNull();
    }
    // Sem aviso de página, a resposta não faz nada.
    const w = world();
    const u = createUpdater(w.ports);
    u.answer('open-release');
    expect(w.opened).toEqual([]);
  });

  it('Linux: copia para o preparo com 0755, confere o SHA-256 da cópia, troca por replaceFileAtomicSync sobre APPIMAGE e reabre com FLUSH_UPDATE_WAIT_PID', async () => {
    const w = world({ fx: fixture({ platform: 'linux' }), env: { PATH: 'p', FLUSH_SCREENSHOT: 'x', APPIMAGE: LIN.appImage } });
    const copies: [string, string, number][] = [];
    const copyTo = w.ports.files.copyTo;
    const files = { ...w.ports.files, copyTo: async (a: string, b: string, m: number) => (copies.push([a, b, m]), copyTo(a, b, m)) };
    const u = createUpdater({ ...w.ports, files });
    u.start();
    await u.cycle();
    expect(copies).toEqual([[pkgOf(w), LIN.staged, 0o755]]);
    expect(w.notices).toEqual([{ kind: 'ready', version: '0.11.0' }]);
    expect(w.extracted).toEqual([]);
    u.armRestart();
    expect(u.applyOnExit()).toBe('restart');
    expect(w.replaced).toEqual([[LIN.staged, LIN.appImage]]);
    expect(Buffer.from(w.store.get(LIN.appImage)!).equals(w.fx.payload)).toBe(true);
    expect(w.spawned).toEqual([{ file: LIN.appImage, args: [], env: { PATH: 'p', APPIMAGE: LIN.appImage, FLUSH_UPDATE_WAIT_PID: '4242' }, cwd: '/opt/ana/Apps' }]);

    // Later no Linux: troca e não reabre.
    const l = world({ fx: fixture({ platform: 'linux' }) });
    const ul = createUpdater(l.ports);
    ul.start();
    await ul.cycle();
    expect(ul.applyOnExit()).toBe('later');
    expect(l.replaced).toHaveLength(1);
    expect(l.spawned).toEqual([]);

    // A cópia que não confere é apagada e a versão sai do ciclo.
    const c = world({ fx: fixture({ platform: 'linux' }) });
    const bad = { ...c.ports.files, copyTo: async (_from: string, b: string) => void c.store.set(b, Buffer.from('corrompida')) };
    const uc = createUpdater({ ...c.ports, files: bad });
    uc.start();
    await uc.cycle();
    expect(c.notices).toEqual([]);
    expect(c.store.has(LIN.staged)).toBe(false);
    expect(uc.snapshot().lastError).toBe('staged');
  });
});

describe('updater: opção e Updates...', () => {
  it('opção desligada: cycle não consulta (requests 0); checkNow consulta mesmo assim e responde latest, available (e baixa) ou erro', async () => {
    const w = world({ scenario: { tag: 'v0.10.0' } });
    w.prefs.text = prefsWith(false);
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    expect(u.snapshot().requests).toBe(0);
    expect(await u.checkNow()).toEqual({ kind: 'latest', version: '0.10.0' });
    expect(u.snapshot().requests).toBe(1);

    const n = world();
    n.prefs.text = prefsWith(false);
    const un = createUpdater(n.ports);
    un.start();
    await un.cycle();
    expect(un.snapshot().requests).toBe(0);
    expect(await un.checkNow()).toEqual({ kind: 'available', version: '0.11.0' });
    await un.whenIdle();
    expect(un.snapshot()).toMatchObject({ phase: 'ready', notice: 'ready' });
    expect(n.notices).toEqual([{ kind: 'ready', version: '0.11.0' }]);

    const e = world({ scenario: { releaseStatus: 500 } });
    const ue = createUpdater(e.ports);
    const r = await ue.checkNow();
    expect(r.kind).toBe('error');
    expect(r.kind === 'error' && r.message).toBe('The update server answered with an error. (HTTP 500)');
    expect(r.kind === 'error' && r.message).not.toContain('\n');
    // Preferências ilegíveis ou ausentes: a fábrica (ligada).
    const d = world({ scenario: { tag: 'v0.10.0' } });
    d.prefs.text = '{lixo';
    const ud = createUpdater(d.ports);
    await ud.cycle();
    expect(ud.snapshot().requests).toBe(1);
  });

  it('dois pedidos do Updates... juntos dividem a mesma conferência', async () => {
    const w = world({ scenario: { tag: 'v0.10.0' } });
    const u = createUpdater(w.ports);
    const [a, b] = await Promise.all([u.checkNow(), u.checkNow()]);
    expect(a).toEqual(b);
    expect(u.snapshot().requests).toBe(1);
  });

  it('desligar a opção no meio de um ciclo automático cancela o download e o parcial continua depois', async () => {
    const w = world();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow: UpdaterPorts['net'] = {
      getText: w.ports.net.getText,
      download: async (url, writer, from, max, signal) => {
        await writer.write(w.fx.payload.subarray(0, 800));
        await gate;
        if (signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
        return w.ports.net.download(url, writer, from, max, signal);
      },
    };
    const u = createUpdater({ ...w.ports, net: slow });
    u.start();
    const run = u.cycle();
    await new Promise((r) => setTimeout(r, 10));
    w.prefs.text = prefsWith(false);
    u.preferencesChanged();
    release();
    await run;
    expect(w.notices).toEqual([]);
    expect(u.snapshot()).toMatchObject({ lastError: null, phase: 'idle' });
    expect(w.store.get(`${pkgOf(w)}.part`)!.length).toBe(800);
    // Religada: continua do ponto em que parou.
    w.prefs.text = prefsWith(true);
    await createUpdater(w.ports).cycle();
    expect(w.calls.filter((c) => c.from !== undefined).at(-1)!.from).toBe(800);
  });

  it('Updates... com um pacote já pronto da mesma versão responde available e mostra o aviso sem baixar de novo', async () => {
    const w = world();
    const u = createUpdater(w.ports);
    u.start();
    await u.cycle();
    u.answer('later');
    const downloads = w.calls.filter((c) => c.from !== undefined).length;
    expect(await u.checkNow()).toEqual({ kind: 'available', version: '0.11.0' });
    await u.whenIdle();
    expect(w.calls.filter((c) => c.from !== undefined)).toHaveLength(downloads);
    expect(u.notice()).toEqual({ kind: 'ready', version: '0.11.0' });
    expect(parseSwapResult(null)).toBeNull();
  });
});
