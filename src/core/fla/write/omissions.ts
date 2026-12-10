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
  /** Vocabulário do omitted.ts: bitmap, bitmapFill, customEase, shapeHint, unreadableMedia (texto, fontes, filtros, Blending e Cache as bitmap vão no arquivo e não entram mais). */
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

/** A ordem do aviso: o que se perde no desenho primeiro. */
const KINDS: readonly OmittedKind[] = ['bitmap', 'bitmapFill', 'customEase', 'shapeHint', 'unreadableMedia'];

/** As configurações do documento que o arquivo não leva (a versão de ActionScript vai, então não conta como Publish Settings diferente). */
export function unsavedSettings(doc: Doc): readonly FlaSettingName[] {
  const out: FlaSettingName[] = [];
  if (doc.loopPlayback) out.push('loopPlayback');
  if (doc.playAllScenes) out.push('playAllScenes');
  if (doc.simpleButtons) out.push('simpleButtons');
  if (doc.previewMode) out.push('previewMode');
  if (doc.pasteboardOff) out.push('pasteboard');
  if (JSON.stringify({ ...publishSettingsOf(doc), script: 0 }) !== JSON.stringify({ ...FACTORY_PUBLISH, script: 0 })) out.push('publishSettings');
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
  const groups = [
    ...(items.length > 0 ? [{ heading: 'Not saved in a FLA file yet:', items }] : []),
    ...(o.settings.length > 0 ? [{ heading: 'Document settings:', items: o.settings.map((s) => SETTING_TEXT[s]) }] : []),
  ];
  return groups.length === 0 ? null : { text: `"${fileName}" will be saved without some of its content.`, groups };
}
