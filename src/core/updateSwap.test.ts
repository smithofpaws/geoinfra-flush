import { describe, expect, it } from 'vitest';
import { STAGED_MARKER, afterSwap, encodePowerShellCommand, linuxTarget, parseStagedMarker, parseSwapResult, safeZipEntryPath, simulatedTarget, stagedMarker, stagedPackageProblems, windowsHelperCommand, windowsHelperFileCommand, windowsSwapScript, windowsTarget } from './updateSwap';
import type { WindowsSwapPlan } from './updateSwap';

const HASH = 'c'.repeat(64);

describe('updateSwap: alvos', () => {
  it('windowsTarget: pastas irmãs .update e .old; recusa raiz do disco e nome que não é Flush.exe', () => {
    expect(windowsTarget('D:\\Ana\\Área de Trabalho\\Flush 0.10.0\\Flush.exe')).toEqual({
      kind: 'win',
      install: 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0',
      staged: 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0.update',
      old: 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0.old',
      exe: 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0\\Flush.exe',
    });
    expect(windowsTarget('D:\\Flush\\Flush.exe')?.old).toBe('D:\\Flush.old');
    expect(windowsTarget('\\\\srv\\share\\Flush\\Flush.exe')?.staged).toBe('\\\\srv\\share\\Flush.update');
    for (const bad of ['C:\\Flush.exe', 'C:\\x\\flush.exe', 'C:\\x\\Outro.exe', '\\\\srv\\share\\Flush.exe', '\\\\srv\\Flush.exe', 'relativo\\Flush.exe', 'C:/x/Flush.exe', 'C:\\x\\..\\Flush.exe', 'C:\\x\\\\Flush.exe', '', 'Flush.exe']) expect(windowsTarget(bad), bad).toBeNull();
  });

  it('linuxTarget: o preparo .<nome>.update na mesma pasta do APPIMAGE', () => {
    expect(linuxTarget('/opt/ana/Apps/Flush-0.10.0-x86_64.AppImage')).toEqual({ kind: 'linux', appImage: '/opt/ana/Apps/Flush-0.10.0-x86_64.AppImage', staged: '/opt/ana/Apps/.Flush-0.10.0-x86_64.AppImage.update' });
    expect(linuxTarget('/Flush.AppImage')?.staged).toBe('/.Flush.AppImage.update');
    for (const bad of ['Flush.AppImage', './Flush.AppImage', '/dir/', '', '/..']) expect(linuxTarget(bad), bad).toBeNull();
  });

  it('simulatedTarget põe tudo dentro de <temp>/flush-update-target', () => {
    const w = simulatedTarget('win', 'C:\\Temp\\t\\', '\\');
    expect(w).toMatchObject({ kind: 'win', install: 'C:\\Temp\\t\\flush-update-target\\Flush', staged: 'C:\\Temp\\t\\flush-update-target\\Flush.update', old: 'C:\\Temp\\t\\flush-update-target\\Flush.old' });
    expect(simulatedTarget('linux', '/tmp/x', '/')).toEqual({ kind: 'linux', appImage: '/tmp/x/flush-update-target/Flush.AppImage', staged: '/tmp/x/flush-update-target/.Flush.AppImage.update' });
  });
});

describe('updateSwap: zip e pasta preparada', () => {
  it('safeZipEntryPath recusa absoluto, letra de disco, contrabarra, dois-pontos, .., NUL e nomes reservados', () => {
    expect(safeZipEntryPath('Flush.exe')).toBe('Flush.exe');
    expect(safeZipEntryPath('resources/app.asar')).toBe('resources/app.asar');
    expect(safeZipEntryPath('locales/')).toBe('locales');
    expect(safeZipEntryPath('Área/ação.txt')).toBe('Área/ação.txt');
    for (const bad of ['', '/', '/etc/passwd', 'C:/x', 'c:x', 'a\\b', 'a:b', 'a\0b', '../x', 'a/../x', 'a/./b', './a', '..', 'a//b', 'CON', 'con.txt', 'a/NUL', 'a/aux.log', 'COM1', 'lpt9.x', 'a/b.', 'a/b ', 'a/ b ']) expect(safeZipEntryPath(bad), JSON.stringify(bad)).toBeNull();
    expect(safeZipEntryPath('console.txt')).toBe('console.txt');
    expect(safeZipEntryPath('com10')).toBe('com10');
  });

  it('stagedPackageProblems: executável ausente, de outra arquitetura, de console ou sem app.asar', () => {
    const files = ['Flush.exe', 'resources/app.asar', 'LICENSE.txt'];
    const exe = { format: 'pe', arch: 'x64', gui: true } as const;
    expect(stagedPackageProblems({ platform: 'win', arch: 'x64', files, executable: exe })).toEqual([]);
    expect(stagedPackageProblems({ platform: 'win', arch: 'x64', files: ['resources/app.asar'], executable: exe }).join()).toMatch(/falta o executável/);
    expect(stagedPackageProblems({ platform: 'win', arch: 'arm64', files, executable: exe }).join()).toMatch(/esperado arm64/);
    expect(stagedPackageProblems({ platform: 'win', arch: 'x64', files, executable: { ...exe, gui: false } }).join()).toMatch(/console/);
    expect(stagedPackageProblems({ platform: 'win', arch: 'x64', files: ['Flush.exe'], executable: exe }).join()).toMatch(/app\.asar/);
    expect(stagedPackageProblems({ platform: 'win', arch: 'x64', files, executable: null }).join()).toMatch(/não foi lido/);
    expect(stagedPackageProblems({ platform: 'win', arch: 'x64', files, executable: { format: 'elf', arch: 'x64', gui: null } }).join()).toMatch(/PE/);
  });

  it('o marcador da pasta preparada: ida e volta e malformado = null', () => {
    expect(STAGED_MARKER).toBe('.flush-update.json');
    expect(parseStagedMarker(stagedMarker('0.11.0', HASH))).toEqual({ version: '0.11.0', sha256: HASH });
    expect(parseStagedMarker('\uFEFF' + stagedMarker('0.11.0', HASH))?.version).toBe('0.11.0');
    for (const bad of [null, '', '{', '[]', JSON.stringify({ version: 'x', sha256: HASH }), JSON.stringify({ version: '1.0.0', sha256: 'zz' })]) expect(parseStagedMarker(bad)).toBeNull();
  });
});

describe('updateSwap: script do ajudante', () => {
  const plan = (over: Partial<WindowsSwapPlan> = {}): WindowsSwapPlan => ({
    pid: 4242,
    target: windowsTarget('D:\\Ana\\Área de Trabalho\\Flush 0.10.0\\Flush.exe')!,
    version: '0.11.0',
    restart: true,
    resultFile: 'D:\\Dados\\flush\\updates\\result.json',
    waitMs: 60_000,
    retryMs: 30_000,
    ...over,
  });

  it('windowsSwapScript: espera o PID, renomeia com novas tentativas, desfaz na falha, grava o resultado, reabre só com restart; aspas, ’, $, crase, espaço e acento; nunca Remove-Item', () => {
    const s = windowsSwapScript(plan());
    expect(s).toContain('$waitPid = 4242');
    expect(s).toContain("$install = 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0'");
    expect(s).toContain("$staged = 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0.update'");
    expect(s).toContain("$old = 'D:\\Ana\\Área de Trabalho\\Flush 0.10.0.old'");
    expect(s).toContain('$waitMs = 60000');
    expect(s).toContain('$retryMs = 30000');
    expect(s).toContain('WaitForExit');
    expect(s).toContain('Move-Item -LiteralPath');
    expect(s).toContain('Move-WithRetry $install $old');
    expect(s).toContain('Move-WithRetry $staged $install');
    expect(s).toContain('Move-WithRetry $old $install');
    expect(s).toContain('UTF8Encoding($false)');
    expect(s).toContain('$restart = $true');
    expect(s).toContain('Start-Process -FilePath $exe');
    expect(windowsSwapScript(plan({ restart: false }))).toContain('$restart = $false');
    expect(s).not.toMatch(/Remove-Item|Invoke-Expression|\biex\b|rmdir|\bdel\b/i);
    // Nenhum caminho fora do plano: só os da pasta e o do resultado aparecem como literal.
    const literals = [...s.matchAll(/= '((?:[^']|'')*)'/g)].map((m) => m[1]!);
    for (const lit of literals) {
      if (/[\\/]/.test(lit)) expect([plan().target.install, plan().target.staged, plan().target.old, plan().target.exe, plan().resultFile]).toContain(lit);
    }
  });

  it('windowsSwapScript dobra as aspas simples (inclusive as tipográficas) e deixa $ e crase como texto', () => {
    const target = { kind: 'win', install: "C:\\O'Neil ‘a’ ‚b‛\\$x`y\\Flush 1", staged: "C:\\O'Neil ‘a’ ‚b‛\\$x`y\\Flush 1.update", old: "C:\\O'Neil ‘a’ ‚b‛\\$x`y\\Flush 1.old", exe: "C:\\O'Neil ‘a’ ‚b‛\\$x`y\\Flush 1\\Flush.exe" } as const;
    const s = windowsSwapScript(plan({ target }));
    expect(s).toContain("$install = 'C:\\O''Neil ‘‘a’’ ‚‚b‛‛\\$x`y\\Flush 1'");
    // Dentro do literal de aspas simples nada é expandido: o $x e a crase só aparecem ali.
    expect(s.split('\r\n').filter((l) => l.includes('$x`y'))).toHaveLength(4);
  });

  it('encodePowerShellCommand e windowsHelperCommand: base64 do UTF-16LE, powershell.exe do SystemRoot', () => {
    const b64 = encodePowerShellCommand('é€');
    expect(b64).toBe('6QCsIA==');
    const cmd = windowsHelperCommand('C:\\Windows\\', 'Write-Output 1');
    expect(cmd.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(cmd.args.slice(0, 7)).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand']);
    expect(Buffer.from(cmd.args[7]!, 'base64').toString('utf16le')).toBe('Write-Output 1');
  });

  it('windowsHelperFileCommand: -File com o caminho do .ps1, linha curta', () => {
    const cmd = windowsHelperFileCommand('C:\\Windows', 'C:\\d\\updates\\swap.ps1');
    expect(cmd.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(cmd.args.slice(-2)).toEqual(['-File', 'C:\\d\\updates\\swap.ps1']);
  });

  it('parseSwapResult e afterSwap: limpeza, falha e nada', () => {
    const ok = JSON.stringify({ ok: true, version: '0.11.0', step: 'done', message: '', restart: true });
    expect(parseSwapResult('\uFEFF' + ok)).toEqual({ ok: true, version: '0.11.0', step: 'done', message: '', restart: true });
    for (const bad of [null, '', '{', '[]', JSON.stringify({ ok: 1, version: '0.11.0', step: 'done', message: '', restart: true }), JSON.stringify({ ok: true, version: 'x', step: 'done', message: '', restart: true }), JSON.stringify({ ok: true, version: '0.11.0', step: 'outro', message: '', restart: true })]) expect(parseSwapResult(bad)).toBeNull();
    const good = parseSwapResult(ok)!;
    expect(afterSwap(good, '0.11.0')).toEqual({ kind: 'cleanup', version: '0.11.0' });
    expect(afterSwap(good, '0.10.0')).toEqual({ kind: 'failed', version: '0.11.0' });
    expect(afterSwap({ ...good, ok: false, step: 'move-old' }, '0.10.0')).toEqual({ kind: 'failed', version: '0.11.0' });
    expect(afterSwap(null, '0.10.0')).toEqual({ kind: 'none' });
  });
});
