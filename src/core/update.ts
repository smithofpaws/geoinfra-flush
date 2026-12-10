// Atualização automática do Flush: as regras puras do atualizador — modo de operação, endereços permitidos, as decisões
// release → manifesto → pacote, retomada do download, estado gravado, aviso e textos. Nada aqui lê ambiente, rede ou disco: o
// src/main/updater.ts recebe portas e chama estas funções.
import { associationRefusal } from './fileAssociation';
import { APP_NAME, UPDATE_LIMITS, compareVersions, parseUpdateManifest, parseVersion, updateManifestName } from './packaging';
import type { PackageArch, PackagePlatform, UpdatePackage } from './packaging';
import { windowsTarget } from './updateSwap';

export const UPDATE_REPO = 'smithofpaws/geoinfra-flush';
export const UPDATE_TIMING = { firstCheckMs: 10_000, everyMs: 21_600_000 } as const;

export type UpdateOffReason = 'dev' | 'automation' | 'platform' | 'not-appimage' | 'layout' | 'temp-folder' | 'bad-server';
export interface UpdateEndpoint {
  readonly kind: 'github' | 'test';
  readonly apiBase: string;
  readonly downloadBase: string;
  readonly testOrigin: string | null;
}
export type UpdateMode =
  | { readonly kind: 'off'; readonly reason: UpdateOffReason }
  | { readonly kind: 'live'; readonly endpoint: UpdateEndpoint; readonly apply: 'real' | 'simulate'; readonly timers: boolean };
export interface UpdateEnvironment {
  readonly packaged: boolean;
  readonly platform: string;
  readonly execPath: string;
  /** Linux: o valor de APPIMAGE se aponta para um arquivo que existe (o main confere); senão null. */
  readonly appImage: string | null;
  readonly batch: boolean;
  readonly e2e: boolean;
  /** FLUSH_UPDATE_SERVER como veio do ambiente. */
  readonly server: string | undefined;
  readonly tempDirs: readonly string[];
  readonly ignoreCase: boolean;
}

const GITHUB_ENDPOINT: UpdateEndpoint = { kind: 'github', apiBase: 'https://api.github.com', downloadBase: 'https://github.com', testOrigin: null };

/** "http(s)://127.0.0.1|localhost|[::1]:<porta>" sem caminho → a origem; qualquer outra coisa → null. */
export function loopbackOrigin(text: string | undefined): string | null {
  if (text === undefined) return null;
  const m = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):([0-9]{1,5})$/.exec(text);
  if (!m) return null;
  const port = Number(m[1]);
  return port >= 1 && port <= 65535 ? text : null;
}

export function updateMode(env: UpdateEnvironment): UpdateMode {
  if (env.batch) return { kind: 'off', reason: 'automation' };
  if (env.server !== undefined) {
    // O servidor de teste só vale em loopback: um endereço de fora nunca é consultado.
    const origin = loopbackOrigin(env.server);
    if (origin === null) return { kind: 'off', reason: 'bad-server' };
    const endpoint: UpdateEndpoint = { kind: 'test', apiBase: origin, downloadBase: origin, testOrigin: origin };
    if (env.packaged) return { kind: 'live', endpoint, apply: 'real', timers: true };
    if (env.e2e) return { kind: 'live', endpoint, apply: 'simulate', timers: false };
    return { kind: 'off', reason: 'dev' };
  }
  if (env.e2e) return { kind: 'off', reason: 'automation' };
  if (!env.packaged) return { kind: 'off', reason: 'dev' };
  if (env.platform === 'linux') {
    if (env.appImage === null || !env.appImage.startsWith('/')) return { kind: 'off', reason: 'not-appimage' };
  } else if (env.platform === 'win32') {
    if (windowsTarget(env.execPath) === null) return { kind: 'off', reason: 'layout' };
    if (associationRefusal(env.execPath, env.tempDirs, env.ignoreCase) !== null) return { kind: 'off', reason: 'temp-folder' };
  } else return { kind: 'off', reason: 'platform' };
  return { kind: 'live', endpoint: GITHUB_ENDPOINT, apply: 'real', timers: true };
}

export function latestReleaseUrl(endpoint: UpdateEndpoint, repo: string = UPDATE_REPO): string {
  return `${endpoint.apiBase}/repos/${repo}/releases/latest`;
}
export function expectedAssetUrl(endpoint: UpdateEndpoint, tag: string, name: string, repo: string = UPDATE_REPO): string {
  return `${endpoint.downloadBase}/${repo}/releases/download/${tag}/${name}`;
}

/** https e host do GitHub (github.com, api.github.com, *.githubusercontent.com); no endpoint de teste, só a origem dele. Sem usuário/senha na URL. */
export function isAllowedUpdateUrl(url: string, endpoint: UpdateEndpoint): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username !== '' || u.password !== '') return false;
  if (endpoint.testOrigin !== null) return u.origin === endpoint.testOrigin;
  if (u.protocol !== 'https:' || u.port !== '') return false;
  const host = u.hostname.toLowerCase();
  return host === 'github.com' || host === 'api.github.com' || host.endsWith('.githubusercontent.com');
}

export function releasePageUrl(tag: string, repo: string = UPDATE_REPO): string {
  return `https://github.com/${repo}/releases/tag/${tag}`;
}
export function isReleasePageUrl(url: string, repo: string = UPDATE_REPO): boolean {
  const prefix = `https://github.com/${repo}/releases/tag/v`;
  if (!url.startsWith(prefix)) return false;
  const v = parseVersion(url.slice(prefix.length));
  return v !== null && v.pre.length === 0;
}

export interface ReleaseAsset {
  readonly name: string;
  readonly size: number;
  readonly url: string;
}
export interface LatestRelease {
  readonly tag: string;
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly assets: readonly ReleaseAsset[];
}

/** O JSON da API (tag_name, draft, prerelease, assets[].name/size/browser_download_url); campos com tipo errado → problem. Até 100 assets. */
export function parseLatestRelease(json: unknown): { ok: true; release: LatestRelease } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return bad('a resposta do release não é um objeto');
  const o = json as Record<string, unknown>;
  if (typeof o.tag_name !== 'string' || o.tag_name === '' || o.tag_name.length > 100) return bad('o release não tem tag');
  if (typeof o.draft !== 'boolean' || typeof o.prerelease !== 'boolean') return bad('o release não diz se é rascunho ou pré-lançamento');
  if (!Array.isArray(o.assets) || o.assets.length > 100) return bad('lista de arquivos do release inválida');
  const assets: ReleaseAsset[] = [];
  for (const raw of o.assets as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return bad('arquivo do release inválido');
    const a = raw as Record<string, unknown>;
    if (typeof a.name !== 'string' || typeof a.browser_download_url !== 'string' || typeof a.size !== 'number' || !Number.isInteger(a.size) || a.size < 0) return bad('arquivo do release inválido');
    assets.push({ name: a.name, size: a.size, url: a.browser_download_url });
  }
  return { ok: true, release: { tag: o.tag_name, draft: o.draft, prerelease: o.prerelease, assets } };
}

export type UpdateErrorKind = 'offline' | 'http' | 'rate-limit' | 'release' | 'no-manifest' | 'manifest' | 'no-package' | 'redirect' | 'size' | 'hash' | 'extract' | 'staged' | 'disk' | 'not-writable';
export interface UpdateContext {
  readonly current: string;
  readonly platform: PackagePlatform;
  readonly arch: PackageArch;
  readonly failedVersion: string | null;
  readonly manual: boolean;
  readonly endpoint: UpdateEndpoint;
}

/** 1º passo: o release. latest = versão ≤ atual (nunca volta para trás); skip = rascunho, prerelease, tag fora de v<x.y.z> ou failedVersion num ciclo automático; manifest = buscar o manifesto do sistema (URL esperada e tamanho ≤ manifestBytes conferidos). */
export function planFromRelease(
  release: LatestRelease,
  ctx: UpdateContext,
):
  | { kind: 'latest'; version: string }
  | { kind: 'skip'; why: 'draft' | 'prerelease' | 'bad-tag' | 'failed-before' }
  | { kind: 'problem'; error: UpdateErrorKind; detail: string }
  | { kind: 'manifest'; version: string; url: string } {
  if (release.draft) return { kind: 'skip', why: 'draft' };
  if (release.prerelease) return { kind: 'skip', why: 'prerelease' };
  const tagged = /^v(.+)$/.exec(release.tag);
  const version = tagged ? parseVersion(tagged[1]!) : null;
  if (!tagged || !version || version.pre.length > 0) return { kind: 'skip', why: 'bad-tag' };
  const current = parseVersion(ctx.current);
  if (!current) return { kind: 'problem', error: 'release', detail: 'versão atual ilegível' };
  if (compareVersions(version, current) <= 0) return { kind: 'latest', version: ctx.current };
  if (!ctx.manual && ctx.failedVersion === tagged[1]) return { kind: 'skip', why: 'failed-before' };
  const name = updateManifestName(ctx.platform);
  const asset = release.assets.find((a) => a.name === name);
  if (!asset) return { kind: 'problem', error: 'no-manifest', detail: name };
  const url = expectedAssetUrl(ctx.endpoint, release.tag, name);
  if (asset.url !== url) return { kind: 'problem', error: 'release', detail: 'endereço do manifesto inesperado' };
  if (asset.size > UPDATE_LIMITS.manifestBytes) return { kind: 'problem', error: 'manifest', detail: 'manifesto grande demais' };
  return { kind: 'manifest', version: tagged[1]!, url };
}

/** 2º passo: o manifesto lido → o pacote da arquitetura com a URL esperada, que tem de estar nos assets com o mesmo tamanho. */
export function planFromManifest(
  text: string,
  release: LatestRelease,
  version: string,
  ctx: UpdateContext,
): { kind: 'problem'; error: UpdateErrorKind; detail: string } | { kind: 'download'; version: string; pkg: UpdatePackage; url: string; releasePage: string } {
  const parsed = parseUpdateManifest(text, { version, platform: ctx.platform });
  if (!parsed.ok) return { kind: 'problem', error: 'manifest', detail: parsed.problem };
  const pkg = parsed.manifest.packages.find((p) => p.arch === ctx.arch);
  if (!pkg) return { kind: 'problem', error: 'no-package', detail: ctx.arch };
  const asset = release.assets.find((a) => a.name === pkg.name);
  if (!asset) return { kind: 'problem', error: 'no-package', detail: pkg.name };
  const url = expectedAssetUrl(ctx.endpoint, release.tag, pkg.name);
  if (asset.url !== url) return { kind: 'problem', error: 'release', detail: 'endereço do pacote inesperado' };
  if (asset.size !== pkg.size) return { kind: 'problem', error: 'size', detail: 'o tamanho do release não é o do manifesto' };
  return { kind: 'download', version, pkg, url, releasePage: releasePageUrl(release.tag) };
}

export interface UpdateDownload {
  readonly version: string;
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}
export interface UpdateState {
  readonly failedVersion: string | null;
  readonly download: UpdateDownload | null;
}
export const EMPTY_UPDATE_STATE: UpdateState = { failedVersion: null, download: null };

/** O parcial descrito no state.json contra o pacote querido: mesmo nome, tamanho e sha256 → resume (bytes < size) ou verify (= size); outro pacote, bytes > size ou sem descrição → fresh. */
export function resumePlan(part: UpdateDownload | null, partBytes: number, want: UpdatePackage): { kind: 'fresh' } | { kind: 'resume'; from: number } | { kind: 'verify' } {
  if (!part || part.name !== want.name || part.size !== want.size || part.sha256 !== want.sha256) return { kind: 'fresh' };
  if (partBytes > want.size || partBytes <= 0) return { kind: 'fresh' };
  return partBytes === want.size ? { kind: 'verify' } : { kind: 'resume', from: partBytes };
}

const plainVersion = (v: unknown): v is string => typeof v === 'string' && (parseVersion(v)?.pre.length ?? 1) === 0;

/** updates/state.json: { version: 1, failedVersion, download }; ilegível, outra version ou campo inválido → o campo volta a null. Nunca lança. */
export function parseUpdateState(text: string | null): UpdateState {
  if (text === null) return EMPTY_UPDATE_STATE;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return EMPTY_UPDATE_STATE;
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return EMPTY_UPDATE_STATE;
  const o = json as Record<string, unknown>;
  if (o.version !== 1) return EMPTY_UPDATE_STATE;
  const failedVersion = plainVersion(o.failedVersion) ? o.failedVersion : null;
  let download: UpdateDownload | null = null;
  const d = o.download;
  if (typeof d === 'object' && d !== null && !Array.isArray(d)) {
    const x = d as Record<string, unknown>;
    if (
      plainVersion(x.version) &&
      typeof x.name === 'string' &&
      !/[/\\:\0]|\.\./.test(x.name) &&
      typeof x.size === 'number' &&
      Number.isInteger(x.size) &&
      x.size > 0 &&
      x.size <= UPDATE_LIMITS.packageBytes &&
      typeof x.sha256 === 'string' &&
      /^[0-9a-f]{64}$/.test(x.sha256)
    ) {
      download = { version: x.version, name: x.name, size: x.size, sha256: x.sha256 };
    }
  }
  return { failedVersion, download };
}
export function serializeUpdateState(s: UpdateState): string {
  return `${JSON.stringify({ version: 1, failedVersion: s.failedVersion, download: s.download }, null, 2)}\n`;
}

export type UpdateNotice =
  | { readonly kind: 'ready'; readonly version: string }
  | { readonly kind: 'blocked'; readonly version: string; readonly releasePage: string }
  | { readonly kind: 'failed'; readonly version: string; readonly releasePage: string };
export type UpdateNoticeAnswer = 'restart' | 'later' | 'open-release' | 'close';

export const UPDATE_TEXTS = {
  menu: 'Updates...',
  preference: 'Check for updates automatically',
  restartNow: 'Restart now',
  later: 'Later',
  openRelease: 'Open release page',
  close: 'Close',
} as const;

/** ready → "Flush x.y.z is ready to install", [Restart now, Later]; blocked/failed → a frase, [Open release page, Close]. */
export function noticeView(n: UpdateNotice): { text: string; buttons: readonly { answer: UpdateNoticeAnswer; label: string }[] } {
  if (n.kind === 'ready') {
    return {
      text: `${APP_NAME} ${n.version} is ready to install`,
      buttons: [
        { answer: 'restart', label: UPDATE_TEXTS.restartNow },
        { answer: 'later', label: UPDATE_TEXTS.later },
      ],
    };
  }
  return {
    text: n.kind === 'blocked' ? `${APP_NAME} ${n.version} is available, but this folder can't be updated by ${APP_NAME}. Download it from the release page.` : `${APP_NAME} ${n.version} could not be installed. Download it from the release page.`,
    buttons: [
      { answer: 'open-release', label: UPDATE_TEXTS.openRelease },
      { answer: 'close', label: UPDATE_TEXTS.close },
    ],
  };
}

export type UpdateCheckReply = { kind: 'latest'; version: string } | { kind: 'available'; version: string } | { kind: 'error'; message: string };
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
/** "You're using the latest version (x.y.z)" | "Flush x.y.z is available" | a mensagem (uma linha, sem "\n"). */
export function checkReplyText(r: UpdateCheckReply): string {
  if (r.kind === 'latest') return `You're using the latest version (${r.version})`;
  if (r.kind === 'available') return `${APP_NAME} ${r.version} is available`;
  return oneLine(r.message);
}

const ERROR_TEXTS: Readonly<Record<UpdateErrorKind, string>> = {
  offline: "Couldn't reach the update server.",
  http: 'The update server answered with an error.',
  'rate-limit': 'The update server is limiting requests. Try again later.',
  release: "The latest release couldn't be read.",
  'no-manifest': 'The latest release has no update information.',
  manifest: 'The update information of the latest release is not valid.',
  'no-package': 'The latest release has no package for this computer.',
  redirect: 'The download was redirected to a place that is not allowed.',
  size: 'The downloaded file has the wrong size.',
  hash: 'The downloaded file does not match its checksum.',
  extract: "The update couldn't be unpacked.",
  staged: 'The update did not pass the checks and was discarded.',
  disk: 'There is not enough disk space for the update.',
  'not-writable': "The program folder can't be written, so it can't be updated here.",
};
export function updateErrorText(error: UpdateErrorKind, detail?: string): string {
  return oneLine(detail ? `${ERROR_TEXTS[error]} (${detail})` : ERROR_TEXTS[error]);
}

const OFF_TEXTS: Readonly<Record<UpdateOffReason, string>> = {
  dev: 'Updates are off when running from source.',
  automation: 'Updates are off during automated runs.',
  platform: 'Updates are not available on this system.',
  'not-appimage': 'Updates need the AppImage package.',
  layout: 'Updates are off: the program is not in a folder of its own.',
  'temp-folder': 'Updates are off: the program is running from a temporary folder. Extract it first.',
  'bad-server': 'Updates are off: the test server address is not local.',
};
export function updateOffText(reason: UpdateOffReason): string {
  return OFF_TEXTS[reason];
}

/** Variáveis de automação que não seguem para a versão reaberta. */
const AUTOMATION_ENV = ['FLUSH_ACTIONS', 'FLUSH_SCREENSHOT', 'FLUSH_HONOR_ON_LAUNCH', 'FLUSH_SCALE', 'FLUSH_PROBE', 'ELECTRON_RUN_AS_NODE'];
/** O ambiente do ajudante e da versão reaberta: sem as variáveis de automação (lista na decisão 14). Devolve objeto novo. */
export function relaunchEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || AUTOMATION_ENV.includes(k)) continue;
    out[k] = v;
  }
  return out;
}
/** FLUSH_UPDATE_WAIT_PID inteiro > 0 → o pid; senão null. */
export function parseWaitPid(env: Readonly<Record<string, string | undefined>>): number | null {
  const v = env.FLUSH_UPDATE_WAIT_PID;
  if (v === undefined || !/^[0-9]{1,10}$/.test(v)) return null;
  const n = Number(v);
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}
