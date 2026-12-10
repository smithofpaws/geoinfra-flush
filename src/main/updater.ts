// O atualizador do Flush: confere o último release, baixa o pacote do sistema e da arquitetura, confere tamanho e SHA-256, prepara
// a troca e avisa. A troca em si acontece ao fechar o programa (applyOnExit). Sem import de `electron` e sem acesso direto a rede, disco, relógio
// ou processos: tudo entra por portas (UpdaterPorts), então o Vitest roda o ciclo inteiro com portas falsas. As regras são do core (update.ts,
// updateSwap.ts, packaging.ts); aqui só a orquestração.
import { updateCheckOf } from '../core/extraOptions';
import { peInfo } from '../core/packageFormats';
import { UPDATE_LIMITS } from '../core/packaging';
import type { PackageArch, PackagePlatform, UpdatePackage } from '../core/packaging';
import { parsePreferences } from '../core/preferences';
import {
  EMPTY_UPDATE_STATE,
  UPDATE_TIMING,
  isReleasePageUrl,
  latestReleaseUrl,
  parseLatestRelease,
  parseUpdateState,
  planFromManifest,
  planFromRelease,
  releasePageUrl,
  relaunchEnv,
  resumePlan,
  serializeUpdateState,
  updateErrorText,
  updateOffText,
} from '../core/update';
import type { LatestRelease, UpdateCheckReply, UpdateContext, UpdateErrorKind, UpdateMode, UpdateNotice, UpdateNoticeAnswer, UpdateOffReason, UpdateState } from '../core/update';
import { STAGED_MARKER, afterSwap, parseSwapResult, stagedMarker, stagedPackageProblems, windowsHelperFileCommand, windowsSwapScript } from '../core/updateSwap';
import type { LinuxTarget, WindowsTarget } from '../core/updateSwap';
import type { ChunkWriter } from './atomicWrite';

export interface UpdateNet {
  /** GET com os cabeçalhos da decisão 2; corpo ≤ maxBytes; status, cabeçalhos em minúsculas. Erro de rede → rejeita com code 'offline'; redirecionamento recusado → code 'redirect'. */
  getText(url: string, maxBytes: number): Promise<{ status: number; headers: Record<string, string>; body: string }>;
  /**
   * GET do pacote para o ChunkWriter a partir de `from` (Range quando > 0); devolve o status (200 recomeçou, 206 continuou) e os bytes gravados.
   * Para acima de maxBytes (rejeita com code 'size'). Com from > 0 e o servidor respondendo 200 não grava nada e devolve { status: 200, bytes: 0 }:
   * quem chamou recomeça do zero. Cancelado pelo signal: rejeita com code 'aborted'.
   */
  download(url: string, writer: ChunkWriter, from: number, maxBytes: number, signal: AbortSignal): Promise<{ status: number; bytes: number }>;
}

export interface UpdateFiles {
  read(path: string): Promise<string | null>;
  exists(path: string): Promise<boolean>;
  /** Apaga arquivo ou pasta (recursivo); o que não existe não é erro. */
  rm(path: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  stat(path: string): Promise<{ size: number } | null>;
  sha256(path: string): Promise<string>;
  openChunkWriter(path: string, offset: number): Promise<ChunkWriter>;
  writeAtomic(path: string, text: string): Promise<void>;
  writeAtomicSync(path: string, text: string): void;
  replaceFileAtomic(from: string, to: string): Promise<void>;
  replaceFileAtomicSync(from: string, to: string): void;
  /** Copia `from` para `to` pelo writeAtomicStream, com o modo dado. */
  copyTo(from: string, to: string, mode: number): Promise<void>;
  extractZip(zipPath: string, dest: string): Promise<{ files: string[] }>;
  /** Os primeiros bytes do executável (o cabeçalho PE/ELF); null se não existe. */
  readExecutableHead(path: string): Promise<Uint8Array | null>;
}

export interface UpdaterPorts {
  readonly mode: UpdateMode;
  readonly current: string;
  readonly platform: PackagePlatform;
  readonly arch: PackageArch;
  readonly updatesDir: string;
  readonly target: WindowsTarget | LinuxTarget;
  readonly pid: number;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly net: UpdateNet;
  readonly readPrefs: () => string | null;
  readonly writable: (target: WindowsTarget | LinuxTarget) => Promise<boolean>;
  readonly files: UpdateFiles;
  readonly spawnDetached: (file: string, args: readonly string[], env: Record<string, string>, cwd: string) => void;
  readonly timers: { set(ms: number, fn: () => void): unknown; clear(handle: unknown): void };
  readonly notify: (notice: UpdateNotice | null) => void;
  readonly openExternal: (url: string) => void;
  readonly log: (event: string, data?: Record<string, unknown>) => void;
  readonly systemRoot: string;
}

export interface UpdateSnapshot {
  readonly mode: 'off' | 'live';
  readonly reason: UpdateOffReason | null;
  readonly apply: 'real' | 'simulate' | null;
  readonly phase: 'idle' | 'checking' | 'downloading' | 'staging' | 'ready' | 'blocked';
  readonly version: string | null;
  readonly notice: UpdateNotice['kind'] | null;
  readonly requests: number;
  readonly resumedFrom: number | null;
  readonly lastError: UpdateErrorKind | null;
  readonly exitIntent: 'restart' | 'later' | 'none';
  readonly opened: string | null;
}

export interface Updater {
  /** Lê result.json (afterSwap → limpeza ou aviso failed), apaga preparo e .old que sobraram, e agenda os ciclos (só com timers). */
  start(): void;
  /** Um ciclo automático (o timer e a ação e2e `updateCycle`); não faz nada com a opção desligada. Resolve quando o ciclo assentou. */
  cycle(): Promise<void>;
  /** Help > Updates...: confere mesmo com a opção desligada; `available` dispara o download em segundo plano. Dois pedidos juntos dividem a mesma conferência. */
  checkNow(): Promise<UpdateCheckReply>;
  answer(a: UpdateNoticeAnswer): void;
  /** O renderer confirmou o fechamento pelo Restart now. */
  armRestart(): void;
  preferencesChanged(): void;
  /** Síncrono, no 'closed' da janela principal: com pacote pronto, real → ajudante (Windows) ou replaceFileAtomicSync + spawn (Linux); simulate → só o log. Devolve a intenção. */
  applyOnExit(): 'restart' | 'later' | 'none';
  notice(): UpdateNotice | null;
  snapshot(): UpdateSnapshot;
  /** Resolve quando não há conferência nem download em andamento (o teste e a ação e2e esperam por aqui o segundo plano do Updates...). */
  whenIdle(): Promise<void>;
}

/** Falha com o tipo que o ciclo entende. `skipVersion`: o ciclo automático não tenta esta versão de novo nesta sessão. */
class UpdateFailure extends Error {
  constructor(
    readonly kind: UpdateErrorKind,
    readonly detail?: string,
    readonly skipVersion = false,
  ) {
    super(updateErrorText(kind, detail));
  }
}

const codeOf = (e: unknown): string | undefined => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : undefined;
};

/** Junta com o separador do próprio caminho base (o alvo do Windows tem "\\", o do Linux "/"). */
const joinPath = (base: string, ...parts: string[]): string => {
  const sep = base.includes('\\') ? '\\' : '/';
  return [base.replace(/[\\/]+$/, ''), ...parts].join(sep);
};
const dirOf = (p: string): string => p.slice(0, Math.max(1, p.lastIndexOf('/')));

function safeRead(read: () => string | null): string | null {
  try {
    return read();
  } catch {
    return null;
  }
}

interface ReadyPackage {
  readonly version: string;
  readonly releasePage: string;
}

type Found = { kind: 'latest'; version: string } | { kind: 'download'; version: string; pkg: UpdatePackage; url: string; releasePage: string };
type Download = Extract<Found, { kind: 'download' }>;

export function createUpdater(ports: UpdaterPorts): Updater {
  const { files } = ports;
  const mode = ports.mode;
  const live = mode.kind === 'live' ? mode : null;
  const stateFile = joinPath(ports.updatesDir, 'state.json');
  const resultFile = joinPath(ports.updatesDir, 'result.json');

  let state: UpdateState = EMPTY_UPDATE_STATE;
  let loaded: Promise<void> | null = null;
  /** O init (resultado da troca, limpeza do preparo) termina antes de qualquer ciclo ou conferência: senão o ciclo extrai o pacote no preparo enquanto o init o apaga. */
  let initDone: Promise<void> = Promise.resolve();
  let phase: UpdateSnapshot['phase'] = 'idle';
  let version: string | null = null;
  let currentNotice: UpdateNotice | null = null;
  let requests = 0;
  let resumedFrom: number | null = null;
  let lastError: UpdateErrorKind | null = null;
  let exitIntent: UpdateSnapshot['exitIntent'] = 'none';
  let opened: string | null = null;
  let ready: ReadyPackage | null = null;
  /** Depois de Later ou Close o ciclo automático não mostra mais aviso nesta sessão. */
  let dismissed = false;
  let blockedNotified = false;
  let restartArmed = false;
  let applied = false;
  const sessionSkips = new Set<string>();
  let checkInflight: Promise<UpdateCheckReply> | null = null;
  let acquiring: { version: string; promise: Promise<void>; manual: boolean } | null = null;
  let autoAbort: AbortController | null = null;
  const background = new Set<Promise<unknown>>();

  const net: UpdateNet = {
    getText: (url, max) => {
      requests++;
      return ports.net.getText(url, max);
    },
    download: (url, writer, from, max, signal) => {
      requests++;
      return ports.net.download(url, writer, from, max, signal);
    },
  };

  const setNotice = (n: UpdateNotice | null) => {
    currentNotice = n;
    ports.log('notice', { kind: n?.kind ?? null, version: n?.version ?? null });
    ports.notify(n);
  };

  const load = (): Promise<void> => {
    loaded ??= (async () => {
      state = parseUpdateState(await files.read(stateFile).catch(() => null));
    })();
    return loaded;
  };
  const saveState = async (next: UpdateState) => {
    state = next;
    try {
      await files.mkdir(ports.updatesDir);
      await files.writeAtomic(stateFile, serializeUpdateState(next));
    } catch (e) {
      ports.log('failed', { where: 'state', message: String((e as Error).message) });
    }
  };

  const autoEnabled = (): boolean => updateCheckOf(parsePreferences(safeRead(ports.readPrefs)).extras);

  const ctxFor = (manual: boolean): UpdateContext => ({
    current: ports.current,
    platform: ports.platform,
    arch: ports.arch,
    failedVersion: state.failedVersion,
    manual,
    endpoint: live!.endpoint,
  });

  function failureOf(e: unknown): UpdateFailure {
    if (e instanceof UpdateFailure) return e;
    const code = codeOf(e);
    if (code === 'redirect') return new UpdateFailure('redirect');
    if (code === 'size') return new UpdateFailure('size', undefined, true);
    if (code === 'ENOSPC') return new UpdateFailure('disk', undefined, true);
    return new UpdateFailure('offline');
  }

  // ---- a conferência ----

  async function getText(url: string, max: number): Promise<string> {
    let r;
    try {
      r = await net.getText(url, max);
    } catch (e) {
      throw failureOf(e);
    }
    if (r.status === 429 || (r.status === 403 && r.headers['x-ratelimit-remaining'] === '0')) throw new UpdateFailure('rate-limit');
    if (r.status !== 200) throw new UpdateFailure('http', `HTTP ${r.status}`);
    return r.body;
  }

  async function fetchRelease(): Promise<LatestRelease> {
    const body = await getText(latestReleaseUrl(live!.endpoint), UPDATE_LIMITS.releaseJsonBytes);
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new UpdateFailure('release', 'JSON ilegível');
    }
    const parsed = parseLatestRelease(json);
    if (!parsed.ok) throw new UpdateFailure('release', parsed.problem);
    return parsed.release;
  }

  /** Release → manifesto → pacote. Lança UpdateFailure; rascunho, prerelease, tag fora do padrão e versão que falhou viram 'latest'. */
  async function discover(manual: boolean): Promise<Found> {
    const release = await fetchRelease();
    const ctx = ctxFor(manual);
    const first = planFromRelease(release, ctx);
    if (first.kind === 'skip') return { kind: 'latest', version: ports.current };
    if (first.kind === 'latest') return first;
    if (first.kind === 'problem') throw new UpdateFailure(first.error, first.detail);
    // Versão que já falhou nesta sessão (hash, extração...): o ciclo automático não a tenta de novo; o Updates... sim.
    if (!manual && sessionSkips.has(first.version)) return { kind: 'latest', version: ports.current };
    const text = await getText(first.url, UPDATE_LIMITS.manifestBytes);
    const second = planFromManifest(text, release, first.version, ctx);
    if (second.kind === 'problem') throw new UpdateFailure(second.error, second.detail);
    return second;
  }

  // ---- o download e o preparo ----

  const packagePath = (pkg: UpdatePackage) => joinPath(ports.updatesDir, pkg.name);

  async function verifiedPackage(pkg: UpdatePackage, path: string): Promise<boolean> {
    const st = await files.stat(path);
    if (!st || st.size !== pkg.size) return false;
    return (await files.sha256(path)) === pkg.sha256;
  }

  /** Garante o arquivo do pacote inteiro e conferido em updates/. */
  async function download(found: Download, signal: AbortSignal): Promise<string> {
    const { pkg } = found;
    const full = packagePath(pkg);
    const part = `${full}.part`;
    await files.mkdir(ports.updatesDir);
    if (await files.exists(full)) {
      if (await verifiedPackage(pkg, full)) {
        ports.log('verified', { version: found.version, from: 'disk' });
        return full;
      }
      await files.rm(full);
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const partBytes = (await files.stat(part))?.size ?? 0;
      const plan = resumePlan(state.download, partBytes, pkg);
      if (plan.kind === 'fresh') {
        await files.rm(part);
        await saveState({ ...state, download: { version: found.version, name: pkg.name, size: pkg.size, sha256: pkg.sha256 } });
      }
      if (plan.kind !== 'verify') {
        const from = plan.kind === 'resume' ? plan.from : 0;
        if (plan.kind === 'resume') {
          resumedFrom = from;
          ports.log('resume', { version: found.version, from });
        }
        phase = 'downloading';
        ports.log('download', { version: found.version, from });
        const writer = await files.openChunkWriter(part, from);
        let got: { status: number; bytes: number };
        try {
          got = await net.download(found.url, writer, from, pkg.size - from, signal);
        } catch (e) {
          await writer.close().catch(() => undefined);
          const code = codeOf(e);
          if (code === 'aborted') throw e;
          // Acima do tamanho do manifesto: o parcial não presta.
          if (code === 'size') await files.rm(part);
          throw failureOf(e);
        }
        await writer.close();
        if (got.status === 200 && from > 0 && got.bytes === 0) {
          // O servidor ignorou o Range: recomeça do zero (uma vez).
          resumedFrom = null;
          await files.rm(part);
          await saveState({ ...state, download: null });
          continue;
        }
        if (got.status === 416) {
          await files.rm(part);
          await saveState({ ...state, download: null });
          throw new UpdateFailure('http', 'HTTP 416');
        }
        if (got.status !== 200 && got.status !== 206) throw new UpdateFailure('http', `HTTP ${got.status}`);
        // A rede que cai rejeita (offline) e deixa o parcial; um fim normal com outro número de bytes é arquivo de tamanho errado.
        if (from + got.bytes !== pkg.size) {
          await files.rm(part);
          throw new UpdateFailure('size', undefined, true);
        }
      }
      // Inteiro: tamanho e SHA-256 contra o manifesto, antes de qualquer outra coisa.
      const st = await files.stat(part);
      if (!st || st.size !== pkg.size) {
        await files.rm(part);
        await saveState({ ...state, download: null });
        throw new UpdateFailure('size', undefined, true);
      }
      if ((await files.sha256(part)) !== pkg.sha256) {
        await files.rm(part);
        await saveState({ ...state, download: null });
        throw new UpdateFailure('hash', undefined, true);
      }
      await files.replaceFileAtomic(part, full);
      ports.log('verified', { version: found.version, from: 'download' });
      return full;
    }
    throw new UpdateFailure('http', 'o servidor não continuou o download');
  }

  /** Prepara a troca: Windows extrai numa pasta irmã e confere; Linux copia o AppImage ao lado do atual. */
  async function stage(found: Download, pkgPath: string): Promise<void> {
    const target = ports.target;
    phase = 'staging';
    ready = null;
    const message = (e: unknown) => String((e as Error).message).slice(0, 120);
    if (target.kind === 'win') {
      await files.rm(target.staged);
      let extracted: { files: string[] };
      try {
        extracted = await files.extractZip(pkgPath, target.staged);
      } catch (e) {
        await files.rm(target.staged).catch(() => undefined);
        throw codeOf(e) === 'ENOSPC' ? new UpdateFailure('disk', undefined, true) : new UpdateFailure('extract', message(e), true);
      }
      const head = await files.readExecutableHead(joinPath(target.staged, 'Flush.exe'));
      const problems = stagedPackageProblems({ platform: 'win', arch: ports.arch, files: extracted.files, executable: head ? peInfo(head) : null });
      if (problems.length > 0) {
        await files.rm(target.staged).catch(() => undefined);
        throw new UpdateFailure('staged', problems[0], true);
      }
      try {
        await files.writeAtomic(joinPath(target.staged, STAGED_MARKER), stagedMarker(found.version, found.pkg.sha256));
      } catch (e) {
        await files.rm(target.staged).catch(() => undefined);
        throw new UpdateFailure('extract', message(e), true);
      }
    } else {
      await files.rm(target.staged);
      try {
        await files.copyTo(pkgPath, target.staged, 0o755);
      } catch (e) {
        await files.rm(target.staged).catch(() => undefined);
        throw codeOf(e) === 'ENOSPC' ? new UpdateFailure('disk', undefined, true) : new UpdateFailure('extract', message(e), true);
      }
      if ((await files.sha256(target.staged)) !== found.pkg.sha256) {
        await files.rm(target.staged).catch(() => undefined);
        throw new UpdateFailure('staged', 'a cópia não confere', true);
      }
    }
    ready = { version: found.version, releasePage: found.releasePage };
    version = found.version;
    ports.log('staged', { version: found.version });
  }

  function showReady(manual: boolean): void {
    if (!ready) return;
    if (!manual && dismissed) return;
    if (manual) dismissed = false;
    if (currentNotice?.kind === 'ready' && currentNotice.version === ready.version) return;
    setNotice({ kind: 'ready', version: ready.version });
  }

  async function acquire(found: Download, manual: boolean, signal: AbortSignal): Promise<void> {
    version = found.version;
    if (ready && ready.version === found.version) {
      phase = 'ready';
      showReady(manual);
      return;
    }
    // A pasta do programa tem de aceitar gravação, e isso é conferido antes de baixar 150 MB à toa.
    if (!(await ports.writable(ports.target))) {
      phase = 'blocked';
      lastError = 'not-writable';
      if (!blockedNotified) {
        blockedNotified = true;
        setNotice({ kind: 'blocked', version: found.version, releasePage: found.releasePage });
      }
      return;
    }
    try {
      const pkgPath = await download(found, signal);
      await stage(found, pkgPath);
      phase = 'ready';
      showReady(manual);
    } catch (e) {
      phase = ready ? 'ready' : 'idle';
      if (codeOf(e) === 'aborted') return;
      const failure = failureOf(e);
      if (failure.skipVersion) sessionSkips.add(found.version);
      if (failure.kind === 'hash' || failure.kind === 'size') await files.rm(packagePath(found.pkg)).catch(() => undefined);
      throw failure;
    }
  }

  /** Um download só por versão: um pedido que chega durante o outro espera o mesmo. */
  function acquireOnce(found: Download, manual: boolean, signal: AbortSignal): Promise<void> {
    if (acquiring && acquiring.version === found.version) {
      if (manual) acquiring.manual = true;
      return acquiring.promise;
    }
    const entry = { version: found.version, manual, promise: Promise.resolve() };
    entry.promise = acquire(found, manual, signal).finally(() => {
      if (acquiring === entry) acquiring = null;
    });
    acquiring = entry;
    return entry.promise;
  }

  const track = <T>(p: Promise<T>): Promise<T> => {
    background.add(p);
    const done = () => background.delete(p);
    p.then(done, done);
    return p;
  };

  const record = (e: unknown): UpdateFailure => {
    const failure = failureOf(e);
    lastError = failure.kind;
    ports.log('failed', { error: failure.kind, detail: failure.detail ?? null });
    return failure;
  };

  // ---- os pontos de entrada ----

  async function cycle(): Promise<void> {
    if (!live) return;
    await load();
    await initDone;
    if (!autoEnabled()) return;
    const controller = new AbortController();
    autoAbort = controller;
    phase = ready ? 'ready' : 'checking';
    lastError = null;
    ports.log('check', { manual: false });
    try {
      const found = await discover(false);
      if (found.kind === 'download') await acquireOnce(found, false, controller.signal);
      else phase = ready ? 'ready' : 'idle';
    } catch (e) {
      phase = ready ? 'ready' : 'idle';
      if (codeOf(e) !== 'aborted') record(e);
    } finally {
      if (autoAbort === controller) autoAbort = null;
    }
  }

  function checkNow(): Promise<UpdateCheckReply> {
    if (!live) return Promise.resolve({ kind: 'error', message: updateOffText((mode as { reason: UpdateOffReason }).reason) });
    if (checkInflight) return checkInflight;
    const run = (async (): Promise<UpdateCheckReply> => {
      await load();
      await initDone;
      phase = 'checking';
      lastError = null;
      ports.log('check', { manual: true });
      try {
        const found = await discover(true);
        if (found.kind === 'latest') {
          phase = ready ? 'ready' : 'idle';
          return { kind: 'latest', version: found.version };
        }
        // O pedido é explícito: o aviso volta mesmo depois de Later, e o download segue em segundo plano.
        track(acquireOnce(found, true, new AbortController().signal)).catch((e: unknown) => void record(e));
        return { kind: 'available', version: found.version };
      } catch (e) {
        phase = ready ? 'ready' : 'idle';
        return { kind: 'error', message: record(e).message };
      }
    })().finally(() => {
      checkInflight = null;
    });
    checkInflight = run;
    return run;
  }

  async function init(): Promise<void> {
    await load();
    const target = ports.target;
    const result = parseSwapResult(await files.read(resultFile).catch(() => null));
    const after = afterSwap(result, ports.current);
    ports.log('started', { version: ports.current });
    // O preparo de uma sessão anterior nunca é instalado: o ciclo confere o pacote de novo e prepara outra vez.
    await files.rm(target.staged).catch(() => undefined);
    const dropOld = async () => {
      // A pasta de antes só vai embora pelo caminho que o core calculou do executável de agora, e só se ela existir (uma remoção parcial é retomada no início seguinte).
      if (target.kind === 'win' && (await files.exists(target.old))) await files.rm(target.old).catch(() => undefined);
    };
    if (after.kind === 'cleanup') {
      await dropOld();
      await files.rm(resultFile).catch(() => undefined);
      if (state.download) {
        await files.rm(joinPath(ports.updatesDir, state.download.name)).catch(() => undefined);
        await files.rm(joinPath(ports.updatesDir, `${state.download.name}.part`)).catch(() => undefined);
      }
      await saveState({ failedVersion: null, download: null });
      ports.log('cleanup', { version: after.version });
    } else if (after.kind === 'failed') {
      await files.rm(resultFile).catch(() => undefined);
      await saveState({ ...state, failedVersion: after.version });
      setNotice({ kind: 'failed', version: after.version, releasePage: releasePageUrl(`v${after.version}`) });
    } else {
      await dropOld();
    }
  }

  function scheduleNext(ms: number): void {
    ports.timers.set(ms, () => {
      // setTimeout encadeado: o próximo só é marcado quando este ciclo assenta (nenhuma data absoluta é lida).
      void cycle().finally(() => scheduleNext(UPDATE_TIMING.everyMs));
    });
  }

  return {
    start() {
      ports.log('mode', { kind: mode.kind, reason: mode.kind === 'off' ? mode.reason : null, apply: live?.apply ?? null });
      if (!live) return;
      initDone = init().catch((e: unknown) => ports.log('failed', { where: 'start', message: String((e as Error).message) }));
      track(initDone);
      if (live.timers) scheduleNext(UPDATE_TIMING.firstCheckMs);
    },
    cycle: () => track(cycle()),
    checkNow,
    answer(a) {
      if (a === 'later' || a === 'close') {
        dismissed = true;
        if (currentNotice) setNotice(null);
      } else if (a === 'open-release') {
        const n = currentNotice;
        if (n && n.kind !== 'ready' && isReleasePageUrl(n.releasePage)) {
          opened = n.releasePage;
          ports.log('opened', { url: n.releasePage });
          if (live?.apply !== 'simulate') ports.openExternal(n.releasePage);
        }
      }
      // 'restart' chega pelo fechamento da janela (armRestart), nunca por aqui.
    },
    armRestart() {
      restartArmed = true;
    },
    preferencesChanged() {
      // Opção desligada no meio de um ciclo automático: cancela o download (o parcial fica descrito no state e continua depois).
      if (autoAbort && !autoEnabled()) autoAbort.abort();
    },
    applyOnExit() {
      if (applied) return exitIntent;
      applied = true;
      if (!live || !ready) {
        exitIntent = 'none';
        return exitIntent;
      }
      const restart = restartArmed;
      exitIntent = restart ? 'restart' : 'later';
      const target = ports.target;
      ports.log('apply', { intent: exitIntent, apply: live.apply, version: ready.version });
      if (live.apply === 'simulate') return exitIntent;
      try {
        const env = relaunchEnv(ports.env);
        if (target.kind === 'win') {
          const script = windowsSwapScript({ pid: ports.pid, target, version: ready.version, restart, resultFile, waitMs: 60_000, retryMs: 30_000 });
          // O script vai para um .ps1 em updates/ (com BOM, que o PowerShell 5.1 exige para ler acentos do caminho): a linha de comando fica curta.
          const scriptFile = joinPath(ports.updatesDir, 'swap.ps1');
          files.writeAtomicSync(scriptFile, `\uFEFF${script}`);
          const cmd = windowsHelperFileCommand(ports.systemRoot, scriptFile);
          // O diretório de trabalho do ajudante não pode estar dentro da pasta que ele vai renomear.
          ports.spawnDetached(cmd.file, cmd.args, env, ports.updatesDir);
        } else {
          files.replaceFileAtomicSync(target.staged, target.appImage);
          if (restart) ports.spawnDetached(target.appImage, [], { ...env, FLUSH_UPDATE_WAIT_PID: String(ports.pid) }, dirOf(target.appImage));
        }
      } catch (e) {
        ports.log('failed', { where: 'apply', message: String((e as Error).message) });
      }
      return exitIntent;
    },
    notice: () => currentNotice,
    snapshot: () => ({
      mode: live ? 'live' : 'off',
      reason: mode.kind === 'off' ? mode.reason : null,
      apply: live ? live.apply : null,
      phase,
      version,
      notice: currentNotice?.kind ?? null,
      requests,
      resumedFrom,
      lastError,
      exitIntent,
      opened,
    }),
    async whenIdle() {
      while (background.size > 0 || checkInflight || acquiring) {
        await Promise.allSettled([...background, ...(checkInflight ? [checkInflight] : []), ...(acquiring ? [acquiring.promise] : [])]);
      }
    },
  };
}
