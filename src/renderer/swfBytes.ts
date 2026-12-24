// O arquivo SWF no renderer: a regra é do core (swfExport.ts: buildSwfMovieSteps, swfPartsSteps, assembleSwf); aqui só se comprime com o CompressionStream, como o PNG.
// Os bitmaps do filme (swfBitmapPlan) pedem os pixels ao bitmapCache e o zlib do alfa e do Lossless de um JPEG sai daqui.
// O caminho da janela (a sonda do e2e com o Worker desligado) e o do Worker rodam o mesmo exportSwf; este é o da janela, com o gate sempre 'go'.

import type { Doc } from '../core/document';
import type { HatchConversionReport } from '../core/hatchConvert';
import type { SoundReplacement } from '../core/swfSoundPlan';
import type { PublishSettings } from '../core/publish';
import { exportSwf, type SwfExportResult } from '../core/swfExport';
import { bitmapSourcePixels } from './bitmapCache';
import { deflateZlib } from './deflate';
import { ensureFonts } from './fontCache';

/** O resultado do exportSwf na janela, sem parar nunca (as faces de dispositivo, só com `deviceFaces`). */
export async function swfExported(doc: Doc, s: PublishSettings, deviceFaces = false, onHatch?: (report: HatchConversionReport) => void, onSounds?: (replaced: readonly SoundReplacement[]) => void): Promise<SwfExportResult & { readonly bytes: Uint8Array }> {
  // O texto pede as fontes (contornos, layout, embutidas) e a área recalculada do Static, como o Save a grava.
  const fonts = await ensureFonts(doc);
  const made = await exportSwf(doc, s, { fonts, pixels: bitmapSourcePixels, deflate: deflateZlib, gate: () => 'go', progress: () => undefined, deviceFaces, ...(onHatch ? { onHatch } : {}), ...(onSounds ? { onSounds } : {}) });
  return made as SwfExportResult & { readonly bytes: Uint8Array };
}

/** O arquivo SWF: exportSwf com o gate sempre 'go' (nunca devolve null). */
export async function swfBytes(doc: Doc, s: PublishSettings): Promise<Uint8Array> {
  return (await swfExported(doc, s)).bytes;
}
