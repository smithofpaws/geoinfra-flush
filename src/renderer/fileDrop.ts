// Arquivos soltos na janela: os ouvintes de arraste, a área sob o ponteiro, o cursor e a fila das tarefas. Nenhuma regra mora aqui: o que cada arquivo é, para onde
// vai e o cursor de cada área estão em core/fileDrop.ts; o que cada importação faz está em importActions.ts. Precedente
// da sonda só com `?e2e`: exportProbe.ts.
import { useEffect, useRef } from 'react';
import { allowedDropEffect, dropEffectOf, planDrop, type DropArea } from '../core/fileDrop';
import type { FileActions } from './fileActions';
import type { ImportActions } from './importActions';

export interface FileDropArgs {
  hasDocument: () => boolean;
  /** dropLayerBlocked(view, activeLayer) do documento da frente. */
  layerBlocked: () => boolean;
  /** .modal-backdrop no DOM, prompt do fileActions aberto ou janela do SymbolDialogs aberta. */
  modalOpen: () => boolean;
  /** Para a reprodução (o arraste que entra na janela para o filme). */
  haltPlayback: () => void;
  /** Sai da edição de grupo no lugar (síncrono: o import seguinte lê a timeline de fora); nada fora dela. */
  leaveGroup: () => void;
  files: Pick<FileActions, 'openDropped' | 'newForDrop'>;
  importer: Pick<ImportActions, 'dropped'>;
}

/** A área do elemento: .stage-area → 'stage'; [data-panel="library"] ou [data-panel^="library-"] → 'library'; o resto → 'panel'. */
export function dropAreaOf(target: EventTarget | null): DropArea {
  if (!(target instanceof Element)) return 'panel';
  if (target.closest('.stage-area')) return 'stage';
  if (target.closest('[data-panel="library"], [data-panel^="library-"]')) return 'library';
  return 'panel';
}

const carriesFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');

/** Os caminhos que a sonda do e2e dá (o File sintético não tem caminho); null fora dela. */
let probePaths: readonly string[] | null = null; // com a sonda o effectAllowed vale 'all' (o DataTransfer construído nasce 'none' e não deixa mudar; o Explorer manda 'all'/'copyMove')
/** O efeito do último dragover (a sonda o devolve e o roteiro o confere). */
let lastEffect: 'move' | 'copy' | 'none' = 'none';

export function useFileDrop(args: FileDropArgs): void {
  const latest = useRef(args);
  latest.current = args;
  // O soltar inteiro (todas as tarefas) é um só: um segundo soltar durante ele não faz nada, e o cursor diz isso (none).
  const busy = useRef(false);

  useEffect(() => {
    let depth = 0;
    const state = () => ({ hasDocument: latest.current.hasDocument(), layerBlocked: latest.current.layerBlocked(), blocked: busy.current || latest.current.modalOpen() });

    const enter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      // Sem preventDefault o Chromium abre o arquivo na janela.
      e.preventDefault();
      if (e.type === 'dragenter') {
        if (depth++ === 0) latest.current.haltPlayback();
      }
      const wanted = dropEffectOf(dropAreaOf(e.target), state());
      lastEffect = allowedDropEffect(wanted, probePaths ? 'all' : e.dataTransfer!.effectAllowed);
      e.dataTransfer!.dropEffect = lastEffect;
    };
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = Math.max(0, depth - 1);
    };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth = 0;
      if (busy.current || latest.current.modalOpen()) return;
      const files = Array.from(e.dataTransfer!.files);
      const paths = (probePaths ?? window.host.droppedPaths(files)).filter((p) => p !== '');
      const area = dropAreaOf(e.target);
      const tasks = planDrop(paths, area, latest.current.hasDocument());
      if (tasks.length === 0) return;
      busy.current = true;
      void (async () => {
        try {
          // Sem documento o primeiro arquivo que der certo cria o documento (sem passo, canto em (0, 0)); depois dele os soltares são normais.
          let documentNow = latest.current.hasDocument();
          for (const task of tasks) {
            const a = latest.current;
            if (task.kind === 'open') {
              if (await a.files.openDropped(task.path)) documentNow = true;
              continue;
            }
            if (!documentNow) {
              if (await a.importer.dropped(task.path, task.target, () => a.files.newForDrop())) documentNow = true;
              continue;
            }
            if (task.target === 'stage') a.leaveGroup();
            await latest.current.importer.dropped(task.path, task.target);
          }
        } finally {
          busy.current = false;
        }
      })();
    };

    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragover', enter, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);

    // A sonda só existe com ?e2e na URL: despacha DragEvents sintéticos no elemento sob o ponto, pelos mesmos ouvintes.
    let probe = false;
    if (new URLSearchParams(window.location.search).has('e2e')) {
      probe = true;
      const dispatch = (type: string, paths: readonly string[], x: number, y: number): 'move' | 'copy' | 'none' => {
        const dt = new DataTransfer();
        for (const p of paths) dt.items.add(new File([], p.split(/[\\/]/).pop() ?? p));
        const target = document.elementFromPoint(x, y) ?? document.body;
        probePaths = paths;
        try {
          target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt }));
        } finally {
          if (type !== 'drop') probePaths = null;
        }
        return lastEffect;
      };
      window.probeDrop = {
        over: (paths, x, y) => {
          dispatch('dragenter', paths, x, y);
          return dispatch('dragover', paths, x, y);
        },
        drop: (paths, x, y) => {
          dispatch('dragenter', paths, x, y);
          dispatch('dragover', paths, x, y);
          dispatch('drop', paths, x, y);
          // Os caminhos da sonda valem só durante o despacho síncrono do drop (a fila já os copiou para as tarefas).
          probePaths = null;
          return lastEffect;
        },
        leave: () => {
          depth = 0;
          document.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true }));
        },
        idle: () => !busy.current,
      };
    }

    return () => {
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragover', enter, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      if (probe) delete window.probeDrop;
    };
  }, []);
}

declare global {
  interface Window {
    /** Só com ?e2e. Arrasta arquivos de mentira (os caminhos vêm do argumento) até o ponto (x, y) da janela, pelos mesmos ouvintes; devolve o dropEffect do último dragover. */
    probeDrop?: {
      over(paths: readonly string[], x: number, y: number): 'move' | 'copy' | 'none';
      drop(paths: readonly string[], x: number, y: number): 'move' | 'copy' | 'none';
      leave(): void;
      idle(): boolean;
    };
  }
}
