// Arquivos soltos na janela: o que cada caminho é, em que ordem vira tarefa, para onde vai (palco ou Library) e o cursor de cada área.
// O original aceita soltar arquivos do disco: .fla abre como o File > Open, imagem e som entram como o Import
// (to Stage no palco e nos painéis, to Library no painel Library), um arquivo por vez. Código puro: só texto e enums, sem DOM e sem ler arquivo.
import { fileNameOf, IMPORT_FILTERS } from './importMedia';

// A camada travada ou escondida mora no importMedia (o planImport a usa para a seleção do soltar); o cursor lê daqui.
export { dropLayerBlocked } from './importMedia';

/** As extensões que o soltar abre como documento (o File > Open), sem maiúsculas. O .nfl e o .flu o original não conhece: abrem como o .fla (2026-12-01; .flu). */
export const DROP_DOCUMENT_EXTENSIONS: readonly string[] = ['fla', 'nfl', 'flu'];

const MEDIA_EXTENSIONS = new Set(IMPORT_FILTERS[0]!.extensions);

/** O que um caminho solto é, só pela extensão (sem ler o arquivo): documento, mídia do Import (imagens, sons e .svg) ou outro. */
export type DropKind = 'document' | 'media' | 'other';

export function dropKindOf(path: string): DropKind {
  // A extensão é a do nome do arquivo: um ponto na pasta ("C:\a.fla\leia") não conta.
  const name = fileNameOf(path);
  const dot = name.lastIndexOf('.');
  const extension = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  if (DROP_DOCUMENT_EXTENSIONS.includes(extension)) return 'document';
  return MEDIA_EXTENSIONS.has(extension) ? 'media' : 'other';
}

/** A área sob o ponteiro: o palco e o cinza (.stage-area), o painel Library do documento, ou qualquer outro painel ou lugar da janela. */
export type DropArea = 'stage' | 'library' | 'panel';

export type DropTask =
  | { readonly kind: 'open'; readonly path: string }
  | { readonly kind: 'import'; readonly path: string; readonly target: 'stage' | 'library' };

/**
 * As tarefas de um soltar, na ordem da lista (nunca ordenada: o Import da janela de arquivo ordena, o soltar não). Com documento: na Library todo
 * arquivo é import 'library' (o .fla e o .txt também: o Import dá o aviso "problems reading them"); fora dela documento → 'open', mídia → import
 * 'stage', outro some em silêncio. Sem documento a área não conta (não há Library): documento → 'open', mídia → import 'stage', outro some.
 */
export function planDrop(paths: readonly string[], area: DropArea, hasDocument: boolean): DropTask[] {
  const tasks: DropTask[] = [];
  for (const path of paths) {
    if (hasDocument && area === 'library') {
      tasks.push({ kind: 'import', path, target: 'library' });
      continue;
    }
    const kind = dropKindOf(path);
    if (kind === 'document') tasks.push({ kind: 'open', path });
    else if (kind === 'media') tasks.push({ kind: 'import', path, target: 'stage' });
  }
  return tasks;
}

export interface DropCursorState {
  readonly hasDocument: boolean;
  /** A camada atual da timeline em edição está travada ou escondida (dropLayerBlocked). */
  readonly layerBlocked: boolean;
  /** Janela modal aberta ou soltar anterior em andamento: o soltar não faz nada (regra do Flush, sem comparação possível no original). */
  readonly blocked: boolean;
}

/**
 * O efeito que o original mostra: 'move' no palco e no cinza com documento e camada atual livre (qualquer arquivo, inclusive
 * .txt); 'copy' na Library, nos outros painéis, em camada travada ou escondida e sem documento; 'none' só com `blocked`.
 */
export function dropEffectOf(area: DropArea, s: DropCursorState): 'move' | 'copy' | 'none' {
  if (s.blocked) return 'none';
  return area === 'stage' && s.hasDocument && !s.layerBlocked ? 'move' : 'copy';
}

/**
 * O efeito que vai para o DataTransfer: o preferido se a origem permite (`effectAllowed`, os valores do HTML: 'all', 'copyMove', 'uninitialized'...),
 * senão 'copy' se permitido, senão 'move', senão 'none'. Origem que só permite copiar continua soltando (um efeito fora do permitido cancela o soltar).
 */
export function allowedDropEffect(preferred: 'move' | 'copy' | 'none', effectAllowed: string): 'move' | 'copy' | 'none' {
  if (preferred === 'none') return 'none';
  const open = effectAllowed === 'all' || effectAllowed === 'uninitialized';
  const permits = (effect: 'move' | 'copy'): boolean => open || effectAllowed.toLowerCase().includes(effect);
  if (permits(preferred)) return preferred;
  if (permits('copy')) return 'copy';
  return permits('move') ? 'move' : 'none';
}
