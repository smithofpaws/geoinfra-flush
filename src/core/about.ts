// Help > About Flush: a versão vem do texto do package.json (o vite.config a lê no build) e a janela mostra nome e versão.

import { APP_NAME, PROGRAM_LICENSE, copyrightNotice } from './packaging';

/** A versão do texto inteiro de um package.json; sem "version" no formato N.N.N (com sufixo opcional) → Error (o build para). */
export function packageVersion(packageJsonText: string): string {
  let version: unknown;
  try {
    version = (JSON.parse(packageJsonText) as { version?: unknown }).version;
  } catch {
    throw new Error('package.json ilegível: não deu para ler a versão.');
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/.test(version)) {
    throw new Error('package.json sem "version" no formato N.N.N.');
  }
  return version;
}

/** O que a janela mostra: título "About Flush", o nome (APP_NAME), "Version <versão>", o aviso de copyright do titular e a licença. */
export function aboutLines(
  version: string,
  holder: string,
): { readonly title: string; readonly name: string; readonly version: string; readonly copyright: string; readonly license: string } {
  return { title: `About ${APP_NAME}`, name: APP_NAME, version: `Version ${version}`, copyright: copyrightNotice(holder), license: `Licensed under ${PROGRAM_LICENSE}` };
}
