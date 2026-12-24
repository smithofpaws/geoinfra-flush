// Estrutura dos menus, seguindo o original (Windows). Itens ligados a ActionScript ficam desabilitados.
// Removidos por (2026-10-23), sem implementação: File > Save and Compact e Save as
// Template, Insert > Motion Tween, Modify > Bitmap e os menus Commands e Debug inteiros.
// As ações ficam em App (runCommand, pelo rótulo); itens sem ação ainda não fazem nada.

import { ARRANGE_LABELS, LOCK_LABELS } from '../core/arrange';
import { DELETE_ENVELOPE_LABEL, type CombineCommand } from '../core/drawingObject';
import { REMOVE_TRANSFORM_LABEL } from '../core/groupTransform';
import { SCALE_AND_ROTATE_LABEL } from '../core/transformPanel';
import { PREVIEW_MODE_ITEMS } from '../core/view';
import type { LibraryCommand } from '../core/library';
import type { ControlCommand } from '../core/playback';
import { TOOLBAR_MENU_ITEMS } from '../core/toolbars';
import { PANEL_SHORTCUTS, type FixedPanelId, type WindowPanelId } from '../core/workspaceLayout';
import { APP_NAME } from '../core/packaging';
import { TEST_FROM_CURRENT_SLIDE_LABEL } from '../core/screens';

export { ARRANGE_LABELS, LOCK_LABELS, REMOVE_TRANSFORM_LABEL };

/**
 * File > Import, na ordem do original. Import to Stage (Ctrl+R), Import to Library e Open External
 * Library agem; Import Video fica desabilitado (vídeo fora do escopo).
 */
export const IMPORT_MENU: MenuEntry[] = [
  { label: 'Import to Stage...', shortcut: 'Ctrl+R' }, { label: 'Import to Library...' },
  { label: 'Open External Library...', shortcut: 'Ctrl+Shift+O' }, { label: 'Import Video...', disabled: true },
];

/** File > Export. Export Image. não tem atalho no original; o Ctrl+Alt+Shift+E é desvio pedido pelo usuário. Ctrl+Alt+Shift+S é do Export Movie (age: só o tipo SWF; os outros tipos são). */
/** Export HTML Canvas... é extensão do Flush (o original não a tem), sem atalho, depois de Export Movie... */
export const EXPORT_MENU: MenuEntry[] = [{ label: 'Export Image...', shortcut: 'Ctrl+Alt+Shift+E' },{ label: 'Export Movie...', shortcut: 'Ctrl+Alt+Shift+S' },{ label: 'Export HTML Canvas...' }];

/**
 * `submenu: true` abre um submenu que o AppBar monta por conta própria (Open Recent, Go to); uma lista abre esses itens. `command` é o que o item de primeiro nível
 * manda ao App e como marca e habilitação o acham, no lugar do rótulo: Insert > Scene (command 'Insert Scene') não se confunde com Window > Other Panels > Scene.
 */
export type MenuEntry =
  | { label: string; command?: string; shortcut?: string; submenu?: true | MenuEntry[]; disabled?: true; radio?: true }
  | 'separator';

export interface Menu {
  label: string;
  items: MenuEntry[];
}

const sep = 'separator' as const;
const off = (label: string, shortcut?: string): MenuEntry =>
  shortcut ? { label, shortcut, disabled: true } : { label, disabled: true };

/**
 * Text, na ordem do original. Font e Size abrem submenus que o AppBar monta (as famílias do sistema e os tamanhos,
 * textMenu.ts); Style, Align e Letter Spacing são listas fixas com os atalhos do original. Faux Bold e Faux Italic ficam sempre cinza no original; Check Spelling e
 * Spelling Setup agem. Os `command` dos itens são os de TEXT_MENU_COMMANDS (textMenu.ts).
 */
export const TEXT_STYLE_MENU: MenuEntry[] = [
  { label: 'Bold', shortcut: 'Ctrl+Shift+B' }, { label: 'Italic', shortcut: 'Ctrl+Shift+I' }, sep,
  off('Faux Bold'), off('Faux Italic'), sep,
  { label: 'Subscript' }, { label: 'Superscript' },
];
export const TEXT_ALIGN_MENU: MenuEntry[] = [
  { label: 'Align Left', shortcut: 'Ctrl+Shift+L' }, { label: 'Align Center', shortcut: 'Ctrl+Shift+C' },
  { label: 'Align Right', shortcut: 'Ctrl+Shift+R' }, { label: 'Justify', shortcut: 'Ctrl+Shift+J' },
];
export const TEXT_LETTER_SPACING_MENU: MenuEntry[] = [
  { label: 'Increase', command: 'Letter Spacing Increase', shortcut: 'Ctrl+Alt+Right' }, { label: 'Decrease', command: 'Letter Spacing Decrease', shortcut: 'Ctrl+Alt+Left' }, sep,
  { label: 'Reset', command: 'Letter Spacing Reset', shortcut: 'Ctrl+Alt+Up' },
];
export const TEXT_MENU: MenuEntry[] = [
  { label: 'Font', submenu: true }, { label: 'Size', submenu: true }, { label: 'Style', submenu: TEXT_STYLE_MENU }, sep,
  { label: 'Align', submenu: TEXT_ALIGN_MENU }, { label: 'Letter Spacing', submenu: TEXT_LETTER_SPACING_MENU }, sep,
  { label: 'Scrollable', command: 'Text Scrollable' }, sep,
  { label: 'Check Spelling...' }, { label: 'Spelling Setup...' },
];

/**
 * Control, na ordem do original. Os cinco primeiros e o Loop Playback agem; os de ActionScript ficam
 * desabilitados; Test Movie age; Test Scene e Play All Scenes agem (Play All Scenes é do documento; Test Scene = Ctrl+Alt+Enter); Test Movie from Current Slide só aparece numa apresentação com as opções do Flush (screensMenuState); Enable Simple Frame Actions fica visível e inerte (Enable Simple Buttons e Mute Sounds agem, do documento);
 * Enable Live Preview fica desabilitado e marcado (checkedLabels, em App). Durante a reprodução o App mostra Stop no lugar de Play.
 */
export const CONTROL_MENU: MenuEntry[] = [
  { label: 'Play', shortcut: 'Enter' }, { label: 'Rewind', shortcut: 'Shift+,' }, { label: 'Go To End', shortcut: 'Shift+.' }, sep,
  { label: 'Step Forward One Frame', shortcut: '.' }, { label: 'Step Backward One Frame', shortcut: ',' }, sep,
  { label: 'Test Movie', shortcut: 'Ctrl+Enter' }, { label: 'Test Scene', shortcut: 'Ctrl+Alt+Enter' }, { label: TEST_FROM_CURRENT_SLIDE_LABEL }, sep,
  off('Delete ASO Files'), off('Delete ASO Files and Test Movie'), sep,
  { label: 'Loop Playback' }, { label: 'Play All Scenes' }, sep,
  { label: 'Enable Simple Frame Actions', shortcut: 'Ctrl+Alt+F' }, { label: 'Enable Simple Buttons', shortcut: 'Ctrl+Alt+B' },
  off('Enable Live Preview'), { label: 'Mute Sounds', shortcut: 'Ctrl+Alt+M' },
];

/** O comando de cada item de navegação do Control (o App roteia pelo rótulo). */
export const CONTROL_COMMANDS: Readonly<Record<string, ControlCommand>> = {
  Rewind: 'rewind',
  'Go To End': 'goToEnd',
  'Step Forward One Frame': 'stepForward',
  'Step Backward One Frame': 'stepBackward',
};

/** Modify > Symbol: Swap Symbol. e Duplicate Symbol. agem com uma instância selecionada. */
export const SYMBOL_MENU: MenuEntry[] = [{ label: 'Swap Symbol...' }, { label: 'Duplicate Symbol...' }];

/**
 * Modify > Transform, na ordem do original (como o original).
 * Os flips, os giros de 90°, o Remove Transform e o Scale and Rotate. (Ctrl+Alt+S) agem; Free Transform, Distort, Scale e Rotate and Skew
 * e Envelope escolhem a ferramenta e o modo (TRANSFORM_MODE_ITEMS).
 * Remove Transform habilita pela seleção em App (removeTransformEnabled); o Scale and Rotate..., com qualquer seleção (transformMenuState).
 */
export const TRANSFORM_MENU: MenuEntry[] = [
  { label: 'Free Transform' }, { label: 'Distort' }, { label: 'Envelope' },
  { label: 'Scale' }, { label: 'Rotate and Skew' }, { label: SCALE_AND_ROTATE_LABEL, shortcut: 'Ctrl+Alt+S' }, sep,
  { label: 'Rotate 90° CW', shortcut: 'Ctrl+Shift+9' }, { label: 'Rotate 90° CCW', shortcut: 'Ctrl+Shift+7' }, sep,
  { label: 'Flip Vertical' }, { label: 'Flip Horizontal' }, sep,
  { label: REMOVE_TRANSFORM_LABEL, shortcut: 'Ctrl+Shift+Z' },
];

/**
 * Modify > Combine Objects, na ordem do original. Delete Envelope habilita com a Selection e um Drawing
 * Object que recebeu Envelope (deleteEnvelopeEnabled); os quatro comandos habilitam pela seleção (combineEnabled, em App).
 */
export const COMBINE_MENU: MenuEntry[] = [{ label: DELETE_ENVELOPE_LABEL }, sep, { label: 'Union' }, { label: 'Intersect' }, { label: 'Punch' }, { label: 'Crop' }];

/**
 * Modify > Arrange, na ordem do original. Os quatro comandos habilitam pela seleção
 * (arrangeEnabled, em App); Lock e Unlock All também (lockStageEnabled e unlockAllEnabled).
 */
export const ARRANGE_MENU: MenuEntry[] = [
  { label: 'Bring to Front', shortcut: 'Ctrl+Shift+Up' }, { label: 'Bring Forward', shortcut: 'Ctrl+Up' },
  { label: 'Send Backward', shortcut: 'Ctrl+Down' }, { label: 'Send to Back', shortcut: 'Ctrl+Shift+Down' }, sep,
  { label: 'Lock', shortcut: 'Ctrl+Alt+L' }, { label: 'Unlock All', shortcut: 'Ctrl+Alt+Shift+L' },
];

/**
 * Modify > Align, na ordem do original: os 11 itens ficam sempre habilitados (sem seleção, com um
 * elemento, com To stage); To Stage aparece marcado quando ligado (`checkedLabels` em App). Distribute Widths distribui os centros horizontais e
 * Distribute Heights os verticais (ALIGN_MENU_COMMANDS).
 */
export const ALIGN_MENU: MenuEntry[] = [
  { label: 'Left', shortcut: 'Ctrl+Alt+1' }, { label: 'Horizontal Center', shortcut: 'Ctrl+Alt+2' }, { label: 'Right', shortcut: 'Ctrl+Alt+3' }, sep,
  { label: 'Top', shortcut: 'Ctrl+Alt+4' }, { label: 'Vertical Center', shortcut: 'Ctrl+Alt+5' }, { label: 'Bottom', shortcut: 'Ctrl+Alt+6' }, sep,
  { label: 'Distribute Widths', shortcut: 'Ctrl+Alt+7' }, { label: 'Distribute Heights', shortcut: 'Ctrl+Alt+9' },
  { label: 'Make Same Width', shortcut: 'Ctrl+Alt+Shift+7' }, { label: 'Make Same Height', shortcut: 'Ctrl+Alt+Shift+9' }, sep,
  { label: 'To Stage', shortcut: 'Ctrl+Alt+8' },
];
export { ALIGN_MENU_COMMANDS, TO_STAGE_LABEL } from '../core/align';

/**
 * Modify > Shape, na ordem do original: não há Smooth nem Straighten simples, só as
 * janelas Advanced. Os seis primeiros habilitam pela seleção (SHAPE_MENU_NEEDS_SHAPE, em App); os dois primeiros abrem as janelas, Optimize
 * abre a dele e Convert Lines to Fills age na hora; Expand Fill e Soften Fill Edges abrem as janelas deles; Add Shape Hint e Remove All Hints
 * são do Shape Tween e habilitam só no keyframe de partida de um tween (hintCommandsEnabled, em App).
 */
export const SHAPE_MENU: MenuEntry[] = [
  { label: 'Advanced Smooth...', shortcut: 'Ctrl+Alt+Shift+M' }, { label: 'Advanced Straighten...', shortcut: 'Ctrl+Alt+Shift+N' }, { label: 'Optimize...', shortcut: 'Ctrl+Alt+Shift+C' }, sep,
  { label: 'Convert Lines to Fills' }, { label: 'Expand Fill...' }, { label: 'Soften Fill Edges...' }, sep,
  { label: 'Add Shape Hint', shortcut: 'Ctrl+Shift+H' }, { label: 'Remove All Hints' },
];
/** Os rótulos dos shape hints (Modify > Shape e View); habilitam pelo quadro atual (hintCommandsEnabled) e Show Shape Hints é marcado pelo estado do programa. */
export const HINT_MENU_LABELS = { add: 'Add Shape Hint', removeAll: 'Remove All Hints', show: 'Show Shape Hints' } as const;
/** Os itens de SHAPE_MENU que habilitam com forma solta ou Drawing Object na seleção (os mesmos dos botões Smooth e Straighten). */
export const SHAPE_MENU_NEEDS_SHAPE: readonly string[] = ['Advanced Smooth...', 'Advanced Straighten...', 'Optimize...', 'Convert Lines to Fills', 'Expand Fill...', 'Soften Fill Edges...'];

/**
 * Window > Other Panels, na ordem do original. Só History age (Ctrl+F10, o item aparece marcado
 * com o painel aberto); os outros ficam visíveis e inertes. Screens age no documento de telas (esconde e mostra o Screen Outline) e fica cinza no comum (o App o desabilita).
 */
export const OTHER_PANELS_MENU: MenuEntry[] = [
  { label: 'Accessibility', shortcut: 'Shift+F11' }, { label: 'History', shortcut: 'Ctrl+F10' },
  { label: 'Scene', shortcut: 'Shift+F2' }, { label: 'Screens' }, { label: 'Strings', shortcut: 'Ctrl+F11' },
  { label: 'Web Services', shortcut: 'Ctrl+Shift+F10' }, sep, { label: 'Project' },
];

/**
 * View > Snapping, na ordem do original. Snap Align e Snap to Objects agem e aparecem marcados pelo estado
 * (Ctrl+Shift+/ liga o segundo, `checkedLabels` em App); Snap to Guides age (Ctrl+Shift+;, do documento, marcado de fábrica); Snap to Grid, Snap to
 * Pixels e Edit Snapping... agem (Snap to Grid e Snap to Pixels marcáveis pelo estado; Edit Snapping... abre a janela).
 */
export const SNAPPING_MENU: MenuEntry[] = [
  { label: 'Snap Align' }, { label: 'Snap to Grid', shortcut: "Ctrl+Shift+'" }, { label: 'Snap to Guides', shortcut: 'Ctrl+Shift+;' },
  { label: 'Snap to Pixels' }, { label: 'Snap to Objects', shortcut: 'Ctrl+Shift+/' }, sep, { label: 'Edit Snapping...', shortcut: 'Ctrl+/' },
];

/** View > Grid: Show Grid marcável (`checkedLabels` em App) e Edit Grid. */
export const GRID_MENU: MenuEntry[] = [{ label: 'Show Grid', shortcut: "Ctrl+'" }, { label: 'Edit Grid...', shortcut: 'Ctrl+Alt+G' }];

/**
 * View > Guides, na ordem do original. Show Guides e Lock Guides são marcáveis (`checkedLabels`
 * em App); Clear Guides só habilita com guias na timeline em edição e não tem atalho. Snap to Guides está em View > Snapping.
 */
export const GUIDES_MENU: MenuEntry[] = [
  { label: 'Show Guides', shortcut: 'Ctrl+;' }, { label: 'Lock Guides', shortcut: 'Ctrl+Alt+;' }, sep,
  { label: 'Edit Guides...', shortcut: 'Ctrl+Alt+Shift+G' }, { label: 'Clear Guides' },
];

/**
 * View > Magnification, na ordem do original. Só Fit in Window recebe a
 * marca (quando o modo está ligado, `checkedLabels` em App); as porcentagens nunca.
 */
export const MAGNIFICATION_MENU: MenuEntry[] = [
  { label: 'Fit in Window' }, sep,
  { label: '25%' }, { label: '50%' }, { label: '100%', shortcut: 'Ctrl+1' }, { label: '200%' }, { label: '400%', shortcut: 'Ctrl+4' }, { label: '800%', shortcut: 'Ctrl+8' }, sep,
  { label: 'Show Frame', shortcut: 'Ctrl+2' }, { label: 'Show All', shortcut: 'Ctrl+3' },
];

/** View > Preview Mode: os cinco modos com a bolinha no atual; o modo é do documento. */
export const PREVIEW_MODE_MENU: MenuEntry[] = PREVIEW_MODE_ITEMS.map((i) => (i.shortcut ? { label: i.label, shortcut: i.shortcut, radio: true as const } : { label: i.label, radio: true as const }));

/**
 * Insert > Timeline, na ordem do original: Layer e Layer Folder agem (a camada ou a pasta nova
 * acima da atual, como os botões da Timeline); Frame (F5), Keyframe e Blank Keyframe agem nos quadros (só o Frame tem atalho aqui; F6 e F7 são do Modify).
 */
export const INSERT_TIMELINE_MENU: MenuEntry[] = [
  { label: 'Layer' }, { label: 'Layer Folder' }, sep,
  { label: 'Frame', shortcut: 'F5' }, { label: 'Keyframe' }, { label: 'Blank Keyframe' },
];

/**
 * Modify > Timeline, na ordem do original: Layer Properties... age (a camada atual) e os três
 * de quadros também, com F6, Shift+F6 e F7; Reverse Frames age e habilita com dois trechos numa camada; Distribute to Layers e Synchronize
 * Symbols agem (Distribute com seleção no palco, Synchronize com dois trechos).
 */
export const MODIFY_TIMELINE_MENU: MenuEntry[] = [
  { label: 'Distribute to Layers', shortcut: 'Ctrl+Shift+D' }, { label: 'Layer Properties...' }, sep,
  { label: 'Reverse Frames' }, { label: 'Synchronize Symbols' }, sep,
  { label: 'Convert to Keyframes', shortcut: 'F6' }, { label: 'Clear Keyframe', shortcut: 'Shift+F6' }, { label: 'Convert to Blank Keyframes', shortcut: 'F7' },
];

/**
 * Edit > Timeline, na ordem do original: Remove Frames (Shift+F5) e, Cut, Copy, Paste,
 * Clear e Select All Frames agem; a habilitação vem da seleção de células e do clipboard (`frameMenuEnabled`, em App: Paste Frames só com células e
 * quadros copiados) e os quatro de Motion ficam desabilitados (fora do escopo).
 */
export const EDIT_TIMELINE_MENU: MenuEntry[] = [
  { label: 'Remove Frames', shortcut: 'Shift+F5' }, sep,
  { label: 'Cut Frames', shortcut: 'Ctrl+Alt+X' }, { label: 'Copy Frames', shortcut: 'Ctrl+Alt+C' }, { label: 'Paste Frames', shortcut: 'Ctrl+Alt+V' },
  { label: 'Clear Frames', shortcut: 'Alt+Backspace' }, { label: 'Select All Frames', shortcut: 'Ctrl+Alt+A' }, sep,
  off('Copy Motion'), off('Copy Motion as ActionScript 3.0...'), off('Paste Motion'), off('Paste Motion Special...'),
];

/** O rótulo do menu de cada comando do Combine Objects. */
export const COMBINE_LABELS: Record<CombineCommand, string> = { union: 'Union', intersect: 'Intersect', punch: 'Punch', crop: 'Crop' };

/** Window > Toolbars: Main, Controller e Edit Bar, sem atalho; a marca (`checkedLabels` em App) é a barra visível. */
export const TOOLBARS_MENU: MenuEntry[] = TOOLBAR_MENU_ITEMS.map((i) => ({ label: i.label }));

export const MENUS: Menu[] = [
  {
    label: 'File',
    items: [
      { label: 'New...', shortcut: 'Ctrl+N' }, { label: 'Open...', shortcut: 'Ctrl+O' },
      { label: 'Open Recent', submenu: true }, sep,
      { label: 'Close', shortcut: 'Ctrl+W' }, { label: 'Close All', shortcut: 'Ctrl+Alt+W' }, sep,
      { label: 'Save', shortcut: 'Ctrl+S' },
      { label: 'Save As...', shortcut: 'Ctrl+Shift+S' },
      { label: 'Save All' }, { label: 'Revert' }, sep,
      { label: 'Import', submenu: IMPORT_MENU }, { label: 'Export', submenu: EXPORT_MENU }, sep,
      { label: 'Publish Settings...', shortcut: 'Ctrl+Shift+F12' }, { label: 'Publish Preview', submenu: true }, // os itens vêm de publishPreviewMenu (AppBar)
      { label: 'Publish', shortcut: 'Shift+F12' }, sep,
      off('ActionScript Settings...'), { label: 'File Info...' }, sep,
      { label: 'Page Setup...' }, { label: 'Print...', shortcut: 'Ctrl+P' }, sep,
      { label: 'Exit', shortcut: 'Ctrl+Q' },
    ],
  },
  {
    label: 'Edit',
    items: [
      { label: 'Undo', shortcut: 'Ctrl+Z' }, { label: 'Redo', shortcut: 'Ctrl+Y' }, sep,
      { label: 'Cut', shortcut: 'Ctrl+X' }, { label: 'Copy', shortcut: 'Ctrl+C' },
      { label: 'Paste in Center', shortcut: 'Ctrl+V' }, { label: 'Paste in Place', shortcut: 'Ctrl+Shift+V' },
      { label: 'Paste Special...' }, { label: 'Clear', shortcut: 'Backspace' }, sep,
      { label: 'Duplicate', shortcut: 'Ctrl+D' }, { label: 'Select All', shortcut: 'Ctrl+A' },
      { label: 'Deselect All', shortcut: 'Ctrl+Shift+A' }, sep,
      { label: 'Find and Replace', shortcut: 'Ctrl+F' }, { label: 'Find Next', shortcut: 'F3' }, sep,
      { label: 'Timeline', submenu: EDIT_TIMELINE_MENU }, sep,
      // Edit Selected, Edit in Place e Edit All agem (sem atalho como no original); a habilitação vem do App (editMenuState). Edit Symbols é.
      { label: 'Edit Symbols', shortcut: 'Ctrl+E' }, { label: 'Edit Selected' }, { label: 'Edit in Place' },
      { label: 'Edit All' }, sep,
      { label: 'Preferences...', shortcut: 'Ctrl+U' }, { label: 'Customize Tools Panel...' },
      { label: 'Font Mapping...' },
      { label: 'Keyboard Shortcuts...' },
    ],
  },
  {
    label: 'View',
    items: [
      { label: 'Go to', submenu: true }, sep,
      { label: 'Zoom In', shortcut: 'Ctrl+=' }, { label: 'Zoom Out', shortcut: 'Ctrl+-' },
      { label: 'Magnification', submenu: MAGNIFICATION_MENU }, sep,
      { label: 'Preview Mode', submenu: PREVIEW_MODE_MENU }, { label: 'Pasteboard', shortcut: 'Ctrl+Shift+W' }, sep,
      { label: 'Rulers', shortcut: 'Ctrl+Alt+Shift+R' }, { label: 'Grid', submenu: GRID_MENU },
      { label: 'Guides', submenu: GUIDES_MENU }, { label: 'Snapping', submenu: SNAPPING_MENU }, sep,
      { label: 'Hide Edges', shortcut: 'Ctrl+H' }, { label: 'Show Shape Hints', shortcut: 'Ctrl+Alt+H' },
    ],
  },
  {
    label: 'Insert',
    items: [
      { label: 'New Symbol...', shortcut: 'Ctrl+F8' }, sep,
      // Remove Tween só aparece com tween num trecho tocado, no lugar do Motion Tween que o Flush tirou (o App o esconde por hiddenLabels).
      { label: 'Remove Tween' }, { label: 'Shape Tween' }, { label: 'Classic Tween' }, sep,
      { label: 'Timeline', submenu: INSERT_TIMELINE_MENU }, { label: 'Scene', command: 'Insert Scene' },
    ],
  },
  {
    label: 'Modify',
    items: [
      { label: 'Document...', shortcut: 'Ctrl+J' }, sep,
      { label: 'Convert to Symbol...', shortcut: 'F8' }, { label: 'Break Apart', shortcut: 'Ctrl+B' }, sep,
      { label: 'Symbol', submenu: SYMBOL_MENU }, { label: 'Shape', submenu: SHAPE_MENU },
      { label: 'Combine Objects', submenu: COMBINE_MENU }, { label: 'Timeline', submenu: MODIFY_TIMELINE_MENU }, sep,
      { label: 'Transform', submenu: TRANSFORM_MENU }, { label: 'Arrange', submenu: ARRANGE_MENU }, { label: 'Align', submenu: ALIGN_MENU }, sep,
      { label: 'Group', shortcut: 'Ctrl+G' }, { label: 'Ungroup', shortcut: 'Ctrl+Shift+G' },
    ],
  },
  {
    label: 'Text',
    items: TEXT_MENU,
  },
  {
    label: 'Control',
    items: CONTROL_MENU,
  },
  {
    label: 'Window',
    items: [
      { label: 'Duplicate Window', shortcut: 'Ctrl+Alt+K' }, sep,
      { label: 'Toolbars', submenu: TOOLBARS_MENU }, { label: 'Timeline', shortcut: 'Ctrl+Alt+T' },
      { label: 'Tools', shortcut: 'Ctrl+F2' }, { label: 'Properties', shortcut: 'Ctrl+F3' },
      { label: 'Library', shortcut: 'Ctrl+L' }, sep,
      off('Actions', 'F9'), { label: 'Align', shortcut: 'Ctrl+K' }, { label: 'Color', shortcut: 'Shift+F9' },
      { label: 'Info', shortcut: 'Ctrl+I' }, { label: 'Swatches', shortcut: 'Ctrl+F9' },
      { label: 'Transform', shortcut: 'Ctrl+T' }, sep,
      { label: 'Other Panels', submenu: OTHER_PANELS_MENU }, sep,
      { label: 'Workspace', submenu: true }, { label: 'Hide Panels', shortcut: 'F4' },
    ],
  },
  {
    label: 'Help',
    items: [{ label: `${APP_NAME} Help`, shortcut: 'F1' }, sep, { label: 'Associate .flu Files...' }, { label: 'Updates...' }, sep, { label: `About ${APP_NAME}` }],
  },
];

/**
 * Menu do painel Library. Habilitar cada item que age numa seleção vem de libraryCommands (* LIBRARY_MENU_COMMANDS: Select Unused Items também); Component Definition, Shared Library Properties e o resto ficam visíveis e inertes; Edit with, Edit with Soundbooth e Update ficam desabilitados, como no original com símbolos; Play toca o som selecionado e vira Stop enquanto soa.
 */
export const LIBRARY_PANEL_MENU: MenuEntry[] = [
  { label: 'New Symbol...' }, { label: 'New Folder' }, { label: 'New Font...' }, { label: 'New Video...' }, sep,
  { label: 'Rename' }, { label: 'Delete' }, { label: 'Duplicate' }, { label: 'Move to...' }, sep,
  { label: 'Edit' }, off('Edit with...'), off('Edit with Soundbooth'), { label: 'Play' }, off('Update...'), sep,
  { label: 'Properties...' }, { label: 'Component Definition...' }, { label: 'Shared Library Properties...' }, sep,
  { label: 'Select Unused Items' }, sep,
  { label: 'Expand Folder' }, { label: 'Collapse Folder' }, { label: 'Expand All Folders' }, { label: 'Collapse All Folders' }, sep,
  { label: 'Help' }, sep,
  { label: 'Close' }, { label: 'Close Group' },
];

/** Menu do botão direito numa linha da Library. Cut, Copy e Paste agem. */
export const LIBRARY_ITEM_MENU: MenuEntry[] = [
  { label: 'Cut' }, { label: 'Copy' }, { label: 'Paste' }, sep,
  { label: 'Rename' }, { label: 'Delete' }, { label: 'Duplicate' }, { label: 'Move to...' }, sep,
  { label: 'Edit' }, off('Edit with...'), { label: 'Play' }, off('Update...'), sep,
  { label: 'Properties...' }, off('Component Definition...'), off('Convert to Compiled Clip'), off('Export SWF...'), off('Export SWC File...'),
];

/**
 * O menu do botão direito no vazio da lista: Cut, Copy e Paste, e os itens do menu do
 * painel até Collapse All Folders, com Keep Use Counts Updated e Update Use Counts Now (desabilitados) logo depois de Select Unused Items; sem Help,
 * Close e Close Group.
 */
export const LIBRARY_EMPTY_MENU: MenuEntry[] = [
  { label: 'Cut' }, { label: 'Copy' }, { label: 'Paste' }, sep,
  { label: 'New Symbol...' }, { label: 'New Folder' }, { label: 'New Font...' }, { label: 'New Video...' }, sep,
  off('Rename'), off('Delete'), off('Duplicate...'), off('Move to...'), sep,
  off('Edit'), off('Edit with...'), off('Edit with Soundbooth'), off('Play'), off('Update...'), sep,
  off('Properties...'), off('Component Definition...'), { label: 'Shared Library Properties...' }, sep,
  { label: 'Select Unused Items' }, off('Keep Use Counts Updated'), off('Update Use Counts Now'), sep,
  { label: 'Expand Folder' }, { label: 'Collapse Folder' }, { label: 'Expand All Folders' }, { label: 'Collapse All Folders' },
];

/** Os itens que a Library externa (só leitura) deixa ligados além de Expand All e Collapse All (external-panel-menu). */
export const LIBRARY_ALWAYS_ON: readonly string[] = ['Help', 'Close', 'Close Group'];

/** O rótulo de cada item dos dois menus da Library que age numa seleção → o comando de libraryCommands que o habilita. */
export const LIBRARY_MENU_COMMANDS: Readonly<Record<string, LibraryCommand>> = {
  Cut: 'cut',
  Copy: 'copy',
  Paste: 'paste',
  'Select Unused Items': 'selectUnused',
  'New Folder': 'newFolder',
  Rename: 'rename',
  Delete: 'delete',
  Duplicate: 'duplicate',
  'Move to...': 'moveTo',
  Edit: 'edit',
  Play: 'play',
  Stop: 'play',
  'Properties...': 'properties',
  'Expand Folder': 'expandFolder',
  'Collapse Folder': 'collapseFolder',
  'Expand All Folders': 'expandAll',
  'Collapse All Folders': 'collapseAll',
};

/** Com o preview tocando, o item Play dos menus da Library se chama Stop. */
export const libraryMenuPlaying = (entries: readonly MenuEntry[], playing: boolean): MenuEntry[] =>
  entries.map((e) => (playing && e !== 'separator' && e.label === 'Play' && !e.disabled ? { ...e, label: 'Stop' } : e));

/**
 * Menu do botão na ponta direita da faixa de abas de cada painel: os itens do
 * painel, Help, Close e Close Group. Os itens próprios ficam visíveis e inertes (Close e Close Group agem, no PanelGroup); o da Library
 * continua sendo LIBRARY_PANEL_MENU. Color marca o modo RGB ou HSB e cinza com "sem cor": as marcas vêm de colorMenuMarks, o PanelBody do Color traz o menu pronto.
 */
const helpAndClose: MenuEntry[] = [{ label: 'Help' }, sep, { label: 'Close' }, { label: 'Close Group' }];
export const PANEL_MENUS: Readonly<Record<'swatches' | 'color' | 'align' | 'transform' | 'info' | 'properties' | 'timeline', MenuEntry[]>> = {
  swatches: [
    { label: 'Duplicate Swatch' }, { label: 'Delete Swatch' }, sep,
    { label: 'Add Colors...' }, { label: 'Replace Colors...' }, { label: 'Load Default Colors' }, sep,
    { label: 'Save Colors...' }, { label: 'Save as Default' }, sep,
    { label: 'Clear Colors' }, sep, { label: 'Web 216' }, sep, { label: 'Sort by Color' }, sep, ...helpAndClose,
  ],
  color: [{ label: 'RGB' }, { label: 'HSB' }, sep, { label: 'Add Swatch' }, sep, ...helpAndClose],
  align: helpAndClose,
  transform: helpAndClose,
  info: helpAndClose,
  properties: helpAndClose,
  timeline: [
    { label: 'Tiny' }, { label: 'Small' }, { label: 'Normal' }, { label: 'Medium' }, { label: 'Large' }, { label: 'Preview' }, { label: 'Preview in Context' }, sep,
    { label: 'Short' }, sep, { label: 'Tinted Frames' }, sep, ...helpAndClose,
  ],
};

/** Os rótulos fixos do submenu Window > Workspace e da lista do botão (os de fábrica na ordem do original); os do usuário e o Reset vêm do core (workspaceMenu). */
export const WORKSPACE_MENU_LABELS = {
  factory: ['Animator', 'Classic', 'Debug', 'Designer', 'Developer', 'Essentials'],
  new: 'New Workspace...',
  manage: 'Manage Workspaces...',
} as const;

/** O rótulo de cada item do Window que mostra ou esconde um painel → o painel; Hide Panels e History têm comandos próprios. */
export const WINDOW_PANEL_LABELS: Readonly<Record<string, WindowPanelId>> = Object.fromEntries(
  PANEL_SHORTCUTS.filter((p): p is typeof p & { panel: WindowPanelId } => p.panel !== 'hidePanels').map((p) => [p.label, p.panel]),
);

/** O menu do botão da faixa de abas de um painel fixo, num lugar só: o da Library, o de PANEL_MENUS, ou só Help, Close e Close Group (os fora do escopo, o Tools, o History, a Scene e o Find and Replace). */
export function panelMenuOf(panel: FixedPanelId): MenuEntry[] {
  if (panel === 'library') return LIBRARY_PANEL_MENU;
  return panel in PANEL_MENUS ? PANEL_MENUS[panel as keyof typeof PANEL_MENUS] : helpAndClose;
}

/**
 * O menu Insert de um documento de telas: sem Scene, um separador, Screen e Nested Screen.
 * Os dois comandos inserem uma tela depois da atual e como última filha dela; ficam cinza no formulário (screensMenuState). Sem telas, o menu é o de sempre.
 */
export function screensMenus(menus: readonly Menu[], screens: boolean): readonly Menu[] {
  if (!screens) return menus;
  return menus.map((m) =>
    m.label !== 'Insert'
      ? m
      : { ...m, items: [...m.items.filter((i) => i === 'separator' || i.command !== 'Insert Scene'), sep, { label: 'Screen', command: 'Insert Screen' }, { label: 'Nested Screen', command: 'Insert Nested Screen' }] },
  );
}
