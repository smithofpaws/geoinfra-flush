// A configuração do electron-builder e o preparo dos ícones, separados do dist.mts para o montar a
// versão N+1 do pacote com exatamente a mesma configuração do npm run dist.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICON_ICO, linuxIconSet } from '../src/core/appIcon.ts';
import { APP_ID, APP_NAME, CLI_COMMAND_FILE, ICON_LICENSE_FILE, KEPT_LOCALES, copyrightNotice, executableName, packageAuthor, packageFileName, type PackageArch, type PackagePlatform } from '../src/core/packaging.ts';

/** O titular (author do package.json), lido uma vez ao carregar: o copyright do executável. */
const HOLDER = packageAuthor(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const DICTIONARIES = { from: 'resources/dictionaries', to: 'dictionaries' };

/** O ícone vem de icone/. O electron-builder só lê pasta de ícones com nomes <N>x<N>.png: monta <root>/dist/.icones/icons/ com os bytes do hicolor da cópia. */
export const ICON_BUILD_DIR = 'dist/.icones';
export function prepareIconDir(root: string): void {
  const out = join(root, ICON_BUILD_DIR, 'icons');
  mkdirSync(out, { recursive: true });
  for (const icon of linuxIconSet()) copyFileSync(join(root, ...icon.from.split('/')), join(out, icon.to));
}

/** A configuração do pacote de um sistema e uma arquitetura; `output` é a pasta de saída (dist por padrão). */
export function electronBuilderConfig(platform: PackagePlatform, arch: PackageArch, version: string, output = 'dist') {
  const artifactName = packageFileName(platform, arch, version);
  return {
    appId: APP_ID,
    productName: APP_NAME,
    directories: { output, buildResources: ICON_BUILD_DIR },
    files: ['out/**/*', '!**/*.map', 'package.json'],
    asar: true,
    electronLanguages: [...KEPT_LOCALES],
    npmRebuild: false,
    // Com o ano fixo (o padrão do electron-builder é o do build, e mudaria sozinho).
    copyright: copyrightNotice(HOLDER),
    // A licença do programa, os avisos de terceiros e a licença do ícone ao lado do executável (zip) e na raiz do AppImage.
    extraFiles: [
      { from: 'LICENSE', to: 'LICENSE.txt' },
      { from: 'TERCEIROS.md', to: 'TERCEIROS.md' },
      { from: ICON_LICENSE_FILE, to: ICON_LICENSE_FILE },
    ],
    // Os dicionários de ortografia (com a licença de cada um) ficam em resources/dictionaries ao lado do app.asar, nos dois sistemas.
    // O comando flush.cmd (a linha de comando) fica em bin/, ao lado da pasta do executável: o .cmd espera o Flush.exe e devolve o código de saída.
    win: { target: 'zip', icon: ICON_ICO, artifactName, extraResources: [DICTIONARIES], extraFiles: [{ from: 'resources/cli/flush.cmd', to: CLI_COMMAND_FILE }] },
    linux: {
      target: 'AppImage',
      icon: `${ICON_BUILD_DIR}/icons`,
      executableName: executableName('linux'),
      category: 'Graphics',
      artifactName,
      extraResources: [{ from: 'icone/linux/hicolor', to: 'icone/linux/hicolor', filter: ['**/*.png'] }, DICTIONARIES],
    },
  };
}
