// Modelo do documento. Código puro (sem DOM nem Electron) para poder ser testado no Node.
// Os valores padrão seguem um documento novo do original,

import type { Matrix } from './affine';
import type { EmbeddedFont } from './text/embeddedFonts';
import type { BlendMode } from './blend';
import type { ColorEffect, ColorTransform } from './colorEffect';
import type { Filter } from './filters';
import type { RasterPost } from './filterRaster';
import type { Point } from './geometry';
import type { PublishSettings } from './publish';
import type { PageSetup } from './pageSetup';
import type { FileInfo } from './fileInfo';
import type { TextField } from './text/field';
import type { SwatchList } from './swatches';
import { emptyShape, mergeShapes, type Shape } from './shape';

export type TweenKind = 'none' | 'classic' | 'shape';
/** Blend do Shape Tween (Properties > Tweening). */
export type ShapeBlend = 'distributive' | 'angular';
/** Rotate do Classic Tween (Properties > Tweening). */
export type ClassicRotate = 'none' | 'auto' | 'cw' | 'ccw';
/** As propriedades com curva própria no Custom Ease (Filters é guardada e ignorada até o). */
export type EaseProperty = 'position' | 'rotation' | 'scale' | 'color' | 'filters';
/** Pontos [P0, C, C, P1, C, C, P2, …] (comprimento 3k + 1, k ≥ 1), de (0, 0) a (1, 1), x das pontas crescente. */
export type EaseCurve = readonly (readonly [number, number])[];
/** O Custom Ease ligado: `single` = Use one setting for all properties (vale `curves.all`). Curva ausente = a de fábrica. */
export interface CustomEase {
  readonly single: boolean;
  readonly curves: Readonly<Partial<Record<'all' | EaseProperty, EaseCurve>>>;
}
/** As opções do Classic Tween além do Ease. `times` inteiro ≥ 0. Sem Custom Ease = `customEase` ausente. */
export interface ClassicTweenOptions {
  readonly rotate: ClassicRotate;
  readonly times: number;
  readonly scale: boolean;
  readonly sync: boolean;
  readonly snap: boolean;
  readonly customEase?: CustomEase;
  /** Orient to path. Ausente = desligado; nunca `false` nem `undefined` explícito. Só vale com camada guia. */
  readonly orient?: true;
}
/** Valores de fábrica do tween novo: Auto × 0, Scale, Sync e Snap marcados, sem Custom Ease. */
export const FACTORY_CLASSIC: ClassicTweenOptions = { rotate: 'auto', times: 0, scale: true, sync: true, snap: true };

/** Comportamento de um símbolo e de uma instância (Modify > Convert to Symbol, Properties). */
export type SymbolType = 'movieClip' | 'button' | 'graphic';

/** Pixels de um bitmap como o .fla os guarda. Imutável; os bytes nunca são mudados por ninguém. */
export type BitmapData =
  | { readonly format: 'jpeg'; readonly bytes: Uint8Array } // o arquivo JPEG como veio (começa com ff d8)
  | { readonly format: 'lossless'; readonly hasAlpha: boolean; readonly zlib: Uint8Array }; // A,R,G,B pré-multiplicado, de cima para baixo, num stream zlib só

/** O maior lado de um bitmap, em pixels: o documento gravado não abre com um lado maior. Quem aceita imagem de fora recusa acima disto. */
export const BITMAP_SIDE_MAX = 65535;

/** Bitmap da Library, só para exibir (vem do .fla; sem Import, sem edição). */
export interface BitmapItem {
  readonly kind: 'bitmap';
  readonly id: string; // 'media-N', único entre símbolos, pastas e mídias
  readonly name: string;
  readonly folder?: string; // id de LibraryFolder; ausente = raiz
  readonly modified?: number; // data do arquivo de origem, segundos desde 1970
  readonly sourcePath?: string; // como o .fla guarda (relativo)
  readonly width: number; // pixels, inteiro >= 1
  readonly height: number;
  readonly compression: 'photo' | 'lossless';
  /** Só Photo com qualidade própria (código 2), 0 a 100. Ausente = a do documento ou a do JPEG importado. */
  readonly quality?: number;
  /** Allow smoothing ligado. Ausente = desligado (o que a importação deixa). */
  readonly smoothing?: true;
  /** Enable deblocking marcado. Ausente = desmarcado; nunca false nem undefined explícito. Só muda o palco e o SWF com Custom (`quality` definida). */
  readonly deblocking?: true;
  readonly data: BitmapData;
  /** Onde a imagem fica no espaço da matriz (a caixa do cabeçalho do .fla), quando não é a de sempre (20 twips por pixel a partir de 0, 0): o colado de outro programa no CS3. Só o gravador do .fla lê; a instância já leva a escala na matriz. */
  readonly natural?: { readonly scale: readonly [x: number, y: number]; readonly left: number; readonly top: number };
}

/** Os controles da Sound Properties, achatados como a janela (Convert, Sample rate e os outros são os mesmos entre os tipos). */
export interface SoundCompression {
  readonly kind: 'default' | 'adpcm' | 'mp3' | 'raw' | 'speech';
  /** Convert stereo to mono (ADPCM, MP3, Raw). */
  readonly mono: boolean;
  /** Sample rate (ADPCM, Raw, Speech): 0..3 = 5kHz, 11kHz, 22kHz, 44kHz. */
  readonly rate: 0 | 1 | 2 | 3;
  readonly adpcmBits: 2 | 3 | 4 | 5;
  /** Bit rate do MP3, um de MP3_BIT_RATES. */
  readonly kbps: number;
  readonly mp3Quality: 'fast' | 'medium' | 'best';
  /** Use imported MP3 quality (só aparece num MP3 importado). */
  readonly useImportedMp3: boolean;
}

/** Som da Library (não toca). */
export interface SoundItem {
  readonly kind: 'sound';
  readonly id: string;
  readonly name: string;
  readonly folder?: string;
  readonly modified?: number;
  readonly sourcePath?: string;
  readonly rate: 0 | 1 | 2 | 3; // 5,5 / 11 / 22 / 44 kHz (código do arquivo)
  readonly bits: 8 | 16;
  readonly stereo: boolean;
  readonly sampleCount: number; // por canal
  readonly samples: Uint8Array; // PCM cru; length = sampleCount × canais × bits/8
  /** O MP3 importado como veio (a Sound Properties mostra o tamanho dele e a compressão MP3). Ausente = PCM (WAV ou .fla); nunca `undefined` explícito. */
  readonly mp3?: Uint8Array;
  /** Ausente = soundCompressionOf (Default; o MP3 importado: MP3 com Use imported MP3 quality); nunca igual a ela nem undefined explícito. */
  readonly compression?: SoundCompression;
}

/** Símbolo de fonte da Library (New Font...): a fonte e o estilo escolhidos, as Faux e o Size. Não tem arquivo: os campos o chamam por "Nome*". */
export interface FontItem {
  readonly kind: 'font';
  readonly id: string; // 'media-N'
  readonly name: string;
  readonly folder?: string;
  readonly modified?: number;
  /** A família escolhida (key de FontFamilyEntry: "Arial", "_sans"). */
  readonly family: string;
  /** PostScript da face escolhida ("Arial-BoldMT"); o nome nas de dispositivo ("_sans"). */
  readonly font: string;
  /** O estilo da lista ("Bold"); '' na de dispositivo. */
  readonly style: string;
  readonly fauxBold: boolean;
  readonly fauxItalic: boolean;
  readonly bitmapText: boolean;
  /** pt, como o Size do Properties. */
  readonly size: number;
}

/** Vídeo embutido da Library: a stream como o arquivo a guarda (cabeçalho, índice, quadros e som). Nada derivado é guardado. */
export interface VideoItem {
  readonly kind: 'video';
  readonly id: string;
  readonly name: string;
  readonly folder?: string;
  readonly modified?: number;
  readonly sourcePath?: string;
  /** Os bytes da stream. Vazio quando o arquivo citava a mídia e a stream faltava ou não se lia. */
  readonly stream: Uint8Array;
}
export type MediaItem = BitmapItem | SoundItem | FontItem | VideoItem;

/** A instância de vídeo: a caixa (0, 0)–(width, height) em px antes da matriz do elemento, o tamanho que o registro da instância guarda. */
export interface VideoRef {
  readonly mediaId: string;
  readonly width: number;
  readonly height: number;
  /** Nome da instância. Ausente = vazio (nunca ''). */
  readonly name?: string;
  /** Só para desenhar (loopKeyframe): a posição no keyframe, a partir de 0. Ausente = 0. Nunca no documento, no Desfazer nem no .nfl. */
  readonly at?: number;
  /** Só para desenhar (applyColorEffects, fadeContent), como BitmapRef.recolor. */
  readonly recolor?: BitmapRecolor;
}

/** Só para desenhar (applyColorEffects, fadeContent): nunca no documento, no Desfazer nem no .nfl (como InstanceRef.post). */
export interface BitmapRecolor {
  readonly transform?: ColorTransform; // o Color Effect composto das instâncias de fora
  readonly faded?: true; // esmaecido da edição no lugar: fadeColor por canal, depois do efeito
}

/** O que faz de um GroupElement um bitmap. shape vazio e elements [] sempre; só matrix, pivot e locked são do elemento. */
export interface BitmapRef {
  readonly mediaId: string;
  /** Postos por resolveInstances a partir do item: a caixa local é [0, width] × [0, height]. */
  readonly width: number;
  readonly height: number;
  readonly recolor?: BitmapRecolor;
}

/** O que faz de um GroupElement uma instância: o símbolo (pelo id, que renomear não muda) e o comportamento da instância. */
export interface InstanceRef {
  readonly symbolId: string;
  readonly type: SymbolType;
  /** O Color Effect da instância (Properties > COLOR EFFECT). Ausente = None; nunca `undefined` explícito. */
  readonly colorEffect?: ColorEffect;
  /** Options do Looping. Ausente = Loop. Só vale no tipo Graphic; trocar o tipo tira a chave (o original volta a Loop). Nunca 'loop' nem undefined explícitos. */
  readonly loop?: 'playOnce' | 'singleFrame';
  /** First − 1 (o `firstFrame` do original): inteiro de 0 a 2147483646, sem limite pelo símbolo. Ausente = 0. Fica ao trocar o tipo. Nunca 0 nem undefined explícitos. */
  readonly firstFrame?: number;
  /** Tracking. Ausente = Track as Button. Fica ao trocar o tipo (não conferido). Nunca 'button' nem undefined explícitos. */
  readonly tracking?: 'menuItem';
  /** Properties > FILTERS, na ordem. Só Movie Clip e Button. Ausente = sem filtros; nunca [] nem undefined explícitos. */
  readonly filters?: readonly Filter[];
  /** Properties > DISPLAY > Blending. Só Movie Clip e Button. Ausente = Normal; nunca 'normal' nem undefined explícitos. */
  readonly blendMode?: Exclude<BlendMode, 'normal'>;
  /** Properties > DISPLAY > Cache as bitmap. Só Movie Clip e Button. Ausente = desligada; nunca false nem undefined explícitos. */
  readonly cacheAsBitmap?: true;
  /**
   * Só nos elementos que applyColorEffects e fadeContent devolvem para desenhar (o Color Effect e o esmaecido depois dos
   * filtros). Nunca no documento, no Desfazer nem no .nfl.
   */
  readonly post?: RasterPost;
}

/** Options do Looping (Properties > LOOPING), na ordem da lista do original. */
export type LoopMode = 'loop' | 'playOnce' | 'singleFrame';
/** Properties > TRACKING de uma instância Button. */
export type ButtonTracking = 'button' | 'menuItem';

/** Um item da Library. `timeline` tem uma camada e um keyframe; `timeline.name` = `name`. */
export interface SymbolItem {
  readonly id: string;
  readonly name: string;
  readonly symbolType: SymbolType;
  readonly timeline: Timeline;
  /** A pasta que contém o símbolo (id de LibraryFolder); ausente = raiz. */
  readonly folder?: string;
  /** Date Modified em segundos desde 1970 (UTC); ausente = desconhecida (arquivos): coluna em branco. */
  readonly modified?: number;
  /** Símbolo Hatch (do Flush): um Graphic que a lista do Color oferece como hachura. Só com symbolType 'graphic'. Ausente = não; nunca `false`. */
  readonly hatch?: true;
}

/** Uma pasta da Library. O nome é único na pasta que a contém, entre símbolos e pastas, sem diferenciar maiúsculas. */
export interface LibraryFolder {
  readonly id: string;
  readonly name: string;
  /** A pasta que a contém (id); ausente = raiz. Nunca forma ciclo. */
  readonly folder?: string;
  /** Aberta na lista; ausente = fechada (toda pasta nasce fechada). Passo "Expand Library Folder(s)". */
  readonly expanded?: true;
}

/**
 * A seleção que o conteúdo de um grupo tinha na última saída da edição dele: índices do próprio `shape` e de
 * `elements`. Arrays (não Set) para o toEqual e para nunca virar `{}` num JSON.
 */
export interface ContentSelection {
  /** Lados de aresta com preenchimento selecionado, nas chaves de SelectionParts.fills: `${i}L` ou `${i}R`. */
  readonly fills: readonly string[];
  /** Arestas com traço selecionado. */
  readonly strokes: readonly number[];
  /** Índices em `elements`, crescentes. */
  readonly groups: readonly number[];
}

/** Grupo (Modify > Group): desenho solto próprio embaixo e grupos aninhados em cima, em coordenadas do próprio grupo. Imutável. */
export interface GroupElement {
  readonly kind: 'group';
  readonly shape: Shape;
  /** Grupos aninhados, de baixo para cima. */
  readonly elements: readonly GroupElement[];
  /**
   * Drawing Object (Object Drawing, J): um grupo de um nível que não funde com nada, selecionado como grupo e editado no
   * lugar; destaque e Properties próprios. Ausente = grupo comum (nunca `false`, para o toEqual dos arquivos lidos).
   * Quem recria um grupo a partir de outro usa `{ ...g, shape, elements }` para não perder a marca.
   */
  readonly drawingObject?: true;
  /**
   * Transformação do elemento: leva o conteúdo (`shape` e `elements`, nas coordenadas do próprio grupo) para as
   * coordenadas do nível de fora, como o original (o conteúdo não é refeito). Ausente = identidade (grupos das versões anteriores,
   * Ctrl+G, Drawing Object novo); nunca `undefined` explícito (toEqual dos arquivos lidos). `{ ...g, shape, elements }`
   * mantém a matriz; só `bakeElement` a tira.
   */
  readonly matrix?: Matrix;
  /**
   * Só na instância de um Button sem desenho em Up, Over e Down e com desenho no Hit (o botão invisível): o conteúdo do Hit, nas coordenadas
   * do símbolo, que o palco mostra em ciano translúcido (só autoria; resolveInstances o põe, não vai para o arquivo). Ausente nas outras; nunca `undefined` explícito.
   */
  readonly hitOnly?: { readonly shape: Shape; readonly elements: readonly GroupElement[] };
  /**
   * A seleção que as entradas (duplo clique, Edit Selected, Edit in Place) mostram. Ausente = tudo (grupo
   * recém-criado, lido de arquivo, ou deixado com tudo selecionado). Nunca num Drawing Object (ele entra sempre sem
   * seleção). Não vai para o arquivo. `{ ...g, shape, elements }` a carrega: fora da edição as arestas só mudam por
   * translateShape/transformShape, que mantêm a ordem; dentro, a saída a regrava. Nunca `undefined` explícito.
   */
  readonly lastSelection?: ContentSelection;
  /**
   * Modify > Arrange > Lock. A Selection não o enxerga (clique, arraste, duplo clique, retângulo, Ctrl+A e o
   * nome da camada passam por ele) e ele nunca está numa seleção; continua na pilha (o Arrange o conta), é desenhado
   * igual e vai para o arquivo. A trava é do nível onde o elemento está: Unlock All não desce nos grupos. Ausente =
   * destravado; nunca `false` nem `undefined` explícito (toEqual dos arquivos lidos). `{ ...g, shape, elements }`
   * a mantém; só `unlockFrame` a tira.
   */
  readonly locked?: true;
  /**
   * O ponto de transformação do elemento (Free Transform, Modify > Transform), nas coordenadas do conteúdo (antes de
   * `matrix`), no twip. Ausente = centro da caixa da Free Transform (elementBox). Como no original, é do elemento: fica depois de
   * soltar e selecionar de novo e vale com qualquer ferramenta. A matriz o leva sem conta (Flip, Rotate, escala, mover com
   * matriz); translateGroup sem matriz o desloca junto com o conteúdo; bakeElement o leva para as coordenadas de fora. Vai no
   * .nfl (`pivot`). Nunca `undefined` explícito; `{ ...g, shape, elements }` o mantém.
   */
  readonly pivot?: Point;
  /**
   * Drawing Object que recebeu Envelope: o conteúdo de antes do PRIMEIRO, nas coordenadas do conteúdo (antes de `matrix`). O Delete
   * Envelope volta a ele mantendo a matriz. translateGroup sem matriz o desloca junto; bakeElement o leva para fora (como o `pivot`);
   * `{ ...g, shape, elements }` o mantém. NÃO vai para o .nfl (o original não o grava no .fla, env-c-reopen) nem vem do .fla. Ausente = nenhum
   * Envelope; nunca `undefined` explícito.
   */
  readonly beforeEnvelope?: { readonly shape: Shape; readonly elements: readonly GroupElement[] };
  /**
   * Instância de símbolo. `shape` e `elements` são SEMPRE os do quadro 1 do símbolo (os mesmos objetos, postos por
   * resolveInstances; o quadro que aparece com o Looping é derivado na hora por looping.ts e nunca gravado aqui); só `matrix`, `pivot` e `locked` são da instância. Ninguém fora de resolveInstances muda o conteúdo de
   * uma instância: mover e transformar vão para `matrix`. Ausente = grupo ou Drawing Object. Nunca `undefined` explícito.
   */
  readonly instance?: InstanceRef;
  /** Instância de bitmap. Ausente = não é bitmap; nunca undefined explícito. Exclusivo com `instance` e `drawingObject`. */
  readonly bitmap?: BitmapRef;
  /** Campo de texto. Ausente = não é texto; nunca undefined explícito. Exclusivo com instance, bitmap e drawingObject. */
  readonly text?: TextField;
  /** Instância de vídeo embutido: exclusivo com instance, bitmap, text e drawingObject. shape vazia, elements []. */
  readonly video?: VideoRef;
  /**
   * Só no conteúdo de instância que instanceContentOf monta: o último de `elements` é a camada Mask (não é desenhado; a silhueta dele corta) e os de antes são as mascaradas, de baixo
   * para cima. Nunca num keyframe, no .nfl nem no Desfazer (o Break Apart o desfaz). Ausente = grupo comum; nunca `false` nem `undefined` explícito.
   */
  readonly masking?: true;
}
/** O que fica por cima do desenho solto num quadro: grupos, Drawing Objects e instâncias de símbolo, todos GroupElement. */
export type FrameElement = GroupElement;

/** Conteúdo de um nível: o desenho solto embaixo e os elementos por cima, de baixo para cima. */
export interface FrameContent {
  shape: Shape;
  elements: readonly FrameElement[];
}

/** Tipo do rótulo de quadro (Properties > Label > Type). */
export type FrameLabelType = 'name' | 'comment' | 'anchor';
/**
 * Rótulo de um keyframe. `name` nunca vazio. Num comentário, `name` não tem as barras: "//" é só como o campo do Properties e a
 * Timeline o mostram (o original guarda "note" para "//note").
 */
export interface FrameLabel {
  readonly name: string;
  readonly type: FrameLabelType;
}

/** Sync do som do keyframe (Properties > Sound > Sync). Código no arquivo: 0 Event, 1 Start, 2 Stop, 3 Stream. */
export type SoundSync = 'event' | 'start' | 'stop' | 'stream';
/** Effect do som (lista do Properties); código no arquivo 0..7 nesta ordem. Dado cru até a edição do envelope. */
export type SoundEffect = 'none' | 'left' | 'right' | 'fadeRight' | 'fadeLeft' | 'fadeIn' | 'fadeOut' | 'custom';
/** Ponto do envelope como o arquivo guarda: posição em amostras de 44,1 kHz contada do In; níveis 0..65535 (32768 = 100%). */
export interface SoundEnvelopePoint {
  readonly at: number;
  readonly left: number;
  readonly right: number;
}
/** O registro do som de um keyframe. */
export interface FrameSound {
  /** Id do SoundItem da Library. Ausente = None (o keyframe guarda Sync e Repeat/Loop sem som, como o original); nunca `undefined` explícito. */
  readonly mediaId?: string;
  readonly sync: SoundSync;
  /** Repetições 0..65535; SOUND_LOOP (32767) = Loop. */
  readonly repeat: number;
  readonly effect: SoundEffect;
  /** [] sem som. */
  readonly envelope: readonly SoundEnvelopePoint[];
  /** Amostras de 44,1 kHz; 0 = começo. */
  readonly in: number;
  /** SOUND_OUT_END = até o fim. */
  readonly out: number;
  /** O u16 depois do Out (0xFFFF; 2 depois da edição do envelope), guardado cru. */
  readonly tail: number;
}
export const SOUND_LOOP = 32767;
export const SOUND_REPEAT_MAX = 65535;
export const SOUND_OUT_END = 0x3fffffff;
export const SOUND_LEVEL_FULL = 32768;
/** O registro de um keyframe sem nada mudado: None, Event, Repeat 1, Effect None, sem pontos, In 0, Out até o fim, 0xFFFF. */
export const FACTORY_FRAME_SOUND: FrameSound = {
  sync: 'event',
  repeat: 1,
  effect: 'none',
  envelope: [],
  in: 0,
  out: SOUND_OUT_END,
  tail: 0xffff,
};

/** Mesmo registro, campo a campo (o envelope ponto a ponto). */
export function sameFrameSound(a: FrameSound, b: FrameSound): boolean {
  return (
    a.mediaId === b.mediaId &&
    a.sync === b.sync &&
    a.repeat === b.repeat &&
    a.effect === b.effect &&
    a.in === b.in &&
    a.out === b.out &&
    a.tail === b.tail &&
    a.envelope.length === b.envelope.length &&
    a.envelope.every((p, i) => p.at === b.envelope[i]!.at && p.left === b.envelope[i]!.left && p.right === b.envelope[i]!.right)
  );
}

/** O som sem o item: Sync e Repeat ficam, o resto volta à fábrica (None e som apagado). */
export function soundWithoutMedia(s: FrameSound): FrameSound {
  return { ...FACTORY_FRAME_SOUND, sync: s.sync, repeat: s.repeat };
}

/** Um keyframe e os quadros comuns que vêm depois dele, até o próximo keyframe. */
/** Um shape hint, na ordem das letras: o ponto no keyframe de partida e o no de chegada, em px na grade de twips. */
export interface ShapeHint {
  readonly start: Point;
  readonly end: Point;
}

export interface Keyframe {
  /** Índice do primeiro quadro, começando em 0 (o original mostra como 1). */
  start: number;
  /** Quantidade de quadros que este keyframe ocupa (>= 1). */
  duration: number;
  tween: TweenKind;
  /** Ease do tween do trecho, inteiro de −100 a 100. Ausente = 0; só com tween ≠ 'none'; nunca 0 nem `undefined` explícitos. */
  ease?: number;
  /** Os shape hints do Shape Tween que começa aqui (a = 0). Só com tween 'shape'; 1 a 26; nunca [] nem `undefined` explícitos. */
  hints?: readonly ShapeHint[];
  /** Blend do Shape Tween. Ausente = Distributive; só com tween 'shape'; nunca 'distributive' nem `undefined` explícitos. */
  blend?: 'angular';
  /** Opções do Classic Tween. Ausente = FACTORY_CLASSIC; só com tween 'classic'; nunca igual a FACTORY_CLASSIC nem `undefined` explícito. */
  classic?: ClassicTweenOptions;
  /** Desenho solto do quadro, no modo de fusão: tudo o que não é grupo nem instância. */
  shape: Shape;
  /** Grupos (e,, instâncias), de baixo para cima, sempre por cima de `shape`. */
  elements: FrameElement[];
  /** O rótulo do keyframe (vale para o trecho todo). Ausente = sem rótulo; nunca `undefined` explícito. */
  label?: FrameLabel;
  /** O som do keyframe. Ausente = FACTORY_FRAME_SOUND; nunca igual a ele nem `undefined` explícito (withFrameSound normaliza). */
  sound?: FrameSound;
}

/** O som do keyframe (FACTORY_FRAME_SOUND quando ausente). */
export const frameSoundOf = (k: Keyframe): FrameSound => k.sound ?? FACTORY_FRAME_SOUND;

/** `k` com o som dado; null ou igual à fábrica tiram a chave. Devolve `k` se nada muda. Não muta. */
export function withFrameSound(k: Keyframe, sound: FrameSound | null): Keyframe {
  const next = sound && !sameFrameSound(sound, FACTORY_FRAME_SOUND) ? sound : null;
  if (next === null ? k.sound === undefined : k.sound !== undefined && sameFrameSound(next, k.sound)) return k;
  const { sound: _old, ...bare } = k;
  return next ? { ...bare, sound: next } : bare;
}

export const classicOptionsOf = (k: Keyframe): ClassicTweenOptions => k.classic ?? FACTORY_CLASSIC;

/** Os campos do tween de um keyframe, para quem o copia (F6/F7 no meio, colar, inverter). */
export type TweenPart = Pick<Keyframe, 'tween' | 'ease' | 'blend' | 'classic'>;
export const tweenPartOf = (k: Keyframe): TweenPart => ({
  tween: k.tween,
  ...(k.ease !== undefined ? { ease: k.ease } : {}),
  ...(k.blend !== undefined ? { blend: k.blend } : {}),
  ...(k.classic !== undefined ? { classic: k.classic } : {}),
});

const isFactoryClassic = (o: ClassicTweenOptions): boolean =>
  o.rotate === FACTORY_CLASSIC.rotate && o.times === FACTORY_CLASSIC.times && o.scale === FACTORY_CLASSIC.scale && o.sync === FACTORY_CLASSIC.sync && o.snap === FACTORY_CLASSIC.snap && !o.customEase && !o.orient;

/** `k` com o tween de `part` (null = sem tween); normaliza: sem Ease 0, sem Blend Distributive, sem `classic` de fábrica, nada fora do tipo. */
export function withTweenPart(k: Keyframe, part: TweenPart | null): Keyframe {
  // Os hints só valem no Shape Tween; trocar o tween por outro tipo (ou nenhum) os tira.
  const { ease: _e, blend: _b, classic: _c, hints, ...bare } = k;
  if (!part || part.tween === 'none') return { ...bare, tween: 'none' };
  return {
    ...bare,
    tween: part.tween,
    ...(part.tween === 'shape' && hints ? { hints } : {}),
    ...(part.ease ? { ease: part.ease } : {}),
    ...(part.tween === 'shape' && part.blend === 'angular' ? { blend: 'angular' as const } : {}),
    ...(part.tween === 'classic' && part.classic && !isFactoryClassic(part.classic) ? { classic: part.classic } : {}),
  };
}

export const isBlankKeyframe = (k: Keyframe) => k.shape.edges.length === 0 && k.elements.length === 0;

export const blankKeyframe = (start: number, duration = 1): Keyframe => ({
  start,
  duration,
  tween: 'none',
  shape: emptyShape(),
  elements: [],
});

/** Tipo da linha da Timeline. 'masked' = presa à máscara do `parentId`; 'guided' = presa à guia do `parentId`. */
export type LayerType = 'normal' | 'folder' | 'mask' | 'masked' | 'guide' | 'guided';
/** Altura da linha na Timeline, em % (Layer Properties > Layer height). */
export type LayerHeight = 100 | 200 | 300;

export interface Layer {
  id: string;
  name: string;
  /** 'folder' = pasta de camadas: `keyframes` vazio, só agrupa as linhas de baixo. */
  layerType: LayerType;
  /** id da pasta que contém a linha ou, numa mascarada, o da máscara dela; null = nível de cima. As de dentro vêm logo abaixo, em bloco (checkLayerTree). */
  parentId: string | null;
  /** Pasta aberta (triângulo para baixo). Só vale nas pastas; nas camadas comuns é sempre true. */
  expanded: boolean;
  height: LayerHeight;
  visible: boolean;
  locked: boolean;
  outline: boolean;
  /** Cor da camada (quadrado da Timeline, seleção, caminhos); o contorno sem seleção usa outlineDrawColor dela. */
  outlineColor: string;
  /**
   * Pasta: quantos quadros a pasta abrange (duplo clique na célula dela, fechar pelo triângulo): o tamanho da linha do tempo quando ela foi
   * criada, que não acompanha nada depois. Ausente = timelineFrameCount na hora
   * (pastas das versões anteriores). Só nas pastas; nunca `undefined` explícito (toEqual dos arquivos lidos).
   */
  folderSpan?: number;
  /** Pasta: []. Camada comum: ordenados por `start`, sem sobreposição e sem buracos; pode ficar vazia (Shift+F5 em todos). */
  keyframes: Keyframe[];
}

/** Contadores que só sobem: o maior N de "Layer N", o de "Folder N" e quantas linhas já foram criadas (dá a cor). */
export interface LayerCounters {
  layers: number;
  folders: number;
  created: number;
}

export interface Timeline {
  name: string;
  /** Índice 0 = linha do topo, como aparece no painel Timeline; a ordem das linhas é a ordem de desenho (a de cima por cima). */
  layers: Layer[];
  /** Ausente = derivados das linhas (layerCounters): documento novo e arquivos das versões anteriores. Nunca `undefined` explícito. */
  counters?: LayerCounters;
  /** As guias desta timeline (puxadas da régua), na ordem de criação. Ausente = nenhuma; nunca `[]` nem `undefined` explícitos. */
  guides?: readonly Guide[];
}

/** Uma guia puxada da régua. `at` em px do documento, no twip, nas coordenadas da timeline dona (cena ou símbolo). */
export interface Guide {
  readonly direction: 'horizontal' | 'vertical';
  readonly at: number;
}
export type GuideAccuracy = 'mustBeClose' | 'normal' | 'canBeDistant';
/** A janela Edit Guides (e Show, Lock e Snap to Guides do menu). `color` '#rrggbb' ou '#rrggbbaa' (alfa como em color.ts). */
export interface GuideSettings {
  readonly color: string;
  readonly show: boolean;
  readonly lock: boolean;
  readonly snap: boolean;
  readonly accuracy: GuideAccuracy;
}

/** A lista Snap accuracy da janela Edit Grid (a ordem do original; código 0..3 no .fla). */
export type GridAccuracy = 'mustBeClose' | 'normal' | 'canBeDistant' | 'alwaysSnap';
/** A janela Edit Grid (e Show Grid / Snap to Grid do menu). `color` '#rrggbb' ou '#rrggbbaa'; espaçamentos em px no twip (1..288). */
export interface GridSettings {
  readonly color: string;
  readonly show: boolean;
  readonly snap: boolean;
  /** ↔: distância entre as linhas verticais. */
  readonly horizontal: number;
  /** ↕: distância entre as linhas horizontais. */
  readonly vertical: number;
  readonly accuracy: GridAccuracy;
}
/** Os valores avançados da Edit Snapping (px inteiros 0..1440). */
export interface SnapAlignSettings {
  readonly stageBorder: number;
  readonly spacingH: number;
  readonly spacingV: number;
  /** Horizontal center alignment: centros no mesmo y. */
  readonly hCenter: boolean;
  /** Vertical center alignment: centros no mesmo x. */
  readonly vCenter: boolean;
}

/** As seis entradas da lista Ruler units, na ordem do original. */
export type RulerUnit = 'inches' | 'inchesDecimal' | 'points' | 'centimeters' | 'millimeters' | 'pixels';

/** View > Preview Mode. */
export type PreviewMode = 'outlines' | 'fast' | 'antiAlias' | 'antiAliasText' | 'full';

/** O tipo da tela como o original grava (screenType). Ausente = sem tipo (insertScreen sem tipo). */
export type ScreenType = 'Slide' | 'Form';

/** Um parâmetro de componente da tela. É dado (ActionScript): o Flush guarda e não usa nem edita. */
export interface ScreenParam {
  readonly name: string;
  /** Como o original grava: 'List', 'Boolean', 'String', 'Number'... */
  readonly valueType: string;
  /** O texto do valor; numa List, os itens na ordem. */
  readonly value: string | readonly string[];
  /** Só na List: o índice do item escolhido (autoKeyNav: 2 = inherit). */
  readonly listIndex?: number;
}

export interface Screen {
  /** 'screen-<n>'. Único entre as telas e fora da Library: não cruza com os ids dos símbolos. */
  readonly id: string;
  /** O nome da linha do Screen Outline e do caminho. Único, não vazio e sem espaço (regra do original; acento e hífen passam). */
  readonly name: string;
  /** A mãe. null só na raiz, que é a primeira da lista. */
  readonly parent: string | null;
  readonly screenType?: ScreenType;
  /** 'mx.screens.Slide', 'mx.screens.Form'... Ausente = vazio (tela sem tipo). */
  readonly className?: string;
  /** Ausente = igual a `name`. */
  readonly instanceName?: string;
  /** Coordenadas da tela → coordenadas da mãe (a raiz: as da cena). */
  readonly matrix: Matrix;
  readonly params: readonly ScreenParam[];
  /** O XML de componente do registro, como veio. Ausente = vazio. */
  readonly componentXml?: string;
  /** O script da tela, como dado. Ausente = sem script. */
  readonly script?: string;
  /**
   * Hide Screen: a tela não aparece no palco das outras. Só da edição: o filme de teste, a página, a imagem e o som não olham para ela.
   * Ausente = a marca com que o tipo nasce (Slide marcada; sem tipo e Form desmarcadas). Só existe quando difere dela.
   */
  readonly hidden?: boolean;
  /** AUSENTE exatamente na tela atual: a timeline dela é doc.timelines[0]. Nas outras, a timeline guardada. */
  readonly timeline?: Timeline;
}

export interface ScreenTree {
  /** O nome da cena que guarda a raiz ("Scene 1"). */
  readonly sceneName: string;
  /** Pré-ordem (a ordem do Screen Outline): a raiz primeiro, cada mãe antes das filhas, as filhas na ordem. */
  readonly screens: readonly Screen[];
}

export interface Doc {
  name: string;
  width: number;
  height: number;
  frameRate: number;
  backgroundColor: string;
  timelines: Timeline[];
  /**
   * Control > Loop Playback: a reprodução volta ao quadro 1 depois do último. Do documento, como no original (documento
   * novo começa desligado; o arquivo salvo ligado reabre ligado). Não é passo de Desfazer (keepLoopPlayback).
   * Ausente = desligado (documento novo e arquivos das versões anteriores); nunca `false` nem `undefined` explícitos (toEqual dos arquivos lidos).
   */
  loopPlayback?: true;
  /**
   * Control > Play All Scenes. Do documento e no arquivo (o .fla salvo ligado reabre ligado; documento novo desligado), fora do
   * Desfazer (keepPlayAllScenes) e sem "*". Ausente = desligado; nunca `false` nem `undefined` explícitos.
   */
  playAllScenes?: true;
  /**
   * Control > Enable Simple Buttons. Do documento (cada documento o seu, novo desligado, o .fla salvo ligado reabre ligado).
   * Não é passo de Desfazer (keepSimpleButtons). Ausente = desligado; nunca `false` nem `undefined` explícitos.
   */
  simpleButtons?: true;
  /**
   * Control > Mute Sounds. Do documento e no arquivo (novo desligado), fora do Desfazer (keepSoundsMuted) e sem "*".
   * Ausente = desligado; nunca `false` nem `undefined` explícitos.
   */
  readonly soundsMuted?: true;
  /**
   * View > Preview Mode. Do documento e no arquivo, fora do Desfazer e sem "*" (keepDocumentView). Ausente = 'antiAliasText' (o modo de
   * fábrica, o dos arquivos de antes e dos .fla abertos); nunca o padrão explícito nem `undefined`.
   */
  previewMode?: Exclude<PreviewMode, 'antiAliasText'>;
  /** View > Pasteboard desligado. Do documento e no arquivo, fora do Desfazer e sem "*" (keepDocumentView). Ausente = ligado; nunca `false` nem `undefined` explícitos. */
  pasteboardOff?: true;
  /** A Library, na ordem de criação (a lista mostra ordenada). Ausente = vazia; nunca `[]` nem `undefined` explícitos. */
  library?: readonly SymbolItem[];
  /** Bitmaps e sons da Library, na ordem do arquivo. Ausente = nenhum; nunca [] nem undefined explícitos. */
  media?: readonly MediaItem[];
  /** As pastas da Library, na ordem de criação (a lista mostra ordenada). Ausente = nenhuma; nunca `[]` nem `undefined` explícitos. */
  libraryFolders?: readonly LibraryFolder[];
  /**
   * File > Publish Settings. Do documento (vai no .nfl, documento novo = fábrica), não é passo de Desfazer (keepPublishSettings).
   * Ausente = FACTORY_PUBLISH; nunca igual à fábrica nem `undefined` explícito (setPublishSettings normaliza).
   */
  publish?: PublishSettings;
  /** File > Page Setup. Do documento (.nfl), fora do Desfazer (keepPageSetup). Ausente = FACTORY_PAGE_SETUP; nunca igual à fábrica nem `undefined` explícito. */
  pageSetup?: PageSetup;
  /** File > File Info. Do documento (.nfl), fora do Desfazer (keepFileInfo). Ausente = EMPTY_FILE_INFO; nunca vazio nem `undefined` explícito. */
  fileInfo?: FileInfo;
  /** A lista do Swatches. Do documento e no arquivo, fora do Desfazer (keepSwatches). Ausente = FACTORY_SWATCHES; nunca a fábrica explícita nem `undefined`. */
  swatches?: SwatchList;
  /**
   * Ruler units (Modify > Document...). Do documento, como no original (vai no .nfl). Ausente = Pixels (documento novo e arquivos
   * de antes); nunca 'pixels' nem `undefined` explícitos (toEqual dos arquivos lidos).
   */
  rulerUnits?: Exclude<RulerUnit, 'pixels'>;
  /** View > Rulers. Do documento, no arquivo, fora do Desfazer e sem "*". Ausente = desligado; nunca `false` nem `undefined` explícitos. */
  rulers?: true;
  /** Show/Lock/Snap to Guides, cor e Snap accuracy. Do documento, no arquivo, fora do Desfazer. Ausente = FACTORY_GUIDE_SETTINGS; nunca igual à fábrica. */
  guideSettings?: GuideSettings;
  /** A grade. Do documento, no arquivo, fora do Desfazer (keepGrid). Ausente = FACTORY_GRID_SETTINGS; nunca igual à fábrica nem `undefined` explícito. */
  gridSettings?: GridSettings;
  /** Stage border, Object spacing e centros da Edit Snapping. Do documento, no arquivo, fora do Desfazer. Ausente = fábrica; nunca igual à fábrica. */
  snapAlignSettings?: SnapAlignSettings;
  /**
   * O N da próxima "Scene N" (contador que só sobe; o .fla grava o mesmo valor). Ausente = derivedNextSceneNumber (documento novo, .nfl de antes
   * . Todo gesto de cena grava o campo explícito; nunca `undefined` explícito. Não é passo de Desfazer (keepSceneCounter).
   */
  nextSceneNumber?: number;
  /** Modify > Document > Embed fonts. Do documento, no .nfl, com passo (Modify FLA Document). Ausente = desligado; nunca false nem undefined explícitos. */
  embedFonts?: true;
  /** As fontes que vieram no .nfl (só leitura: o ambiente as usa e o Save as reaproveita quando o sistema não tem a face). Ausente = nenhuma; nunca []. */
  embeddedFonts?: readonly EmbeddedFont[];
  /**
   * Documento de telas (Slide Presentation ou Form Application). Ausente = documento comum; nunca undefined explícito.
   * Com telas, `timelines` tem UMA timeline, a da tela atual; as outras ficam em `screens.screens[i].timeline`.
   */
  screens?: ScreenTree;
}

export const rulerUnitOf = (doc: Doc): RulerUnit => doc.rulerUnits ?? 'pixels';

/** O que o documento novo recebe (Make Default e o último fps; documentPrefs.ts). */
export interface DocumentDefaults {
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  /** '#rrggbb' opaco. */
  readonly backgroundColor: string;
  readonly rulerUnits: RulerUnit;
  /** Embed fonts (só do Flush). Fábrica desligada. */
  readonly embedFonts: boolean;
}

/** 550 × 400, 24 fps, #ffffff, Pixels (original, 2026-10-22; devolveu o padrão do usuário a este). */
export const FACTORY_DOCUMENT_DEFAULTS: DocumentDefaults = { width: 550, height: 400, frameRate: 24, backgroundColor: '#ffffff', rulerUnits: 'pixels', embedFonts: false };

// Cores de contorno que o original atribui às camadas novas, em ciclo de 8
// (lidas em 2026-10-22).
export const OUTLINE_COLORS: readonly string[] = ['#4fff4f', '#9933cc', '#ff800a', '#ff4fff', '#4fffff', '#808080', '#4f80ff', '#ff4f4f'];

export function createLayer(index: number): Layer {
  return {
    id: `layer-${index}`,
    name: `Layer ${index}`,
    layerType: 'normal',
    parentId: null,
    expanded: true,
    height: 100,
    visible: true,
    locked: false,
    outline: false,
    outlineColor: OUTLINE_COLORS[(index - 1) % OUTLINE_COLORS.length]!,
    keyframes: [blankKeyframe(0)],
  };
}

/** Sem `defaults`, o de fábrica. Pixels não grava o campo `rulerUnits`. */
export function createDocument(name = 'Untitled-1', defaults: DocumentDefaults = FACTORY_DOCUMENT_DEFAULTS): Doc {
  return {
    name,
    width: defaults.width,
    height: defaults.height,
    frameRate: defaults.frameRate,
    backgroundColor: defaults.backgroundColor,
    timelines: [{ name: 'Scene 1', layers: [createLayer(1)] }],
    ...(defaults.rulerUnits !== 'pixels' ? { rulerUnits: defaults.rulerUnits } : {}),
    ...(defaults.embedFonts ? { embedFonts: true as const } : {}),
  };
}

/**
 * Índices (de cima para baixo) das camadas que o palco pode pegar no quadro: visíveis, destravadas e com keyframe (uma pasta não
 * tem keyframe, então nunca entra). Escondida e travada não são clicáveis nem entram no Ctrl+A e no retângulo.
 */
export function pickableLayers(timeline: Timeline, frame: number): number[] {
  return timeline.layers.flatMap((l, i) => (l.visible && !l.locked && keyframeAt(l, frame) && !isInterpolatedFrame(l, frame) ? [i] : []));
}

/**
 * O quadro está no meio de um trecho com Shape Tween (depois do keyframe), funcionando ou quebrado: não se seleciona nem se
 * desenha nele. O keyframe de partida e o de chegada não são interpolados.
 */
export function isInterpolatedFrame(layer: Layer, frame: number): boolean {
  const k = keyframeAt(layer, frame);
  return !!k && k.tween !== 'none' && frame > k.start;
}

/** Número de quadros ocupados pela camada. */
export function layerFrameCount(layer: Layer): number {
  const last = layer.keyframes.at(-1);
  return last ? last.start + last.duration : 0;
}

/** Número de quadros da timeline: o da camada mais longa. */
export function timelineFrameCount(timeline: Timeline): number {
  return Math.max(0, ...timeline.layers.map(layerFrameCount));
}

/** Keyframe que vale no quadro `frame`, ou undefined se o quadro estiver além do fim da camada. */
export function keyframeAt(layer: Layer, frame: number): Keyframe | undefined {
  return layer.keyframes.find((k) => frame >= k.start && frame < k.start + k.duration);
}

/**
 * Desenha `added` por cima do desenho solto da camada no quadro dado, fundindo como o original.
 * Devolve o documento sem mudança se a camada estiver travada ou o quadro não existir.
 */
export function drawOnLayer(doc: Doc, layerIndex: number, frame: number, added: Shape): Doc {
  const current = layerShapeAt(doc, layerIndex, frame);
  if (!current || added.edges.length === 0 || doc.timelines[0]!.layers[layerIndex]!.locked) return doc;
  return setLayerShape(doc, layerIndex, frame, mergeShapes(current, added));
}

/** Desenho solto da camada no quadro, ou undefined se o quadro estiver além do fim da camada. */
export function layerShapeAt(doc: Doc, layerIndex: number, frame: number): Shape | undefined {
  const layer = doc.timelines[0]!.layers[layerIndex];
  return layer && keyframeAt(layer, frame)?.shape;
}

/** Desenho solto e elementos do keyframe que vale no quadro; undefined além do fim da camada. */
export function frameContentAt(doc: Doc, layerIndex: number, frame: number): FrameContent | undefined {
  const layer = doc.timelines[0]!.layers[layerIndex];
  const key = layer && keyframeAt(layer, frame);
  return key && { shape: key.shape, elements: key.elements };
}

/** Troca desenho solto e elementos do keyframe que vale no quadro (setLayerShape continua para só a forma). */
export function setFrameContent(doc: Doc, layerIndex: number, frame: number, content: FrameContent): Doc {
  const timeline = doc.timelines[0]!;
  const layer = timeline.layers[layerIndex];
  const key = layer && keyframeAt(layer, frame);
  if (!layer || !key) return doc;
  const updated: Layer = { ...layer, keyframes: layer.keyframes.map((k) => (k === key ? { ...k, shape: content.shape, elements: [...content.elements] } : k)) };
  const layers = timeline.layers.map((l, i) => (i === layerIndex ? updated : l));
  return { ...doc, timelines: [{ ...timeline, layers }, ...doc.timelines.slice(1)] };
}

/** Troca o desenho solto do keyframe que vale no quadro dado. */
export function setLayerShape(doc: Doc, layerIndex: number, frame: number, shape: Shape): Doc {
  const timeline = doc.timelines[0]!;
  const layer = timeline.layers[layerIndex];
  const key = layer && keyframeAt(layer, frame);
  if (!layer || !key) return doc;
  const updated: Layer = { ...layer, keyframes: layer.keyframes.map((k) => (k === key ? { ...k, shape } : k)) };
  const layers = timeline.layers.map((l, i) => (i === layerIndex ? updated : l));
  return { ...doc, timelines: [{ ...timeline, layers }, ...doc.timelines.slice(1)] };
}
