// File > Publish Preview. Regras como o original › menus.publishPreview e
// publish-preview-writes-all-checked: os itens e a ordem, o Default que segue o formato marcado, o que cada um abre. A prévia HTML do Flush é uma
// CÓPIA da página publicada com o Ruffle (o navegador não toca o original sozinho), servida por um servidor local só de leitura.
// Puro (sem DOM nem Node): o processo principal e o renderer só aplicam.

import { swfFileNameOf, htmlFileNameOf, joinPath, docBaseName, type PublishSettings } from './publish';
import type { DocumentFile } from './session';

export type PublishPreviewItem = 'default' | 'swf' | 'html' | 'gif' | 'jpeg' | 'png' | 'projector';
export interface PublishPreviewMenuItem {
  readonly item: PublishPreviewItem;
  /** "Default - (HTML)", "Default - (Flush)", "Flush", "HTML", "GIF", "JPEG", "PNG", "Projector". */
  readonly label: string;
  /** 'F12' só no Default. */
  readonly shortcut: string | null;
  readonly enabled: boolean;
}

/**
 * O submenu File > Publish Preview na ordem do original (menus.publishPreview): Default com o HTML se marcado, senão o SWF (nenhum dos dois: "Default -
 * (o original)" desabilitado, não conferido); o original e HTML habilitados pelo formato marcado; GIF, JPEG, PNG e Projector sempre desabilitados (o Flush não os grava).
 */
export function publishPreviewMenu(s: PublishSettings): readonly PublishPreviewMenuItem[] {
  const defaultIsHtml = s.html;
  return [
    { item: 'default', label: `Default - (${defaultIsHtml ? 'HTML' : 'Flush'})`, shortcut: 'F12', enabled: s.html || s.swf },
    { item: 'swf', label: 'Flush', shortcut: null, enabled: s.swf },
    { item: 'html', label: 'HTML', shortcut: null, enabled: s.html },
    { item: 'gif', label: 'GIF', shortcut: null, enabled: false },
    { item: 'jpeg', label: 'JPEG', shortcut: null, enabled: false },
    { item: 'png', label: 'PNG', shortcut: null, enabled: false },
    { item: 'projector', label: 'Projector', shortcut: null, enabled: false },
  ];
}

/** O que o item abre depois de publicar: 'html' (navegador), 'swf' (janela do Test Movie) ou null (desabilitado: não publica nada). */
export function publishPreviewOpens(item: PublishPreviewItem, s: PublishSettings): 'html' | 'swf' | null {
  if (item === 'default') return s.html ? 'html' : s.swf ? 'swf' : null;
  if (item === 'swf') return s.swf ? 'swf' : null;
  if (item === 'html') return s.html ? 'html' : null;
  return null;
}

/** A pasta das cópias da prévia dentro da temporária (o processo principal serve só ela e o Ruffle). */
export const PREVIEW_FOLDER = 'flush-preview';
/** Onde a página da prévia busca o Ruffle (o servidor local serve a pasta do Ruffle do programa em /ruffle/). */
export const RUFFLE_PREVIEW_SRC = '/ruffle/ruffle.js';

/** A configuração que a prévia injeta (sem o publicPath, que vem de ruffleSrc). */
export const PREVIEW_PLAYER_CONFIG = { autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false } as const;

/** A cópia da prévia: `<tempDir>/flush-preview/<key>/` com os nomes do Publish (htmlFileNameOf, swfFileNameOf). `key` = o id de sessão do documento. */
export function previewCopyPaths(file: DocumentFile, s: PublishSettings, tempDir: string, key: string): { readonly dir: string; readonly html: string; readonly swf: string } {
  const dir = joinPath(joinPath(tempDir, PREVIEW_FOLDER), key);
  const base = docBaseName(file.name);
  return { dir, html: joinPath(dir, htmlFileNameOf(s, base)), swf: joinPath(dir, swfFileNameOf(s, base)) };
}

/**
 * A página da prévia: a publicada com, antes de `</head>` (sem `</head>`, no começo), a configuração do Ruffle (publicPath da pasta de `ruffleSrc`, autoplay "on",
 * unmuteOverlay "hidden", splashScreen false) e o `<script src>` do Ruffle. Nada mais muda: tirar as linhas injetadas devolve `published`. A configuração usa
 * `globalThis.RufflePlayer` (o guardrail do core barra o texto `window.`; precedente: ORIG_WINDOW_WORD em openDocuments.ts).
 */
export function previewHtml(published: string, ruffleSrc: string = RUFFLE_PREVIEW_SRC): string {
  const folder = ruffleSrc.slice(0, ruffleSrc.lastIndexOf('/') + 1);
  const config = `globalThis.RufflePlayer = globalThis.RufflePlayer || {}; globalThis.RufflePlayer.config = ${JSON.stringify({ publicPath: folder, ...PREVIEW_PLAYER_CONFIG })};`;
  const injected = `<script>${config}</script>\n<script src=${JSON.stringify(ruffleSrc)}></script>\n`;
  const at = published.indexOf('</head>');
  return at < 0 ? injected + published : published.slice(0, at) + injected + published.slice(at);
}

/**
 * O pedido ao servidor da prévia (o pathname da URL): `/ruffle/<arquivo>` → root 'ruffle'; o resto → root 'preview' com as partes decodificadas.
 * null = recusado: parte vazia, ".", "..", com "/", "\\", ":" ou NUL depois de decodificar, ou percent-encoding inválido.
 */
export function previewRequest(pathname: string): { readonly root: 'ruffle' | 'preview'; readonly parts: readonly string[] } | null {
  if (!pathname.startsWith('/')) return null;
  const raw = pathname.slice(1).split('/');
  const root: 'ruffle' | 'preview' = raw[0] === 'ruffle' ? 'ruffle' : 'preview';
  const encoded = root === 'ruffle' ? raw.slice(1) : raw;
  if (encoded.length === 0) return null;
  const parts: string[] = [];
  for (const piece of encoded) {
    let part: string;
    try {
      part = decodeURIComponent(piece);
    } catch {
      return null;
    }
    if (part === '' || part === '.' || part === '..' || /[/:\0]/.test(part) || part.includes(String.fromCharCode(92))) return null;
    parts.push(part);
  }
  return { root, parts };
}

/** `http://127.0.0.1:<port>/<partes com encodeURIComponent>`. */
export const previewHref = (port: number, parts: readonly string[]): string => `http://127.0.0.1:${port}/${parts.map(encodeURIComponent).join('/')}`;

/** .html → text/html; charset=utf-8, .swf → o MIME do filme, .js → text/javascript, .wasm → application/wasm, .map/.json → application/json, resto → application/octet-stream. */
export function previewContentType(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  switch (name.includes('.') ? ext : '') {
    case 'html':
      return 'text/html; charset=utf-8';
    case 'swf':
      return 'application/x-shockwave-flash';
    case 'js':
      return 'text/javascript';
    case 'wasm':
      return 'application/wasm';
    case 'map':
    case 'json':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}
