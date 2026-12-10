import { describe, expect, it } from 'vitest';
import { PACKAGE_ARCHES, UPDATE_LIMITS, buildUpdateManifest, compareVersions, packageFileName, parseUpdateManifest, parseVersion, updateManifestName } from './packaging';
import type { UpdatePackage } from './packaging';
import { EMPTY_UPDATE_STATE, checkReplyText, expectedAssetUrl, isAllowedUpdateUrl, isReleasePageUrl, latestReleaseUrl, loopbackOrigin, noticeView, parseLatestRelease, parseUpdateState, parseWaitPid, planFromManifest, planFromRelease, relaunchEnv, releasePageUrl, resumePlan, serializeUpdateState, updateErrorText, updateMode, updateOffText } from './update';
import type { LatestRelease, UpdateContext, UpdateEndpoint, UpdateEnvironment } from './update';

const GITHUB: UpdateEndpoint = { kind: 'github', apiBase: 'https://api.github.com', downloadBase: 'https://github.com', testOrigin: null };
const TEST: UpdateEndpoint = { kind: 'test', apiBase: 'http://127.0.0.1:4000', downloadBase: 'http://127.0.0.1:4000', testOrigin: 'http://127.0.0.1:4000' };
const HASH = 'a'.repeat(64);
const ver = (s: string) => parseVersion(s)!;

const pkgFor = (platform: 'win' | 'linux', version: string, size = 1000): UpdatePackage[] => PACKAGE_ARCHES.map((arch) => ({ arch, name: packageFileName(platform, arch, version), size, sha256: HASH }));

function releaseFor(tag: string, platform: 'win' | 'linux' = 'win', endpoint: UpdateEndpoint = GITHUB, extra: Partial<LatestRelease> = {}): LatestRelease {
  const v = tag.slice(1);
  const assets = [
    { name: updateManifestName(platform), size: 600, url: expectedAssetUrl(endpoint, tag, updateManifestName(platform)) },
    ...pkgFor(platform, v).map((p) => ({ name: p.name, size: p.size, url: expectedAssetUrl(endpoint, tag, p.name) })),
  ];
  return { tag, draft: false, prerelease: false, assets, ...extra };
}
const ctx = (over: Partial<UpdateContext> = {}): UpdateContext => ({ current: '0.10.0', platform: 'win', arch: 'x64', failedVersion: null, manual: false, endpoint: GITHUB, ...over });

describe('versões e manifesto', () => {
  it('parseVersion e compareVersions: semver, pré-lançamento antes da versão, partes longas ou com zero à esquerda recusadas', () => {
    expect(parseVersion('0.11.0')).toEqual({ major: 0, minor: 11, patch: 0, pre: [] });
    expect(parseVersion('1.2.3-beta.2')).toEqual({ major: 1, minor: 2, patch: 3, pre: ['beta', 2] });
    for (const bad of ['', '1', '1.2', '1.2.3.4', '01.2.3', '1.02.3', '1.2.1234567', 'v1.2.3', '1.2.3-', '1.2.3-a..b', '1.2.3-01', '1.2.3+x', ' 1.2.3', '1.2.3\n']) expect(parseVersion(bad), bad).toBeNull();
    expect(compareVersions(ver('0.11.0'), ver('0.10.9'))).toBeGreaterThan(0);
    expect(compareVersions(ver('0.9.0'), ver('0.10.0'))).toBeLessThan(0);
    expect(compareVersions(ver('1.0.0'), ver('1.0.0'))).toBe(0);
    expect(compareVersions(ver('1.0.0-rc.1'), ver('1.0.0'))).toBeLessThan(0);
    expect(compareVersions(ver('1.0.0-alpha'), ver('1.0.0-alpha.1'))).toBeLessThan(0);
    expect(compareVersions(ver('1.0.0-alpha.2'), ver('1.0.0-alpha.10'))).toBeLessThan(0);
    expect(compareVersions(ver('1.0.0-1'), ver('1.0.0-alpha'))).toBeLessThan(0);
    expect(compareVersions(ver('1.0.0-beta'), ver('1.0.0-alpha'))).toBeGreaterThan(0);
  });

  it('parseUpdateManifest lê versão e, por pacote, nome, tamanho e SHA-256 (ida e volta com buildUpdateManifest)', () => {
    for (const platform of ['win', 'linux'] as const) {
      const text = buildUpdateManifest('0.11.0', platform, pkgFor(platform, '0.11.0', 123_456_789));
      expect(text.endsWith('}\n')).toBe(true);
      const r = parseUpdateManifest(text, { version: '0.11.0', platform });
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.manifest.packages).toEqual(pkgFor(platform, '0.11.0', 123_456_789));
        expect(r.manifest.version).toBe('0.11.0');
      }
    }
    expect(updateManifestName('win')).toBe('Flush-update-win.json');
    expect(updateManifestName('linux')).toBe('Flush-update-linux.json');
    // Campo a mais é ignorado.
    const withExtra = JSON.stringify({ ...JSON.parse(buildUpdateManifest('0.11.0', 'win', pkgFor('win', '0.11.0'))), extra: 1 });
    expect(parseUpdateManifest(withExtra, { version: '0.11.0', platform: 'win' }).ok).toBe(true);
  });

  const manifestObject = () => JSON.parse(buildUpdateManifest('0.11.0', 'win', pkgFor('win', '0.11.0'))) as Record<string, any>;
  const parse = (o: unknown, over: { version?: string; platform?: 'win' | 'linux' } = {}) => parseUpdateManifest(typeof o === 'string' ? o : JSON.stringify(o), { version: over.version ?? '0.11.0', platform: over.platform ?? 'win' });

  it('parseUpdateManifest recusa manifesto hostil: tamanho absurdo, nome com caminho, hash inválido, versão inválida, plataforma trocada, arch repetida, texto acima de 64 KiB', () => {
    const mut = (f: (m: Record<string, any>) => void) => {
      const m = manifestObject();
      f(m);
      return m;
    };
    const cases: [string, unknown][] = [
      ['json', '{nope'],
      ['array', '[]'],
      ['format', mut((m) => (m.format = 2))],
      ['app', mut((m) => (m.app = 'Outro'))],
      ['versão inválida', mut((m) => (m.version = '1.x'))],
      ['pré-lançamento', mut((m) => (m.version = '0.11.0-rc.1'))],
      ['versão diferente da esperada', mut((m) => (m.version = '0.12.0'))],
      ['plataforma', mut((m) => (m.platform = 'linux'))],
      ['sem pacotes', mut((m) => (m.packages = []))],
      ['pacotes demais', mut((m) => (m.packages = [...m.packages, ...m.packages, ...m.packages]))],
      ['arch repetida', mut((m) => (m.packages = [m.packages[0], m.packages[0]]))],
      ['arch desconhecida', mut((m) => (m.packages[0].arch = 'ia32'))],
      ['nome com caminho', mut((m) => (m.packages[0].name = '../Flush-0.11.0-win-x64.zip'))],
      ['nome com contrabarra', mut((m) => (m.packages[0].name = 'x\\Flush-0.11.0-win-x64.zip'))],
      ['nome com dois-pontos', mut((m) => (m.packages[0].name = 'C:Flush-0.11.0-win-x64.zip'))],
      ['nome diferente do esperado', mut((m) => (m.packages[0].name = 'Flush-0.11.0-win-arm64.zip'))],
      ['tamanho zero', mut((m) => (m.packages[0].size = 0))],
      ['tamanho fracionário', mut((m) => (m.packages[0].size = 1.5))],
      ['tamanho absurdo', mut((m) => (m.packages[0].size = UPDATE_LIMITS.packageBytes + 1))],
      ['tamanho em texto', mut((m) => (m.packages[0].size = '10'))],
      ['hash curto', mut((m) => (m.packages[0].sha256 = 'abc'))],
      ['hash maiúsculo', mut((m) => (m.packages[0].sha256 = 'A'.repeat(64)))],
      ['hash não hexadecimal', mut((m) => (m.packages[0].sha256 = 'g'.repeat(64)))],
    ];
    for (const [why, input] of cases) expect(parse(input).ok, why).toBe(false);
    expect(parse(manifestObject(), { platform: 'linux' }).ok).toBe(false);
    const big = JSON.stringify({ ...manifestObject(), pad: 'x'.repeat(UPDATE_LIMITS.manifestBytes) });
    const r = parse(big);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toMatch(/grande/);
  });

  it('buildUpdateManifest lança com entrada que o parse recusaria', () => {
    expect(() => buildUpdateManifest('0.11.0', 'win', [{ arch: 'x64', name: 'Flush-0.11.0-win-x64.zip', size: 0, sha256: HASH }])).toThrow();
    expect(() => buildUpdateManifest('0.11.0', 'win', [{ arch: 'x64', name: 'qualquer.zip', size: 1, sha256: HASH }])).toThrow();
    expect(() => buildUpdateManifest('0.11.0', 'win', [{ arch: 'x64', name: 'Flush-0.11.0-win-x64.zip', size: 1, sha256: 'xyz' }])).toThrow();
    expect(() => buildUpdateManifest('0.11.0-rc.1', 'win', pkgFor('win', '0.11.0-rc.1'))).toThrow();
    expect(() => buildUpdateManifest('0.11.0', 'win', [])).toThrow();
  });
});

describe('release e planos', () => {
  it('planFromRelease nunca volta para trás: versão igual ou menor = latest; build local maior que o release = latest', () => {
    expect(planFromRelease(releaseFor('v0.10.0'), ctx())).toEqual({ kind: 'latest', version: '0.10.0' });
    expect(planFromRelease(releaseFor('v0.9.0'), ctx())).toEqual({ kind: 'latest', version: '0.10.0' });
    expect(planFromRelease(releaseFor('v0.10.0'), ctx({ current: '0.12.0-dev' }))).toEqual({ kind: 'latest', version: '0.12.0-dev' });
    const up = planFromRelease(releaseFor('v0.11.0'), ctx());
    expect(up).toEqual({ kind: 'manifest', version: '0.11.0', url: 'https://github.com/smithofpaws/geoinfra-flush/releases/download/v0.11.0/Flush-update-win.json' });
  });

  it('planFromRelease ignora draft, prerelease e tag com sufixo; failedVersion só no ciclo automático', () => {
    expect(planFromRelease(releaseFor('v0.11.0', 'win', GITHUB, { draft: true }), ctx())).toEqual({ kind: 'skip', why: 'draft' });
    expect(planFromRelease(releaseFor('v0.11.0', 'win', GITHUB, { prerelease: true }), ctx())).toEqual({ kind: 'skip', why: 'prerelease' });
    for (const tag of ['v0.11.0-rc.1', '0.11.0', 'v0.11', 'latest', 'v0.11.0x']) expect(planFromRelease({ ...releaseFor('v0.11.0'), tag }, ctx()), tag).toEqual({ kind: 'skip', why: 'bad-tag' });
    expect(planFromRelease(releaseFor('v0.11.0'), ctx({ failedVersion: '0.11.0' }))).toEqual({ kind: 'skip', why: 'failed-before' });
    expect(planFromRelease(releaseFor('v0.11.0'), ctx({ failedVersion: '0.11.0', manual: true })).kind).toBe('manifest');
    expect(planFromRelease(releaseFor('v0.12.0'), ctx({ failedVersion: '0.11.0' })).kind).toBe('manifest');
  });

  it('planFromRelease: release sem manifesto, com endereço trocado ou manifesto grande demais', () => {
    const r = releaseFor('v0.11.0');
    expect(planFromRelease({ ...r, assets: r.assets.filter((a) => !a.name.endsWith('.json')) }, ctx())).toMatchObject({ kind: 'problem', error: 'no-manifest' });
    expect(planFromRelease({ ...r, assets: r.assets.map((a) => (a.name.endsWith('.json') ? { ...a, url: 'https://evil.example/x.json' } : a)) }, ctx())).toMatchObject({ kind: 'problem', error: 'release' });
    expect(planFromRelease({ ...r, assets: r.assets.map((a) => (a.name.endsWith('.json') ? { ...a, size: UPDATE_LIMITS.manifestBytes + 1 } : a)) }, ctx())).toMatchObject({ kind: 'problem', error: 'manifest' });
  });

  it('planFromManifest escolhe o pacote do sistema e da arquitetura: win x64/arm64 zip, linux x86_64/arm64 AppImage', () => {
    for (const platform of ['win', 'linux'] as const) {
      const release = releaseFor('v0.11.0', platform);
      const text = buildUpdateManifest('0.11.0', platform, pkgFor(platform, '0.11.0'));
      for (const arch of PACKAGE_ARCHES) {
        const plan = planFromManifest(text, release, '0.11.0', ctx({ platform, arch }));
        expect(plan.kind).toBe('download');
        if (plan.kind === 'download') {
          expect(plan.pkg.name).toBe(packageFileName(platform, arch, '0.11.0'));
          expect(plan.url).toBe(expectedAssetUrl(GITHUB, 'v0.11.0', plan.pkg.name));
          expect(plan.releasePage).toBe('https://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0');
        }
      }
    }
    expect(packageFileName('win', 'x64', '1.0.0')).toMatch(/\.zip$/);
    expect(packageFileName('linux', 'x64', '1.0.0')).toMatch(/x86_64\.AppImage$/);
  });

  it('planFromManifest: sem o pacote da arquitetura, manifesto inválido, tamanho ou endereço divergentes', () => {
    const release = releaseFor('v0.11.0');
    const onlyX64 = buildUpdateManifest('0.11.0', 'win', [pkgFor('win', '0.11.0')[0]!]);
    expect(planFromManifest(onlyX64, release, '0.11.0', ctx({ arch: 'arm64' }))).toMatchObject({ kind: 'problem', error: 'no-package' });
    expect(planFromManifest('{', release, '0.11.0', ctx())).toMatchObject({ kind: 'problem', error: 'manifest' });
    const text = buildUpdateManifest('0.11.0', 'win', pkgFor('win', '0.11.0'));
    expect(planFromManifest(text, { ...release, assets: release.assets.map((a) => (a.name.endsWith('x64.zip') ? { ...a, size: 7 } : a)) }, '0.11.0', ctx())).toMatchObject({ kind: 'problem', error: 'size' });
    expect(planFromManifest(text, { ...release, assets: release.assets.map((a) => (a.name.endsWith('x64.zip') ? { ...a, url: 'https://github.com/outro/repo/releases/download/v0.11.0/' + a.name } : a)) }, '0.11.0', ctx())).toMatchObject({ kind: 'problem', error: 'release' });
    expect(planFromManifest(text, { ...release, assets: release.assets.filter((a) => !a.name.endsWith('x64.zip')) }, '0.11.0', ctx())).toMatchObject({ kind: 'problem', error: 'no-package' });
  });

  it('parseLatestRelease recusa campos com tipo errado e lista acima de 100 assets', () => {
    const good = { tag_name: 'v0.11.0', draft: false, prerelease: false, assets: [{ name: 'a', size: 1, browser_download_url: 'https://x' }] };
    const r = parseLatestRelease(good);
    expect(r.ok && r.release.assets[0]).toEqual({ name: 'a', size: 1, url: 'https://x' });
    for (const bad of [null, [], 'x', { ...good, tag_name: 5 }, { ...good, tag_name: '' }, { ...good, draft: 'no' }, { ...good, prerelease: undefined }, { ...good, assets: 'x' }, { ...good, assets: [{ name: 1, size: 1, browser_download_url: 'x' }] }, { ...good, assets: [{ name: 'a', size: -1, browser_download_url: 'x' }] }, { ...good, assets: [{ name: 'a', size: 1.5, browser_download_url: 'x' }] }, { ...good, assets: [{ name: 'a', size: 1 }] }, { ...good, assets: Array.from({ length: 101 }, () => good.assets[0]) }]) {
      expect(parseLatestRelease(bad).ok).toBe(false);
    }
    expect(parseLatestRelease({ ...good, assets: Array.from({ length: 100 }, () => good.assets[0]) }).ok).toBe(true);
  });

  it('resumePlan: mesmo pacote retoma ou confere; outro pacote, versão antiga ou parcial maior = do zero', () => {
    const want = pkgFor('win', '0.11.0', 1000)[0]!;
    const part = { version: '0.11.0', name: want.name, size: 1000, sha256: HASH };
    expect(resumePlan(part, 400, want)).toEqual({ kind: 'resume', from: 400 });
    expect(resumePlan(part, 1000, want)).toEqual({ kind: 'verify' });
    expect(resumePlan(part, 1001, want)).toEqual({ kind: 'fresh' });
    expect(resumePlan(part, 0, want)).toEqual({ kind: 'fresh' });
    expect(resumePlan(null, 400, want)).toEqual({ kind: 'fresh' });
    expect(resumePlan({ ...part, name: pkgFor('win', '0.10.5')[0]!.name }, 400, want)).toEqual({ kind: 'fresh' });
    expect(resumePlan({ ...part, sha256: 'b'.repeat(64) }, 400, want)).toEqual({ kind: 'fresh' });
    expect(resumePlan({ ...part, size: 999 }, 400, want)).toEqual({ kind: 'fresh' });
  });

  it('o estado gravado: ida e volta e campos inválidos voltam a null sem lançar', () => {
    const s = { failedVersion: '0.11.0', download: { version: '0.12.0', name: packageFileName('win', 'x64', '0.12.0'), size: 5, sha256: HASH } };
    expect(parseUpdateState(serializeUpdateState(s))).toEqual(s);
    expect(parseUpdateState(null)).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState('{lixo')).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState('[]')).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState(JSON.stringify({ version: 2, failedVersion: '1.0.0', download: null }))).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState(JSON.stringify({ version: 1, failedVersion: 'x', download: { ...s.download, name: '../x.zip' } }))).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState(JSON.stringify({ version: 1, failedVersion: '1.0.0-rc.1', download: { ...s.download, size: 0 } }))).toEqual(EMPTY_UPDATE_STATE);
    expect(parseUpdateState(JSON.stringify({ version: 1, failedVersion: '1.0.0', download: { ...s.download, sha256: 'zz' } }))).toEqual({ failedVersion: '1.0.0', download: null });
  });
});

describe('modo, endereços, aviso e textos', () => {
  const win: UpdateEnvironment = { packaged: true, platform: 'win32', execPath: 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0\\Flush.exe', appImage: null, batch: false, e2e: false, server: undefined, tempDirs: ['D:\\Temp'], ignoreCase: true };
  const linux: UpdateEnvironment = { ...win, platform: 'linux', execPath: '/tmp/.mount_x/flush', appImage: '/opt/ana/Flush-0.10.0-x86_64.AppImage', tempDirs: ['/tmp'], ignoreCase: false };
  const off = (reason: string) => ({ kind: 'off', reason });

  it('updateMode: dev, lote, e2e sem servidor, Linux sem APPIMAGE, pasta temporária e servidor fora de loopback = off; pacote = live no GitHub; e2e com loopback = simulate', () => {
    expect(updateMode(win)).toEqual({ kind: 'live', endpoint: GITHUB, apply: 'real', timers: true });
    expect(updateMode(linux)).toEqual({ kind: 'live', endpoint: GITHUB, apply: 'real', timers: true });
    expect(updateMode({ ...win, packaged: false })).toEqual(off('dev'));
    expect(updateMode({ ...win, batch: true })).toEqual(off('automation'));
    expect(updateMode({ ...win, batch: true, server: 'http://127.0.0.1:4000' })).toEqual(off('automation'));
    expect(updateMode({ ...win, e2e: true })).toEqual(off('automation'));
    expect(updateMode({ ...win, packaged: false, e2e: true })).toEqual(off('automation'));
    // fora de um AppImage (desempacotado ou dev) a atualização fica off.
    expect(updateMode({ ...linux, appImage: null })).toEqual(off('not-appimage'));
    expect(updateMode({ ...linux, appImage: 'relativo.AppImage' })).toEqual(off('not-appimage'));
    expect(updateMode({ ...win, execPath: 'C:\\Programas\\Outro.exe' })).toEqual(off('layout'));
    expect(updateMode({ ...win, execPath: 'C:\\Flush.exe' })).toEqual(off('layout'));
    expect(updateMode({ ...win, execPath: 'D:\\Temp\\Temp1_Flush.zip\\Flush.exe' })).toEqual(off('temp-folder'));
    expect(updateMode({ ...win, platform: 'darwin' })).toEqual(off('platform'));
    for (const server of ['https://example.com', 'http://127.0.0.1', 'http://127.0.0.1:4000/x', 'http://evil.com:4000', 'http://127.0.0.1.evil.com:4000', 'ftp://127.0.0.1:4000', '', 'http://127.0.0.1:99999']) {
      expect(updateMode({ ...win, server }), server).toEqual(off('bad-server'));
      expect(updateMode({ ...win, packaged: false, e2e: true, server }), server).toEqual(off('bad-server'));
    }
    const test = (origin: string) => ({ kind: 'test', apiBase: origin, downloadBase: origin, testOrigin: origin });
    expect(updateMode({ ...win, server: 'http://127.0.0.1:4000' })).toEqual({ kind: 'live', endpoint: test('http://127.0.0.1:4000'), apply: 'real', timers: true });
    expect(updateMode({ ...win, packaged: false, e2e: true, server: 'http://localhost:5123' })).toEqual({ kind: 'live', endpoint: test('http://localhost:5123'), apply: 'simulate', timers: false });
    expect(updateMode({ ...win, packaged: false, e2e: false, server: 'http://[::1]:5123' })).toEqual(off('dev'));
    expect(loopbackOrigin(undefined)).toBeNull();
    expect(loopbackOrigin('https://[::1]:8080')).toBe('https://[::1]:8080');
  });

  it('isAllowedUpdateUrl: só https e hosts do GitHub; no endpoint de teste só a origem dele', () => {
    for (const ok of ['https://github.com/a/b', 'https://api.github.com/repos/x', 'https://objects.githubusercontent.com/x?y=1', 'https://release-assets.githubusercontent.com/z']) expect(isAllowedUpdateUrl(ok, GITHUB), ok).toBe(true);
    for (const bad of ['http://github.com/a', 'https://evil.com/a', 'https://github.com.evil.com/a', 'https://evilgithubusercontent.com/a', 'https://user:pw@github.com/a', 'https://github.com:8443/a', 'file:///c:/x', 'javascript:1', 'não é url', 'http://127.0.0.1:4000/x', '']) expect(isAllowedUpdateUrl(bad, GITHUB), bad).toBe(false);
    expect(isAllowedUpdateUrl('http://127.0.0.1:4000/releases/latest', TEST)).toBe(true);
    expect(isAllowedUpdateUrl('http://127.0.0.1:4001/x', TEST)).toBe(false);
    expect(isAllowedUpdateUrl('https://github.com/a', TEST)).toBe(false);
    expect(isAllowedUpdateUrl('http://localhost:4000/x', TEST)).toBe(false);
  });

  it('as URLs do release e da página são montadas pelo core', () => {
    expect(latestReleaseUrl(GITHUB)).toBe('https://api.github.com/repos/smithofpaws/geoinfra-flush/releases/latest');
    expect(latestReleaseUrl(TEST)).toBe('http://127.0.0.1:4000/repos/smithofpaws/geoinfra-flush/releases/latest');
    expect(releasePageUrl('v0.11.0')).toBe('https://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0');
    expect(isReleasePageUrl('https://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0')).toBe(true);
    for (const bad of ['https://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0/../../x', 'https://github.com/outro/repo/releases/tag/v0.11.0', 'http://github.com/smithofpaws/geoinfra-flush/releases/tag/v0.11.0', 'https://github.com/smithofpaws/geoinfra-flush/releases/tag/latest', 'https://evil.com/']) expect(isReleasePageUrl(bad), bad).toBe(false);
  });

  it('noticeView: ready = "Flush x.y.z is ready to install" com Restart now e Later; blocked e failed com Open release page e Close', () => {
    expect(noticeView({ kind: 'ready', version: '0.11.0' })).toEqual({
      text: 'Flush 0.11.0 is ready to install',
      buttons: [
        { answer: 'restart', label: 'Restart now' },
        { answer: 'later', label: 'Later' },
      ],
    });
    for (const kind of ['blocked', 'failed'] as const) {
      const v = noticeView({ kind, version: '0.11.0', releasePage: releasePageUrl('v0.11.0') });
      expect(v.text).toContain('0.11.0');
      expect(v.text).not.toContain('\n');
      expect(v.buttons.map((b) => b.answer)).toEqual(['open-release', 'close']);
      expect(v.buttons.map((b) => b.label)).toEqual(['Open release page', 'Close']);
    }
  });

  it('checkReplyText: as três respostas em uma linha', () => {
    expect(checkReplyText({ kind: 'latest', version: '0.10.0' })).toBe("You're using the latest version (0.10.0)");
    expect(checkReplyText({ kind: 'available', version: '0.11.0' })).toBe('Flush 0.11.0 is available');
    expect(checkReplyText({ kind: 'error', message: 'linha 1\nlinha 2\r\n  fim' })).toBe('linha 1 linha 2 fim');
    expect(updateErrorText('offline')).not.toContain('\n');
    expect(updateErrorText('hash', 'a\nb')).toBe('The downloaded file does not match its checksum. (a b)');
    expect(updateOffText('dev')).toMatch(/source/);
  });

  it('relaunchEnv tira só as variáveis de automação e parseWaitPid aceita só inteiro positivo', () => {
    const env = { FLUSH_ACTIONS: 'x', FLUSH_SCREENSHOT: 'y', FLUSH_HONOR_ON_LAUNCH: '1', FLUSH_SCALE: '2', FLUSH_PROBE: '1', ELECTRON_RUN_AS_NODE: '1', FLUSH_USER_DATA: 'd', FLUSH_UPDATE_SERVER: 's', FLUSH_UPDATE_LOG: 'l', PATH: 'p', VAZIA: undefined };
    const out = relaunchEnv(env);
    expect(out).toEqual({ FLUSH_USER_DATA: 'd', FLUSH_UPDATE_SERVER: 's', FLUSH_UPDATE_LOG: 'l', PATH: 'p' });
    expect(out).not.toBe(env);
    expect(parseWaitPid({ FLUSH_UPDATE_WAIT_PID: '4242' })).toBe(4242);
    for (const bad of [undefined, '', '0', '-5', '12a', '1.5', ' 7', '99999999999']) expect(parseWaitPid({ FLUSH_UPDATE_WAIT_PID: bad }), String(bad)).toBeNull();
  });
});
