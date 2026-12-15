import { describe, expect, it } from 'vitest';
import { FACTORY_TOOL_SLOTS, visibleToolSlots } from './toolSlots';
import { frameContextMenu, FRAME_CONTEXT_MENU } from './frameClipboard';
import { groupNodes } from './shortcuts';
import { prefCategoriesFor, FACTORY_PREFERENCES, setHideUnavailable, openPrefsDialog } from './preferences';
import { PLAYER_LIST, publishDialogView, publishSectionLayout } from './publish';
import { STAGE_CONTEXT_MENUS, STAGE_MENU_OUT_OF_SCOPE, stageContextMenu, type StageMenuTarget } from './stageContextMenu';
import { NOTHING_UNAVAILABLE, UNAVAILABLE, unavailableOf } from './unavailable';
import { shortcutGroupsShown } from './shortcutsDialog';
import { createDocument } from './document';

describe('a tabela do que some', () => {
  it('a tabela UNAVAILABLE: cinco ferramentas, cinco categorias, os itens de menu, as linhas; stageMenuItems igual a STAGE_MENU_OUT_OF_SCOPE; unavailableOf(false) é NOTHING_UNAVAILABLE', () => {
    expect([...UNAVAILABLE.tools].sort()).toEqual(['bind', 'bone', 'deco', 'rotate3d', 'translate3d']);
    expect([...UNAVAILABLE.prefCategories].sort()).toEqual(['actionscript', 'ai', 'autoFormat', 'psd', 'warnings']);
    for (const item of ['ActionScript Settings...', 'Copy Motion', 'Paste Motion Special...', 'Delete ASO Files', 'Delete ASO Files and Test Movie', 'Enable Live Preview', 'Actions', 'Web Services', 'Component Definition...', 'Convert to Compiled Clip', 'Export SWC File...']) {
      expect(UNAVAILABLE.menuItems.has(item), item).toBe(true);
    }
    expect(UNAVAILABLE.menuItems.has('Enable Simple Frame Actions')).toBe(false);
    expect([...UNAVAILABLE.stageMenuItems].sort()).toEqual([...STAGE_MENU_OUT_OF_SCOPE].sort());
    expect([...UNAVAILABLE.rows].sort()).toEqual(['doc.air', 'doc.class', 'doc.script', 'find.actionScript', 'find.stringsInAS', 'publish.disabledPlayers', 'publish.profileButtons', 'publish.script', 'screen.class']);
    expect([...UNAVAILABLE.shortcutGroups].sort()).toEqual(['actionsPanel', 'debugMovie', 'scriptEdit']);
    expect(UNAVAILABLE.frameMenuItems.has('Remove Tween' as never)).toBe(false);
    expect(unavailableOf(true)).toBe(UNAVAILABLE);
    expect(unavailableOf(false)).toBe(NOTHING_UNAVAILABLE);
    for (const set of Object.values(NOTHING_UNAVAILABLE)) expect((set as ReadonlySet<unknown>).size).toBe(0);
  });

  it('com NOTHING_UNAVAILABLE cada função devolve o de hoje (mesma identidade): visibleToolSlots, stageContextMenu, frameContextMenu, groupNodes, prefCategoriesFor, publishSectionLayout, publishDialogView', () => {
    const N = NOTHING_UNAVAILABLE;
    expect(visibleToolSlots(FACTORY_TOOL_SLOTS, N.tools)).toBe(FACTORY_TOOL_SLOTS);
    for (const t of Object.keys(STAGE_CONTEXT_MENUS) as StageMenuTarget[]) expect(stageContextMenu(t, false, N.stageMenuItems)).toBe(STAGE_CONTEXT_MENUS[t]);
    const tl = createDocument().timelines[0]!;
    expect(frameContextMenu(tl, null, N.frameMenuItems)).toBe(FRAME_CONTEXT_MENU);
    expect(groupNodes('drawingMenu', new Set())).toEqual(groupNodes('drawingMenu'));
    expect(shortcutGroupsShown(N.shortcutGroups).length).toBe(7);
    const off = setHideUnavailable(openPrefsDialog(FACTORY_PREFERENCES), false).draft;
    expect(prefCategoriesFor(off).length).toBe(10);
    expect(publishSectionLayout(N.rows).bodyHeight).toBe(145);
    expect(publishDialogView(N.rows).players).toBe(PLAYER_LIST);
  });
});
