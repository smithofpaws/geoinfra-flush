// A página do File > Publish (modelo SWF Only): os pares que o original passa ao player e o texto próprio da
// página (clean-room: HTML5 em UTF-8, sem o identificador, o endereço de download nem a detecção de versão do modelo do original).

import type { PublishSettings } from './publish';

export interface HtmlPageInput {
  readonly settings: PublishSettings;
  /** O nome do SWF como a página o chama (swfFileNameOf). */
  readonly swfName: string;
  /** O título e o id/name: o nome da página sem extensão. */
  readonly title: string;
  /** Tamanho e fundo do documento. */
  readonly width: number;
  readonly height: number;
  readonly background: string;
}
type Pair = readonly [string, string];

const SALIGN_H = { left: 'l', center: '', right: 'r' } as const;
const SALIGN_V = { top: 't', center: '', bottom: 'b' } as const;

/**
 * Os pares do player, na ordem do SWF Only: object = width, height, id, align; params = allowScriptAccess, allowFullScreen, movie, [play false],
 * [loop false], [menu false], quality, [devicefont true], [scale], [salign], [wmode], bgcolor; embed = src, os mesmos [..] e quality, bgcolor, width, height,
 * name, align, allowScriptAccess, allowFullScreen, type. `[..]` só quando foge do padrão. width/height = documento (Match Movie), os pixels ou "N%".
 * align: Default = "middle". salign: l, r, t, b e combinados (lt, rb); centro/centro não entra.
 */
export function htmlPlayerPairs(input: HtmlPageInput): { readonly object: readonly Pair[]; readonly params: readonly Pair[]; readonly embed: readonly Pair[] } {
  const s = input.settings;
  const size = (n: number | null, doc: number): string => {
    const v = String(n ?? doc);
    return s.dimensions === 'percent' ? `${v}%` : v;
  };
  const width = s.dimensions === 'match' ? String(input.width) : size(s.htmlWidth, input.width);
  const height = s.dimensions === 'match' ? String(input.height) : size(s.htmlHeight, input.height);
  const align = s.htmlAlign === 'default' ? 'middle' : s.htmlAlign;
  const salign = `${SALIGN_H[s.hAlign]}${SALIGN_V[s.vAlign]}`;

  const playback: Pair[] = [
    ...(s.paused ? ([['play', 'false']] as Pair[]) : []),
    ...(!s.loop ? ([['loop', 'false']] as Pair[]) : []),
    ...(!s.displayMenu ? ([['menu', 'false']] as Pair[]) : []),
  ];
  const display: Pair[] = [
    ...(s.deviceFont ? ([['devicefont', 'true']] as Pair[]) : []),
    ...(s.scale !== 'showall' ? ([['scale', s.scale]] as Pair[]) : []),
    ...(salign !== '' ? ([['salign', salign]] as Pair[]) : []),
    ...(s.windowMode !== 'window' ? ([['wmode', s.windowMode]] as Pair[]) : []),
  ];
  const quality: Pair = ['quality', s.quality];
  const bgcolor: Pair = ['bgcolor', input.background];
  const access: Pair[] = [['allowScriptAccess', 'sameDomain'], ['allowFullScreen', 'false']];

  return {
    object: [['width', width], ['height', height], ['id', input.title], ['align', align]],
    params: [...access, ['movie', input.swfName], ...playback, quality, ...display, bgcolor],
    embed: [['src', input.swfName], ...playback, quality, ...display, bgcolor, ['width', width], ['height', height], ['name', input.title], ['align', align], ...access, ['type', 'application/x-shockwave-flash']],
  };
}

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attrs = (pairs: readonly Pair[]): string => pairs.map(([k, v]) => `${k}="${esc(v)}"`).join(' ');

/** A página inteira (UTF-8, texto próprio), com atributos escapados. */
export function publishHtml(input: HtmlPageInput): string {
  const { object, params, embed } = htmlPlayerPairs(input);
  const objectAttrs = attrs([['type', 'application/x-shockwave-flash'], ['data', input.swfName], ...object]);
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${esc(input.title)}</title>`,
    '</head>',
    `<body bgcolor="${esc(input.background)}">`,
    `<object ${objectAttrs}>`,
    ...params.map(([k, v]) => `  <param name="${esc(k)}" value="${esc(v)}">`),
    `  <embed ${attrs(embed)}>`,
    '</object>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
