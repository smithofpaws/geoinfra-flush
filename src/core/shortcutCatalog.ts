// Catálogo dos comandos que a janela Edit > Keyboard Shortcuts lista: o caminho de cada um na árvore,
// a ação, as teclas de fábrica e a frase da Description. Dado puro; a regra (teclas, conflito, conjuntos) vive em shortcuts.ts.
// As frases são nossas, escritas do zero (clean-room): nunca o texto do original.

import { ALL_TOOLS, OBJECT_DRAWING_KEY, type ToolId } from './tools';
import type { GoToCommand } from './scenes';
import type { PublishPreviewItem } from './publishPreview';
import { APP_NAME } from './packaging';

/** Os sete grupos da lista Commands, na ordem do original. */
export type ShortcutGroupId =
  | 'actionsPanel' | 'debugMovie' | 'drawingMenu' | 'scriptEdit' | 'testMovieMenu' | 'toolsPanel' | 'workspaceAccessibility';

/**
 * Actions Panel, Debug Movie e Script Edit ficam desabilitados (ActionScript, fora do escopo); Workspace Accessibility também: o Flush não tem os cinco
 *
 */
export const SHORTCUT_GROUPS: readonly { readonly id: ShortcutGroupId; readonly label: string; readonly enabled: boolean }[] = [
  { id: 'actionsPanel', label: 'Actions Panel Commands', enabled: false },
  { id: 'debugMovie', label: 'Debug Movie Commands', enabled: false },
  { id: 'drawingMenu', label: 'Drawing Menu Commands', enabled: true },
  { id: 'scriptEdit', label: 'Script Edit Commands', enabled: false },
  { id: 'testMovieMenu', label: 'Test Movie Menu Commands', enabled: true },
  { id: 'toolsPanel', label: 'Tools Panel', enabled: true },
  { id: 'workspaceAccessibility', label: 'Workspace Accessibility Commands', enabled: false },
];

/** Escopo de conflito e de teclado: a janela principal (Drawing + Tools) ou a janela do Test Movie. */
export type ShortcutScope = 'main' | 'testMovie';

/** O que a tecla faz no App (ou na janela do filme). */
export type ShortcutAction =
  | { readonly kind: 'menu'; readonly label: string }
  | { readonly kind: 'goTo'; readonly cmd: GoToCommand }
  | { readonly kind: 'publishPreview'; readonly item: PublishPreviewItem }
  | { readonly kind: 'workspace'; readonly item: 'factory' | 'new' | 'manage'; readonly name?: string }
  | { readonly kind: 'tool'; readonly tool: ToolId }
  | { readonly kind: 'objectDrawing' }
  | { readonly kind: 'testMovie'; readonly item: 'close' | 'zoomIn' | 'zoomOut' | 'magnification' | 'quality' | 'play' | 'rewind' | 'loop' | 'stepForward' | 'stepBackward' }
  | { readonly kind: 'inert' };

export interface ShortcutCommand {
  /** Estável e único: o caminho com " > " para menus ("Modify > Group", "Test Movie > Control > Play"), "tool:<ToolId>" para ferramentas, "tool:objectDrawing", "tool:globalTransform". */
  readonly id: string;
  readonly group: ShortcutGroupId;
  /** Caminho na árvore (o último é o nome mostrado). */
  readonly path: readonly string[];
  readonly action: ShortcutAction;
  /** Teclas de fábrica do Flush, na ordem do original (a 1ª é a do menu). */
  readonly factory: readonly string[];
  /** Frase nossa para a Description, em inglês, terminada em ponto. */
  readonly description: string;
  /** Espelha um item `off()` do MENUS (desabilitado para sempre): a tecla não faz nada. */
  readonly disabled?: true;
}

const SEP = ' > ';

interface MenuOpts {
  /** O rótulo que o App recebe (runCommand), quando não é o último nome do caminho. */
  readonly label?: string;
  readonly action?: ShortcutAction;
  readonly off?: true;
}

function row(group: ShortcutGroupId, idPrefix: string, path: string, factory: readonly string[], description: string, opts: MenuOpts = {}): ShortcutCommand {
  const parts = path.split(SEP);
  const action: ShortcutAction = opts.action ?? { kind: 'menu', label: opts.label ?? parts[parts.length - 1]! };
  const base = { id: idPrefix + path, group, path: parts, action, factory, description };
  return opts.off ? { ...base, disabled: true } : base;
}

const d = (path: string, factory: readonly string[], description: string, opts?: MenuOpts) => row('drawingMenu', '', path, factory, description, opts);
const tm = (path: string, factory: readonly string[], description: string, item: Extract<ShortcutAction, { kind: 'testMovie' }>['item']) =>
  row('testMovieMenu', 'Test Movie > ', path, factory, description, { action: { kind: 'testMovie', item } });
const none: readonly string[] = [];
const off = true as const;

/** Drawing Menu Commands: a árvore do MENUS (renderer/menus.ts), na mesma ordem, sem o Open Recent confere. */
const DRAWING: readonly ShortcutCommand[] = [
  d('File > New...', ['Ctrl+N'], 'Creates a new document.'),
  d('File > Open...', ['Ctrl+O'], 'Opens an existing document from disk.'),
  d('File > Close', ['Ctrl+W'], 'Closes the current document.'),
  d('File > Close All', ['Ctrl+Alt+W'], 'Closes every open document.'),
  d('File > Save', ['Ctrl+S'], 'Saves the current document.'),
  d('File > Save As...', ['Ctrl+Shift+S'], 'Saves the current document under a new name.'),
  d('File > Save All', none, 'Saves every open document.'),
  d('File > Revert', none, 'Reloads the last saved version of the document.'),
  d('File > Import > Import to Stage...', ['Ctrl+R'], 'Imports a file and places it on the Stage.'),
  d('File > Import > Import to Library...', none, 'Imports a file into the Library only.'),
  d('File > Import > Open External Library...', ['Ctrl+Shift+O'], 'Opens the Library of another document without opening the document.'),
  d('File > Import > Import Video...', none, 'Video import, not available in this program.', { off }),
  // Desvio pedido pelo usuário: no original o Export Image não tem atalho.
  d('File > Export > Export Image...', ['Ctrl+Alt+Shift+E'], 'Exports the current frame as an image file.'),
  d('File > Export > Export Movie...', ['Ctrl+Alt+Shift+S'], 'Exports the animation as a movie or an image sequence.'),
  // Extensão do Flush (o original não tem), sem tecla.
  d('File > Export > Export HTML Canvas...', none, 'Exports the animation as a single web page that plays on a canvas.'),
  d('File > Publish Settings...', ['Ctrl+Shift+F12'], 'Opens the settings that decide which files Publish writes.'),
  d('File > Publish Preview > Default - (HTML)', ['F12', 'Ctrl+F12'], 'Publishes and previews the default format.', { action: { kind: 'publishPreview', item: 'default' } }),
  d('File > Publish Preview > Flush', none, 'Publishes and previews the movie file.', { action: { kind: 'publishPreview', item: 'swf' } }),
  d('File > Publish Preview > HTML', none, 'Publishes and previews the web page.', { action: { kind: 'publishPreview', item: 'html' } }),
  d('File > Publish Preview > GIF', none, 'Previews the animated GIF.', { action: { kind: 'publishPreview', item: 'gif' } }),
  d('File > Publish Preview > JPEG', none, 'Previews the JPEG image.', { action: { kind: 'publishPreview', item: 'jpeg' } }),
  d('File > Publish Preview > PNG', none, 'Previews the PNG image.', { action: { kind: 'publishPreview', item: 'png' } }),
  d('File > Publish Preview > Projector', none, 'Previews the stand-alone player.', { action: { kind: 'publishPreview', item: 'projector' } }),
  d('File > Publish', ['Shift+F12'], 'Writes the files chosen in Publish Settings.'),
  d('File > ActionScript Settings...', none, 'Script settings, not available in this program.', { off }),
  d('File > File Info...', none, 'Opens the title, author and description stored in the file.'),
  d('File > Page Setup...', none, 'Chooses the paper and the margins for printing.'),
  d('File > Print...', ['Ctrl+P'], 'Prints the frames of the document.'),
  d('File > Exit', ['Ctrl+Q'], 'Closes the program, asking about unsaved documents.'),
  d('Edit > Undo', ['Ctrl+Z'], 'Takes back the last step.'),
  d('Edit > Redo', ['Ctrl+Y'], 'Brings back the step that was taken back.'),
  d('Edit > Cut', ['Ctrl+X'], 'Moves the selection to the clipboard.'),
  d('Edit > Copy', ['Ctrl+C'], 'Copies the selection to the clipboard.'),
  d('Edit > Paste in Center', ['Ctrl+V'], 'Pastes the clipboard in the center of the view.'),
  d('Edit > Paste in Place', ['Ctrl+Shift+V'], 'Pastes the clipboard at the position it was copied from.'),
  d('Edit > Paste Special...', none, 'Chooses how the clipboard content is pasted.'),
  d('Edit > Clear', ['Backspace', 'Clear', 'Delete'], 'Deletes the selection without using the clipboard.'),
  d('Edit > Duplicate', ['Ctrl+D'], 'Makes a copy of the selection, offset from the original.'),
  d('Edit > Select All', ['Ctrl+A'], 'Selects everything on the Stage.'),
  d('Edit > Deselect All', ['Ctrl+Shift+A'], 'Clears the selection.'),
  d('Edit > Find and Replace', ['Ctrl+F'], 'Shows or hides the Find and Replace panel.'),
  d('Edit > Find Next', ['F3'], 'Goes on to the next match of the last search.'),
  d('Edit > Timeline > Remove Frames', ['Shift+F5'], 'Deletes the selected frames and closes the gap.'),
  d('Edit > Timeline > Cut Frames', ['Ctrl+Alt+X'], 'Moves the selected frames to the frame clipboard.'),
  d('Edit > Timeline > Copy Frames', ['Ctrl+Alt+C'], 'Copies the selected frames to the frame clipboard.'),
  d('Edit > Timeline > Paste Frames', ['Ctrl+Alt+V'], 'Pastes the copied frames at the selected frame.'),
  d('Edit > Timeline > Clear Frames', ['Alt+Backspace'], 'Empties the selected frames and keeps their length.'),
  d('Edit > Timeline > Select All Frames', ['Ctrl+Alt+A'], 'Selects every frame of the Timeline.'),
  d('Edit > Timeline > Copy Motion', none, 'Motion copying, not available in this program.', { off }),
  d('Edit > Timeline > Copy Motion as ActionScript 3.0...', none, 'Motion copying, not available in this program.', { off }),
  d('Edit > Timeline > Paste Motion', none, 'Motion pasting, not available in this program.', { off }),
  d('Edit > Timeline > Paste Motion Special...', none, 'Motion pasting, not available in this program.', { off }),
  d('Edit > Edit Symbols', ['Ctrl+E'], 'Opens the selected symbol for editing.'),
  d('Edit > Edit Selected', none, 'Edits the selected symbol in a window of its own.'),
  d('Edit > Edit in Place', none, 'Edits the selected symbol where it sits on the Stage.'),
  d('Edit > Edit All', none, 'Goes back to the scene.'),
  d('Edit > Preferences...', ['Ctrl+U'], 'Opens the program preferences.'),
  d('Edit > Customize Tools Panel...', none, 'Chooses which tools each place of the Tools panel holds.'),
  d('Edit > Font Mapping...', none, 'Shows the fonts that are not installed and the fonts that replace them.'),
  d('Edit > Keyboard Shortcuts...', none, 'Opens this dialog.'),
  d('View > Go to > First', ['Home'], 'Goes to the first scene.', { action: { kind: 'goTo', cmd: 'first' } }),
  d('View > Go to > Previous', ['Page Up'], 'Goes to the scene before the current one.', { action: { kind: 'goTo', cmd: 'previous' } }),
  d('View > Go to > Next', ['Page Down'], 'Goes to the scene after the current one.', { action: { kind: 'goTo', cmd: 'next' } }),
  d('View > Go to > Last', ['End'], 'Goes to the last scene.', { action: { kind: 'goTo', cmd: 'last' } }),
  d('View > Zoom In', ['Ctrl+='], 'Enlarges the view.'),
  d('View > Zoom Out', ['Ctrl+-'], 'Reduces the view.'),
  d('View > Magnification > Fit in Window', none, 'Keeps the Stage fitted to the view.'),
  d('View > Magnification > 25%', none, 'Shows the Stage at 25%.'),
  d('View > Magnification > 50%', none, 'Shows the Stage at 50%.'),
  d('View > Magnification > 100%', ['Ctrl+1'], 'Shows the Stage at its real size.'),
  d('View > Magnification > 200%', none, 'Shows the Stage at 200%.'),
  d('View > Magnification > 400%', ['Ctrl+4'], 'Shows the Stage at 400%.'),
  d('View > Magnification > 800%', ['Ctrl+8'], 'Shows the Stage at 800%.'),
  d('View > Magnification > Show Frame', ['Ctrl+2'], 'Fits the whole Stage in the view.'),
  d('View > Magnification > Show All', ['Ctrl+3'], 'Fits all the content, inside and outside the Stage, in the view.'),
  d('View > Preview Mode > Outlines', ['Ctrl+Alt+Shift+O'], 'Shows only the outlines of the shapes.'),
  d('View > Preview Mode > Fast', ['Ctrl+Alt+Shift+F'], 'Draws without smoothing, for speed.'),
  d('View > Preview Mode > Anti-Alias', ['Ctrl+Alt+Shift+A'], 'Smooths the edges of shapes.'),
  d('View > Preview Mode > Anti-Alias Text', ['Ctrl+Alt+Shift+T'], 'Smooths the edges of shapes and text.'),
  d('View > Preview Mode > Full', none, 'Draws everything with full quality.'),
  d('View > Pasteboard', ['Ctrl+Shift+W'], 'Shows or hides the work area around the Stage.'),
  d('View > Rulers', ['Ctrl+Alt+Shift+R'], 'Shows or hides the rulers.'),
  d('View > Grid > Show Grid', ["Ctrl+'"], 'Shows or hides the grid.'),
  d('View > Grid > Edit Grid...', ['Ctrl+Alt+G'], 'Opens the grid settings.'),
  d('View > Guides > Show Guides', ['Ctrl+;'], 'Shows or hides the guides.'),
  d('View > Guides > Lock Guides', ['Ctrl+Alt+;'], 'Locks the guides so they cannot be dragged.'),
  d('View > Guides > Edit Guides...', ['Ctrl+Alt+Shift+G'], 'Opens the guide settings.'),
  d('View > Guides > Clear Guides', none, 'Removes the guides of the current timeline.'),
  d('View > Snapping > Snap Align', none, 'Turns on the alignment lines that appear while dragging.'),
  d('View > Snapping > Snap to Grid', ["Ctrl+Shift+'"], 'Makes drawing and moving stick to the grid.'),
  d('View > Snapping > Snap to Guides', ['Ctrl+Shift+;'], 'Makes drawing and moving stick to the guides.'),
  d('View > Snapping > Snap to Pixels', none, 'Makes drawing and moving stick to whole pixels.'),
  d('View > Snapping > Snap to Objects', ['Ctrl+Shift+/'], 'Makes drawing and moving stick to other objects.'),
  d('View > Snapping > Edit Snapping...', ['Ctrl+/'], 'Opens the snapping settings.'),
  d('View > Hide Edges', ['Ctrl+H'], 'Hides the selection pattern so the real colors show.'),
  d('View > Show Shape Hints', ['Ctrl+Alt+H'], 'Shows or hides the shape hints of a shape tween.'),
  d('Insert > New Symbol...', ['Ctrl+F8'], 'Creates an empty symbol and opens it for editing.'),
  d('Insert > Remove Tween', none, 'Takes the tween off the selected span.'),
  d('Insert > Shape Tween', none, 'Creates a shape tween in the selected span.'),
  d('Insert > Classic Tween', none, 'Creates a classic tween in the selected span.'),
  d('Insert > Timeline > Layer', none, 'Adds a layer above the current one.'),
  d('Insert > Timeline > Layer Folder', none, 'Adds a layer folder above the current layer.'),
  d('Insert > Timeline > Frame', ['F5'], 'Adds a frame that extends the current span.'),
  d('Insert > Timeline > Keyframe', none, 'Adds a keyframe that copies the current content.'),
  d('Insert > Timeline > Blank Keyframe', none, 'Adds an empty keyframe.'),
  d('Insert > Scene', none, 'Adds a scene after the current one.', { label: 'Insert Scene' }),
  d('Modify > Document...', ['Ctrl+J'], 'Opens the size, color and speed settings of the document.'),
  d('Modify > Convert to Symbol...', ['F8'], 'Turns the selection into a symbol of the Library.'),
  d('Modify > Break Apart', ['Ctrl+B'], 'Breaks a group, an instance or a bitmap into its pieces.'),
  d('Modify > Symbol > Swap Symbol...', none, 'Replaces the symbol an instance shows.'),
  d('Modify > Symbol > Duplicate Symbol...', none, 'Makes a copy of the symbol and points the instance to it.'),
  d('Modify > Shape > Advanced Smooth...', ['Ctrl+Alt+Shift+M'], 'Opens the settings to smooth the curves of a shape.'),
  d('Modify > Shape > Advanced Straighten...', ['Ctrl+Alt+Shift+N'], 'Opens the settings to straighten the curves of a shape.'),
  d('Modify > Shape > Optimize...', ['Ctrl+Alt+Shift+C'], 'Reduces the number of curves of a shape.'),
  d('Modify > Shape > Convert Lines to Fills', none, 'Turns the strokes of the selection into filled shapes.'),
  d('Modify > Shape > Expand Fill...', none, 'Grows or shrinks the filled areas of the selection.'),
  d('Modify > Shape > Soften Fill Edges...', none, 'Blurs the edge of a filled shape in steps.'),
  d('Modify > Shape > Add Shape Hint', ['Ctrl+Shift+H'], 'Adds a shape hint to the start keyframe of a shape tween.'),
  d('Modify > Shape > Remove All Hints', none, 'Removes every shape hint of the tween.'),
  d('Modify > Combine Objects > Delete Envelope', none, 'Removes the envelope from a Drawing Object.'),
  d('Modify > Combine Objects > Union', none, 'Merges Drawing Objects into one.'),
  d('Modify > Combine Objects > Intersect', none, 'Keeps only the area where Drawing Objects overlap.'),
  d('Modify > Combine Objects > Punch', none, 'Cuts the top Drawing Object out of the ones below it.'),
  d('Modify > Combine Objects > Crop', none, 'Crops the lower Drawing Objects to the shape of the top one.'),
  d('Modify > Timeline > Distribute to Layers', ['Ctrl+Shift+D'], 'Moves each selected object to a layer of its own.'),
  d('Modify > Timeline > Layer Properties...', none, 'Opens the settings of the current layer.'),
  d('Modify > Timeline > Reverse Frames', none, 'Reverses the order of the frames of a span.'),
  d('Modify > Timeline > Synchronize Symbols', none, 'Makes the first frame of the symbols in a span match.'),
  d('Modify > Timeline > Convert to Keyframes', ['F6'], 'Turns the selected frames into keyframes.'),
  d('Modify > Timeline > Clear Keyframe', ['Shift+F6'], 'Turns a keyframe into a regular frame.'),
  d('Modify > Timeline > Convert to Blank Keyframes', ['F7'], 'Turns the selected frames into empty keyframes.'),
  d('Modify > Transform > Free Transform', none, 'Chooses the Free Transform tool.'),
  d('Modify > Transform > Distort', none, 'Chooses the Free Transform tool in the distort mode.'),
  d('Modify > Transform > Envelope', none, 'Chooses the Free Transform tool in the envelope mode.'),
  d('Modify > Transform > Scale', none, 'Chooses the Free Transform tool in the scale mode.'),
  d('Modify > Transform > Rotate and Skew', none, 'Chooses the Free Transform tool in the rotate and skew mode.'),
  d('Modify > Transform > Scale and Rotate...', ['Ctrl+Alt+S'], 'Scales and rotates the selection by typed values.'),
  d('Modify > Transform > Rotate 90° CW', ['Ctrl+Shift+9'], 'Turns the selection a quarter turn clockwise.'),
  d('Modify > Transform > Rotate 90° CCW', ['Ctrl+Shift+7'], 'Turns the selection a quarter turn counterclockwise.'),
  d('Modify > Transform > Flip Vertical', none, 'Mirrors the selection top to bottom.'),
  d('Modify > Transform > Flip Horizontal', none, 'Mirrors the selection left to right.'),
  d('Modify > Transform > Remove Transform', ['Ctrl+Shift+Z'], 'Undoes the scaling, rotation and skew of the selection.'),
  d('Modify > Arrange > Bring to Front', ['Ctrl+Shift+Up'], 'Moves the selection above everything else in its layer.'),
  d('Modify > Arrange > Bring Forward', ['Ctrl+Up'], 'Moves the selection one step up.'),
  d('Modify > Arrange > Send Backward', ['Ctrl+Down'], 'Moves the selection one step down.'),
  d('Modify > Arrange > Send to Back', ['Ctrl+Shift+Down'], 'Moves the selection below everything else in its layer.'),
  d('Modify > Arrange > Lock', ['Ctrl+Alt+L'], 'Locks the selected objects so they cannot be selected.'),
  d('Modify > Arrange > Unlock All', ['Ctrl+Alt+Shift+L'], 'Unlocks every locked object.'),
  d('Modify > Align > Left', ['Ctrl+Alt+1'], 'Aligns the selection to the left edge.'),
  d('Modify > Align > Horizontal Center', ['Ctrl+Alt+2'], 'Aligns the selection to the horizontal center.'),
  d('Modify > Align > Right', ['Ctrl+Alt+3'], 'Aligns the selection to the right edge.'),
  d('Modify > Align > Top', ['Ctrl+Alt+4'], 'Aligns the selection to the top edge.'),
  d('Modify > Align > Vertical Center', ['Ctrl+Alt+5'], 'Aligns the selection to the vertical center.'),
  d('Modify > Align > Bottom', ['Ctrl+Alt+6'], 'Aligns the selection to the bottom edge.'),
  d('Modify > Align > Distribute Widths', ['Ctrl+Alt+7'], 'Spaces the horizontal centers of the objects evenly.'),
  d('Modify > Align > Distribute Heights', ['Ctrl+Alt+9'], 'Spaces the vertical centers of the objects evenly.'),
  d('Modify > Align > Make Same Width', ['Ctrl+Alt+Shift+7'], 'Gives the objects the width of the largest one.'),
  d('Modify > Align > Make Same Height', ['Ctrl+Alt+Shift+9'], 'Gives the objects the height of the tallest one.'),
  d('Modify > Align > To Stage', ['Ctrl+Alt+8'], 'Makes the alignment commands use the Stage as the reference.'),
  d('Modify > Group', ['Ctrl+G'], 'Joins the selection into a group.'),
  d('Modify > Ungroup', ['Ctrl+Shift+G'], 'Splits a group back into its objects.'),
  // O menu Text como o original o lista (Font e Size, com as famílias e os tamanhos, não entram na janela). Os rótulos de runCommand são os `command` de menus.ts.
  d('Text > Style > Bold', ['Ctrl+Shift+B'], 'Makes the selected text bold.'),
  d('Text > Style > Italic', ['Ctrl+Shift+I'], 'Makes the selected text italic.'),
  d('Text > Style > Faux Bold', none, 'Synthetic bold, not available in this menu.', { off }),
  d('Text > Style > Faux Italic', none, 'Synthetic italic, not available in this menu.', { off }),
  d('Text > Style > Subscript', none, 'Lowers the selected static text below the baseline.'),
  d('Text > Style > Superscript', none, 'Raises the selected static text above the baseline.'),
  d('Text > Align > Align Left', ['Ctrl+Shift+L'], 'Aligns the paragraphs to the left.'),
  d('Text > Align > Align Center', ['Ctrl+Shift+C'], 'Centers the paragraphs.'),
  d('Text > Align > Align Right', ['Ctrl+Shift+R'], 'Aligns the paragraphs to the right.'),
  d('Text > Align > Justify', ['Ctrl+Shift+J'], 'Justifies the paragraphs.'),
  d('Text > Letter Spacing > Increase', ['Ctrl+Alt+Right'], 'Adds one pixel of space between the letters.', { label: 'Letter Spacing Increase' }),
  d('Text > Letter Spacing > Decrease', ['Ctrl+Alt+Left'], 'Removes one pixel of space between the letters.', { label: 'Letter Spacing Decrease' }),
  d('Text > Letter Spacing > Reset', ['Ctrl+Alt+Up'], 'Sets the space between the letters back to zero.', { label: 'Letter Spacing Reset' }),
  d('Text > Scrollable', none, 'Makes a dynamic or input text field scroll.', { label: 'Text Scrollable' }),
  d('Text > Check Spelling...', none, 'Checks the spelling of the text in the document.'),
  d('Text > Spelling Setup...', none, 'Opens the spelling settings: what to check, the dictionaries and the checking options.'),
  d('Control > Play', ['Enter'], 'Starts or stops playing the animation.'),
  d('Control > Rewind', ['Shift+,', 'Ctrl+Alt+R'], 'Goes back to the first frame.'),
  d('Control > Go To End', ['Shift+.'], 'Goes to the last frame.'),
  d('Control > Step Forward One Frame', ['.'], 'Moves the playhead one frame ahead.'),
  d('Control > Step Backward One Frame', [','], 'Moves the playhead one frame back.'),
  d('Control > Test Movie', ['Ctrl+Enter'], 'Plays the animation in the player.'),
  d('Control > Test Scene', ['Ctrl+Alt+Enter'], 'Plays only the current scene in the player.'),
  d('Control > Test Movie from Current Slide', none, 'Plays the presentation from the current slide.'),
  d('Control > Delete ASO Files', none, 'Script cache cleaning, not available in this program.', { off }),
  d('Control > Delete ASO Files and Test Movie', none, 'Script cache cleaning, not available in this program.', { off }),
  d('Control > Loop Playback', none, 'Makes the animation start over when it reaches the end.'),
  d('Control > Play All Scenes', none, 'Plays the scenes one after the other.'),
  d('Control > Enable Simple Frame Actions', ['Ctrl+Alt+F'], 'Lets simple frame actions run on the Stage.'),
  d('Control > Enable Simple Buttons', ['Ctrl+Alt+B'], 'Lets buttons react to the mouse on the Stage.'),
  d('Control > Enable Live Preview', none, 'Live preview, not available in this program.', { off }),
  d('Control > Mute Sounds', ['Ctrl+Alt+M'], 'Silences the sounds on the Stage.'),
  d('Window > Duplicate Window', ['Ctrl+Alt+K'], 'Opens another view of the same document.'),
  d('Window > Toolbars > Main', none, 'Shows or hides the Main toolbar.'),
  d('Window > Toolbars > Controller', none, 'Shows or hides the Controller toolbar.'),
  d('Window > Toolbars > Edit Bar', none, 'Shows or hides the Edit Bar.'),
  d('Window > Timeline', ['Ctrl+Alt+T'], 'Shows or hides the Timeline panel.'),
  d('Window > Tools', ['Ctrl+F2'], 'Shows or hides the Tools panel.'),
  d('Window > Properties', ['Ctrl+F3'], 'Shows or hides the Properties panel.'),
  d('Window > Library', ['Ctrl+L', 'F11'], 'Shows or hides the Library panel.'),
  d('Window > Actions', ['F9'], 'Script editor, not available in this program.', { off }),
  d('Window > Align', ['Ctrl+K'], 'Shows or hides the Align panel.'),
  d('Window > Color', ['Shift+F9'], 'Shows or hides the Color panel.'),
  d('Window > Info', ['Ctrl+I'], 'Shows or hides the Info panel.'),
  d('Window > Swatches', ['Ctrl+F9'], 'Shows or hides the Swatches panel.'),
  d('Window > Transform', ['Ctrl+T'], 'Shows or hides the Transform panel.'),
  d('Window > Other Panels > Accessibility', ['Shift+F11'], 'Shows or hides the Accessibility panel.'),
  d('Window > Other Panels > History', ['Ctrl+F10'], 'Shows or hides the History panel.'),
  d('Window > Other Panels > Scene', ['Shift+F2'], 'Shows or hides the Scene panel.'),
  d('Window > Other Panels > Screens', none, 'Shows or hides the Screen Outline (only in a screens document).'),
  d('Window > Other Panels > Strings', ['Ctrl+F11'], 'Shows or hides the Strings panel.'),
  d('Window > Other Panels > Web Services', ['Ctrl+Shift+F10'], 'Shows or hides the Web Services panel.'),
  d('Window > Other Panels > Project', none, 'Shows or hides the Project panel.'),
  d('Window > Workspace > Animator', none, 'Switches to the Animator workspace.', { action: { kind: 'workspace', item: 'factory', name: 'Animator' } }),
  d('Window > Workspace > Classic', none, 'Switches to the Classic workspace.', { action: { kind: 'workspace', item: 'factory', name: 'Classic' } }),
  d('Window > Workspace > Debug', none, 'Switches to the Debug workspace.', { action: { kind: 'workspace', item: 'factory', name: 'Debug' } }),
  d('Window > Workspace > Designer', none, 'Switches to the Designer workspace.', { action: { kind: 'workspace', item: 'factory', name: 'Designer' } }),
  d('Window > Workspace > Developer', none, 'Switches to the Developer workspace.', { action: { kind: 'workspace', item: 'factory', name: 'Developer' } }),
  d('Window > Workspace > Essentials', none, 'Switches to the Essentials workspace.', { action: { kind: 'workspace', item: 'factory', name: 'Essentials' } }),
  d('Window > Workspace > New Workspace...', none, 'Saves the current panel layout as a workspace.', { action: { kind: 'workspace', item: 'new' } }),
  d('Window > Workspace > Manage Workspaces...', none, 'Renames and deletes the saved workspaces.', { action: { kind: 'workspace', item: 'manage' } }),
  d('Window > Hide Panels', ['F4'], 'Hides or brings back every panel.'),
  d(`Help > ${APP_NAME} Help`, ['F1'], 'Opens the help.'),
  d('Help > Associate .flu Files...', none, 'Makes this program open .flu and .nfl files.'),
  d('Help > Updates...', none, 'Checks for a newer version of the program.'),
  d(`Help > About ${APP_NAME}`, none, 'Shows the version of the program.'),
];

/** Test Movie Menu Commands: os menus da janela do Test Movie do Flush, com as teclas de fábrica do original ( liga os que faltam). */
const TEST_MOVIE: readonly ShortcutCommand[] = [
  tm('File > Close', ['Ctrl+W'], 'Closes the player.', 'close'),
  tm('View > Zoom In', ['Ctrl+='], 'Enlarges the movie.', 'zoomIn'),
  tm('View > Zoom Out', ['Ctrl+-'], 'Reduces the movie.', 'zoomOut'),
  tm('View > Magnification > 25%', none, 'Shows the movie at 25%.', 'magnification'),
  tm('View > Magnification > 50%', none, 'Shows the movie at 50%.', 'magnification'),
  tm('View > Magnification > 100%', ['Ctrl+1'], 'Shows the movie at its real size.', 'magnification'),
  tm('View > Magnification > 200%', none, 'Shows the movie at 200%.', 'magnification'),
  tm('View > Magnification > 400%', ['Ctrl+4'], 'Shows the movie at 400%.', 'magnification'),
  tm('View > Magnification > 800%', ['Ctrl+8'], 'Shows the movie at 800%.', 'magnification'),
  tm('View > Magnification > Show Frame', ['Ctrl+2'], 'Fits the whole movie in the view.', 'magnification'),
  tm('View > Magnification > Show All', ['Ctrl+3'], 'Fits all the content in the view.', 'magnification'),
  tm('View > Quality > Low', none, 'Plays the movie without smoothing.', 'quality'),
  tm('View > Quality > Medium', none, 'Plays the movie with some smoothing.', 'quality'),
  tm('View > Quality > High', none, 'Plays the movie with full smoothing.', 'quality'),
  tm('Control > Play', ['Enter'], 'Starts or stops the movie.', 'play'),
  tm('Control > Rewind', ['Shift+,', 'Ctrl+Alt+R'], 'Goes back to the first frame of the movie.', 'rewind'),
  tm('Control > Loop', none, 'Makes the movie start over when it reaches the end.', 'loop'),
  tm('Control > Step Forward One Frame', ['.'], 'Moves the movie one frame ahead.', 'stepForward'),
  tm('Control > Step Backward One Frame', [','], 'Moves the movie one frame back.', 'stepBackward'),
];

/** Tools Panel: os nomes internos da janela, na ordem do original. Nome → ferramenta; Object Drawing e Global Transform à parte. */
const TOOL_NAMES: readonly (readonly [name: string, tool: ToolId | 'objectDrawing' | 'globalTransform', description: string])[] = [
  ['Arrow', 'selection', 'Selects and moves objects, and reshapes lines and fills.'],
  ['Sub Select', 'subselection', 'Selects and edits the anchor points and tangents of a path.'],
  ['Lasso', 'lasso', 'Selects an irregular area of a shape.'],
  ['Line', 'line', 'Draws straight lines.'],
  ['Pen', 'pen', 'Draws paths made of anchor points and curves.'],
  ['Add Anchor Point', 'addAnchor', 'Adds anchor points to a path.'],
  ['Delete Anchor Point', 'deleteAnchor', 'Removes anchor points from a path.'],
  ['Convert Anchor Point', 'convertAnchor', 'Turns corner points into smooth points and back.'],
  ['Text', 'text', 'Creates and edits text fields.'],
  ['Oval', 'oval', 'Draws ovals and circles.'],
  ['Rectangle', 'rectangle', 'Draws rectangles and squares.'],
  ['Oval Primitive', 'ovalPrimitive', 'Draws an oval whose properties stay editable.'],
  ['Rectangle Primitive', 'rectanglePrimitive', 'Draws a rectangle whose properties stay editable.'],
  ['Pencil', 'pencil', 'Draws free-hand lines.'],
  ['Brush', 'brush', 'Paints with strokes of fill.'],
  ['Ink Bottle', 'inkBottle', 'Changes the color and style of strokes.'],
  ['Paint Bucket', 'paintBucket', 'Fills closed areas with color.'],
  ['Dropper', 'eyedropper', 'Picks up the color and style of a stroke or fill.'],
  ['Eraser', 'eraser', 'Erases parts of strokes and fills.'],
  ['Hand', 'hand', 'Drags the view of the Stage.'],
  ['Magnifier', 'zoom', 'Zooms the view in and out.'],
  ['Free Transform', 'freeTransform', 'Scales, rotates, skews and distorts the selection.'],
  ['Fill Transform', 'gradientTransform', 'Adjusts the direction and size of a gradient or bitmap fill.'],
  ['Object Drawing', 'objectDrawing', 'Turns on drawing as separate objects that do not merge.'],
  ['3D Translation Tool', 'translate3d', 'Moves an instance in three dimensions.'],
  ['3D Rotation Tool', 'rotate3d', 'Rotates an instance in three dimensions.'],
  ['Global Transform', 'globalTransform', 'Switches 3D tools between global and local space.'],
  ['Deco Tool', 'deco', 'Fills an area with a pattern of symbols.'],
  ['Spray Brush', 'sprayBrush', 'Sprays a pattern of symbols or dots.'],
  ['Bone Tool', 'bone', 'Links symbols with bones.'],
  ['Bind Tool', 'bind', 'Binds the points of a shape to bones.'],
];

const TOOLS: readonly ShortcutCommand[] = TOOL_NAMES.map(([name, tool, description]) => {
  if (tool === 'objectDrawing') return { id: 'tool:objectDrawing', group: 'toolsPanel' as const, path: [name], action: { kind: 'objectDrawing' as const }, factory: [OBJECT_DRAWING_KEY], description };
  if (tool === 'globalTransform') return { id: 'tool:globalTransform', group: 'toolsPanel' as const, path: [name], action: { kind: 'inert' as const }, factory: ['D'], description };
  const key = ALL_TOOLS.find((t) => t.id === tool)?.shortcut;
  return { id: `tool:${tool}`, group: 'toolsPanel' as const, path: [name], action: { kind: 'tool' as const, tool }, factory: key ? [key] : none, description };
});

/** Todos os comandos, na ordem da árvore de cada grupo (o Drawing na ordem do MENUS; o Tools na ordem do original). */
export const SHORTCUT_COMMANDS: readonly ShortcutCommand[] = [...DRAWING, ...TEST_MOVIE, ...TOOLS];

const BY_ID: ReadonlyMap<string, ShortcutCommand> = new Map(SHORTCUT_COMMANDS.map((c) => [c.id, c]));
export function shortcutCommand(id: string): ShortcutCommand | undefined {
  return BY_ID.get(id);
}

/** Test Movie à parte; o resto (Drawing e Tools) é um escopo só. */
export function scopeOfGroup(group: ShortcutGroupId): ShortcutScope {
  return group === 'testMovieMenu' ? 'testMovie' : 'main';
}

/** Os comandos de um grupo na ordem da árvore. */
export function commandsOfGroup(group: ShortcutGroupId): readonly ShortcutCommand[] {
  return SHORTCUT_COMMANDS.filter((c) => c.group === group);
}
