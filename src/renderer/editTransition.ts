// A transição de entrar e sair da edição no lugar de um símbolo, na tela: o retrato do palco de origem parado e, por cima, o retângulo pontilhado que
// inverte o que está embaixo. Nenhuma regra mora aqui: os passos, o tempo, os retângulos e o pontilhado vêm de core/symbolTransition.ts. O modelo já está
// no destino quando isto roda; as duas telas só pintam por cima e somem sozinhas (ou na hora, no primeiro aperto ou tecla). Precedente: o elástico do Lasso.
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { TRANSITION_MS, transitionDashRuns, transitionStepAt, transitionStepRect, type SymbolTransition, type TransitionRect } from '../core/symbolTransition';
import type { Point } from '../core/geometry';
import { sizeCanvas } from './canvasSize';

export interface EditTransitionView {
  /** O retrato do palco de origem, por cima da `.stage-paint` e embaixo das outras telas. */
  holdRef: RefObject<HTMLCanvasElement | null>;
  /** O retângulo pontilhado (`mix-blend-mode: difference`), a última tela do `.pasteboard`; `data-transition` = 'enter' | 'exit' | 'none'. */
  ringRef: RefObject<HTMLCanvasElement | null>;
  /** Começa (acaba antes a que estiver rodando): copia a `.stage-paint` de agora para o retrato e desenha o primeiro passo, no mesmo evento. */
  begin: (t: SymbolTransition) => void;
  /** Acaba na hora: esconde as duas telas (o retrato volta a 1 × 1), para o laço e põe `data-transition` em 'none'. */
  end: () => void;
}

interface EditTransitionArgs {
  paint: RefObject<HTMLCanvasElement | null>;
  pasteboard: RefObject<HTMLDivElement | null>;
  stage: RefObject<HTMLCanvasElement | null>;
  /** Pixels de tela por unidade do palco. */
  scale: number;
  /** Zoom, rolagem, tamanho da vista e a chave da vista: mudou durante a transição → acaba (a conta foi feita para a vista de antes). */
  viewKey: string;
}

/** Só estas teclas não acabam a transição: segurar um modificador não age em nada. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta']);

interface Run {
  /** O viewKey do começo. */
  key: string;
  stop: () => void;
}

export function useEditTransition(args: EditTransitionArgs): EditTransitionView {
  const holdRef = useRef<HTMLCanvasElement>(null);
  const ringRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(args);
  latest.current = args;
  const run = useRef<Run | null>(null);

  const end = useCallback(() => {
    const r = run.current;
    run.current = null;
    r?.stop();
    const hold = holdRef.current;
    if (hold && (hold.width !== 1 || hold.height !== 1)) sizeCanvas(hold, 1, 1);
    const ring = ringRef.current;
    if (ring) {
      if (ring.width !== 1 || ring.height !== 1) sizeCanvas(ring, 1, 1);
      ring.dataset.transition = 'none';
    }
  }, []);

  const begin = useCallback(
    (t: SymbolTransition) => {
      end();
      const { paint, pasteboard, stage, scale, viewKey } = latest.current;
      const source = paint.current;
      const pb = pasteboard.current;
      const stageEl = stage.current;
      const hold = holdRef.current;
      const ring = ringRef.current;
      if (!source || !pb || !stageEl || !hold || !ring) return;
      const dpr = window.devicePixelRatio || 1;
      const pr = pb.getBoundingClientRect();
      const cr = stageEl.getBoundingClientRect();
      // O ponto do palco levado à tela, em pixels do dispositivo e a partir do canto da vista (a caixa inteira, com as barras de rolagem).
      const anchor: Point = [(cr.left - pr.left + t.anchor[0] * scale) * dpr, (cr.top - pr.top + t.anchor[1] * scale) * dpr];
      const width = Math.max(1, Math.round(pr.width * dpr));
      const height = Math.max(1, Math.round(pr.height * dpr));
      const view: TransitionRect = [0, 0, width - 1, height - 1];

      // O retrato: a tela do palco de agora, no mesmo lugar e no mesmo tamanho, parada enquanto o modelo já mostra o destino por baixo.
      hold.style.left = source.style.left;
      hold.style.top = source.style.top;
      hold.style.width = source.style.width;
      hold.style.height = source.style.height;
      sizeCanvas(hold, source.width, source.height);
      hold.getContext('2d')?.drawImage(source, 0, 0);

      ring.style.left = `${pr.left}px`;
      ring.style.top = `${pr.top}px`;
      ring.style.width = `${pr.width}px`;
      ring.style.height = `${pr.height}px`;
      sizeCanvas(ring, width, height);
      ring.dataset.transition = t.direction;
      const ctx = ring.getContext('2d');
      if (!ctx) return end();
      ctx.fillStyle = '#ffffff'; // doc-color: o retângulo pontilhado, branco na camada que inverte (como o elástico do Lasso)
      let shown: number | null = null;
      const show = (k: number) => {
        if (k === shown) return;
        shown = k;
        ctx.clearRect(0, 0, width, height);
        for (const r of transitionDashRuns(transitionStepRect(anchor, view, k), view)) ctx.fillRect(r.x, r.y, r.w, r.h);
      };
      const startedAt = performance.now();
      show(transitionStepAt(t.direction, 0)!);
      let frame = 0;
      const tick = () => {
        const k = transitionStepAt(t.direction, performance.now() - startedAt);
        if (k !== null) show(k);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      // O fim não depende do laço de quadros, que não anda com a janela escondida.
      const timer = window.setTimeout(end, TRANSITION_MS);
      // Qualquer aperto do mouse ou tecla que aja em algo acaba a transição na hora: o palco já mostra o destino, onde o evento vai agir.
      const onPress = () => end();
      const onKey = (e: KeyboardEvent) => {
        if (!MODIFIER_KEYS.has(e.key)) end();
      };
      window.addEventListener('pointerdown', onPress, true);
      window.addEventListener('keydown', onKey, true);
      run.current = {
        key: viewKey,
        stop: () => {
          cancelAnimationFrame(frame);
          window.clearTimeout(timer);
          window.removeEventListener('pointerdown', onPress, true);
          window.removeEventListener('keydown', onKey, true);
        },
      };
    },
    [end],
  );

  // Zoom, rolagem ou tamanho da vista mudou no meio: a conta é da vista de antes.
  useLayoutEffect(() => {
    if (run.current && run.current.key !== args.viewKey) end();
  }, [args.viewKey, end]);

  useEffect(() => end, [end]);

  return { holdRef, ringRef, begin, end };
}
