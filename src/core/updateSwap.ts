// A troca de versão do Flush: alvos no disco, entrada segura de zip, conferência da pasta preparada, marcador e o script do
// ajudante do Windows. Só operações de texto (sem node:path) e nenhuma E/S: o src/main/updater.ts e o updateZip.ts executam.
import type { BinaryInfo } from './packageFormats';
import { APP_NAME, executableName, parseVersion } from './packaging';
import type { PackageArch, PackagePlatform } from './packaging';

export interface WindowsTarget {
  readonly kind: 'win';
  readonly install: string;
  readonly staged: string;
  readonly old: string;
  readonly exe: string;
}
export interface LinuxTarget {
  readonly kind: 'linux';
  readonly appImage: string;
  readonly staged: string;
}

/** "<pai>\\<pasta>\\Flush.exe" → install, "<pai>\\<pasta>.update", "<pai>\\<pasta>.old". null: nome ≠ Flush.exe (sem caso), pasta na raiz do disco ou do compartilhamento UNC. */
export function windowsTarget(execPath: string): WindowsTarget | null {
  if (execPath.includes('/') || execPath.includes('\0')) return null;
  let parts: string[];
  if (execPath.startsWith('\\\\')) {
    // UNC: \\servidor\compartilhamento\pasta\Flush.exe (a pasta não pode ser o próprio compartilhamento).
    parts = execPath.slice(2).split('\\');
    if (parts.length < 4) return null;
  } else {
    if (!/^[A-Za-z]:\\/.test(execPath)) return null;
    parts = execPath.slice(3).split('\\');
    if (parts.length < 2) return null;
  }
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  if (parts[parts.length - 1] !== executableName('win')) return null;
  const install = execPath.slice(0, execPath.length - executableName('win').length - 1);
  return { kind: 'win', install, staged: `${install}.update`, old: `${install}.old`, exe: execPath };
}

/** "/dir/Flush-x.AppImage" → staged "/dir/.Flush-x.AppImage.update". null se não é caminho absoluto. */
export function linuxTarget(appImage: string): LinuxTarget | null {
  if (!appImage.startsWith('/') || appImage.endsWith('/') || appImage.includes('\0')) return null;
  const cut = appImage.lastIndexOf('/');
  const dir = appImage.slice(0, cut + 1);
  const base = appImage.slice(cut + 1);
  if (base === '' || base === '.' || base === '..') return null;
  return { kind: 'linux', appImage, staged: `${dir}.${base}.update` };
}

/** Em simulate: os mesmos caminhos dentro de <temp>/flush-update-target (nada fora da pasta temporária do teste). */
export function simulatedTarget(platform: PackagePlatform, tempDir: string, sep: '\\' | '/'): WindowsTarget | LinuxTarget {
  const base = `${tempDir.replace(/[\\/]+$/, '')}${sep}flush-update-target`;
  if (platform === 'win') {
    const install = `${base}${sep}${APP_NAME}`;
    return { kind: 'win', install, staged: `${install}.update`, old: `${install}.old`, exe: `${install}${sep}${executableName('win')}` };
  }
  return linuxTarget(`${base}${sep}${APP_NAME}.AppImage`)!;
}

const RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/** Nome de entrada do zip → caminho relativo com "/"; null: vazio, absoluto, letra de disco, "\\", ":", NUL, segmento "." ou "..", nome reservado do Windows (CON, PRN, AUX, NUL, COM1-9, LPT1-9, com ou sem extensão). */
export function safeZipEntryPath(name: string): string | null {
  if (name === '' || name.startsWith('/') || /^[A-Za-z]:/.test(name) || /[\\:\0]/.test(name)) return null;
  const trimmed = name.endsWith('/') ? name.slice(0, -1) : name;
  if (trimmed === '') return null;
  const segments = trimmed.split('/');
  for (const s of segments) {
    if (s === '' || s === '.' || s === '..') return null;
    // O Windows não cria nome terminado em ponto ou espaço (e o troca por outro).
    if (/[. ]$/.test(s)) return null;
    if (RESERVED_NAME.test(s.split('.')[0]!.trimEnd())) return null;
  }
  return segments.join('/');
}

/** A pasta preparada: executável presente (Flush.exe | flush), formato e arquitetura certos, de janela (PE), resources/app.asar presente. */
export function stagedPackageProblems(listing: { platform: PackagePlatform; arch: PackageArch; files: readonly string[]; executable: BinaryInfo | null }): string[] {
  const problems: string[] = [];
  const exe = executableName(listing.platform);
  if (!listing.files.includes(exe)) problems.push(`falta o executável ${exe}`);
  const info = listing.executable;
  if (!info) problems.push(`o cabeçalho de ${exe} não foi lido`);
  else {
    const format = listing.platform === 'win' ? 'pe' : 'elf';
    if (info.format !== format) problems.push(`${exe} não é ${format.toUpperCase()}`);
    else if (info.arch !== listing.arch) problems.push(`${exe} é ${info.arch}, esperado ${listing.arch}`);
    if (listing.platform === 'win' && info.format === 'pe' && info.gui === false) problems.push(`${exe} é de console`);
  }
  if (!listing.files.includes('resources/app.asar')) problems.push('falta resources/app.asar');
  return problems;
}

export const STAGED_MARKER = '.flush-update.json';
export function stagedMarker(version: string, sha256: string): string {
  return `${JSON.stringify({ version, sha256 })}\n`;
}
export function parseStagedMarker(text: string | null): { version: string; sha256: string } | null {
  if (text === null) return null;
  try {
    const o = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
    if (typeof o !== 'object' || o === null) return null;
    if (typeof o.version !== 'string' || !parseVersion(o.version) || typeof o.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(o.sha256)) return null;
    return { version: o.version, sha256: o.sha256 };
  } catch {
    return null;
  }
}

export interface WindowsSwapPlan {
  readonly pid: number;
  readonly target: WindowsTarget;
  readonly version: string;
  readonly restart: boolean;
  /** <userData>\\updates\\result.json */
  readonly resultFile: string;
  /** Espera do PID (padrão 60 000) e das novas tentativas de cada renomeação (padrão 30 000; o teste usa 2 000). */
  readonly waitMs: number;
  readonly retryMs: number;
}

/** Literal de aspas simples do PowerShell: ' e as aspas tipográficas ‘ ’ ‚ ‛ (que ele também lê como aspa simples) dobradas. */
const psq = (s: string) => `'${s.replace(/['‘’‚‛]/g, (c) => c + c)}'`;

/**
 * O script do ajudante (PowerShell 5.1): espera o PID; confere o marcador (versão); Move-Item -LiteralPath install → old (novas tentativas até
 * retryMs); Move-Item staged → install, e se falhar desfaz old → install; grava result.json (UTF-8 sem BOM); com restart, Start-Process do
 * Flush.exe da pasta do programa (o novo, ou o de antes se a troca falhou). Todo caminho como literal de aspas simples com ', ‘, ’, ‚, ‛
 * dobrados. Nunca contém Remove-Item, Invoke-Expression nem caminho fora do plano.
 */
export function windowsSwapScript(plan: WindowsSwapPlan): string {
  const t = plan.target;
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `$waitPid = ${Math.trunc(plan.pid)}`,
    `$install = ${psq(t.install)}`,
    `$staged = ${psq(t.staged)}`,
    `$old = ${psq(t.old)}`,
    `$exe = ${psq(t.exe)}`,
    `$resultFile = ${psq(plan.resultFile)}`,
    `$version = ${psq(plan.version)}`,
    `$markerName = ${psq(STAGED_MARKER)}`,
    `$restart = ${plan.restart ? '$true' : '$false'}`,
    `$waitMs = ${Math.trunc(plan.waitMs)}`,
    `$retryMs = ${Math.trunc(plan.retryMs)}`,
    "$step = 'wait'",
    '$ok = $false',
    "$message = ''",
    'function Move-WithRetry([string]$from, [string]$to) {',
    '  $deadline = [DateTime]::UtcNow.AddMilliseconds($retryMs)',
    '  while ($true) {',
    '    try { Move-Item -LiteralPath $from -Destination $to -ErrorAction Stop; return }',
    '    catch { if ([DateTime]::UtcNow -gt $deadline) { throw }; Start-Sleep -Milliseconds 200 }',
    '  }',
    '}',
    'try {',
    '  $proc = Get-Process -Id $waitPid -ErrorAction SilentlyContinue',
    "  if ($proc) { [void]$proc.WaitForExit($waitMs); if (-not $proc.HasExited) { throw 'the program did not close in time' } }",
    "  $step = 'marker'",
    '  $marker = Get-Content -LiteralPath (Join-Path $staged $markerName) -Raw -Encoding UTF8 | ConvertFrom-Json',
    "  if ($marker.version -ne $version) { throw 'the prepared folder is not the expected version' }",
    "  $step = 'move-old'",
    '  Move-WithRetry $install $old',
    "  $step = 'move-new'",
    '  try { Move-WithRetry $staged $install }',
    "  catch { $message = $_.Exception.Message; $step = 'rollback'; Move-WithRetry $old $install; $step = 'move-new'; throw }",
    "  $step = 'done'",
    '  $ok = $true',
    '} catch {',
    '  if ($message -eq "") { $message = $_.Exception.Message }',
    '}',
    'try {',
    '  $result = [ordered]@{ ok = $ok; version = $version; step = $step; message = [string]$message; restart = $restart }',
    '  $json = $result | ConvertTo-Json -Compress',
    '  [System.IO.File]::WriteAllText($resultFile, $json, (New-Object System.Text.UTF8Encoding($false)))',
    '} catch { }',
    'if ($restart) {',
    '  try { Start-Process -FilePath $exe -WorkingDirectory $install } catch { }',
    '}',
  ];
  return lines.join('\r\n');
}

/** base64 do UTF-16LE do script (o -EncodedCommand). */
export function encodePowerShellCommand(script: string): string {
  let binary = '';
  for (let i = 0; i < script.length; i++) {
    const c = script.charCodeAt(i);
    binary += String.fromCharCode(c & 0xff, c >> 8);
  }
  return btoa(binary);
}

/** <SystemRoot>\\System32\\WindowsPowerShell\\v1.0\\powershell.exe e os argumentos (-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand <b64>). */
export function windowsHelperCommand(systemRoot: string, script: string): { file: string; args: readonly string[] } {
  return {
    file: `${systemRoot.replace(/\\+$/, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', encodePowerShellCommand(script)],
  };
}

/** Mesmo powershell.exe, mas lendo o script de um .ps1 (-File): a linha de comando fica curta (o cmd.exe corta em 8191 caracteres). */
export function windowsHelperFileCommand(systemRoot: string, scriptPath: string): { file: string; args: readonly string[] } {
  return {
    file: `${systemRoot.replace(/\\+$/, '')}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
  };
}

export interface SwapResult {
  readonly ok: boolean;
  readonly version: string;
  readonly step: 'wait' | 'marker' | 'move-old' | 'move-new' | 'rollback' | 'done';
  readonly message: string;
  readonly restart: boolean;
}
const SWAP_STEPS: readonly string[] = ['wait', 'marker', 'move-old', 'move-new', 'rollback', 'done'];
/** result.json (aceita BOM); malformado → null. */
export function parseSwapResult(text: string | null): SwapResult | null {
  if (text === null) return null;
  try {
    const o = JSON.parse(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
    if (typeof o !== 'object' || o === null || Array.isArray(o)) return null;
    if (typeof o.ok !== 'boolean' || typeof o.version !== 'string' || !parseVersion(o.version) || typeof o.step !== 'string' || !SWAP_STEPS.includes(o.step)) return null;
    if (typeof o.message !== 'string' || typeof o.restart !== 'boolean') return null;
    return { ok: o.ok, version: o.version, step: o.step as SwapResult['step'], message: o.message.slice(0, 500), restart: o.restart };
  } catch {
    return null;
  }
}

/** No início seguinte: ok e current = version → cleanup; ok e current ≠ version, ou !ok → failed (a versão que falhou); null → none. */
export function afterSwap(result: SwapResult | null, current: string): { kind: 'none' } | { kind: 'cleanup'; version: string } | { kind: 'failed'; version: string } {
  if (!result) return { kind: 'none' };
  if (result.ok && result.version === current) return { kind: 'cleanup', version: result.version };
  return { kind: 'failed', version: result.version };
}
