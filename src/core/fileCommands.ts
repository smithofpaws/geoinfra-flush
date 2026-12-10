// File > Close All, Save All, Revert e quem habilita cada um. Regras como o original
// os três comandos de vários documentos andam na ordem de ABERTURA, não na das abas; a interface só aplica.

import { exitDocuments, type CloseIo, type OpenDocuments } from './openDocuments';
import type { DocumentFile } from './session';

/**
 * File > Close All (Ctrl+Alt+W): as perguntas do Exit (exitDocuments: alterados na ordem de abertura, nada fecha enquanto pergunta, Save grava na hora).
 * Cancel (ou save false: Cancel do Save As, erro ao gravar) → false e todos ficam abertos. Senão fecha todos: os de trás na ordem de abertura e o da
 * frente por último (io.close da última aba deixa o Untitled novo no App, sem `apply` de um documento que vai fechar). true = fechou.
 */
export async function closeAllDocuments(docs: OpenDocuments, io: CloseIo): Promise<boolean> {
  if (!(await exitDocuments(docs, io))) return false;
  for (const id of docs.opened) if (id !== docs.current) io.close(id);
  io.close(docs.current);
  return true;
}

/** O Save de um documento no Save All: gravou, não gravou (Cancel do Save As, erro já avisado) ou o arquivo é só leitura (nada gravado, sem aviso). */
export type SaveOutcome = 'saved' | 'failed' | 'readOnly';
export interface SaveAllIo {
  isDirty(id: number): boolean;
  /** O Save do documento: com caminho grava por cima; sem caminho (Untitled, .fla aberto) abre o Save As. */
  save(id: number): Promise<SaveOutcome>;
  /** O Save As sugerindo o nome e a pasta do próprio arquivo (o só leitura). true = gravou. */
  saveAsSameName(id: number): Promise<boolean>;
}

/**
 * File > Save All: só os alterados, na ordem de abertura, um por vez (o seguinte espera o Save As do anterior); 'readOnly' vira saveAsSameName;
 * 'failed' ou false pula só aquele e segue. Devolve os ids gravados, na ordem. Não fecha, não troca a da frente, não toca no histórico.
 */
export async function saveAllDocuments(docs: OpenDocuments, io: SaveAllIo): Promise<readonly number[]> {
  const written: number[] = [];
  for (const id of docs.opened) {
    if (!io.isDirty(id)) continue;
    const outcome = await io.save(id);
    const ok = outcome === 'saved' || (outcome === 'readOnly' && (await io.saveAsSameName(id)));
    if (ok) written.push(id);
  }
  return written;
}

/** File > Revert habilitado: arquivo com caminho (o .fla aberto não tem) e com asterisco (também desfeito até o salvo, que o asterisco fica). */
export const revertEnabled = (file: DocumentFile): boolean => file.path !== null && file.dirty;

/** A janela do Revert (file83-revert-prompt.png). */
export const REVERT_PROMPT = {
  title: 'Revert?',
  text: 'Discard the changes and reopen the saved file? Revert cannot be undone.',
  confirm: 'Revert',
  cancel: 'Cancel',
} as const;

/** Os rótulos do File que o documento da frente desabilita (menus.file com documento): Close All e Save All nunca; Revert por revertEnabled. */
export function fileMenuDisabled(file: DocumentFile): readonly string[] {
  return revertEnabled(file) ? [] : ['Revert'];
}
