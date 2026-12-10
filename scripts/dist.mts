// npm run dist: gera os pacotes portáteis do sistema em que roda — Windows: dois zips (x64 e arm64); Linux: dois AppImage —
// e confere cada um pelas funções do core (packageProblems). Sai 1 com qualquer problema ou pacote faltando.
// Saída: dist/Flush-<versão>-…, a tabela no console e dist/packages.json.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants as zlibConstants, inflateRawSync } from 'node:zlib';
import builder from 'electron-builder';
import { ICON_HICOLOR_SIZES, ICON_ICO, iconHicolorPath } from '../src/core/appIcon.ts';
import { electronBuilderConfig, prepareIconDir } from './distConfig.mts';
import { icoImages } from '../src/core/ico.ts';
import { elfInfo, peIconGroup, peInfo, readZipDirectory, zipEntryData, asarFileList, type BinaryInfo, type IconImage, type ZipEntry } from '../src/core/packageFormats.ts';
import { LINUX_NAME, PACKAGE_ARCHES, buildUpdateManifest, executableName, packageFileName, packageIconProblems, packageProblems, unpackedDirName, updateManifestName, type PackageArch, type PackageListing, type PackagePlatform, type PackagedIcon, type UpdatePackage } from '../src/core/packaging.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;

const platform: PackagePlatform | null = process.platform === 'win32' ? 'win' : process.platform === 'linux' ? 'linux' : null;
if (!platform) {
  console.error(`dist: este sistema (${process.platform}) não gera pacotes; use o Windows ou o Linux.`);
  process.exit(1);
}

// O app compilado (out/) é a única entrada do pacote.
const build = spawnSync(process.execPath, [join(root, 'scripts', 'build.mjs')], { stdio: 'inherit', cwd: root });
if (build.status !== 0) process.exit(build.status ?? 1);

// Pacotes e pastas desempacotadas de antes (dist/smoke é do dist:smoke e fica).
mkdirSync(dist, { recursive: true });
for (const name of readdirSync(dist)) {
  if (name === 'smoke') continue;
  rmSync(join(dist, name), { recursive: true, force: true });
}

const { Arch, Platform } = builder;

prepareIconDir(root);

async function buildPackage(arch: PackageArch) {
  const config = electronBuilderConfig(platform!, arch, version);
  const archId = arch === 'x64' ? Arch.x64 : Arch.arm64;
  const target = platform === 'win' ? Platform.WINDOWS.createTarget('zip', archId) : Platform.LINUX.createTarget('AppImage', archId);
  await builder.build({ targets: target, config, publish: 'never' });
}

/** Os primeiros bytes de uma entrada do zip descomprimidos (o cabeçalho do executável e do app.asar não precisam do resto). */
function entryPrefix(zip: Uint8Array, entry: ZipEntry, maxCompressed: number): Uint8Array {
  const data = zipEntryData(zip, entry);
  if (entry.method === 0) return data.subarray(0, maxCompressed);
  return new Uint8Array(inflateRawSync(data.subarray(0, maxCompressed), { finishFlush: zlibConstants.Z_SYNC_FLUSH }));
}

function readHead(path: string, length: number): Uint8Array {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const n = readSync(fd, buffer, 0, length, 0);
    return new Uint8Array(buffer.subarray(0, n));
  } finally {
    closeSync(fd);
  }
}

/** A entrada do zip inteira, descomprimida (o executável todo: o ícone fica nos recursos, no fim do arquivo). */
function entryFull(zip: Uint8Array, entry: ZipEntry): Uint8Array {
  const data = zipEntryData(zip, entry);
  return entry.method === 0 ? data : new Uint8Array(inflateRawSync(data));
}

/** O ícone da cópia (as imagens do .ico e os PNG do hicolor), lido de icone/. */
function iconCopy() {
  const read = (rel: string) => new Uint8Array(readFileSync(join(root, ...rel.split('/'))));
  return { ico: icoImages(read(ICON_ICO)), hicolor: ICON_HICOLOR_SIZES.map((size) => ({ size, bytes: read(iconHicolorPath(size)) })) };
}

/** Os PNG <dir>/<N>x<N>/apps/<nome>.png que existem, um por lado do hicolor da cópia. */
function hicolorImages(dir: string, name: string): IconImage[] {
  const out: IconImage[] = [];
  for (const size of ICON_HICOLOR_SIZES) {
    const path = join(dir, `${size}x${size}`, 'apps', name);
    if (existsSync(path)) out.push({ size, bytes: new Uint8Array(readFileSync(path)) });
  }
  return out;
}

function walk(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), base) : [relative(base, join(dir, e.name)).replaceAll('\\', '/')]));
}

interface Row {
  file: string;
  packageMB: number;
  unpackedMB: number | null;
  files: number;
  arch: string;
  subsystem: string;
  problems: string[];
  /** O que o conferidor do ícone disse ("igual à cópia (…)", "não conferido (…)" ou os problemas). */
  icon: string;
}

function inspectZip(arch: PackageArch): Row {
  const file = packageFileName('win', arch, version);
  const path = join(dist, file);
  if (!existsSync(path)) return { file, packageMB: 0, unpackedMB: null, files: 0, arch: '-', subsystem: '-', icon: '-', problems: ['o pacote não foi gerado'] };
  const zip = new Uint8Array(readFileSync(path));
  const entries = readZipDirectory(zip).filter((e) => !e.directory);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const exe = byName.get(executableName('win'));
  const asar = byName.get('resources/app.asar');
  let executable: BinaryInfo | null = null;
  let asarFiles: string[] = [];
  const problems: string[] = [];
  if (exe) executable = peInfo(entryPrefix(zip, exe, 1 << 20));
  try {
    if (asar) asarFiles = asarFileList(entryPrefix(zip, asar, 8 << 20));
  } catch (err) {
    problems.push(`app.asar: ${(err as Error).message}`);
  }
  const listing: PackageListing = { platform: 'win', arch, files: entries.map((e) => e.name), asarFiles, executable };
  problems.push(...packageProblems(listing));
  // O ícone do Flush.exe de dentro do zip (o que é entregue) é o .ico da cópia, imagem por imagem.
  const copy = iconCopy();
  const exeIcon = exe ? peIconGroup(entryFull(zip, exe)) : null;
  const iconProblems = packageIconProblems('win', { exe: exeIcon }, copy);
  problems.push(...iconProblems);
  const icon = iconProblems.length ? iconProblems.join('; ') : `igual à cópia (${copy.ico.map((i) => i.size).join(', ')})`;
  const unpacked = entries.reduce((n, e) => n + e.size, 0);
  return { file, packageMB: statSync(path).size / 1048576, unpackedMB: unpacked / 1048576, files: entries.length, arch: executable?.arch ?? '-', subsystem: executable?.gui === null || executable === null ? '-' : executable.gui ? 'janela' : 'console', icon, problems };
}

function inspectAppImage(arch: PackageArch): Row {
  const file = packageFileName('linux', arch, version);
  const path = join(dist, file);
  const dir = join(dist, unpackedDirName('linux', arch));
  if (!existsSync(path) || !existsSync(dir)) return { file, packageMB: 0, unpackedMB: null, files: 0, arch: '-', subsystem: '-', icon: '-', problems: ['o pacote não foi gerado'] };
  const files = walk(dir);
  const problems: string[] = [];
  let asarFiles: string[] = [];
  try {
    asarFiles = asarFileList(new Uint8Array(readFileSync(join(dir, 'resources', 'app.asar'))));
  } catch (err) {
    problems.push(`app.asar: ${(err as Error).message}`);
  }
  const exePath = join(dir, executableName('linux'));
  const executable = existsSync(exePath) ? elfInfo(readHead(exePath, 4096)) : null;
  const runtime = elfInfo(readHead(path, 4096));
  problems.push(...packageProblems({ platform: 'linux', arch, files, asarFiles, executable, runtime }));
  // O hicolor de resources/ e, quando o AppImage roda nesta máquina (mesma arquitetura), o .desktop e o hicolor de dentro dele.
  const copy = iconCopy();
  const packaged: PackagedIcon = { resourcesHicolor: hicolorImages(join(dir, 'resources', 'icone', 'linux', 'hicolor'), 'flush.png') };
  let note = '';
  if (arch === process.arch) {
    const work = mkdtempSync(join(tmpdir(), 'flush-appimage-'));
    try {
      const run = spawnSync(path, ['--appimage-extract'], { cwd: work, encoding: 'utf8' });
      const extracted = join(work, 'squashfs-root');
      if (run.status !== 0 || !existsSync(extracted)) problems.push(`o AppImage não foi extraído: ${(run.stderr || run.error?.message || 'saiu ' + run.status).toString().trim()}`);
      else {
        const desktop = readdirSync(extracted).find((f) => f.endsWith('.desktop'));
        packaged.desktop = desktop ? readFileSync(join(extracted, desktop), 'utf8') : null;
        packaged.appImageHicolor = hicolorImages(join(extracted, 'usr', 'share', 'icons', 'hicolor'), `${LINUX_NAME}.png`);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  } else note = ' (AppImage não conferido: outra arquitetura)';
  const iconProblems = packageIconProblems('linux', packaged, copy);
  problems.push(...iconProblems);
  const icon = iconProblems.length ? iconProblems.join('; ') : `hicolor de resources/ igual à cópia (${copy.hicolor.map((i) => i.size).join(', ')})${note}`;
  const unpacked = files.reduce((n, f) => n + statSync(join(dir, f)).size, 0);
  return { file, packageMB: statSync(path).size / 1048576, unpackedMB: unpacked / 1048576, files: files.length, arch: executable?.arch ?? '-', subsystem: '-', icon, problems };
}

const rows: Row[] = [];
for (const arch of PACKAGE_ARCHES) {
  try {
    await buildPackage(arch);
  } catch (err) {
    console.error(`dist: ${arch}: ${(err as Error).message}`);
    rows.push({ file: packageFileName(platform, arch, version), packageMB: 0, unpackedMB: null, files: 0, arch: '-', subsystem: '-', icon: '-', problems: [`o electron-builder falhou: ${(err as Error).message}`] });
    continue;
  }
  rows.push(platform === 'win' ? inspectZip(arch) : inspectAppImage(arch));
}

console.log('\n' + ['pacote'.padEnd(36), 'MB'.padStart(8), 'MB aberto'.padStart(10), 'arquivos'.padStart(9), 'arq.'.padEnd(6), 'tipo'.padEnd(8), 'ícone'.padEnd(46), 'problemas'].join(' '));
for (const r of rows) {
  console.log([r.file.padEnd(36), r.packageMB.toFixed(1).padStart(8), (r.unpackedMB?.toFixed(1) ?? '-').padStart(10), String(r.files).padStart(9), r.arch.padEnd(6), r.subsystem.padEnd(8), (r.problems.some((x) => x.includes('ícone')) ? 'com problema' : r.icon).padEnd(46), r.problems.length ? r.problems.join('; ') : 'nenhum'].join(' '));
}
writeFileSync(join(dist, 'packages.json'), JSON.stringify({ version, platform, packages: rows }, null, 2), 'utf8');
if (rows.some((r) => r.problems.length > 0)) {
  console.error('\ndist: há pacote com problema.');
  process.exit(1);
}

/** O SHA-256 do arquivo por fluxo (o pacote tem centenas de MB: nada de ler inteiro na memória). */
async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

// O manifesto do release para o atualizador do programa: versão e, por pacote, nome, tamanho e SHA-256. Só depois de conferir os pacotes; um por sistema
// (cada job do release.yml roda o dist só no seu sistema), com nome fixo (Flush-update-<win|linux>.json): a versão vai dentro e tem de bater com a tag.
const updatePackages: UpdatePackage[] = [];
for (const arch of PACKAGE_ARCHES) {
  const name = packageFileName(platform, arch, version);
  updatePackages.push({ arch, name, size: statSync(join(dist, name)).size, sha256: await sha256Of(join(dist, name)) });
}
writeFileSync(join(dist, updateManifestName(platform)), buildUpdateManifest(version, platform, updatePackages), 'utf8');
console.log(`dist: manifesto de atualização ${updateManifestName(platform)} gravado (${updatePackages.length} pacotes).`);
