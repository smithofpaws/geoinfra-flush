// O contêiner WebM (Matroska/EBML, VP9) do Export Movie, escrito do zero pela especificação do Matroska e pela RFC 8794: o escritor `muxWebm` (cabeçalho
// EBML, SeekHead, Info, Tracks, Clusters de SimpleBlocks e Cues; com som, uma faixa Opus) e o leitor `readWebm`, que lê o que o escritor faz. Puro e
// imutável.

import type { EncodedVideo } from './mp4';
import type { VideoColor } from './videoFile';
import type { EncodedSound } from './videoSound';
import { APP_NAME } from './packaging';

// ---- Ids (os bytes do próprio id, com o marcador) ----

const ID = {
  EBML: 0x1a45dfa3,
  EBMLVersion: 0x4286,
  EBMLReadVersion: 0x42f7,
  EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  FlagLacing: 0x9c,
  CodecID: 0x86,
  DefaultDuration: 0x23e383,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Colour: 0x55b0,
  MatrixCoefficients: 0x55b1,
  Range: 0x55b9,
  TransferCharacteristics: 0x55ba,
  Primaries: 0x55bb,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  CodecPrivate: 0x63a2,
  CodecDelay: 0x56aa,
  SeekPreRoll: 0x56bb,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  BlockGroup: 0xa0,
  Block: 0xa1,
  DiscardPadding: 0x75a2,
} as const;

const NAMES = new Map<number, string>(Object.entries(ID).map(([k, v]) => [v, k]));
const MASTERS = new Set<number>([ID.EBML, ID.Segment, ID.SeekHead, ID.Seek, ID.Info, ID.Tracks, ID.TrackEntry, ID.Video, ID.Colour, ID.Cluster, ID.Cues, ID.CuePoint, ID.CueTrackPositions, ID.Audio, ID.BlockGroup]);

// ---- Escrita ----

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const idBytes = (id: number): Uint8Array => {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v % 256);
  return Uint8Array.from(out);
};

/** O tamanho no menor comprimento: o valor todo em 1 deixa de caber (reservado) em 2^(7n) − 1. */
function sizeBytes(value: number): Uint8Array {
  let n = 1;
  while (value >= 2 ** (7 * n) - 1) n++;
  const out = new Uint8Array(n);
  let rest = value;
  for (let i = n - 1; i >= 0; i--) {
    out[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  out[0] = out[0]! | (1 << (8 - n));
  return out;
}

const element = (id: number, ...body: Uint8Array[]): Uint8Array => {
  const data = concat(body);
  return concat([idBytes(id), sizeBytes(data.length), data]);
};

const uintBytes = (value: number, width = 0): Uint8Array => {
  const out: number[] = [];
  for (let v = value; v > 0; v = Math.floor(v / 256)) out.unshift(v % 256);
  while (out.length < Math.max(width, 1)) out.unshift(0);
  return Uint8Array.from(out);
};
const uint = (id: number, value: number, width = 0): Uint8Array => element(id, uintBytes(value, width));
const float64 = (id: number, value: number): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, value);
  return element(id, b);
};
const str = (id: number, s: string): Uint8Array => element(id, Uint8Array.from(s, (c) => c.charCodeAt(0)));
/** Inteiro com sinal de 8 bytes. */
const sint = (id: number, value: number): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(value));
  return element(id, b);
};

/** Largura fixa das posições do SeekHead: o tamanho dele não depende dos valores. */
const SEEK_WIDTH = 8;
const seekEntry = (id: number, position: number): Uint8Array => element(ID.Seek, element(ID.SeekID, idBytes(id)), uint(ID.SeekPosition, position, SEEK_WIDTH));

const MAX_CLUSTER_SPAN_MS = 32767;

/**
 * EBML (EBMLVersion 1, ReadVersion 1, MaxIDLength 4, MaxSizeLength 8, DocType "webm", DocTypeVersion 4, ReadVersion 2) → Segment de tamanho conhecido: SeekHead
 * → Info → Tracks → Clusters (um novo em cada quadro-chave e quando o tempo relativo passaria de 32767 ms) → Cues (um ponto por cluster que começa num quadro-chave).
 * Com `sound`, uma segunda faixa (A_OPUS), os blocos das duas em ordem de tempo (o som antes no empate) e o DiscardPadding no último pacote.
 */
export function muxWebm(video: EncodedVideo, codecId: 'V_VP9', sound?: EncodedSound): Uint8Array {
  if (video.samples.length === 0) throw new Error('WebM sem amostras');
  if (!video.samples[0]!.key) throw new Error('A primeira amostra do WebM tem de ser um quadro-chave');
  const n = video.samples.length;
  const ebml = element(
    ID.EBML,
    uint(ID.EBMLVersion, 1), uint(ID.EBMLReadVersion, 1), uint(ID.EBMLMaxIDLength, 4), uint(ID.EBMLMaxSizeLength, 8),
    str(ID.DocType, 'webm'), uint(ID.DocTypeVersion, 4), uint(ID.DocTypeReadVersion, 2),
  );

  const info = element(ID.Info, uint(ID.TimestampScale, 1000000), float64(ID.Duration, (n * 1000) / video.fps), str(ID.MuxingApp, APP_NAME), str(ID.WritingApp, APP_NAME));
  const c = video.color;
  const colour = c
    ? [element(ID.Colour, uint(ID.MatrixCoefficients, c.matrix), uint(ID.Range, c.fullRange ? 2 : 1), uint(ID.TransferCharacteristics, c.transfer), uint(ID.Primaries, c.primaries))]
    : [];
  const audioEntry = sound
    ? [
        element(
          ID.TrackEntry,
          uint(ID.TrackNumber, 2), uint(ID.TrackUID, 2), uint(ID.TrackType, 2), uint(ID.FlagLacing, 0), str(ID.CodecID, 'A_OPUS'), element(ID.CodecPrivate, sound.description),
          uint(ID.CodecDelay, Math.round((sound.skip * 1e9) / sound.hz)), uint(ID.SeekPreRoll, 80_000_000),
          element(ID.Audio, float64(ID.SamplingFrequency, sound.hz), uint(ID.Channels, sound.channels)),
        ),
      ]
    : [];
  const tracks = element(
    ID.Tracks,
    element(
      ID.TrackEntry,
      uint(ID.TrackNumber, 1), uint(ID.TrackUID, 1), uint(ID.TrackType, 1), uint(ID.FlagLacing, 0), str(ID.CodecID, codecId), uint(ID.DefaultDuration, Math.round(1e9 / video.fps)),
      element(ID.Video, uint(ID.PixelWidth, video.width), uint(ID.PixelHeight, video.height), ...colour),
    ),
    ...audioEntry,
  );

  // Clusters: o tempo de cada bloco em ms; cluster novo no quadro-chave ou quando o tempo relativo estouraria o int16.
  const groups: { time: number; key: boolean; blocks: Uint8Array[] }[] = [];
  const place = (time: number, key: boolean, block: (rel: number) => Uint8Array): void => {
    let g = groups.at(-1);
    if (!g || key || time - g.time > MAX_CLUSTER_SPAN_MS) {
      g = { time, key, blocks: [] };
      groups.push(g);
    }
    g.blocks.push(block(time - g.time));
  };
  const header = (track: number, rel: number, flags: number): Uint8Array => Uint8Array.of(0x80 | track, (rel >> 8) & 255, rel & 255, flags);
  let packet = 0;
  const packetTime = (i: number): number => (sound ? Math.round((i * sound.packetSamples * 1000) / sound.hz) : 0);
  const soundUntil = (time: number): void => {
    for (; sound && packet < sound.packets.length && packetTime(packet) <= time; packet++) {
      const data = sound.packets[packet]!;
      const last = packet === sound.packets.length - 1;
      // O que passa do fim do som é descartado por quem toca.
      const excess = Math.round(((sound.packets.length * sound.packetSamples - sound.skip - sound.samples) * 1e9) / sound.hz);
      place(packetTime(packet), false, (rel) =>
        last ? element(ID.BlockGroup, element(ID.Block, header(2, rel, 0), data), sint(ID.DiscardPadding, excess)) : element(ID.SimpleBlock, header(2, rel, 0x80), data),
      );
    }
  };
  video.samples.forEach((s, k) => {
    const time = Math.round((k * 1000) / video.fps);
    soundUntil(time);
    place(time, s.key, (rel) => element(ID.SimpleBlock, header(1, rel, s.key ? 0x80 : 0), s.data));
  });
  soundUntil(Infinity);
  const clusters = groups.map((g) => element(ID.Cluster, uint(ID.Timestamp, g.time), ...g.blocks));

  const seekHeadSize = element(ID.SeekHead, seekEntry(ID.Info, 0), seekEntry(ID.Tracks, 0), seekEntry(ID.Cues, 0)).length;
  const infoAt = seekHeadSize;
  const tracksAt = infoAt + info.length;
  let at = tracksAt + tracks.length;
  const clusterAt = clusters.map((cl) => {
    const here = at;
    at += cl.length;
    return here;
  });
  const cuesAt = at;
  const cues = element(
    ID.Cues,
    ...groups.flatMap((g, i) => (g.key ? [element(ID.CuePoint, uint(ID.CueTime, g.time), element(ID.CueTrackPositions, uint(ID.CueTrack, 1), uint(ID.CueClusterPosition, clusterAt[i]!)))] : [])),
  );
  const seekHead = element(ID.SeekHead, seekEntry(ID.Info, infoAt), seekEntry(ID.Tracks, tracksAt), seekEntry(ID.Cues, cuesAt));
  return concat([ebml, element(ID.Segment, seekHead, info, tracks, ...clusters, cues)]);
}

// ---- Leitura ----

export interface WebmInfo {
  readonly docType: string;
  readonly timestampScale: number;
  /** Em ticks de TimestampScale. */
  readonly duration: number;
  readonly codecId: string;
  readonly width: number;
  readonly height: number;
  readonly defaultDuration: number | null;
  readonly color: VideoColor | null;
  /** Os nomes dos elementos de nível 1 do Segment, na ordem. */
  readonly sections: readonly string[];
  readonly clusters: readonly { readonly position: number; readonly timestamp: number }[];
  /** Tempo absoluto em ticks; offset e size dos dados do quadro no arquivo. */
  readonly blocks: readonly { readonly time: number; readonly key: boolean; readonly offset: number; readonly size: number }[];
  readonly cues: readonly { readonly time: number; readonly clusterPosition: number }[];
  /** O SeekHead: nome do elemento → posição (a partir do começo dos dados do Segment). */
  readonly seek: Readonly<Record<string, number>>;
  /** A faixa de som, se houver. */
  readonly sound: WebmSound | null;
}

export interface WebmSound {
  readonly codecId: string;
  readonly hz: number;
  readonly channels: number;
  /** O OpusHead. */
  readonly codecPrivate: Uint8Array;
  /** Em ns. */
  readonly codecDelay: number;
  readonly seekPreRoll: number;
  readonly discardPadding: number;
  /** Tempo absoluto em ticks, como os de vídeo. */
  readonly blocks: readonly { readonly time: number; readonly offset: number; readonly size: number }[];
}

interface Node {
  readonly id: number;
  /** Onde o id começa; e o começo e o fim dos dados no arquivo. */
  readonly from: number;
  readonly start: number;
  readonly end: number;
  readonly children: readonly Node[];
}

function parse(bytes: Uint8Array, start: number, end: number): Node[] {
  const out: Node[] = [];
  let at = start;
  while (at < end) {
    const from = at;
    let idLen = 1;
    while (idLen <= 4 && (bytes[at]! & (0x80 >> (idLen - 1))) === 0) idLen++;
    if (idLen > 4) throw new Error('Id EBML inválido no WebM');
    let id = 0;
    for (let i = 0; i < idLen; i++) id = id * 256 + bytes[at + i]!;
    at += idLen;
    let sizeLen = 1;
    while (sizeLen <= 8 && (bytes[at]! & (0x80 >> (sizeLen - 1))) === 0) sizeLen++;
    if (sizeLen > 8) throw new Error('Tamanho EBML inválido no WebM');
    let size = bytes[at]! & ((0x80 >> (sizeLen - 1)) - 1);
    for (let i = 1; i < sizeLen; i++) size = size * 256 + bytes[at + i]!;
    at += sizeLen;
    if (at + size > end) throw new Error('Elemento do WebM passa do fim do arquivo');
    out.push({ id, from, start: at, end: at + size, children: MASTERS.has(id) ? parse(bytes, at, at + size) : [] });
    at += size;
  }
  return out;
}

/** Lê o que o muxWebm escreve. */
export function readWebm(bytes: Uint8Array): WebmInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = parse(bytes, 0, bytes.length);
  const ebml = top.find((e) => e.id === ID.EBML);
  const segment = top.find((e) => e.id === ID.Segment);
  if (!ebml || !segment) throw new Error('WebM sem EBML ou sem Segment');
  const uintOf = (e: Node): number => {
    let v = 0;
    for (let i = e.start; i < e.end; i++) v = v * 256 + bytes[i]!;
    return v;
  };
  const textOf = (e: Node): string => String.fromCharCode(...bytes.subarray(e.start, e.end));
  const find = (parent: readonly Node[], id: number): Node | undefined => parent.find((e) => e.id === id);
  const need = (parent: readonly Node[], id: number): Node => {
    const found = find(parent, id);
    if (!found) throw new Error(`WebM sem o elemento ${NAMES.get(id) ?? id}`);
    return found;
  };

  const docType = textOf(need(ebml.children, ID.DocType));
  const seg = segment.children;
  const info = need(seg, ID.Info).children;
  const timestampScale = uintOf(need(info, ID.TimestampScale));
  const durationNode = need(info, ID.Duration);
  const duration = durationNode.end - durationNode.start === 4 ? view.getFloat32(durationNode.start) : view.getFloat64(durationNode.start);
  // As faixas pelo tipo, não pela ordem.
  const entries = need(seg, ID.Tracks).children.filter((e) => e.id === ID.TrackEntry).map((e) => e.children);
  const ofType = (type: number) => entries.find((e) => uintOf(need(e, ID.TrackType)) === type);
  const entry = ofType(1);
  if (!entry) throw new Error('WebM sem a faixa de vídeo');
  const audio = ofType(2);
  const videoTrack = uintOf(need(entry, ID.TrackNumber));
  const audioTrack = audio ? uintOf(need(audio, ID.TrackNumber)) : 0;
  const video = need(entry, ID.Video).children;
  const colourNode = find(video, ID.Colour);
  const color: VideoColor | null = colourNode
    ? {
        primaries: uintOf(need(colourNode.children, ID.Primaries)),
        transfer: uintOf(need(colourNode.children, ID.TransferCharacteristics)),
        matrix: uintOf(need(colourNode.children, ID.MatrixCoefficients)),
        fullRange: uintOf(need(colourNode.children, ID.Range)) === 2,
      }
    : null;
  const defaultNode = find(entry, ID.DefaultDuration);

  const clusters: { position: number; timestamp: number }[] = [];
  const blocks: { time: number; key: boolean; offset: number; size: number }[] = [];
  const audioBlocks: { time: number; offset: number; size: number }[] = [];
  let discardPadding = 0;
  for (const cl of seg.filter((e) => e.id === ID.Cluster)) {
    const timestamp = uintOf(need(cl.children, ID.Timestamp));
    clusters.push({ position: cl.from - segment.start, timestamp });
    for (const child of cl.children) {
      const grouped = child.id === ID.BlockGroup;
      const b = grouped ? need(child.children, ID.Block) : child;
      if (!grouped && child.id !== ID.SimpleBlock) continue;
      // O número da faixa é um vint de um byte.
      const track = bytes[b.start]! & 0x7f;
      const time = timestamp + view.getInt16(b.start + 1);
      if (track === videoTrack) blocks.push({ time, key: (bytes[b.start + 3]! & 0x80) !== 0, offset: b.start + 4, size: b.end - b.start - 4 });
      else if (track === audioTrack) {
        audioBlocks.push({ time, offset: b.start + 4, size: b.end - b.start - 4 });
        const padding = grouped ? find(child.children, ID.DiscardPadding) : undefined;
        if (padding) discardPadding = Number(view.getBigInt64(padding.start));
      }
    }
  }
  const cues = (find(seg, ID.Cues)?.children ?? []).map((p) => ({
    time: uintOf(need(p.children, ID.CueTime)),
    clusterPosition: uintOf(need(need(p.children, ID.CueTrackPositions).children, ID.CueClusterPosition)),
  }));
  const seek: Record<string, number> = {};
  for (const s of find(seg, ID.SeekHead)?.children ?? []) {
    const target = need(s.children, ID.SeekID);
    let id = 0;
    for (let i = target.start; i < target.end; i++) id = id * 256 + bytes[i]!;
    seek[NAMES.get(id) ?? String(id)] = uintOf(need(s.children, ID.SeekPosition));
  }
  return {
    docType,
    timestampScale,
    duration,
    codecId: textOf(need(entry, ID.CodecID)),
    width: uintOf(need(video, ID.PixelWidth)),
    height: uintOf(need(video, ID.PixelHeight)),
    defaultDuration: defaultNode ? uintOf(defaultNode) : null,
    color,
    sections: seg.map((e) => NAMES.get(e.id) ?? String(e.id)),
    clusters,
    blocks,
    cues,
    seek,
    sound: audio ? soundTrackOf(audio) : null,
  };

  function soundTrackOf(track: readonly Node[]): WebmSound {
    const settings = need(track, ID.Audio).children;
    const hz = need(settings, ID.SamplingFrequency);
    const head = need(track, ID.CodecPrivate);
    return {
      codecId: textOf(need(track, ID.CodecID)),
      hz: hz.end - hz.start === 4 ? view.getFloat32(hz.start) : view.getFloat64(hz.start),
      channels: uintOf(need(settings, ID.Channels)),
      codecPrivate: bytes.slice(head.start, head.end),
      codecDelay: uintOf(need(track, ID.CodecDelay)),
      seekPreRoll: uintOf(need(track, ID.SeekPreRoll)),
      discardPadding,
      blocks: audioBlocks,
    };
  }
}
