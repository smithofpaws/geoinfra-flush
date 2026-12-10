// Os seis layouts de fábrica do original (Animator, Classic, Debug, Designer, Developer, Essentials), medidos
// `a3-ws-*` na área do original (1612×994). Só dados: os painéis fora do escopo entram inertes (escolha 1) e os ausentes
// do original ficam fora do layout. Cada layout parte das alturas e dos tamanhos livres do padrão.
import {
  DEFAULT_HEIGHTS,
  DEFAULT_WORKSPACE_LAYOUT,
  ICON_WIDTH,
  TOOLS_ICON,
  type PanelColumn,
  type PanelGroupState,
  type FixedPanelId,
  type PanelId,
  type WorkspaceLayout,
} from './workspaceLayout';

export type FactoryWorkspace = 'Animator' | 'Classic' | 'Debug' | 'Designer' | 'Developer' | 'Essentials';
export const FACTORY_WORKSPACES: readonly FactoryWorkspace[] = ['Animator', 'Classic', 'Debug', 'Designer', 'Developer', 'Essentials'];

let counter = 0;
const g = (tabs: readonly PanelId[], front: PanelId = tabs[0]!, extra: Partial<PanelGroupState> = {}): PanelGroupState => ({
  id: `g${++counter}`,
  tabs,
  closed: [],
  front,
  collapsed: false,
  hidden: false,
  width: 208,
  ...extra,
});
const col = (groups: readonly PanelGroupState[], extra: Partial<PanelColumn> = {}): PanelColumn => ({ id: `c${++counter}`, groups, iconized: false, iconWidth: ICON_WIDTH.default, ...extra });

function layout(parts: Pick<WorkspaceLayout, 'left' | 'right' | 'top' | 'bottom'>, heights: Partial<Record<FixedPanelId, number>>): WorkspaceLayout {
  return { ...DEFAULT_WORKSPACE_LAYOUT, ...parts, floating: [], heights: { ...DEFAULT_HEIGHTS, ...heights }, flyout: null, hiddenByF4: null };
}

function build(name: FactoryWorkspace): WorkspaceLayout {
  counter = 0;
  switch (name) {
    case 'Animator':
      return layout(
        {
          left: [col([g(['color', 'swatches'], 'color'), g(['align', 'transform', 'info'], 'align'), g(['scene']), g(['motionPresets'])])],
          top: [g(['timeline']), g(['motionEditor'], 'motionEditor', { collapsed: true }), g(['tools'], 'tools', { width: 24 })],
          right: [col([g(['properties'], 'properties', { width: 350 }), g(['library'], 'library', { width: 350 })])],
          bottom: [],
        },
        { properties: 558, library: 378, scene: 261, motionPresets: 261, tools: 24, timeline: 193 },
      );
    case 'Classic':
      return layout(
        {
          left: [col([g(['tools'], 'tools', { width: 24 })], { iconWidth: TOOLS_ICON.w })],
          top: [g(['timeline', 'motionEditor'], 'timeline')],
          right: [
            col([g(['color', 'swatches'], 'color'), g(['align', 'info', 'transform'], 'align'), g(['library', 'components'], 'library', { width: 278 })], { iconized: true, iconWidth: ICON_WIDTH.iconsOnly }),
            col([g(['properties'], 'properties', { width: 278 })]),
          ],
          bottom: [],
        },
        { properties: 959, timeline: 180, tools: 959 },
      );
    case 'Debug':
      return layout(
        {
          left: [col([g(['debugConsole']), g(['variables'])])],
          top: [],
          right: [],
          bottom: [g(['output'])],
        },
        { debugConsole: 468, variables: 468, output: 150 },
      );
    case 'Designer':
      return layout(
        {
          left: [col([g(['tools'], 'tools', { width: 278 }), g(['properties'], 'properties', { width: 278 })])],
          top: [g(['timeline'])],
          right: [col([g(['library'], 'library', { width: 208 }), g(['align', 'info', 'transform'], 'align'), g(['color', 'swatches'], 'color')])],
          bottom: [],
        },
        { tools: 299, properties: 637, library: 545, timeline: 123 },
      );
    case 'Developer':
      return layout(
        {
          left: [col([g(['project'], 'project', { width: 227 }), g(['library', 'components'], 'components', { width: 227 })])],
          top: [g(['tools'], 'tools', { width: 24 })],
          right: [col([g(['properties'], 'properties', { width: 278 })])],
          bottom: [g(['compilerErrors', 'output'], 'output')],
        },
        { project: 468, components: 468, library: 468, tools: 24, properties: 959, output: 180, compilerErrors: 180 },
      );
    case 'Essentials':
      return layout(
        {
          left: [],
          top: [],
          right: [col([g(['properties', 'library'], 'properties', { width: 278 })]), DEFAULT_WORKSPACE_LAYOUT.right[1]!],
          bottom: [g(['timeline', 'motionEditor'], 'timeline')],
        },
        { properties: 959, timeline: 180, tools: 959 },
      );
  }
}

export const FACTORY_LAYOUTS: Readonly<Record<FactoryWorkspace, WorkspaceLayout>> = Object.fromEntries(FACTORY_WORKSPACES.map((n) => [n, build(n)])) as Record<
  FactoryWorkspace,
  WorkspaceLayout
>;
