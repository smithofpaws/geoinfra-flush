// Associação do .flu e do .nfl ao Flush: o conteúdo do registro do Windows e dos arquivos do Linux, como regra pura.
// Quem grava e chama o sistema é src/main/association.ts. Nada aqui toca em HKLM nem pede administrador.

import { ICON_ICO, iconHicolorPath } from './appIcon';
import { APP_NAME, LINUX_NAME } from './packaging';
import { pathKey } from './recent';

/** O ProgID dos dois tipos. */
export const DOCUMENT_PROG_ID = `${APP_NAME}.Document`;
export const FLU_MIME = 'application/x-flush';
/** O .nfl é um tipo à parte do .flu (mesmo ícone e comentário), com o MIME no padrão do outro. */
export const NFL_MIME = 'application/x-flush-nfl';
export const LINUX_DESKTOP_ID = `${LINUX_NAME}.desktop`;
export const LINUX_ICON_NAME = LINUX_NAME;
const MIME_ICON_NAME = `application-x-${LINUX_NAME}`;
const DOCUMENT_NAME = `${APP_NAME} Document`;
/** As extensões que o comando associa. */
export const ASSOCIATED_EXTENSIONS = ['.flu', '.nfl'] as const;

/** O que o sistema chama: Flush.exe, o AppImage ($APPIMAGE) ou, no npm start, o electron com a pasta do app antes do arquivo. */
export interface AssociationTarget {
  executable: string;
  args: readonly string[];
}

/** Mensagem de recusa se o executável está dentro de uma das pastas temporárias (o zip aberto direto do Explorer); senão null. */
export function associationRefusal(executable: string, tempDirs: readonly string[], ignoreCase: boolean): string | null {
  const sep = ignoreCase ? '\\' : '/';
  const exe = pathKey(executable, ignoreCase);
  for (const dir of tempDirs) {
    if (!dir) continue;
    let base = pathKey(dir, ignoreCase);
    while (base.length > 1 && base.endsWith(sep)) base = base.slice(0, -1);
    if (exe.startsWith(base + sep)) {
      return `${APP_NAME} is running from a temporary folder (probably straight from a zip file). Extract it to a folder of your choice, open ${APP_NAME} from there and use this command again.`;
    }
  }
  return null;
}

/** DefaultIcon dos documentos no Windows: no pacote, o próprio executável ("<exe>",0); no npm start, a cópia (<appPath>\icone\windows\flush.ico). */
export function windowsDocumentIcon(env: { packaged: boolean; execPath: string; appPath: string }): string {
  return env.packaged ? `"${env.execPath}",0` : `${env.appPath}\\${ICON_ICO.split('/').join('\\')}`;
}

/** Aspas e barras de um valor de texto do .reg. */
const regString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** O comando do verbo Open: "<exe>" "<arg>"… "%1". */
const quotedCommand = (target: AssociationTarget) => [target.executable, ...target.args].map((p) => `"${p}"`).join(' ') + ' "%1"';

/**
 * O .reg (texto, CRLF) para HKEY_CURRENT_USER\Software\Classes: .flu e .nfl → DOCUMENT_PROG_ID (padrão e OpenWithProgids, REG_NONE), DOCUMENT_PROG_ID com
 * "Flush Document", DefaultIcon = `icon` e shell\open\command = "<exe>" "<args>…" "%1"; no pacote (args vazio) também
 * Applications\<exe>\SupportedTypes com as duas. Strings com "\\" e "\"" escapados; caminhos com espaço e acento.
 */
export function windowsAssociationReg(target: AssociationTarget, icon: string): string {
  const root = 'HKEY_CURRENT_USER\\Software\\Classes';
  const lines = ['Windows Registry Editor Version 5.00', ''];
  for (const ext of ASSOCIATED_EXTENSIONS) {
    lines.push(`[${root}\\${ext}]`, `@=${regString(DOCUMENT_PROG_ID)}`, '', `[${root}\\${ext}\\OpenWithProgids]`, `${regString(DOCUMENT_PROG_ID)}=hex(0):`, '');
  }
  lines.push(
    `[${root}\\${DOCUMENT_PROG_ID}]`,
    `@=${regString(DOCUMENT_NAME)}`,
    '',
    `[${root}\\${DOCUMENT_PROG_ID}\\DefaultIcon]`,
    `@=${regString(icon)}`,
    '',
    `[${root}\\${DOCUMENT_PROG_ID}\\shell\\open\\command]`,
    `@=${regString(quotedCommand(target))}`,
    '',
  );
  if (target.args.length === 0) {
    const exeName = target.executable.slice(Math.max(target.executable.lastIndexOf('\\'), target.executable.lastIndexOf('/')) + 1);
    lines.push(`[${root}\\Applications\\${exeName}\\SupportedTypes]`, ...ASSOCIATED_EXTENSIONS.map((ext) => `"${ext}"=""`), '');
  }
  return lines.join('\r\n');
}

/** O ProgId da saída do `reg query …\FileExts\<ext>\UserChoice /v ProgId`; null = sem UserChoice ou ilegível. */
export function userChoiceProgId(regQueryOutput: string): string | null {
  const m = /^\s*ProgId\s+REG_SZ\s+(.+?)\s*$/im.exec(regQueryOutput);
  return m ? m[1]! : null;
}

/** Algum UserChoice lido aponta para outro ProgId: a associação gravou, mas o Windows abre com outro. */
export const otherDefaultChosen = (progIds: readonly (string | null)[]): boolean => progIds.some((id) => id !== null && id !== DOCUMENT_PROG_ID);

/** UTF-16 LE com BOM (o que o `reg import` lê com acento). */
export function encodeRegFile(text: string): Uint8Array {
  const normalized = text.replace(/\r?\n/g, '\r\n');
  const out = new Uint8Array(2 + normalized.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    out[2 + i * 2] = c & 255;
    out[3 + i * 2] = c >> 8;
  }
  return out;
}

export interface LinuxAssociationPaths {
  home: string;
  /** XDG_DATA_HOME */
  dataHome?: string;
  /** XDG_CONFIG_HOME */
  configHome?: string;
}

export interface LinuxAssociationPlan {
  /** <dataHome>/applications/flush.desktop e <dataHome>/mime/packages/flush.xml, com o texto. */
  files: { path: string; text: string }[];
  /** Cópias dos PNG: <dataHome>/icons/hicolor/<N>x<N>/apps/flush.png e …/mimetypes/application-x-flush.png; `source` é o PNG do hicolor da cópia, relativo à raiz dos ícones. */
  icons: { size: number; path: string; source: string }[];
  /** <configHome>/mimeapps.list. */
  mimeappsPath: string;
  /** update-mime-database, update-desktop-database, gtk-update-icon-cache (cada um opcional: ausente não é falha). */
  refresh: { command: string; args: string[] }[];
  /** Os tipos cujo padrão vira LINUX_DESKTOP_ID no mimeapps.list. */
  defaults: readonly string[];
}

/** Um argumento do Exec: entre aspas (", `, $ e \ escapados), % → %%. */
const execArg = (arg: string) => `"${arg.replace(/[\\"`$]/g, '\\$&')}"`.replace(/%/g, '%%');

/** O .desktop tem Exec com o executável e os args entre aspas (", `, $ e \ escapados e depois \ dobrado, % → %%) e %F; Icon=flush; MimeType com os dois tipos. */
export function linuxAssociationPlan(target: AssociationTarget, paths: LinuxAssociationPaths, iconSizes: readonly number[]): LinuxAssociationPlan {
  const dataHome = paths.dataHome || `${paths.home}/.local/share`;
  const configHome = paths.configHome || `${paths.home}/.config`;
  const exec = [target.executable, ...target.args].map(execArg).join(' ') + ' %F';
  // Dentro do arquivo .desktop a barra invertida de um valor de texto também é escapada.
  const desktop = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${APP_NAME}`,
    'Comment=Vector drawing and animation',
    `Exec=${exec.replace(/\\/g, '\\\\')}`,
    `Icon=${LINUX_ICON_NAME}`,
    'Terminal=false',
    'Categories=Graphics;2DGraphics;VectorGraphics;',
    `MimeType=${FLU_MIME};${NFL_MIME};`,
    '',
  ].join('\n');
  const mimeType = (type: string, glob: string) => [`  <mime-type type="${type}">`, `    <comment>${DOCUMENT_NAME}</comment>`, `    <icon name="${MIME_ICON_NAME}"/>`, `    <glob pattern="${glob}"/>`, '  </mime-type>'];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">',
    ...mimeType(FLU_MIME, '*.flu'),
    ...mimeType(NFL_MIME, '*.nfl'),
    '</mime-info>',
    '',
  ].join('\n');
  const icons = iconSizes.flatMap((size) => [
    { size, path: `${dataHome}/icons/hicolor/${size}x${size}/apps/${LINUX_ICON_NAME}.png`, source: iconHicolorPath(size) },
    { size, path: `${dataHome}/icons/hicolor/${size}x${size}/mimetypes/${MIME_ICON_NAME}.png`, source: iconHicolorPath(size) },
  ]);
  return {
    files: [
      { path: `${dataHome}/applications/${LINUX_DESKTOP_ID}`, text: desktop },
      { path: `${dataHome}/mime/packages/${LINUX_NAME}.xml`, text: xml },
    ],
    icons,
    mimeappsPath: `${configHome}/mimeapps.list`,
    refresh: [
      { command: 'update-mime-database', args: [`${dataHome}/mime`] },
      { command: 'update-desktop-database', args: [`${dataHome}/applications`] },
      { command: 'gtk-update-icon-cache', args: ['-f', '-t', `${dataHome}/icons/hicolor`] },
    ],
    defaults: [FLU_MIME, NFL_MIME],
  };
}

/** Põe (ou troca) `<mime>=<desktopId>;` em [Default Applications], sem mexer no resto; null = arquivo novo. */
export function setMimeDefault(mimeapps: string | null, mime: string, desktopId: string): string {
  const entry = `${mime}=${desktopId};`;
  if (mimeapps === null || mimeapps.trim() === '') return `[Default Applications]\n${entry}\n`;
  const eol = mimeapps.includes('\r\n') ? '\r\n' : '\n';
  const lines = mimeapps.split(/\r?\n/);
  const header = lines.findIndex((l) => l.trim() === '[Default Applications]');
  if (header < 0) {
    const body = lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines;
    return [...body, '', '[Default Applications]', entry, ''].join(eol);
  }
  let end = lines.length;
  for (let i = header + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  for (let i = header + 1; i < end; i++) {
    if (lines[i]!.startsWith(`${mime}=`)) {
      lines[i] = entry;
      return lines.join(eol);
    }
  }
  // Depois da última linha de conteúdo da seção (as vazias do fim ficam onde estão).
  let last = end - 1;
  while (last > header && lines[last]!.trim() === '') last--;
  lines.splice(last + 1, 0, entry);
  return lines.join(eol);
}

/** Textos das caixas com OK (inglês, palavras próprias): associado no Windows, associado no Linux, outro programa escolhido pelo usuário no Windows, falha com o motivo. */
export function associationMessage(result: { platform: 'win32' | 'linux'; ok: boolean; detail?: string; otherDefault?: boolean }): string {
  if (!result.ok) return `Could not associate .flu and .nfl files. ${result.detail ?? 'Unknown error.'}`;
  if (result.platform === 'win32') {
    if (result.otherDefault) {
      return `${APP_NAME} was registered for .flu and .nfl files, but Windows is set to open them with another program. Right-click a .flu file, choose Open with > Choose another app and pick ${APP_NAME}.`;
    }
    return `The .flu and .nfl file types are now associated with ${APP_NAME}. Double-click a .flu file to open it here.`;
  }
  return `${APP_NAME} was added to the applications menu and registered for .flu and .nfl files.`;
}
