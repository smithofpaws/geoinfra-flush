// O corpo de um painel: o conteúdo é montado uma vez e posto na caixa que o core (dockGeometry) dá ao painel, em qualquer
// grupo, doca ou flutuante; sem caixa fica escondido (display: none) e não perde o estado (rascunho do hex do Color, seções do Properties).
// A moldura dos grupos (abas, menu, flutuante) é do DockArea.
import { createContext, useContext, useEffect, type CSSProperties, type ReactNode } from 'react';
import type { DockBoxes } from '../../core/dockGeometry';
import type { PanelId, WorkspaceLayout } from '../../core/workspaceLayout';
import type { MenuEntry } from '../menus';
import type { WorkspaceLayoutApi } from '../workspaceLayoutActions';

/** O menu de um painel que o conteúdo dono dele traz (o da Library); o DockArea o abre no botão do grupo. */
export interface PanelMenu {
  readonly entries: readonly MenuEntry[];
  readonly onPick: (label: string) => void;
  /** Os itens com marca (o tamanho escolhido, Short, Tinted Frames do painel Timeline). Os cinzas vão em `entries` (disabled). */
  readonly checked?: ReadonlySet<string>;
}

/** O que o PanelBody e o TimelinePanel leem: o estado, as caixas e onde registrar o menu de um painel. */
export interface PanelLayoutValue {
  boxes: DockBoxes;
  layout: WorkspaceLayout;
  ws: WorkspaceLayoutApi;
  setMenu: (panel: PanelId, menu: PanelMenu | null) => void;
}
export const PanelLayoutContext = createContext<PanelLayoutValue | null>(null);

/** O `data-layout` do palette de cada painel: o grupo do Properties chama-se `props`. */
const PALETTE_ID: Partial<Record<PanelId, string>> = {
  swatches: 'swatches.palette',
  color: 'color.palette',
  align: 'align.palette',
  transform: 'transform.palette',
  info: 'info.palette',
  properties: 'props.palette',
  library: 'library.palette',
};

interface Props {
  panel: PanelId;
  /** O menu do painel (Library) e o que ele faz ao escolher um item. */
  menu?: PanelMenu | null;
  /** Sem o `data-layout` do palette (o conteúdo traz o próprio: Timeline, Tools, History). */
  bare?: boolean;
  className?: string;
  children: ReactNode;
}

export function PanelBody({ panel, menu, bare, className, children }: Props) {
  const ctx = useContext(PanelLayoutContext);
  const setMenu = ctx?.setMenu;
  useEffect(() => {
    setMenu?.(panel, menu ?? null);
    return () => setMenu?.(panel, null);
  }, [panel, menu, setMenu]);
  const placed = ctx?.boxes.panels.find((p) => p.panel === panel);
  const style: CSSProperties = placed
    ? { left: placed.box.x, top: placed.box.y, width: placed.box.w, height: placed.box.h, zIndex: placed.z + 1 }
    : { display: 'none' };
  return (
    <div className={`panel-host${className ? ` ${className}` : ''}`} data-panel={panel} data-layout={bare ? undefined : PALETTE_ID[panel]} style={style}>
      {children}
    </div>
  );
}
