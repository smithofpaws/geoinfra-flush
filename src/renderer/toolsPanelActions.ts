// A fiação do Tools e da janela Customize Tools Panel: lê e grava tools-panel.json (preferência do programa; precedente
// toolbarsActions.ts e preferencesActions.ts) e aplica as funções de core/toolSlots.ts. Nenhuma regra mora aqui. Nada disto é gesto do
// documento: sem checkpoint, sem asterisco, sem linha no History.
import { useEffect, useRef, useState } from 'react';
import {
  chooseTool,
  confirmCustomizeTools,
  openCustomizeTools,
  parseToolSlots,
  confirmToolSlots,
  replaceToolSlots,
  serializeToolSlots,
  toolsPanelState,
  FACTORY_TOOL_SLOTS,
  keepHiddenTools,
  visibleToolSlots,
  type CustomizeToolsDialog,
  type ToolSlots,
  type ToolsPanelState,
} from '../core/toolSlots';
import type { ToolId } from '../core/tools';

export interface ToolsPanelActions {
  /** Os lugares de agora, o que cada um mostra e o afundado (fábrica até o arquivo chegar). */
  panel: ToolsPanelState;
  /** Uma ferramenta foi escolhida (tecla, botão ou item do menu do lugar `from`): só o Tools; a troca de ferramenta é do App.selectTool. */
  choose(tool: ToolId, from?: number): void;
  /** A janela aberta (null = fechada). */
  dialog: CustomizeToolsDialog | null;
  /** Edit > Customize Tools Panel...: abre com os lugares de agora; com a janela já aberta, nada. */
  open(): void;
  change(next: CustomizeToolsDialog): void;
  /** OK: confirma, troca os lugares do Tools, grava tools-panel.json e fecha. Sem checkpoint, sem markChanged. */
  ok(): void;
  /** Cancel e Esc: descarta. */
  cancel(): void;
}

/**
 * `hidden` (Unavailable.tools): o Tools e a janela usam os lugares visíveis; o que está gravado fica à parte (`saved`) e só o OK o troca
 * (keepHiddenTools), para desmarcar a caixa trazer tudo de volta.
 */
export function useToolsPanel(args: { activeTool(): ToolId; hidden: ReadonlySet<ToolId> }): ToolsPanelActions {
  const hiddenRef = useRef(args.hidden);
  hiddenRef.current = args.hidden;
  const saved = useRef<ToolSlots>(FACTORY_TOOL_SLOTS);
  const [panel, setPanel] = useState<ToolsPanelState>(() => toolsPanelState(visibleToolSlots(FACTORY_TOOL_SLOTS, args.hidden), args.activeTool()));
  const latest = useRef(panel);
  const [dialog, setDialog] = useState<CustomizeToolsDialog | null>(null);
  const dialogRef = useRef<CustomizeToolsDialog | null>(null);
  // Se o usuário deu OK antes de o arquivo chegar, o que ela fez vale.
  const touched = useRef(false);

  const put = (next: ToolsPanelState) => {
    if (next === latest.current) return;
    latest.current = next;
    setPanel(next);
  };
  const putDialog = (next: CustomizeToolsDialog | null) => {
    dialogRef.current = next;
    setDialog(next);
  };

  useEffect(() => {
    let alive = true;
    void window.host?.getToolsPanel?.().then((text) => {
      if (!alive || touched.current) return;
      saved.current = parseToolSlots(text);
      put(replaceToolSlots(latest.current, visibleToolSlots(saved.current, hiddenRef.current), args.activeTool()));
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na partida
  }, []);

  // A caixa mudou: os lugares visíveis do gravado (sem mudança, o mesmo estado).
  useEffect(() => {
    put(replaceToolSlots(latest.current, visibleToolSlots(saved.current, args.hidden), args.activeTool()));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o conjunto escondido muda
  }, [args.hidden]);

  return {
    panel,
    choose: (tool, from) => put(chooseTool(latest.current, tool, from)),
    dialog,
    open: () => {
      if (!dialogRef.current) putDialog(openCustomizeTools(saved.current, hiddenRef.current.size > 0 ? hiddenRef.current : undefined));
    },
    change: (next) => putDialog(next),
    ok: () => {
      const d = dialogRef.current;
      if (!d) return;
      touched.current = true;
      const slots = keepHiddenTools(confirmCustomizeTools(d), saved.current, hiddenRef.current);
      saved.current = slots;
      put(confirmToolSlots(latest.current, visibleToolSlots(slots, hiddenRef.current)));
      // Grava no OK mesmo quando nada mudou (o original também).
      window.host?.setToolsPanel?.(serializeToolSlots(slots));
      putDialog(null);
    },
    cancel: () => putDialog(null),
  };
}
