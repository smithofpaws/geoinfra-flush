// A decodificação de um MP3 pelo Chromium, num módulo à parte: o Import e a página exportada a usam, e a página não pode arrastar o resto do Import.

/** O PCM do MP3, um Float32Array por canal, na taxa do arquivo (OfflineAudioContext). */
export async function decodeMp3(bytes: Uint8Array, rateHz: number, channels: number, sampleCount: number): Promise<Float32Array[]> {
  const context = new OfflineAudioContext(channels, Math.max(1, sampleCount), rateHz);
  const buffer = await context.decodeAudioData(bytes.slice().buffer);
  return Array.from({ length: buffer.numberOfChannels }, (_, c) => new Float32Array(buffer.getChannelData(c)));
}

export type Mp3Decoder = typeof decodeMp3;
