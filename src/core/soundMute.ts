// Control > Mute Sounds: é do documento (vai no arquivo), não é passo de Desfazer. Puro.

import type { Doc } from './document';

/** Liga ou desliga (a chave some desligada). Mesmo objeto se já está assim. */
export function setSoundsMuted(doc: Doc, on: boolean): Doc {
  if (!!doc.soundsMuted === on) return doc;
  if (on) return { ...doc, soundsMuted: true };
  const { soundsMuted: _off, ...rest } = doc;
  return rest;
}

/** O documento que o Desfazer, o Refazer ou o trilho do History devolveu, com o Mute de agora (como keepPlayAllScenes). */
export function keepSoundsMuted(present: Doc, restored: Doc): Doc {
  return setSoundsMuted(restored, !!present.soundsMuted);
}
