import { fontWindowSkipped } from './missingFontsProbe';
import { dropFrameCacheOwner } from './frameCacheStore';
import { ensureBitmaps } from './bitmapCache';
import { ensureFonts, ensureRunFont, fontEnvironment, setActiveDocumentFonts, setFontDefaults } from './fontCache';
import { useTextProps } from './textPropsActions';
import { textFontMenu } from '../core/text/textMenu';
import { fontFamilyEntries, symbolsOf, type FontFamilyEntry } from '../core/text/fontMenus';
import { fontItemsOf, fontSymbolChange, fontSymbolRef } from '../core/text/fontSymbol';
import { textBox } from '../core/text/element';
import { useTextEdit } from './textEditActions';
import type { TextEditSession } from '../core/text/edit';
import { TEXT_TOOL_FACTORY, textToolStart } from '../core/text/textTool';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ARRANGE_COMMANDS,
  arrangeStageEnabled,
  arrangeStageSelection,
  lockStageEnabled,
  lockStageSelection,
  unlockAllEnabled,
  unlockAllOnLayers,
  type ArrangeCommand,
} from '../core/arrange';
import { DEFAULT_OVAL_OPTIONS } from '../core/ovalOptions';
import { DEFAULT_RECTANGLE_OPTIONS } from '../core/rectangleOptions';
import { DEFAULT_BRUSH_OPTIONS, brushStroke } from '../core/brush';
import { gradientToolKeepsSelection } from '../core/gradientTransform';
import { hatchBoxesOf } from '../core/hatch';
import { bitmapSizesOf } from '../core/bitmapFill';
import { BitmapLookupContext, bitmapLookupOf } from './bitmapLookup';
import { HatchLibraryContext, NO_LIBRARY } from './hatchLibraryContext';
import { FACTORY_LOCK_FILL, lockFillAfterBarGradient, lockFillAfterEyedropper, lockFillAfterPaint, lockedMatrix, toggleLockFill } from '../core/lockFill';
import { DEFAULT_ERASER_OPTIONS, eraseAllOnLayers, type EraserOptions } from '../core/eraser';
import { DEFAULT_PENCIL_OPTIONS } from '../core/pencil';
import { DEFAULT_UNDO_LEVELS, clearHistory, crossedStep, discardFuture, emptyHistory, endMerge, historyPosition, record, redo, renameLastStep, setLastReplay, setUndoLevels, stepsForUndoLevels, swallowUndo, travel, undo, undoneSteps, unrecord, type History, mapStates } from '../core/history';
import { NO_PICK, runReplay, shiftPick, type HistoryPick } from '../core/historyReplay';
import { sealSteps, type CeilingDocument } from '../core/undoMemory';
import type { ReplayOp } from '../core/replayOp';
import { keepTweenSymbols } from '../core/tweenFrames';
import { frameMenuEnabled, labelField } from '../core/frameClipboard';
import { exitEditing, frameAfterRestore, framePanelShown, pressCell, stageSelectionCells, stageSpanCells, type CellSelection } from '../core/frames';
import { enterMultiFrame, leaveMultiFrame, MULTI_FRAME_KEEPS_TOOLS, multiFrameView, pasteKeyFrame, settleMultiFrame, type MultiFrameStash } from '../core/multiFrame';
import {
  STEP_ACTIONS,
  arrangeStepAction,
  combineStepAction,
  drawStepAction,
  isDrawStepTool,
  adjustStepAction,
  paintStepActions,
  pressEndsNudge,
  stepRecord,
  transformCommandStepAction,
  type StepAction,
} from '../core/historyPanel';
import { repaintWithPicked } from '../core/eyedropperRepaint';
import { applyBarCommand, type BarCommand } from '../core/barRepaint';
import type { PickedStyle } from '../core/paint';
import { alphaOf } from '../core/color';
import { penAfterHistory, penSegmentOver, type PlacedPen } from '../core/pen';
import {
  COMBINE_COMMANDS,
  DELETE_ENVELOPE_LABEL,
  combineStageEnabled,
  combineStageObjects,
  deleteEnvelopeEnabled,
  deleteEnvelopeOnFrame,
  drawIntoObject,
  drawObjectOnLayer,
  firstPaints,
  penSegmentPlace,
  stagePaintShapes,
  stagePropertiesTarget,
  type CombineCommand,
  type PropertiesTarget,
} from '../core/drawingObject';
import {
  INITIAL_TOOL_OPTION_VALUES,
  TRANSFORM_MODE_ITEMS,
  checkedTransformItem,
  nextFreeTransformMode,
  type ActiveTransformMode,
  type FreeTransformMode,
  type FreeTransformModeEvent,
  type GapSize,
  type ToolOptionValues,
} from '../core/toolOptions';
import type { Point } from '../core/geometry';
import { PREVIEW_MODE_ITEMS, keepDocumentView, pasteboardOn, previewModeOf, screenPixel, setPreviewMode, unitViewScale, zoomListText } from '../core/view';
import { useStageView, type StageView, type StageViewSlice } from './viewActions';
import { FACTORY_GUIDE_SETTINGS } from '../core/guides';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, drawOnLayer, frameContentAt, layerShapeAt, rulerUnitOf, setFrameContent, setLayerShape, timelineFrameCount, type Doc } from '../core/document';
import { applyOnionAction, INITIAL_ONION_STATE, onionForNewDocument, onionOnStage, type OnionAction, type OnionState } from '../core/onion';
import {
  EDIT_MENU_LABELS,
  editBackdrop,
  editMenuState,
  editMenuTarget,
  enterNewGroupScope,
  enterScope,
  exitScope,
  focusDocument,
  layersAfterNudge,
  scopeKinds,
  stageLayer,
  settleRestored,
  unfocusDocument,
  type EditMenuCommand,
  type EditScope,
} from '../core/editInPlace';
import { frameSelectionOf, groupsOnly, hasShapeParts, placeFrameSelection, ungroupEnabled } from '../core/group';
import { distributeEnabled } from '../core/distributeLayers';
import { convertEnabled, findSymbol } from '../core/symbol';
import { keepSimpleButtons, setSimpleButtons } from '../core/button';
import { keepPublishSettings, publishSettingsOf, setPublishSettings } from '../core/publish';
import { fileMenuDisabled } from '../core/fileCommands';
import { publishPreviewMenu } from '../core/publishPreview';
import { applyInstanceChange, instanceStepAction, type InstanceChange } from '../core/instanceProps';
import type { BlendMode } from '../core/blend';
import {
  applyStageBlend,
  applyStageCacheAsBitmap,
  applyStageFilterEdit,
  applyStageTextFilterEdit,
  selectedTextFields,
  textFiltersView,
  displayView,
  filterEditStep,
  selectedInstanceRefs,
  type Filter,
  type FilterListEdit,
} from '../core/filters';
import { deletePreset, parseFilterPresets, presetMenuOrder, renamePreset, savePreset, serializeFilterPresets, type FilterPreset } from '../core/filterPresets';
import { FilterPresetDialogs, type PresetDialogKind } from './components/FilterPresetDialogs';
import type { FiltersPanelProps } from './components/SidePanels';
import { stageShownDoc } from '../core/looping';
import {
  FACTORY_COLOR_EFFECT_MEMORY,
  applyStageColorEffect,
  colorEffectStepAction,
  rememberColorEffects,
  selectedInstanceEffects,
  type ColorEffectChange,
  type ColorEffectMemory,
} from '../core/colorEffect';
import {
  afterLibraryDelete,
  documentForSaveInSymbol,
  editSymbolsMenuItems,
  enterSymbolInPlace,
  enterSymbolIsolated,
  exitSymbolLevels,
  hostSymbol,
  instanceMenuTarget,
  symbolBackdrop,
  symbolTrail,
  symbolView,
  unSymbolView,
  updateSymbolSession,
  viewResetKey,
  viewSplit,
  type StageViewState,
  type SymbolLevel,
  type SymbolMemories,
  type SymbolSession,
} from '../core/symbolEdit';
import { TRANSFORM_COMMANDS, type TransformCommand } from '../core/freeTransform';
import { REMOVE_TRANSFORM_LABEL, alignDistortedFrameSelection, redoneSelection, transformMenuState, type SizeAxis } from '../core/groupTransform';
import { bitmapTypeStep, colorBitmapList, colorHatchList, colorPanelPaint, gradientSwatchChange, hatchCellChange, hatchColorChange, hatchTypeStep, importedBitmapChange, bitmapCellChange, markedBitmapCell, mixerColorOf, type BitmapChoice, type HatchChoice } from '../core/colorPanel';
import { FACTORY_SWATCHES, keepSwatches, setSwatches, swatchesOf, type SwatchList } from '../core/swatches';
import { readClr } from '../core/swatchFiles';
import type { Gradient } from '../core/gradient';
import { SwatchesContext } from './swatchesContext';
import { useSwatchesActions } from './swatchesActions';
import { spectrumRecordsUnchanged } from '../core/colorSpectrum';
import { emptyShape, strokePaintOf } from '../core/shape';
import { DEFAULT_TOOLBAR, miterFieldStep, toolbarAfter, toolbarAfterBitmapDelete, toolbarAfterDocumentSwitch, toolbarAfterEyedropper, toolbarAfterEyedropperShift, toolbarAfterHatchDelete, toolbarStroke, toolbarWithHinting, toolbarWithoutHatch, swatchesChange, toolbarStyle, withBarSolid, type MiterFieldGesture, type PaintChange, type PaintTarget, type ToolbarPaint } from '../core/repaint';
import { isolatedOrigin } from '../core/infoPanel';
import { openStrokeDialog, type StrokeDialogOpen } from '../core/strokeStyle';
import { type PlacedSelection, clickTolerancePx, hasOtherParts, isMultiFrame, isMultiLayer, mainKeyFrame, partOn, withLayerPart } from '../core/selection';
import {
  commitStageSelection,
  deleteStageSelection,
  moveStageSelection,
  adjustStageSelection,
  moveStageSelectionTo,
  removeTransformStage,
  removeTransformStageEnabled,
  transformStageCommand,
  breakApartStageSelection,
  groupStageSelection,
  resizePartSelection, resizeStageSelection,
  stageStepExtras,
  breakApartStageEnabled,
  distortEnvelopeEnabled,
  ungroupStageEnabled,
  ungroupStageSelection,
  type StageCommandEdit,
  repaintStageSelection,
  stageSelectionHasShape,
  selectAllOnLayers,
  stageHoldsEdits,
  stageSelectionBox,
  stageSelectionChanged,
} from '../core/multiLayer';
import { FACTORY_SNAP_SETTINGS, chooseSnap, newDocumentSnap, type SnapSettings } from '../core/snap';
import { deleteAnchors, isEmptySubselection, nudgeAnchors, type PlacedSubselection } from '../core/subselection';
import {
  FILL_ONLY_TOOLS,
  HIDES_SELECTION_TOOLS,
  OBJECT_DRAWING_TOOLS,
  SHOWS_PATHS_TOOLS,
  STROKE_ONLY_TOOLS,
  TOOL_BUTTON_DOUBLE_CLICK,
  keepsSelectionOnSwitch,
  objectDrawingKey,
  type ToolId,
} from '../core/tools';
import type { FrameCommand, FramesStageState } from '../core/frames';
import { controlEnabled, keepLoopPlayback, PLAYBACK_EFFECTS, setLoopPlayback, type ControlCommand, type PlaybackGesture } from '../core/playback';
import { enterPlaybackScene, keepPlayAllScenes, movieControlEnabled, playAllScenesEnabled, playsAllScenes, sceneLengths, setPlayAllScenes, testSceneDocument, type MoviePosition } from '../core/scenePlay';
import {
  commitRememberedScenes,
  deleteScene,
  duplicateMemory,
  duplicateScene,
  enterScene,
  goToMenu,
  goToTarget,
  initialMemories,
  initialTrack,
  insertScene,
  keepAcrossScenes,
  keepSceneCounter,
  leaveScene,
  moveScene,
  rememberScene,
  renameScene,
  restoreSceneTrail,
  sceneDeleteText,
  sceneNameTakenText,
  sceneView,
  settleRememberedScenes,
  unSceneView,
  type GoToCommand,
  type SceneMemories,
  type SceneMemory,
  type SceneSide,
  type SceneTrack,
  type SceneTrailStep,
  type RestoredScenes,
} from '../core/scenes';
import type { FlaOpenView } from '../core/fla/import';
import { isLinked, keepCounters, layerBlocksDrawing, layersAfterRestore, scopeAfterRestore, singleLayer, type LayerSelection, type ParkedSelection } from '../core/layers';
import { untitledCounterAfterStartupOpen } from '../core/launchFiles';
import { noDocumentCommandEnabled, noDocumentMenus, noDocumentPanel } from '../core/noDocument';
import { TEMPLATE_CATEGORIES } from '../core/newDocument';
import {
  BOOTING,
  dontShowAgainChecked,
  homeAfterClosingLast,
  homeAfterPrefs,
  initialHome,
  launchPlan,
  NO_DOCUMENT_FILE,
  NO_DOCUMENTS,
  parseLastDocuments,
  parseLaunchArgument,
  toggleDontShowAgain,
  welcomeCreateRequest,
  welcomeRecentItems,
  welcomeTemplateItems,
  WELCOME_CREATE_NEW,
  type NoDocumentState,
  type WelcomeRecentItem,
} from '../core/welcome';
import { documentPathOf, markChanged, tabTitle, untitledFile, type DocumentFile } from '../core/session';
import { APP_NAME, windowTitle as windowTitleOf } from '../core/packaging';
import { AppBar } from './components/AppBar';
import { IconDefs } from './icons';
import { NoDocumentArea } from './components/NoDocumentArea';
import { Dialogs } from './components/Dialogs';
import { AboutDialog } from './components/AboutDialog';
import { UpdateNotice } from './components/UpdateNotice';
import { UPDATE_TEXTS, checkReplyText, type UpdateNotice as UpdateNoticeState, type UpdateNoticeAnswer } from '../core/update';
import { LayerDialogs, type LayerDialogState } from './components/LayerDialogs';
import { SymbolDialogs } from './components/SymbolDialogs';
import { SpellingDialogs } from './components/SpellingDialogs';
import { StrokeStyleDialog } from './components/StrokeStyleDialog';
import { AdvancedDialog } from './components/AdvancedDialog';
import { useAdvancedActions } from './advancedActions';
import { OptimizeDialog } from './components/OptimizeDialog';
import { useModifyShapeActions } from './modifyShapeActions';
import { useExpandSoftenActions } from './expandSoftenActions';
import { ExpandSoftenDialog } from './components/ExpandSoftenDialog';
import { useSymbolActions, type LibraryUiState } from './symbolActions';
import { useLibraryPanels } from './libraryPanelsActions';
import { LibraryPanelHost, type LibraryHostProps } from './components/LibraryPanelHost';
import { externalLibraryTab, libraryDocumentList, libraryPanelName } from '../core/libraryPanels';
import { createDocument as createEmptyDocument } from '../core/document';
import { findLibraryEntry, libraryRows, nextLibrarySort, renameLibraryItem, selectUnusedPlan, setAllFoldersExpanded, setFoldersExpanded, visibleSelection } from '../core/library';
import { planLibraryDrop } from '../core/stageClipboard';
import { PANEL_IDS, isExternalLibraryPanel, isExtraLibraryPanel, allGroups, panelSpec, type ExternalLibraryPanelId, type PanelId } from '../core/workspaceLayout';
import { useSymbolEditing } from './symbolEditActions';
import { useStageMenu } from './stageMenuActions';
import { stageSelectionBreakApartAction, type StageMenuItem } from '../core/stageContextMenu';
import { useFileActions, type DocumentTarget } from './fileActions';
import { useCliRun } from './cliRun';
import { useDocumentViews } from './documentTabsActions';
import { savedDocumentOf, stageOnLeave, stageOnReturn, windowMenuItems, type DocumentEditorState, type SwitchVia } from '../core/openDocuments';
import { adoptViewContext, documentTabs, duplicateViewEditor, lastUsedView, viewContextOf, viewsOfDocument, type ViewContext } from '../core/documentViews';
import { exportImageSource } from '../core/slideshow';
import { useExportActions } from './exportActions';
import { ExportHtmlDialog } from './components/ExportHtmlDialog';
import { ExportImageDialog } from './components/ExportImageDialog';
import { ExportProgressDialog, ExportVideoDialog } from './components/ExportVideoDialog';
import { PublishSettingsDialog } from './components/PublishSettingsDialog';
import { usePublishActions } from './publishActions';
import { usePrintActions } from './printActions';
import { keepPageSetup, setPageSetup } from '../core/pageSetup';
import { keepFileInfo, setFileInfo } from '../core/fileInfo';
import { PageSetupDialog } from './components/PageSetupDialog';
import { FileInfoDialog } from './components/FileInfoDialog';
import { useTimelineActions } from './timelineActions';
import { CLIPBOARD_MENU_COMMANDS, FRAME_MENU_COMMANDS, TWEEN_MENU_COMMANDS, useFrameActions, type FrameAction } from './frameActions';
import { envelopeTarget, soundField } from '../core/frameSound';
import type { EnvelopeUnit } from '../core/envelopeWindow';
import type { FrameSound, SoundEffect, SoundItem } from '../core/document';
import { EnvelopeDialog } from './components/EnvelopeDialog';
import { insertTweenMenu, tweenField } from '../core/tweenFrames';
import { STAGE_CLIPBOARD_MENU, useStageClipboard } from './stageClipboardActions';
import { PasteSpecialDialog } from './components/PasteSpecialDialog';
import { copyScreens, planScreenPaste, type ScreenClipboard, type ScreenPasteMode } from '../core/screenClipboard';
import { useHistoryActions } from './historyActions';
import { useUndoCeiling } from './undoCeilingActions';
import { useImport } from './importActions';
import { useFileDrop } from './fileDrop';
import { dropLayerBlocked } from '../core/fileDrop';
import { importToStageEnabled, type ImportPlan } from '../core/importMedia';
import { bitmapSwapTarget, swapBitmap, swapBitmapItems } from '../core/bitmap';
import { useAlign } from './alignActions';
import { useTransformPanel } from './transformPanelActions';
import { useInfoPanel } from './infoPanelActions';
import { ScaleRotateDialog } from './components/ScaleRotateDialog';
import { SCALE_AND_ROTATE_LABEL } from '../core/transformPanel';
import { useDocumentProperties } from './documentPropertiesActions';
import { stageAreaBox, usePreferences } from './preferencesActions';
import { FACTORY_PREFERENCES, interfaceScaleChange, strokeHintingAfterPrefs, themePrefOf, themeSwitcherOf, type Preferences } from '../core/preferences';
import { UiThemeContext, useUiTheme } from './themeActions';
import { FACTORY_NEW_DOCUMENT_MEMORY, parseNewDocumentMemory, serializeNewDocumentMemory, type NewDocumentMemory, type NewDocumentOpening } from '../core/newDocument';
import { autoRecoveryOf, extraOption, hatchOn } from '../core/extraOptions';
import { recoveryDialogStep, recoveryRows, type RecoveryAnswer, type RecoveryDialogState, type RecoveryStep } from '../core/autoRecovery';
import { useAutoRecovery } from './autoRecoveryActions';
import { RecoveryDialog } from './components/RecoveryDialog';
import { PreferencesDialog } from './components/PreferencesDialog';
import { buildMcpWorld, useMcpActions, useMcpFrontSnapshot, type McpPreRead } from './mcpActions';
import { installAcervoProbe, type AcervoProbeDeps } from './acervoProbe';
import { installHtmlCanvasProbe } from './htmlCanvasProbe';
import { addTextAttrs } from '../core/mcp/draw';
import { runEditTool, type McpBusy, type McpEdit } from '../core/mcp/edit';
import { runTimelineTool, type McpTimelineEdit } from '../core/mcp/timeline';
import type { McpOutcome } from '../core/mcp/world';
import { useTimelineView } from './timelineViewActions';
import { useToolbars } from './toolbarsActions';
import { FloatingToolbars } from './components/FloatingToolbars';
import { MAIN_TOOLBAR_BUTTONS, controllerAction, controllerState, mainToolbarState, toolbarShown, TOOLBAR_MENU_ITEMS } from '../core/toolbars';
import { goToFrame } from '../core/timelineBar';
import { GuidesDialog } from './components/GuidesDialog';
import { GridDialog } from './components/GridDialog';
import { EditSnappingDialog } from './components/EditSnappingDialog';
import {
  GRID_GESTURE_MARKS_CHANGED,
  confirmGridDialog,
  gridDialogDefaults,
  gridSettingsOf,
  keepGrid,
  newDocumentGrid,
  openGridDialog,
  setGridSettings,
  type GridDialog as GridDialogState,
  type GridGesture,
} from '../core/grid';
import {
  applySnappingToDocument,
  confirmEditSnapping,
  openEditSnapping,
  setSnapAlignSettings,
  snapAlignSettingsOf,
  type EditSnappingDialog as EditSnappingState,
} from '../core/editSnapping';
import type { DocumentPrefs } from '../core/documentPrefs';
import {
  GUIDE_GESTURE_MARKS_CHANGED,
  addGuide,
  clearGuides,
  confirmGuidesDialog,
  guideOwner,
  guideSettingsOf,
  guideSnapOf,
  guideValueFromView,
  guidesInView,
  guidesOf,
  keepGuides,
  moveGuide,
  openGuidesDialog,
  removeGuide,
  rulersOn,
  setGuideSettings,
  setRulers,
  type GuideGesture,
  type GuidesDialog as GuidesDialogState,
} from '../core/guides';
import { rulerOrigin } from '../core/rulers';
import { DocumentPropertiesDialog } from './components/DocumentPropertiesDialog';
import { applyDocumentProperties, type DocumentPropertiesChange } from '../core/documentProperties';
import { ALIGN_MENU_COMMANDS, TO_STAGE_LABEL, alignStepAction, type AlignCommand } from '../core/align';
import { pasteTargetOk, stageClipboardEnabled, type StageClipboardLabel, type StageClipboardPlan, type StageClipboardState, type LibraryConflictChoice } from '../core/stageClipboard';
import { menuGesture, usePlayback } from './playbackActions';
import { SoundPreviewContext, useSounds } from './soundActions';
import { keepSoundsMuted, setSoundsMuted } from '../core/soundMute';
import { ARRANGE_LABELS, COMBINE_LABELS, CONTROL_COMMANDS, HINT_MENU_LABELS, LOCK_LABELS, MENUS, SHAPE_MENU_NEEDS_SHAPE, TRANSFORM_MENU, panelMenuOf } from './menus';
import { HelpWindow } from './components/HelpWindow';
import { NewFeaturesWindow } from './components/NewFeaturesWindow';
import { newFeaturesPage } from '../core/newFeatures';
import { helpPage, helpPanelAnchor } from '../core/help';
import { useHintActions } from './hintActions';
import { PopupMenu } from './components/PopupMenu';
import { HINT_CONTEXT_MENU, hintCommandsEnabled, hintContextEnabled, hintMarkers, hintSite, hintVisibility, type HintMenuItem } from '../core/shapeHints';
import type { AdjustMode } from '../core/smoothStraighten';
import { useColorMode } from './colorPanelPrefs';
import { AlignPanel, ColorPanel, PropertiesPanel, type ColorTarget } from './components/SidePanels';
import { HistoryPanel } from './components/HistoryPanel';
import { ScenePanel } from './components/ScenePanel';
import { OutputPanel } from './components/OutputPanel';
import { appendOutput } from '../core/output';
import { DockArea } from './components/DockArea';
import { WorkspaceDialogs, type WorkspaceDialogState } from './components/WorkspaceDialogs';
import { useWorkspaceLayout } from './workspaceLayoutActions';
import { WINDOW_PANEL_LABELS } from './menus';
import { panelVisible } from '../core/workspaceLayout';
import { selectionInTimeline, settleForSearch, type FindStop, type ReplaceStep } from '../core/findReplace';
import { useFindReplace } from './findReplaceActions';
import { useSpelling } from './spellingActions';
import type { SpellSelection } from '../core/spell/places';
import type { SpellChange, SpellStop } from '../core/spell/session';
import { FindReplacePanel } from './components/FindReplacePanel';
import { ScreenOutline } from './components/ScreenOutline';
import { clickScreenRow, collapseScreenChoice, sessionWithChoice, type ScreenClickKeys } from '../core/screenChoice';
import { runSlideTool, type McpSlideEdit } from '../core/mcp/slides';
import { canDeleteScreens, canInsertScreen, cutScreens, deleteScreens, setScreensHidden, INSERT_SCREEN_COMMANDS, insertScreen, moveScreens, renameScreen, revealScreens, screenDropAt, screenNameMessage, type ScreenDrop, type ScreenDropPointer, type ScreenEdit, type ScreenInsertMode } from '../core/screenEdit';
import { drawScreenThumbnail } from './screenThumbnail';
import { onVideoFailure, type VideoViewer } from './videoCache';
import {
  currentScreen,
  screenKeyTargets,
  chosenScreenProperties,
  type ScreenMenuRoute,
  initialScreenSession,
  planScreenHistoryStep,
  SCREEN_MENU_ROUTES,
  screenById,
  screenContextMenu,
  screenMatrix,
  screenOutlineKey,
  TEST_FROM_CURRENT_SLIDE_LABEL,
  screenOutlineRows,
  chosenScreens,
  areScreensHidden,
  screenStage,
  screensMenuState,
  sceneNames,
  switchScreen,
  enterScreen,
  leaveScreen,
  type ScreenLeave,
  type ScreenMenuItem,
  type ScreenOutlineKey,
  type ScreenChoice,
  type ScreenSession,
} from '../core/screens';
import { screensMenus } from './menus';
import { StageArea, type CheckpointBefore, type StageApi, type StageEditing, type StageSelection } from './components/StageArea';
import { TimelinePanel, type TimelineAction } from './components/TimelinePanel';
import { ToolsPanel } from './components/ToolsPanel';
import { CustomizeToolsDialog } from './components/CustomizeToolsDialog';
import { useToolsPanel } from './toolsPanelActions';
import { UnavailableContext } from './unavailableContext';
import { hideUnavailableOf } from '../core/preferences';
import { pruneMenus } from '../core/menuPrune';
import { toolAfterHiding } from '../core/toolSlots';
import { unavailableOf } from '../core/unavailable';
import { KeyboardShortcutsDialog } from './components/KeyboardShortcutsDialog';
import { useKeyboardShortcuts } from './shortcutsActions';
import { REPEATING_COMMANDS, TEXT_FIELD_COMMANDS, commandsForKey, hiddenShortcutIds, keyName, shortcutText, toolForKey, toolShortcutText } from '../core/shortcuts';
import type { ShortcutCommand } from '../core/shortcutCatalog';
import { slotList, slotShows } from '../core/toolSlots';
import type { ClipboardCommand } from '../core/frameClipboard';
import type { StageClipboardCommand } from '../core/stageClipboard';


/** Durante a reprodução o primeiro item do Control se chama Stop. */
const PLAYING_LABELS: ReadonlyMap<string, string> = new Map([['Play', 'Stop']]);

/** Dentro de uma edição de símbolo o item Edit Symbols vira Edit Document. */
const INSIDE_LABELS: ReadonlyMap<string, string> = new Map([['Edit Symbols', 'Edit Document']]);

/**
 * Os comandos do catálogo de atalhos (shortcutCatalog.ts) que o `onKey` trata com ramo próprio, não pelo ramo genérico: o que eles fazem não é o clique no
 * item do menu. Quadros (F5 insere, Shift+F5 remove, F6 e F7 convertem em keyframes, Shift+F6 limpa o keyframe).
 */
const FRAME_KEYS: readonly (readonly [string, FrameCommand])[] = [
  ['Insert > Timeline > Frame', 'insertFrame'],
  ['Modify > Timeline > Convert to Keyframes', 'convertKeyframes'],
  ['Modify > Timeline > Convert to Blank Keyframes', 'convertBlankKeyframes'],
  ['Edit > Timeline > Remove Frames', 'removeFrames'],
  ['Modify > Timeline > Clear Keyframe', 'clearKeyframe'],
];
/** Quadros: copiar, colar, cortar, selecionar todos e limpar. */
const FRAME_CLIPBOARD_KEYS: readonly (readonly [string, ClipboardCommand | 'selectAll'])[] = [
  ['Edit > Timeline > Copy Frames', 'copyFrames'],
  ['Edit > Timeline > Paste Frames', 'pasteFrames'],
  ['Edit > Timeline > Cut Frames', 'cutFrames'],
  ['Edit > Timeline > Select All Frames', 'selectAll'],
  ['Edit > Timeline > Clear Frames', 'clearFrames'],
];
/** Cut, Copy, Paste in Center, Paste in Place e Duplicate agem nos objetos do palco. */
const STAGE_CLIPBOARD_KEYS: readonly (readonly [string, StageClipboardCommand])[] = [
  ['Edit > Cut', 'cut'],
  ['Edit > Copy', 'copy'],
  ['Edit > Paste in Center', 'pasteInCenter'],
  ['Edit > Paste in Place', 'pasteInPlace'],
  ['Edit > Duplicate', 'duplicate'],
];
/** Control: vírgula e ponto andam um quadro, com o Shift voltam ao 1 e vão ao fim. */
const PLAYBACK_KEYS: readonly (readonly [string, ControlCommand])[] = [
  ['Control > Rewind', 'rewind'],
  ['Control > Go To End', 'goToEnd'],
  ['Control > Step Forward One Frame', 'stepForward'],
  ['Control > Step Backward One Frame', 'stepBackward'],
];

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Estado guardado a cada passo de Desfazer: o documento (o de verdade, não o focado), a seleção levantada (nas coordenadas
 * do nível em que foi gravada), a Subselection, o caminho da Pen, se houver, a edição no lugar em que o passo foi dado, a seleção de linhas
 * da Timeline e as seleções que as camadas travadas ou escondidas guardam, o cursor e as células selecionadas. Os contadores de nome das
 * camadas não voltam (keepCounters).
 */
type Snapshot = {
  /** O documento de verdade (as cenas na ordem real), com o grupo editado como está; a lente de símbolo e a de cena se aplicam por cima. */
  doc: Doc;
  /** As cenas e o que cada outra lembra quando o passo foi gravado. */
  scenes: SceneTrack;
  sceneMemory: SceneMemories;
  /** A pilha de edição de símbolo em que o passo foi dado; a entrada de cada nível diz até onde o Ctrl+Z alcança. */
  symbolLevels: readonly SymbolLevel[];
  selection: StageSelection | null;
  subselection: PlacedSubselection | null;
  pen: PlacedPen | null;
  scope: EditScope | null;
  layers: LayerSelection;
  parked: readonly ParkedSelection[];
  frame: number;
  cells: CellSelection | null;
  /** A edição de texto em que o passo foi dado (só os passos text.*; ausente = fora da edição). Ctrl+Z na edição devolve a sessão e a Text ativa. */
  textEdit?: TextEditSession | null;
  /** As telas escolhidas no Screen Outline na hora do passo: o Desfazer as devolve, como a seleção do palco. */
  screenChoice: ScreenChoice;
};

// Layout do workspace do usuário no original: Timeline em cima do palco; à direita, os grupos
// Swatches/Color, Align/Transform/Info e Properties/Library; o painel Tools na borda direita.
/** O documento com a Timeline sem camadas (a Timeline sem documento fica no lugar, vazia). */
function timelineWithoutLayers(doc: Doc): Doc {
  return { ...doc, timelines: [{ ...doc.timelines[0]!, layers: [] }, ...doc.timelines.slice(1)] };
}

export function App() {
  // O layout dos painéis (docas, grupos, ícones, F4) é preferência do programa: fora do documento, do arquivo e do Desfazer.
  const ws = useWorkspaceLayout();
  const [workspaceDialog, setWorkspaceDialog] = useState<WorkspaceDialogState>(null);
  /** A janela Help > About aberta. */
  const [aboutOpen, setAboutOpen] = useState(false);
  // A janela do envelope de um som: o keyframe com que abriu; Seconds ou Frames vale até fechar o programa.
  const [envelopeDialog, setEnvelopeDialog] = useState<{ item: SoundItem; sound: FrameSound; effect?: SoundEffect } | null>(null);
  const [envelopeUnit, setEnvelopeUnit] = useState<EnvelopeUnit>('seconds');
  /** As linhas do painel Output: estado do programa, fora do documento, do Desfazer e do.nfl. */
  const [outputLines, setOutputLines] = useState<readonly string[]>([]);
  // `rootDoc` é o documento de verdade; `doc`, o que o resto do editor enxerga: com a edição de um símbolo aberta, a Timeline do símbolo no lugar
  // da da cena (symbolView). Quem escreve `doc` escreve o root pela lente (unSymbolView), que também atualiza todas as instâncias.
  // `realDoc` é o documento de verdade (as cenas na ordem real); `rootDoc`, a vista que o resto do editor enxerga: a cena atual em timelines[0] (sceneView, a lente
  // de cena abaixo da de símbolo). Quem escreve `rootDoc` escreve o documento de verdade pela lente (setRootDoc → unSceneView). A trilha diz qual cena é a atual
  // (por id de sessão) e a memória guarda o que cada outra cena lembra (seleção, quadro, camada); as duas entram no Snapshot do Desfazer e não no arquivo.
  const [realDoc, setRealDoc] = useState(createDocument);
  const [sceneTrack, setSceneTrack] = useState<SceneTrack>({ ids: [0], current: 0 });
  const [sceneMemory, setSceneMemory] = useState<SceneMemories>(() => new Map());
  const sceneSerial = useRef(1);
  const sceneRef = useRef(sceneTrack);
  sceneRef.current = sceneTrack;
  const rootDoc = useMemo(() => sceneView(realDoc, sceneTrack.current), [realDoc, sceneTrack.current]);
  const setRootDoc = (next: Doc | ((root: Doc) => Doc)) => {
    // A cena é a de quando o gesto escreveu (não a de quando o React processa a fila).
    const at = sceneRef.current.current;
    setRealDoc((real) => unSceneView(typeof next === 'function' ? next(sceneView(real, at)) : next, at));
  };
  // O que a janela New Document lembra (preferência do programa, userData/new-document.json): lida na partida, gravada só ao criar pela janela.
  const newDocumentMemory = useRef<NewDocumentMemory>(FACTORY_NEW_DOCUMENT_MEMORY);
  useEffect(() => {
    void window.host?.getNewDocumentPrefs?.().then((text) => {
      newDocumentMemory.current = parseNewDocumentMemory(text);
    });
  }, []);
  // O padrão do documento novo (o hook do Document Properties o atualiza; o File > New o lê) e quantas vezes um Match Contents andou o conteúdo (recentra a vista).
  const newDocumentDefaults = useRef(FACTORY_DOCUMENT_DEFAULTS);
  // O Save Default da janela Edit Guides (cor, Show, Lock, Snap e a precisão): o documento novo nasce com ele.
  const newDocumentGuides = useRef(FACTORY_GUIDE_SETTINGS);
  // O Save Default da Edit Grid e da Edit Snapping e o último Snap to grid escolhido (as preferências do programa): o documento novo nasce com eles.
  const newDocumentPrefs = useRef<DocumentPrefs | null>(null);
  const withGridPrefs = (d: Doc): Doc => {
    const prefs = newDocumentPrefs.current;
    return prefs ? setSnapAlignSettings(setGridSettings(d, newDocumentGrid(prefs.grid, prefs.gridSnap)), prefs.snapAlign) : d;
  };
  // O padrão do Save as Default do Swatches (swatches-default.clr em userData; null = a lista de fábrica): o documento novo nasce com ele.
  const swatchDefaults = useRef<SwatchList | null>(null);
  // A pergunta do Save as Default (aviso Yes/No do LayerDialogs).
  const [swatchPrompt, setSwatchPrompt] = useState<LayerDialogState | null>(null);
  const [contentsMoved, setContentsMoved] = useState(0);
  const [symbolLevels, setSymbolLevels] = useState<readonly SymbolLevel[]>([]);
  // O que cada símbolo lembra (seleção, quadro e camada): da sessão, fora do documento, do arquivo e do Desfazer.
  const [symbolMemory, setSymbolMemory] = useState<SymbolMemories>(() => new Map());
  // O que a aba lembra das telas (painel, divisória, linhas recolhidas, quadro de cada tela): sessão, fora do documento, do arquivo e do Desfazer.
  const [screenSession, setScreenSession] = useState<ScreenSession>(initialScreenSession);
  const screenSessionRef = useRef(screenSession);
  screenSessionRef.current = screenSession;
  // O painel Screen Outline tem o foco (o Insert pelo menu o põe lá; com ele o Edit > Clear fica cinza) e o pedido de renomear (F2, duplo clique no nome).
  const [screenOutlineActive, setScreenOutlineActive] = useState(false);
  const [screenRename, setScreenRename] = useState<{ id: string; seq: number } | null>(null);
  /** O palco da tela atual (null no documento comum): só muda com a árvore das telas (a timeline da atual não entra no fundo). */
  const screenOnStage = useMemo(() => screenStage(realDoc), [realDoc.screens]);
  const screenRows = useMemo(() => screenOutlineRows(realDoc, screenSession.collapsed, screenSession.choice), [realDoc.screens, screenSession.collapsed, screenSession.choice]);
  /** As telas em que os comandos do painel agem (sem escolha, a atual). */
  const chosen = useMemo(() => chosenScreens(realDoc, screenSession.choice), [realDoc.screens, screenSession.choice]);
  // Um quadro de vídeo que chega redesenha as miniaturas.
  const drawThumbnail = useCallback((id: string, canvas: HTMLCanvasElement, video: VideoViewer) => drawScreenThumbnail(realDoc, id, canvas, video), [realDoc]);
  const levelsRef = useRef(symbolLevels);
  levelsRef.current = symbolLevels;
  const stageApi = useRef<StageApi | null>(null);
  /** O View (zoom, Fit in Window, Hide Edges e o último Preview Mode); a ref deixa o New/Open, montado antes dele, chamá-lo. */
  const viewRef = useRef<StageView | null>(null);
  const doc = useMemo(() => symbolView(rootDoc, symbolLevels), [rootDoc, symbolLevels]);
  const setDoc = (next: Doc | ((d: Doc) => Doc)) => {
    // A pilha é a de quando o gesto escreveu (não a de quando o React processa a fila: entrar ou sair no mesmo toque a troca).
    const levels = levelsRef.current;
    setRootDoc((root) => unSymbolView(root, levels, typeof next === 'function' ? next(symbolView(root, levels)) : next));
  };
  const [activeTool, setActiveTool] = useState<ToolId>('selection');
  const activeToolRef = useRef<ToolId>(activeTool);
  activeToolRef.current = activeTool;
  // O conjunto de atalhos escolhido em Edit > Keyboard Shortcuts (o teclado, o texto dos menus e a dica do Tools leem dele).
  const shortcuts = useKeyboardShortcuts();
  // Help > Help do programa (F1): a janela de ajuda, estado do programa (fora do documento, do Desfazer e do History). `nonce` faz o pedido repetido rolar de novo.
  const [help, setHelp] = useState<{ query: string; anchor: string | null; nonce: number } | null>(null);
  // A página New Features é estado do programa (fora do documento e do Desfazer). Help e New Features abrem na mesma posição: `infoFront` diz qual veio por último.
  const [newFeatures, setNewFeatures] = useState<{ nonce: number } | null>(null);
  const [infoFront, setInfoFront] = useState<'help' | 'newFeatures'>('help');
  const newFeaturesContent = useMemo(() => newFeaturesPage(__APP_VERSION__), []);
  const openHelp = (query: string, anchor: string | null) => {
    setHelp((h) => ({ query, anchor, nonce: (h?.nonce ?? 0) + 1 }));
    setInfoFront('help');
  };
  const openNewFeatures = () => {
    setNewFeatures((n) => ({ nonce: (n?.nonce ?? 0) + 1 }));
    setInfoFront('newFeatures');
  };
  const helpContent = useMemo(
    () => helpPage({ menus: MENUS, panels: PANEL_IDS.map((panel) => ({ panel, items: panelMenuOf(panel) })), set: shortcuts.set }),
    [shortcuts.set],
  );
  // A barra de ferramentas: a cor e o traço da próxima forma. O original a muda também ao repintar a seleção; fora do Desfazer. Traço
  // padrão: 1 px, pontas e cantos redondos, miter 3. "No color" não vale na cor que a ferramenta ativa pinta (ver toolbarStyle).
  const [toolbar, setToolbar] = useState<ToolbarPaint>(DEFAULT_TOOLBAR);
  // A janela Stroke Style (botão Custom do Properties), aberta no estilo que o Properties mostra.
  const [strokeDialog, setStrokeDialog] = useState<StrokeDialogOpen | null>(null);
  // O aviso do campo Alpha do Color fora de 0–100: modal, só OK; bloqueia os atalhos como os outros avisos.
  // O aviso de um campo do Color (Alpha, H, S ou B) com o valor recusado: o texto do aviso; null = fechado.
  const [colorNotice, setColorNotice] = useState<string | null>(null);
  const [colorMode, setColorMode] = useColorMode();
  // Um gesto contínuo (o arraste do slider de espessura, a digitação num campo) grava um passo de Desfazer só, na primeira mudança.
  const paintGesture = useRef<'idle' | 'open' | 'recorded'>('idle');
  // Pencil Mode e Smoothing: preferência do programa (como a do Brush), fora do documento e do Desfazer; o Smoothing só vale no Smooth.
  const [pencilOptions, setPencilOptions] = useState(DEFAULT_PENCIL_OPTIONS);
  // Brush Mode, forma, tamanho e Smoothing: preferência do programa (valem de novo ao voltar à ferramenta e em documentos novos), fora do documento e do Desfazer.
  const [brushOptions, setBrushOptions] = useState(DEFAULT_BRUSH_OPTIONS);
  // O raio dos cantos da Rectangle e o cadeado: preferência do programa na sessão (fora do documento, do Desfazer e do disco; o original volta à fábrica ao reabrir).
  const [rectangleOptions, setRectangleOptions] = useState(DEFAULT_RECTANGLE_OPTIONS);
  // O Oval Options, do programa na sessão (como o da Rectangle): fora do documento, do Desfazer e do disco; reabrir volta à fábrica.
  const [ovalOptions, setOvalOptions] = useState(DEFAULT_OVAL_OPTIONS);
  // O último valor de cada Style do Color Effect (Brightness, Tint, Alpha): preferência do programa, de fábrica, fora do documento e do Desfazer.
  const [colorEffectMemory, setColorEffectMemory] = useState<ColorEffectMemory>(FACTORY_COLOR_EFFECT_MEMORY);
  // O arraste de um slider ou de um texto do Advanced: a vista de antes e o passo, gravado ao soltar.
  const colorEffectDrag = useRef<{ start: Doc; action: StepAction | null } | null>(null);
  // A área de transferência dos filtros (da sessão, entre documentos), os Presets (preferência do programa, em disco), a janela aberta dos
  // Presets e o arraste de um número da seção FILTERS (a vista de antes e o passo, gravado ao soltar).
  const [filterClipboard, setFilterClipboard] = useState<readonly Filter[] | null>(null);
  const [filterPresets, setFilterPresets] = useState<readonly FilterPreset[]>([]);
  const [presetDialog, setPresetDialog] = useState<PresetDialogKind | null>(null);
  const filterDrag = useRef<{ start: Doc; action: StepAction | null } | null>(null);
  useEffect(() => {
    let alive = true;
    void (window.host?.getFilterPresets?.() ?? Promise.resolve(null)).then((text) => alive && setFilterPresets(parseFilterPresets(text)));
    return () => {
      alive = false;
    };
  }, []);
  // Eraser Mode, ponta e Faucet escolhidos: valem de novo ao voltar à ferramenta (o original também guarda).
  const [eraserOptions, setEraserOptions] = useState<EraserOptions>(DEFAULT_ERASER_OPTIONS);
  // Polygon Mode do Lasso: como as opções da Eraser, sobrevive à troca de ferramenta.
  const [lassoPolygon, setLassoPolygon] = useState(INITIAL_TOOL_OPTION_VALUES.polygonMode);
  // Gap Size do Paint Bucket: também preferência do programa (sobrevive à troca de ferramenta), fora do documento e do Desfazer.
  const [gapSize, setGapSize] = useState<GapSize>(INITIAL_TOOL_OPTION_VALUES.gapSize);
  // O modo da Free Transform (Rotate and Skew, Scale ou Distort) é só memória do programa: o original o perde ao trocar de ferramenta, soltar a seleção, em
  // qualquer Ctrl+Z ou Ctrl+Y e entre sessões. Tudo passa por nextFreeTransformMode (toolOptions.ts).
  const [freeTransformMode, setFreeTransformMode] = useState<FreeTransformMode | null>(null);
  const modeEvent = (ev: FreeTransformModeEvent) => setFreeTransformMode((mode) => nextFreeTransformMode(mode, ev));
  // Object Drawing (J): preferência do programa, um estado só para todas as ferramentas. Não vai para o arquivo nem para o histórico e
  // sobrevive a New/Open/Close (o original a guarda nas preferências).
  const [objectDrawing, setObjectDrawing] = useState(INITIAL_TOOL_OPTION_VALUES.objectDrawing);
  // Lock Fill: o botão do Brush e do Paint Bucket e a matriz travada; preferência do programa como o Object Drawing, fora do documento, do
  // arquivo e do Desfazer, e sobrevive a New/Open/Close.
  const [lockFill, setLockFill] = useState(FACTORY_LOCK_FILL);
  // Snap to Objects (ímã das Options, View > Snapping e Ctrl+Shift+/) e Snap Align (só pelo menu): preferência do programa como o Object Drawing, fora
  // do documento, do arquivo e do Desfazer; sobrevivem a New/Open/Close. De fábrica os dois ligados.
  // Snap to Objects e Snap Align são do documento (cada um guarda a cópia, que manda no palco e na marca do View > Snapping); o último valor escolhido (o ímã
  // do Tools; o documento novo começa com ele) é do programa. Nenhum dos dois é passo de Desfazer.
  const [snapToObjects, setSnapToObjects] = useState(FACTORY_SNAP_SETTINGS.snapToObjects);
  const [snapAlign, setSnapAlign] = useState(FACTORY_SNAP_SETTINGS.snapAlign);
  const [lastSnap, setLastSnap] = useState<SnapSettings>(FACTORY_SNAP_SETTINGS);
  // Snap to Pixels (menu e janela Edit Snapping): do programa como o Snap Align e o ímã (de fábrica desligado), fora do documento e do arquivo.
  const [snapToPixels, setSnapToPixels] = useState(false);
  const [zoomReduce, setZoomReduce] = useState(INITIAL_TOOL_OPTION_VALUES.zoomReduce);
  /** Barra de espaço segurada: Hand temporária, como no original. */
  const [spaceHand, setSpaceHand] = useState(false);
  const [colorTarget, setColorTarget] = useState<ColorTarget>('fill');
  const [currentFrame, setCurrentFrame] = useState(0);
  /** Onion skin: estado da sessão, fora do Snapshot, do Desfazer e do arquivo (o original não o grava nem como passo do History). */
  const [onionState, setOnionState] = useState(INITIAL_ONION_STATE);
  /** As partes dos outros keyframes que o botão Edit Multiple Frames guardou ao desligar com seleção (fora do Desfazer; zera com o documento). */
  const [multiStash, setMultiStash] = useState<MultiFrameStash | null>(null);
  // As células selecionadas na Timeline: entram no Desfazer junto com o cursor; não vão para o arquivo.
  const [cells, setCells] = useState<CellSelection | null>(null);
  // A camada atual (o lápis) e as linhas selecionadas na Timeline; e a seleção que cada camada travada ou escondida guarda para devolver.
  const [layers, setLayers] = useState<LayerSelection>(() => singleLayer(0));
  const [parked, setParked] = useState<readonly ParkedSelection[]>([]);
  const [selection, setSelection] = useState<StageSelection | null>(null);
  // O campo de texto em edição (o cursor e o trecho); entra no passo de Desfazer dos gestos da Text, não vai para o arquivo.
  const [textEdit, setTextEdit] = useState<TextEditSession | null>(null);
  // Os atributos do campo novo (o Properties da Text é): estado do programa, fora do documento, do arquivo e do Desfazer.
  const [textAttrs, setTextAttrs] = useState(TEXT_TOOL_FACTORY);
  // Caminhos e pontos mostrados pela Subselection: entram no passo de Desfazer, mas não vão para o arquivo.
  const [subselection, setSubselection] = useState<PlacedSubselection | null>(null);
  // O caminho da Pen em construção: entra no passo de Desfazer (Ctrl+Z tira o último ponto), mas não vai para o arquivo.
  const [pen, setPen] = useState<PlacedPen | null>(null);
  // A edição no lugar (duplo clique num grupo): null na cena. Não vai para o arquivo; entrar e sair não são passos de Desfazer.
  const [scope, setScope] = useState<EditScope | null>(null);
  const [history, setHistory] = useState(() => emptyHistory<Snapshot>());
  /** Preferences > General > Undo levels de agora: o histórico de um documento novo ou aberto nasce com N+1 passos (stepsForUndoLevels). */
  const undoLevelsRef = useRef(DEFAULT_UNDO_LEVELS);
  /** O filme do Test Movie aberto como aba (Open test movie in tabs): o nome do arquivo e se a aba .swf está na frente; null = nenhum. */
  const [movieTab, setMovieTab] = useState<{ title: string; active: boolean; opener: number } | null>(null);
  /** As preferências de agora para os gestos assíncronos (o Test Movie lê Open test movie in tabs na hora de abrir). */
  const preferencesRef = useRef<Preferences>(FACTORY_PREFERENCES);
  const textStartApplied = useRef(false);
  // O painel History (Window > Other Panels, Ctrl+F10): aberto ou não, onde foi deixado (null = o lugar inicial; só enquanto o app roda) e a
  // linhas azuis (por posição da lista; clicar no nome só as escolhe, o documento não muda). Nada disso vai para o arquivo nem para o Desfazer.
  // O History é um painel como os outros (aberto, lugar e tamanho vão no layout do workspace); aqui só as linhas azuis.
  const [historyPick, setHistoryPick] = useState<HistoryPick>(NO_PICK);
  // O arquivo por trás do documento (nome da aba, caminho, asterisco) e o próximo Untitled-N.
  // Sem documento. `home` é o estado do programa sem documento (a tela inicial ou a área vazia); null = há documento. Na partida de verdade nasce BOOTING (a partida decide
  // quando as preferências chegam) e o contador do Untitled começa em 0; na automação (screenshot, compare, e2e sem `startup`) nasce com o Untitled-1 como nas versões anteriores.
  // O App nunca fica sem estado de documento (os painéis leem `doc`): sem documento a frente é uma sessão vazia (o "fantasma"), que não conta como documento (`phantomId`).
  const [launchInfo] = useState(() => parseLaunchArgument(window.host?.launchArgument ? [window.host.launchArgument] : []));
  const [home, setHomeState] = useState<NoDocumentState | null>(() => initialHome(launchInfo));
  const homeRef = useRef<NoDocumentState | null>(home);
  const setHome = (next: NoDocumentState | null) => {
    homeRef.current = next;
    setHomeState(next);
  };
  const phantomId = useRef(home ? 1 : 0);
  /** A partida já aplicou o launchPlan (o OK das Preferences só mexe na área vazia depois disso). */
  const launched = useRef(home === null);
  /** A lista de recentes que a tela mostra: montada quando ela aparece e parada enquanto estiver na frente (o arquivo apagado depois continua nela). */
  const [welcomeRecent, setWelcomeRecent] = useState<readonly WelcomeRecentItem[]>([]);
  const [file, setFile] = useState<DocumentFile>(() => (home ? NO_DOCUMENT_FILE : untitledFile(1)));
  const untitledCounter = useRef(home ? 0 : 1);
  // A fase de recuperação da partida (a janela "Flush closed unexpectedly"). Enquanto durar, a fila do argumento espera (startupHold); sem partida de verdade (automação) não há fase.
  const startupHold = useRef(home !== null);
  const [recoveryDialog, setRecoveryDialog] = useState<RecoveryDialogState | null>(null);
  const recoveryAnswer = useRef<((a: RecoveryAnswer) => void) | null>(null);
  /** Documentos restaurados na partida: o argumento que abre depois não devolve o contador do Untitled a 0 (o Untitled-1 restaurado continuaria existindo). */
  const recoveredOnStart = useRef(false);
  /** Qual documento aberto é o da frente: o id de sessão, único na execução e nunca reaproveitado (docCounter). A cópia do palco vale em qualquer documento, mas os símbolos dela são procurados pelo id só no mesmo. */
  const docSerial = useRef(1);
  const docCounter = useRef(1);
  /** Um arraste da Free Transform ou da Eraser, ou um laço do Lasso, está em andamento: o Esc não o cancela (como o original). */
  const transformDragging = useRef(false);
  /** O histórico e o arquivo de antes do último passo gravado: o arraste da Selection que volta ao ponto do aperto retira o passo (onDiscardStep). */
  const discardable = useRef<{ history: History<Snapshot>; file: DocumentFile } | null>(null);

  /**
   * O documento que as ferramentas e o palco enxergam: na edição no lugar, o quadro da camada editada tem o conteúdo do grupo
   * editado e as outras camadas ficam travadas (focusDocument); na cena, o próprio documento. Tudo o que lê ou escreve camada e
   * quadro passa por `view`, `setView` e `updateView`, e o que for escrito volta para o grupo (unfocusDocument).
   */
  const view = useMemo(() => (scope ? focusDocument(doc, scope) : doc), [doc, scope]);
  /**
   * O que o Edit Multiple Frames desenha e deixa pegar no quadro do cursor (null: desligado, âncora com o cursor fora ou tocando). O quadro em
   * que o palco age: o do cursor, ou, na edição no lugar de um grupo de outro keyframe, o keyframe do grupo (scope.frame, o keyFrameId dele).
   */
  const multiAll = useMemo(() => multiFrameView(doc.timelines[0]!, currentFrame, onionState.onion), [doc, currentFrame, onionState.onion]);
  const stageFrame = scope ? scope.frame : currentFrame;
  const setView = (next: Doc) => setDoc(scope ? unfocusDocument(doc, scope, next) : next);
  const updateView = (change: (d: Doc) => Doc) =>
    setDoc((d) => (scope ? unfocusDocument(d, scope, change(focusDocument(d, scope))) : change(d)));
  /** A camada em que o palco age: a do grupo editado, ou a selecionada na Timeline. */
  const activeLayer = stageLayer(scope, layers.current);
  /** O resto da cena esmaecido, o conteúdo em volta do grupo editado e a barra de edição (null na cena). */
  const editing = useMemo<StageEditing | null>(() => {
    if (!scope && symbolLevels.length === 0) return null;
    const inner = symbolLevels.at(-1);
    return {
      layer: scope ? scope.layer : null,
      backdrop: scope ? editBackdrop(doc, scope, multiAll) : { below: [], above: [] },
      outer: symbolBackdrop(rootDoc, symbolLevels),
      // Sem símbolo aberto, a edição de grupo numa tela parte da origem da tela.
      offset: symbolLevels.length === 0 ? [screenMatrix(rootDoc).tx, screenMatrix(rootDoc).ty] : viewSplit(symbolLevels).offset,
      isolated: inner?.mode === 'isolated',
      registration: inner ? ([0, 0] as Point) : null,
      trail: [
        ...symbolTrail(rootDoc, symbolLevels),
        ...(scope ? scopeKinds(doc, scope).map((kind) => ({ kind, label: kind === 'drawingObject' ? 'Drawing Object' : 'Group' })) : []),
      ],
    };
  }, [rootDoc, doc, scope, symbolLevels, multiAll]);

  /**
   * Guarda o estado atual como um passo de Desfazer, antes de uma ação que muda o documento. `action` dá o nome da linha no painel History e
   * diz se o passo soma com o anterior (as setas, stepRecord). `before` troca o que gravar no lugar do atual (campo ausente = o atual):
   * o Lasso grava a seleção do começo do arraste, o arraste de pontos a Subselection de antes do aperto e um segmento da Pen o caminho de antes.
   */
  // Os pixels dos bitmaps do documento (aberto, colado, desfeito): decodifica as mídias novas e o palco desenha de novo quando ficam prontas.
  useEffect(() => {
    void ensureBitmaps(rootDoc, true);
  }, [rootDoc.media, rootDoc.publish]);
  // Os arquivos das fontes dos textos do documento (aberto, colado de outro, desfeito): lê os que faltam e o palco desenha de novo quando chegam.
  useEffect(() => {
    void ensureFonts(rootDoc);
  }, [rootDoc.timelines, rootDoc.library, rootDoc.embeddedFonts, rootDoc.screens]);
  // As fontes embutidas do documento da frente entram no ambiente (só ele é desenhado no palco, na Library e no Properties); a embutida manda sobre a do sistema.
  useEffect(() => {
    setActiveDocumentFonts(rootDoc.embeddedFonts);
  }, [rootDoc.embeddedFonts]);

  const checkpoint = (action: StepAction, before: CheckpointBefore = {}) => {
    // Nenhum passo nasce tocando: a reprodução para no quadro da tela antes de gravar. Exceção: Modify FLA Document, que o original grava sem parar a reprodução.
    if (!before.keepPlaying) playback.halt();
    discardable.current = { history, file };
    // O passo anterior é medido aqui (o estado de antes deste passo é o de depois dele): sealSteps(record(...)).
    setHistory((h) =>
      sealSteps(record(
        h,
        {
          doc: before.real ?? unSceneView(before.doc ? unSymbolView(rootDoc, symbolLevels, before.doc) : rootDoc, sceneTrack.current),
          scenes: sceneTrack,
          sceneMemory,
          symbolLevels: before.real ? [] : symbolLevels,
          selection: before.selection === undefined ? selection : before.selection,
          subselection: before.subselection === undefined ? subselection : before.subselection,
          pen: before.pen === undefined ? pen : before.pen,
          scope: before.real ? null : scope,
          layers: before.layers ?? layers,
          parked,
          frame: before.frame ?? currentFrame,
          cells: before.cells === undefined ? cells : before.cells,
          textEdit: action.startsWith('text.') ? textEdit : null,
          screenChoice: screenSession.choice,
        },
        { ...stepRecord(action), ...(before.replay ? { replay: before.replay } : {}), ...(before.restoresLayers ? { restoresLayers: true as const } : {}), ...(before.redoWith ? { redoWith: before.redoWith } : {}) },
      )),
    );
    if (!before.keepsFile) setFile(markChanged);
  };
  /** O que o Replay repete do último passo gravado (o arraste da Selection e o gesto contínuo de cor só sabem o valor no fim). */
  const annotateReplay = (ops: readonly ReplayOp[]) => setHistory((h) => setLastReplay(h, ops));
  /** O estado de agora como um Snapshot (o que o Desfazer, o Refazer e o trilho trocam). */
  const snapshotNow = (): Snapshot => ({ doc: realDoc, scenes: sceneTrack, sceneMemory, symbolLevels, selection, subselection, pen, scope, layers, parked, frame: currentFrame, cells, textEdit, screenChoice: screenSession.choice });
  /** Encerra a soma das setas: a próxima seta abre uma linha Move nova. O que no original grava uma linha (mudança de seleção, entrar e sair de grupo). */
  const endNudge = () => setHistory(endMerge);

  /**
   * Tudo o que é de um documento aberto e não vai no arquivo (o arquivo é `editor.real`). O da frente vive nos estados do App; os de trás ficam
   * guardados nesta forma (useDocumentTabs) e voltam idênticos (o mesmo History, a mesma seleção levantada, sem fundir).
   */
  /** O que é de cada VISTA: o contexto (cena, símbolo, edição no lugar, quadro) e o zoom e a rolagem (null = vista nova: centrada a 100%). */
  type ViewSlice = { readonly context: ViewContext; readonly stage: StageViewSlice | null };
  type DocumentSession = {
    id: number;
    file: DocumentFile;
    editor: DocumentEditorState;
    history: History<Snapshot>;
    historyPick: HistoryPick;
    /** A cópia do documento: manda no palco e na marca do View > Snapping. */
    snap: SnapSettings;
    /** O Always Show Markers é do programa e fica fora. */
    onion: OnionState['onion'];
    multiStash: MultiFrameStash | null;
    timelineShort: boolean;
    library: LibraryUiState;
  };
  /** Uma sessão de documento novo ou aberto: histórico, seleção, quadro e camada do zero; `view` (o .fla aberto) começa na camada e no quadro atuais do arquivo. */
  const freshSession = (next: Doc, nextFile: DocumentFile, view?: FlaOpenView, opening?: NewDocumentOpening): DocumentSession => {
    const id = ++docCounter.current;
    // As cenas do documento novo; New e o Open de um .nfl começam na primeira, o .fla na cena atual dele (a camada e o quadro de cada uma na memória).
    const track = initialTrack(next, sceneSerial.current, view?.scene ?? 0);
    sceneSerial.current += next.timelines.length;
    return {
      id,
      file: nextFile,
      editor: {
        real: next,
        scenes: track,
        sceneMemory: view ? initialMemories(next, track, view.sceneViews) : new Map(),
        symbolLevels: [],
        symbolMemory: new Map(),
        stage: { selection: null, subselection: null, pen: null, scope: null, layers: singleLayer(view?.layer ?? 0), parked: [], frame: view?.frame ?? 0, cells: null },
        // A apresentação nova abre com o painel "Screen" no Properties (a tela 1 já está escolhida).
        ...(opening?.screenPicked ? { screens: { ...initialScreenSession(), picked: true } } : {}),
      },
      history: emptyHistory<Snapshot>(stepsForUndoLevels(undoLevelsRef.current)),
      historyPick: NO_PICK,
      snap: newDocumentSnap(lastSnap),
      // O onion volta a desligado, 2 e 2, sem âncora.
      onion: onionForNewDocument(INITIAL_ONION_STATE).onion,
      multiStash: null,
      timelineShort: false,
      library: { selected: [], search: '' },
    };
  };
  /** O que o Save e a pergunta de alterações precisam do documento da frente agora (atualizado a cada renderização e já na troca). */
  const liveDocument = useRef<{ id: number; file: DocumentFile; editor: DocumentEditorState } | null>(null);
  /** O documento da frente como o App o guarda agora: o que sai da frente numa troca. `via` decide o que a Pen e a soma das setas deixam. */
  const captureSession = (via: SwitchVia): DocumentSession => {
    const { doc: _doc, ...stage } = framesState;
    return {
      id: docSerial.current,
      file,
      editor: { real: realDoc, scenes: sceneTrack, sceneMemory, symbolLevels, symbolMemory, stage: stageOnLeave(stage, via), screens: screenSession },
      // A troca encerra a soma das setas do documento que sai (como os gestos que só encerram a soma).
      history: endMerge(history),
      historyPick,
      snap: { snapToObjects, snapAlign },
      onion: onionState.onion,
      multiStash,
      timelineShort: timelineView.short,
      library: symbols.stash(),
    };
  };
  /** O estado do editor de agora (o que um documento de trás guardaria), sem stageOnLeave. */
  const editorNow = (): DocumentEditorState => {
    const { doc: _doc, ...stage } = framesState;
    return { real: realDoc, scenes: sceneTrack, sceneMemory, symbolLevels, symbolMemory, stage, screens: screenSession };
  };
  /**
   * Põe o editor na frente: os estados e refs do palco de uma vez, mais os resets de gesto, que valem em qualquer troca (de documento ou de vista). Nenhum passo
   * de Desfazer nem asterisco. `stage` (a fatia da vista: zoom, rolagem, Hide Edges) null = vista nova, centrada a 100%.
   */
  const applyEditor = (editor: DocumentEditorState, fileNow: DocumentFile, id: number, stageSlice: StageViewSlice | null) => {
    // Os ids de mídia são de cada documento: outra aba, New ou Open devolve a barra em bitmap a sólido e esquece o último bitmap (a troca de vista no mesmo documento não).
    if (id !== docSerial.current) setToolbar(toolbarAfterDocumentSwitch);
    docSerial.current = id;
    const { real, scenes, sceneMemory: memory, symbolLevels: levels, symbolMemory: symMemory } = editor;
    // A Pen só continua com a Pen escolhida; a Subselection só com uma ferramenta de caminhos; a seleção (levantada ou não) fica como estava.
    const stage = stageOnReturn(editor.stage, activeTool);
    sceneRef.current = scenes;
    levelsRef.current = levels;
    liveDocument.current = { id, file: fileNow, editor: { ...editor, stage } };
    setRealDoc(real);
    setSceneTrack(scenes);
    setSceneMemory(memory);
    setSymbolLevels(levels);
    setSymbolMemory(symMemory);
    setScreenSession(editor.screens ?? initialScreenSession());
    setSelection(stage.selection);
    setSubselection(stage.subselection);
    setPen(stage.pen);
    setScope(stage.scope);
    setLayers(stage.layers);
    setParked(stage.parked);
    setCurrentFrame(stage.frame);
    setCells(stage.cells);
    // Zoom, rolagem e Hide Edges da vista (null = nova: centrada, desligado).
    viewRef.current?.restore(stageSlice);
    // O modo da Free Transform é do programa mas não atravessa documentos nem vistas; nenhum gesto pendente de uma cai na outra.
    modeEvent({ kind: 'documentSwitch' });
    discardable.current = null;
    paintGesture.current = 'idle';
    colorEffectDrag.current = null;
    filterDrag.current = null;
    transformDragging.current = false;
    // O filme em aba de outro documento ou vista fica inativo (o da frente é este documento).
    setMovieTab((m) => (m && m.active ? { ...m, active: false } : m));
  };
  /** Põe um documento na frente (outro documento): o editor e tudo que é do documento. */
  const applyDocumentSession = (next: DocumentSession, editor: DocumentEditorState, stageSlice: StageViewSlice | null) => {
    applyEditor(editor, next.file, next.id, stageSlice);
    setHistory(next.history);
    setHistoryPick(next.historyPick);
    setFile(next.file);
    setSnapToObjects(next.snap.snapToObjects);
    setSnapAlign(next.snap.snapAlign);
    setOnionState((o) => ({ ...o, onion: next.onion }));
    setMultiStash(next.multiStash);
    timelineView.setShort(next.timelineShort);
    symbols.restore(next.library);
    // Os painéis Library soltos seguem o da frente; os presos ficam.
    libraryPanels.afterFrontChange(next.id);
    // A lista do Find and Replace é do documento (a do outro some); o painel e o que ele lembra ficam.
    findReplace.reset(editor.real);
    // A verificação de ortografia em andamento é do documento: acaba.
    spelling.reset();
  };
  /**
   * Aplica uma vista que entra. De outro documento (`session`): a sessão inteira, com o editor posto no contexto da vista quando ela não é a de onde a
   * sessão saiu. Do mesmo documento (`session` null): só o que é do palco, pelo adoptViewContext; o History, o arquivo, o onion e o resto ficam.
   */
  const applyView = (session: DocumentSession | null, view: ViewSlice, opts: { sameView: boolean }) => {
    if (session !== null) {
      applyDocumentSession(session, opts.sameView ? session.editor : adoptViewContext(session.editor, view.context), view.stage);
      return;
    }
    // A troca encerra a soma das setas, como os gestos que só encerram a soma.
    endNudge();
    applyEditor(adoptViewContext(editorNow(), view.context), file, docSerial.current, view.stage);
  };
  /** Menu, ímã, Ctrl+Shift+/ e o OK do Edit Snapping: mudam a cópia do documento da frente e o último valor escolhido (chooseSnap). */
  const applySnap = (next: { document: SnapSettings; lastChosen: SnapSettings }) => {
    setSnapToObjects(next.document.snapToObjects);
    setSnapAlign(next.document.snapAlign);
    setLastSnap(next.lastChosen);
  };
  const chooseSnapFlag = (which: keyof SnapSettings, on: boolean) => applySnap(chooseSnap({ document: { snapToObjects, snapAlign }, lastChosen: lastSnap }, which, on));
  /** A barra de abas é de VISTAS (Duplicate Window); o contexto e o zoom de cada vista de trás ficam no depósito. */
  const tabs = useDocumentViews<DocumentSession, ViewSlice>(1, {
    capture: captureSession,
    captureView: () => ({ context: viewContextOf(editorNowRef.current()), stage: stageView.stash() }),
    apply: applyView,
    fileOf: (session) => session.file,
    idOf: (session) => session.id,
  });
  const editorNowRef = useRef(editorNow);
  editorNowRef.current = editorNow;
  /** O que cada painel Library mostra, a ordem dos painéis a mais e as Libraries externas abertas. */
  const libraryPanels = useLibraryPanels();
  /** Abre `next` numa aba nova no fim, que vira a da frente (New, Open, Open Recent, o argumento): o de antes continua aberto, sem pergunta. */
  const openDocumentTab = (next: Doc, nextFile: DocumentFile, view?: FlaOpenView, opening?: NewDocumentOpening) => {
    playback.halt();
    const session = freshSession(next, nextFile, view, opening);
    // O Fit in Window da apresentação nova: a vista nasce no modo (o 'reset' da vista nova a ajusta ao palco), sem rolagem lembrada.
    const stage: StageViewSlice | null = opening?.fitInWindow ? { state: { zoom: 100, fitInWindow: true, listName: null }, frame: null, hideEdges: false } : null;
    latestTabs.current.open(session, { context: viewContextOf(session.editor), stage });
    // Todo caminho de abrir passa por aqui (New, Open, Open Recent, argumento, reabrir, MCP, tela): a sessão vazia sai e a tela some.
    if (homeRef.current) {
      latestTabs.current.removeDocument(phantomId.current);
      setHome(null);
    }
  };
  /** O último documento saiu: a sessão vazia entra na frente (antes de o documento sair de trás, como o Untitled novo de antes) e o programa fica sem documento. */
  const enterHome = (lastName: string) => {
    playback.halt();
    const session = freshSession(createDocument(''), NO_DOCUMENT_FILE);
    phantomId.current = session.id;
    latestTabs.current.open(session, { context: viewContextOf(session.editor), stage: null });
    setHome(homeAfterClosingLast(preferencesRef.current.onLaunch, lastName));
  };
  /** Window > Duplicate Window (Ctrl+Alt+K): outra vista do mesmo documento, no fim da barra e na frente, a 100% e centrada, na cena e no quadro de agora. Nenhum passo, nenhum asterisco. */
  const duplicateWindow = () => {
    playback.halt();
    const dup = duplicateViewEditor(editorNowRef.current());
    latestTabs.current.duplicate(++docCounter.current, { context: viewContextOf(dup), stage: null });
  };
  const latestTabs = useRef(tabs);
  latestTabs.current = tabs;
  /** Clique na aba, menus e Ctrl+Tab: a reprodução para no quadro em que estava (voltar não a retoma) e então a vista vira a da frente. */
  const switchDocumentTab = (id: number, via: SwitchVia) => {
    if (id === latestTabs.current.docs.current) return;
    // O halt é síncrono (flushSync): a troca lê o quadro em que a reprodução parou (o capture é o da renderização de depois dele).
    playback.halt();
    latestTabs.current.switchTo(id, via);
  };
  /** Já aberto, Open Recent e o argumento: o documento `doc` vem para a frente pela vista dele usada por último. */
  const activateDocument = (doc: number, via: SwitchVia) => switchDocumentTab(lastUsedView(latestTabs.current.now(), doc) ?? doc, via);
  /** Fecha a vista `view` sem perguntar (há outra vista do documento): o documento e o que é dele ficam. false = era a última aba. */
  const dropView = (view: number): boolean => {
    if (view === latestTabs.current.now().docs.current) playback.halt();
    return latestTabs.current.removeView(view);
  };
  /** Tira o documento `id` com todas as vistas (sem perguntar): o clipboard de quadros de lá esvazia e o filme que ele abriu fecha. false = era o último. */
  const dropDocumentTab = (id: number): boolean => {
    // Tocando, a reprodução para antes: o documento que volta não herda o laço do que fechou.
    if (id === latestTabs.current.documents().current) playback.halt();
    sounds.closeDocument(id);
    // O nome e a posição de antes (o painel preso a ele fica com o nome e "Empty library").
    const openedAt = latestTabs.current.documents().opened.indexOf(id);
    const closedName = (latestTabs.current.documentEntries(liveDocument.current?.file ?? file).find((e) => e.id === id)?.file ?? file).name;
    const removed = latestTabs.current.removeDocument(id);
    if (removed) {
      libraryPanels.afterClose(id, closedName, openedAt, latestTabs.current.documents().current);
      frames.forgetDocument(id);
      dropFrameCacheOwner(id);
      if (movieTabRef.current?.opener === id) window.host?.closeTestMovie?.();
    }
    return removed;
  };
  /** O documento `id` como o Save e a pergunta o enxergam: o da frente pelo estado de agora, o de trás pelo estado guardado. */
  const documentTarget = (id: number): DocumentTarget => {
    const front = () => liveDocument.current!.id === id;
    return {
      id,
      file: () => (front() ? liveDocument.current!.file : latestTabs.current.parked(id)!.file),
      saved: () => savedDocumentOf(front() ? liveDocument.current!.editor : latestTabs.current.parked(id)!.editor),
      setFile: (next) => {
        if (front()) {
          liveDocument.current = { ...liveDocument.current!, file: next };
          setFile(next);
        } else latestTabs.current.updateParked(id, (session) => ({ ...session, file: next }));
      },
    };
  };
  const files = useFileActions({
    // As notas do arquivo aberto (primitivos que viraram Drawing Object) vão ao Output (appendOutputLines vem mais abaixo; só se chama depois de abrir).
    output: (lines) => appendOutputLines(lines),
    openFolder: () => extraOption(preferencesRef.current.extras, 'openFolder'),
    openDocument: openDocumentTab,
    activate: activateDocument,
    target: documentTarget,
    // Sem documento a sessão vazia não conta (Exit, Close All, Save All, Window, Library).
    documents: () => (homeRef.current ? { docs: NO_DOCUMENTS, open: [] } : { docs: latestTabs.current.documents(), open: latestTabs.current.documentEntries(liveDocument.current?.file ?? file) }),
    views: {
      tabs: () => latestTabs.current.now().docs,
      docOf: (view) => latestTabs.current.now().docOf.get(view) ?? view,
      count: (doc) => viewsOfDocument(latestTabs.current.now(), doc).length,
    },
    removeView: dropView,
    removeDocument: dropDocumentTab,
    nextUntitled: () => ++untitledCounter.current,
    untitledCounter: { get: () => untitledCounter.current, set: (n) => void (untitledCounter.current = n) },
    startupHold: () => startupHold.current,
    externalLibraries: {
      paths: () => [...libraryPanels.externals.values()],
      open: (extDoc, path) => {
        const panel = ws.openLibraryPanel('external') as ExternalLibraryPanelId;
        libraryPanels.openExternal(panel, extDoc, path, path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1));
      },
    },
    beforeClose: ws.saveNow,
    releaseStartupUntitled: () => {
      if (!recoveredOnStart.current) untitledCounter.current = untitledCounterAfterStartupOpen(untitledCounter.current);
      // O Untitled-1 da partida sai se ainda intocado (sem caminho, sem asterisco, History vazio): quem começa por um arquivo não fica com ele.
      const startup = latestTabs.current.parked(1);
      if (startup && documentPathOf(startup.file) === null && !startup.file.dirty && startup.history.past.length === 0 && startup.history.future.length === 0) dropDocumentTab(1);
    },
    enterHome,
    noDocument: () => homeRef.current !== null,
    booting: () => homeRef.current === BOOTING,
    // A fila do argumento da partida acabou e nenhum arquivo abriu: a área fica como depois de fechar o último (a tela só com Welcome Screen), ainda com a barra curta.
    afterStartupArguments: () => {
      const h = homeRef.current;
      if (h && h.phase === 'launch' && h.screen === 'empty' && h.lastName === null) setHome({ ...homeAfterClosingLast(preferencesRef.current.onLaunch, null), phase: 'launch' });
    },
    newDocumentDefaults: () => newDocumentDefaults.current,
    newDocumentMemory: () => newDocumentMemory.current,
    rememberNewDocument: (m) => {
      newDocumentMemory.current = m;
      window.host?.setNewDocumentPrefs?.(serializeNewDocumentMemory(m));
    },
    showForMissingFonts: (missing, fileName) => preferencesRef.current.text.showForMissingFonts && !fontWindowSkipped(missing, fileName),
    extrasEnabled: () => preferencesRef.current.extras.enabled,
    fontNamesInEnglish: () => preferencesRef.current.text.showFontNamesInEnglish,
    newDocumentView: (d) => setSwatches(withGridPrefs(setGuideSettings(viewRef.current?.newDocument(d) ?? d, newDocumentGuides.current)), swatchDefaults.current ?? FACTORY_SWATCHES),
  });
  const latestFiles = useRef(files);
  latestFiles.current = files;

  // Export Image. Não é passo de Desfazer nem mexe no documento: a fonte é o documento como o Save o grava, o símbolo em edição e o quadro atual.
  // O pedido do Worker leva o documento e a fonte tirada dele (savedDocument() uma vez só: a Timeline da fonte é a do documento).
  const exporter = useExportActions({
    file,
    exportFolder: () => extraOption(preferencesRef.current.extras, 'exportFolder'),
    source: () => {
      const doc = savedDocument();
      return { doc, source: exportImageSource(doc, hostSymbol(symbolLevels), currentFrame, sceneTrack.current) };
    },
    tell: files.tell,
    // As linhas da Export HTML Canvas vão ao Output (appendOutputLines vem mais abaixo; o gesto só chama depois da exportação).
    output: (lines) => appendOutputLines(lines),
    slideNumber: () => preferencesRef.current.extras.enabled,
  });

  // Export Movie, Publish, Test Movie e a janela Publish Settings. Nenhum é passo de Desfazer; o OK das Publish Settings muda o documento e o asterisco
  // sem passo (keepPublishSettings nos caminhos de restaurar). O documento é o que o Save grava, também na edição de um símbolo.
  const movieTabRef = useRef(movieTab);
  movieTabRef.current = movieTab;
  const publisher = usePublishActions({
    file,
    exportFolder: () => extraOption(preferencesRef.current.extras, 'exportFolder'),
    doc: () => savedDocument(),
    testSceneDoc: () => testSceneDocument(savedDocument(), sceneTrack.current, hostSymbol(symbolLevels)),
    openScene: () => sceneTrack.current,
    apply: (s) => {
      if (setPublishSettings(doc, s) === doc) return;
      setDoc((d) => setPublishSettings(d, s));
      setFile(markChanged);
    },
    openFileInfo: () => printer.openFileInfo(),
    tell: files.tell,
    showOutput: () => ws.showInFront('output'),
    output: (lines) => appendOutputLines(lines),
    testMovieTab: () => (preferencesRef.current.openTestMovieInTabs ? stageAreaBox() : null),
    onTestMovieTab: (title) => setMovieTab({ title, active: true, opener: docSerial.current }),
    slideNumber: () => preferencesRef.current.extras.enabled,
    docKey: () => String(docSerial.current),
  });

  // Page Setup, Print e File Info. Nenhum é passo de Desfazer: o OK do Page Setup e da File Info e o imprimir só marcam o asterisco (keepPageSetup e
  // keepFileInfo nos caminhos de restaurar). O documento é o que o Save grava: Print imprime as cenas também com um símbolo em edição.
  const printer = usePrintActions({
    doc: () => savedDocument(),
    docName: () => file.name,
    applyPageSetup: (s) => {
      if (setPageSetup(doc, s) === doc) return;
      setDoc((d) => setPageSetup(d, s));
      setFile(markChanged);
    },
    applyFileInfo: (info) => {
      if (setFileInfo(doc, info) === doc) return;
      setDoc((d) => setFileInfo(d, info));
      setFile(markChanged);
    },
    printed: () => setFile(markChanged),
    tell: files.tell,
  });

  // O título da janela é o da aba da frente (nome, `:2` da vista e asterisco).
  const frontViewTitle = tabs.entries(file).find((e) => e.id === tabs.docs.current)?.title ?? tabTitle(file);
  // Sem documento o título é só o nome do programa.
  const windowTitle = windowTitleOf(home ? null : frontViewTitle);
  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);

  /**
   * O Desfazer do Create Classic Tween devolve as formas mas deixa os símbolos "Tween N" na Library (keepsLibrary): o presente restaurado
   * recebe de volta os itens que o passo desfeito tinha acrescentado.
   */
  /**
   * O Desfazer, o Refazer e o trilho do History não mexem nas réguas, nos valores da janela Edit Guides nem nas guias (nenhum gesto delas é passo): o documento
   * restaurado fica com os de agora. É no documento raiz: a vista de um símbolo não tem a timeline da cena.
   */
  /** O lado das cenas de um Snapshot (o estado gravado no passo): as cenas, a memória e o estado de palco da atual como memória. */
  const sceneSideOf = (snap: Snapshot): SceneSide => {
    const { doc: real, scenes, sceneMemory: memory, symbolLevels: _levels, screenChoice: _choice, ...stage } = snap;
    return { track: scenes, memory, live: rememberScene({ ...stage, doc: sceneView(real, scenes.current) }) };
  };
  /**
   * O Desfazer, o Refazer e o trilho do History com cenas. O Snapshot guarda o documento de verdade; aqui o passo (ou os passos do trilho) escolhe a cena atual
   * (restoreScenes: o tipo do passo diz qual) e o resultado volta como o root que o resto do restore já usa: `present.doc` passa a ser a vista da cena escolhida. As guias,
   * os contadores de camada e o de cenas ficam os de agora, cada cena pelo id (keepAcrossScenes; as réguas e a janela das guias seguem em keepGuides).
   * `lockScene`: um passo de uma edição de símbolo que já acabou só devolve o documento: a cena de agora continua (restoreDocumentOnly).
   */
  const withScenes = (result: { history: History<Snapshot>; present: Snapshot }, direction: 'undo' | 'redo', lockScene = false) => {
    const snap = result.present;
    const steps: SceneTrailStep[] =
      direction === 'undo'
        ? undoneSteps(history, result.history, snap).reverse().map((u) => ({ kind: u.step.scene, restored: sceneSideOf(u.before) }))
        : result.history.past.slice(history.past.length).map((st, k, all) => ({ kind: st.scene, restored: sceneSideOf(k + 1 < all.length ? all[k + 1]!.state : snap) }));
    const now: SceneSide = { track: sceneTrack, memory: sceneMemory, live: rememberScene(framesState) };
    let scenes: RestoredScenes = steps.length > 0 ? restoreSceneTrail(direction, steps, now) : { track: snap.scenes, memory: snap.sceneMemory, source: 'snapshot', entering: undefined };
    if (lockScene) {
      const at = scenes.track.ids.indexOf(sceneTrack.ids[sceneTrack.current]!);
      scenes = { ...scenes, track: { ids: scenes.track.ids, current: at >= 0 ? at : scenes.track.current }, source: 'live' };
    }
    const nowReal = realDoc;
    const real = keepSceneCounter(nowReal, keepAcrossScenes(nowReal, sceneTrack.ids, snap.doc, snap.scenes.ids, (p, r) => keepGrid(p, keepSwatches(p, keepGuides(p, keepCounters(p, r))))));
    const view = sceneView(real, scenes.track.current);
    let present: Snapshot = { ...snap, doc: view };
    if (scenes.source !== 'snapshot' && !lockScene) {
      const st = enterScene(view, scenes.entering);
      present = { ...present, selection: st.selection, subselection: null, pen: null, scope: null, layers: st.layers, parked: st.parked, frame: st.frame, cells: st.cells };
    }
    sceneRef.current = scenes.track;
    setSceneTrack(scenes.track);
    setSceneMemory(scenes.memory);
    return { result: { history: result.history, present }, scenes };
  };
  const withKeptSymbols = (result: { history: History<Snapshot>; present: Snapshot }) => {
    const undone = undoneSteps(history, result.history, result.present).map((u) => ({ before: u.before.doc, after: u.after.doc, ...(u.step.keepsLibrary ? { keepsLibrary: true as const } : {}) }));
    const kept = keepTweenSymbols(result.present.doc, undone);
    return kept === result.present.doc ? result : { ...result, present: { ...result.present, doc: kept } };
  };

  /**
   * Põe o estado que o Desfazer, o Refazer ou o trilho do History devolveram (`result.present`) no lugar do atual. `deeper`: o passo foi gravado
   * mais fundo que a edição de agora: a Subselection e a Pen dele eram de dentro do grupo e não valem aqui.
   */
  const restore = (restored: { history: History<Snapshot>; present: Snapshot }, deeper: boolean, direction: 'undo' | 'redo') => {
    const { result, scenes } = withScenes(withKeptSymbols(restored), direction);
    // A cena mudou (ou o palco vem da memória dela): a edição no lugar de agora era de outra e sai.
    const sceneChanged = scenes.source !== 'snapshot' || scenes.track.ids[scenes.track.current] !== sceneTrack.ids[sceneTrack.current];
    // Qualquer Ctrl+Z, Ctrl+Y ou salto no History zera o modo da Free Transform, também de um passo que não é dela.
    modeEvent({ kind: 'history' });
    setHistory(result.history);
    // Como no original, qualquer undo ou redo liga o asterisco, mesmo voltando ao desenho salvo.
    setFile(markChanged);
    // Os passos restaurados são dos mesmos níveis de símbolo de agora (planSymbolHistoryStep): a vista deles é a de agora sobre o root gravado.
    const presentView = symbolView(result.present.doc, symbolLevels);
    const settled = settleRestored(presentView, result.present.scope, result.present.selection, scope);
    // O Refazer devolve a seleção múltipla da Free Transform com a caixa alinhada e o ponto no centro.
    if (direction === 'redo') settled.selection = redoneSelection(settled.selection);
    // A caixa de um Distort (o quadrilátero) volta alinhada, com o ponto no centro (ftm-d-twice).
    settled.selection = alignDistortedFrameSelection(settled.selection);
    // Com o Edit Multiple Frames desligado o passo volta em todos os keyframes e só a parte do quadro atual fica selecionada.
    const multiView = settled.selection && multiFrameView(settled.doc.timelines[0]!, settled.selection.frame, onionState.onion);
    const off = settleMultiFrame(settled.doc, settled.selection, multiView);
    const leftMulti = off.selection !== settled.selection;
    settled.doc = off.doc;
    settled.selection = off.selection;
    if (off.stash) setMultiStash(off.stash);
    // Desfazer não devolve os números dos nomes nem das cores das camadas novas: os contadores ficam com o máximo.
    // O Loop Playback é o de agora (não é passo, como os contadores); o Play All Scenes também.
    // O Enable Simple Buttons também é o de agora.
    // O Preview Mode e o Pasteboard também são os de agora.
    const restoredDoc = keepDocumentView(doc, keepFileInfo(doc, keepPageSetup(doc, keepPublishSettings(doc, keepSimpleButtons(doc, keepPlayAllScenes(doc, keepSoundsMuted(doc, keepLoopPlayback(doc, settled.doc))))))));
    const restoredReal = unSceneView(unSymbolView(result.present.doc, symbolLevels, restoredDoc), scenes.track.current);
    setRealDoc(restoredReal);
    setScreenSession((s) => sessionWithChoice(restoredReal, s, result.present.screenChoice));
    // O item selecionado na Library acompanha o que voltou: o símbolo de um Delete desfeito ou de um Convert refeito.
    symbols.afterHistory(doc, restoredDoc);
    // O cursor volta limitado ao fim da linha do tempo restaurada e, na cena com células da Timeline, a seleção do palco é refeita por elas.
    const after = frameAfterRestore(restoredDoc, result.present, settled.selection, !!scope);
    setSelection(after.selection);
    // O passo da Text devolve a sessão de edição e a Text ativa (Ctrl+Z na edição desfaz a Text Change inteira e continua em edição).
    setTextEdit(result.present.textEdit ?? null);
    if (result.present.textEdit) setActiveTool('text');
    // Os caminhos mostrados voltam como estavam antes do passo (só valem com a Subselection e o grupo da Pen).
    setSubselection(!deeper && SHOWS_PATHS_TOOLS.has(activeTool) ? result.present.subselection : null);
    // O caminho da Pen só volta se ainda é o mesmo, aberto; depois de terminado ou fechado, o Desfazer não o reabre.
    setPen(!deeper && activeTool === 'pen' && penAfterHistory(pen?.path ?? null, result.present.pen?.path ?? null) ? result.present.pen : null);
    const placed = after.selection ?? (!deeper && SHOWS_PATHS_TOOLS.has(activeTool) ? result.present.subselection : null);
    // As linhas selecionadas: as gravadas se a estrutura da lista mudou; senão as de agora, ou só a camada da seleção restaurada. Com as células
    // da Timeline refazendo a seleção do palco, as linhas são as gravadas (foram as células que as escolheram).
    // O passo do duplo clique da Eraser troca a atual e o Desfazer e o Refazer a devolvem (restoresLayers).
    const recorded = crossedStep(result.history, direction)?.restoresLayers === true;
    setLayers(
      after.fromCells
        ? layersAfterRestore(restoredDoc, restoredDoc, result.present.layers, result.present.layers, null)
        : layersAfterRestore(doc, restoredDoc, layers, result.present.layers, placed ? placed.layer : null, recorded),
    );
    setParked(result.present.parked);
    // Um Insert Layer ou Delete Layer desfeito dentro da edição no lugar muda o índice da camada editada: ele acompanha o id.
    setScope(sceneChanged ? null : scopeAfterRestore(doc, restoredDoc, scope));
    setCurrentFrame(after.frame);
    setCells(result.present.cells);
    return leftMulti ? { selection: off.selection } : null;
  };

  /**
   * Um passo gravado numa edição de símbolo que já acabou (mais fundo que a de agora, ou noutro símbolo): só o documento volta. A seleção, os caminhos e
   * as células de agora não valem para o documento restaurado e saem; o símbolo editado que deixou de existir leva de volta à cena.
   */
  const restoreDocumentOnly = (restored: { history: History<Snapshot>; present: Snapshot }, direction: 'undo' | 'redo') => {
    const { result, scenes } = withScenes(withKeptSymbols(restored), direction, true);
    modeEvent({ kind: 'history' });
    setHistory(result.history);
    setFile(markChanged);
    const nextRoot = result.present.doc;
    setScreenSession((s) => sessionWithChoice(unSceneView(nextRoot, scenes.track.current), s, result.present.screenChoice));
    const inner = hostSymbol(symbolLevels);
    if (inner !== null && !findSymbol(nextRoot, inner)) {
      applySession(exitSymbolLevels({ root: nextRoot, levels: symbolLevels, state: { ...framesState, doc: symbolView(nextRoot, symbolLevels) }, memory: symbolMemory }, 0));
      return;
    }
    const nextView = keepDocumentView(doc, keepFileInfo(doc, keepPageSetup(doc, keepPublishSettings(doc, keepSimpleButtons(doc, keepPlayAllScenes(doc, keepSoundsMuted(doc, keepLoopPlayback(doc, symbolView(nextRoot, symbolLevels)))))))));
    setRealDoc(unSceneView(unSymbolView(nextRoot, symbolLevels, nextView), scenes.track.current));
    symbols.afterHistory(doc, nextView);
    setSelection(null);
    setTextEdit(null);
    setSubselection(null);
    setPen(null);
    setCells(null);
    setScope(scopeAfterRestore(doc, nextView, scope));
  };

  /**
   * Edit > Undo / Redo: troca o estado atual pelo do histórico e mostra a seleção restaurada. Dentro de uma edição o passo só é restaurado se a edição
   * atual o alcança (planSymbolHistoryStep): o Ctrl+Z para no começo da edição, não desfaz passos da cena nem sai.
   * O passo de dentro de uma edição já fechada volta como se tivesse saído (o grupo selecionado), sem reabrir a edição.
   */
  const step = (direction: 'undo' | 'redo') => {
    // Tocando, o Desfazer para a reprodução antes de desfazer (diferença aceita: o original desfez e seguiu tocando).
    if (!gate('history')) return;
    // Move Frames: o primeiro Ctrl+Z (ou Edit > Undo) logo depois só desarma; o original faz assim.
    if (direction === 'undo') {
      const swallowed = swallowUndo(history);
      if (swallowed) {
        setHistory(swallowed);
        return;
      }
    }
    const target = direction === 'undo' ? history.past.at(-1) : history.future[0];
    const root = scope ? frameContentAt(doc, scope.layer, scope.frame) : undefined;
    const plan = planScreenHistoryStep(direction, target ? { doc: target.state.doc, levels: target.state.symbolLevels, scope: target.state.scope } : undefined, { doc: realDoc, levels: symbolLevels, scope }, root);
    // O passo foi dado noutra tela: o documento do passo já leva a tela dele; a vista (seleção, quadro, camadas) volta com ele.
    if (plan.kind === 'switchScreen') {
      const result = (direction === 'undo' ? undo : redo)(history, snapshotNow());
      if (!result) return;
      restoreAcrossScreens(result, direction);
      return;
    }
    if (plan.kind === 'restore' || plan.kind === 'restoreDocument') {
      const result = (direction === 'undo' ? undo : redo)(history, snapshotNow());
      if (!result) return;
      if (plan.kind === 'restore') restore(result, plan.deeper, direction);
      else restoreDocumentOnly(result, direction);
      return;
    }
    // Sem passo alcançável, o Ctrl+Z no começo da edição do grupo do Ctrl+G sem seleção o desfaz e volta para a cena.
    if (plan.kind === 'exitNewGroup' && scope) {
      const out = exitScope(doc, scope, scope.levels.length - 1, null);
      setDoc(out.doc);
      setScope(out.scope);
      setSelection(out.selection);
      setSubselection(null);
      setPen(null);
    }
  };

  /** O passo restaurado é de outra tela: restore() põe o documento (com a tela dele) e a vista gravada vence o que ele inferiu do documento de agora. */
  const restoreAcrossScreens = (result: { history: History<Snapshot>; present: Snapshot }, direction: 'undo' | 'redo') => {
    const off = restore(result, true, direction);
    setScope(result.present.scope);
    setSelection(off ? off.selection : result.present.selection);
    setLayers(result.present.layers);
    setCurrentFrame(result.present.frame);
    setCells(result.present.cells);
  };
  /**
   * O trilho e o slider do painel History: leva o documento até `position` passos feitos, desfazendo ou refazendo um por vez (travel), com a
   * mesma regra de alcance do Ctrl+Z na edição. Sem nenhum passo alcançável, ir para cima faz o que o Ctrl+Z faria (que trata o
   * grupo vazio do Ctrl+G); ir para baixo não faz nada.
   */
  const goToStep = (position: number) => {
    if (!gate('history')) return;
    const here = { levels: symbolLevels, scope };
    const result = travel(history, snapshotNow(), position, (target, direction) => {
      const kind = planScreenHistoryStep(direction, { doc: target.doc, levels: target.symbolLevels, scope: target.scope }, { ...here, doc: realDoc }, undefined).kind;
      return kind === 'restore' || kind === 'restoreDocument' || kind === 'switchScreen';
    });
    if (result) {
      const direction = position < historyPosition(history) ? 'undo' : 'redo';
      const kind = planScreenHistoryStep(direction, { doc: result.present.doc, levels: result.present.symbolLevels, scope: result.present.scope }, { ...here, doc: realDoc }, undefined).kind;
      if (kind === 'switchScreen') restoreAcrossScreens(result, direction);
      else if (kind === 'restoreDocument') restoreDocumentOnly(result, direction);
      else restore(result, (result.present.scope?.levels.length ?? 0) > (scope?.levels.length ?? 0), direction);
    } else if (position < historyPosition(history)) step('undo');
  };

  /** Solta a seleção (funde no documento, ou no grupo editado) e devolve o documento que as ferramentas veem, já resultante. */
  const commit = (held: { doc: Doc; selection: StageSelection | null } = { doc: view, selection }): Doc => {
    if (!held.selection) return held.doc;
    endNudge();
    // Cada parte solta funde na própria camada; só grupos selecionados: grupos não ficam levantados, o desenho solto já é o do documento.
    const next = commitStageSelection(held.doc, held.selection);
    setView(next);
    setSelection(null);
    return next;
  };

  /**
   * A Timeline: cada gesto das camadas e pastas e o estado das janelas. Recebe o estado do palco e do documento como um bloco só
   * (LayerStageState) e o devolve inteiro, depois de applyTimelineEdit acertar a seleção guardada, a edição no lugar e os índices.
   */
  const framesState: FramesStageState = { doc, selection, subselection, pen, scope, layers, parked, frame: currentFrame, cells };
  // O documento da frente como o Save e a pergunta de alterações o enxergam (a troca de documento o põe já, antes de a renderização chegar).
  {
    const { doc: _doc, ...stage } = framesState;
    liveDocument.current = { id: docSerial.current, file, editor: { real: realDoc, scenes: sceneTrack, sceneMemory, symbolLevels, symbolMemory, stage, screens: screenSession } };
  }
  const setFramesState = (next: FramesStageState) => {
    setDoc(next.doc);
    setSelection(next.selection);
    setSubselection(next.subselection);
    setPen(next.pen);
    setScope(next.scope);
    setLayers(next.layers);
    setParked(next.parked);
    setCurrentFrame(next.frame);
    setCells(next.cells);
  };
  /** O editor em volta da edição de símbolo: o documento de verdade, a pilha de níveis, o estado do palco e a memória por símbolo. */
  const session: SymbolSession = { root: rootDoc, levels: symbolLevels, state: framesState, memory: symbolMemory };
  // View. Nenhum comando dele grava passo de Desfazer nem marca o "*"; a seleção e o caminho da Pen continuam.
  const stageView = useStageView({
    stageApi,
    doc,
    levels: symbolLevels,
    currentFrame,
    savedDoc: () => documentForSaveInSymbol(session),
    selectionBox: () => {
      if (!selection || selection.frame !== currentFrame) return null;
      const box = stageSelectionBox(view, selection);
      if (!box) return null;
      // Numa tela o zoom à seleção parte da origem dela.
      const [ox, oy] = symbolLevels.length === 0 ? [screenMatrix(rootDoc).tx, screenMatrix(rootDoc).ty] : viewSplit(symbolLevels).offset;
      return { minX: box.minX + ox, minY: box.minY + oy, maxX: box.maxX + ox, maxY: box.maxY + oy };
    },
    setDoc: (change) => setDoc(change),
    // O documento ainda intocado (o da partida) adota o último Preview Mode escolhido, como o documento novo.
    onPrefsLoaded: (mode) => {
      if (docSerial.current === 1) setDoc((d) => setPreviewMode(d, mode));
    },
  });
  viewRef.current = stageView;
  const zoom = stageView.zoom;
  // 1 px de tela em px do documento; com unidade física na régua o zoom vale 4/3 (como no StageArea), então não é mais 100 / zoom.
  const screenPx = screenPixel(zoom, unitViewScale(rulerUnitOf(doc)));
  /** Põe a sessão inteira (entrar, sair, trocar de símbolo): o root, a pilha, a memória e o estado do palco, de uma vez. */
  const applySession = (next: SymbolSession) => {
    levelsRef.current = next.levels;
    setRootDoc(next.root);
    setSymbolLevels(next.levels);
    setSymbolMemory(next.memory);
    const { selection: sel, subselection: sub, pen: nextPen, scope: nextScope, layers: nextLayers, parked: nextParked, frame, cells: nextCells } = next.state;
    setSelection(sel);
    setSubselection(sub);
    setPen(nextPen);
    setScope(nextScope);
    setLayers(nextLayers);
    setParked(nextParked);
    setCurrentFrame(frame);
    setCells(nextCells);
  };
  const timeline = useTimelineActions({ state: framesState, setState: setFramesState, checkpoint, commit, endNudge });
  /** Símbolos e Library: a janela Convert to Symbol (F8), o item selecionado na Library, renomear e apagar. */
  const symbols = useSymbolActions({
    documentPath: documentPathOf(file),
    hatchOn: () => hatchOn(preferencesRef.current.extras),
    fonts: () => ({ env: fontEnvironment(), attrs: textAttrs, english: preferencesRef.current.text.showFontNamesInEnglish }),
    state: framesState,
    setState: setFramesState,
    checkpoint,
    discardRedo: () => setHistory(discardFuture),
    rewriteHistory: (f) =>
      setHistory((h) =>
        mapStates(h, (s) => {
          const doc = f(s.doc);
          return doc === s.doc ? s : { ...s, doc };
        }),
      ),
    endNudge,
    // Apagar da Library com a edição de um símbolo aberta: o símbolo editado que some passa a editar outro, isolado (afterLibraryDelete).
    onSymbolsDeleted: (next, before, deleted) => {
      if (symbolLevels.length === 0) return false;
      const beforeRoot = unSymbolView(rootDoc, symbolLevels, before);
      applySession(afterLibraryDelete(updateSymbolSession(session, next), beforeRoot, deleted, 0));
      return true;
    },
  });
  /** A vista da Timeline (tamanho dos quadros, Short, Tinted Frames e a largura da coluna das camadas). */
  const timelineView = useTimelineView();
  /** Window > Toolbars (Main, Controller, Edit Bar): preferência do programa. */
  const toolbars = useToolbars();
  /** Quadros e keyframes: os gestos da grade e da régua, F5, F6, F7, Shift+F5, Shift+F6 e os itens de menu; o aviso da pasta. */
  /** O som: reprodução, arraste, Mute, Esc, Buttons e preview da Library. */
  const sounds = useSounds({
    owner: () => docSerial.current,
    view: () => ({ doc: framesStateNow.current.doc, frame: framesStateNow.current.frame }),
    realDoc: () => realDocNow.current,
  });
  const realDocNow = useRef(realDoc);
  realDocNow.current = realDoc;
  const framesStateNow = useRef(framesState);
  framesStateNow.current = framesState;
  const frames = useFrameActions({
    sounds,
    state: framesState,
    setState: setFramesState,
    checkpoint,
    endNudge,
    host: hostSymbol(symbolLevels),
    warnCycle: () => symbols.showDialog({ kind: 'warning', text: "A symbol can't be placed inside itself.", ok: () => symbols.showDialog(null) }),
    spanBased: () => preferencesRef.current.spanBasedSelection,
    documentId: docSerial.current,
    onCopied: () => stageClip.dropScreens(),
  });
  const openEnvelopeDialog = (effect?: SoundEffect) => {
    const target = envelopeTarget(doc.media ?? [], doc.timelines[0]!, cells);
    if (target) setEnvelopeDialog({ ...target, effect });
  };
  const closeEnvelopeDialog = () => {
    sounds.stopEnvelope();
    setEnvelopeDialog(null);
  };
  /**
   * Shape hints: Show Shape Hints é estado de exibição do programa (fora do documento e do Desfazer; de fábrica desligado): pôr um hint liga, clicar na
   * forma com a Selection e trocar de ferramenta desligam, View e Ctrl+Alt+H alternam. `hintMenu` é o menu do botão direito num marcador.
   */
  const [showShapeHints, setShowShapeHints] = useState(false);
  const [hintMenu, setHintMenu] = useState<{ index: number; x: number; y: number } | null>(null);
  const hints = useHintActions({
    state: framesState,
    setState: setFramesState,
    checkpoint,
    endNudge,
    discardFuture: () => setHistory(discardFuture),
    markChanged: () => setFile(markChanged),
    showHints: () => setShowShapeHints((shown) => hintVisibility(shown, 'add')),
  });
  /** A reprodução: Enter, Step, Rewind, Go To End e o laço que anda o cursor; o aviso de desenhar tocando. */
  const playback = usePlayback({
    state: framesState,
    setState: setFramesState,
    endNudge,
    movie: playsAllScenes(realDoc, symbolLevels.length > 0) ? { lengths: sceneLengths(realDoc), scene: sceneTrack.current, timelines: realDoc.timelines } : null,
    sounds,
    enterScene: (left, to) => enterPlaybackSceneNow(left, to),
  });
  /** O modo não vale tocando (o palco mostra o quadro da reprodução). */
  const multi = playback.playing ? null : multiAll;
  /** Entrar e sair da edição de símbolo, Ctrl+E, arrastar da Library, Ctrl+F8 e Swap. */
  const symbolEditing = useSymbolEditing({ session, applySession, setState: setFramesState, checkpoint, endNudge, halt: () => void playback.halt(), symbols, transition: (t) => stageApi.current?.beginTransition(t) });
  /** Cut, Copy, Paste in Center, Paste in Place, Clear e Duplicate dos objetos do palco: a área de transferência do palco e o passo de cada comando. */
  const applyStageClipboard = (plan: Extract<StageClipboardPlan, { kind: 'step' }>) => {
    // Como nos outros comandos do palco: o Desfazer devolve a camada atual e a seleção de vários quadros.
    checkpoint(plan.action, selection ? stepExtras(selection, plan) : {});
    if (plan.doc !== view) setView(plan.doc);
    setSelection(plan.selection);
    if (plan.current !== null) setLayers(singleLayer(plan.current));
    // Cortar e limpar tiram os quadros selecionados da Timeline, como o Delete (o lápis fica).
    if (plan.action === 'edit.cut' || plan.action === 'edit.clear') setCells(null);
  };
  /** O keyframe em que o Paste grava: no meio de um tween, com o Edit Multiple Frames, o de partida. */
  const pasteFrame = scope ? stageFrame : pasteKeyFrame(view.timelines[0]!, activeLayer, stageFrame, multi);
  const [pasteSpecial, setPasteSpecial] = useState(false);
  const stageClip = useStageClipboard({
    state: { view, selection, layer: activeLayer, frame: stageFrame, keyFrame: pasteFrame, inScope: !!scope },
    apply: applyStageClipboard,
    source: docSerial.current,
    subselection: activeTool === 'subselection',
    host: hostSymbol(symbolLevels),
    viewCenter: () => stageApi.current?.viewCenter() ?? null,
    showDialog: symbols.showDialog,
    endNudge,
    replaySteps: (steps) => pasteSteps(steps),
    pasteScreens: (clip, mode, choice) => pasteScreens(clip, mode, choice),
    warn: (text) => symbols.showDialog({ kind: 'warning', text, ok: () => symbols.showDialog(null) }),
  });
  /**
   * O Paste in Center (Ctrl+V, Edit e o Paste do menu do palco): a imagem que outro programa copiou vence o texto de fora, que vence a área interna.
   * O Paste in Place com imagem de fora não faz nada (o original o desabilita): confere a área de transferência antes.
   */
  const pasteInCenter = (via: 'menu' | 'key', screens: ScreenPasteMode = 'sibling') => {
    void stageClip.pasteExternal(via).then((image) => image || text.pasteSystemText().then((made) => made || stageClip.run('pasteInCenter', via, { screens })));
  };
  const pasteInPlace = (via: 'menu' | 'key') => {
    void (window.host?.hasClipboardImage?.() ?? Promise.resolve(false)).then((image) => {
      if (!image) stageClip.run('pasteInPlace', via);
    });
  };
  const refreshSystemImage = useRef(stageClip.refreshSystemImage);
  refreshSystemImage.current = stageClip.refreshSystemImage;
  /**
   * O Replay do painel History e o Ctrl+V de passos copiados: um passo (a linha `action`, o estado de antes) que roda `ops` na seleção de agora. Tocando, não faz nada
   * (gesto de palco); a barra de cores nunca muda aqui. Devolve se faltou seleção (o aviso é do chamador).
   */
  const replayOps = (ops: readonly ReplayOp[], action: StepAction): { missingSelection: boolean } => {
    if (!gate('stageCommand')) return { missingSelection: false };
    endNudge();
    const run = runReplay(view, selection, ops);
    checkpoint(action, { replay: ops });
    if (run.doc !== view) setView(run.doc);
    setSelection(run.selection);
    followCurrent(run.current);
    return { missingSelection: run.missingSelection };
  };
  /** Ctrl+V com passos copiados (Copy Steps): a linha Paste e, sem seleção, o mesmo aviso da Move. */
  const pasteSteps = (steps: readonly ReplayOp[]) => {
    if (replayOps(steps, 'edit.pasteInCenter').missingSelection) historyActions.notifyNeedsSelection();
  };
  const historyActions = useHistoryActions({
    history,
    pick: historyPick,
    setPick: setHistoryPick,
    replay: replayOps,
    copySteps: stageClip.copySteps,
    // Clear History: a pilha esvazia, sem marcar o documento com * (o documento e a seleção não mudam); o arraste que voltaria à pilha apagada não a devolve.
    clear: () => {
      setHistory(clearHistory);
      setHistoryPick(NO_PICK);
      discardable.current = null;
    },
  });
  /**
   * File > Import: Import to Stage (Ctrl+R) e Import to Library. O passo é "Import" ou "Import to Library" (um por importação, a Library junto no Desfazer); a
   * sequência numerada leva o quadro atual ao último keyframe criado. O Import to Library para a reprodução quando termina (o checkpoint a para).
   */
  /** Soma linhas ao Output e o traz para a frente (como o Test Movie); sem linha nada acontece. */
  const appendOutputLines = (lines: readonly string[]) => {
    if (lines.length === 0) return;
    setOutputLines((o) => appendOutput(o, lines));
    ws.showInFront('output');
  };
  // As falhas que só o decodificador de vídeo descobre vão ao Output (uma linha por vídeo).
  const videoFailureSink = useRef(appendOutputLines);
  videoFailureSink.current = appendOutputLines;
  useEffect(() => {
    const off = onVideoFailure((line) => videoFailureSink.current([line]));
    return () => void off();
  }, []);
  /** O teto de memória do Desfazer (todos os documentos abertos juntos); confere depois de cada passo gravado. */
  const undoCeiling = useUndoCeiling<Snapshot>({
    front: { id: docSerial.current, name: tabTitle(file), history },
    frontSnapshot: snapshotNow,
    setFrontHistory: (from, to) => setHistory((h) => (h === from ? to : h)),
    setFrontPick: setHistoryPick,
    parked: () => Array.from(tabs.now().parked, ([id, p]): CeilingDocument<Snapshot> => ({ id, name: tabTitle(p.session.file), history: p.session.history })),
    updateParked: (id, from, to, removed) => latestTabs.current.updateParked(id, (session) => (session.history === from ? { ...session, history: to, historyPick: shiftPick(session.historyPick, removed) } : session)),
    output: (lines) => appendOutputLines(lines),
    totalMemory: launchInfo.totalMemory,
  });
  useEffect(() => undoCeiling.check(), [history]); // eslint-disable-line react-hooks/exhaustive-deps
  const importer = useImport({
    state: { view, selection, layer: activeLayer, frame: stageFrame, inScope: !!scope },
    apply: (plan: Extract<ImportPlan, { kind: 'step' }>, record: boolean) => {
      // O soltar que criou o documento não grava passo (History vazio), só marca o documento como alterado (o `*` do Untitled).
      if (record) checkpoint(plan.action);
      else setFile(markChanged);
      if (plan.doc !== view) setView(plan.doc);
      setSelection(plan.selection);
      if (plan.frame !== null) {
        setCurrentFrame(plan.frame);
        setCells(null);
      }
    },
    stageEnabled: () => importToStageEnabled(view, activeLayer, stageFrame, playback.isPlaying()),
    viewCenter: () => stageApi.current?.viewCenter() ?? null,
    showDialog: symbols.showDialog,
    endNudge,
    haltPlayback: () => void playback.halt(),
    fps: doc.frameRate,
    output: appendOutputLines,
  });
  /** Arquivos soltos na janela: abrir, Import to Stage ou Import to Library, um passo por arquivo; a regra é de core/fileDrop.ts. */
  useFileDrop({
    hasDocument: () => home === null,
    layerBlocked: () => dropLayerBlocked(view, activeLayer),
    modalOpen: () => modalOpen || document.querySelector('.modal-backdrop') !== null,
    haltPlayback: () => void playback.halt(),
    // Síncrono: o import seguinte lê a timeline de fora do grupo (o estado de depois da saída), não a do render que soltou.
    leaveGroup: () => flushSync(() => exitTo(0)),
    files,
    importer,
  });
  /** O Swap. do Properties de um bitmap: a janela Swap Bitmap; o OK troca o bitmap da instância e grava "Swap Symbol". */
  const bitmapTarget = bitmapSwapTarget(view, selection, stageFrame);
  const openSwapBitmap = () => {
    const t = bitmapSwapTarget(view, selection, stageFrame);
    if (!t) return;
    playback.halt();
    symbols.showDialog({
      kind: 'swapBitmap',
      doc: view,
      items: swapBitmapItems(view, t.mediaId),
      cancel: () => symbols.showDialog(null),
      ok: (id) => {
        symbols.showDialog(null);
        const swapped = swapBitmap(view, stageFrame, t, id);
        if (!swapped) return;
        endNudge();
        checkpoint('bitmap.swap');
        setView(swapped);
      },
    });
  };
  /** Painel Align, Modify > Align e Ctrl+Alt+1 a 9: o passo "Align", "Distribute", "Match Size" ou "Space" antes de mudar a vista, só se algo foi alvo. */
  const align = useAlign({
    state: { view, selection, frame: stageFrame, inSymbol: symbolLevels.length > 0, basis: viewSplit(symbolLevels).linear },
    apply: (cmd, edit) => {
      checkpoint(alignStepAction(cmd), selection ? stepExtras(selection, edit) : {});
      if (edit.doc !== view) setView(edit.doc);
      setSelection(edit.selection);
      followCurrent(edit.current);
    },
    endNudge,
  });
  /**
   * Painel Transform, o cadeado do W/H do Properties (o mesmo Constrain) e Modify > Transform > Scale and Rotate.: cada campo, Reset, Duplicate e a janela são um
   * passo ("Transform"; Remove "Reset Transformation"; Duplicate "Duplicate" e "Transform"). O arraste do número mostra ao vivo e grava um passo ao soltar.
   */
  const tpanel = useTransformPanel({
    state: { view, selection, frame: stageFrame },
    apply: (action, edit, before) => {
      // Scale and Rotate... é um comando do palco (várias camadas: a atual muda e o Desfazer a devolve).
      if (action === 'transform.scaleAndRotate') {
        stageCommand(edit, action);
        return;
      }
      const from = before?.selection ?? selection;
      checkpoint(action, { ...(before ? { doc: before.doc, selection: before.selection } : {}), ...(from ? stepExtras(from, edit) : {}) });
      setView(edit.doc);
      setSelection(edit.selection);
      followCurrent(edit.current);
    },
    live: (edit) => {
      setView(edit.doc);
      setSelection(edit.selection);
    },
    gate: () => gate('stageCommand'),
    endNudge,
  });
  /**
   * Painel Info: W, H, X e Y da seleção (cada campo aplicado é um passo, "Scale" ou "Move") e o botão de registro (preferência do programa, sem passo).
   * A cor e o ponto do mouse não passam pelo estado do App: o palco os põe no armazém do painel.
   */
  const info = useInfoPanel({
    state: { view, selection, frame: stageFrame },
    apply: (action, edit) => {
      endNudge();
      checkpoint(action, selection ? stepExtras(selection, edit) : {});
      setView(edit.doc);
      setSelection(edit.selection);
      followCurrent(edit.current);
    },
    gate: () => gate('stageCommand'),
  });
  /**
   * Document Properties: a janela Modify > Document., o FPS, o Size e o Stage do Properties e o fps da Timeline. Cada gesto é um passo "Modify FLA Document",
   * gravado sem parar a reprodução; o Match Contents que anda o conteúdo age no documento (todas as cenas), solta a seleção do palco e recentra a vista.
   */
  const applyDocProps = (change: DocumentPropertiesChange, before?: Doc) => {
    endNudge();
    checkpoint('document.modify', { keepPlaying: true, ...(before ? { doc: before } : {}) });
    if (change.moveContent) {
      // As seleções levantadas que as outras cenas lembram são fundidas antes (o conteúdo de todas as cenas anda).
      const settled = settleRememberedScenes(unSceneView(documentForSaveInSymbol(session), sceneTrack.current), sceneTrack, sceneMemory);
      setSceneMemory(settled.memory);
      setRealDoc(unSceneView(applyDocumentProperties(sceneView(settled.doc, sceneTrack.current), change), sceneTrack.current));
      // O desenho inteiro andou: pontos da Subselection e caminho da Pen guardados ficariam no lugar velho.
      setSelection(null);
      setSubselection(null);
      setPen(null);
      setContentsMoved((n) => n + 1);
    } else setRootDoc((root) => applyDocumentProperties(root, change));
  };
  const docProps = useDocumentProperties({
    doc,
    dialogDoc: () => documentForSaveInSymbol(session),
    apply: applyDocProps,
    preview: (change: DocumentPropertiesChange) => setRootDoc((root) => applyDocumentProperties(root, change)),
    tell: files.tell,
    // O Untitled-1 da partida (sem caminho, sem passo e sem alteração) nasce com o padrão guardado.
    onLoaded: (prefs) => {
      if (file.path || file.dirty || history.past.length > 0) return;
      // O Save Default das guias também vale para ele.
      // O Save Default da grade e da Edit Snapping, com o último Snap to grid, também.
      setRootDoc((root) => setSnapAlignSettings(setGridSettings(setGuideSettings(root, prefs.guides), newDocumentGrid(prefs.grid, prefs.gridSnap)), prefs.snapAlign));
      if (JSON.stringify(prefs.defaults) === JSON.stringify(FACTORY_DOCUMENT_DEFAULTS)) return;
      // A lista de swatches já aplicada ao root (leitura independente) vai junto, senão voltaria à fábrica.
      setRootDoc((root) =>
        setSnapAlignSettings(setGridSettings(setSwatches(setGuideSettings(createDocument(file.name, prefs.defaults), guideSettingsOf(root)), swatchesOf(root)), gridSettingsOf(root)), snapAlignSettingsOf(root)),
      );
    },
  });
  newDocumentDefaults.current = docProps.prefs.defaults;
  newDocumentGuides.current = docProps.prefs.guides;
  newDocumentPrefs.current = docProps.prefs;
  /**
   * Edit > Preferences: a janela, o arquivo do programa e o que mora no App. O OK não grava passo de Desfazer nem marca o documento; o Undo levels novo vale
   * para o histórico de agora (setUndoLevels, não corta nada) e para os documentos novos.
   */
  const preferences = usePreferences({
    tell: files.tell,
    originalInterface: launchInfo.originalInterface === true,
    applied: (prev, next) => {
      // A ferramenta Text começa com a orientação guardada; só a partida (a primeira leitura do arquivo) a muda, o OK com o programa aberto não.
      const startup = !textStartApplied.current;
      if (startup) {
        textStartApplied.current = true;
        setTextAttrs((a) => (a === TEXT_TOOL_FACTORY ? textToolStart(next) : a));
      }
      // O Hinting padrão do traço novo: a barra parte com ele e o troca quando o valor efetivo muda; entre uma mudança e outra o Properties manda (sem passo de Desfazer: a barra não é documento).
      const hinting = strokeHintingAfterPrefs(prev, next, startup);
      if (hinting !== null) setToolbar((t) => toolbarWithHinting(t, hinting));
      undoLevelsRef.current = next.undoLevels;
      // A escala da interface muda ao vivo pelo main (zoom da página); a da partida é do main, a leitura do arquivo na partida não manda nada (o e2e parte de 100% com 200% gravado).
      const scale = startup ? null : interfaceScaleChange(prev, next);
      if (scale !== null) void window.host?.setInterfaceScale?.(scale);
      if (next.undoLevels !== prev.undoLevels) setHistory((h) => setUndoLevels(h, next.undoLevels));
      // Welcome Screen no OK com a área vazia mostra a tela na hora (a partida decide a dela pelo launchPlan).
      if (launched.current) setHome(homeAfterPrefs(homeRef.current, next.onLaunch));
    },
  });
  preferencesRef.current = preferences.prefs;
  // O que a interface esconde (a caixa "Hide features unavailable" valendo): o Tools, os menus, as teclas, o menu do palco e os painéis (UnavailableContext).
  const hideUnavailable = hideUnavailableOf(preferences.prefs);
  const u = useMemo(() => unavailableOf(hideUnavailable), [hideUnavailable]);
  const hiddenIds = useMemo(() => hiddenShortcutIds(u), [u]);
  const menus = useMemo(() => pruneMenus(MENUS, u.menuItems), [u]);
  // Os lugares do Tools (Edit > Customize Tools Panel) e o que cada um mostra; sem as ferramentas escondidas.
  const toolsPanel = useToolsPanel({ activeTool: () => activeToolRef.current, hidden: u.tools });
  // A ferramenta ativa que sumiu do Tools volta para a Selection (sem passo de Desfazer).
  useEffect(() => {
    const t = toolAfterHiding(activeToolRef.current, u.tools);
    if (t !== activeToolRef.current) selectTool(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando o conjunto escondido muda
  }, [u]);
  // O tema da interface (a escolha das Preferences, o sistema e o lote são regra do core; o hook só aplica e avisa quem pinta canvas).
  const uiTheme = useUiTheme(themePrefOf(preferences.prefs), preferences.loaded, launchInfo.theme ?? 'dark');
  // A partida. Com as preferências lidas, decide o que a janela mostra (launchPlan): a tela inicial, a área vazia, o Untitled-1 do tipo lembrado ou os documentos da
  // última sessão; o argumento (arquivo na linha de comando) vence tudo e abre pelo caminho. Só vale com a janela ainda no BOOTING (um arquivo que abriu antes manda).
  useEffect(() => {
    if (!preferences.loaded) return;
    if (launched.current || !homeRef.current) {
      startupHold.current = false;
      return;
    }
    launched.current = true;
    void (async () => {
      const api = window.host;
      const [state, lastText, memoryText] = await Promise.all([api.getLaunchState(), api.getLastDocuments(), api.getNewDocumentPrefs?.() ?? Promise.resolve(null)]);
      // Antes da tela inicial, as cópias de recuperação de uma queda (ou de um Later); os arquivos pedidos abrem depois.
      try {
        await runRecoveryStart();
      } catch {
        // uma falha ao listar ou abrir as cópias não impede a partida: elas continuam no disco para a próxima abertura
      } finally {
        startupHold.current = false;
        setRecoveryDialog(null);
      }
      const plan = launchPlan({ onLaunch: preferencesRef.current.onLaunch, startupFiles: state.startupFiles, lastDocuments: parseLastDocuments(lastText), newDocumentMemory: parseNewDocumentMemory(memoryText) });
      if (homeRef.current !== BOOTING) return;
      if (plan.kind === 'welcome') setHome({ ...BOOTING, screen: 'welcome' });
      else if (plan.kind === 'newDocument') void latestFiles.current.createFromWelcome(plan.request);
      else if (plan.kind === 'reopen') void latestFiles.current.reopenLastDocuments(plan.paths);
    })();
  }, [preferences.loaded]);
  /** A janela da lista e o que cada resposta faz (Restore abre as abas com `*` e liga cada uma ao original; Discard apaga; Later guarda). */
  async function runRecoveryStart() {
    const api = window.host;
    const rows = recoveryRows(await api.recoveryList());
    if (rows.length === 0) return;
    let step: RecoveryStep = { kind: 'dialog', state: { rows, confirming: false } };
    while (step.kind === 'dialog') {
      const current: RecoveryDialogState = step.state;
      setRecoveryDialog(current);
      const answer = await new Promise<RecoveryAnswer>((resolve) => {
        recoveryAnswer.current = resolve;
      });
      step = recoveryDialogStep(current, answer);
    }
    recoveryAnswer.current = null;
    setRecoveryDialog(null);
    if (step.kind === 'discard') await api.recoveryDiscard(step.keys);
    else if (step.kind === 'restore') {
      const opened = await latestFiles.current.restoreRecovered(step.rows);
      if (opened.length > 0) recoveredOnStart.current = true;
      // Com o Auto-Recovery desligado a cópia antiga não teria quem a trocasse: sai agora; ligado, a primeira cópia nova a substitui (uma queda logo depois não perde nada).
      if (autoRecoveryOf(preferencesRef.current.extras).enabled) for (const o of opened) autoRecovery.restored(o.id, o.key);
      else await api.recoveryDiscard(opened.map((o) => o.key));
    }
  }
  // A lista de recentes da tela é montada quando ela aparece (e quando a lista do Open Recent chega): só os arquivos que existem, no máximo 8. Fica parada enquanto a
  // tela estiver na frente: o arquivo apagado depois continua nela e o clique não abre nada (openFromWelcome).
  const welcomeShown = home?.screen === 'welcome';
  useEffect(() => {
    if (!welcomeShown) return;
    let alive = true;
    const recent = files.recent;
    void window.host.pathsExist(recent).then((present) => {
      if (alive) setWelcomeRecent(welcomeRecentItems(recent, (p) => present[recent.indexOf(p)] === true));
    });
    return () => {
      alive = false;
    };
  }, [welcomeShown, files.recent]);
  // A exportação pela linha de comando (a janela escondida do modo): abre o arquivo sem aba, troca os textos e entrega o arquivo ao main. A tela de boas-vindas nunca deve aparecer aqui; a sonda do e2e confere.
  const welcomeSeen = useRef(false);
  if (welcomeShown) welcomeSeen.current = true;
  useCliRun({ enabled: launchInfo.cli === true, prefsLoaded: preferences.loaded, loadQuiet: files.loadQuiet, slideNumber: () => preferencesRef.current.extras.enabled, welcomeShown: () => welcomeSeen.current });
  // O servidor MCP: a foto estável do documento da frente (a de antes do arraste) e o estado do servidor para a janela Preferences.
  const mcpFront = useMcpFrontSnapshot(liveDocument.current);
  // Auto-Recovery. O documento da frente é lido pela foto estável (a de antes do arraste); os de trás, pelo estado guardado.
  const autoRecovery = useAutoRecovery({
    options: () => autoRecoveryOf(preferencesRef.current.extras),
    documents: () =>
      homeRef.current
        ? { docs: NO_DOCUMENTS, fileOf: () => NO_DOCUMENT_FILE }
        : { docs: latestTabs.current.documents(), fileOf: (id) => (liveDocument.current?.id === id ? liveDocument.current.file : (latestTabs.current.parked(id)?.file ?? NO_DOCUMENT_FILE)) },
    editorOf: (id) => {
      const snap = mcpFront.current;
      if (snap?.id === id) return snap.editor;
      if (liveDocument.current?.id === id) return liveDocument.current.editor;
      return latestTabs.current.parked(id)!.editor;
    },
  });
  // Salvar, Save As, Save All, Revert, fechar, Don't Save e o MCP mudam a lista de documentos ou o asterisco: o plano roda na hora (apagar a cópia não espera o relógio de 1 s).
  const recoverySignature = home ? '' : latestTabs.current.documentEntries(file).map((e) => `${e.id}:${e.file.dirty}`).join(',');
  useEffect(() => autoRecovery.sync(), [recoverySignature]);
  // e2e: a cópia forçada de todo documento com asterisco (ação autoRecoveryNow).
  useEffect(() => window.host?.onRecoveryNow?.((id) => void autoRecovery.copyNow().then((r) => window.host.recoveryNowDone(id, r))), []);
  /** O mundo do MCP: sem documento nada está aberto (as ferramentas de documento respondem "No document is open."; as de criar e abrir funcionam). */
  const mcpWorldOf = (snapshot: typeof mcpFront.current) => (homeRef.current ? { documents: [], front: null } : buildMcpWorld(latestTabs.current.documents(), snapshot, liveDocument.current, (id) => latestTabs.current.parked(id)));
  /**
   * O corpo do onSelectionChange do StageArea: a seleção e, com algo selecionado na cena, o trecho dele na Timeline (o aperto já tirou as células). Um objeto
   * selecionado no palco seleciona na Timeline o trecho dele; com o Edit Multiple Frames as células viram os trechos de todos
   * os keyframes com algo selecionado.
   */
  const selectOnStage = (sel: PlacedSelection | null) => {
    setSelection(sel);
    if (sel && !scope) setCells(multi ? stageSelectionCells(doc.timelines[0]!, sel) : (c) => c ?? stageSpanCells(doc.timelines[0]!, sel.layer, mainKeyFrame(sel)));
  };
  /** Um passo como o do gesto da interface: encerra a soma das setas, termina o caminho da Pen aberto, grava e aplica. */
  const applyMcpEdit = (e: McpEdit) => {
    endNudge();
    if (pen) setPen(null);
    if (e.action) checkpoint(e.action, { ...(e.committed ? { doc: e.committed, selection: null } : {}), ...(e.replay ? { replay: e.replay } : {}) });
    if (e.view !== view) setView(e.view);
    selectOnStage(e.selection);
    if (e.current !== null) setLayers(singleLayer(e.current));
    if (e.clearCells) setCells(null);
    if (e.symbolId) symbols.selectLibraryItems([e.symbolId]);
    if (e.output) appendOutputLines(e.output);
  };
  /** O que impede o MCP de mexer agora, como a interface impede o gesto (janela aberta, arraste do mouse, texto em edição, reprodução). */
  const mcpBusyNow = (): McpBusy | null => (modalOpen ? 'modal' : mcpFront.dragging() || transformDragging.current ? 'drag' : textEdit ? 'textEdit' : playback.isPlaying() ? 'playing' : null);
  /** Uma ferramenta de edição do MCP com o estado de agora (o App é quem sabe a barra, o Object Drawing, a Text e se há janela ou arraste). */
  const mcpEdit = (name: string, args: Readonly<Record<string, unknown>>, pre?: McpPreRead): McpOutcome<McpEdit> | null => {
    const world = mcpWorldOf(null);
    const busy = mcpBusyNow();
    const out = runEditTool(
      world,
      { toolbar, objectDrawing, textAttrs, fonts: fontEnvironment(), contactSensitive: preferencesRef.current.contactSensitive, now: Math.floor(Date.now() / 1000), busy, ...pre },
      name,
      args,
    );
    if (out?.ok) applyMcpEdit(out.value);
    return out;
  };
  /**
   * Um passo da Timeline como o do gesto: encerra a soma das setas, grava com o estado de antes do comando (o das células escolhidas, como depois do
   * clique da interface) e aplica o de depois com o mesmo setFramesState. go_to_frame (sem passo) só muda o estado. Document Properties grava sem parar a
   * reprodução. stopFirst, scene e playback são do mcpActions.
   */
  const applyMcpTimeline = (e: McpTimelineEdit) => {
    if (e.kind === 'document') return applyDocProps(e.change);
    if (e.kind !== 'state') return;
    endNudge();
    if (e.action) checkpoint(e.action, { doc: e.before.doc, selection: e.before.selection, subselection: e.before.subselection, pen: e.before.pen, layers: e.before.layers, cells: e.before.cells, frame: e.before.frame });
    setFramesState(e.after);
  };
  /** Uma ferramenta da Timeline do MCP com o estado de agora. */
  const mcpTimeline = (name: string, args: Readonly<Record<string, unknown>>): McpOutcome<McpTimelineEdit> | null => {
    const world = mcpWorldOf(null);
    const out = runTimelineTool(world, { busy: mcpBusyNow(), now: Math.floor(Date.now() / 1000) }, name, args);
    if (out?.ok) applyMcpTimeline(out.value);
    return out;
  };
  /** Uma ferramenta dos slides do MCP com o estado de agora, aplicada como o gesto do Screen Outline (sem levar o foco do teclado ao painel). */
  const mcpSlides = (name: string, args: Readonly<Record<string, unknown>>): McpOutcome<McpSlideEdit> | null => {
    const out = runSlideTool(mcpWorldOf(null), { busy: mcpBusyNow(), fileBusy: files.mcp.busy() }, name, args);
    if (out?.ok) {
      const e = out.value;
      if (e.kind === 'select' || e.kind === 'tree' || e.kind === 'rename') endNudge();
      // As funções de tela são declaradas mais abaixo no corpo: o MCP só as chama depois da renderização.
      if (e.kind === 'select') pickScreen(e.id, true);
      else if (e.kind === 'rename') renameScreenCommand(e.edit.id, screenById(e.edit.doc, e.edit.id)!.name);
      else if (e.kind === 'tree') runScreenEdit(e.make);
    }
    return out;
  };
  const mcp = useMcpActions(
    {
      world: () => mcpWorldOf(mcpFront.current),
      edit: mcpEdit,
      timeline: mcpTimeline,
      slides: mcpSlides,
      // goToScene é declarada mais abaixo no corpo: o laço de fora só a chama depois da renderização.
      goToScene: (index) => goToScene(index),
      play: () => {
        if (!playback.isPlaying()) playback.toggle();
      },
      stop: () => void playback.halt(),
      isPlaying: () => playback.isPlaying(),
      textAttrs: (args) => addTextAttrs(textAttrs, fontEnvironment(), args),
      // Nenhum passo de Desfazer (New e Open abrem uma aba, Save tira o asterisco, exportar não mexe no documento).
      files: {
        // Com só a janela de progresso de uma exportação aberta, o export_image e o export_movie entram na fila de exportação (runFileTool).
        env: () => ({ busy: mcpBusyNow(), fileBusy: files.mcp.busy(), platform: window.host.platform, exporting: exportProgressOpen && !otherModalOpen, slideNumber: preferencesRef.current.extras.enabled }),
        newDocument: files.mcp.newDocument,
        open: files.mcp.open,
        save: files.mcp.save,
        close: files.mcp.close,
        output: (lines) => appendOutputLines(lines),
      },
    },
    preferences.prefs.extras,
    preferences.loaded,
  );
  // A Font mapping default das Preferences é o que "System Default Font" quer dizer (o ambiente de fontes a lê).
  useEffect(() => {
    setFontDefaults(preferences.prefs.text.fontMappingDefault, preferences.prefs.text.fontMappingDefaultStyle);
  }, [preferences.prefs.text.fontMappingDefault, preferences.prefs.text.fontMappingDefaultStyle]);
  // Réguas e guias. Tudo é do documento raiz (setRootDoc: a lente do símbolo não leva as guias do dono) e nenhum gesto grava passo de Desfazer nem linha do History;
  // o "*" só nos gestos de GUIDE_GESTURE_MARKS_CHANGED (criar, mover, tirar e o OK da janela).
  const guideChange = (gesture: GuideGesture, change: (root: Doc) => Doc) => {
    setRootDoc(change);
    if (GUIDE_GESTURE_MARKS_CHANGED[gesture]) setFile(markChanged);
  };
  const guidesPlaced = useMemo(() => guidesInView(rootDoc, symbolLevels), [rootDoc, symbolLevels]);
  const [guidesDialog, setGuidesDialog] = useState<GuidesDialogState | null>(null);
  const guidesProps = {
    rulers: rulersOn(rootDoc),
    origin: rulerOrigin(symbolLevels),
    settings: guideSettingsOf(rootDoc),
    placed: guidesPlaced,
    valueAt: (direction: 'horizontal' | 'vertical', p: Point) => guideValueFromView(levelsRef.current, direction, p),
    onCreate: (direction: 'horizontal' | 'vertical', at: number) => guideChange('create', (d) => addGuide(d, guideOwner(levelsRef.current), { direction, at })),
    onMove: (index: number, at: number) => guideChange('move', (d) => moveGuide(d, guideOwner(levelsRef.current), index, at)),
    onRemove: (index: number) => guideChange('remove', (d) => removeGuide(d, guideOwner(levelsRef.current), index)),
    snapOf: (pixel: number) => guideSnapOf(rootDoc, symbolLevels, pixel),
  };
  // A grade, o Snap to Grid, o Snap to Pixels e a Edit Snapping. A grade e os valores avançados são do documento raiz (setRootDoc); nenhum gesto grava passo de Desfazer nem
  // linha do History, e só os dois OK marcam o "*" (GRID_GESTURE_MARKS_CHANGED). Show over objects e o modo da Edit Snapping são do programa (docProps.prefs).
  const gridChange = (gesture: GridGesture, change: (root: Doc) => Doc) => {
    setRootDoc(change);
    if (GRID_GESTURE_MARKS_CHANGED[gesture]) setFile(markChanged);
  };
  const gridProps = { settings: gridSettingsOf(rootDoc), over: docProps.prefs.gridOver, pixels: snapToPixels, align: snapAlignSettingsOf(rootDoc) };
  const [gridDialog, setGridDialog] = useState<{ dialog: GridDialogState; focus: 'horizontal' | 'vertical' | null } | null>(null);
  const [snappingDialog, setSnappingDialog] = useState<{ dialog: EditSnappingState; focus: 'stageBorder' | 'spacingH' | 'spacingV' | null } | null>(null);
  /** O aviso de um campo recusado: a janela continua aberta e, depois de fechar o aviso, o campo ganha o foco. */
  const refuse = async <T extends { focus: unknown }>(set: (fn: (d: T | null) => T | null) => void, alert: string, field: T['focus']) => {
    set((d) => d && { ...d, focus: null });
    await files.tell(alert);
    set((d) => d && { ...d, focus: field });
  };
  const okGrid = () => {
    const d = gridDialog?.dialog;
    if (!d) return;
    const r = confirmGridDialog(rootDoc, d);
    if (!r.ok) {
      void refuse(setGridDialog, r.alert, r.field);
      return;
    }
    setGridDialog(null);
    gridChange('gridOk', (root) => {
      const out = confirmGridDialog(root, d);
      return out.ok ? out.doc : root;
    });
    docProps.rememberGridSnap(d.snap);
  };
  const saveGridDefault = () => {
    const d = gridDialog?.dialog;
    if (!d) return;
    const r = gridDialogDefaults(d);
    if (!r.ok) {
      void refuse(setGridDialog, r.alert, r.field);
      return;
    }
    docProps.saveGridDefault(r.defaults);
  };
  const okSnapping = () => {
    const d = snappingDialog?.dialog;
    if (!d) return;
    const r = confirmEditSnapping(d);
    if (!r.ok) {
      void refuse(setSnappingDialog, r.alert, r.field);
      return;
    }
    setSnappingDialog(null);
    // As cinco caixas são o mesmo estado do menu: Snap Align e Objects são do documento (e o último escolhido), Pixels do programa; Grid e Guides, do documento.
    applySnap(chooseSnap(chooseSnap({ document: { snapToObjects, snapAlign }, lastChosen: lastSnap }, 'snapAlign', r.flags.snapAlign), 'snapToObjects', r.flags.objects));
    setSnapToPixels(r.flags.pixels);
    gridChange('snappingOk', (root) => applySnappingToDocument(root, r.flags, r.align));
    docProps.rememberGridSnap(r.flags.grid);
  };
  const saveSnappingDefault = () => {
    const d = snappingDialog?.dialog;
    if (!d) return;
    const r = confirmEditSnapping(d);
    if (!r.ok) {
      void refuse(setSnappingDialog, r.alert, r.field);
      return;
    }
    // O Snap Align e o Snap to Pixels já sobrevivem ao documento novo: só os campos avançados precisam ser guardados.
    docProps.saveSnapAlignDefault(r.align);
  };
  /**
   * O portão de cada gesto durante a reprodução (PLAYBACK_EFFECTS): devolve se o gesto age. Parado ou 'continue', age; 'stopThenAct' para no quadro da
   * tela e age; 'ignore' não age e a reprodução segue. 'toggle' e 'escape' (que só param) não passam por aqui.
   */
  const gate = (gesture: PlaybackGesture): boolean => {
    if (!playback.isPlaying()) return true;
    const effect = PLAYBACK_EFFECTS[gesture];
    if (effect === 'ignore') return false;
    if (effect === 'stopThenAct') playback.halt();
    return true;
  };
  // ---- cenas (Insert > Scene, Edit Scene, View > Go to e o painel Scene) ----
  // Cada gesto de cena grava um passo (checkpoint antes, com o tipo no passo); trocar de cena (Edit Scene, Go to, clique no painel, o aperto que antecede o arraste) não
  // grava nada. A regra vive em core/scenes.ts; aqui só se põe o resultado.
  /** O que sai da cena atual: a edição de símbolo e a no lugar fecham, a seleção (também a levantada) fica lembrada; `edited` = havia edição (a vista vai a Show Frame). */
  const leavingScene = () => {
    const exited = exitSymbolLevels(session, 0);
    const left = leaveScene(exited.state);
    const memory = new Map(sceneMemory);
    memory.set(sceneTrack.ids[sceneTrack.current]!, left.memory);
    return { real: unSceneView(left.doc, sceneTrack.current), memory, symbolMemory: exited.memory, edited: left.exitedEdit || symbolLevels.length > 0 };
  };
  /** Põe a cena que fica atual: o documento, a trilha, a memória e o palco que a cena lembrava (enterScene confere o que ainda vale). */
  const enteringScene = (real: Doc, track: SceneTrack, memory: Map<number, SceneMemory>, entering: SceneMemory | undefined, symbolMemory: SymbolMemories, edited: boolean, entered?: StageViewState) => {
    memory.delete(track.ids[track.current]!);
    const stage = entered ?? enterScene(sceneView(real, track.current), entering);
    sceneRef.current = track;
    levelsRef.current = [];
    setRealDoc(real);
    setSceneTrack(track);
    setSceneMemory(memory);
    setSymbolLevels([]);
    setSymbolMemory(symbolMemory);
    setSelection(stage.selection);
    setSubselection(null);
    setPen(null);
    setScope(null);
    setLayers(stage.layers);
    setParked(stage.parked);
    setCurrentFrame(stage.frame);
    setCells(stage.cells);
    setMultiStash(null);
    endNudge();
    if (edited) stageView.run({ kind: 'showFrame', from: 'menu' });
  };
  /**
   * A reprodução e os passos do filme inteiro trocam de cena (usePlayback): a cena deixada lembra o estado dela (sem seleção nem células), a que entra começa no quadro que
   * a regra manda (enterPlaybackScene). Não grava passo nem "Change Scene" (como o goToScene), não para a reprodução e é síncrono: o laço segue do estado que volta.
   */
  const enterPlaybackSceneNow = (left: FramesStageState, to: MoviePosition): FramesStageState => {
    const out = leaveScene({ ...left, selection: null, cells: null });
    const memory = new Map(sceneMemory);
    memory.set(sceneTrack.ids[sceneTrack.current]!, out.memory);
    const track = { ids: sceneTrack.ids, current: to.scene };
    const entered = enterPlaybackScene(sceneView(unSceneView(out.doc, sceneTrack.current), to.scene), memory.get(track.ids[to.scene]!), to.frame);
    const real = unSceneView(entered.doc, to.scene);
    flushSync(() => enteringScene(real, track, memory, undefined, symbolMemory, false, entered.stage));
    const { stage } = entered;
    return { doc: sceneView(real, to.scene), selection: null, subselection: null, pen: null, scope: null, layers: stage.layers, parked: stage.parked, frame: stage.frame, cells: stage.cells };
  };
  /** Edit Scene, View > Go to e o clique numa linha do painel: troca a cena atual. Sai da edição de símbolo e da edição no lugar. */
  const goToScene = (index: number) => {
    if (index < 0 || index >= sceneTrack.ids.length || (index === sceneTrack.current && symbolLevels.length === 0)) return;
    playback.halt();
    const out = leavingScene();
    const track = { ids: sceneTrack.ids, current: index };
    enteringScene(out.real, track, out.memory, out.memory.get(track.ids[index]!), out.symbolMemory, out.edited);
  };
  // ---- telas (Screen Outline, teclado do painel e Window > Other Panels > Screens) ----
  // Trocar de tela não grava passo nem "*" (como no original): o documento só gira as timelines (switchScreen) e a tela que sai lembra o quadro e a camada.
  /** Clique numa linha, tecla do painel, caminho da barra de edição e a seta de voltar: torna `id` a tela atual (pickScreen). Sai da edição de símbolo e da no lugar. */
  /** O que sai da tela atual: símbolo e edição no lugar fechados, a seleção com edição fundida e a memória de quadro e camada gravada (leaveScreen). */
  const leavingScreen = (): ScreenLeave => leaveScreen(session, sceneTrack, sceneMemory, screenSession.memory);
  /** O documento de telas `next` entra na frente: a tela atual dele volta no quadro e na camada lembrados (senão o quadro 1 e a camada de cima), sem seleção; o Properties passa a mostrar "Screen". `choice`: as telas escolhidas depois (padrão: só a atual). */
  const enteringScreen = (next: Doc, out: ScreenLeave, memory: ScreenLeave['memory'], collapsed?: ReadonlySet<string>, choice: ScreenChoice = null) => {
    const stage = enterScreen(next, sceneTrack, memory);
    setScreenSession((s) => sessionWithChoice(next, { ...s, picked: true, memory, ...(collapsed ? { collapsed } : {}) }, choice));
    enteringScene(next, sceneTrack, new Map(out.scenes), undefined, out.symbols, out.edited, stage);
  };
  /** `reveal` abre as mães recolhidas da tela escolhida (o MCP alcança linha escondida; o clique, não). */
  const pickScreen = (id: string, reveal = false) => {
    if (!realDoc.screens || !screenById(realDoc, id)) return;
    const collapsed = reveal ? revealScreens(realDoc, screenSession.collapsed, [id]) : undefined;
    if (currentScreen(realDoc)?.id === id && symbolLevels.length === 0) {
      const now = screenSessionRef.current;
      if (!now.picked || now.choice || (collapsed && collapsed !== screenSession.collapsed)) setScreenSession((s) => ({ ...s, picked: true, choice: null, ...(collapsed ? { collapsed } : {}) }));
      return;
    }
    playback.halt();
    const out = leavingScreen();
    enteringScreen(switchScreen(out.real, id), out, out.memory, collapsed);
  };
  /**
   * Uma ação que muda a árvore (inserir, apagar, mover): um passo de Desfazer com o nome que o core deu (checkpoint ANTES de mudar), a seleção levantada se funde e a edição de
   * símbolo se fecha (leavingScreen), e a tela que fica atual entra do zero. `make` roda no documento de agora (para saber se vale: recusa não grava passo) e no que sai da cena.
   * As telas novas entram abertas e sem memória de quadro e camada. false = nada mudou.
   */
  const runScreenEdit = (make: (doc: Doc) => ScreenEdit | null, choice: ScreenChoice = null): boolean => {
    const first = realDoc.screens ? make(realDoc) : null;
    if (!first) return false;
    playback.halt();
    checkpoint(first.action);
    const out = leavingScreen();
    const memory = new Map(out.memory);
    const collapsed = new Set(screenSession.collapsed);
    const edit = make(out.real)!;
    // Um id reaproveitado não herda o quadro, a camada nem o recolhimento de uma tela apagada.
    const before = new Set(out.real.screens!.screens.map((s) => s.id));
    for (const s of edit.doc.screens!.screens) {
      if (before.has(s.id)) continue;
      memory.delete(s.id);
      collapsed.delete(s.id);
    }
    enteringScreen(edit.doc, out, memory, collapsed, choice);
    return true;
  };
  /** O + do painel e Insert > Screen e Nested Screen. O painel fica com o foco (o original o deixa lá). */
  const insertScreenCommand = (mode: ScreenInsertMode) => {
    if (runScreenEdit((d) => insertScreen(d, mode))) setScreenOutlineActive(true);
  };
  /** O − do painel, Delete, Backspace e o Delete Screen do menu de contexto: todas as escolhidas, com as filhas. A raiz não se apaga. */
  const deleteScreenCommand = () => runScreenEdit((d) => deleteScreens(d, chosen, screenSession.collapsed));
  /** Soltar o arraste: as escolhidas vão para o lugar do indicador; a atual e a escolha ficam. */
  const moveScreenCommand = (drop: ScreenDrop) => runScreenEdit((d) => moveScreens(d, chosen, drop), screenSession.choice);
  /** Duplo clique no nome, F2 e o campo do Properties: o nome vale ou o aviso do motivo (false: o campo fica aberto). Só troca o documento: a tela atual não muda. */
  const renameScreenCommand = (id: string, name: string): boolean => {
    const edit = renameScreen(realDoc, id, name);
    if (!edit) return true;
    if ('problem' in edit) {
      symbols.showDialog({ kind: 'warning', text: screenNameMessage(edit.problem, name), ok: () => symbols.showDialog(null) });
      return false;
    }
    checkpoint(edit.action);
    setRealDoc(edit.doc);
    return true;
  };
  /** O arraste mede o ponteiro no painel e pergunta ao core onde as escolhidas cairiam. */
  const screenDropAtPointer = (pointer: ScreenDropPointer) => screenDropAt(realDoc, screenRows, chosen, pointer);
  /** Copy das escolhidas com as descendentes: a linha Copy, com o documento igual. A seleção levantada entra fundida na cópia, sem mudar o palco. */
  const copyScreenCommand = () => {
    const clip = copyScreens(leavingScreen().real, chosen, docSerial.current);
    if (!clip) return;
    endNudge();
    checkpoint('screen.copy');
    stageClip.copyScreens(clip);
  };
  /** Cut: a cópia só fica se o corte valeu (a raiz não se corta, mas vai na cópia). */
  const cutScreenCommand = () => {
    if (!realDoc.screens) return;
    const clip = copyScreens(leavingScreen().real, chosen, docSerial.current);
    if (clip && runScreenEdit((d) => cutScreens(d, chosen, screenSession.collapsed))) stageClip.copyScreens(clip);
  };
  /** Paste e Paste Nested Screen com uma tela copiada; num documento sem telas só a Library recebe. */
  const pasteScreens = (clip: ScreenClipboard, mode: ScreenPasteMode, choice?: LibraryConflictChoice): 'done' | 'conflict' | 'cycle' => {
    const opts = { target: docSerial.current, ...(choice ? { choice } : {}) };
    const plan = planScreenPaste(realDoc.screens ? realDoc : view, clip, mode, opts);
    if (!plan) return 'done';
    if (plan.kind === 'conflict' || plan.kind === 'cycle') return plan.kind;
    if (plan.kind === 'items') {
      endNudge();
      checkpoint(plan.action);
      setView(plan.doc);
      return 'done';
    }
    endNudge();
    const pasted = runScreenEdit((d) => {
      const again = planScreenPaste(d, clip, mode, opts);
      return again?.kind === 'tree' ? again.edit : null;
    });
    // Como no original, o painel perde o foco depois de colar.
    if (pasted) setScreenOutlineActive(false);
    return 'done';
  };
  /** Hide Screen: a marca de todas as escolhidas vira o contrário do que o menu mostra; a tela atual não muda. */
  const hideScreenCommand = () => {
    const edit = setScreensHidden(realDoc, chosen, !areScreensHidden(realDoc, chosen));
    if (!edit) return;
    checkpoint(edit.action);
    setRealDoc(edit.doc);
  };
  /** Paste do menu de contexto: o mesmo caminho do Ctrl+V, então uma tela, um desenho ou um texto copiado são colados. */
  const pasteFromOutline = (mode: ScreenPasteMode) => {
    playback.halt();
    pasteInCenter('menu', mode);
  };
  /** O que cada rota do menu de contexto faz; a rota de cada item é a tabela do core. */
  const SCREEN_ROUTE_ACTIONS: Readonly<Record<ScreenMenuRoute, () => void>> = {
    insert: () => insertScreenCommand('screen'),
    insertNested: () => insertScreenCommand('nested'),
    insertType: () => insertScreenCommand('type'),
    cut: cutScreenCommand,
    copy: copyScreenCommand,
    paste: () => pasteFromOutline('sibling'),
    pasteNested: () => pasteFromOutline('nested'),
    delete: deleteScreenCommand,
    toggleHidden: hideScreenCommand,
  };
  const pickScreenMenu = (item: ScreenMenuItem) => {
    if (item !== 'Form') SCREEN_ROUTE_ACTIONS[SCREEN_MENU_ROUTES[item]]();
  };
  /** O clique numa linha do painel, mesmo a atual, desfaz a seleção do palco: o Ctrl+C seguinte copia a tela. */
  const pickOutlineRow = (id: string) => {
    if (currentScreen(realDoc)?.id === id && symbolLevels.length === 0 && selection) commit();
    pickScreen(id);
  };
  /** Escolher sem trocar a atual (Shift, Ctrl e Shift+seta): o palco reage como ao clique na linha atual e a escolha entra depois. */
  const chooseScreens = (choice: ScreenChoice) => {
    pickOutlineRow(currentScreen(realDoc)!.id);
    setScreenSession((s) => ({ ...s, picked: true, choice }));
  };
  const clickOutlineRow = (id: string, keys: ScreenClickKeys) => {
    const click = clickScreenRow(screenRows, id, keys);
    if (click.kind === 'pick') pickOutlineRow(click.id);
    else chooseScreens(click.choice);
  };
  /** O botão direito numa escolhida mantém a escolha; de fora, escolhe só a clicada. */
  const menuOutlineRow = (id: string) => {
    if (screenRows.some((r) => r.id === id && r.chosen)) chooseScreens(screenSession.choice);
    else pickOutlineRow(id);
  };
  /** Recolher tira da escolha as filhas escondidas; a mãe vira a atual. */
  const toggleScreen = (id: string) => {
    const hidden = screenSession.collapsed.has(id) ? null : collapseScreenChoice(realDoc, screenSession.choice, id);
    if (hidden && hidden.current !== currentScreen(realDoc)?.id) pickScreen(hidden.current);
    setScreenSession((s) => {
      const collapsed = new Set(s.collapsed);
      if (!collapsed.delete(id)) collapsed.add(id);
      return { ...s, collapsed, ...(hidden ? { choice: hidden.choice } : {}) };
    });
  };
  const screenOutlineKeyDown = (key: ScreenOutlineKey, shift: boolean) => {
    const move = screenOutlineKey(screenRows, key, shift);
    if (move.kind === 'pick') pickScreen(move.id);
    else if (move.kind === 'choose') chooseScreens(move.choice);
    else if (move.kind === 'collapse' || move.kind === 'expand') toggleScreen(move.id);
    else if (move.kind === 'delete') deleteScreenCommand();
    else if (move.kind === 'rename') setScreenRename((r) => ({ id: move.id, seq: (r?.seq ?? 0) + 1 }));
  };
  // A sonda do acervo dos .fla reais (só existe com ?e2e). As dependências vêm de uma ref que cada renderização renova e cada passo da navegação roda em
  // flushSync: o passo seguinte lê os fechamentos novos (como o MCP). Nenhum passo grava Desfazer nem marca o documento.
  const acervoDeps = useRef<AcervoProbeDeps | null>(null);
  acervoDeps.current = {
    open: (path) => files.mcp.open(path, null),
    goToFirstScene: () => flushSync(() => goToScene(0)),
    goToFirstFrame: () => {
      let out: McpOutcome<McpTimelineEdit> | null = null;
      flushSync(() => {
        out = mcpTimeline('go_to_frame', { frame: 1 });
      });
      const done = out as McpOutcome<McpTimelineEdit> | null;
      return done !== null && !done.ok ? done.message : null;
    },
    showFrame: () => flushSync(() => stageView.run({ kind: 'showFrame', from: 'menu' })),
    frontDocument: () => (homeRef.current ? null : documentTarget(latestTabs.current.documents().current).saved()),
    closeFront: () => files.close(),
  };
  useEffect(() => installAcervoProbe(() => acervoDeps.current!), []);
  // A sonda do e2e da Export HTML Canvas (só com ?e2e): o quadro do filme como o Export Image o pinta, para comparar com o da página.
  const htmlProbeDoc = useRef<() => Doc>(() => doc);
  htmlProbeDoc.current = () => savedDocument();
  useEffect(() => installHtmlCanvasProbe(() => htmlProbeDoc.current()), []);
  /** Insert > Scene e o botão Add Scene: depois da atual, vira a atual. Desabilitado dentro da edição de símbolo. */
  const insertSceneCommand = () => {
    if (symbolLevels.length > 0) return;
    checkpoint('scene.new');
    const out = leavingScene();
    const edit = insertScene(out.real, sceneTrack, sceneSerial.current++)!;
    enteringScene(edit.doc, edit.track, out.memory, undefined, out.symbolMemory, out.edited);
  };
  /** O botão Duplicate Scene: a cópia vem logo depois e vira a atual, no quadro e na camada da original, sem seleção. */
  const duplicateSceneCommand = () => {
    if (symbolLevels.length > 0) return;
    checkpoint('scene.duplicate');
    const out = leavingScene();
    const edit = duplicateScene(out.real, sceneTrack, sceneTrack.current, sceneSerial.current++);
    enteringScene(edit.doc, edit.track, out.memory, duplicateMemory(out.memory.get(sceneTrack.ids[sceneTrack.current]!)), out.symbolMemory, out.edited);
  };
  /** O botão Delete Scene: aviso com OK e Cancel (o Ctrl+clique pula); a seguinte vira a atual, a anterior se era a última; uma cena só não faz nada. */
  const deleteSceneCommand = (bypass: boolean) => {
    if (symbolLevels.length > 0 || sceneTrack.ids.length <= 1) return;
    const run = () => {
      checkpoint('scene.delete');
      const out = leavingScene();
      const edit = deleteScene(out.real, sceneTrack, sceneTrack.current)!;
      out.memory.delete(sceneTrack.ids[sceneTrack.current]!);
      enteringScene(edit.doc, edit.track, out.memory, out.memory.get(edit.track.ids[edit.track.current]!), out.symbolMemory, out.edited);
    };
    if (bypass) run();
    else symbols.showDialog({ kind: 'sceneDelete', text: sceneDeleteText, ok: () => { symbols.showDialog(null); run(); }, cancel: () => symbols.showDialog(null) });
  };
  /** Duplo clique no nome de uma linha: nome de outra cena (sem diferenciar maiúsculas) avisa e não muda; vazio não faz nada. */
  const renameSceneCommand = (index: number, name: string) => {
    const edit = renameScene(realDoc, sceneTrack, index, name);
    if (edit === 'taken') {
      symbols.showDialog({ kind: 'warning', text: sceneNameTakenText, ok: () => symbols.showDialog(null) });
      return;
    }
    if (!edit) return;
    checkpoint('scene.rename');
    setRealDoc(edit.doc);
  };
  /** Arrastar uma linha: o aperto já trocou de cena (goToScene); o vão fora da lista, o do fim e o da própria linha não mudam nada. */
  const moveSceneCommand = (from: number, gap: number) => {
    if (symbolLevels.length > 0) return;
    const edit = moveScene(realDoc, sceneTrack, from, gap);
    if (!edit) return;
    checkpoint('scene.move');
    sceneRef.current = edit.track;
    setRealDoc(edit.doc);
    setSceneTrack(edit.track);
  };
  /** View > Go to e Home, Page Up, Page Down, End: o mesmo destino pela regra do core (cinza nas pontas e na edição de símbolo). */
  const goToCommand = (cmd: GoToCommand) => {
    const target = goToTarget(sceneTrack, cmd, symbolLevels.length > 0);
    if (target !== null) goToScene(target);
  };
  /** O documento que Salvar, Export, Publish e Test Movie recebem: as cenas na ordem real, com a seleção levantada de cada uma fundida onde ela tem edição. */
  const savedDocument = (): Doc => commitRememberedScenes(unSceneView(documentForSaveInSymbol(session), sceneTrack.current), sceneTrack, sceneMemory);
  // ---- Edit > Find and Replace (Ctrl+F) e Find Next (F3) ----
  // A regra (o que é achado, a ordem, a troca, os avisos) vive em core/findReplace.ts; aqui só se põe o resultado: navegar até o achado (cena, edição do símbolo, camada,
  // quadro e seleção) e gravar um passo de Desfazer por troca. Achar, Find All e os avisos não gravam passo (o Flush não grava seleção como linha do History).
  // O número das entradas na edição de símbolo que o Find Next abre vem de uma faixa própria, para não colidir com a do useSymbolEditing.
  const findEntries = useRef(1_000_000);
  /** Vai ao achado: a cena fica atual (a edição de símbolo e a no lugar fecham), depois o símbolo abre isolado se o achado é de dentro dele; camada, quadro e seleção do achado. */
  const goToFindStop = (settled: ReturnType<typeof settleForSearch>, stop: FindStop) => {
    const track = { ids: sceneTrack.ids, current: stop.scene };
    const memory = new Map(settled.memory);
    const entering = memory.get(track.ids[track.current]!);
    enteringScene(settled.real, track, memory, entering, settled.symbolMemory, settled.edited);
    const at = { layer: stop.layer, frame: stop.frame };
    if (stop.symbolId) {
      // A edição isolada mostra a timeline do símbolo deslocada: a seleção sai dos objetos dessa vista.
      const view = sceneView(settled.real, track.current);
      const base: SymbolSession = { root: view, levels: [], state: { doc: view, ...enterScene(view, entering) }, memory: settled.symbolMemory };
      const next = enterSymbolIsolated(base, stop.symbolId, ++findEntries.current);
      if (next) {
        const picked = selectionInTimeline(next.state.doc.timelines[0], stop.hit, stop.query);
        applySession({ ...next, state: { ...next.state, layers: singleLayer(stop.layer), frame: stop.frame, cells: null, selection: picked && placeFrameSelection(at, picked) } });
        return;
      }
    }
    setLayers(singleLayer(stop.layer));
    setCurrentFrame(stop.frame);
    // O rótulo achado deixa a célula do keyframe selecionada (o Properties mostra o quadro).
    const cell = stop.frameCell ? pressCell(sceneView(settled.real, track.current).timelines[0]!, null, singleLayer(stop.layer), at, 'none') : null;
    setCells(cell ? cell.cells : null);
    // Live edit: o campo entra em edição com o trecho achado selecionado (a Text fica ativa, como o duplo clique).
    if (stop.textRange && stop.selection) {
      setSelection(null);
      setTextEdit({ layer: stop.layer, frame: stop.frame, element: stop.selection.groups[0]!, anchor: stop.textRange[0], caret: stop.textRange[1] });
      setActiveTool('text');
      toolsPanel.choose('text');
      return;
    }
    setSelection(stop.selection && placeFrameSelection(at, stop.selection));
  };
  /**
   * O Replace e o Replace All: uma linha de Desfazer por achado trocado (a 1ª com o estado de agora, as outras com o documento depois da troca anterior), o documento da
   * última troca e, com `stop`, a ida ao próximo achado; sem ele (Replace All) a mesma cena, camada e quadro de antes, sem seleção.
   */
  const applyFindReplace = (settled: ReturnType<typeof settleForSearch>, steps: readonly ReplaceStep[], stop: FindStop | null) => {
    checkpoint(steps[0]!.action);
    for (let i = 1; i < steps.length; i++) checkpoint(steps[i]!.action, { real: steps[i - 1]!.doc, selection: null });
    const real = steps.at(-1)!.doc;
    if (stop) return goToFindStop({ ...settled, real }, stop);
    const memory = new Map(settled.memory);
    enteringScene(real, sceneTrack, memory, memory.get(sceneTrack.ids[sceneTrack.current]!), settled.symbolMemory, settled.edited);
    setSelection(null);
  };
  const findReplace = useFindReplace({
    doc: realDoc,
    searchDoc: savedDocument,
    scene: () => sceneTrack.current,
    env: fontEnvironment,
    settle: () => settleForSearch(session, sceneTrack, sceneMemory),
    goTo: goToFindStop,
    applyReplace: applyFindReplace,
    alert: (text) => symbols.showDialog({ kind: 'warning', text, ok: () => symbols.showDialog(null) }),
    halt: () => void playback.halt(),
  });
  /** Edit > Find and Replace e Ctrl+F: abre o painel ou, visível, o esconde; ao abrir, a lista fica e a barra volta a Ready. */
  const toggleFindPanel = () => {
    const shown = panelVisible(ws.layout, 'findReplace');
    ws.windowCommand('findReplace');
    if (!shown) findReplace.reopened();
  };
  /** Edit > Find Next e F3: com o painel fora da vista, o traz para a frente antes de procurar. */
  const findNextFromMenu = () => {
    if (!panelVisible(ws.layout, 'findReplace')) ws.showInFront('findReplace');
    findReplace.findNext();
  };
  // ---- Text > Check Spelling... e Spelling Setup... ----
  // A regra (os lugares, a ordem, as perguntas, os botões, as trocas) vive em core/spell/; aqui só se põe o resultado: ir ao campo da palavra (a cena, a edição no lugar
  // do símbolo e do grupo, a camada, o quadro e o campo em edição com a palavra selecionada) e gravar um passo "Undefined" por palavra trocada.
  const spellEntries = useRef(2_000_000);
  /** Desce pelos grupos `groups` do quadro `at` (a edição no lugar de cada um), mantendo o root coerente com a pilha de símbolos. null = algum não abriu. */
  const enterGroupsIn = (s: SymbolSession, at: { layer: number; frame: number }, groups: readonly number[]): SymbolSession | null => {
    let cur: SymbolSession = s;
    for (const index of groups) {
      const st = cur.state;
      const entered = enterScope(st.doc, st.scope, at, index, null);
      if (!entered) return null;
      const root = cur.levels.length > 0 ? unSymbolView(cur.root, cur.levels, entered.doc) : entered.doc;
      cur = { ...cur, root, state: { ...st, doc: entered.doc, scope: entered.scope, selection: entered.selection } };
    }
    return cur;
  };
  /** Vai ao campo da palavra e o deixa em edição com a palavra selecionada (a Text ativa); o que não abre fica como está (o palco mostra até onde chegou). */
  const goToSpellStop = (settled: ReturnType<typeof settleForSearch>, stop: SpellStop) => {
    const track = { ids: sceneTrack.ids, current: stop.scene };
    const memory = new Map(settled.memory);
    const entering = memory.get(track.ids[track.current]!);
    enteringScene(settled.real, track, memory, entering, settled.symbolMemory, settled.edited);
    const view = sceneView(settled.real, track.current);
    let s: SymbolSession | null = { root: view, levels: [], state: { doc: view, ...enterScene(view, entering) }, memory: settled.symbolMemory };
    for (const hop of stop.hops) {
      const at = { layer: hop.layer, frame: hop.frame };
      const grouped: SymbolSession | null = s && enterGroupsIn(s, at, hop.path.slice(0, -1));
      s = grouped && enterSymbolInPlace(grouped, at, hop.path[hop.path.length - 1]!, ++spellEntries.current);
      if (!s) break;
    }
    const at = { layer: stop.layer, frame: stop.frame };
    const inside: SymbolSession | null = s && enterGroupsIn(s, at, stop.groups);
    if (!inside) return;
    applySession({ ...inside, state: { ...inside.state, layers: singleLayer(stop.layer), frame: stop.frame, cells: null, selection: null } });
    setTextEdit({ layer: stop.layer, frame: stop.frame, element: stop.element, anchor: stop.range[0], caret: stop.range[1] });
    setActiveTool('text');
    toolsPanel.choose('text');
  };
  /** Uma linha Undefined por palavra trocada (a 1ª com o estado de agora, as outras com o documento depois da troca anterior); com `stop` vai ao campo da próxima palavra. */
  const applySpellChanges = (settled: ReturnType<typeof settleForSearch>, changes: readonly SpellChange[], stop: SpellStop | null) => {
    checkpoint(changes[0]!.action);
    for (let i = 1; i < changes.length; i++) checkpoint(changes[i]!.action, { real: changes[i - 1]!.doc, selection: null });
    const real = changes.at(-1)!.doc;
    if (stop) return goToSpellStop({ ...settled, real }, stop);
    const memory = new Map(settled.memory);
    enteringScene(real, sceneTrack, memory, memory.get(sceneTrack.ids[sceneTrack.current]!), settled.symbolMemory, settled.edited);
    setSelection(null);
    // Sem próxima palavra o campo aberto pela anterior não pode seguir em edição: o trecho dele já mudou de tamanho.
    setTextEdit(null);
  };
  /** O que está selecionado para o Check Spelling: os níveis abertos no lugar (símbolos e grupos), o campo em edição ou os elementos selecionados do quadro. */
  const spellSelection = (): SpellSelection | null => {
    // Edição isolada de símbolo: não há seleção que conte.
    if (symbolLevels.some((l) => l.mode === 'isolated')) return null;
    const levels: { layer: number; frame: number; index: number }[] = [];
    for (const level of symbolLevels) {
      for (const g of level.outer.scope?.levels ?? []) levels.push({ layer: level.outer.scope!.layer, frame: level.outer.scope!.frame, index: g.index });
      if (level.host) levels.push({ layer: level.host.layer, frame: level.host.frame, index: level.host.index });
    }
    for (const g of scope?.levels ?? []) levels.push({ layer: scope!.layer, frame: scope!.frame, index: g.index });
    if (textEdit) return { scene: sceneTrack.current, levels, layer: textEdit.layer, frame: textEdit.frame, elements: [textEdit.element] };
    if (!selection || !selection.groups || selection.groups.length === 0) return null;
    return { scene: sceneTrack.current, levels, layer: selection.layer, frame: selection.frame, elements: selection.groups };
  };
  const spelling = useSpelling({
    scene: () => sceneTrack.current,
    env: fontEnvironment,
    settle: () => settleForSearch(session, sceneTrack, sceneMemory),
    selection: spellSelection,
    goTo: goToSpellStop,
    applyChanges: applySpellChanges,
    halt: () => void playback.halt(),
  });
  // Apagar um item da Library (ou mover o conteúdo) mexe nas outras cenas: a seleção levantada que elas lembram é fundida antes e sai da memória.
  const libraryCount = useRef(0);
  useEffect(() => {
    const count = (realDoc.library?.length ?? 0) + (realDoc.media?.length ?? 0);
    const shrank = count < libraryCount.current;
    libraryCount.current = count;
    if (!shrank) return;
    const settled = settleRememberedScenes(realDoc, sceneTrack, sceneMemory);
    if (settled.memory !== sceneMemory) {
      setSceneMemory(settled.memory);
      if (settled.doc !== realDoc) setRealDoc(settled.doc);
    }
  }, [realDoc.library, realDoc.media]);

  // O argumento da partida e as segundas execuções (o duplo clique de um .nfl com o Flush aberto) abrem pelo caminho do Open.
  useEffect(() => window.host?.onOpenRequest?.((request) => {
    if (gate('document')) latestFiles.current.openFromArgument(request);
  }), []);
  /**
   * Advanced Smooth e Advanced Straighten: a janela, o Preview no palco, o passo do OK e a linha desfeita do Cancel. O Snapshot do Preview cancelado é o
   * de agora com o documento do Preview levado ao root (edição no lugar e lente de símbolo) e a seleção dele.
   */
  const advanced = useAdvancedActions<Snapshot>({
    view,
    selection,
    gate,
    checkpoint,
    setView,
    setSelection,
    snapshotWith: (viewDoc, sel) => ({ ...snapshotNow(), doc: unSceneView(unSymbolView(rootDoc, symbolLevels, scope ? unfocusDocument(doc, scope, viewDoc) : viewDoc), sceneTrack.current), selection: sel }),
    setHistory,
    markChanged: () => setFile(markChanged),
    endNudge,
  });
  /**
   * Modify > Shape > Optimize. e Convert Lines to Fills: a janela Optimize Curves, o Preview no palco, o passo do OK, a mensagem de totais e a linha
   * desfeita do Cancel; o Convert age na hora. O Snapshot do Preview cancelado é o de agora com o documento do Preview levado ao root, como o do Advanced.
   */
  const modifyShape = useModifyShapeActions<Snapshot>({
    view,
    selection,
    gate,
    checkpoint,
    setView,
    setSelection,
    snapshotWith: (viewDoc, sel) => ({ ...snapshotNow(), doc: unSceneView(unSymbolView(rootDoc, symbolLevels, scope ? unfocusDocument(doc, scope, viewDoc) : viewDoc), sceneTrack.current), selection: sel }),
    setHistory,
    markChanged: () => setFile(markChanged),
    endNudge,
    tell: files.tell,
  });
  /** Modify > Shape > Expand Fill. e Soften Fill Edges.: as duas janelas com memória, o passo do OK e a camada atual que passa para a de baixo. */
  const expandSoften = useExpandSoftenActions({ view, selection, gate, checkpoint: (action, edit) => checkpoint(action, selection ? stepExtras(selection, edit) : {}), setView, setSelection, endNudge, followCurrent: (current) => followCurrent(current) });
  // Um menu da barra aberto: o Esc que o fecha não para a reprodução (u-menu). O original sai do modo de menu só no segundo Esc: os dois ficam com o menu.
  const menuOpen = useRef(false);
  const menuEsc = useRef(false);
  const onMenuOpenChange = useCallback((open: boolean) => {
    menuOpen.current = open;
    // Abrir um menu zera o modo de menu; fechar não (o Esc que fecha acabou de marcá-lo).
    if (open) {
      menuEsc.current = false;
      // O Edit habilita o Paste conforme a imagem que outro programa copiou.
      refreshSystemImage.current();
    }
  }, []);
  const onTimelineFrameAction = (action: FrameAction) => {
    if (gate('timeline')) frames.onFrameAction(action);
  };
  /** O quadro e o tempo da barra de baixo levam o cursor como o clique da régua: sem passo, sem alterar o arquivo; tocando, param antes (gesto 'timeline'). */
  const onTimelineGoToFrame = (frame: number) => {
    if (!gate('timeline')) return;
    const next = goToFrame(framesState, frame);
    if (next) setFramesState(next);
  };
  const onTimelineAction = (action: TimelineAction) => {
    if (gate('timeline')) timeline.onAction(action);
  };
  /** Os gestos do onion: param a reprodução como os da Timeline; nenhum é passo de Desfazer nem muda o arquivo. */
  const onOnionAction = (action: OnionAction) => {
    if (!gate('timeline')) return;
    if (action.kind !== 'editMultiple') {
      setOnionState((state) => applyOnionAction(state, action, currentFrame, timelineFrameCount(doc.timelines[0]!)));
      return;
    }
    // Desligar deixa só a parte do quadro atual e guarda as outras (as com edição são soltas no próprio keyframe); ligar devolve as guardadas. Nenhum
    // passo de Desfazer, nada no arquivo nem no History.
    const next = applyOnionAction(onionState, action, currentFrame, timelineFrameCount(doc.timelines[0]!));
    if (onionState.onion.editMultiple) {
      const left = leaveMultiFrame(doc, selection);
      if (left.doc !== doc) setDoc(left.doc);
      setSelection(left.selection);
      setMultiStash(left.stash);
    } else {
      // Dentro da edição no lugar o palco mostra só o grupo: as partes guardadas são do nível da cena e não voltam (só o stash é zerado).
      const back = scope ? selection : enterMultiFrame(doc, selection, multiStash, currentFrame);
      if (back !== selection) setSelection(back);
      setMultiStash(null);
    }
    setOnionState(next);
  };

  /**
   * Uma pincelada inteira, ao soltar o botão (brushStroke, core): um passo de Desfazer gravado antes de mudar o documento, e só se algo mudou
   * (Paint Selection sem seleção, Paint Behind sobre preenchimento e o clique do tamanho 1 não pintam nada). A seleção que fica é a que o modo
   * manda: nenhuma nos outros, o que sobrou do selecionado no Paint Selection, o Drawing Object novo no Paint Normal com Object Drawing. Sem
   * preenchimento na barra ("No color") não pinta.
   */
  const onBrush = (points: Point[]) => {
    endNudge();
    const fill = toolbarStyle(toolbar, 'brush').fill;
    if (!fill || view.timelines[0]!.layers[activeLayer]?.locked) return;
    // A seleção de outra camada ou de outro quadro é solta antes: a pincelada age no quadro que o palco mostra.
    // Com a seleção de várias camadas a pincelada solta tudo antes e não pinta nada no Paint Selection (como sem seleção).
    const here = !!selection && !isMultiLayer(selection) && selection.layer === activeLayer && selection.frame === stageFrame;
    const base = selection && !here ? commit() : view;
    const content = frameContentAt(base, activeLayer, stageFrame);
    if (!content) return;
    const edit = brushStroke(content, here ? frameSelectionOf(selection) : null, points, brushOptions, fill, screenPx, objectDrawing, lockedMatrix(lockFill, fill));
    if (!edit) return;
    setLockFill((s) => lockFillAfterPaint(s, edit.fill));
    checkpoint(drawStepAction('brush', edit.drawingObject));
    setView(setFrameContent(base, activeLayer, stageFrame, edit.content));
    setSelection(edit.selection && placeFrameSelection({ layer: activeLayer, frame: stageFrame }, edit.selection));
  };

  /**
   * A ferramenta Text: o aperto, o arraste e as teclas da edição (a regra é de src/core/text; aqui só se aplica e grava o passo de Desfazer).
   * O campo vive no `view` (a cena, o grupo ou o símbolo que o palco enxerga).
   */
  const text = useTextEdit({
    view,
    setView,
    selection,
    setSelection,
    session: textEdit,
    setSession: setTextEdit,
    layer: activeLayer,
    frame: stageFrame,
    attrs: textAttrs,
    toolbar,
    checkpoint,
    endNudge,
    step,
    platform: window.host?.platform ?? 'win32',
    // Sem passar por selectTool (ele soltaria a seleção); só o botão afundado do Tools acompanha.
    setTool: (t) => {
      setActiveTool(t);
      toolsPanel.choose(t);
    },
    selectLayer: (i) => setLayers(singleLayer(i)),
    onBlocked: timeline.onBlockedDraw,
    onInterpolated: timeline.onInterpolatedDraw,
    stageCenter: () => [view.width / 2, view.height / 2],
  });
  /**
   * O Properties do texto e o menu Text: o alvo (a edição, os campos escolhidos ou a Text), cada mudança aplicada pelo core (src/core/text) com o passo de
   * Desfazer gravado antes. A cor da barra, do Color e do Swatches passa por aqui quando o alvo é texto (applyPaint).
   */
  const textProps = useTextProps({
    doc,
    scope,
    view,
    setView,
    selection,
    setSelection,
    session: textEdit,
    setSession: setTextEdit,
    attrs: textAttrs,
    setAttrs: (a) => {
      // Trocar a orientação da ferramenta Text (sem trocar o tipo, que a força a horizontal) substitui a partida da próxima sessão.
      if (a.orientation !== textAttrs.orientation && a.textType === textAttrs.textType) preferences.rememberTextOrientation(a.orientation);
      setTextAttrs(a);
    },
    textToolActive: activeTool === 'text',
    script: publishSettingsOf(doc).script,
    checkpoint,
    endNudge,
  });
  // A face da Text lida antes do primeiro clique (o campo novo mede a linha com ela).
  useEffect(() => {
    if (activeTool === 'text') void ensureRunFont(textAttrs);
  }, [activeTool, textAttrs]);
  // Trocar de quadro, camada, cena, símbolo, grupo ou documento sai da edição, como o clique fora (sem linha). O Desfazer que devolve a sessão a troca por inteiro e não conta.
  const textContext = [currentFrame, activeLayer, sceneTrack.current, tabs.docs.current, symbolLevels.length, scope ? scope.layer : -1].join();
  const textWas = useRef<{ context: string; session: TextEditSession | null }>({ context: textContext, session: null });
  useEffect(() => {
    const was = textWas.current;
    textWas.current = { context: textContext, session: textEdit };
    if (textEdit && was.session === textEdit && was.context !== textContext) text.exit(false);
  });

  // `held`: o documento e a seleção a fundir quando o gesto que troca a ferramenta acabou de mudá-los (os desta renderização já são velhos).
  const selectTool = (id: ToolId, from?: number, held: { doc: Doc; selection: StageSelection | null } = { doc: view, selection }) => {
    // O botão de outra ferramenta sai da edição do texto sem selecionar o campo.
    if (id !== 'text' && textEdit) text.exit(false);
    if (id !== activeTool) {
      modeEvent({ kind: 'toolChange' });
      setShowShapeHints((shown) => hintVisibility(shown, 'toolChange'));
      // Entre a Subselection e o grupo da Pen os caminhos mostrados ficam; ao sair
      // do grupo eles somem e não voltam.
      if (SHOWS_PATHS_TOOLS.has(activeTool) && !SHOWS_PATHS_TOOLS.has(id)) setSubselection(null);
      // Trocar de ferramenta termina o caminho da Pen sem acrescentar nada.
      if (activeTool === 'pen') setPen(null);
      // A Subselection guarda a seleção da Selection sem destaque; movida ou transformada ela é fundida antes, para o desenho editado ser o que
      // aparece. Parada (também repintada) continua guardada: a repintura que ela leva é solta antes da primeira edição (editSubselection e o aperto).
      // Com a seleção de vários quadros só a Selection, o Lasso e a Free Transform a mantêm.
      if (isMultiFrame(held.selection) && !MULTI_FRAME_KEEPS_TOOLS.has(id)) commit(held);
      else if (HIDES_SELECTION_TOOLS.has(id) && held.selection && stageSelectionChanged(held.selection)) commit(held);
      // Para a Selection e entre a Free Transform, a Eraser, o Lasso e a Subselection a seleção continua (
      // ); com as outras ela é solta (keepsSelectionOnSwitch).
      else if (id === 'gradientTransform') {
        // A Gradient Transform mantém uma região, um trecho ou um Drawing Object com gradiente ou bitmap, parado e numa camada só; senão solta.
        const sel = held.selection;
        const content = sel && !isMultiLayer(sel) && sel.frame === stageFrame ? frameContentAt(held.doc, sel.layer, stageFrame) : undefined;
        if (!content || !gradientToolKeepsSelection(content, frameSelectionOf(sel!), clickTolerancePx(preferencesRef.current.drawing.clickAccuracy) * screenPx, bitmapSizesOf(realDoc.media ?? []), hatchBoxesOf(realDoc.library ?? []))) commit(held);
      } else if (!keepsSelectionOnSwitch(activeTool, id)) commit(held);
    }
    setActiveTool(id);
    // Sempre, também com a mesma ferramenta: clicar no outro lugar dela passa o afundado para ele.
    toolsPanel.choose(id, from);
  };
  /** O que a ferramenta ativa desenha: a barra, com as exceções de "No color" (Brush e Paint Bucket pintam sempre com preenchimento; Line, Pen, Pencil e Ink Bottle, com traço). */
  const drawStyle = toolbarStyle(toolbar, activeTool);
  const shownStroke = drawStyle.stroke ? drawStyle.stroke.color : null;
  const shownFill = drawStyle.fill ? drawStyle.fill.color : null;
  // O painel Color mostra a pintura da seleção (a primeira, com o gradiente) quando ela tem o atributo, senão a da barra.
  const selectionPaints = selection ? firstPaints(stagePaintShapes(view, selection)) : null;
  const panelStrokePaint = colorPanelPaint('stroke', selectionPaints, drawStyle.stroke ? strokePaintOf(drawStyle.stroke) : null);
  const panelFillPaint = colorPanelPaint('fill', selectionPaints, drawStyle.fill);
  const noColorEnabled = colorTarget === 'stroke' ? !STROKE_ONLY_TOOLS.has(activeTool) : !FILL_ONLY_TOOLS.has(activeTool);
  /** As opções do Flush estão marcadas: o Hatch é escolha (Type e lista do Color, Library, F8); desmarcadas, só o que já está no documento desenha. */
  const hatchEnabled = hatchOn(preferences.prefs.extras);
  /** Swap colors e Black and white: a barra muda e, com seleção, ela é pintada com as cores novas, num passo só. Tocando, só a barra. */
  const barCommand = (cmd: BarCommand) => {
    const result = applyBarCommand(cmd, toolbar, view, selection && gate('stageCommand') ? selection : null);
    setToolbar(result.toolbar);
    if (!result.edit) return;
    endNudge();
    checkpoint(result.action);
    if (result.edit.doc !== view) setView(result.edit.doc);
    setSelection(result.edit.selection);
  };
  const swapColors = () => barCommand('swap');
  const blackWhite = () => barCommand('blackWhite');
  /**
   * Eyedropper: o estilo pego vai para a barra, e a ferramenta vira o Ink Bottle, o Paint Bucket ou a Text (preenchimento de bitmap: a barra fica com o
   * bitmap, e o Lock Fill liga com a matriz da origem). Com o Shift a mesma cor vai para o traço e o preenchimento da barra e a ferramenta continua.
   * Com algo selecionado a seleção é repintada com o que foi pego, cada linha do History num passo de Desfazer gravado antes, e continua de pé.
   */
  const pickStyle = (picked: PickedStyle, shift: boolean) => {
    const bitmaps = bitmapSizesOf(realDoc.media ?? []);
    const ctx = { bar: toolbar, hatchOn: hatchEnabled, bitmaps };
    const after = shift ? null : toolbarAfterEyedropper(toolbar, picked, hatchEnabled, bitmaps);
    setToolbar(after ? after.toolbar : toolbarAfterEyedropperShift(toolbar, picked));
    if (after) setLockFill((s) => lockFillAfterEyedropper(s, picked));
    // A troca de ferramenta abaixo parte do que a repintura deixou: a seleção de vários quadros, que ela funde, já vai com as cores novas.
    let held = { doc: view, selection };
    // Tocando, repintar é gesto de palco: só a barra muda.
    if (selection && gate('stageCommand')) {
      const steps = repaintWithPicked(view, selection, picked, shift, ctx);
      steps.forEach((step, i) => {
        const { change } = step;
        const previous = steps[i - 1];
        // O estado guardado de uma linha é o de depois da anterior.
        const before = previous ? { doc: scope ? unfocusDocument(doc, scope, previous.doc) : previous.doc, selection: previous.selection } : {};
        checkpoint(step.action, { ...before, ...(change.kind === 'fillColor' ? { replay: [{ kind: 'fillColor' as const, color: change.color }] } : {}) });
      });
      const last = steps[steps.length - 1];
      if (last) {
        endNudge();
        if (last.doc !== view) setView(last.doc);
        setSelection(last.selection);
        held = { doc: last.doc, selection: last.selection };
      }
    }
    if (after) selectTool(after.tool, undefined, held);
  };

  const selectAllShapes = () => {
    // O Ctrl+A com algo selecionado desliga o Hide Edges (a partir de nada ele continua).
    stageView.selectAll(!!selection);
    // O Select All é uma linha do History no original: encerra a soma das setas com ou sem seleção antes.
    endNudge();
    const committed = commit();
    // O Ctrl+A pega o conteúdo de todas as camadas visíveis e destravadas; a atual escondida ou travada fica de fora e a atual vai para a
    // mais de cima que tem conteúdo. Na edição no lugar só a camada editada é pegável (focusDocument) e a atual não muda.
    // O Ctrl+A olha a vista do quadro (a instância vazia pelo Looping entra, pelo registro); os índices são os mesmos.
    const all = selectAllOnLayers(stageShownDoc(committed, stageFrame), stageFrame, scope ? undefined : multi?.keys);
    setSelection(all.selection);
    if (!scope && all.current !== null) setLayers(singleLayer(all.current));
    // Com o Edit Multiple Frames o Ctrl+A marca na Timeline os trechos dos keyframes selecionados, como o clique e o retângulo.
    if (!scope && multi && all.selection) setCells(stageSelectionCells(committed.timelines[0]!, all.selection));
  };
  /**
   * Duplo clique no botão da Eraser: apaga o conteúdo do quadro atual de toda camada visível e destravada. A seleção não conta (é solta
   * antes, e nada fica selecionado). Nada a apagar: nenhum passo e nada muda. Na edição no lugar só o conteúdo do grupo editado some (view).
   */
  const eraseAll = () => {
    if (!gate('stageCommand')) return;
    const base = commitStageSelection(view, selection);
    const edit = eraseAllOnLayers(base, stageFrame);
    if (!edit) return;
    endNudge();
    checkpoint('eraser.clearAll');
    setView(edit.doc);
    setSelection(null);
    setCells(null);
    if (!scope && edit.current !== null) setLayers(singleLayer(edit.current));
  };
  const clearSelection = (action: StepAction) => {
    if (!selection) return;
    checkpoint(action);
    setView(deleteStageSelection(view, selection));
    setSelection(null);
    // Apagar tira os quadros selecionados da Timeline, o lápis fica.
    setCells(null);
  };

  /**
   * Ctrl+G sem seleção: um grupo vazio em cima de tudo no nível atual, e já se entra na edição dele. Não é passo de
   * Desfazer nem muda o asterisco: o documento visível não mudou (o Ctrl+Z no começo da edição o desfaz, newGroupUndoable).
   */
  const newEmptyGroup = () => {
    const entered = enterNewGroupScope(doc, scope, { layer: activeLayer, frame: stageFrame });
    if (!entered) return;
    endNudge();
    setDoc(entered.doc);
    setScope(entered.scope);
    setSelection(null);
    setSubselection(null);
    setPen(null);
  };

  /** O que o passo de um comando ou painel do palco grava além do nome, pela seleção de antes (stageStepExtras). */
  const stepExtras = (before: StageSelection, edit: StageCommandEdit) => {
    const x = scope ? {} : stageStepExtras(before, edit, layers.current);
    return {
      ...(x.restoresLayers ? { restoresLayers: true as const } : {}),
      ...(x.redo ? { redoWith: { selection: x.redo.selection, layers: singleLayer(x.redo.current ?? layers.current) } } : {}),
    };
  };
  /**
   * O resultado de um comando do palco (Group, Ungroup, Break Apart, W/H): um passo de Desfazer com a camada atual de antes (várias camadas ou troca da atual)
   * e, no Break Apart com forma solta, o Refazer do original (stageStepExtras); depois o documento, a seleção e a atual novos.
   */
  const stageCommand = (edit: StageCommandEdit, action: StepAction, replay?: readonly ReplayOp[]) => {
    if (!selection) return;
    checkpoint(action, { ...(replay ? { replay } : {}), ...stepExtras(selection, edit) });
    if (edit.doc !== view) setView(edit.doc);
    setSelection(edit.selection);
    followStageCurrent(edit.current);
  };

  /**
   * Modify > Group, Ungroup e Break Apart com a seleção do palco (uma camada ou várias): um passo de Desfazer, gravado só se o comando fez algo. O Ctrl+G sem
   * seleção cria um grupo vazio e entra nele. Com a Subselection ativa vale a seleção guardada da Selection.
   */
  const groupCommand = (kind: 'group' | 'ungroup' | 'break', action: StepAction) => {
    if (!selection) {
      if (kind === 'group') newEmptyGroup();
      return;
    }
    const edit = kind === 'group' ? groupStageSelection(view, selection) : kind === 'ungroup' ? ungroupStageSelection(view, selection, fontEnvironment()) : breakApartStageSelection(view, selection, fontEnvironment());
    if (edit) stageCommand(edit, action);
  };

  /**
   * Duplo clique da Selection num grupo e Edit > Edit Selected / Edit in Place: entra na edição dele, com a seleção que o conteúdo tinha
   * na última saída (tudo num grupo novo). `reselect`: o que volta selecionado ao sair (Edit in Place com vários). Fora do histórico.
   */
  const enterGroupAt = (layer: number, index: number, reselect?: readonly number[], frame = stageFrame) => {
    const entered = enterScope(doc, scope, { layer, frame }, index, selection, reselect);
    if (!entered) return;
    endNudge();
    setDoc(entered.doc);
    setScope(entered.scope);
    setSelection(entered.selection);
    // Entrar no grupo tira as células da Timeline.
    setCells(null);
    setLayers(singleLayer(layer));
    setSubselection(null);
    setPen(null);
  };
  /** Sai até sobrarem `depth` níveis (0 = cena): a barra de edição, a seta de voltar, o duplo clique fora. Fora do histórico. */
  const exitTo = (depth: number) => {
    if (!scope) return;
    endNudge();
    // Lápis e células depois da saída são do core (exitEditing): o quadro selecionado na Timeline os mantém, sem ele o lápis vai para a camada do grupo.
    setFramesState(exitEditing(framesState, depth));
  };

  /** Edit > Edit Selected e Edit in Place: entra no elemento que a regra do original escolhe (editMenuTarget); item desabilitado não faz nada. */
  const editMenuCommand = (cmd: EditMenuCommand) => {
    if (!selection || isMultiLayer(selection) || selection.frame !== stageFrame) return;
    const content = frameContentAt(view, selection.layer, selection.frame);
    // Uma instância sozinha entra na edição do símbolo: Edit Selected isolado, Edit in Place no lugar.
    const instance = content ? instanceMenuTarget(content, frameSelectionOf(selection)) : null;
    if (content && instance !== null) {
      if (cmd === 'editSelected') symbolEditing.enterIsolated(content.elements[instance]!.instance!.symbolId);
      else symbolEditing.enterInPlace(selection.layer, instance, 'editInPlace');
      return;
    }
    const target = content && editMenuTarget(content, frameSelectionOf(selection), cmd);
    if (target) enterGroupAt(selection.layer, target.index, target.reselect);
  };

  /**
   * O que o Properties mostra para a seleção: uma forma solta, um Drawing Object ou um Group (propertiesTarget); null = o painel da
   * ferramenta ou do documento. Vale também com a Subselection, que guarda a seleção sem destaque.
   */
  const selectedTarget = (): PropertiesTarget | null => (selection ? stagePropertiesTarget(view, selection) : null);
  /** A lista Family do Properties e o Text > Font: o catálogo com os símbolos de fonte do documento, os nomes (Show font names in English) e a prévia (Show font preview). */
  const fontListOptions = () => ({ english: preferencesRef.current.text.showFontNamesInEnglish, symbols: symbolsOf(rootDoc) });
  const fontListProps = () => ({
    entries: fontFamilyEntries(fontEnvironment().catalog, fontListOptions()),
    preview: preferencesRef.current.text.showFontPreview,
    size: preferencesRef.current.text.fontPreviewSize,
  });
  /** Escolher um item da Family (do Properties): o símbolo de fonte vira `fontSymbol`; os outros, a família (a digitada + Enter grava a linha duas vezes). */
  const pickFontEntry = (entry: FontFamilyEntry, how: 'list' | 'typed') => {
    const item = entry.group === 'symbol' ? fontItemsOf(rootDoc).find((i) => fontSymbolRef(i) === entry.key) : undefined;
    textProps.apply(item ? fontSymbolChange(item, fontEnvironment().catalog, 'panel') : { kind: 'family', face: entry.key, via: how === 'typed' ? 'typed' : 'panel' });
  };
  /** O Properties do texto: o que mostrar, a caixa do campo (X e Y) e a mudança; null = sem painel de texto. */
  const textPanelProps = () => {
    if (!textProps.panel) return null;
    const target = selectedTarget();
    const edited = textEdit ? frameContentAt(view, textEdit.layer, textEdit.frame)?.elements[textEdit.element] : undefined;
    const box = target?.kind === 'text' ? target.box : edited ? textBox(edited) : null;
    return { view: textProps.panel, fontList: fontListProps(), onFamily: pickFontEntry, box, position: target?.kind === 'text' ? target.position : box ? ([box.minX, box.minY] as [number, number]) : null, onChange: textProps.apply, filterList: textFiltersView(selectedTextFields(view, filterSelection())) };
  };
  // Selecionar uma instância (e cada mudança no efeito dela, também o Ctrl+Z) passa o valor dela ao painel: o Style que ela tem lembra o dela.
  const instanceEffectsKey = JSON.stringify(selectedInstanceEffects(view, selection) ?? []);
  useEffect(() => {
    setColorEffectMemory((m) => rememberColorEffects(m, JSON.parse(instanceEffectsKey) as Parameters<typeof rememberColorEffects>[1]));
  }, [instanceEffectsKey]);
  /**
   * Properties > COLOR EFFECT: um gesto (Style, campo, cor do Tint) em todas as instâncias selecionadas, num passo de Desfazer gravado antes,
   * com o nome do original; também o Enter sem mudar o valor. Num arraste (slider, texto do Advanced) o passo só é gravado ao soltar.
   */
  const applyColorEffect = (change: ColorEffectChange) => {
    if (!gate('stageCommand') || !selection) return;
    const next = applyStageColorEffect(view, selection, change, colorEffectMemory);
    if (!next) return;
    const action = colorEffectStepAction(change);
    if (colorEffectDrag.current) colorEffectDrag.current.action = action;
    else {
      endNudge();
      checkpoint(action);
    }
    if (next !== view) setView(next);
  };
  /** Tipo, Options, First e Tracking da instância selecionada: um passo "Instance Property" por mudança, nenhum se o valor é o mesmo. */
  const applyInstance = (change: InstanceChange) => {
    if (!gate('stageCommand') || !selection) return;
    const next = applyInstanceChange(view, selection, change);
    if (!next) return;
    endNudge();
    checkpoint(instanceStepAction(change));
    setView(next);
  };
  /**
   * Properties > FILTERS: um gesto da lista em todas as instâncias selecionadas, num passo de Desfazer gravado antes (o campo grava duas
   * linhas, a primeira vazia, como o original: as duas com o estado de antes). Num arraste de número o passo só é gravado ao soltar.
   */
  /** A seleção a que o FILTERS vale: a do palco ou, com a edição de texto aberta, o campo em edição. */
  const filterSelection = (): PlacedSelection | null => {
    if (selection) return selection;
    const content = textEdit ? frameContentAt(view, textEdit.layer, textEdit.frame) : undefined;
    return textEdit && content?.elements[textEdit.element]?.text ? placeFrameSelection({ layer: textEdit.layer, frame: textEdit.frame }, groupsOnly(content.shape, [textEdit.element])) : null;
  };
  const applyFilterEdit = (edit: FilterListEdit) => {
    const sel = filterSelection();
    if (!gate('stageCommand') || !sel) return;
    // O campo de texto (escolhido ou em edição) tem a mesma seção; a instância tem a dela.
    const next = applyStageFilterEdit(view, sel, edit) ?? applyStageTextFilterEdit(view, sel, edit);
    if (!next) return;
    const { action, lines } = filterEditStep(edit);
    if (filterDrag.current) filterDrag.current.action = action;
    else {
      endNudge();
      for (let i = 0; i < lines; i++) checkpoint(action);
    }
    if (next !== view) setView(next);
  };
  const filterDragPhase = (phase: 'begin' | 'end') => {
    if (phase === 'begin') {
      filterDrag.current = { start: view, action: null };
      return;
    }
    const drag = filterDrag.current;
    filterDrag.current = null;
    // Um passo só para o arraste inteiro, e nenhum se o valor voltou ao de antes.
    const lists = (d: Doc) => JSON.stringify([selectedInstanceRefs(d, filterSelection()).map((r) => r.filters ?? null), selectedTextFields(d, filterSelection()).map((t) => t.filters ?? null)]);
    if (drag?.action && filterSelection() && lists(drag.start) !== lists(view)) {
      endNudge();
      checkpoint(drag.action, { doc: drag.start });
    }
  };
  /** Properties > DISPLAY > Blending: um passo "Blend Mode" por mudança; o mesmo modo não grava. */
  const applyBlend = (mode: BlendMode) => {
    if (!gate('stageCommand') || !selection) return;
    const next = applyStageBlend(view, selection, mode);
    if (!next) return;
    endNudge();
    checkpoint('instance.blend');
    setView(next);
  };
  /** Properties > DISPLAY > Cache as bitmap: um passo "Runtime Bitmap Caching" por clique, também com várias instâncias; sem mudança não grava. */
  const applyCache = (on: boolean) => {
    if (!gate('stageCommand') || !selection) return;
    const next = applyStageCacheAsBitmap(view, selection, on);
    if (!next) return;
    endNudge();
    checkpoint('instance.cacheAsBitmap');
    setView(next);
  };
  const filtersOfSelection = (): readonly Filter[] => displayView(selectedInstanceRefs(view, selection))?.filters ?? [];
  const storePresets = (list: readonly FilterPreset[]) => {
    setFilterPresets(list);
    window.host?.setFilterPresets?.(serializeFilterPresets(list));
  };
  const filtersPanel: FiltersPanelProps = {
    presets: presetMenuOrder(filterPresets),
    canPaste: filterClipboard !== null && filterClipboard.length > 0,
    onEdit: applyFilterEdit,
    onDrag: filterDragPhase,
    onCopy: setFilterClipboard,
    onPaste: (at) => filterClipboard && applyFilterEdit({ kind: 'paste', at, filters: filterClipboard }),
    onPreset: (command) => {
      if (typeof command === 'string') setPresetDialog(command);
      else {
        const preset = filterPresets.find((p) => p.name === command.apply);
        if (preset) applyFilterEdit({ kind: 'replace', filters: preset.filters });
      }
    },
    onBlend: applyBlend,
    onCache: applyCache,
  };
  const colorEffectDragPhase = (phase: 'begin' | 'end') => {
    if (phase === 'begin') {
      colorEffectDrag.current = { start: view, action: null };
      return;
    }
    const drag = colorEffectDrag.current;
    colorEffectDrag.current = null;
    // Um passo só para o arraste inteiro, e nenhum se o valor voltou ao de antes.
    const effects = (d: Doc) => JSON.stringify(selectedInstanceEffects(d, selection));
    if (drag?.action && selection && effects(drag.start) !== effects(view)) {
      endNudge();
      checkpoint(drag.action, { doc: drag.start });
    }
  };
  /**
   * Properties, Color, Swatches e as caixas do Tools: uma mudança de cor ou de traço. A barra muda sempre (a próxima forma usa a barra,
   * com algo selecionado a seleção é repintada (repaintFrameSelection), num passo de Desfazer gravado antes e só se algo
   * mudou (atributo que a seleção não tem ou valor igual não grava nada). Num gesto contínuo só a primeira mudança grava.
   */
  const applyPaint = (picked: PaintChange, opts: { recordUnchanged?: boolean } = {}) => {
    // O gradiente guarda no estilo a cor sólida da barra naquele momento (o Info a mostra sobre ele). Com uma hachura pronta mostrada a cor pedida recolore as linhas dela.
    const change = withBarSolid(hatchColorChange(picked, panelFillPaint, hatchEnabled), toolbar);
    setToolbar((t) => toolbarAfter(t, change));
    // Um gradiente escolhido que reajusta (Type, amostra do Swatches e do seletor) devolve a matriz travada à identidade.
    if ((change.kind === 'fillGradient' && change.fit === 'refit') || change.kind === 'fillBitmap') setLockFill(lockFillAfterBarGradient);
    // Tocando, repintar é gesto de palco: só a barra muda.
    if (!gate('stageCommand')) return;
    // Com texto em edição ou escolhido a cor de preenchimento pinta as letras (o gradiente e o resto não mudam nada).
    if (textProps.paint(change)) return;
    if (!selection) return;
    // Cada camada com parte da seleção muda só o que ela pegou (repaintStageSelection); a atual não muda.
    const edit = repaintStageSelection(view, selection, change);
    if (!edit) {
      // Um gesto do espectro grava a linha mesmo sem mudança (traço preto + espectro = "Stroke Color"), sem tocar documento nem seleção.
      if (opts.recordUnchanged) {
        endNudge();
        checkpoint(paintStepActions(change)[0]!);
      }
      return;
    }
    if (paintGesture.current !== 'recorded') {
      // O original grava mais de uma linha em alguns gestos (1 a 3 "Stroke Color" no gradiente do traço; "Stroke Size" + "Stroke Style"
      // no Hairline): a mudança inteira na primeira e as outras vazias, com o estado depois da mudança (escolha do Flush).
      const [first, ...more] = paintStepActions(change);
      checkpoint(first!, change.kind === 'fillColor' ? { replay: [{ kind: 'fillColor', color: change.color }] } : {});
      for (const action of more) checkpoint(action, { doc: scope ? unfocusDocument(doc, scope, edit.doc) : edit.doc, selection: edit.selection });
    }
    // Num gesto contínuo já gravado (o slider do Color) a linha fica com a cor final.
    else if (change.kind === 'fillColor') annotateReplay([{ kind: 'fillColor', color: change.color }]);
    if (paintGesture.current === 'open') paintGesture.current = 'recorded';
    if (edit.doc !== view) setView(edit.doc);
    setSelection(edit.selection);
  };
  /** Os bitmaps da Library na ordem da lista do Type Bitmap do Color. */
  const bitmapList = useMemo(() => colorBitmapList(realDoc.media ?? []), [realDoc.media]);
  const bitmapLookup = useMemo(() => bitmapLookupOf(realDoc.media), [realDoc.media]);
  // Os ids que o Type > Bitmap com a Library sem bitmaps acabou de importar: o primeiro na ordem da lista fica escolhido e vai para a seleção (o documento e a seleção de agora, depois da renderização).
  // A caixa fica guardada no momento do Type: o Import é assíncrono e a caixa ativa pode mudar no meio.
  const [importedBitmaps, setImportedBitmaps] = useState<{ readonly target: PaintTarget; readonly ids: readonly string[] } | null>(null);
  useEffect(() => {
    if (!importedBitmaps) return;
    setImportedBitmaps(null);
    const change = importedBitmapChange(importedBitmaps.target, bitmapList, importedBitmaps.ids);
    if (change) applyPaint(change);
  }, [importedBitmaps]); // eslint-disable-line react-hooks/exhaustive-deps
  /** O botão Import...: o Import to Library; o importado entra na lista e o bitmap escolhido não muda. */
  const importBitmap = () => void importer.run('library');
  /** Type > Bitmap: o bitmap lembrado ou o primeiro da Library; com a Library sem bitmaps abre o Import to Library. */
  const chooseBitmapType = () => {
    const step = bitmapTypeStep(colorTarget, colorTarget === 'stroke' ? panelStrokePaint : panelFillPaint, toolbar, bitmapList);
    if (!step) return;
    if (step.kind === 'import') {
      const target = colorTarget;
      void importer.run('library').then((ids) => {
        if (ids.length > 0) setImportedBitmaps({ target, ids });
      });
    } else applyPaint(step.change);
  };
  const chooseBitmapCell = (b: BitmapChoice) => applyPaint(bitmapCellChange(colorTarget, b));
  /** As hachuras da lista do Type Hatch do Color: as oito prontas e os símbolos Hatch da Library. */
  const hatchList = useMemo(() => colorHatchList(realDoc.library ?? []), [realDoc.library]);
  /** Type > Hatch: a última hachura (ou Diagonal) no preenchimento; sem efeito na caixa do traço ou com as opções do Flush desmarcadas. */
  const chooseHatchType = () => {
    const change = hatchTypeStep(colorTarget, panelFillPaint, toolbar, hatchList, hatchEnabled);
    if (change) applyPaint(change);
  };
  const chooseHatchCell = (h: HatchChoice) => {
    const change = hatchCellChange(colorTarget, h, panelFillPaint, toolbar, hatchEnabled);
    if (change) applyPaint(change);
  };
  // Um símbolo Hatch que sai da Library (Delete, ou o Desfazer de um Duplicate ou New Symbol): a barra com a hachura dele volta a sólido e a última é esquecida (toolbarAfterHatchDelete).
  useEffect(() => {
    setToolbar((t) => toolbarAfterHatchDelete(t, realDoc.library ?? []));
  }, [realDoc.library]);
  // Desmarcar as opções do Flush tira a hachura da barra (a cor fica): o que já está nas formas continua desenhado.
  useEffect(() => {
    if (!hatchEnabled) setToolbar(toolbarWithoutHatch);
  }, [hatchEnabled]);
  // Um bitmap que sai da Library (Delete, ou o Desfazer de um Import): a barra volta a sólido, como o original (toolbarAfterBitmapDelete).
  const lastMedia = useRef(realDoc.media);
  useEffect(() => {
    const before = lastMedia.current ?? [];
    lastMedia.current = realDoc.media;
    const after = realDoc.media ?? [];
    if (before.some((m) => m.kind === 'bitmap' && !after.some((n) => n.id === m.id))) setToolbar((t) => toolbarAfterBitmapDelete(t, after));
  }, [realDoc.media]);
  /** O fim de um gesto do espectro ou da barra: uma linha por gesto, também sem mudança quando a seleção tem o atributo da caixa ativa. */
  const commitSpectrum = (change: PaintChange) =>
    applyPaint(change, { recordUnchanged: spectrumRecordsUnchanged(selectionPaints ? selectionPaints[colorTarget] : null) });
  /**
   * O Swatches. A lista é do documento raiz (setRootDoc) e nenhum comando grava passo de Desfazer nem linha do History (o único passo é o do repintar a seleção ao aplicar
   * a amostra, applyPaint); a amostra vai pelo mesmo caminho do clique de antes (swatchesChange / gradientSwatchChange).
   */
  const applySwatch = (paint: { color: string } | { gradient: Gradient }) => {
    if ('color' in paint) {
      const shown = colorTarget === 'stroke' ? panelStrokePaint : panelFillPaint;
      const change = swatchesChange(colorTarget, shown === null ? null : (mixerColorOf(shown) ?? shown.color), paint.color);
      if (change) applyPaint(change);
      return;
    }
    // O Swatches põe o gradiente sempre no preenchimento e ativa a caixa de preenchimento.
    const change = gradientSwatchChange(panelFillPaint, paint.gradient);
    if (!change) return;
    setColorTarget('fill');
    applyPaint(change);
  };
  const swatches = useSwatchesActions({
    doc: () => realDoc,
    setRootDoc,
    markChanged: () => setFile(markChanged),
    toolbar: () => toolbar,
    applySwatch,
    defaults: swatchDefaults,
    ask: (text, answer) =>
      setSwatchPrompt({
        kind: 'alert',
        text,
        defaultAnswer: 'yes',
        answer: (yes) => {
          setSwatchPrompt(null);
          answer(yes);
        },
      }),
    documentKey: docSerial.current,
  });
  // O padrão gravado chega depois da partida: o Untitled-1 ainda intocado (sem caminho, sem passo e sem alteração) nasce com ele, como o do Document Properties.
  const untouched = useRef(false);
  untouched.current = !file.path && !file.dirty && history.past.length === 0;
  useEffect(() => {
    let alive = true;
    void window.host?.getDefaultSwatches().then((bytes) => {
      const list = bytes ? readClr(bytes) : null;
      if (!alive || !list) return;
      swatchDefaults.current = list;
      if (untouched.current) setRootDoc((root) => setSwatches(root, list));
    });
    return () => {
      alive = false;
    };
  }, []);
  /** O botão Custom: abre a janela no traço que o Properties mostra (o da seleção, ou o da barra sem ela). */
  const openStrokeStyle = () => {
    const target = selectedTarget();
    const shown = target && target.kind !== 'group' && target.paint.stroke ? target.paint.stroke.shown : toolbarStroke(toolbar);
    setStrokeDialog(openStrokeDialog(shown, toolbar.stroke));
  };
  const onPaintGesture = (phase: 'begin' | 'end') => {
    paintGesture.current = phase === 'begin' ? 'open' : 'idle';
  };
  /**
   * O campo Miter do Properties (regra do original em miterFieldStep): abrir grava um passo "Filter Order" vazio, cada confirmação
   * outro (mesmo com o valor igual) e o Esc nenhum; só a confirmação muda o valor. A barra muda com a confirmação; sem seleção nada é gravado.
   */
  const miterField = (g: MiterFieldGesture) => {
    const { records, change } = miterFieldStep(g);
    if (change) setToolbar((t) => toolbarAfter(t, change));
    if (!gate('stageCommand') || !selection) return;
    const edit = change && repaintStageSelection(view, selection, change);
    // O passo vai antes da mudança, com a seleção de antes; o vazio de abrir não muda nada e mantém a seleção.
    if (records) {
      endNudge();
      checkpoint('paint.miter');
    }
    if (!edit) return;
    if (edit.doc !== view) setView(edit.doc);
    setSelection(edit.selection);
  };
  /**
   * Smooth e Straighten da área Options da Selection: um passo de Desfazer por clique, também sem mudança, com a seleção de antes;
   * a conta (cada camada da seleção, no pixel de tela do zoom) é de adjustStageSelection. Sem seleção que habilite, nada.
   */
  const adjustSelection = (mode: AdjustMode) => {
    if (!selection || !gate('stageCommand')) return;
    const edit = adjustStageSelection(view, selection, mode, screenPx);
    if (!edit) return;
    checkpoint(adjustStepAction(mode));
    if (edit.doc !== view) setView(edit.doc);
    setSelection(edit.selection);
  };
  /** Properties X/Y: um passo de Desfazer, só se mudou algo. */
  const setSelectionPosition = (x?: number, y?: number) => {
    if (!selection || !gate('stageCommand')) return;
    const edit = moveStageSelectionTo(view, selection, x, y);
    if (!edit) return;
    checkpoint(x !== undefined ? 'properties.position' : 'properties.positionY', stepExtras(selection, edit));
    setView(edit.doc);
    setSelection(edit.selection);
    followCurrent(edit.current);
  };

  /**
   * Setas e Delete com a Subselection: um passo de Desfazer por tecla, só com ponto selecionado. A primeira edição
   * descarta a seleção guardada da Selection na mesma camada e quadro (senão a forma original voltaria por cima).
   */
  /**
   * Depois de mover uma seleção de várias camadas na cena a atual vira a mais de baixo com algo selecionado; uma camada só deixa as linhas como
   * estão. Na edição no lugar a atual não muda.
   */
  const followCurrent = (current: number | null) => {
    if (!scope && isMultiLayer(selection) && current !== null && current !== layers.current) setLayers(singleLayer(current));
  };
  /** Depois de Group, Ungroup, Break Apart e W/H a atual vai para a camada que o comando escolhe, mesmo com a seleção de uma camada só (o Ctrl+B seguinte é de uma camada fora da atual). */
  const followStageCurrent = (current: number | null) => {
    if (!scope && current !== null && current !== layers.current) setLayers(singleLayer(current));
  };
  /** A Subselection e as ferramentas do grupo da Pen que editam a camada tiram só a parte dela da seleção guardada. */
  const dropPart = (layer: number, frame: number) => {
    if (!selection || selection.frame !== frame || !partOn(selection, layer, frame)) return;
    setSelection(withLayerPart(selection, frame, layer, null, layers.current));
  };
  const editSubselection = (key: string, shift: boolean) => {
    if (!subselection || subselection.frame !== stageFrame || !subselection.sub.points.length) return;
    // A seleção guardada que tem edição (movida, transformada ou repintada) é solta antes: a edição gravaria no desenho de antes e a cor se perderia.
    // As teclas não fazem mais nada neste toque (os índices dos caminhos mostrados eram da forma de antes).
    if (selection && stageHoldsEdits(selection)) {
      commit();
      setSubselection(null);
      return;
    }
    const shape = layerShapeAt(view, subselection.layer, subselection.frame);
    if (!shape) return;
    const arrow = ARROWS[key];
    const px = shift ? 10 : 1;
    const edit = arrow ? nudgeAnchors(shape, subselection.sub, arrow[0] * px, arrow[1] * px) : deleteAnchors(shape, subselection.sub);
    if (!edit) return;
    // Cada toque da seta com a Subselection é uma linha Move Point (não soma, ao contrário da Selection).
    checkpoint(arrow ? 'subselection.nudge' : 'subselection.delete');
    updateView((d) => setLayerShape(d, subselection.layer, subselection.frame, edit.shape));
    dropPart(subselection.layer, subselection.frame);
    setSubselection(isEmptySubselection(edit.sub) ? null : { ...subselection, sub: edit.sub });
  };

  /**
   * Modify > Transform: Flip e Rotate 90°, com qualquer ferramenta. Parte solta: em torno do ponto de transformação (a seleção
   * levantada); grupos e Drawing Objects: pela matriz, em volta do centro da caixa (ou do ponto); seleção mista: em volta do
   * centro da caixa de tudo (transformCommandOnFrame). Um passo de Desfazer, só se o comando fez algo.
   */
  const transformSelected = (cmd: TransformCommand) => {
    if (!selection) return;
    const edit = transformStageCommand(view, selection, cmd);
    if (edit) stageCommand(edit, transformCommandStepAction(cmd), [{ kind: 'transform', command: cmd }]);
  };

  /** Modify > Transform > Free Transform, Distort, Scale e Rotate and Skew: a ferramenta passa a ser a Free Transform e o modo é o do item (null = nenhum). */
  const chooseTransformMode = (mode: ActiveTransformMode | null) => {
    selectTool('freeTransform');
    modeEvent({ kind: 'menu', mode });
  };

  /**
   * Modify > Transform > Remove Transform (menu e Ctrl+Shift+Z): a matriz de cada grupo ou Drawing Object selecionado volta à
   * identidade (removeTransformOnFrame). Habilitado, grava o passo mesmo sem mudar nada (passo vazio do original); desabilitado, nada.
   */
  const removeTransformSelected = () => {
    if (!selection) return;
    const edit = removeTransformStage(view, selection);
    if (edit) stageCommand(edit, 'transform.removeTransform');
  };

  /**
   * Modify > Combine Objects > Delete Envelope: cada Drawing Object selecionado volta ao conteúdo de antes do primeiro Envelope, com a matriz de agora; a
   * seleção fica vazia. Desabilitado (outra ferramenta, nada com Envelope): nada, sem passo de Desfazer.
   */
  const deleteEnvelopeSelected = () => {
    if (!selection || isMultiLayer(selection)) return;
    const content = frameContentAt(view, selection.layer, selection.frame);
    const edit = content && deleteEnvelopeOnFrame(content, frameSelectionOf(selection), activeTool);
    if (!edit) return;
    checkpoint('modify.deleteEnvelope');
    setView(setFrameContent(view, selection.layer, selection.frame, edit.content));
    setSelection(null);
  };

  /** Modify > Arrange (Bring to Front, Bring Forward, Send Backward, Send to Back): um passo de Desfazer, só se a ordem mudou. */
  const arrangeCommand = (cmd: ArrangeCommand) => {
    if (!selection) return;
    const edit = arrangeStageSelection(view, selection, cmd);
    if (edit) stageCommand(edit, arrangeStepAction(cmd));
  };

  /**
   * Modify > Arrange > Lock: trava os grupos e Drawing Objects selecionados, também em várias camadas, num passo "Lock Objects". Nada fica
   * selecionado e a camada atual não muda. Com forma solta na seleção ou sem elemento não faz nada (nem passo).
   */
  const lockSelected = () => {
    if (!selection || selection.frame !== stageFrame) return;
    const edit = lockStageSelection(view, selection);
    if (!edit) return;
    checkpoint('arrange.lock', stepExtras(selection, edit));
    setView(edit.doc);
    setSelection(null);
  };
  /**
   * Modify > Arrange > Unlock All: destrava todos os travados do nível em edição, em todas as camadas pegáveis do quadro, num passo "Unlock
   * All Objects", e deixa selecionados exatamente os destravados (a camada de cima entre elas vira a atual). Nenhum travado: nada, nem a soltura.
   * O retrato do passo guarda o documento e a seleção de antes da soltura (precedente: eraseAll).
   */
  const unlockAll = () => {
    const base = commitStageSelection(view, selection);
    const edit = unlockAllOnLayers(base, stageFrame, unlockKeys);
    if (!edit) return;
    checkpoint('arrange.unlockAll', unlockKeys ? { restoresLayers: true as const } : {});
    setView(edit.doc);
    setSelection(edit.selection);
    if (!scope && edit.current !== null) setLayers(singleLayer(edit.current));
  };

  /** Properties W/H: um passo de Desfazer, só se mudou algo (valor inválido, igual ao atual ou seleção mista não fazem nada; a forma solta escala pela caixa sem traço). */
  const setSelectionSize = (axis: SizeAxis, value: number, keepRatio: boolean) => {
    if (!selection || !gate('stageCommand')) return;
    // Várias camadas, ou forma solta e elemento na mesma camada: a caixa de toda a seleção (resizeStageSelection).
    const mixed = hasOtherParts(selection) || (hasShapeParts(frameSelectionOf(selection)) && (selection.groups?.length ?? 0) > 0);
    if (mixed) {
      const edit = resizeStageSelection(view, selection, axis, value, keepRatio, fontEnvironment());
      if (edit) stageCommand(edit, axis === 'w' ? 'properties.size' : 'properties.sizeH');
      return;
    }
    const edit = resizePartSelection(view, selection, axis, value, keepRatio);
    if (edit) stageCommand(edit, axis === 'w' ? 'properties.size' : 'properties.sizeH');
  };

  /**
   * Modify > Combine Objects (Union, Intersect, Punch, Crop): um passo de Desfazer, gravado só se o comando fez algo (desabilitado e Union
   * de um objeto só devolvem null). Age na seleção atual, a parte solta levantada inclusive.
   */
  const combineCommand = (cmd: CombineCommand) => {
    if (!selection) return;
    const edit = combineStageObjects(view, selection, cmd);
    if (edit) stageCommand(edit, combineStepAction(cmd));
  };
  /** Os itens do Combine Objects que a seleção deixa desabilitados. */
  const combineContent = selection && frameContentAt(view, selection.layer, selection.frame);
  // Edit, Ungroup e Delete Envelope valem só com uma camada; Arrange, Transform e Combine Objects têm a regra do palco.
  const frameSel = selection && combineContent && !isMultiLayer(selection) ? frameSelectionOf(selection) : null;
  // Área Options do Tools: os que funcionam vêm do estado do App, os inertes ficam nos valores iniciais (toolOptions.ts). Smooth, Straighten,
  // Distort e Envelope só habilitam com forma solta ou Drawing Object selecionado.
  const optionValues: ToolOptionValues = {
    ...INITIAL_TOOL_OPTION_VALUES,
    // O ímã do Tools mostra o último valor escolhido, não a cópia do documento da frente.
    snapToObjects: lastSnap.snapToObjects,
    objectDrawing,
    lockFill: lockFill.on,
    polygonMode: lassoPolygon,
    zoomReduce,
    pencilMode: pencilOptions.mode,
    brushMode: brushOptions.mode,
    brushSize: brushOptions.size,
    brushShape: brushOptions.shape,
    gapSize,
    faucet: eraserOptions.faucet,
    eraserMode: eraserOptions.mode,
    eraserTip: eraserOptions.tip,
    freeTransformMode,
  };
  const shapeSelected = stageSelectionHasShape(view, selection);
  // Distort e Envelope: com vários quadros a regra é outra (no máximo um Drawing Object).
  const distortOn = distortEnvelopeEnabled(view, selection);
  // O que o Unlock All alcança: com o Edit Multiple Frames, os keyframes do intervalo; na edição no lugar, só o quadro.
  const unlockKeys = scope ? undefined : multi?.keys;
  // A seleção mudou (soltou, ou virou algo que desabilita o Distort): o modo acompanha (nextFreeTransformMode, evento `selection`).
  useEffect(() => {
    modeEvent({ kind: 'selection', any: !!selection, distortEnabled: distortOn });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, distortOn]);
  // Modify > Shape: os seis primeiros itens habilitam como os botões Smooth e Straighten; Advanced Smooth e Advanced Straighten abrem as janelas,
  // Optimize abre a dele e Convert Lines to Fills age na hora; Expand Fill e Soften Fill Edges abrem as janelas deles.
  const combineOn = combineStageEnabled(view, selection);
  const disabledLabels = new Set(COMBINE_COMMANDS.filter((c) => !combineOn[c]).map((c) => COMBINE_LABELS[c]));
  if (!shapeSelected) for (const label of SHAPE_MENU_NEEDS_SHAPE) disabledLabels.add(label);
  // Modify > Convert to Symbol.: com seleção no quadro (F8); Ungroup não vale numa instância: Break Apart é que a desmonta.
  if (!convertEnabled(selection, stageFrame)) disabledLabels.add('Convert to Symbol...');
  // File > Revert só com arquivo e asterisco.
  for (const label of fileMenuDisabled(file)) disabledLabels.add(label);
  // Insert > Timeline > Layer Folder com uma mascarada ou guiada atual: desabilitado, como o Insert Folder do menu de contexto.
  const currentRow = doc.timelines[0]!.layers[layers.current];
  if (currentRow && isLinked(currentRow)) disabledLabels.add('Layer Folder');
  // Edit > Cut, Copy, Paste in Center, Paste in Place, Paste Special., Clear, Duplicate e Deselect All: pela seleção do palco, a área de transferência e a camada atual.
  const stageEnabled = stageClipboardEnabled({ selection, frame: stageFrame, subselection: activeTool === 'subselection', clipboard: stageClip.clipboard, pasteTarget: pasteTargetOk(view, activeLayer, pasteFrame), systemImage: stageClip.systemImage });
  for (const label of ['Cut', 'Copy', 'Paste in Center', 'Paste in Place', 'Paste Special...', 'Clear', 'Duplicate', 'Deselect All'] as const satisfies readonly StageClipboardLabel[]) if (!stageEnabled.has(label)) disabledLabels.add(label);
  // Com vários quadros, Ungroup e Break Apart em cinza só com formas soltas.
  const multiSel = selection && isMultiFrame(selection) ? selection : null;
  if (multiSel && !breakApartStageEnabled(multiSel)) disabledLabels.add('Break Apart');
  const ungroupOk = multiSel ? ungroupStageEnabled(view, multiSel) : !(frameSel && combineContent && frameSel.groups.length > 0 && !ungroupEnabled(combineContent, frameSel));
  if (!ungroupOk) disabledLabels.add('Ungroup');
  // Modify > Arrange: os quatro comandos só com elementos selecionados e nenhuma parte solta. Modify > Transform: nada sem seleção; Distort e
  // Envelope só com parte solta (num grupo ou Drawing Object sozinhos o original os desabilita).
  if (!arrangeStageEnabled(selection)) for (const c of ARRANGE_COMMANDS) disabledLabels.add(ARRANGE_LABELS[c]);
  // Lock segue a seleção (vale também em várias camadas, que o original travou, e-layers-both-locked); Unlock All, o que está travado no nível.
  if (!lockStageEnabled(selection && selection.frame === stageFrame ? selection : null)) disabledLabels.add(LOCK_LABELS.lock);
  if (!unlockAllEnabled(view, stageFrame, unlockKeys)) disabledLabels.add(LOCK_LABELS.unlockAll);
  // Com a seleção em várias camadas o submenu habilita inteiro (o Distort e o Envelope com forma solta ou Drawing Object).
  const stageTransform = !!selection && isMultiLayer(selection);
  const transformOn = stageTransform ? { enabled: true, distortEnvelope: distortOn } : transformMenuState(combineContent ?? null, frameSel);
  for (const item of TRANSFORM_MENU) {
    if (item === 'separator') continue;
    if (!transformOn.enabled || (!transformOn.distortEnvelope && (item.label === 'Distort' || item.label === 'Envelope'))) disabledLabels.add(item.label);
  }
  // Modify > Combine Objects > Delete Envelope: só com a Selection ativa e um Drawing Object que recebeu Envelope (a regra vive em drawingObject.ts).
  if (!deleteEnvelopeEnabled(combineContent ?? { shape: { edges: [] }, elements: [] }, frameSel, activeTool)) disabledLabels.add(DELETE_ENVELOPE_LABEL);
  // Remove Transform: com grupo ou Drawing Object na seleção, ou forma solta já transformada (o laço acima não o desabilita com só forma solta).
  if (!removeTransformStageEnabled(selection)) disabledLabels.add(REMOVE_TRANSFORM_LABEL);

  // Edit > Edit Selected, Edit in Place e Edit All: a habilitação vem da seleção do nível atual; o Edit All na cena só com a camada atual
  // travada ou escondida (e lá não faz nada).
  const editContent = frameSel && selection && selection.frame === stageFrame ? combineContent : null;
  const editOn = editMenuState(editContent || null, frameSel, !!scope, !scope && layerBlocksDrawing(doc.timelines[0]!.layers[layers.current]), symbolLevels.length > 0);
  // Uma instância sozinha habilita Edit Selected e Edit in Place (entram no símbolo).
  const loneInstance = !!editContent && !!frameSel && instanceMenuTarget(editContent, frameSel) !== null;
  if (!editOn.editSelected && !loneInstance) disabledLabels.add(EDIT_MENU_LABELS.editSelected);
  if (!editOn.editInPlace && !loneInstance) disabledLabels.add(EDIT_MENU_LABELS.editInPlace);
  if (!editOn.editAll) disabledLabels.add(EDIT_MENU_LABELS.editAll);
  // Edit Symbols (Ctrl+E) / Edit Document; Modify > Symbol > Swap Symbol. só com uma instância; Insert > Scene não vale dentro de símbolo.
  if (!symbolEditing.editSymbolsEnabled) disabledLabels.add('Edit Symbols');
  if (!symbolEditing.swapEnabled) {
    disabledLabels.add('Swap Symbol...');
    disabledLabels.add('Duplicate Symbol...');
  }
  if (symbolLevels.length > 0) disabledLabels.add('Insert Scene');
  // Play All Scenes fica cinza na edição de símbolo (isolada ou no lugar de um símbolo); Loop Playback e Test Scene não.
  if (!playAllScenesEnabled(symbolLevels.length > 0)) disabledLabels.add('Play All Scenes');
  // Import to Stage fica desabilitado com a camada atual travada, escondida ou pasta, o quadro além do fim, no meio de um tween e tocando; Import to Library, não.
  if (!importToStageEnabled(view, activeLayer, stageFrame, playback.playing)) disabledLabels.add('Import to Stage...');
  // Clear Guides só habilita com guias na timeline em edição (a cena ou o símbolo).
  if (guidesOf(rootDoc, guideOwner(symbolLevels)).length === 0) disabledLabels.add('Clear Guides');

  // Control: os cinco primeiros só com a linha do tempo de 2+ quadros.
  // Com Play All Scenes (e 2+ cenas) os cinco habilitam pelo filme (2+ quadros no total), não pela cena.
  const movieNow = playsAllScenes(realDoc, symbolLevels.length > 0);
  const controlOn = movieNow ? movieControlEnabled(sceneLengths(realDoc)) : controlEnabled(doc.timelines[0]!);
  if (!controlOn) for (const label of ['Play', 'Rewind', 'Go To End', 'Step Forward One Frame', 'Step Backward One Frame']) disabledLabels.add(label);

  // Edit > Timeline e Modify > Timeline: Cut, Copy, Paste, Clear, Select All Frames, Reverse Frames, Synchronize Symbols e Clear Keyframe habilitam pela seleção
  // de células e pelo clipboard (os mesmos itens do menu da célula); Distribute to Layers como o Convert to Symbol (há seleção no palco), fora da edição de grupo. Tocando, as células valem null.
  const frameItems = frameMenuEnabled(doc.timelines[0]!, playback.playing ? null : cells, frames.hasClipboard);
  for (const label of ['Remove Frames', 'Cut Frames', 'Copy Frames', 'Paste Frames', 'Clear Frames', 'Select All Frames', 'Reverse Frames', 'Synchronize Symbols', 'Clear Keyframe'] as const) {
    if (!frameItems.has(label)) disabledLabels.add(label);
  }
  if (!distributeEnabled(selection, stageFrame, scope)) disabledLabels.add('Distribute to Layers');
  // Insert > Shape Tween, Classic Tween e Remove Tween: seguem os trechos tocados; Remove Tween só aparece com tween num deles, no lugar do Motion Tween.
  const tweenMenu = insertTweenMenu(doc.timelines[0]!, playback.playing ? null : cells);
  if (!tweenMenu.shapeTween) disabledLabels.add('Shape Tween');
  if (!tweenMenu.classicTween) disabledLabels.add('Classic Tween');
  // O Window mostra Show Panels com o F4 ativo, junto com os rótulos da reprodução e da edição de símbolo.
  const labelOverrides: ReadonlyMap<string, string> = new Map([
    ...(playback.playing ? PLAYING_LABELS : symbolLevels.length > 0 ? INSIDE_LABELS : []),
    ...(ws.hideLabel === 'Show Panels' ? ([['Hide Panels', 'Show Panels']] as const) : []),
  ]);
  // O que um documento de telas muda nos menus (desliga as saídas do filme até o esconde Insert Scene, marca Screens).
  const screensMenu = screensMenuState(realDoc, screenSession.outlineHidden, preferences.prefs.extras.enabled);
  for (const label of screensMenu.disabled) disabledLabels.add(label);
  // Com o painel das telas ativo o Backspace é dele (apaga a tela): o Clear do Edit fica cinza.
  if (realDoc.screens && screenOutlineActive && !screenSession.outlineHidden) disabledLabels.add('Clear');
  const hiddenLabels = new Set([...(tweenMenu.removeTween ? [] : ['Remove Tween']), ...screensMenu.hidden]);
  // Sem documento a barra é a curta (ao abrir o programa) ou a completa com tudo o que precisa de documento cinza (depois de fechar o último).
  const noDocumentBar = home ? noDocumentMenus(menus, home.phase) : null;
  // O menu Text: o que está cinza e marcado para o alvo de agora (textMenuState).
  for (const command of textProps.menuState.disabled) disabledLabels.add(command);
  // As marcas do menu principal (AppBar) e do menu de contexto do palco (o item com comando copia a marca do rótulo dele).
  const checkedLabels = new Set([
    ...textProps.menuState.checked,
    ...screensMenu.checked,
    ...(checkedTransformItem(activeTool, freeTransformMode) ? [checkedTransformItem(activeTool, freeTransformMode)!] : []),
    ...ws.checks,
    ...(snapToObjects ? ['Snap to Objects'] : []),
    ...(snapAlign ? ['Snap Align'] : []),
    // Show Grid e Snap to Grid são do documento (as caixas das janelas são o mesmo estado); Snap to Pixels, do programa.
    ...(gridProps.settings.show ? ['Show Grid'] : []),
    ...(gridProps.settings.snap ? ['Snap to Grid'] : []),
    ...(snapToPixels ? ['Snap to Pixels'] : []),
    // Rulers, Show Guides, Lock Guides e Snap to Guides (View > Snapping) são do documento; as três caixas da janela Edit Guides são o mesmo estado.
    ...(guidesProps.rulers ? ['Rulers'] : []),
    ...(guidesProps.settings.show ? ['Show Guides'] : []),
    ...(guidesProps.settings.lock ? ['Lock Guides'] : []),
    ...(guidesProps.settings.snap ? ['Snap to Guides'] : []),
    // Control: Loop Playback é do documento; Enable Live Preview aparece marcado e desabilitado, como no original.
    ...(doc.loopPlayback ? ['Loop Playback'] : []),
    ...(realDoc.playAllScenes ? ['Play All Scenes'] : []),
    ...(realDoc.soundsMuted ? ['Mute Sounds'] : []),
    ...(doc.simpleButtons ? ['Enable Simple Buttons'] : []),
    ...(align.toStage ? [TO_STAGE_LABEL] : []),
    ...(showShapeHints ? [HINT_MENU_LABELS.show] : []),
    // View: só o Fit in Window recebe a marca do Magnification; o Preview Mode tem a bolinha no atual; Pasteboard e Hide Edges, o visto.
    ...(stageView.state.fitInWindow ? ['Fit in Window'] : []),
    PREVIEW_MODE_ITEMS.find((i) => i.mode === previewModeOf(doc))!.label,
    ...(pasteboardOn(doc) ? ['Pasteboard'] : []),
    ...(stageView.hideEdges ? ['Hide Edges'] : []),
    'Enable Live Preview',
    // Window > Toolbars: a marca é a barra visível.
    ...TOOLBAR_MENU_ITEMS.filter((i) => toolbarShown(toolbars.state, i.id)).map((i) => i.label),
  ]);
  // Modify > Shape > Add Shape Hint e Remove All Hints: só no keyframe de partida de um Shape Tween, fora da edição de grupo.
  const hintLayer = doc.timelines[0]!.layers[layers.current];
  const hintsEnabled = !playback.playing && hintCommandsEnabled(hintLayer, currentFrame, scope !== null);
  if (!hintsEnabled) {
    disabledLabels.add(HINT_MENU_LABELS.add);
    disabledLabels.add(HINT_MENU_LABELS.removeAll);
  }
  // Os marcadores só aparecem com o Show Shape Hints ligado, parado, na cena e num dos dois keyframes do tween da camada atual.
  const hintSiteNow = hintLayer ? hintSite(hintLayer, currentFrame) : null;
  const stageHints = showShapeHints && !playback.playing && scope === null && hintLayer && hintSiteNow ? { site: hintSiteNow, markers: hintMarkers(hintLayer, currentFrame) } : null;
  /** Um item do menu do botão direito num marcador: os mesmos comandos do Modify > Shape, sobre o marcador clicado. */
  const pickHintMenu = (item: HintMenuItem) => {
    const at = hintMenu;
    setHintMenu(null);
    if (!at) return;
    if (item === 'Show Hints') setShowShapeHints((shown) => hintVisibility(shown, 'toggle'));
    else if (item === 'Add Hint') hints.run({ kind: 'add' });
    else if (item === 'Remove Hint') hints.run({ kind: 'remove', index: at.index });
    else hints.run({ kind: 'removeAll' });
  };

  /** Itens de menu com ação, pelo rótulo (os outros ainda não fazem nada). */
  const runCommand = (label: string) => {
    // Sem documento só agem os comandos de noDocumentCommandEnabled (os outros ficam cinza no menu e o atalho não faz nada).
    if (homeRef.current && !noDocumentCommandEnabled(label, homeRef.current.phase)) return;
    // Com um campo em edição, o Cut, o Copy, o Paste in Center, o Select All e o Deselect All do Edit agem no texto.
    if (textEdit && text.runMenu(label)) return;
    // Os itens do menu Text (e os atalhos Ctrl+Shift+B, I, L, C, R, J e Ctrl+Alt+setas) agem no alvo de agora: a edição, os campos escolhidos ou a Text.
    if (textProps.menu(label)) return;
    // Tocando: o que o gesto faz vem de PLAYBACK_EFFECTS (portão).
    const gesture = menuGesture(label);
    if (gesture && !gate(gesture)) return;
    if (label === 'Document...') docProps.open();
    // Edit > Preferences... e Ctrl+U; não é gesto do documento (nenhum passo, nenhum asterisco).
    else if (label === 'Preferences...') preferences.open();
    else if (label === 'Font Mapping...') void files.editFontMapping();
    // Edit > Customize Tools Panel...; também não é gesto do documento (sem passo, sem asterisco).
    else if (label === 'Customize Tools Panel...') toolsPanel.open();
    // Edit > Keyboard Shortcuts...; também não é gesto do documento (sem passo, sem asterisco).
    else if (label === 'Keyboard Shortcuts...') shortcuts.open(hiddenIds);
    // Window > Toolbars; não é gesto do documento (nenhum passo, nenhum asterisco).
    else if (TOOLBAR_MENU_ITEMS.some((i) => i.label === label)) toolbars.toggle(TOOLBAR_MENU_ITEMS.find((i) => i.label === label)!.id);
    else if (label === 'Play') playback.toggle();
    else if (label in CONTROL_COMMANDS) playback.control(CONTROL_COMMANDS[label]!);
    // Loop Playback é do documento (vai no arquivo, marca o asterisco) e não é passo de Desfazer; tocando, vale para a próxima reprodução.
    else if (label === 'Loop Playback') {
      setDoc((d) => setLoopPlayback(d, !d.loopPlayback));
      setFile(markChanged);
    } else if (label === 'Play All Scenes') {
      // Do documento e do arquivo, mas sem asterisco, sem linha no History e sem Desfazer (keepPlayAllScenes); tocando, vale para a próxima reprodução.
      setRealDoc((d) => setPlayAllScenes(d, !d.playAllScenes));
    } else if (label === 'Mute Sounds') {
      // Do documento e do arquivo, sem linha no History e sem asterisco (keepSoundsMuted); ligar cala na hora.
      const on = !realDoc.soundsMuted;
      setRealDoc((d) => setSoundsMuted(d, on));
      sounds.setMuted(on);
    } else if (label === 'Test Scene') void publisher.testScene();
    else if (label === 'Enable Simple Buttons') {
      // Também do documento, sem linha no History (keepSimpleButtons nos três caminhos de restaurar).
      setDoc((d) => setSimpleButtons(d, !d.simpleButtons));
      setFile(markChanged);
    } else if (label === 'New...') void files.newDocument();
    else if (label === 'Open...') void files.open();
    // Com a aba .swf do Test Movie na frente, Ctrl+W e Close fecham a aba (a do documento continua como hoje).
    else if (label === 'Close') {
      if (movieTab?.active) window.host.closeTestMovie();
      else void files.close();
    }
    else if (label === 'Save') void files.save();
    else if (label === 'Save As...') void files.saveAs();
    // Close All e Save All agem em todos os documentos abertos (ordem de abertura); Revert reabre o arquivo gravado depois da pergunta.
    else if (label === 'Close All') void files.closeAll();
    else if (label === 'Save All') void files.saveAll();
    else if (label === 'Revert') void files.revert();
    // Outra vista do mesmo documento (Ctrl+Alt+K); termina o caminho da Pen, sem passo e sem asterisco.
    else if (label === 'Duplicate Window') duplicateWindow();
    // Pergunta pelos alterados na ordem de abertura, sem fechar nada; sem Cancel, a janela fecha.
    else if (label === 'Exit') void files.exit();
    // Help > About (nome do programa); não mexe no documento. F12 (o item Default do Publish Preview) chega aqui como 'Publish Preview'.
    else if (label === `About ${APP_NAME}`) setAboutOpen(true);
    // Help > Help do programa (F1): a janela não modal, sem filtro; aberta, a mesma volta ao topo.
    else if (label === `${APP_NAME} Help`) openHelp('', null);
    else if (label === 'Publish Preview') void publisher.publishPreview('default');
    // Não grava passo nem passa pelo portão da reprodução (não mexe no documento).
    else if (label === 'Associate .flu Files...') void window.host.associateNflFiles().then((r) => files.tell(r.message));
    // Confere na hora (mesmo com a conferência automática desligada); também não mexe no documento.
    else if (label === UPDATE_TEXTS.menu) void window.host.checkForUpdates().then((r) => files.tell(checkReplyText(r)));
    else if (label === 'Import to Stage...') void importer.run('stage');
    else if (label === 'Import to Library...') void importer.run('library');
    else if (label === 'Open External Library...') void files.openExternalLibrary();
    else if (label === 'Export Image...') void exporter.exportImage();
    else if (label === 'Export Movie...') void publisher.exportMovie();
    else if (label === 'Export HTML Canvas...') void exporter.exportHtml();
    else if (label === 'Test Movie') void publisher.testMovie();
    else if (label === TEST_FROM_CURRENT_SLIDE_LABEL) void publisher.testMovie('current');
    else if (label === 'Publish Settings...') publisher.openSettings();
    // File > Page Setup..., Print... (Ctrl+P) e File Info...; nenhum é passo (o asterisco vem do OK ou de imprimir).
    else if (label === 'Page Setup...') printer.openPageSetup();
    else if (label === 'Print...') void printer.print();
    else if (label === 'File Info...') printer.openFileInfo();
    else if (label === 'Publish') void publisher.publish();
    else if (label === 'Undo') step('undo');
    else if (label === 'Redo') step('redo');
    else if (label === 'Select All') selectAllShapes();
    else if (label === 'Find and Replace') toggleFindPanel();
    else if (label === 'Find Next') findNextFromMenu();
    // O menu Text; não são gestos do documento (a Setup é do programa; as trocas gravam o próprio passo).
    else if (label === 'Check Spelling...') spelling.checkSpelling();
    else if (label === 'Spelling Setup...') spelling.openSetup();
    else if (label === 'Deselect All') commit();
    else if (label === 'Paste in Center') pasteInCenter('menu');
    else if (label === 'Paste in Place') pasteInPlace('menu');
    else if (label === 'Paste Special...') setPasteSpecial(true);
    else if (STAGE_CLIPBOARD_MENU[label]) stageClip.run(STAGE_CLIPBOARD_MENU[label]!, 'menu');
    else if (label === EDIT_MENU_LABELS.editSelected) editMenuCommand('editSelected');
    else if (label === EDIT_MENU_LABELS.editInPlace) editMenuCommand('editInPlace');
    // Edit All vai direto para a cena; na cena (camada travada) é habilitado e não faz nada, como no original.
    else if (label === EDIT_MENU_LABELS.editAll) exitTo(0);
    else if (label === 'Group') groupCommand('group', 'modify.group');
    else if (label === 'Ungroup') {
      if (ungroupOk) groupCommand('ungroup', 'modify.ungroup');
    } else if (label === 'Convert to Symbol...') symbols.openConvert();
    else if (label === 'Advanced Smooth...') advanced.open('smooth');
    else if (label === 'Advanced Straighten...') advanced.open('straighten');
    else if (label === 'Optimize...') modifyShape.openOptimize();
    else if (label === 'Convert Lines to Fills') modifyShape.convertLinesToFills();
    else if (label === 'Expand Fill...') expandSoften.open('expand');
    else if (label === 'Soften Fill Edges...') expandSoften.open('soften');
    else if (label === 'New Symbol...') symbolEditing.openNewSymbol();
    else if (label === 'Edit Symbols') symbolEditing.editSymbolsCommand();
    else if (label === 'Swap Symbol...') symbolEditing.openSwap();
    else if (label === 'Duplicate Symbol...') symbolEditing.openDuplicateSymbol();
    else if (label === 'Distribute to Layers') timeline.distribute();
    else if (label === 'Break Apart') groupCommand('break', 'modify.breakApart');
    else if (label === 'History') ws.windowCommand('history');
    // Insert > Scene (o command próprio separa do Window > Other Panels > Scene, que mostra o painel).
    else if (label === 'Insert Scene') insertSceneCommand();
    else if (label in INSERT_SCREEN_COMMANDS) insertScreenCommand(INSERT_SCREEN_COMMANDS[label]!);
    else if (label === 'Scene') ws.windowCommand('scene');
    // Window > Other Panels > Screens esconde e mostra o Screen Outline (só no documento de telas).
    else if (label === 'Screens') {
      if (realDoc.screens) setScreenSession((s) => ({ ...s, outlineHidden: !s.outlineHidden }));
    }
    else if (label === 'Hide Panels') ws.hidePanels();
    else if (label in WINDOW_PANEL_LABELS) ws.windowCommand(WINDOW_PANEL_LABELS[label]!);
    // Insert > Timeline > Layer e Layer Folder, Modify > Timeline > Layer Properties...: os mesmos gestos dos botões e do duplo clique no ícone.
    else if (label === 'Layer' || label === 'Layer Folder' || label === 'Layer Properties...') timeline.runMenuCommand(label);
    // Ligar e desligar o ímã e o Snap Align não é passo de Desfazer, não marca o asterisco do arquivo e não encerra a soma das setas.
    else if (FRAME_MENU_COMMANDS[label]) frames.runCommand(FRAME_MENU_COMMANDS[label]!);
    else if (CLIPBOARD_MENU_COMMANDS[label]) frames.runClipboard(CLIPBOARD_MENU_COMMANDS[label]!);
    else if (TWEEN_MENU_COMMANDS[label]) frames.runTween(TWEEN_MENU_COMMANDS[label]!);
    else if (label === 'Select All Frames') frames.selectAll();
    else if (label === HINT_MENU_LABELS.add) {
      if (hintsEnabled && gate('command')) hints.run({ kind: 'add' });
    } else if (label === HINT_MENU_LABELS.removeAll) {
      if (hintsEnabled && gate('command')) hints.run({ kind: 'removeAll' });
    } else if (label === HINT_MENU_LABELS.show) setShowShapeHints((shown) => hintVisibility(shown, 'toggle'));
    // View > Rulers, Guides e Snap to Guides: do documento, sem passo de Desfazer; só criar, mover, tirar e o OK da janela marcam o "*".
    else if (label === 'Rulers') guideChange('rulers', (d) => setRulers(d, !rulersOn(d)));
    else if (label === 'Show Guides') guideChange('show', (d) => setGuideSettings(d, { ...guideSettingsOf(d), show: !guideSettingsOf(d).show }));
    else if (label === 'Lock Guides') guideChange('lock', (d) => setGuideSettings(d, { ...guideSettingsOf(d), lock: !guideSettingsOf(d).lock }));
    else if (label === 'Snap to Guides') guideChange('snap', (d) => setGuideSettings(d, { ...guideSettingsOf(d), snap: !guideSettingsOf(d).snap }));
    else if (label === 'Clear Guides') guideChange('clear', (d) => clearGuides(d, guideOwner(levelsRef.current)));
    else if (label === 'Edit Guides...') setGuidesDialog(openGuidesDialog(rootDoc));
    // Show Grid, Snap to Grid e Snap to Pixels: sem passo e sem "*"; Snap to Grid lembra o último estado (o documento novo nasce com ele). Edit Grid... e Edit Snapping... abrem as janelas.
    else if (label === 'Show Grid') gridChange('showGrid', (d) => setGridSettings(d, { ...gridSettingsOf(d), show: !gridSettingsOf(d).show }));
    else if (label === 'Snap to Grid') {
      const on = !gridSettingsOf(rootDoc).snap;
      gridChange('snapToGrid', (d) => setGridSettings(d, { ...gridSettingsOf(d), snap: on }));
      docProps.rememberGridSnap(on);
    } else if (label === 'Snap to Pixels') setSnapToPixels((on) => !on);
    else if (label === 'Edit Grid...') setGridDialog({ dialog: openGridDialog(rootDoc), focus: null });
    else if (label === 'Edit Snapping...') {
      const flags = { snapAlign, grid: gridSettingsOf(rootDoc).snap, guides: guideSettingsOf(rootDoc).snap, pixels: snapToPixels, objects: snapToObjects };
      setSnappingDialog({ dialog: openEditSnapping(flags, snapAlignSettingsOf(rootDoc), docProps.prefs.snappingAdvanced), focus: null });
    } else if (label === 'Snap to Objects') chooseSnapFlag('snapToObjects', !snapToObjects);
    else if (label === 'Snap Align') chooseSnapFlag('snapAlign', !snapAlign);
    else if (TRANSFORM_MODE_ITEMS.some((m) => m.label === label)) {
      // Escolher o item passa à Free Transform com aquele modo (também com a Selection ativa); não alterna, nem grava passo.
      if (!disabledLabels.has(label)) chooseTransformMode(TRANSFORM_MODE_ITEMS.find((m) => m.label === label)!.mode);
    } else if (TRANSFORM_COMMANDS.has(label)) transformSelected(label as TransformCommand);
    else if (label === REMOVE_TRANSFORM_LABEL) removeTransformSelected();
    else if (label === DELETE_ENVELOPE_LABEL) deleteEnvelopeSelected();
    else if (label === SCALE_AND_ROTATE_LABEL) {
      if (!disabledLabels.has(SCALE_AND_ROTATE_LABEL)) tpanel.openScaleRotate();
    }
    else if (label in ALIGN_MENU_COMMANDS) align.run(ALIGN_MENU_COMMANDS[label]!);
    else if (label === TO_STAGE_LABEL) align.toggleStage();
    else if (label === LOCK_LABELS.lock) lockSelected();
    else if (label === LOCK_LABELS.unlockAll) unlockAll();
    // View > Zoom In e Out, Magnification, Preview Mode, Pasteboard e Hide Edges (a regra vive em core/view.ts).
    else if (stageView.runLabel(label)) {
      // nada a fazer depois: o hook já aplicou
    } else {
      const combine = COMBINE_COMMANDS.find((c) => COMBINE_LABELS[c] === label);
      if (combine) combineCommand(combine);
      const arrange = ARRANGE_COMMANDS.find((c) => ARRANGE_LABELS[c] === label);
      if (arrange) arrangeCommand(arrange);
    }
  };

  /**
   * O menu de contexto do palco (botão direito). Cada item com comando é o mesmo do menu principal (runCommand, com a habilitação e a marca do rótulo
   * dele); as ações próprias (Edit, Show in Library, Swap Bitmap..., Set e Reset Transformation Point) e o Break Apart (que num grupo comum grava "Ungroup") são daqui.
   */
  const stageOne = selection && !isMultiLayer(selection) && selection.frame === stageFrame && combineContent ? { content: combineContent, sel: frameSelectionOf(selection) } : null;
  const stageInstance = stageOne ? instanceMenuTarget(stageOne.content, stageOne.sel) : null;
  const stageBitmap = stageOne && stageInstance === null && !stageOne.sel.lifted.floating.edges.length && stageOne.sel.groups.length === 1 ? (stageOne.content.elements[stageOne.sel.groups[0]!]?.bitmap ?? null) : null;
  const stageInstanceElement = stageOne && stageInstance !== null ? stageOne.content.elements[stageInstance]!.instance! : null;
  const stageMenu = useStageMenu({
    runCommand,
    hidden: u.stageMenuItems,
    disabledLabels,
    checkedLabels,
    removeTween: tweenMenu.removeTween,
    own: {
      editSymbol: stageInstanceElement !== null,
      libraryItem: stageInstanceElement !== null || stageBitmap !== null,
      swapBitmap: bitmapTarget !== null,
      transformPoint: stageInstanceElement !== null,
    },
    editSymbol: () => stageInstanceElement && symbolEditing.enterIsolated(stageInstanceElement.symbolId),
    showInLibrary: () => {
      const id = stageInstanceElement?.symbolId ?? stageBitmap?.mediaId;
      if (id) symbols.selectLibraryItems([id]);
    },
    swapBitmap: openSwapBitmap,
    transformPoint: (action) => {
      endNudge();
      checkpoint(action);
    },
    breakApart: () => {
      const gesture = menuGesture('Break Apart');
      if (gesture && !gate(gesture)) return;
      if (selection && selection.frame === stageFrame) groupCommand('break', stageSelectionBreakApartAction(view, selection));
    },
  });

  /** A janela de progresso de uma exportação (Export Movie, Publish, Test Movie, Export Image) aberta. É modal como as outras, mas o MCP ainda exporta por trás dela (na fila). */
  const exportProgressOpen = !!(publisher.progress || exporter.progress);
  /** Uma janela modal que não é a de progresso de uma exportação está aberta. */
  const otherModalOpen = !!(recoveryDialog || files.prompt || timeline.dialog || frames.dialog || hints.dialog || playback.dialog || swatchPrompt || historyActions.dialog || symbols.dialog || advanced.dialog || modifyShape.dialog || expandSoften.dialog || !!colorNotice || info.notice || exporter.options || exporter.htmlOptions || publisher.gifOptions || publisher.videoOptions || publisher.settings || printer.pageSetup || printer.fileInfo || aboutOpen || docProps.dialog || guidesDialog || gridDialog || snappingDialog || preferences.dialog || toolsPanel.dialog || shortcuts.dialog || envelopeDialog || pasteSpecial);
  /** Uma janela modal está aberta: nada passa por baixo dela (e o Test Movie em aba, uma vista nativa sobre o palco, sai da frente dela). */
  const modalOpen = otherModalOpen || exportProgressOpen;
  // O aviso de atualização é do main (getUpdateNotice na montagem + onUpdateNotice); `updateHidden` esconde-o enquanto o Restart now fecha a janela.
  const [updateNotice, setUpdateNotice] = useState<UpdateNoticeState | null>(null);
  const [updateHidden, setUpdateHidden] = useState(false);
  useEffect(() => {
    void window.host?.getUpdateNotice?.().then(setUpdateNotice);
    return window.host?.onUpdateNotice?.((n) => {
      setUpdateNotice(n);
      setUpdateHidden(false);
    });
  }, []);
  const answerUpdate = (answer: UpdateNoticeAnswer) => {
    if (answer !== 'restart') return window.host.answerUpdateNotice(answer);
    // Restart now passa pelo fechamento normal (pergunta pelos alterados); Cancel (false) devolve o aviso.
    setUpdateHidden(true);
    void files.requestWindowClose({ restartForUpdate: true }).then((left) => {
      if (!left) setUpdateHidden(false);
    });
  };
  /** O filme em aba some quando o player fecha (Ctrl+W dentro dele). */
  useEffect(() => window.host?.onTestMovieClosed?.(() => setMovieTab(null)), []);
  /** A vista do filme acompanha a área do palco (a janela, os painéis e as divisórias mudam o tamanho dela), aparece só com a aba .swf na frente e sai da frente das janelas. */
  useEffect(() => {
    if (!movieTab) return;
    const place = () => window.host?.setTestMovieTab?.({ ...(stageAreaBox() ? { bounds: stageAreaBox()! } : {}), visible: movieTab.active && !modalOpen });
    place();
    const area = document.querySelector('.stage-area');
    const observer = new ResizeObserver(place);
    if (area) observer.observe(area);
    window.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [movieTab, modalOpen]);
  /** Um botão do mouse apertado (um arraste do palco, o caminho da Pen): Ctrl+U espera. */
  const pointerHeld = useRef(false);
  useEffect(() => {
    const down = () => void (pointerHeld.current = true);
    const up = () => void (pointerHeld.current = false);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', up);
    };
  }, []);

  /** Ctrl+Tab: o vizinho na ordem das abas (a reprodução para no quadro dela; voltar não a retoma). */
  const cycleDocuments = (direction: 1 | -1) => {
    playback.halt();
    latestTabs.current.cycle(direction);
  };
  /**
   * O que uma tecla de comando faz quando nenhum ramo especial do `onKey` a tratou (a tecla que o usuário deu a um comando que não tinha, como o Flip Vertical):
   * o mesmo do clique no item do menu (`runCommand`, com a habilitação e a marca do rótulo dele), do Go to, do Publish Preview e do Workspace.
   */
  const runShortcutAction = (c: ShortcutCommand) => {
    const a = c.action;
    if (a.kind === 'menu') {
      if (!disabledLabels.has(a.label)) runCommand(a.label);
    } else if (a.kind === 'goTo') goToCommand(a.cmd);
    else if (a.kind === 'publishPreview') {
      // No documento de telas a F12 também fica desligada (como o item do menu).
      if (!disabledLabels.has('Publish Preview')) void publisher.publishPreview(a.item);
    }
    else if (a.kind === 'workspace') {
      if (a.item === 'factory' && a.name) ws.pickWorkspace(a.name);
      else if (a.item === 'new') setWorkspaceDialog({ kind: 'new', typed: '' });
      else if (a.item === 'manage') setWorkspaceDialog({ kind: 'manage', selected: null });
    }
  };
  const onKey = (e: KeyboardEvent) => {
    // Com uma pergunta aberta, nada passa por baixo do modal (ferramentas, Ctrl+Z...).
    if (modalOpen) return;
    // Sem documento o teclado é só o dos comandos que agem (Ctrl+N, Ctrl+O, Ctrl+Q, os painéis, as Preferences...): o resto (Ctrl+W, S, Z, Enter, Ctrl+Tab, as letras
    // das ferramentas, as setas) não faz nada.
    if (homeRef.current) {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') e.preventDefault();
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const homeName = keyName({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
      const homeHit = homeName ? commandsForKey(shortcuts.set, 'main', homeName, hiddenIds).find((c) => c.action.kind === 'menu' && noDocumentCommandEnabled(c.action.label, homeRef.current!.phase)) : undefined;
      if (homeHit && homeHit.action.kind === 'menu') {
        e.preventDefault();
        if (!e.repeat) runCommand(homeHit.action.label);
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        // Sem comando para a tecla, o atalho nativo do Electron (Ctrl+W = Close Window do menu padrão) não pode agir: sem documento Ctrl+W não faz nada.
        e.preventDefault();
      }
      return;
    }
    // A tecla vira o nome do original (Ctrl+Alt+Shift+Tecla) e o conjunto de atalhos escolhido diz que comandos ela tem; nenhum ramo abaixo compara tecla fixa
    // (a regra de tecla de comando nova é do catálogo, shortcutCatalog.ts). Esc, Space, setas, Ctrl+Tab e as teclas de edição de campos seguem fixos.
    const name = keyName({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey });
    const hits = name ? commandsForKey(shortcuts.set, 'main', name, hiddenIds) : [];
    const has = (id: string) => hits.some((c) => c.id === id);
    // Ctrl+F10 abre e fecha o painel History, também com o foco num campo do Properties. O preventDefault evita que o Windows trate o F10 como
    // o modo de menu.
    // Os atalhos dos painéis (Window, F4 e Ctrl+F10) valem também com o foco num campo de texto; a tecla segurada não age de novo.
    // Edit > Find and Replace (alterna o painel; com o foco dentro dele não faz nada) e Edit > Find Next (abre o painel fechado e continua) valem também com o foco num campo de texto.
    const fieldHit = hits.find((c) => TEXT_FIELD_COMMANDS.has(c.id));
    if (fieldHit) {
      e.preventDefault();
      if (e.repeat) return;
      if (fieldHit.id === `Help > ${APP_NAME} Help`) runCommand(`${APP_NAME} Help`);
      else if (fieldHit.id === 'Edit > Find and Replace') {
        if (e.target instanceof Element && e.target.closest('[data-panel="findReplace"]')) return;
        runCommand('Find and Replace');
      } else if (fieldHit.id === 'Edit > Find Next') runCommand('Find Next');
      else if (fieldHit.action.kind === 'menu') {
        const label = fieldHit.action.label;
        if (label === 'History') runCommand('History');
        else if (label === 'Hide Panels') runCommand('Hide Panels');
        else if (label === 'Scene') ws.windowCommand('scene');
        else if (WINDOW_PANEL_LABELS[label]) ws.windowCommand(WINDOW_PANEL_LABELS[label]!);
      }
      return;
    }
    // Ctrl+Tab e Ctrl+Shift+Tab trocam de documento (circular, na ordem das abas), também com o foco num campo do Properties, na lista ou na busca da Library; cada
    // keydown, também o de repetição, anda uma aba. Com um arraste do palco em andamento (botão apertado) não troca. Com o foco num campo de texto, ele primeiro tira o foco
    // (o campo termina a edição, no documento de antes) e a troca acontece no quadro seguinte, lendo o estado já atualizado.
    if (e.ctrlKey && !e.altKey && !e.metaKey && e.key === 'Tab') {
      e.preventDefault();
      if (pointerHeld.current || tabs.now().docs.tabs.length < 2) return;
      const direction = e.shiftKey ? -1 : 1;
      const field = document.activeElement;
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
        field.blur();
        requestAnimationFrame(() => cycleDocuments(direction));
      } else cycleDocuments(direction);
      return;
    }
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    // Com um campo de texto em edição o teclado é dele (setas, Home/End, Enter, Backspace, Ctrl+C/X/V/A/Z/Y, Esc); as letras não trocam de ferramenta.
    // As teclas que não são da edição (F-teclas, Ctrl+S, Ctrl+F10...) seguem como atalhos do programa.
    if (textEdit && text.onKey(e)) return;
    // Delete e Backspace com o foco na lista da Library apagam o item dela (LibraryPanel), nunca a seleção do palco.
    if ((e.key === 'Delete' || e.key === 'Backspace') && e.target instanceof HTMLElement && e.target.closest('[data-library-list]')) return;
    // Insert > New Symbol. (Ctrl+F8) e Convert to Symbol. (F8); Edit > Edit Symbols (Ctrl+E): só com símbolo para editar.
    if (has('Insert > New Symbol...')) {
      e.preventDefault();
      runCommand('New Symbol...');
      return;
    }
    if (has('Edit > Edit Symbols')) {
      e.preventDefault();
      if (symbolEditing.editSymbolsEnabled) runCommand('Edit Symbols');
      return;
    }
    // Edit > Preferences... (Ctrl+U): abre também tocando e na edição de símbolo; com um arraste do palco em andamento (botão apertado) não abre.
    if (has('Edit > Preferences...')) {
      e.preventDefault();
      if (!e.repeat && !pointerHeld.current) runCommand('Preferences...');
      return;
    }
    if (has('Modify > Convert to Symbol...')) {
      e.preventDefault();
      runCommand('Convert to Symbol...');
      return;
    }
    // Quadros: Ctrl+Alt+C, V, X copiam, colam e cortam, Ctrl+Alt+A seleciona todos, Alt+Backspace limpa.
    const frameClip = FRAME_CLIPBOARD_KEYS.find(([id]) => has(id));
    if (frameClip) {
      e.preventDefault();
      if (!gate('command')) return;
      if (frameClip[1] === 'selectAll') frames.selectAll();
      else frames.runClipboard(frameClip[1]);
      return;
    }
    // Edit > Cut, Copy, Paste in Center (Ctrl+X, C, V), Paste in Place (Ctrl+Shift+V) e Duplicate (Ctrl+D) agem nos objetos do palco. Os campos de texto já
    // saíram acima (o Ctrl+C num campo copia o texto).
    // Com o foco na lista da Library, Ctrl+X, C e V são dela (LibraryPanel), nunca do palco; Ctrl+Shift+V segue do palco.
    const inLibraryList = e.target instanceof HTMLElement && !!e.target.closest('[data-library-list]');
    if (e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && inLibraryList && ['x', 'c', 'v'].includes(e.key.toLowerCase())) return;
    const stageKey = STAGE_CLIPBOARD_KEYS.find(([id]) => has(id));
    if (stageKey) {
      e.preventDefault();
      // Ctrl+V com texto do sistema (copiado de fora ou do campo) cria um campo de texto; sem texto, cola os objetos do palco.
      if (stageKey[1] === 'pasteInCenter') {
        if (gate('stageCommand')) pasteInCenter('key');
        return;
      }
      if (stageKey[1] === 'pasteInPlace') {
        if (gate('stageCommand')) pasteInPlace('key');
        return;
      }
      // Com o foco no Screen Outline o Ctrl+X e o Ctrl+C são da tela; a tecla acaba aqui também na raiz, que não se corta.
      if (stageKey[1] === 'cut' || stageKey[1] === 'copy') {
        if (screenKeyTargets(realDoc, screenSession.choice, screenOutlineActive && !screenSession.outlineHidden)) {
          if (stageKey[1] === 'cut') cutScreenCommand();
          else copyScreenCommand();
          return;
        }
      }
      if (gate('stageCommand')) stageClip.run(stageKey[1], 'key');
      return;
    }
    // Edit > Undo e Redo (Ctrl+Z, Ctrl+Y); o preventDefault também barra o Desfazer do menu padrão do Electron.
    if (has('Edit > Undo') || has('Edit > Redo')) {
      e.preventDefault();
      step(has('Edit > Undo') ? 'undo' : 'redo');
      return;
    }
    // Control: Enter toca e para (um toque por aperto: a repetição do teclado não alterna de novo); vírgula e ponto andam um quadro, com o
    // Shift voltam ao 1 e vão ao fim. Depois dos campos de texto (o Enter que confirma um campo não toca) e antes das ferramentas.
    if (has('Control > Play')) {
      e.preventDefault();
      if (!e.repeat) playback.toggle();
      return;
    }
    const nav = PLAYBACK_KEYS.find(([id]) => has(id));
    if (nav) {
      e.preventDefault();
      playback.control(nav[1]);
      return;
    }
    // View > Go to: Home, Page Up, Page Down e End trocam de cena (cinza nas pontas e na edição de símbolo); com o foco na lista da Library elas rolam a lista.
    const goKey = hits.find((c) => c.action.kind === 'goTo');
    if (goKey && goKey.action.kind === 'goTo' && !(e.target instanceof HTMLElement && e.target.closest('[data-library-list]'))) {
      e.preventDefault();
      if (!e.repeat) goToCommand(goKey.action.cmd);
      return;
    }
    // Quadros: F5 insere, Shift+F5 remove, F6 e F7 convertem em keyframes e Shift+F6 limpa o keyframe; antes das ferramentas.
    const frameKey = FRAME_KEYS.find(([id]) => has(id));
    if (frameKey) {
      // Tocando, as F-teclas de quadros só passam pelo portão (como antes); o Esc tocando vem abaixo.
      e.preventDefault();
      if (gate('command')) frames.runCommand(frameKey[1]);
      return;
    }
    // O ramo genérico: a tecla que o usuário deu a um comando de menu (Go to, Publish Preview e Workspace também) age como o clique no item; a repetição da tecla
    // segurada só vale nos comandos de REPEATING_COMMANDS (os que já agiam a cada repetição). O Edit > Clear (Delete) tem ramo próprio mais abaixo.
    const generic = hits.find((c) => c.id !== 'Edit > Clear' && !c.disabled && c.action.kind !== 'goTo' && c.action.kind !== 'tool' && c.action.kind !== 'objectDrawing' && c.action.kind !== 'inert' && c.action.kind !== 'testMovie');
    if (generic) {
      e.preventDefault();
      if (e.repeat && !REPEATING_COMMANDS.has(generic.id)) return;
      runShortcutAction(generic);
      return;
    }
    if (e.key === ' ' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      setSpaceHand(true);
      return;
    }
    // Esc e as setas só valem sem modificadores (Ctrl+Esc, Ctrl+setas não fazem nada).
    if (e.ctrlKey || e.altKey || e.metaKey) {
      // A tecla de uma ferramenta dada com modificador (Ctrl+G numa ferramenta) entra no mesmo ponto das outras teclas de ferramenta.
      selectToolByKey(name, e);
      return;
    }
    // Esc fecha o menu da barra, e tocando não para a reprodução: o primeiro Esc fecha o menu e o seguinte sai do modo de menu (u-menu).
    if (e.key !== 'Escape') menuEsc.current = false;
    else if (playback.isPlaying() && (menuOpen.current || menuEsc.current)) {
      menuEsc.current = menuOpen.current;
      return;
    }
    // O Esc que só fecha um menu da barra não mexe no palco: não solta a seleção (Modify > Transform > Envelope + Esc segue com a forma selecionada).
    if (e.key === 'Escape' && menuOpen.current) {
      menuEsc.current = true;
      return;
    }
    // Esc cala todo som, tocando ou parado (e parado segue fazendo o de sempre).
    if (e.key === 'Escape') sounds.escape();
    // Esc tocando só para a reprodução (no quadro da tela), sem o resto do Esc.
    if (e.key === 'Escape' && playback.halt()) return;
    // Edit > Clear (Delete, Backspace e Clear no conjunto de fábrica): tocando, ele e as setas não fazem nada (gestos de palco).
    const clearKey = has('Edit > Clear');
    if ((clearKey || ARROWS[e.key]) && !gate('stageCommand')) return;
    // Subselection: Delete e setas agem nos pontos selecionados e nunca na seleção guardada; Esc limpa só a Subselection.
    if (activeTool === 'subselection' && (clearKey || ARROWS[e.key])) {
      e.preventDefault();
      editSubselection(e.key, e.shiftKey);
      return;
    }
    if (activeTool === 'subselection' && e.key === 'Escape') {
      setSubselection(null);
      setCells(null);
      return;
    }
    if (selection && clearKey) {
      clearSelection('selection.delete');
      return;
    }
    // As setas não fazem nada com a Gradient Transform (ela não entra na soma das setas).
    if (activeTool === 'gradientTransform' && ARROWS[e.key]) return;
    if (selection && ARROWS[e.key]) {
      e.preventDefault();
      const [dx, dy] = ARROWS[e.key]!;
      const px = e.shiftKey ? 10 : 1;
      if (!frameContentAt(view, selection.layer, mainKeyFrame(selection))) return;
      // Setas seguidas (Selection, Free Transform, Lasso) somam numa linha Move só: o passo grava o estado de antes do primeiro toque.
      checkpoint(activeTool === 'freeTransform' ? 'freeTransform.nudge' : 'selection.nudge', {
        replay: [{ kind: 'move', dx: dx * px, dy: dy * px }],
        ...(!scope && isMultiLayer(selection) ? { restoresLayers: true as const } : {}),
      });
      // Cada parte da seleção anda e funde na própria camada ao soltar.
      const edit = moveStageSelection(view, selection, dx * px, dy * px);
      setView(edit.doc);
      setSelection(edit.selection);
      // Na edição o lápis volta para a camada do grupo.
      const nextLayers = layersAfterNudge(scope, layers);
      if (nextLayers !== layers) setLayers(nextLayers);
      followCurrent(edit.current);
      return;
    }
    if (e.key === 'Escape') {
      // Esc esconde os caminhos mostrados e termina o caminho da Pen (o que já entrou no desenho fica).
      if (SHOWS_PATHS_TOOLS.has(activeTool)) setSubselection(null);
      if (activeTool === 'pen') setPen(null);
      // Esc também tira as células selecionadas na Timeline.
      setCells(null);
      if (!transformDragging.current) commit();
      return;
    }
    selectToolByKey(name, e);
  };
  /**
   * Object Drawing (J de fábrica) e as ferramentas, pelo conjunto de atalhos. J liga e desliga o Object Drawing com qualquer ferramenta, também a Selection
   * não é atalho de ferramenta. Termina o caminho da Pen aberto, como o Esc, mas não esconde os caminhos mostrados nem solta a seleção
   *. Segurar a tecla alterna uma vez só: a repetição do teclado não conta. A mesma tecla em duas ferramentas escolhe a que a casa mostra e depois alterna (toolForKey).
   */
  const selectToolByKey = (name: string | null, e: KeyboardEvent) => {
    if (name === null) return;
    const set = shortcuts.set;
    if (commandsForKey(set, 'main', name, hiddenIds).some((c) => c.action.kind === 'objectDrawing')) {
      const next = objectDrawingKey(objectDrawing, e.repeat);
      setObjectDrawing(next.objectDrawing);
      if (next.endsPenPath) setPen(null);
      return;
    }
    const tool = toolForKey(set, name, activeTool, (t) => {
      const slot = slotList(toolsPanel.panel.slots).findIndex((tools) => tools.includes(t));
      return slot >= 0 && slotShows(toolsPanel.panel, slot) === t;
    }, hiddenIds);
    if (tool) selectTool(tool);
  };
  // O listener é registrado uma vez e sempre chama a versão mais recente do tratador.
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    const up = (e: KeyboardEvent) => e.key === ' ' && setSpaceHand(false);
    window.addEventListener('keydown', listener);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // ---- os painéis Library (o principal, cada New library panel e cada Library externa) ----
  const frontSession = docSerial.current;
  const stageClipState: StageClipboardState = { view, selection, layer: activeLayer, frame: stageFrame, inScope: !!scope };
  const emptyLibraryDoc = useMemo(() => createEmptyDocument(), []);
  const nameOfSession = (id: number): string => tabTitle(tabs.documentEntries(file).find((e) => e.id === id)?.file ?? file);
  /**
   * Um documento de trás mudou na Library (soltar, Ctrl+V, Paste, abrir e fechar pasta, Select Unused Items): grava o passo no History DELE, põe o
   * documento novo e marca o arquivo; a aba da frente não muda. O estado guardado é só o que `checkpoint` grava para o da frente.
   */
  const editParkedLibrary = (id: number, action: StepAction, next: Doc) => {
    void ensureBitmaps(next);
    void ensureFonts(next);
    latestTabs.current.updateParked(id, (session) => {
      const e = session.editor;
      const before: Snapshot = { doc: e.real, scenes: e.scenes, sceneMemory: e.sceneMemory, symbolLevels: e.symbolLevels, selection: e.stage.selection, subselection: e.stage.subselection, pen: e.stage.pen, scope: e.stage.scope, layers: e.stage.layers, parked: e.stage.parked, frame: e.stage.frame, cells: e.stage.cells, screenChoice: e.screens?.choice ?? null };
      return { ...session, editor: { ...e, real: next }, history: sealSteps(record(session.history, before, stepRecord(action))), file: markChanged(session.file) };
    });
    undoCeiling.check();
  };
  const parkedLibraryUi = (id: number): LibraryUiState => latestTabs.current.parked(id)?.library ?? { selected: [], search: '' };
  const setParkedLibraryUi = (id: number, change: (u: LibraryUiState) => LibraryUiState) => latestTabs.current.updateParked(id, (session) => ({ ...session, library: change(session.library) }));
  /** O documento `id` na frente e, no quadro seguinte, o que `then` faz (os comandos que não agem num documento de trás: diferença aceita do original). */
  const bringToFront = (id: number, then: () => void) => {
    switchDocumentTab(id, 'menu');
    window.setTimeout(then, 0);
  };
  /** As props do corpo do painel `panel` (o principal, um New library panel ou uma Library externa). */
  const libraryHost = (panel: PanelId): LibraryHostProps => {
    const noop = () => {};
    const ext = isExternalLibraryPanel(panel) ? libraryPanels.externals.get(panel) : undefined;
    if (ext && isExternalLibraryPanel(panel)) {
      const up = (change: Parameters<typeof libraryPanels.updateExternal>[1]) => libraryPanels.updateExternal(panel, change);
      const rows = (e: typeof ext) => libraryRows(e.doc, e.sort, e.search).map((r) => r.id);
      return {
        panel,
        doc: ext.doc,
        selected: ext.selected,
        sort: ext.sort,
        search: ext.search,
        readOnly: true,
        head: null,
        onSelect: (ids) => up((e) => ({ ...e, selected: ids })),
        onSort: (column) => up((e) => ({ ...e, sort: nextLibrarySort(e.sort, column) })),
        onSearch: (text) => up((e) => ({ ...e, search: text })),
        // Renomear na externa vale só na memória: sem passo, sem asterisco, o arquivo nunca é gravado.
        onRename: (id, name) => up((e) => {
          const r = renameLibraryItem(e.doc, id, name);
          return r && 'doc' in r ? { ...e, doc: r.doc } : e;
        }),
        onDelete: noop,
        onNewFolder: () => null,
        onProperties: noop,
        onDuplicate: noop,
        onMoveTo: noop,
        onToggleFolder: (id) => up((e) => {
          const entry = findLibraryEntry(e.doc, id);
          const next = entry?.kind === 'folder' ? setFoldersExpanded(e.doc, [id], !entry.folder.expanded) : null;
          return next ? { ...e, doc: next, selected: visibleSelection(rows({ ...e, doc: next }), e.selected) } : e;
        }),
        onSetFoldersExpanded: (ids, expanded) => up((e) => {
          const next = ids === 'all' ? setAllFoldersExpanded(e.doc, expanded) : setFoldersExpanded(e.doc, ids, expanded);
          return next ? { ...e, doc: next, selected: visibleSelection(rows({ ...e, doc: next }), e.selected) } : e;
        }),
        onMove: noop,
        onEdit: noop,
        onNewSymbol: noop,
        onNewFont: noop,
        onClipboard: noop,
        onSelectUnused: noop,
        onDropOnPanel: (ids, targetPanel) => {
          // Da externa só se copia para a raiz da lista de um documento (a externa nunca é destino nem tem "mesmo documento").
          if (isExternalLibraryPanel(targetPanel)) return;
          const tv = libraryPanels.viewOf(targetPanel as PanelId, frontSession);
          if (tv.closed) return;
          const targetFront = tv.doc === frontSession;
          const targetDoc = targetFront ? doc : latestTabs.current.parked(tv.doc)?.editor.real;
          if (!targetDoc) return;
          const drop = (choice?: 'keep' | 'replace'): void => {
            const plan = planLibraryDrop(targetDoc, ext.doc, ids, { sourceId: -ext.serial, targetId: tv.doc, ...(choice ? { choice } : {}) });
            if (!plan) return;
            if (plan.kind === 'conflict') {
              return symbols.showDialog({
                kind: 'conflict',
                ok: (picked) => {
                  symbols.showDialog(null);
                  drop(picked);
                },
                cancel: () => symbols.showDialog(null),
              });
            }
            if (plan.kind === 'cycle') return symbols.showDialog({ kind: 'warning', text: "A symbol can't be placed inside itself.", ok: () => symbols.showDialog(null) });
            endNudge();
            if (targetFront) {
              checkpoint('library.drop');
              setView(plan.doc);
            } else editParkedLibrary(tv.doc, 'library.drop', plan.doc);
          };
          drop();
        },
        // Tira-se item da externa só arrastando: para o palco (a instância com o centro no mouse) ou para a lista de um documento. Só o item agarrado vai.
        onDropOnStage: (_ids, grabbed, x, y) => {
          const pt = stageApi.current?.clientToView(x, y);
          if (pt) symbolEditing.dropFromForeignLibrary(ext.doc, -ext.serial, grabbed, pt);
        },
      };
    }

    const v = libraryPanels.viewOf(panel, frontSession);
    // Sem documento a Library não lista nenhum ("Empty library"); depois de fechar o último o nome dele continua no cabeçalho (o painel fica cinza por CSS).
    const isFront = !v.closed && v.doc === frontSession;
    const isMain = panel === 'library';
    const shown: Doc = v.closed ? emptyLibraryDoc : isFront ? doc : (latestTabs.current.parked(v.doc)?.editor.real ?? emptyLibraryDoc);
    const ui: LibraryUiState = v.closed ? { selected: [], search: '' } : isFront ? { selected: symbols.librarySelected, search: symbols.librarySearch } : parkedLibraryUi(v.doc);
    const sort = isMain ? symbols.librarySort : libraryPanels.sortOf(panel);
    const head: LibraryHostProps['head'] = {
      name: home ? (home.lastName ?? '') : libraryPanelName(v, nameOfSession),
      list: libraryDocumentList(home ? NO_DOCUMENTS : documentTabs(tabs.now()), v, nameOfSession),
      pinned: v.pinned,
      onPick: (id) => libraryPanels.pick(panel, id, frontSession),
      onTogglePin: () => libraryPanels.togglePin(panel, frontSession),
      onNewPanel: () => void ws.openLibraryPanel('extra'),
    };
    const inert = !!v.closed;
    /** Um comando que só age no documento da frente: num documento de trás ele vem para a frente antes. */
    const onFront = (run: () => void) => () => (isFront ? run() : bringToFront(v.doc, run));
    // Os comandos do documento da frente passam por symbols; os de um de trás agem direto no estado guardado ou trazem o documento para a frente.
    const parkedExpand = (ids: readonly string[] | 'all', expanded: boolean) => {
      const next = ids === 'all' ? setAllFoldersExpanded(shown, expanded) : setFoldersExpanded(shown, ids, expanded);
      if (!next) return;
      editParkedLibrary(v.doc, 'library.expand', next);
      setParkedLibraryUi(v.doc, (u) => ({ ...u, selected: visibleSelection(libraryRows(next, sort, u.search).map((r) => r.id), u.selected) }));
    };
    const libraryClipboardInput = (): Parameters<typeof stageClip.library>[1] => ({
      doc: shown,
      selected: ui.selected,
      target: v.doc,
      stage: isFront ? stageClipState : null,
      applyItems: (next) => {
        if (isFront) {
          checkpoint('library.paste');
          setView(next);
        } else editParkedLibrary(v.doc, 'library.paste', next);
      },
      cut: (ids) => {
        if (isFront) symbols.deleteItems(ids, 'library.cut');
        else bringToFront(v.doc, () => latestSymbols.current.deleteItems(ids, 'library.cut'));
      },
    });
    return {
      panel,
      doc: shown,
      selected: ui.selected,
      sort,
      search: ui.search,
      head,
      onSelect: (ids) => (inert ? undefined : isFront ? symbols.selectLibraryItems(ids) : setParkedLibraryUi(v.doc, (u) => ({ ...u, selected: ids }))),
      onSort: (column) => (isMain ? symbols.sortLibraryBy(column) : libraryPanels.sortBy(panel, column)),
      onSearch: (text) => (inert ? undefined : isFront ? symbols.setLibrarySearch(text) : setParkedLibraryUi(v.doc, (u) => ({ ...u, search: text }))),
      onRename: (id, name) => (inert ? undefined : onFront(() => latestSymbols.current.renameItem(id, name))()),
      onDelete: (ids) => (inert ? undefined : onFront(() => latestSymbols.current.deleteItems(ids))()),
      onNewFolder: () => {
        if (inert) return null;
        if (isFront) return symbols.newFolder();
        bringToFront(v.doc, () => void latestSymbols.current.newFolder());
        return null;
      },
      onProperties: (ids) => (inert ? undefined : onFront(() => latestSymbols.current.openSymbolProperties(ids))()),
      onDuplicate: (id) => (inert ? undefined : onFront(() => latestSymbols.current.openDuplicate(id))()),
      onMoveTo: (ids) => (inert ? undefined : onFront(() => latestSymbols.current.openMoveTo(ids))()),
      onToggleFolder: (id) => {
        if (inert) return;
        if (isFront) return symbols.toggleFolder(id);
        const entry = findLibraryEntry(shown, id);
        if (entry?.kind === 'folder') parkedExpand([id], !entry.folder.expanded);
      },
      onSetFoldersExpanded: (ids, expanded) => (inert ? undefined : isFront ? symbols.setFoldersExpanded(ids, expanded) : parkedExpand(ids, expanded)),
      onMove: (ids, target) => (inert ? undefined : onFront(() => latestSymbols.current.moveItems(ids, target))()),
      onEdit: (id) => (inert ? undefined : onFront(() => symbolEditing.enterIsolated(id))()),
      onNewSymbol: () => (inert ? undefined : onFront(() => symbolEditing.openNewSymbol())()),
      onNewFont: () => (inert ? undefined : onFront(() => latestSymbols.current.openNewFont())()),
      onClipboard: (command) => {
        if (inert) return;
        // Cut e Copy agem onde estão; o Paste do menu põe a instância só quando o painel mostra o documento da frente (diferença aceita 4).
        stageClip.library(command, libraryClipboardInput());
      },
      onSelectUnused: () => {
        if (inert) return;
        if (isFront) return symbols.selectUnused();
        const plan = selectUnusedPlan(shown, sort, ui.search);
        if (plan.opened) editParkedLibrary(v.doc, 'library.expand', plan.opened);
        setParkedLibraryUi(v.doc, (u) => ({ ...u, selected: plan.select }));
      },
      onDropOnPanel: (ids, targetPanel, folder) => {
        // Soltar na lista de outro painel: o mesmo documento é o mover; outro documento copia para a raiz dele (sem instância).
        const tv = isExternalLibraryPanel(targetPanel) ? null : libraryPanels.viewOf(targetPanel as PanelId, frontSession);
        if (!tv || tv.closed) return;
        if (tv.doc === v.doc) return folder === null || findLibraryEntry(shown, folder)?.kind === 'folder' ? onFront(() => latestSymbols.current.moveItems(ids, folder))() : undefined;
        const targetFront = tv.doc === frontSession;
        const targetDoc = targetFront ? doc : latestTabs.current.parked(tv.doc)?.editor.real;
        if (!targetDoc) return;
        const drop = (choice?: 'keep' | 'replace'): void => {
          const plan = planLibraryDrop(targetDoc, shown, ids, { sourceId: v.doc, targetId: tv.doc, ...(choice ? { choice } : {}) });
          if (!plan) return;
          if (plan.kind === 'conflict') {
            return symbols.showDialog({
              kind: 'conflict',
              ok: (picked) => {
                symbols.showDialog(null);
                drop(picked);
              },
              cancel: () => symbols.showDialog(null),
            });
          }
          if (plan.kind === 'cycle') return symbols.showDialog({ kind: 'warning', text: "A symbol can't be placed inside itself.", ok: () => symbols.showDialog(null) });
          endNudge();
          if (targetFront) {
            checkpoint('library.drop');
            setView(plan.doc);
          } else editParkedLibrary(tv.doc, 'library.drop', plan.doc);
        };
        drop();
      },
      onDropOnStage: (ids, grabbed, x, y) => {
        const pt = stageApi.current?.clientToView(x, y);
        if (!pt || inert) return;
        // Os itens do documento da frente entram todos; os de outro documento, só o agarrado.
        if (isFront) symbolEditing.dropFromLibrary(ids, pt);
        else symbolEditing.dropFromForeignLibrary(shown, v.doc, grabbed, pt);
      },
    };
  };
  // Os painéis a mais e as externas que o layout tem (o principal vai dentro do PropertiesPanel).
  const libraryHostPanels = allGroups(ws.layout).flatMap((f) => f.group.tabs.filter((t) => isExtraLibraryPanel(t) || (isExternalLibraryPanel(t) && libraryPanels.externals.has(t))));
  // Um painel Library a mais fechado sai do layout (e a Library externa, da memória); o que o layout trocou (workspace) e não tem mais painel também.
  useEffect(() => {
    const removed = ws.pruneLibraryPanels();
    if (removed.length) libraryPanels.forget(removed);
    for (const r of removed) if (isExternalLibraryPanel(r)) libraryPanels.closeExternal(r);
    const present = new Set(allGroups(ws.layout).flatMap((f) => f.group.tabs));
    for (const id of libraryPanels.externals.keys()) if (!present.has(id) && !removed.includes(id)) libraryPanels.closeExternal(id);
  }, [ws.layout]);
  const latestSymbols = useRef(symbols);
  latestSymbols.current = symbols;

  return (
    <UiThemeContext.Provider value={uiTheme}>
    <BitmapLookupContext.Provider value={bitmapLookup}>
    <HatchLibraryContext.Provider value={realDoc.library ?? NO_LIBRARY}>
    <UnavailableContext.Provider value={u}>
    <SwatchesContext.Provider value={swatchesOf(realDoc)}>
    <SoundPreviewContext.Provider value={sounds.preview}>
    <div className="workspace" data-no-document={home ? home.phase : undefined}>
      <IconDefs />
      <AppBar
        theme={preferences.loaded && themeSwitcherOf(preferences.prefs) ? { pref: themePrefOf(preferences.prefs), onPick: preferences.setTheme } : null}
        workspace={{
          label: ws.selectorLabel,
          items: ws.workspaceItems,
          onPick: (item) => {
            // O submenu e o botão do workspace nunca passam pelo runCommand(label): um workspace chamado "Copy" não pode copiar.
            if (item.kind === 'workspace') ws.pickWorkspace(item.name);
            else if (item.kind === 'reset') ws.resetWorkspace();
            else if (item.kind === 'new') setWorkspaceDialog({ kind: 'new', typed: '' });
            else if (item.kind === 'manage') setWorkspaceDialog({ kind: 'manage', selected: null });
          },
        }}
        menus={noDocumentBar?.menus ?? screensMenus(menus, !!realDoc.screens)}
        noDocument={home !== null}
        onCommand={runCommand}
        onHelpSearch={(text) => openHelp(text.trim(), null)}
        publishPreview={{ items: publishPreviewMenu(publishSettingsOf(doc)), onPick: (item) => void publisher.publishPreview(item) }}
        textFont={{
          items: textFontMenu(fontEnvironment().catalog, textProps.panel?.character.family.value ?? textAttrs.face, fontListOptions()),
          // O símbolo de fonte da Library ("Nome*") escolhido pelo menu grava a mesma linha da família (Remove Italic).
          onPick: (family, style) => {
            const item = style === null ? fontItemsOf(rootDoc).find((i) => fontSymbolRef(i) === family) : undefined;
            if (item) return textProps.apply(fontSymbolChange(item, fontEnvironment().catalog, 'menu'));
            return textProps.font(family, style);
          },
        }}
        goTo={{ ...goToMenu(sceneNames(realDoc), sceneTrack, symbolLevels.length > 0 ? (findSymbol(rootDoc, hostSymbol(symbolLevels) ?? '')?.name ?? '') : null), onCommand: goToCommand, onPick: goToScene }}
        documents={{ items: home ? [] : windowMenuItems(tabs.docs, (id) => tabs.entries(file).find((e) => e.id === id)!.title), onPick: (id) => switchDocumentTab(id, 'menu') }}
        recentFiles={files.recent}
        onOpenRecent={(p) => {
          if (gate('document')) void files.openRecent(p);
        }}
        checkedLabels={checkedLabels}
        disabledLabels={noDocumentBar ? noDocumentBar.disabled : disabledLabels}
        hiddenLabels={hiddenLabels}
        labelOverrides={noDocumentBar ? noDocumentBar.labels : labelOverrides}
        onOpenChange={onMenuOpenChange}
        shortcutText={(path) => shortcutText(shortcuts.set, path.join(' > '))}
      />
      {exporter.options && <ExportImageDialog request={exporter.options} />}
      {exporter.htmlOptions && <ExportHtmlDialog request={exporter.htmlOptions} />}
      {publisher.gifOptions && <ExportImageDialog request={publisher.gifOptions} />}
      {publisher.videoOptions && <ExportVideoDialog request={publisher.videoOptions} />}
      {/* o Publish de dentro da Publish Settings deixa a Settings aberta; a janela de progresso vem depois dela (mesmo z-index: a última cobre) e o teclado é dela (a Settings ignora Enter e Esc). */}
      {publisher.settings && <PublishSettingsDialog request={publisher.settings} suspended={!!printer.fileInfo || !!publisher.progress} />}
      {publisher.progress && <ExportProgressDialog progress={publisher.progress} />}
      {exporter.progress && <ExportProgressDialog progress={exporter.progress} />}
      {printer.pageSetup && (
        <PageSetupDialog dialog={printer.pageSetup} onChange={printer.onPageSetupChange} onOk={() => void printer.pageSetupOk()} onCancel={printer.pageSetupCancel} suspended={!!files.prompt} />
      )}
      {printer.fileInfo && <FileInfoDialog title={file.name} dialog={printer.fileInfo} onChange={printer.onFileInfoChange} onOk={printer.fileInfoOk} onCancel={printer.fileInfoCancel} />}
      {guidesDialog && (
        <GuidesDialog
          dialog={guidesDialog}
          onChange={setGuidesDialog}
          onOk={() => {
            const dialog = guidesDialog;
            setGuidesDialog(null);
            guideChange('dialogOk', (d) => confirmGuidesDialog(d, guideOwner(levelsRef.current), dialog));
          }}
          onCancel={() => setGuidesDialog(null)}
          onClearAll={() => setGuidesDialog((d) => d && { ...d, clearAll: true })}
          onSaveDefault={() => docProps.saveGuideDefault(guidesDialog.settings)}
        />
      )}
      {gridDialog && (
        <GridDialog
          dialog={gridDialog.dialog}
          over={docProps.prefs.gridOver}
          focusField={gridDialog.focus}
          onChange={(dialog) => setGridDialog((g) => g && { ...g, dialog })}
          onOverChange={docProps.setGridOver}
          onOk={okGrid}
          onCancel={() => setGridDialog(null)}
          onSaveDefault={saveGridDefault}
          suspended={!!files.prompt}
        />
      )}
      {snappingDialog && (
        <EditSnappingDialog
          dialog={snappingDialog.dialog}
          focusField={snappingDialog.focus}
          onChange={(dialog) => setSnappingDialog((g) => g && { ...g, dialog })}
          onAdvancedChange={(advanced) => {
            setSnappingDialog((g) => g && { ...g, dialog: { ...g.dialog, advanced } });
            docProps.setSnappingAdvanced(advanced);
          }}
          onOk={okSnapping}
          onCancel={() => setSnappingDialog(null)}
          onSaveDefault={saveSnappingDefault}
          suspended={!!files.prompt}
        />
      )}
      {preferences.dialog && (
        <PreferencesDialog dialog={preferences.dialog} onChange={preferences.change} onOk={() => void preferences.ok()} onCancel={preferences.cancel} onBrowseFolder={(key) => void preferences.browseFolder(key)} suspended={!!files.prompt} catalog={fontEnvironment().catalog} mcpStatus={mcp.status} onCopyText={(text) => window.host?.writeClipboardText?.(text)} />
      )}
      {toolsPanel.dialog && (
        <CustomizeToolsDialog dialog={toolsPanel.dialog} toolKey={(id) => toolShortcutText(shortcuts.set, id)} onChange={toolsPanel.change} onOk={toolsPanel.ok} onCancel={toolsPanel.cancel} suspended={!!files.prompt} />
      )}
      {shortcuts.dialog && (
        <KeyboardShortcutsDialog dialog={shortcuts.dialog} onChange={shortcuts.change} onOk={shortcuts.ok} onCancel={shortcuts.cancel} onExport={() => void shortcuts.exportHtml()} suspended={!!files.prompt} />
      )}
      {docProps.dialog && (
        <DocumentPropertiesDialog
          dialog={docProps.dialog}
          defaults={docProps.prefs.defaults}
          onChange={docProps.onDialogChange}
          onOk={() => void docProps.ok()}
          onCancel={docProps.cancel}
          onMakeDefault={() => void docProps.makeDefault()}
          suspended={!!files.prompt}
        />
      )}
      <Dialogs prompt={files.prompt} />
      {recoveryDialog && <RecoveryDialog state={recoveryDialog} onAnswer={(a) => recoveryAnswer.current?.(a)} />}
      {help && <HelpWindow page={helpContent} query={help.query} anchor={help.anchor} nonce={help.nonce} front={infoFront === 'help'} onClose={() => setHelp(null)} onShowAll={() => openHelp('', null)} />}
      {newFeatures && <NewFeaturesWindow page={newFeaturesContent} nonce={newFeatures.nonce} front={infoFront === 'newFeatures'} onClose={() => setNewFeatures(null)} />}
      {aboutOpen && <AboutDialog version={__APP_VERSION__} holder={__APP_AUTHOR__} onClose={() => setAboutOpen(false)} />}
      <UpdateNotice notice={updateNotice} hidden={updateHidden || otherModalOpen} onAnswer={answerUpdate} />
      <SymbolDialogs dialog={symbols.dialog} />
      {envelopeDialog && (
        <EnvelopeDialog
          {...envelopeDialog}
          fps={doc.frameRate}
          unit={envelopeUnit}
          onUnit={setEnvelopeUnit}
          onPlay={(sound) => sounds.playEnvelope(envelopeDialog.item, sound)}
          onStop={sounds.stopEnvelope}
          onOk={(edit) => {
            closeEnvelopeDialog();
            frames.editSound(edit);
          }}
          onCancel={closeEnvelopeDialog}
        />
      )}
      <SpellingDialogs api={spelling} />
      <FilterPresetDialogs
        kind={presetDialog}
        presets={filterPresets}
        onSave={(name) => {
          const next = savePreset(filterPresets, name, filtersOfSelection());
          if (typeof next === 'string') return next;
          storePresets(next);
          return 'ok';
        }}
        onRename={(from, to) => {
          const next = renamePreset(filterPresets, from, to);
          if (typeof next === 'string') return next;
          storePresets(next);
          return 'ok';
        }}
        onDelete={(name) => storePresets(deletePreset(filterPresets, name))}
        onClose={() => setPresetDialog(null)}
      />
      {pasteSpecial && (
        <PasteSpecialDialog
          image={stageClip.systemImage}
          onOk={() => {
            setPasteSpecial(false);
            // A imagem de outro programa segue o caminho do Ctrl+V; a cópia do programa, o Paste in Center com a linha do Paste Special.
            if (stageClip.systemImage) pasteInCenter('menu');
            else stageClip.run('pasteSpecial', 'menu');
          }}
          onCancel={() => setPasteSpecial(false)}
        />
      )}
      {tpanel.dialog && <ScaleRotateDialog scale={tpanel.dialog.scale} rotate={tpanel.dialog.rotate} onOk={tpanel.scaleRotateOk} onCancel={tpanel.closeDialog} />}
      {advanced.dialog && <AdvancedDialog key={advanced.dialog.fields.kind} open={advanced.dialog.fields} onConfirm={advanced.confirm} onOk={advanced.ok} onCancel={advanced.cancel} />}
      {expandSoften.dialog && <ExpandSoftenDialog state={expandSoften.dialog} onOkExpand={expandSoften.okExpand} onOkSoften={expandSoften.okSoften} onCancel={expandSoften.cancel} />}
      {modifyShape.dialog && <OptimizeDialog open={modifyShape.dialog.fields} onConfirm={modifyShape.confirm} onOk={modifyShape.ok} onCancel={modifyShape.cancel} />}
      {strokeDialog && (
        <StrokeStyleDialog
          open={strokeDialog}
          onOk={(change) => {
            setStrokeDialog(null);
            applyPaint(change);
          }}
          onCancel={() => setStrokeDialog(null)}
        />
      )}
      <LayerDialogs dialog={timeline.dialog ?? frames.dialog ?? hints.dialog ?? playback.dialog ?? swatchPrompt ?? historyActions.dialog ?? (colorNotice ? { kind: 'notice', text: colorNotice, ok: () => setColorNotice(null) } : info.notice ? { kind: 'notice', text: info.notice, ok: info.closeNotice } : null)} />
      {stageMenu.menu && (
        <PopupMenu<StageMenuItem>
          at={stageMenu.menu.at}
          className="stage-menu"
          items={stageMenu.items}
          enabled={stageMenu.enabled}
          checked={stageMenu.checked}
          placement="flip"
          onPick={stageMenu.pick}
          onClose={stageMenu.close}
        />
      )}
      {hintMenu && hintSiteNow && (
        <PopupMenu<HintMenuItem>
          at={hintMenu}
          className="hint-menu"
          items={HINT_CONTEXT_MENU}
          enabled={hintContextEnabled(hintSiteNow)}
          checked={new Set<HintMenuItem>(showShapeHints ? ['Show Hints'] : [])}
          size={{ w: 190, h: 120 }}
          onPick={pickHintMenu}
          onClose={() => setHintMenu(null)}
        />
      )}
      <DockArea
        ws={ws}
        tabLabel={(panel) => (isExternalLibraryPanel(panel) ? externalLibraryTab(libraryPanels.externals.get(panel)?.name ?? '') : panelSpec(panel).tab)}
        autoCollapse={preferences.prefs.autoCollapseIconPanels}
        onPanelHelp={(panel) => openHelp('', helpPanelAnchor(panel))}
        timeline={
          <TimelinePanel
            noDocument={home !== null && noDocumentPanel('timeline', home.phase) === 'empty'}
            height={(ws.boxes.panels.find((p) => p.panel === 'timeline')?.box.h ?? 173) + 24}
            symbolType={symbolLevels.length > 0 ? (findSymbol(rootDoc, hostSymbol(symbolLevels) ?? '')?.symbolType ?? null) : null}
            doc={home ? timelineWithoutLayers(doc) : doc}
            currentFrame={currentFrame}
            layers={layers}
            cells={cells}
            playing={playback.playing}
            onFrameAction={onTimelineFrameAction}
            hasClipboard={frames.hasClipboard}
            onAction={onTimelineAction}
            onion={onionState}
            onOnionAction={onOnionAction}
            onFrameRate={(fps) => docProps.setFrameRate(fps, 'timeline')}
            onScrubFrameRate={(phase, fps) => docProps.scrubFrameRate(phase, fps, 'timeline')}
            view={timelineView.view}
            short={timelineView.short}
            layerColumnPx={timelineView.layerColumnPx}
            onLayerColumn={timelineView.setLayerColumn}
            onTimelineMenu={timelineView.pickMenu}
            onGoToFrame={onTimelineGoToFrame}
          />
        }
        stage={
          <>
          <StageArea
            editBar={toolbars.state.editBar}
            centerKey={`${tabs.docs.current}:${viewResetKey(symbolLevels)}:${contentsMoved}`}
            hints={stageHints}
            onHintDrop={(index, to) => hints.run(to ? { kind: 'move', index, to } : { kind: 'remove', index })}
            onHintMenu={(index, at) => {
              stageMenu.close();
              setHintMenu({ index, ...at });
            }}
            onStageMenu={(at, target) => {
              setHintMenu(null);
              stageClip.refreshSystemImage();
              stageMenu.open(at, target);
            }}
            onHintVisibility={(event) => setShowShapeHints((shown) => hintVisibility(shown, event))}
            simpleButtons={!!doc.simpleButtons}
            doc={advanced.stage?.doc ?? modifyShape.stage?.doc ?? view}
            editing={editing}
            infoIsolated={isolatedOrigin(symbolLevels)}
            sceneName={rootDoc.timelines[0]!.name}
            scenes={sceneNames(realDoc).map((name, i) => ({ name, checked: i === sceneTrack.current && symbolLevels.length === 0 }))}
            screen={screenOnStage}
            onPickScreen={pickScreen}
            outline={
              realDoc.screens && !screenSession.outlineHidden ? (
                <ScreenOutline
                  rows={screenRows}
                  width={screenSession.outlineWidth}
                  drawThumbnail={drawThumbnail}
                  onRowClick={clickOutlineRow}
                  onRowMenu={menuOutlineRow}
                  onToggle={toggleScreen}
                  onKey={screenOutlineKeyDown}
                  onResize={(width) => setScreenSession((s) => ({ ...s, outlineWidth: width }))}
                  canInsert={canInsertScreen(realDoc)}
                  onInsert={insertScreenCommand}
                  canDelete={canDeleteScreens(realDoc, chosen)}
                  onDelete={deleteScreenCommand}
                  onRename={renameScreenCommand}
                  dropAt={screenDropAtPointer}
                  onMove={moveScreenCommand}
                  menu={screenContextMenu(realDoc, chosen, u.screenMenuItems)}
                  onMenu={pickScreenMenu}
                  active={screenOutlineActive}
                  onActiveChange={setScreenOutlineActive}
                  renameRequest={screenRename}
                />
              ) : null
            }
            onPickScene={goToScene}
            symbolsMenu={editSymbolsMenuItems(rootDoc, symbolLevels)}
            onEditSymbol={symbolEditing.enterIsolated}
            onEnterInstance={(layer, index) => symbolEditing.enterInPlace(layer, index, 'doubleClick')}
            onBitmapDoubleClick={() => checkpoint('bitmap.doubleClick')}
            api={stageApi}
            onion={onionOnStage(onionState.onion, playback.playing, !!scope) ? onionState.onion : null}
            onEnterGroup={(layer, index, frame) => enterGroupAt(layer, index, undefined, frame)}
            multiFrame={scope ? null : multi}
            onExitTo={symbolEditing.exitTo}
            tabs={{
              entries: home ? [] : tabs.entries(file),
              current: tabs.docs.current,
              onActivate: (id) => switchDocumentTab(id, 'tab'),
              onClose: (id) => void files.close(id),
              onMove: tabs.move,
              movieTab,
              onMovieTabActive: (active) => setMovieTab((m) => (m && m.active !== active ? { ...m, active } : m)),
              onCloseMovieTab: () => window.host.closeTestMovie(),
            }}
            prefs={preferences.prefs}
            currentFrame={stageFrame}
            selectedLayer={activeLayer}
            zoom={zoom}
            fitInWindow={stageView.state.fitInWindow}
            pasteboard={pasteboardOn(doc)}
            previewMode={previewModeOf(doc)}
            hideEdges={stageView.hideEdges}
            onViewCommand={stageView.run}
            guides={guidesProps}
            zoomList={{ text: zoomListText(stageView.state), onChoose: stageView.choose, onTyped: stageView.typed }}
            activeTool={spaceHand ? 'hand' : activeTool}
            drawStyle={drawStyle}
            pencilOptions={pencilOptions}
            brushOptions={brushOptions}
            rectangleOptions={rectangleOptions}
            onRectangleOptions={setRectangleOptions}
            ovalOptions={ovalOptions}
            onBrush={onBrush}
            eraserOptions={eraserOptions}
            lassoPolygon={lassoPolygon}
            gapSize={gapSize}
            lockFill={lockFill}
            onLockFillChange={setLockFill}
            zoomReduce={zoomReduce}
            snap={{ snapToObjects, snapAlign }}
            grid={gridProps}
            onPickStyle={pickStyle}
            onDraw={(shape) => {
              // Só as cinco ferramentas de desenho chamam onDraw (isDrawStepTool).
              if (!isDrawStepTool(activeTool)) return;
              const committed = commit();
              // Com o Object Drawing ligado a forma vira um Drawing Object novo por cima de tudo, que não funde com nada e fica selecionado.
              if (objectDrawing && OBJECT_DRAWING_TOOLS.has(activeTool)) {
                const drawn = drawObjectOnLayer(committed, activeLayer, stageFrame, shape);
                if (!drawn) return;
                checkpoint(drawStepAction(activeTool, true));
                setView(drawn.doc);
                setSelection(placeFrameSelection({ layer: activeLayer, frame: stageFrame }, drawn.selection));
                return;
              }
              const next = drawOnLayer(committed, activeLayer, stageFrame, shape);
              if (next === committed) return;
              checkpoint(drawStepAction(activeTool, false));
              setView(next);
            }}
            selection={advanced.stage ? advanced.stage.selection : modifyShape.stage ? modifyShape.stage.selection : selection}
            onSelectionChange={selectOnStage}
            onCommitSelection={commit}
            text={text.stage}
            onSelectLayer={(i) => setLayers(singleLayer(i))}
            onBlockedDraw={timeline.onBlockedDraw}
            onInterpolatedDraw={timeline.onInterpolatedDraw}
            onInterpolatedDrag={frames.dragKeyframe}
            onCheckpoint={checkpoint}
            onRenameStep={(action) => setHistory((h) => renameLastStep(h, STEP_ACTIONS[action]))}
            onStepReplay={annotateReplay}
            onDiscardStep={() => {
              const saved = discardable.current;
              if (!saved) return;
              const next = unrecord(history, saved.history);
              if (next === history) return;
              setHistory(next);
              setFile(saved.file);
              discardable.current = null;
            }}
            playing={playback.playing}
            frameCacheOwner={tabs.documents().current}
            onPlaybackDraw={playback.onPlaybackDraw}
            onButtonPassage={sounds.buttonPassage}
            onStagePress={(press) => {
              endNudge();
              // O clique no palco tira o painel "Screen" do Properties (a tela deixa de ser a escolhida).
              if (screenSessionRef.current.picked) setScreenSession((s) => ({ ...s, picked: false }));
              // O aperto com algo selecionado (sem Shift) desliga o Hide Edges.
              stageView.stagePress({ tool: activeTool, hadSelection: !!selection, shift: press.shift });
              // O aperto no palco tira as células selecionadas (menos com a Hand e a Zoom, que não selecionam nada).
              if (pressEndsNudge(activeTool)) setCells(null);
              // Um aperto no palco com várias camadas selecionadas na Timeline deixa só a atual.
              if (layers.selected.length > 1) setLayers(singleLayer(layers.current));
            }}
            subselection={subselection}
            onSubselectionChange={setSubselection}
            pen={pen}
            onPenChange={setPen}
            onPenSegment={(layer, frame, segment, before) => {
              const committed = commit();
              // Camada travada: nada entra no desenho e não há passo de Desfazer.
              if (committed.timelines[0]!.layers[layer]?.locked) return undefined;
              // Onde o segmento entra é do core (penSegmentPlace): no Drawing Object do caminho, num objeto novo (o primeiro segmento com o
              // Object Drawing ligado; a Pen não o deixa selecionado) ou no desenho solto, onde o caminho começou.
              const place = penSegmentPlace(before.object, objectDrawing);
              // O bitmap do traço é centrado no que o destino já tinha (penSegmentOver).
              if (place.kind === 'object') {
                const content = frameContentAt(committed, layer, frame);
                const target = content?.elements[place.index];
                if (!content || !target || target.instance || target.bitmap) return undefined;
                checkpoint('pen.segment.objectDrawing', { pen: before });
                setView(setFrameContent(committed, layer, frame, drawIntoObject(content, place.index, penSegmentOver(segment, target.shape))));
                return place.index;
              }
              if (place.kind === 'newObject') {
                const drawn = drawObjectOnLayer(committed, layer, frame, penSegmentOver(segment, emptyShape()));
                if (!drawn) return undefined;
                checkpoint('pen.segment.objectDrawing', { pen: before });
                setView(drawn.doc);
                return drawn.index;
              }
              const next = drawOnLayer(committed, layer, frame, penSegmentOver(segment, frameContentAt(committed, layer, frame)?.shape ?? emptyShape()));
              if (next === committed) return undefined;
              checkpoint('pen.segment', { pen: before });
              setView(next);
              return undefined;
            }}
            onShapeChange={(layer, frame, shape) => {
              updateView((d) => setLayerShape(d, layer, frame, shape));
              // Editar com a Subselection (ou as ferramentas do grupo da Pen) descarta a seleção guardada da Selection na mesma camada e quadro.
              if (SHOWS_PATHS_TOOLS.has(activeTool)) dropPart(layer, frame);
            }}
            onContentChange={(layer, frame, content) => updateView((d) => setFrameContent(d, layer, frame, content))}
            freeTransformMode={freeTransformMode}
            onDragActiveChange={(active) => {
              transformDragging.current = active;
            }}
          />
          {home && (
            <NoDocumentArea
              screen={home.screen}
              welcome={{
                recent: welcomeRecent,
                createNew: WELCOME_CREATE_NEW,
                templates: welcomeTemplateItems(TEMPLATE_CATEGORIES),
                dontShowAgain: dontShowAgainChecked(preferences.prefs.onLaunch),
                onOpenRecent: (path) => void files.openFromWelcome(path),
                onOpen: () => void files.open(),
                onCreate: (id) => void files.createFromWelcome(welcomeCreateRequest(id)),
                onTemplate: (category) => void files.newDocument({ category }),
                onGettingStarted: () => openHelp('', null),
                onNewFeatures: openNewFeatures,
                onDontShowAgain: (checked) => {
                  const r = toggleDontShowAgain(preferences.prefs.onLaunch, checked);
                  preferences.setOnLaunch(r.onLaunch);
                  if (r.alert) void files.tell(r.alert);
                },
              }}
            />
          )}
          </>
        }
        groups={
          <>
          <ColorPanel
            strokePaint={panelStrokePaint}
            fillPaint={panelFillPaint}
            toolbar={toolbar}
            onFieldInvalid={setColorNotice}
            colorMode={colorMode}
            onColorMode={setColorMode}
            target={colorTarget}
            onTargetChange={setColorTarget}
            onPaint={applyPaint}
            onSpectrumCommit={commitSpectrum}
            onPaintGesture={onPaintGesture}
            noColorEnabled={noColorEnabled}
            noColorStroke={!STROKE_ONLY_TOOLS.has(activeTool)}
            noColorFill={!FILL_ONLY_TOOLS.has(activeTool)}
            onSwapColors={swapColors}
            onBlackWhite={blackWhite}
            swatches={swatches}
            bitmaps={bitmapList}
            bitmapCell={markedBitmapCell(colorTarget, selectionPaints, toolbar)}
            onBitmapType={chooseBitmapType}
            onBitmapCell={chooseBitmapCell}
            onImportBitmap={importBitmap}
            hatches={hatchList}
            hatchOn={hatchEnabled}
            onHatchType={chooseHatchType}
            onHatchCell={chooseHatchCell}
          />
          <AlignPanel transform={tpanel} info={info} toStage={align.toStage} onAlign={(cmd: AlignCommand) => gate('stageCommand') && align.run(cmd)} onToStage={align.toggleStage} />
          <PropertiesPanel
            noDocument={home !== null && noDocumentPanel('properties', home.phase) === 'blank'}
            doc={doc}
            docName={file.name}
            activeTool={activeTool}
            toolbar={toolbar}
            onPaint={applyPaint}
            onPaintGesture={onPaintGesture}
            onMiterField={miterField}
            onColorEffect={applyColorEffect}
            onColorEffectDrag={colorEffectDragPhase}
            onInstanceChange={applyInstance}
            filtersPanel={filtersPanel}
            onOpenStrokeDialog={openStrokeStyle}
            onOpenPublishSettings={publisher.openSettings}
            sections={docProps.prefs.sections}
            onToggleSection={docProps.toggleSection}
            onEditSize={docProps.open}
            onFrameRate={(fps) => docProps.setFrameRate(fps, 'properties')}
            onScrubFrameRate={(phase, fps) => docProps.scrubFrameRate(phase, fps, 'properties')}
            onStageColor={docProps.setBackground}
            target={selectedTarget()}
            text={textPanelProps()}
            screen={screenSession.picked && realDoc.screens ? chosenScreenProperties(realDoc, chosen) : null}
            onScreenRename={(name) => renameScreenCommand(chosen[0]!, name)}
            frame={framePanelShown(doc.timelines[0]!, playback.playing ? null : cells)}
            frameLabel={labelField(doc.timelines[0]!, playback.playing ? null : cells)}
            frameLabelKey={`${layers.current}:${currentFrame}:${JSON.stringify(cells?.rows ?? null)}`}
            onFrameLabel={frames.editLabel}
            frameTween={tweenField(doc.timelines[0]!, playback.playing ? null : cells)}
            onFrameTween={frames.editTween}
            onFrameTweenLive={frames.liveTween}
            onFrameTweenDrag={frames.dragTween}
            frameSound={soundField(doc.media ?? [], doc.timelines[0]!, playback.playing ? null : cells)}
            onFrameSound={frames.editSound}
            onFrameSoundLive={frames.liveSound}
            onFrameSoundDrag={frames.dragSound}
            onFrameSoundEnvelope={openEnvelopeDialog}
            onSetPosition={setSelectionPosition}
            onSetSize={setSelectionSize}
            constrain={tpanel.constrain}
            onToggleConstrain={tpanel.toggleConstrain}
            onSwap={bitmapTarget ? openSwapBitmap : symbolEditing.openSwap}
            swapEnabled={symbolEditing.swapEnabled}
            library={<LibraryPanelHost {...libraryHost('library')} />}
            rectangleOptions={rectangleOptions}
            onRectangleOptions={setRectangleOptions}
            ovalOptions={ovalOptions}
            onOvalOptions={setOvalOptions}
            brushSmoothing={brushOptions.smoothing}
            onBrushSmoothing={(smoothing) => setBrushOptions((o) => ({ ...o, smoothing }))}
            pencilOptions={pencilOptions}
            onPencilSmoothing={(smoothing) => setPencilOptions((o) => ({ ...o, smoothing }))}
          />
          {libraryHostPanels.map((panel) => (
            <LibraryPanelHost key={panel} {...libraryHost(panel)} />
          ))}
          </>
        }
        scene={
          <ScenePanel
            names={sceneNames(realDoc)}
            screens={!!realDoc.screens}
            current={symbolLevels.length > 0 ? null : sceneTrack.current}
            onPick={goToScene}
            onAdd={insertSceneCommand}
            onDuplicate={duplicateSceneCommand}
            onDelete={deleteSceneCommand}
            onRename={renameSceneCommand}
            onMove={moveSceneCommand}
          />
        }
        findReplace={<FindReplacePanel api={findReplace} doc={realDoc} fonts={fontEnvironment().catalog} />}
        output={<OutputPanel lines={outputLines} />}
        history={
          <HistoryPanel {...historyActions.panel} position={historyPosition(history)} onGoTo={goToStep} menu={historyActions.menu} />
        }
        tools={({ width, orientation }) => (
          <ToolsPanel
            width={width}
            orientation={orientation}
          activeTool={activeTool}
          onSelectTool={selectTool}
          onToolDoubleClick={(id) => {
            const action = TOOL_BUTTON_DOUBLE_CLICK[id];
            if (action === 'eraseAll') eraseAll();
            // A Hand dá o Show Frame e a Zoom, 100% pelo ponto fixo; a ferramenta e a seleção continuam.
            else if (action === 'showFrame') stageView.run({ kind: 'showFrame', from: 'toolButton' });
            else if (action === 'zoom100') stageView.run({ kind: 'percent', zoom: 100, from: 'toolButton' });
          }}
          panel={toolsPanel.panel}
          toolKey={(id) => toolShortcutText(shortcuts.set, id)}
          strokeColor={shownStroke}
          fillColor={shownFill}
          strokeGradient={drawStyle.stroke?.gradient}
          fillGradient={drawStyle.fill?.gradient}
          strokeBitmap={drawStyle.stroke?.bitmap?.mediaId}
          fillBitmap={drawStyle.fill?.bitmap?.mediaId}
          fillHatch={drawStyle.fill?.hatch ? drawStyle.fill : undefined}
          strokeAlpha={alphaOf(toolbar.strokeColor)}
          fillAlpha={alphaOf(toolbar.fillColor)}
          onPaint={applyPaint}
          onSwapColors={swapColors}
          onBlackWhite={blackWhite}
          optionValues={optionValues}
          shapeSelected={shapeSelected}
          distortEnabled={distortOn}
          anySelected={!!selection}
          onFreeTransformMode={(mode) => modeEvent({ kind: 'button', mode })}
          onAdjustSelection={adjustSelection}
          onPencilMode={(mode) => setPencilOptions((o) => ({ ...o, mode }))}
          onBrushOptions={(change) => setBrushOptions((o) => ({ ...o, ...change }))}
          onEraserOptions={(change) => setEraserOptions((o) => ({ ...o, ...change }))}
          onLassoPolygon={setLassoPolygon}
          onGapSize={setGapSize}
          onZoomReduce={setZoomReduce}
          onObjectDrawing={setObjectDrawing}
          onLockFill={() => setLockFill(toggleLockFill)}
          onSnapToObjects={(on) => chooseSnapFlag('snapToObjects', on)}
        />
        )}
      />
      <FloatingToolbars
        state={toolbars.state}
        area={{ w: window.innerWidth, h: window.innerHeight }}
        main={mainToolbarState({
          hasSelection: selection !== null,
          canUndo: history.past.length > 0,
          canRedo: history.future.length > 0,
          canPaste: !disabledLabels.has('Paste in Center'),
          // O botão roda o item do Edit: fica cinza quando o item está cinza (o clique não seria inerte).
          canCut: !disabledLabels.has('Cut'),
          canCopy: !disabledLabels.has('Copy'),
          snapToObjects: lastSnap.snapToObjects,
          transformMode: activeTool === 'freeTransform' && (freeTransformMode === 'rotateSkew' || freeTransformMode === 'scale') ? freeTransformMode : null,
        })}
        controller={controllerState({ controlEnabled: controlOn, playing: playback.playing })}
        onMain={(id) => {
          const run = MAIN_TOOLBAR_BUTTONS.find((b) => b.id === id)!.run;
          if ('menu' in run) runCommand(run.menu);
          else if ('magnet' in run) chooseSnapFlag('snapToObjects', !lastSnap.snapToObjects);
          else if ('newDocument' in run) void files.newDocumentDirect();
        }}
        onController={(id) => {
          const action = controllerAction(id, playback.isPlaying());
          if (action === null) return;
          if (action.kind === 'halt') playback.halt();
          else if (action.kind === 'play') playback.toggle();
          else playback.control(action.command);
        }}
        onClose={toolbars.close}
        onRaise={toolbars.raise}
        onMove={toolbars.move}
      />
      <WorkspaceDialogs ws={ws} dialog={workspaceDialog} setDialog={setWorkspaceDialog} />
    </div>
    </SoundPreviewContext.Provider>
    </SwatchesContext.Provider>
    </UnavailableContext.Provider>
    </HatchLibraryContext.Provider>
    </BitmapLookupContext.Provider>
    </UiThemeContext.Provider>
  );
}
