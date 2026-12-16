// O que a interface deixa de mostrar quando a caixa "Hide features unavailable in Flush" vale. Só dados: a regra de esconder cada
// pedaço mora nas funções do tema (toolSlots, menuPrune, stageContextMenu...), que recebem o conjunto como parâmetro. Só `import type`
// aqui: preferences.ts importa UNAVAILABLE e não pode fechar ciclo em tempo de execução.
import type { FrameMenuItem } from './frameClipboard';
import type { BasePrefCategory } from './preferences';
import type { ScreenMenuItem } from './screens';
import type { ShortcutGroupId } from './shortcutCatalog';
import type { StageMenuItem } from './stageContextMenu';
import type { ToolId } from './tools';

/** As linhas soltas de painéis que somem (o resto dos painéis fica como está). */
export type UnavailableRow =
  | 'doc.script' | 'doc.class' | 'doc.air' | 'screen.class' | 'find.stringsInAS' | 'find.actionScript'
  | 'publish.disabledPlayers' | 'publish.script' | 'publish.profileButtons';

export interface Unavailable {
  readonly tools: ReadonlySet<ToolId>;
  readonly prefCategories: ReadonlySet<BasePrefCategory>;
  /** `command ?? label` dos itens da barra, dos menus da Library e dos painéis, em qualquer nível. */
  readonly menuItems: ReadonlySet<string>;
  readonly stageMenuItems: ReadonlySet<StageMenuItem>;
  readonly frameMenuItems: ReadonlySet<FrameMenuItem>;
  /** Os itens do menu de contexto do Screen Outline que somem (o Form do Insert Screen Type: Form Application fica fora). */
  readonly screenMenuItems: ReadonlySet<ScreenMenuItem>;
  readonly shortcutGroups: ReadonlySet<ShortcutGroupId>;
  readonly rows: ReadonlySet<UnavailableRow>;
}

/** O que some: 3D, Deco, Bone e Bind; as páginas de ActionScript e importadores; Motion Tween, Motion Path e ActionScript nos menus; no Publish Settings, os players que não gravam, o Script e os botões de perfil. */
export const UNAVAILABLE: Unavailable = Object.freeze({
  tools: new Set<ToolId>(['rotate3d', 'translate3d', 'deco', 'bone', 'bind']),
  prefCategories: new Set<BasePrefCategory>(['actionscript', 'autoFormat', 'warnings', 'psd', 'ai']),
  menuItems: new Set<string>([
    'ActionScript Settings...',
    'Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...',
    'Delete ASO Files', 'Delete ASO Files and Test Movie', 'Enable Live Preview',
    'Actions', 'Web Services',
    'Component Definition...', 'Convert to Compiled Clip', 'Export SWC File...',
  ]),
  stageMenuItems: new Set<StageMenuItem>([
    'Create Motion Tween', 'Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...', 'Save as Motion Preset...',
    'Switch keyframes to roving', 'Switch keyframes to non-roving', 'Reverse Path', 'Actions',
  ]),
  frameMenuItems: new Set<FrameMenuItem>([
    'Create Motion Tween', 'Copy Motion', 'Copy Motion as ActionScript 3.0...', 'Paste Motion', 'Paste Motion Special...', 'Actions',
  ]),
  screenMenuItems: new Set<ScreenMenuItem>(['Form']),
  shortcutGroups: new Set<ShortcutGroupId>(['actionsPanel', 'debugMovie', 'scriptEdit']),
  rows: new Set<UnavailableRow>([
    'doc.script', 'doc.class', 'doc.air', 'screen.class', 'find.stringsInAS', 'find.actionScript',
    'publish.disabledPlayers', 'publish.script', 'publish.profileButtons',
  ]),
});

const EMPTY: ReadonlySet<never> = new Set<never>();
/** Nada escondido (a caixa desmarcada): a interface de hoje. */
export const NOTHING_UNAVAILABLE: Unavailable = Object.freeze({
  tools: EMPTY, prefCategories: EMPTY, menuItems: EMPTY, stageMenuItems: EMPTY, frameMenuItems: EMPTY, screenMenuItems: EMPTY, shortcutGroups: EMPTY, rows: EMPTY,
});

export const unavailableOf = (hide: boolean): Unavailable => (hide ? UNAVAILABLE : NOTHING_UNAVAILABLE);
