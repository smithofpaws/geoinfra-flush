// O que o .fla gravado não leva do documento: a contagem por tipo, as configurações que o leitor do .fla não lê e o texto do aviso do Save.
import type { Doc } from '../../document';
import { FACTORY_PUBLISH, publishSettingsOf } from '../../publish';
import { type OmittedCounts, type OmittedKind, type OmittedNotice, omittedPhrase } from '../omitted';

/** As configurações do documento que o .fla do original guarda e este leitor ainda não lê (o .nfl as guarda). */
export type FlaSettingName =
  | 'loopPlayback'
  | 'playAllScenes'
  | 'simpleButtons'
  | 'previewMode'
  | 'pasteboard'
  | 'publishSettings'
  | 'pageSetup'
  | 'fileInfo'
  | 'swatches'
  | 'rulerUnits'
  | 'embedFonts';

export interface FlaSaveOmissions {
  /** Vocabulário do omitted.ts: bitmap, bitmapFill, customEase, shapeHint, unreadableMedia, hatchFill, hatchTween, hatchDense (texto, fontes, filtros, Blending e Cache as bitmap vão no arquivo e não entram mais). */
  readonly counts: OmittedCounts;
  /** As configurações diferentes do documento novo que ficam de fora, na ordem do tipo. */
  readonly settings: readonly FlaSettingName[];
}

const SETTING_TEXT: Readonly<Record<FlaSettingName, string>> = {
  loopPlayback: 'Loop Playback',
  playAllScenes: 'Play All Scenes',
  simpleButtons: 'Enable Simple Buttons',
  previewMode: 'Preview Mode',
  pasteboard: 'Pasteboard',
  publishSettings: 'Publish Settings',
  pageSetup: 'Page Setup',
  fileInfo: 'File Info',
  swatches: 'Swatches',
  rulerUnits: 'Ruler units',
  embedFonts: 'Embed fonts',
};

/** A ordem do aviso: o que se perde no desenho primeiro. A hachura acima do teto de densidade fica vazia (perde-se); a que vira forma tem grupo à parte. */
const KINDS: readonly OmittedKind[] = ['bitmap', 'bitmapFill', 'customEase', 'shapeHint', 'unreadableMedia', 'unreadableVideo', 'hatchDense'];
/** O que o arquivo grava de outro jeito, sem perder o desenho: as hachuras viram formas. */
const SAVED_AS_SHAPES: readonly OmittedKind[] = ['hatchFill', 'hatchTween'];

/** As configurações do documento que o arquivo não leva (a versão de ActionScript vai, então não conta como Publish Settings diferente). */
export function unsavedSettings(doc: Doc): readonly FlaSettingName[] {
  const out: FlaSettingName[] = [];
  if (doc.loopPlayback) out.push('loopPlayback');
  if (doc.playAllScenes) out.push('playAllScenes');
  if (doc.simpleButtons) out.push('simpleButtons');
  if (doc.previewMode) out.push('previewMode');
  if (doc.pasteboardOff) out.push('pasteboard');
  // A versão de ActionScript e as escolhas de som vão no arquivo.
  const kept = { script: 0, audioStream: 0, audioEvent: 0, overrideSounds: 0 };
  if (JSON.stringify({ ...publishSettingsOf(doc), ...kept }) !== JSON.stringify({ ...FACTORY_PUBLISH, ...kept })) out.push('publishSettings');
  if (doc.pageSetup) out.push('pageSetup');
  if (doc.fileInfo) out.push('fileInfo');
  if (doc.swatches) out.push('swatches');
  if (doc.rulerUnits) out.push('rulerUnits');
  if (doc.embedFonts) out.push('embedFonts');
  return out;
}

/** null = nada fica de fora (sem aviso). */
export function flaSaveNotice(fileName: string, o: FlaSaveOmissions): OmittedNotice | null {
  const items = KINDS.filter((k) => (o.counts[k] ?? 0) > 0).map((k) => omittedPhrase(k, o.counts[k]!));
  const shapes = SAVED_AS_SHAPES.filter((k) => (o.counts[k] ?? 0) > 0).map((k) => omittedPhrase(k, o.counts[k]!));
  const groups = [
    ...(items.length > 0 ? [{ heading: 'Not saved in a FLA file yet:', items }] : []),
    ...(shapes.length > 0 ? [{ heading: 'Saved as shapes:', items: shapes }] : []),
    ...(o.settings.length > 0 ? [{ heading: 'Document settings:', items: o.settings.map((s) => SETTING_TEXT[s]) }] : []),
  ];
  if (groups.length === 0) return null;
  // Só a hachura virando forma: nada se perde, o texto diz o que muda.
  if (groups.length === 1 && shapes.length > 0) return { text: `"${fileName}" will be saved with its hatch fills turned into shapes.`, groups };
  return { text: `"${fileName}" will be saved without some of its content.`, groups };
}
