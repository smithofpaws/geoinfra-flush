// Export HTML Canvas: os dados que vão na página. O filme pré-calculado na exportação, em tabelas sem repetição (caminhos, pinturas, formas, campos, elementos, conteúdos, quadros),
// as grades de arredondamento e a leitura que confere a versão e a forma antes de a página desenhar. Não há o que comparar com o original (extensão do Flush).
// Puro e imutável; nada daqui entra no documento nem no Desfazer. As chaves curtas (c, m, o, x, z...) são do arquivo, não da interface.

import type { Matrix } from '../affine';
import type { InstanceRef, SoundEnvelopePoint, SoundSync } from '../document';
import type { Fill, Stroke } from '../shape';
import type { Gradient } from '../gradient';
import type { TextField } from '../text/field';
import type { FontMappingPrefs, FontStyleName } from '../text/fonts';
import type { FontFaceInfo } from '../text/sfnt';

/** A versão do formato dos dados: a página sempre leva o player do mesmo build (readHtmlMovie recusa outra). Mudou a forma dos dados → sobe (2: a apresentação, `slides`; 3: `slides.start`; 4: `sound`). */
export const HTML_MOVIE_VERSION = 4;
/** Coordenadas (pontos, controles, tx e ty) em inteiros de 1/1000 px: a grade de twips (1/20 px = 50) volta exata. */
export const HTML_COORD_UNIT = 1000;
/**
 * Os pontos de um quadro de Shape Tween ficam fora da grade de twips e vão sem arredondar (px, como o modelo os tem; o JSON devolve o mesmo número): o Skia decide a aproximação do traço de
 * uma curva por limiares, e 0,0005 px a mais ou a menos já trocou o desenho dos pixels da borda em relação ao Export Image (canal 58 no swf-anim, o traço de 2 px do morph).
 * Reta e curva exatas, ao lado das de grade (operações 1 e 2).
 */
export const HTML_EXACT_LINE = 3;
export const HTML_EXACT_CURVE = 4;
/** a, b, c e d das matrizes (elemento e gradiente) em inteiros de 1/65536: a grade 16.16 do original volta exata. */
export const HTML_LINEAR_UNIT = 65536;

/** [a, b, c, d] × HTML_LINEAR_UNIT e [tx, ty] × HTML_COORD_UNIT, inteiros. */
export type HtmlMatrix = readonly [number, number, number, number, number, number];

/** O gradiente do modelo com a matriz em HtmlMatrix. */
export type HtmlGradient = Omit<Gradient, 'matrix'> & { readonly matrix: HtmlMatrix };
/** Pintura de bitmap: `b` = índice em bitmaps; `m` = [a, b, c, d, tx, ty] com os números exatos (a amostragem depende da fração). A cor trocada a página refaz. */
export interface HtmlBitmapPaint {
  readonly b: number;
  readonly m: readonly [number, number, number, number, number, number];
  readonly clipped?: true;
}

/** O Fill do modelo (sem `solid`: só o Info o usa), com o gradiente em HtmlGradient e o bitmap em HtmlBitmapPaint. */
export type HtmlFillRecord = Omit<Fill, 'gradient' | 'solid' | 'bitmap'> & { readonly gradient?: HtmlGradient; readonly bitmap?: HtmlBitmapPaint };
/** O Stroke do modelo, com o gradiente em HtmlGradient e o bitmap em HtmlBitmapPaint. */
export type HtmlStrokeRecord = Omit<Stroke, 'gradient' | 'bitmap'> & { readonly gradient?: HtmlGradient; readonly bitmap?: HtmlBitmapPaint };

/** Fill ou Stroke do modelo (sem `solid`), com a matriz do gradiente em HtmlMatrix. */
export type HtmlPaint = { readonly fill: HtmlFillRecord } | { readonly stroke: HtmlStrokeRecord };

export type HtmlElement =
  /** Grupo ou Drawing Object: o conteúdo (índice em contents). o = Drawing Object, x = grupo `masking`, z = marca de quadro vazio (markLoopBlank). */
  | { readonly k: 'g'; readonly c: number; readonly m?: HtmlMatrix; readonly o?: 1; readonly x?: 1; readonly z?: 1 }
  /**
   * Instância: `id` = symbolId; `r` = o InstanceRef sem symbolId nem post. Graphic: `c` = o conteúdo que o palco mostra. Movie Clip e Button (o tipo da instância): `t` = índice em
   * symbols, o conteúdo vem do player.
   */
  | { readonly k: 'i'; readonly id: string; readonly r: Omit<InstanceRef, 'symbolId' | 'post'>; readonly c?: number; readonly t?: number; readonly m?: HtmlMatrix; readonly z?: 1 }
  /** Bitmap: índice em bitmaps. */
  | { readonly k: 'b'; readonly b: number; readonly m?: HtmlMatrix }
  /** Campo de texto: índice em texts. */
  | { readonly k: 't'; readonly t: number; readonly m?: HtmlMatrix };

/** Os nascimentos dos Movie Clips de um quadro: caminho → primeiro quadro da corrida em que esse caminho tem esse símbolo. */
export type HtmlBirths = Readonly<Record<string, number>>;

/** O FontPayload da página: só as faces que o texto do filme usa, cada `file` trocado por `page-font:N` (nenhum caminho do sistema na página); bytes em data URI. */
export interface HtmlFonts {
  readonly mapping: FontMappingPrefs;
  readonly defaultFont: string;
  readonly defaultStyle: FontStyleName | '';
  readonly faces: readonly { readonly info: FontFaceInfo; readonly uri: string }[];
  readonly embedded: readonly { readonly postScript: string; readonly family: string; readonly style: string; readonly uri: string }[];
}

/** Uma tela da apresentação: o nome, a mãe, a timeline (índice em `scenes`) e a matriz dela. */
export interface HtmlSlideScreen {
  readonly name: string;
  /** A mãe: índice nesta lista, menor que o da filha; −1 só na primeira (a raiz). */
  readonly parent: number;
  /** A timeline da tela: índice em `scenes`. */
  readonly scene: number;
  /** A matriz da tela (dela → da mãe), números exatos [a, b, c, d, tx, ty]: a translação composta e a cadeia saem bit a bit iguais às do documento (não passam pela grade de HtmlMatrix). */
  readonly m: readonly [number, number, number, number, number, number];
}

/** A apresentação: as telas na pré-ordem, as paradas da navegação e se a página mostra o número do slide. */
export interface HtmlSlides {
  readonly screens: readonly HtmlSlideScreen[];
  /** `s` = a tela parada; `shown` = as que aparecem, de baixo para cima (crescentes, com `s`). */
  readonly stops: readonly { readonly s: number; readonly shown: readonly number[] }[];
  /** O número "n / total" no canto da página. */
  readonly number: boolean;
  /** A parada em que a página começa (índice em `stops`); ausente = 0. Só o Test Movie a partir do slide atual grava outro valor. */
  readonly start?: number;
}

export interface HtmlSoundItem {
  readonly rate: 0 | 1 | 2 | 3;
  readonly bits: 8 | 16;
  readonly stereo: boolean;
  /** Amostras por canal. */
  readonly count: number;
  /** data:audio/wav ou data:audio/mpeg, em base64. */
  readonly uri: string;
}
/** f = quadro do filme, n = duração, i = índice em `items`, y = Sync, r = Repeat. `s` só quando o envelope ou o trecho muda o som. */
export interface HtmlSoundKey {
  readonly f: number;
  readonly n: number;
  readonly i: number;
  readonly y: SoundSync;
  readonly r: number;
  readonly s?: { readonly in: number; readonly out: number; readonly e: readonly SoundEnvelopePoint[] };
}
export interface HtmlSound {
  readonly items: readonly HtmlSoundItem[];
  readonly keys: readonly HtmlSoundKey[];
  /** Por id de símbolo usado como Button: os quadros dele e os keyframes com som. */
  readonly buttons: Readonly<Record<string, { readonly n: number; readonly keys: readonly HtmlSoundKey[] }>>;
  /** Por id de símbolo usado como Movie Clip: os quadros dele e os keyframes com som. Ausente = nenhum clipe com som. */
  readonly clips?: Readonly<Record<string, { readonly n: number; readonly keys: readonly HtmlSoundKey[] }>>;
  /** Só com `clips`: de um Button vive só o estado à vista (ActionScript 1.0 e 2.0). Ausente = Up, Over e Down vivem juntos. */
  readonly oneState?: true;
  /** Só numa apresentação, em paralelo a `slides.screens`: os keyframes com som de cada tela (`f` = quadro da tela). `keys` fica vazio. */
  readonly screens?: readonly (readonly HtmlSoundKey[])[];
  /** A saída abre sem gesto. Só o Test Movie escreve. */
  readonly auto?: true;
}

export interface HtmlMovie {
  readonly v: typeof HTML_MOVIE_VERSION;
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  readonly background: string;
  /** Fit to window da janela de exportar. */
  readonly fit: boolean;
  /**
   * Cada caminho uma vez, achatado: [1, ax, ay, bx, by] reta, [2, ax, ay, cx, cy, bx, by] curva (inteiros de 1/1000 px), [0] fim de laço (laços do Shape Tween). Os quadros do Shape Tween
   * usam [3, ...] e [4, ...], reta e curva com os mesmos números em px que o modelo tem (HTML_EXACT_LINE).
   */
  readonly paths: readonly (readonly number[])[];
  /** Cada pintura uma vez. */
  readonly paints: readonly HtmlPaint[];
  /** Forma: o caminho e, por aresta, [esquerda, direita, traço] (índice em paints + 1; 0 = nada). */
  readonly shapes: readonly { readonly p: number; readonly s: readonly number[] }[];
  /** Quadro de Shape Tween: [pintura, caminho dos laços] por cor e a forma dos traços. */
  readonly tweens: readonly { readonly f: readonly (readonly [number, number])[]; readonly s: number }[];
  /** Campos de texto como o modelo os tem (sem recolor), cada um uma vez. */
  readonly texts: readonly TextField[];
  readonly elements: readonly HtmlElement[];
  /** FrameContent: forma e elementos (de baixo para cima). */
  readonly contents: readonly { readonly s: number; readonly e: readonly number[] }[];
  /**
   * Símbolos usados como Movie Clip ou Button: o conteúdo de cada quadro (symbolFrameContent; índice em contents, −1 = quadro sem nada a mostrar, a marca de markLoopBlank) e os
   * nascimentos dos Movie Clips de dentro por quadro.
   */
  readonly symbols: readonly { readonly id: string; readonly frames: readonly number[]; readonly births: readonly HtmlBirths[] }[];
  /** Cenas na ordem: nome, papéis (−1 plain, −2 hidden, m ≥ 0 cortada pela máscara m), linhas desenhadas e o quadro (índice em frames) de cada quadro. */
  readonly scenes: readonly { readonly name: string; readonly roles: readonly number[]; readonly drawn: readonly (0 | 1)[]; readonly frames: readonly number[] }[];
  /** Quadros da raiz, cada um uma vez: por linha, conteúdo + 1, −(tween + 1) ou 0; e os nascimentos. */
  readonly frames: readonly { readonly l: readonly number[]; readonly b?: HtmlBirths }[];
  readonly bitmaps: readonly { readonly id: string; readonly w: number; readonly h: number; readonly smooth: boolean; readonly uri: string }[];
  readonly fonts: HtmlFonts;
  /** Só numa apresentação: com ela, `scenes` são as timelines das telas (uma por tela, na ordem de `slides.screens`), que tocam todas ao mesmo tempo, não em sequência. */
  readonly slides?: HtmlSlides;
  /** Só com Include sound e algum som a tocar. */
  readonly sound?: HtmlSound;
}

/** O caminho de um elemento: `L<linha>` na cena (base) ou `G<índice>` no símbolo (base vazia), seguido dos índices através de grupos e conteúdos de Graphic. O build e o player contam igual. */
export const htmlPathAt = (base: string, j: number): string => (base === '' ? `G${j}` : `${base}/${j}`);

// ---- Os arredondamentos ----

/** Os arredondamentos: valor na grade volta exato; fora dela, erro ≤ meia unidade (0,0005 px; 1/131072). */
export const toCoord = (px: number): number => Math.round(px * HTML_COORD_UNIT);
export const fromCoord = (n: number): number => n / HTML_COORD_UNIT;
const toLinear = (v: number): number => Math.round(v * HTML_LINEAR_UNIT);
const fromLinear = (n: number): number => n / HTML_LINEAR_UNIT;

export const toHtmlMatrix = (m: Matrix): HtmlMatrix => [toLinear(m.a), toLinear(m.b), toLinear(m.c), toLinear(m.d), toCoord(m.tx), toCoord(m.ty)];
export const fromHtmlMatrix = (m: HtmlMatrix): Matrix => ({ a: fromLinear(m[0]), b: fromLinear(m[1]), c: fromLinear(m[2]), d: fromLinear(m[3]), tx: fromCoord(m[4]), ty: fromCoord(m[5]) });

// ---- A leitura ----

export type HtmlMovieRead = { readonly ok: true; readonly movie: HtmlMovie } | { readonly ok: false; readonly message: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isIndex = (v: unknown, length: number): boolean => isInt(v) && v >= 0 && v < length;
const isMatrix = (v: unknown): boolean => Array.isArray(v) && v.length === 6 && v.every(isInt);

const isFiniteNumber = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);

/** Quantas arestas (retas e curvas) um caminho achatado tem; null se a sequência de operações é inválida (as de grade pedem inteiros; as exatas, números finitos). */
function pathSegments(path: readonly unknown[]): number | null {
  let at = 0;
  let segments = 0;
  while (at < path.length) {
    const op = path[at];
    if (op === 0) {
      at += 1;
      continue;
    }
    const curve = op === 2 || op === HTML_EXACT_CURVE;
    if (!(op === 1 || op === 2 || op === HTML_EXACT_LINE || op === HTML_EXACT_CURVE)) return null;
    const end = at + (curve ? 7 : 5);
    if (end > path.length) return null;
    const operands = path.slice(at + 1, end);
    if (!operands.every(op <= 2 ? isInt : isFiniteNumber)) return null;
    at = end;
    segments++;
  }
  return segments;
}

/** A chave de uma instância: a de quem a contém, o caminho, o símbolo e, num Movie Clip, o nascimento. O player e o som usam a mesma. */
export const htmlInstanceKey = (prefix: string, path: string, symbolId: string, birth?: number): string =>
  birth === undefined ? `${prefix}${path}@${symbolId}` : `${prefix}${path}@${symbolId}@${birth}`;

interface HtmlElementLike {
  readonly k: string;
  readonly c?: number;
}

/** Algum elemento, por grupo ou conteúdo de Graphic, chega a si mesmo (busca em profundidade sem recursão: o dado pode ser hostil). */
function hasCycle(elements: readonly HtmlElementLike[], contents: readonly { readonly e: readonly number[] }[]): boolean {
  // Nós: elementos 0..E−1 e conteúdos E..E+C−1. Cor 0 = não visto, 1 = no caminho, 2 = pronto.
  const E = elements.length;
  const color = new Uint8Array(E + contents.length);
  const children = (node: number): readonly number[] => (node < E ? (elements[node]!.c !== undefined ? [E + elements[node]!.c!] : []) : contents[node - E]!.e);
  for (let root = 0; root < color.length; root++) {
    if (color[root] !== 0) continue;
    const stack: { node: number; next: number }[] = [{ node: root, next: 0 }];
    color[root] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const kids = children(top.node);
      if (top.next >= kids.length) {
        color[top.node] = 2;
        stack.pop();
        continue;
      }
      const kid = kids[top.next++]!;
      if (color[kid] === 1) return true;
      if (color[kid] === 0) {
        color[kid] = 1;
        stack.push({ node: kid, next: 0 });
      }
    }
  }
  return false;
}

/**
 * Confere `v === HTML_MOVIE_VERSION` e a forma das tabelas (índices dentro delas, inteiros nas grades). A mensagem é em inglês, para a página. Nada aqui muda o que recebe; quem
 * passa daqui pode indexar as tabelas sem olhar de novo.
 */
export function readHtmlMovie(json: unknown): HtmlMovieRead {
  const fail = (message: string): HtmlMovieRead => ({ ok: false, message });
  if (!isObject(json)) return fail('The movie data is not an object.');
  if (json.v !== HTML_MOVIE_VERSION) return fail(`This page has movie data version ${String(json.v)}, but the player reads version ${HTML_MOVIE_VERSION}.`);
  const tables = ['paths', 'paints', 'shapes', 'tweens', 'texts', 'elements', 'contents', 'symbols', 'scenes', 'frames', 'bitmaps'] as const;
  for (const name of tables) if (!Array.isArray(json[name])) return fail(`The movie data has no "${name}" table.`);
  if (!(typeof json.width === 'number' && json.width > 0) || !(typeof json.height === 'number' && json.height > 0)) return fail('The movie size is not valid.');
  if (!(typeof json.frameRate === 'number' && json.frameRate > 0)) return fail('The frame rate is not valid.');
  if (typeof json.background !== 'string' || typeof json.fit !== 'boolean') return fail('The movie background or fit setting is not valid.');
  if (!isObject(json.fonts) || !Array.isArray(json.fonts.faces) || !Array.isArray(json.fonts.embedded) || !Array.isArray(json.fonts.mapping)) return fail('The movie fonts are not valid.');

  const t = json as unknown as Record<(typeof tables)[number], unknown[]> & Record<string, unknown>;
  const [paths, paints, shapes, tweens, texts, elements, contents, symbols, scenes, frames, bitmaps] = tables.map((n) => t[n]!) as [
    number[][], unknown[], Record<string, unknown>[], Record<string, unknown>[], unknown[], Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[],
  ];

  const segmentsOf: number[] = [];
  for (const [i, path] of paths.entries()) {
    const n = Array.isArray(path) ? pathSegments(path) : null;
    if (n === null) return fail(`Path ${i} is not valid.`);
    segmentsOf.push(n);
  }
  for (const [i, paint] of paints.entries()) if (!isObject(paint) || !(isObject(paint.fill) !== isObject(paint.stroke))) return fail(`Paint ${i} is not valid.`);
  for (const [i, paint] of paints.entries()) {
    const record = ((paint as Record<string, unknown>).fill ?? (paint as Record<string, unknown>).stroke) as Record<string, unknown>;
    const b = record.bitmap;
    if (b === undefined) continue;
    const ok = isObject(b) && isIndex(b.b, bitmaps.length) && Array.isArray(b.m) && b.m.length === 6 && b.m.every(isFiniteNumber);
    if (!ok) return fail(`Paint ${i} has a bitmap that is not valid.`);
  }
  for (const [i, shape] of shapes.entries()) {
    if (!isObject(shape) || !isIndex(shape.p, paths.length) || !Array.isArray(shape.s)) return fail(`Shape ${i} is not valid.`);
    if (shape.s.length !== segmentsOf[shape.p as number]! * 3 || !shape.s.every((n) => isIndex(n, paints.length + 1))) return fail(`Shape ${i} does not match its path.`);
  }
  for (const [i, tween] of tweens.entries()) {
    const ok = isObject(tween) && isIndex(tween.s, shapes.length) && Array.isArray(tween.f) && tween.f.every((p) => Array.isArray(p) && p.length === 2 && isIndex(p[0], paints.length) && isIndex(p[1], paths.length));
    if (!ok) return fail(`Shape tween ${i} is not valid.`);
  }
  for (const [i, text] of texts.entries()) if (!isObject(text)) return fail(`Text field ${i} is not valid.`);
  for (const [i, b] of bitmaps.entries()) {
    if (!isObject(b) || typeof b.id !== 'string' || !isInt(b.w) || !isInt(b.h) || typeof b.smooth !== 'boolean' || typeof b.uri !== 'string') return fail(`Bitmap ${i} is not valid.`);
  }
  for (const [i, e] of elements.entries()) {
    if (!isObject(e) || (e.m !== undefined && !isMatrix(e.m))) return fail(`Element ${i} is not valid.`);
    if (e.k === 'g') {
      if (!isIndex(e.c, contents.length)) return fail(`Element ${i} points outside the contents.`);
    } else if (e.k === 'i') {
      if (typeof e.id !== 'string' || !isObject(e.r)) return fail(`Element ${i} is not valid.`);
      if (e.c !== undefined && !isIndex(e.c, contents.length)) return fail(`Element ${i} points outside the contents.`);
      if (e.t !== undefined && !isIndex(e.t, symbols.length)) return fail(`Element ${i} points outside the symbols.`);
      if ((e.c === undefined) === (e.t === undefined)) return fail(`Element ${i} needs a content or a symbol, not both.`);
    } else if (e.k === 'b') {
      if (!isIndex(e.b, bitmaps.length)) return fail(`Element ${i} points outside the bitmaps.`);
    } else if (e.k === 't') {
      if (!isIndex(e.t, texts.length)) return fail(`Element ${i} points outside the text fields.`);
    } else return fail(`Element ${i} has an unknown kind.`);
  }
  for (const [i, c] of contents.entries()) {
    if (!isObject(c) || !isIndex(c.s, shapes.length) || !Array.isArray(c.e) || !c.e.every((n) => isIndex(n, elements.length))) return fail(`Content ${i} is not valid.`);
  }
  // Elementos e conteúdos formam uma árvore: um ciclo (um grupo que se contém) travaria o desenho.
  if (hasCycle(elements as unknown as HtmlElementLike[], contents as unknown as { e: number[] }[])) return fail('The movie contents contain themselves.');
  for (const [i, s] of symbols.entries()) {
    const ok =
      isObject(s) &&
      typeof s.id === 'string' &&
      Array.isArray(s.frames) &&
      s.frames.length > 0 &&
      s.frames.every((n) => n === -1 || isIndex(n, contents.length)) &&
      Array.isArray(s.births) &&
      s.births.length === s.frames.length &&
      s.births.every((b) => isObject(b) && Object.values(b).every(isInt));
    if (!ok) return fail(`Symbol ${i} is not valid.`);
  }
  for (const [i, f] of frames.entries()) {
    const ok = isObject(f) && Array.isArray(f.l) && f.l.every((n) => isInt(n) && (n > 0 ? n - 1 < contents.length : n < 0 ? -n - 1 < tweens.length : true)) && (f.b === undefined || (isObject(f.b) && Object.values(f.b).every(isInt)));
    if (!ok) return fail(`Frame ${i} is not valid.`);
  }
  if (scenes.length === 0) return fail('The movie has no scenes.');
  for (const [i, s] of scenes.entries()) {
    const ok = isObject(s) && typeof s.name === 'string' && Array.isArray(s.roles) && Array.isArray(s.drawn) && Array.isArray(s.frames) && s.frames.length > 0 && s.frames.every((n) => isIndex(n, frames.length));
    if (!ok) return fail(`Scene ${i} is not valid.`);
    const rows = (s.roles as unknown[]).length;
    if (!(s.roles as unknown[]).every((r) => isInt(r) && r >= -2 && r < rows) || (s.drawn as unknown[]).length !== rows) return fail(`Scene ${i} has wrong layer data.`);
    for (const n of s.frames as number[]) if ((frames[n]!.l as unknown[]).length !== rows) return fail(`Scene ${i} has a frame with the wrong number of layers.`);
  }
  if (json.slides !== undefined) {
    const bad = slidesProblem(json.slides, scenes.length);
    if (bad) return fail(bad);
  }
  if (json.sound !== undefined) {
    const lengths = (scenes as { frames: unknown[] }[]).map((s) => s.frames.length);
    const bad = soundProblem(
      json.sound,
      lengths.reduce((a, b) => a + b, 0),
      new Map((symbols as unknown as HtmlMovie['symbols']).map((s) => [s.id, s.frames.length])),
      json.slides === undefined ? null : (json.slides as HtmlSlides).screens.map((s) => lengths[s.scene]!),
    );
    if (bad) return fail(bad);
  }
  return { ok: true, movie: json as unknown as HtmlMovie };
}

const isCount = (v: unknown): boolean => isInt(v) && v >= 0;
const SOUND_SYNCS: readonly unknown[] = ['event', 'start', 'stop', 'stream'];

/** O que há de errado no `sound` de um filme de `frames` quadros com os símbolos dados (id → quadros) e, numa apresentação, as telas (quadros de cada uma), ou null. */
function soundProblem(sound: unknown, frames: number, symbols: ReadonlyMap<string, number>, screens: readonly number[] | null): string | null {
  if (!isObject(sound) || !Array.isArray(sound.items) || !Array.isArray(sound.keys) || !isObject(sound.buttons)) return 'The sound data is not valid.';
  const items = sound.items as unknown[];
  for (const [i, s] of items.entries()) {
    const ok = isObject(s) && isIndex(s.rate, 4) && (s.bits === 8 || s.bits === 16) && typeof s.stereo === 'boolean' && isCount(s.count) && typeof s.uri === 'string';
    if (!ok) return `Sound ${i} is not valid.`;
  }
  const keysProblem = (keys: unknown[], total: number): boolean => {
    let last = 0;
    return keys.every((k) => {
      if (!isObject(k) || !isIndex(k.f, total) || !isInt(k.n) || k.n < 1 || (k.f as number) + k.n > total || (k.f as number) < last) return false;
      last = k.f as number;
      if (!isIndex(k.i, items.length) || !SOUND_SYNCS.includes(k.y) || !isIndex(k.r, 65536)) return false;
      const s = k.s;
      if (s === undefined) return true;
      return isObject(s) && isFiniteNumber(s.in) && isFiniteNumber(s.out) && Array.isArray(s.e) && s.e.every((p) => isObject(p) && isFiniteNumber(p.at) && isFiniteNumber(p.left) && isFiniteNumber(p.right));
    });
  };
  if (!keysProblem(sound.keys as unknown[], frames)) return 'The sound keyframes are not valid.';
  for (const b of Object.values(sound.buttons)) {
    if (!isObject(b) || !isInt(b.n) || b.n < 1 || !Array.isArray(b.keys) || !keysProblem(b.keys, b.n)) return 'The button sounds are not valid.';
  }
  const bad = 'The movie clip sounds are not valid.';
  if (sound.clips !== undefined) {
    if (!isObject(sound.clips) || Object.keys(sound.clips).length === 0) return bad;
    for (const [id, c] of Object.entries(sound.clips)) {
      if (!isObject(c) || c.n !== symbols.get(id) || !Array.isArray(c.keys) || !keysProblem(c.keys, c.n as number)) return bad;
    }
  }
  if (sound.oneState !== undefined && (sound.clips === undefined || sound.oneState !== true)) return bad;
  const slideBad = 'The slide sounds are not valid.';
  if (screens === null) {
    if (sound.screens !== undefined) return slideBad;
  } else {
    const own = sound.screens;
    if ((sound.keys as unknown[]).length > 0 || !Array.isArray(own) || own.length !== screens.length) return slideBad;
    if (!own.every((keys, i) => Array.isArray(keys) && keysProblem(keys, screens[i]!))) return slideBad;
  }
  if (sound.auto !== undefined && sound.auto !== true) return 'The sound data is not valid.';
  return null;
}

/** O que há de errado nos `slides` (a forma e os índices), ou null. As mensagens são para a página, em inglês. */
function slidesProblem(slides: unknown, sceneCount: number): string | null {
  if (!isObject(slides) || typeof slides.number !== 'boolean' || !Array.isArray(slides.screens) || !Array.isArray(slides.stops)) return 'The slide data is not valid.';
  const screens = slides.screens as unknown[];
  if (screens.length === 0) return 'The slide data has no screens.';
  for (const [i, s] of screens.entries()) {
    const ok =
      isObject(s) &&
      typeof s.name === 'string' &&
      isInt(s.parent) &&
      (i === 0 ? s.parent === -1 : s.parent >= 0 && s.parent < i) &&
      isIndex(s.scene, sceneCount) &&
      Array.isArray(s.m) &&
      s.m.length === 6 &&
      s.m.every(isFiniteNumber);
    if (!ok) return `Slide screen ${i} is not valid.`;
  }
  const stops = slides.stops as unknown[];
  if (stops.length === 0) return 'The slide data has no stops.';
  if (slides.start !== undefined && !isIndex(slides.start, stops.length)) return 'Slide start is not valid.';
  for (const [i, stop] of stops.entries()) {
    const shown = isObject(stop) && Array.isArray(stop.shown) ? (stop.shown as unknown[]) : null;
    const ok = isObject(stop) && isIndex(stop.s, screens.length) && shown !== null && shown.every((n) => isIndex(n, screens.length)) && shown.every((n, k) => k === 0 || (n as number) > (shown[k - 1] as number)) && shown.includes(stop.s);
    if (!ok) return `Slide stop ${i} is not valid.`;
  }
  return null;
}
