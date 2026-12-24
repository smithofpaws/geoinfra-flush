// Import de sons: leitura do WAV e do cabeçalho do MP3, e a taxa levada a um dos quatro códigos do original. O Chromium decodifica o MP3
// (só para a onda do preview); o resto é regra daqui. Como o original (
//). Código puro e imutável.
import type { Doc, SoundItem } from './document';
import { SOUND_RATE_HZ } from './sound';

/** O que um item de som novo guarda; `mp3` só no MP3 (o arquivo como veio). */
export type SoundData = Pick<SoundItem, 'rate' | 'bits' | 'stereo' | 'sampleCount' | 'samples' | 'mp3'>;

const tag = (b: Uint8Array, at: number, text: string): boolean => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/**
 * RIFF/WAVE com fmt PCM (1, ou EXTENSIBLE com o subformato PCM), 8 ou 16 bits, 1 ou 2 canais; senão null (o original recusa 24 bits e 6 canais).
 * `samples` é cópia: os quadros inteiros do chunk data (o tamanho declarado maior que o arquivo é cortado).
 */
export function parseWav(bytes: Uint8Array): { readonly rateHz: number; readonly bits: 8 | 16; readonly channels: 1 | 2; readonly samples: Uint8Array } | null {
  if (bytes.length < 12 || !tag(bytes, 0, 'RIFF') || !tag(bytes, 8, 'WAVE')) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: { rateHz: number; bits: number; channels: number } | null = null;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(bytes, at, 'fmt ')) {
      if (size < 16 || body + 16 > bytes.length) return null;
      let format = v.getUint16(body, true);
      if (format === 0xfffe) {
        if (size < 40 || body + 26 > bytes.length) return null;
        format = v.getUint16(body + 24, true);
      }
      if (format !== 1) return null;
      fmt = { channels: v.getUint16(body + 2, true), rateHz: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
    } else if (tag(bytes, at, 'data')) {
      if (!fmt || (fmt.bits !== 8 && fmt.bits !== 16) || (fmt.channels !== 1 && fmt.channels !== 2) || fmt.rateHz < 1) return null;
      const frameBytes = (fmt.bits / 8) * fmt.channels;
      const available = Math.min(size, bytes.length - body);
      return { rateHz: fmt.rateHz, bits: fmt.bits, channels: fmt.channels, samples: bytes.slice(body, body + Math.floor(available / frameBytes) * frameBytes) };
    }
    at = body + size + (size & 1);
  }
  return null;
}

/** O maior código (0..3 de SOUND_RATE_HZ) com taxa <= hz; abaixo de 5512,5 Hz, o 0 (8000 → 0, 48000 → 3: imp-lib-snd-oito-khz e -quarenta-e-oito). */
export function soundRateCode(hz: number): 0 | 1 | 2 | 3 {
  let code: 0 | 1 | 2 | 3 = 0;
  for (const c of [1, 2, 3] as const) if (SOUND_RATE_HZ[c] <= hz) code = c;
  return code;
}

const MP3_RATES: Readonly<Record<'1' | '2' | '2.5', readonly number[]>> = { '1': [44100, 48000, 32000], '2': [22050, 24000, 16000], '2.5': [11025, 12000, 8000] };
const MP3_KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] as const;
const MP3_KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] as const;

/** Pula o ID3v2 do começo (10 bytes + tamanho sincronizado + rodapé opcional). */
function afterId3(b: Uint8Array): number {
  if (b.length >= 10 && tag(b, 0, 'ID3')) return 10 + (((b[6]! & 0x7f) << 21) | ((b[7]! & 0x7f) << 14) | ((b[8]! & 0x7f) << 7) | (b[9]! & 0x7f)) + (b[5]! & 0x10 ? 10 : 0);
  return 0;
}

export interface Mp3Info {
  readonly rateHz: number;
  readonly channels: 1 | 2;
  readonly frames: number;
  readonly sampleCount: number;
  /** O byte em que o primeiro quadro começa, depois do ID3v2. */
  readonly start: number;
  /** A média dos quadros (num VBR cada um tem o seu). */
  readonly kbps: number;
}

/**
 * Pula o ID3v2 e percorre os quadros MPEG 1, 2 e 2.5 camada III: taxa e canais do primeiro, quadros e amostras = quadros × (1152 ou 576).
 * Para no primeiro byte que não começa um quadro (tag ID3v1 e lixo do fim não contam). null se nenhum quadro.
 */
export function mp3Info(bytes: Uint8Array): Mp3Info | null {
  const start = afterId3(bytes);
  let at = start;
  let total = 0;
  let rateHz = 0;
  let channels: 1 | 2 = 1;
  let perFrame = 0;
  let frames = 0;
  while (at + 4 <= bytes.length) {
    const h = ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
    if (h >>> 21 !== 0x7ff) break;
    const version = (h >>> 19) & 3; // 3 = MPEG 1, 2 = MPEG 2, 0 = MPEG 2.5
    const layer = (h >>> 17) & 3; // 1 = camada III
    const kbps = (h >>> 12) & 15;
    const rateIndex = (h >>> 10) & 3;
    if (version === 1 || layer !== 1 || kbps === 0 || kbps === 15 || rateIndex === 3) break;
    const rate = MP3_RATES[version === 3 ? '1' : version === 2 ? '2' : '2.5'][rateIndex]!;
    const speed = (version === 3 ? MP3_KBPS_V1 : MP3_KBPS_V2)[kbps]!;
    total += speed;
    const rateBytes = (version === 3 ? 144 : 72) * 1000 * speed;
    const length = Math.floor(rateBytes / rate) + ((h >>> 9) & 1);
    if (frames === 0) {
      rateHz = rate;
      channels = ((h >>> 6) & 3) === 3 ? 1 : 2;
      perFrame = version === 3 ? 1152 : 576;
    }
    frames++;
    at += length;
  }
  return frames === 0 ? null : { rateHz, channels, frames, sampleCount: frames * perFrame, start, kbps: total / frames };
}

export function soundFromWav(bytes: Uint8Array): SoundData | null {
  const w = parseWav(bytes);
  if (!w) return null;
  return { rate: soundRateCode(w.rateHz), bits: w.bits, stereo: w.channels === 2, sampleCount: w.samples.length / ((w.bits / 8) * w.channels), samples: w.samples };
}

/**
 * O WAV do PCM de um som da Library, par do parseWav. A taxa do cabeçalho é inteira (5512,5 vira 5512): quem precisa da exata usa o código `rate`.
 */
export function wavFile(item: Pick<SoundItem, 'rate' | 'bits' | 'stereo' | 'samples'>): Uint8Array {
  const channels = item.stereo ? 2 : 1;
  const frameBytes = (item.bits / 8) * channels;
  const rateHz = Math.floor(SOUND_RATE_HZ[item.rate]);
  const size = item.samples.length;
  const out = new Uint8Array(44 + size + (size & 1));
  const v = new DataView(out.buffer);
  const write = (at: number, text: string): void => out.set([...text].map((c) => c.charCodeAt(0)), at);
  write(0, 'RIFF');
  v.setUint32(4, out.length - 8, true);
  write(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rateHz, true);
  v.setUint32(28, rateHz * frameBytes, true);
  v.setUint16(32, frameBytes, true);
  v.setUint16(34, item.bits, true);
  write(36, 'data');
  v.setUint32(40, size, true);
  out.set(item.samples, 44);
  return out;
}

/** O PCM decodificado (um Float32Array por canal) em 16 bits little-endian intercalado, cortado ou completado com zero até `sampleCount`. */
export function pcmSamples(pcm: readonly Float32Array[], channels: 1 | 2, sampleCount: number): Uint8Array {
  const samples = new Uint8Array(sampleCount * channels * 2);
  const view = new DataView(samples.buffer);
  for (let ch = 0; ch < channels; ch++) {
    const src = pcm[Math.min(ch, pcm.length - 1)];
    if (!src) continue;
    for (let i = 0; i < Math.min(src.length, sampleCount); i++) {
      const x = Math.max(-1, Math.min(1, src[i]!));
      view.setInt16((i * channels + ch) * 2, Math.round(x < 0 ? x * 32768 : x * 32767), true);
    }
  }
  return samples;
}

/**
 * `pcm` = um Float32Array por canal (o que o Chromium decodificou): cortado ou completado com zero até `sampleCount` do cabeçalho, 16 bits
 * little-endian intercalado (só para a onda do preview). O arquivo vai em `mp3`. Mono decodificado num MP3 estéreo repete o canal.
 */
export function soundFromMp3(bytes: Uint8Array, pcm: readonly Float32Array[]): SoundData | null {
  const info = mp3Info(bytes);
  if (!info) return null;
  const samples = pcmSamples(pcm, info.channels, info.sampleCount);
  return { rate: soundRateCode(info.rateHz), bits: 16, stereo: info.channels === 2, sampleCount: info.sampleCount, samples, mp3: bytes };
}

/**
 * Troca o PCM dos sons MP3 pelo decodificado (`pcmOf` devolve um Float32Array por canal; null = deixa como está), pelo mesmo caminho de soundFromMp3. O .fla traz só
 * o MP3 e uma prévia de onda; a interface decodifica pelo Chromium ao abrir, e o documento fica igual ao importado. Não muda `doc`; devolve o mesmo objeto se nada mudou.
 */
export function withMp3Samples(doc: Doc, pcmOf: (item: SoundItem) => readonly Float32Array[] | null): Doc {
  if (!doc.media) return doc;
  let changed = false;
  const media = doc.media.map((m) => {
    if (m.kind !== 'sound' || !m.mp3) return m;
    const pcm = pcmOf(m);
    if (!pcm) return m;
    changed = true;
    return { ...m, samples: pcmSamples(pcm, m.stereo ? 2 : 1, m.sampleCount) };
  });
  return changed ? { ...doc, media } : doc;
}
