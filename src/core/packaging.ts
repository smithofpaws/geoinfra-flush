// Empacotamento do Flush: identidade do programa, nomes dos pacotes e a regra do que pode estar dentro deles.
// Só `import type`: o scripts/dist.mts lê este módulo direto pelo Node (que não resolve import sem extensão).
import type { BinaryInfo, IconImage } from './packageFormats';

/** Nome do programa: título, app.getName(), productName do electron-builder, nome do executável no Windows. */
export const APP_NAME = 'Flush';
/** Id de aplicativo: AppUserModelID do Windows (agrupa as janelas na barra de tarefas) e appId do electron-builder. */
export const APP_ID = 'Flush.App';
/** Pasta de dados dentro de app.getPath('appData'), em minúsculas — no Linux "Flush" seria outra pasta. */
export const USER_DATA_FOLDER = 'flush';
/** O nome no Linux: o executável do AppImage, o id do .desktop e o ícone do hicolor. */
export const LINUX_NAME = 'flush';

/** O título da janela e da barra de tarefas: null (tela inicial) → APP_NAME; senão "<título da vista> - APP_NAME". */
export function windowTitle(viewTitle: string | null): string {
  return viewTitle === null ? APP_NAME : `${viewTitle} - ${APP_NAME}`;
}

export type PackagePlatform = 'win' | 'linux';
export type PackageArch = 'x64' | 'arm64';
export const PACKAGE_ARCHES: readonly PackageArch[] = ['x64', 'arm64'];
/** Idiomas do Chromium que ficam no pacote (locales/<id>.pak). */
export const KEPT_LOCALES: readonly string[] = ['en-US', 'pt-BR'];

/** Os dicionários de ortografia embutidos, em resources/dictionaries/<id>/ do pacote. Fica aqui (e não só em spell/catalog.ts) porque o scripts/dist.mts lê este módulo direto pelo Node. */
export const BUNDLED_DICTIONARY_IDS: readonly string[] = ['en_US', 'en_GB', 'pt_BR', 'pt_PT'];
/** Os arquivos de um dicionário relativos a resources/dictionaries: o .aff, o .dic e o README com a licença. */
export function dictionaryPackageFiles(id: string): readonly string[] {
  return [`${id}/${id}.aff`, `${id}/${id}.dic`, `${id}/README_${id}.txt`];
}

/** Flush-<v>-win-x64.zip, Flush-<v>-win-arm64.zip, Flush-<v>-x86_64.AppImage, Flush-<v>-arm64.AppImage. */
export function packageFileName(platform: PackagePlatform, arch: PackageArch, version: string): string {
  if (platform === 'win') return `${APP_NAME}-${version}-win-${arch}.zip`;
  return `${APP_NAME}-${version}-${arch === 'x64' ? 'x86_64' : 'arm64'}.AppImage`;
}

/** A pasta que o electron-builder deixa em dist/: win-unpacked, win-arm64-unpacked, linux-unpacked, linux-arm64-unpacked. */
export function unpackedDirName(platform: PackagePlatform, arch: PackageArch): string {
  return arch === 'x64' ? `${platform}-unpacked` : `${platform}-arm64-unpacked`;
}

/** 'Flush.exe' no Windows, 'flush' no Linux. */
export function executableName(platform: PackagePlatform): string {
  return platform === 'win' ? `${APP_NAME}.exe` : LINUX_NAME;
}

export interface PackageListing {
  platform: PackagePlatform;
  arch: PackageArch;
  /** Arquivos do programa, relativos à pasta dele, com "/" (sem as pastas). */
  files: readonly string[];
  /** Arquivos dentro de resources/app.asar, com "/". */
  asarFiles: readonly string[];
  /** Cabeçalho do executável principal; null = não achado ou ilegível. */
  executable: BinaryInfo | null;
  /** Só AppImage: o cabeçalho do runtime (o ELF na frente do squashfs). */
  runtime?: BinaryInfo | null;
}

/** A licença do ícone, na raiz do repositório e com o mesmo nome no pacote. */
export const ICON_LICENSE_FILE = 'LICENCA-ICONE.md';
/** A licença do programa, os avisos de terceiros e a licença do ícone, na pasta do programa (zip) e na raiz do AppImage. */
export const PROGRAM_NOTICE_FILES: readonly string[] = ['LICENSE.txt', 'TERCEIROS.md', ICON_LICENSE_FILE];
/** O comando da linha de comando no zip do Windows (flush --export ...): chama o Flush.exe da pasta de cima e devolve o código de saída dele (o programa é de janela: sozinho o cmd não o espera). */
export const CLI_COMMAND_FILE = 'bin/flush.cmd';
/** O ano do aviso: o da primeira publicação; não muda sozinho. */
export const COPYRIGHT_YEAR = 2026;
/** A licença do código (a mesma do campo license do package.json). */
export const PROGRAM_LICENSE = 'GPL-3.0-or-later';

/** "Copyright © 2026 <titular>": a linha da janela About e do copyright do executável. */
export function copyrightNotice(holder: string): string {
  return `Copyright © ${COPYRIGHT_YEAR} ${holder}`;
}

/**
 * O titular (campo author, texto) do texto inteiro de um package.json, sem espaços nas pontas.
 * JSON ilegível, sem author, author que não é texto (a forma de objeto do npm não vale) ou vazio → Error (o build e o dist param).
 */
export function packageAuthor(packageJsonText: string): string {
  let author: unknown;
  try {
    author = (JSON.parse(packageJsonText) as { author?: unknown }).author;
  } catch {
    throw new Error('package.json ilegível: não deu para ler o author.');
  }
  if (typeof author !== 'string' || author.trim() === '') throw new Error('package.json sem "author" em texto (o titular do Flush).');
  return author.trim();
}

/** O ícone da janela no pacote do Linux (a cópia de icone/ levada para resources/). */
const RESOURCES_WINDOW_ICON = 'resources/icone/linux/hicolor/256x256/apps/flush.png'; // iconHicolorPath(256) de appIcon.ts (este módulo só tem import type)

/** Pastas do repositório que nunca vão para dentro do pacote. */
const FORBIDDEN_FOLDERS = ['src', 'tests', 'reference', 'tools', 'scripts', 'Cards', 'docs', 'build', 'screenshots', '.github', '.claude', 'node_modules'];
const FORBIDDEN_FILES = /(^|\/)(tsconfig\.json|vite\.config\.[^/]+|package-lock\.json|CLAUDE\.md)$|\.map$|\.ts$/;
/** O que o programa precisa dentro do app.asar para abrir, tocar o Test Movie e comparar. */
const REQUIRED_IN_ASAR = ['package.json', 'out/main/main.js', 'out/main/preload.cjs', 'out/renderer/index.html', 'out/renderer/testmovie.html', 'out/renderer/videodecoder.html', 'out/renderer/compare.html', 'out/renderer/ruffle/ruffle.js', 'out/renderer/ruffle/LICENSE_APACHE', 'out/renderer/ruffle/LICENSE_MIT'];

/** O que a pasta do Ruffle leva (nome do arquivo, sem pasta): ruffle.js, os *.wasm, LICENSE_APACHE e LICENSE_MIT. README.md, package.json e o .map ficam fora. */
export function isRuffleCopyFile(name: string): boolean {
  return name === 'ruffle.js' || /\.wasm$/.test(name) || name === 'LICENSE_APACHE' || name === 'LICENSE_MIT';
}

/**
 * Os problemas de um pacote (vazio = ok), em frases curtas para o relatório. Acusa: executável ausente, de outra arquitetura ou de
 * console (Windows); runtime do AppImage de outra arquitetura; locales/*.pak fora de KEPT_LOCALES ou faltando um deles; no app.asar,
 * código-fonte, testes, referências, ferramentas, node_modules, mapas e arquivos de configuração do projeto; falta do que o programa
 * precisa para abrir.
 */
export function packageProblems(listing: PackageListing): string[] {
  const problems: string[] = [];
  const exe = executableName(listing.platform);
  if (!listing.files.includes(exe)) problems.push(`falta o executável ${exe}`);
  const info = listing.executable;
  if (!info) problems.push(`o cabeçalho de ${exe} não foi lido`);
  else {
    const format = listing.platform === 'win' ? 'pe' : 'elf';
    if (info.format !== format) problems.push(`${exe} não é ${format.toUpperCase()}`);
    else if (info.arch !== listing.arch) problems.push(`${exe} é ${info.arch}, esperado ${listing.arch}`);
    if (listing.platform === 'win' && info.format === 'pe' && info.gui === false) problems.push(`${exe} é de console (abriria uma janela de terminal)`);
  }
  if (listing.runtime !== undefined) {
    if (!listing.runtime) problems.push('o cabeçalho do runtime do AppImage não foi lido');
    else if (listing.runtime.format !== 'elf' || listing.runtime.arch !== listing.arch) problems.push(`o runtime do AppImage é ${listing.runtime.arch}, esperado ${listing.arch}`);
  }
  for (const f of PROGRAM_NOTICE_FILES) if (!listing.files.includes(f)) problems.push(`falta a licença no pacote: ${f}`);
  if (listing.platform === 'win' && !listing.files.includes(CLI_COMMAND_FILE)) problems.push(`falta o comando da linha de comando: ${CLI_COMMAND_FILE}`);
  const present = new Set<string>();
  for (const f of listing.files) {
    const m = /^locales\/([^/]+)\.pak$/.exec(f);
    if (!m) continue;
    present.add(m[1]!);
    if (!KEPT_LOCALES.includes(m[1]!)) problems.push(`idioma do Chromium a mais: ${f}`);
  }
  for (const id of KEPT_LOCALES) if (!present.has(id)) problems.push(`falta o idioma locales/${id}.pak`);
  // No Linux a janela e a associação leem o hicolor da cópia em resources/icone/ (no Windows o ícone está no próprio exe).
  if (listing.platform === 'linux' && !listing.files.includes(RESOURCES_WINDOW_ICON)) problems.push(`falta o ícone da janela: ${RESOURCES_WINDOW_ICON}`);
  for (const f of listing.asarFiles) {
    const top = f.split('/')[0]!;
    if (FORBIDDEN_FOLDERS.includes(top) || FORBIDDEN_FILES.test(f)) problems.push(`não devia estar no app.asar: ${f}`);
    else if (/^out\/renderer\/ruffle\/[^/]+$/.test(f) && !isRuffleCopyFile(f.slice(f.lastIndexOf('/') + 1))) problems.push(`não devia estar no app.asar: ${f}`);
  }
  const asar = new Set(listing.asarFiles);
  for (const f of REQUIRED_IN_ASAR) if (!asar.has(f)) problems.push(`falta no app.asar: ${f}`);
  if (![...asar].some((f) => /^out\/renderer\/ruffle\/[^/]+\.wasm$/.test(f))) problems.push('falta no app.asar: out/renderer/ruffle/*.wasm');
  // Os dicionários vão ao lado do app.asar, cada um com a licença (README) junto.
  const dictFiles = new Set(listing.files);
  for (const id of BUNDLED_DICTIONARY_IDS) {
    for (const f of dictionaryPackageFiles(id)) {
      if (!dictFiles.has(`resources/dictionaries/${f}`)) problems.push(f.endsWith('.txt') ? `falta a licença do dicionário: resources/dictionaries/${f}` : `falta o dicionário: resources/dictionaries/${f}`);
    }
  }
  return problems;
}

export interface PackagedIcon {
  /** win: peIconGroup do Flush.exe do zip (null = não deu para ler). */
  exe?: readonly IconImage[] | null;
  /** linux: o .desktop do AppImage extraído (null = faltou; undefined = não conferido) e os PNG de usr/share/icons/hicolor/<N>x<N>/apps/flush.png. */
  desktop?: string | null;
  appImageHicolor?: readonly IconImage[];
  /** linux: os PNG de resources/icone/linux/hicolor/<N>x<N>/apps/flush.png do pacote (a janela e a associação os leem). */
  resourcesHicolor?: readonly IconImage[];
}

/** O ícone da cópia: as imagens do .ico e os PNG do hicolor (lado = N do caminho). */
export interface IconCopy {
  ico: readonly IconImage[];
  hicolor: readonly IconImage[];
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Um conjunto de imagens empacotadas contra o da cópia: falta, sobra e byte diferente, cada um com a sua frase. */
function compareImages(have: readonly IconImage[], want: readonly IconImage[], phrase: { missing: (s: number) => string; extra: (s: number) => string; differs: (s: number) => string }): string[] {
  const out: string[] = [];
  for (const w of want) {
    const h = have.find((x) => x.size === w.size);
    if (!h) out.push(phrase.missing(w.size));
    else if (!sameBytes(h.bytes, w.bytes)) out.push(phrase.differs(w.size));
  }
  for (const h of have) if (!want.some((w) => w.size === h.size)) out.push(phrase.extra(h.size));
  return out;
}

/**
 * O ícone empacotado é o da cópia. win: o grupo do exe tem exatamente os lados do .ico, cada imagem com os mesmos bytes.
 * linux: .desktop presente com a linha "Icon=flush" e um hicolor por lado da cópia, mesmos bytes, no AppImage e em resources/.
 * Campo undefined = não conferido (sem problema); null = conferido e não lido (problema).
 */
export function packageIconProblems(platform: PackagePlatform, packaged: PackagedIcon, copy: IconCopy): string[] {
  const out: string[] = [];
  if (platform === 'win') {
    if (packaged.exe === undefined) return out;
    const exe = executableName('win');
    if (packaged.exe === null) return [`o ícone do ${exe} não foi lido`];
    out.push(
      ...compareImages(packaged.exe, copy.ico, {
        missing: (s) => `falta no ícone do ${exe} a imagem ${s}x${s} da cópia`,
        differs: (s) => `a imagem ${s}x${s} do ícone do ${exe} difere da cópia`,
        extra: (s) => `o ícone do ${exe} tem a imagem ${s}x${s}, que a cópia não tem`,
      }),
    );
    return out;
  }
  if (packaged.desktop !== undefined) {
    if (packaged.desktop === null) out.push('o AppImage não tem o .desktop');
    else if (!new RegExp(`^Icon=${LINUX_NAME} *$`, 'm').test(packaged.desktop)) out.push(`o .desktop do AppImage não tem Icon=${LINUX_NAME}`);
  }
  const hicolor = (where: string, have: readonly IconImage[] | undefined) => {
    if (have === undefined) return;
    out.push(
      ...compareImages(have, copy.hicolor, {
        missing: (s) => `falta no ${where} o hicolor ${s}x${s}`,
        differs: (s) => `o hicolor ${s}x${s} do ${where} difere da cópia`,
        extra: (s) => `o ${where} tem o hicolor ${s}x${s}, que a cópia não tem`,
      }),
    );
  };
  hicolor('AppImage', packaged.appImageHicolor);
  hicolor('resources/', packaged.resourcesHicolor);
  return out;
}

// ---- atualização automática (versões e manifesto do release) ----

/** Versão x.y.z (cada parte até 6 dígitos, sem zero à esquerda) com pré-lançamento opcional "-a.b". */
export interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: readonly (string | number)[];
}

const VERSION_PART = '(0|[1-9][0-9]{0,5})';
const VERSION_RE = new RegExp(`^${VERSION_PART}\\.${VERSION_PART}\\.${VERSION_PART}(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?$`);

export function parseVersion(text: string): SemVer | null {
  const m = VERSION_RE.exec(text);
  if (!m) return null;
  const pre: (string | number)[] = [];
  if (m[4] !== undefined) {
    for (const id of m[4].split('.')) {
      if (/^[0-9]+$/.test(id)) {
        // Identificador numérico sem zero à esquerda e de até 6 dígitos, como as partes da versão.
        if (!/^(0|[1-9][0-9]{0,5})$/.test(id)) return null;
        pre.push(Number(id));
      } else pre.push(id);
    }
  }
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre };
}

/** <0, 0, >0. Pré-lançamento vem antes da mesma versão sem ele (regras do semver para os identificadores). */
export function compareVersions(a: SemVer, b: SemVer): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre.length === 0 || b.pre.length === 0) return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]!;
    const y = b.pre[i]!;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

/** 'Flush-update-win.json' | 'Flush-update-linux.json'. */
export function updateManifestName(platform: PackagePlatform): string {
  return `${APP_NAME}-update-${platform}.json`;
}

export const UPDATE_LIMITS = {
  releaseJsonBytes: 1048576,
  manifestBytes: 65536,
  packageBytes: 1073741824,
  unpackedBytes: 2147483648,
  zipEntries: 20000,
  redirects: 5,
} as const;

export interface UpdatePackage {
  readonly arch: PackageArch;
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}
export interface UpdateManifest {
  readonly format: 1;
  readonly app: string;
  readonly version: string;
  readonly platform: PackagePlatform;
  readonly packages: readonly UpdatePackage[];
}

/** O texto do manifesto (JSON, 2 espaços, "\n" no fim). Lança Error com entrada que o parse recusaria (o dist para). */
export function buildUpdateManifest(version: string, platform: PackagePlatform, packages: readonly UpdatePackage[]): string {
  const manifest: UpdateManifest = {
    format: 1,
    app: APP_NAME,
    version,
    platform,
    packages: packages.map((p) => ({ arch: p.arch, name: p.name, size: p.size, sha256: p.sha256 })),
  };
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  const back = parseUpdateManifest(text, { version, platform });
  if (!back.ok) throw new Error(`manifesto de atualização inválido: ${back.problem}`);
  return text;
}

/**
 * Recusa (problem em uma frase): texto acima de manifestBytes, JSON inválido, format ≠ 1, app ≠ APP_NAME, versão inválida, com
 * pré-lançamento ou ≠ expect.version, platform ≠ expect.platform, packages fora de 1..4, arch fora de PACKAGE_ARCHES ou repetida, nome com
 * "/", "\\", "..", ":" ou NUL ou ≠ packageFileName(platform, arch, version), size não inteiro, ≤ 0 ou > packageBytes, sha256 fora de
 * /^[0-9a-f]{64}$/. Campo a mais é ignorado.
 */
export function parseUpdateManifest(text: string, expect: { version: string; platform: PackagePlatform }): { ok: true; manifest: UpdateManifest } | { ok: false; problem: string } {
  const bad = (problem: string) => ({ ok: false as const, problem });
  if (new TextEncoder().encode(text).length > UPDATE_LIMITS.manifestBytes) return bad('o manifesto é grande demais');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return bad('o manifesto não é JSON');
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return bad('o manifesto não é um objeto');
  const o = json as Record<string, unknown>;
  if (o.format !== 1) return bad('formato de manifesto desconhecido');
  if (o.app !== APP_NAME) return bad('o manifesto é de outro programa');
  if (typeof o.version !== 'string') return bad('versão ausente no manifesto');
  const v = parseVersion(o.version);
  if (!v) return bad('versão inválida no manifesto');
  if (v.pre.length > 0) return bad('o manifesto é de um pré-lançamento');
  if (o.version !== expect.version) return bad('a versão do manifesto não é a do release');
  if (o.platform !== expect.platform) return bad('o manifesto é de outro sistema');
  if (!Array.isArray(o.packages) || o.packages.length < 1 || o.packages.length > 4) return bad('lista de pacotes inválida');
  const seen = new Set<string>();
  const packages: UpdatePackage[] = [];
  for (const raw of o.packages as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return bad('pacote inválido no manifesto');
    const p = raw as Record<string, unknown>;
    if (typeof p.arch !== 'string' || !(PACKAGE_ARCHES as readonly string[]).includes(p.arch)) return bad('arquitetura inválida no manifesto');
    const arch = p.arch as PackageArch;
    if (seen.has(arch)) return bad('arquitetura repetida no manifesto');
    seen.add(arch);
    if (typeof p.name !== 'string' || /[/\\:\0]|\.\./.test(p.name)) return bad('nome de pacote inválido no manifesto');
    if (p.name !== packageFileName(expect.platform, arch, expect.version)) return bad('nome de pacote inesperado no manifesto');
    if (typeof p.size !== 'number' || !Number.isInteger(p.size) || p.size <= 0 || p.size > UPDATE_LIMITS.packageBytes) return bad('tamanho de pacote inválido no manifesto');
    if (typeof p.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(p.sha256)) return bad('SHA-256 inválido no manifesto');
    packages.push({ arch, name: p.name, size: p.size, sha256: p.sha256 });
  }
  return { ok: true, manifest: { format: 1, app: APP_NAME, version: expect.version, platform: expect.platform, packages } };
}
