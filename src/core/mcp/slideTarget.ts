// Achar o slide que um pedido do MCP nomeia e recusar o documento que não é apresentação: das ferramentas dos slides, da captura e das de arquivo. Puro.
import type { Doc, Screen } from '../document';
import { screensKind } from '../screenTree';
import { failOutcome, okOutcome, type McpOutcome } from './world';

/** Apresentação = null; senão o texto da recusa (documento comum ou formulário). */
export function slidesProblem(doc: Doc, documentName: string): string | null {
  const kind = screensKind(doc);
  if (kind === 'presentation') return null;
  if (kind === 'application') return `${documentName} is a form application; the slide tools work with presentations only.`;
  return `${documentName} has no slides: it is not a presentation. new_document with type "presentation" creates one.`;
}

/** O slide pelo nome: o exato; sem exato, o único igual sem diferenciar maiúsculas. */
export function resolveSlide(doc: Doc, documentName: string, name: string): McpOutcome<Screen> {
  const screens = doc.screens?.screens ?? [];
  const exact = screens.find((s) => s.name === name);
  if (exact) return okOutcome(exact);
  const lower = name.toLowerCase();
  const found = screens.filter((s) => s.name.toLowerCase() === lower);
  if (found.length === 1) return okOutcome(found[0]!);
  if (found.length > 1) return failOutcome(`More than one slide matches "${name}": ${found.map((s) => s.name).join(', ')}. Use the exact name.`);
  return failOutcome(`Slide "${name}" does not exist in ${documentName}. list_slides shows the names.`);
}
