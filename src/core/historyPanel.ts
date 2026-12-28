// Painel History do original: o nome que cada passo de Desfazer ganha, o ícone da linha, quais gestos somam e a posição do slider.
// A pilha em si (nome, soma, ir até um passo) é de history.ts; aqui fica a regra do original que não é pilha. Os nomes foram lidos
// no original.
import type { ArrangeCommand } from './arrange';
import { DRAWING_TOOLS } from './drawingTools';
import type { CombineCommand } from './drawingObject';
import type { TransformCommand, TransformZone } from './freeTransform';
import type { GradientGesture, PaintChange } from './repaint';
import type { Fill } from './shape';
import type { AdjustMode } from './smoothStraighten';
import type { StepRecord } from './history';
import type { SceneStepKind } from './scenes';
import type { ScreenStepAction } from './screenEdit';
import type { ToolId } from './tools';

/** Os nomes que o painel do original dá aos passos que o Flush grava. */
export type StepName =
  | 'Line' | 'Rectangle' | 'Oval' | 'Pencil' | 'Brush' | 'Pen' | 'Move' | 'Move Point' | 'Duplicate' | 'Delete'
  | 'Reshape' | 'Scale' | 'Rotate' | 'Skew' | 'Distort' | 'Envelope' | 'Delete Envelope' | 'Set Transformation Point' | 'Reset Transformation' | 'Transform' | 'Group' | 'Ungroup' | 'Break Apart'
  | 'Arrange' | 'Align' | 'Distribute' | 'Match Size' | 'Space' | 'Union' | 'Intersect' | 'Punch' | 'Crop' | 'Fill Color' | 'Stroke' | 'Eraser' | 'Undefined'
  // Gradientes.
  | 'Fill Gradient'
  // Bitmap no preenchimento (Color, célula da lista, balde).
  | 'Fill Bitmap'
  // Swap colors com seleção.
  | 'Swap Fill and Stroke'
  // Hachura no preenchimento (função do Flush: Color, célula da lista, balde).
  | 'Fill Hatch'
  // Soltar um item de outra Library na lista.
  | 'Modify Library Item'
  // OK da Bitmap Properties e da Sound Properties.
  | 'Bitmap Properties' | 'Sound Properties'
  // Gradient Transform: um arraste numa alça.
  | 'Fill Transform'
  | 'Stroke Color' | 'Stroke Size' | 'Stroke Style' | 'Edit Stroke' | 'Filter Order' | 'Lock Objects' | 'Unlock All Objects'
  // Camadas e pastas da Timeline.
  | 'New Layer' | 'Delete Layer' | 'Layer Name' | 'Move Layers' | 'Expand Layer Folder' | 'Expand All Layer Folders' | 'Hide Layers'
  | 'Lock Layers' | 'View Layers as Outlines' | 'Show All Layers' | 'Layer Properties' | 'Layer Property' | 'Show Layer Masking' | 'Add Motion Guide'
  // Quadros e keyframes.
  | 'Insert Frame' | 'Convert to Keyframes' | 'Convert to Blank Keyframes' | 'Insert Keyframe' | 'Insert Blank Keyframe'
  | 'Remove Frames' | 'Clear Keyframe' | 'Move Frames'
  // Ctrl+arrastar a ponta de um trecho: o 1º Ctrl+Z já desfaz (sem o engolir do Move Frames).
  | 'Resize Span'
  // Copiar, colar, cortar, limpar e inverter quadros e o rótulo.
  | 'Copy Frames' | 'Paste Frames' | 'Cut Frames' | 'Clear Frames' | 'Reverse Frames' | 'Frame Property'
  // Shape Tween.
  | 'Create Shape Tween' | 'Remove Tween'
  // Classic Tween: Frame Property também para Ease, Rotate, voltas, Scale, Sync e Snap.
  | 'Create Classic Tween' | 'Custom Ease' | 'Change Selection'
  // Smooth e Straighten da Selection.
  | 'Smooth' | 'Straighten'
  // Símbolos e Library.
  | 'Convert to Symbol' | 'Rename Library Item' | 'Delete Library Item'
  // Organizar a Library.
  | 'Duplicate Library Item' | 'Create New Folder' | 'Move Library Item' | 'Symbol Properties' | 'Expand Library Folder(s)'
  // O OK da janela de propriedades de vários itens da Library.
  | 'Run Command'
  | 'Add Library Item To Document' | 'Create New Symbol' | 'Create New Font Symbol' | 'Swap Symbol'
  // Copiar, colar, cortar e duplicar objetos do palco: Clear e Delete seguem 'Delete'.
  | 'Cut' | 'Copy' | 'Paste' | 'Double Click'
  // Color Effect das instâncias.
  | 'Instance Brightness' | 'Instance Tint' | 'Instance Alpha' | 'Instance Property' | 'Instance Color'
  // Filters e Blending das instâncias.
  | 'Add Filter' | 'Remove Filter' | 'Remove All Filters' | 'Enable Filter' | 'Disable Filter' | 'Enable All Filters' | 'Disable All Filters'
  | 'Set Motion Tween Attributes' | 'Paste Filters' | 'Blend Mode'
  // Cache as bitmap das instâncias: documento de comando, sem ×.
  | 'Runtime Bitmap Caching'
  // Document Properties: a janela, o FPS e o Stage do Properties, o fps da Timeline e o Contents.
  | 'Modify FLA Document'
  // Cenas.
  | 'New Scene' | 'Duplicate Scene' | 'Delete Scene' | 'Rename Scene' | 'Move Scene'
  // Telas de uma apresentação: o + e o Insert, o −, o renomear e o arraste do Screen Outline.
  | 'Insert Screen' | 'Insert Nested Screen' | 'Delete Screen' | 'Rename Screen' | 'Move Screen' | 'Screen Property'
  // File > Import (1 linha por importação).
  | 'Import' | 'Import to Library'
  // Modify > Shape > Optimize... e Convert Lines to Fills (› ac4.historyNames).
  | 'Optimize Curves' | 'Convert Lines to Fills'
  // Distribute to Layers.
  | 'Distribute to Layers'
  // Menu de contexto do palco: Reset Transformation Point (o Set é o do pivô da Free Transform).
  | 'Reset Transformation Point'
  // Ferramenta Text: criar o campo, digitar e apagar (soma), alça e duplo clique na alça. Cut, Paste e Double Click são os de sempre.
  | 'Text' | 'Text Change' | 'Resize Text' | 'Text Property'
  // Properties do texto e menu Text.
  | 'Font Size' | 'Apply Font' | 'Remove Italic' | 'Text Auto Kern' | 'Font Rendering Method' | 'Instance Name'
  // Replay de várias linhas: uma linha só, com o ícone de comando.
  | 'Replay Steps';

/**
 * Cada lugar do código que grava um passo de Desfazer, com o id que a referência usa (campo `action`).
 * Só os que o código usa; as variantes que só documentam o original ficam no teste (apelidos).
 */
export type StepAction =
  | 'draw.line' | 'draw.rectangle' | 'draw.oval' | 'draw.pencil' | 'draw.brush'
  | 'draw.line.objectDrawing' | 'draw.rectangle.objectDrawing' | 'draw.oval.objectDrawing'
  | 'draw.pencil.objectDrawing' | 'draw.brush.objectDrawing'
  | 'pen.segment' | 'pen.segment.objectDrawing' | 'pen.eraseSegment' | 'pen.endArrival' | 'pen.onShownPath'
  | 'selection.move' | 'selection.nudge' | 'selection.duplicate' | 'selection.delete' | 'selection.reshape'
  | 'edit.clear' | 'lasso.move'
  | 'properties.position' | 'properties.positionY' | 'properties.size' | 'properties.sizeH'
  | 'modify.group' | 'modify.ungroup' | 'modify.breakApart'
  | 'transform.flipHorizontal' | 'transform.flipVertical' | 'transform.rotate90CW' | 'transform.rotate90CCW'
  | 'transform.removeTransform'
  // Painel Transform, Reset, Remove Transform, Duplicate Selection and Transform e Modify > Transform > Scale and Rotate...
  | 'transformPanel.edit' | 'transformPanel.reset' | 'transformPanel.remove' | 'transformPanel.duplicate' | 'transform.scaleAndRotate'
  | 'arrange.bringToFront' | 'arrange.bringForward' | 'arrange.sendBackward' | 'arrange.sendToBack' | 'arrange.lock' | 'arrange.unlockAll'
  | 'align.align' | 'align.distribute' | 'align.match' | 'align.space'
  // W, H (Scale) e X, Y (Move) do painel Info, uma linha por campo aplicado.
  | 'info.size' | 'info.position'
  | 'document.modify'
  // Insert > Scene e os botões do painel Scene, renomear e arrastar uma linha.
  | 'scene.new' | 'scene.duplicate' | 'scene.delete' | 'scene.rename' | 'scene.move'
  // O Screen Outline (screenEdit.ts): uma linha por ação.
  | ScreenStepAction
  | 'combine.union' | 'combine.intersect' | 'combine.punch' | 'combine.crop'
  | 'freeTransform.move' | 'freeTransform.scale' | 'freeTransform.rotate' | 'freeTransform.skew' | 'freeTransform.distort' | 'freeTransform.envelope' | 'modify.deleteEnvelope'
  | 'freeTransform.pivotMove' | 'freeTransform.pivotReset' | 'freeTransform.nudge'
  | 'paintBucket' | 'inkBottle' | 'eraser.stroke' | 'eraser.faucetFill' | 'eraser.clearAll'
  | 'subselection.move' | 'subselection.nudge' | 'subselection.delete'
  | 'anchor.add' | 'anchor.delete' | 'anchor.convertClick' | 'anchor.convertDrag'
  | 'paint.fillColor' | 'paint.noFill' | 'paint.strokeColor' | 'paint.noStroke' | 'paint.thickness'
  | 'paint.strokeStyle' | 'paint.hairline' | 'paint.strokeDialog' | 'paint.scale' | 'paint.hinting'
  | 'paint.cap' | 'paint.join' | 'paint.miter' | 'paint.fillGradient' | 'paint.strokeGradient' | 'paintBucket.gradient' | 'paint.fillBitmap' | 'paint.strokeBitmap' | 'paint.swap' | 'paint.blackWhite' | 'paintBucket.bitmap' | 'paint.fillHatch' | 'paintBucket.hatch' | 'gradientTransform.drag'
  | 'layer.insert' | 'layer.insertFolder' | 'layer.delete' | 'layer.rename' | 'layer.move' | 'layer.expand' | 'layer.expandAll'
  | 'layer.visibility' | 'layer.lock' | 'layer.outline' | 'layer.showAll' | 'layer.properties' | 'layer.alertYes' | 'layer.mask' | 'layer.showMasking' | 'layer.guide' | 'layer.motionGuide'
  | 'frames.insert' | 'frames.convertKeyframes' | 'frames.convertBlankKeyframes' | 'frames.insertKeyframe'
  | 'frames.insertBlankKeyframe' | 'frames.remove' | 'frames.clearKeyframe' | 'frames.move' | 'frames.resizeSpan'
  | 'frames.copy' | 'frames.paste' | 'frames.cut' | 'frames.clear' | 'frames.reverse' | 'frames.label' | 'frames.sound' | 'frames.synchronize'
  | 'layer.distribute'
  | 'tween.create' | 'tween.remove' | 'tween.ease' | 'tween.blend'
  | 'hint.move' | 'hint.remove' | 'hint.removeAll'
  | 'ctween.create' | 'ctween.property' | 'ctween.customEase' | 'ctween.dragKeyframe'
  | 'selection.smooth' | 'selection.straighten'
  | 'shape.optimize' | 'shape.convertLinesToFills' | 'shape.expandFill' | 'shape.softenFillEdges'
  | 'symbol.convert' | 'library.rename' | 'library.delete'
  | 'library.duplicate' | 'library.newFolder' | 'library.move' | 'library.properties' | 'library.multiProperties' | 'library.expand'
  | 'symbol.place' | 'symbol.new' | 'symbol.swap'
  | 'import.stage' | 'import.library' | 'bitmap.swap'
  | 'bitmap.doubleClick' | 'edit.cut' | 'edit.copy' | 'edit.pasteInCenter' | 'edit.pasteInPlace' | 'edit.pasteSpecial' | 'edit.duplicate'
  | 'colorEffect.styleBrightness' | 'colorEffect.styleTint' | 'colorEffect.styleAlpha' | 'colorEffect.styleAdvanced' | 'colorEffect.styleNone'
  | 'colorEffect.brightness' | 'colorEffect.tint' | 'colorEffect.alpha' | 'colorEffect.advanced'
  | 'instance.loop' | 'instance.firstFrame' | 'instance.type' | 'instance.tracking'
  | 'filters.add' | 'filters.remove' | 'filters.removeAll' | 'filters.preset' | 'filters.enable' | 'filters.disable'
  | 'filters.enableAll' | 'filters.disableAll' | 'filters.order' | 'filters.field' | 'filters.paste' | 'instance.blend' | 'instance.cacheAsBitmap'
  | 'instance.setTransformPoint' | 'instance.resetTransformPoint'
  // Edit > Find and Replace: uma linha por achado trocado (Replace e Replace All), nenhuma soma.
  | 'findReplace.fillColor' | 'findReplace.strokeColor' | 'findReplace.swap' | 'findReplace.text'
  // Text > Check Spelling: uma linha Undefined por palavra trocada (Change, cada ocorrência do Change All, Delete, rótulo history-*.png).
  | 'spelling.change'
  // Cut e Paste da Library e soltar item de outra Library.
  | 'library.cut' | 'library.paste' | 'library.drop'
  | 'font.new' | 'font.properties'
  // O OK das janelas de propriedades de bitmap e som.
  | 'bitmap.properties' | 'sound.properties'
  // A ferramenta Text. Digitar e apagar somam pela chave `textChange`; as linhas Select do original não viram linha (só encerram a soma).
  | 'text.create' | 'text.change' | 'text.cut' | 'text.paste' | 'text.pasteStage' | 'text.resize' | 'text.autoExpand' | 'text.doubleClick'
  // O Properties e o menu Text. 'text.fillColor' tem o prefixo text. para o Desfazer guardar a sessão de edição.
  | 'text.fontSize' | 'text.applyFont' | 'text.removeItalic' | 'text.fillColor' | 'text.autoKern' | 'text.renderingMode' | 'text.instanceName' | 'text.property' | 'text.scrollResize'
  // O Replay de duas ou mais linhas (o de uma linha só grava a ação do passo repetido).
  | 'history.replay';

/**
 * O nome de cada ação. Como no original, o nome vem do que o passo faz e
 * não da ferramenta: remodelar de longe é Reshape, escalar pela caixa ou pelo Flip é Scale, o Faucet é Fill Color.
 */
export const STEP_ACTIONS: Readonly<Record<StepAction, StepName>> = {
  'draw.line': 'Line',
  'draw.rectangle': 'Rectangle',
  'draw.oval': 'Oval',
  'draw.pencil': 'Pencil',
  'draw.brush': 'Brush',
  'draw.line.objectDrawing': 'Line',
  'draw.rectangle.objectDrawing': 'Rectangle',
  'draw.oval.objectDrawing': 'Oval',
  'draw.pencil.objectDrawing': 'Pencil',
  'draw.brush.objectDrawing': 'Brush',
  'pen.segment': 'Pen',
  'pen.segment.objectDrawing': 'Pen',
  'pen.eraseSegment': 'Pen',
  // Arrastar em cima da ponta ao continuar um caminho muda a alça de chegada: o original o chama Move Point.
  'pen.endArrival': 'Move Point',
  'pen.onShownPath': 'Pen',
  'selection.move': 'Move',
  'selection.nudge': 'Move',
  'selection.duplicate': 'Duplicate',
  'selection.delete': 'Delete',
  'selection.reshape': 'Reshape',
  'edit.clear': 'Delete',
  'lasso.move': 'Move',
  'properties.position': 'Move',
  'properties.positionY': 'Move',
  'properties.size': 'Scale',
  'properties.sizeH': 'Scale',
  'modify.group': 'Group',
  'modify.ungroup': 'Ungroup',
  'modify.breakApart': 'Break Apart',
  'transform.flipHorizontal': 'Scale',
  'transform.flipVertical': 'Scale',
  'transform.rotate90CW': 'Rotate',
  'transform.rotate90CCW': 'Rotate',
  // Modify > Transform > Remove Transform (menu e Ctrl+Shift+Z) é uma linha só.
  'transform.removeTransform': 'Reset Transformation',
  // O campo do painel, o Reset e o OK da janela são "Transform"; Remove é o; Duplicate grava "Duplicate" e depois "Transform".
  'transformPanel.edit': 'Transform',
  'transformPanel.reset': 'Transform',
  'transform.scaleAndRotate': 'Transform',
  'transformPanel.remove': 'Reset Transformation',
  'transformPanel.duplicate': 'Duplicate',
  'arrange.bringToFront': 'Arrange',
  'arrange.bringForward': 'Arrange',
  'arrange.sendBackward': 'Arrange',
  'arrange.sendToBack': 'Arrange',
  // Lock e Unlock All são um passo cada (.png).
  'arrange.lock': 'Lock Objects',
  'arrange.unlockAll': 'Unlock All Objects',
  // Painel Align, Modify > Align e atalhos.
  'align.align': 'Align',
  'align.distribute': 'Distribute',
  'align.match': 'Match Size',
  'align.space': 'Space',
  // O painel Info grava "Scale" (W, H) e "Move" (X, Y), uma linha por campo; não soma com as setas.
  'info.size': 'Scale',
  'info.position': 'Move',
  // Modify > Document..., FPS, Size e Stage do Properties, fps da Timeline.
  'document.modify': 'Modify FLA Document',
  // Scn-history-insert-undo.png.
  'scene.new': 'New Scene',
  'scene.duplicate': 'Duplicate Scene',
  'scene.delete': 'Delete Scene',
  'scene.rename': 'Rename Scene',
  'scene.move': 'Move Scene',
  // O + e Insert > Screen com a raiz atual também dizem Insert Nested Screen.
  'screen.insert': 'Insert Screen',
  'screen.insertNested': 'Insert Nested Screen',
  'screen.delete': 'Delete Screen',
  'screen.rename': 'Rename Screen',
  'screen.move': 'Move Screen',
  'screen.cut': 'Cut',
  'screen.copy': 'Copy',
  'screen.paste': 'Paste',
  'screen.property': 'Screen Property',
  'combine.union': 'Union',
  'combine.intersect': 'Intersect',
  'combine.punch': 'Punch',
  'combine.crop': 'Crop',
  'freeTransform.move': 'Move',
  'freeTransform.scale': 'Scale',
  'freeTransform.rotate': 'Rotate',
  'freeTransform.skew': 'Skew',
  'freeTransform.distort': 'Distort',
  'freeTransform.envelope': 'Envelope',
  'modify.deleteEnvelope': 'Delete Envelope',
  'freeTransform.pivotMove': 'Set Transformation Point',
  'freeTransform.pivotReset': 'Set Transformation Point',
  'freeTransform.nudge': 'Move',
  paintBucket: 'Fill Color',
  'paintBucket.gradient': 'Fill Gradient',
  'paintBucket.bitmap': 'Fill Bitmap',
  'paintBucket.hatch': 'Fill Hatch',
  'gradientTransform.drag': 'Fill Transform',
  inkBottle: 'Stroke',
  'eraser.stroke': 'Eraser',
  // Duplo clique no botão da Eraser: a mesma linha da passada.
  'eraser.clearAll': 'Eraser',
  'eraser.faucetFill': 'Fill Color',
  'subselection.move': 'Move Point',
  'subselection.nudge': 'Move Point',
  'subselection.delete': 'Undefined',
  'anchor.add': 'Pen',
  'anchor.delete': 'Pen',
  'anchor.convertClick': 'Pen',
  'anchor.convertDrag': 'Move Point',
  'paint.fillColor': 'Fill Color',
  'paint.noFill': 'Fill Color',
  'paint.strokeColor': 'Stroke Color',
  'paint.fillGradient': 'Fill Gradient',
  'paint.fillBitmap': 'Fill Bitmap',
  'paint.strokeBitmap': 'Stroke Color',
  'paint.swap': 'Swap Fill and Stroke',
  // O texto que o original mostra no History para o Black and white: não é falta de nome.
  'paint.blackWhite': 'Undefined',
  'paint.fillHatch': 'Fill Hatch',
  'paint.strokeGradient': 'Stroke Color',
  'paint.noStroke': 'Edit Stroke',
  'paint.thickness': 'Stroke Size',
  // Reference/strokestyle: a lista Style grava "Stroke Style", o Hairline "Stroke Size" + "Stroke Style", o OK da janela "Edit Stroke".
  'paint.strokeStyle': 'Stroke Style',
  'paint.hairline': 'Stroke Size',
  'paint.strokeDialog': 'Edit Stroke',
  'paint.scale': 'Filter Order',
  'paint.hinting': 'Filter Order',
  'paint.cap': 'Filter Order',
  'paint.join': 'Filter Order',
  'paint.miter': 'Filter Order',
  // Camadas: o nome vem do que o passo faz, não do botão. Hide Others é Hide Layers e Lock Others é Lock Layers; o Yes do aviso de camada
  // travada ou escondida (que destrava e mostra) é Undefined; No na confirmação do Type Folder também é Layer Properties. Nenhum soma.
  'layer.insert': 'New Layer',
  'layer.insertFolder': 'New Layer',
  'layer.delete': 'Delete Layer',
  'layer.rename': 'Layer Name',
  'layer.move': 'Move Layers',
  'layer.expand': 'Expand Layer Folder',
  'layer.expandAll': 'Expand All Layer Folders',
  'layer.visibility': 'Hide Layers',
  'layer.lock': 'Lock Layers',
  'layer.outline': 'View Layers as Outlines',
  'layer.showAll': 'Show All Layers',
  'layer.properties': 'Layer Properties',
  'layer.alertYes': 'Undefined',
  'layer.mask': 'Layer Property',
  'layer.showMasking': 'Show Layer Masking',
  'layer.guide': 'Layer Property',
  'layer.motionGuide': 'Add Motion Guide',
  // Quadros: uma linha por tecla; o Alt+arrastar também é Move Frames (o original chama a cópia assim).
  'frames.insert': 'Insert Frame',
  'frames.convertKeyframes': 'Convert to Keyframes',
  'frames.convertBlankKeyframes': 'Convert to Blank Keyframes',
  'frames.insertKeyframe': 'Insert Keyframe',
  'frames.insertBlankKeyframe': 'Insert Blank Keyframe',
  'frames.remove': 'Remove Frames',
  'frames.clearKeyframe': 'Clear Keyframe',
  'frames.move': 'Move Frames',
  'frames.resizeSpan': 'Resize Span',
  // Copy Frames grava a linha sem mudar nada; Select All Frames não grava (seleção, regra). Name e Type do rótulo são Frame Property.
  'frames.copy': 'Copy Frames',
  'frames.paste': 'Paste Frames',
  'frames.cut': 'Cut Frames',
  'frames.clear': 'Clear Frames',
  'frames.reverse': 'Reverse Frames',
  // O Synchronize Symbols grava "Undefined"; o Distribute to Layers tem nome próprio.
  'frames.synchronize': 'Undefined',
  'spelling.change': 'Undefined',
  'layer.distribute': 'Distribute to Layers',
  'frames.label': 'Frame Property',
  'frames.sound': 'Frame Property',
  'tween.create': 'Create Shape Tween',
  'tween.remove': 'Remove Tween',
  'tween.ease': 'Frame Property',
  'tween.blend': 'Frame Property',
  'hint.move': 'Undefined',
  'hint.remove': 'Undefined',
  'hint.removeAll': 'Undefined',
  'ctween.create': 'Create Classic Tween',
  'ctween.property': 'Frame Property',
  'ctween.customEase': 'Custom Ease',
  'ctween.dragKeyframe': 'Change Selection',
  // Smooth e Straighten: uma linha por clique, também quando nada muda; nenhum soma.
  'selection.smooth': 'Smooth',
  'selection.straighten': 'Straighten',
  // Optimize: uma linha por OK, também sem mudança e com força 0; Convert Lines to Fills só quando algo é convertido. Nenhum soma.
  'shape.optimize': 'Optimize Curves',
  'shape.convertLinesToFills': 'Convert Lines to Fills',
  // O original grava Expand Fill e Soften Fill Edges como "Undefined" (X vermelho.png).
  'shape.expandFill': 'Undefined',
  'shape.softenFillEdges': 'Undefined',
  // Símbolos: uma linha por gesto, nenhuma soma; o ícone é o do comando de menu.
  'symbol.convert': 'Convert to Symbol',
  'symbol.place': 'Add Library Item To Document',
  'symbol.new': 'Create New Symbol',
  'symbol.swap': 'Swap Symbol',
  'library.rename': 'Rename Library Item',
  'library.delete': 'Delete Library Item',
  'library.duplicate': 'Duplicate Library Item',
  'library.newFolder': 'Create New Folder',
  'library.move': 'Move Library Item',
  'library.properties': 'Symbol Properties',
  'library.multiProperties': 'Run Command',
  'library.expand': 'Expand Library Folder(s)',
  // Objetos do palco: Copy grava a linha sem mudar nada; os dois Paste são a mesma linha; Clear é 'edit.clear' (Delete).
  'edit.cut': 'Cut',
  // Os mesmos nomes do Edit, na Library.
  'library.cut': 'Cut',
  'library.paste': 'Paste',
  'library.drop': 'Modify Library Item',
  'font.new': 'Create New Font Symbol',
  'font.properties': 'Modify Library Item',
  'bitmap.properties': 'Bitmap Properties',
  'sound.properties': 'Sound Properties',
  'edit.copy': 'Copy',
  'bitmap.doubleClick': 'Double Click',
  // Menu de contexto do palco: as duas linhas gravam sem efeito visível, como o Copy.
  'instance.setTransformPoint': 'Set Transformation Point',
  'instance.resetTransformPoint': 'Reset Transformation Point',
  // Find and Replace: o nome vem do que a troca faz (preenchimento, traço, símbolo ou bitmap), como no original.
  'findReplace.fillColor': 'Fill Color',
  'findReplace.strokeColor': 'Stroke Color',
  'findReplace.swap': 'Swap Symbol',
  'findReplace.text': 'Text Change',
  // Import: uma linha por importação (vários arquivos, sequência, GIF animado e som também); o Swap do bitmap é o mesmo nome do Swap Symbol.
  'import.stage': 'Import',
  'import.library': 'Import to Library',
  'bitmap.swap': 'Swap Symbol',
  'edit.pasteInCenter': 'Paste',
  // O original não dá nome à linha do Paste Special.
  'edit.pasteSpecial': 'Undefined',
  'edit.pasteInPlace': 'Paste',
  'edit.duplicate': 'Duplicate',
  // Color Effect: uma linha por gesto, nenhuma soma; escolher Advanced ou None é 'Instance Property'; campo do Advanced é 'Instance Color'.
  'colorEffect.styleBrightness': 'Instance Brightness',
  'colorEffect.styleTint': 'Instance Tint',
  'colorEffect.styleAlpha': 'Instance Alpha',
  'colorEffect.styleAdvanced': 'Instance Property',
  'colorEffect.styleNone': 'Instance Property',
  'colorEffect.brightness': 'Instance Brightness',
  'colorEffect.tint': 'Instance Tint',
  'colorEffect.alpha': 'Instance Alpha',
  'colorEffect.advanced': 'Instance Color',
  // Looping, First, tipo da instância e Tracking: uma linha "Instance Property" por mudança, nenhuma soma.
  'instance.loop': 'Instance Property',
  'instance.firstFrame': 'Instance Property',
  'instance.type': 'Instance Property',
  'instance.tracking': 'Instance Property',
  // Filters e Blending: "Filter Order" também para reordenar (escolha do Flush: sem ×); campo, Reset e Esc gravam duas linhas.
  'filters.add': 'Add Filter',
  'filters.remove': 'Remove Filter',
  'filters.removeAll': 'Remove All Filters',
  'filters.preset': 'Remove All Filters',
  'filters.enable': 'Enable Filter',
  'filters.disable': 'Disable Filter',
  'filters.enableAll': 'Enable All Filters',
  'filters.disableAll': 'Disable All Filters',
  'filters.order': 'Filter Order',
  'filters.field': 'Set Motion Tween Attributes',
  'filters.paste': 'Paste Filters',
  'instance.blend': 'Blend Mode',
  'instance.cacheAsBitmap': 'Runtime Bitmap Caching',
  // Ferramenta Text.
  'text.create': 'Text',
  'text.change': 'Text Change',
  'text.cut': 'Cut',
  'text.paste': 'Paste',
  'text.pasteStage': 'Paste',
  'text.resize': 'Resize Text',
  'text.autoExpand': 'Text Property',
  'text.doubleClick': 'Double Click',
  'text.fontSize': 'Font Size',
  'text.applyFont': 'Apply Font',
  'text.removeItalic': 'Remove Italic',
  'text.fillColor': 'Fill Color',
  'text.autoKern': 'Text Auto Kern',
  'text.renderingMode': 'Font Rendering Method',
  'text.instanceName': 'Instance Name',
  'text.property': 'Text Property',
  'text.scrollResize': 'Resize Text',
  'history.replay': 'Replay Steps',
};

/** Chave de soma do digitar e apagar na edição do texto ("Ab" e "c" seguidos são uma linha Text Change). */
export const TEXT_CHANGE_MERGE = 'textChange';

/** Chave de soma das setas da Selection, da Free Transform e do Lasso. */
export const NUDGE_MERGE = 'nudge';

/**
 * Ações cujo Desfazer e Refazer devolvem a camada atual gravada (o duplo clique da Eraser troca a atual).
 * Resize Span: apertar a alça torna atual a camada dela e o 1º Ctrl+Z devolve a de antes (afterUndo.currentLayer).
 */
const RESTORES_LAYERS_ACTIONS: ReadonlySet<StepAction> = new Set<StepAction>(['eraser.clearAll', 'edit.copy', 'frames.resizeSpan']);

/**
 * Nome e chave de soma do passo de uma ação. Só as setas da Selection (e do Lasso) e da Free Transform somam, numa linha Move só;
 * com a Subselection cada toque é uma linha Move Point.
 */
export function stepRecord(action: StepAction): StepRecord & { name: StepName } {
  const name = STEP_ACTIONS[action];
  if (RESTORES_LAYERS_ACTIONS.has(action)) return { name, restoresLayers: true };
  // Create Classic Tween: o Desfazer devolve as formas mas os símbolos "Tween N" ficam na Library.
  if (action === 'ctween.create') return { name, keepsLibrary: true };
  // Move Frames: o 1º Ctrl+Z logo depois é engolido. Tirar o `swallowsUndo` desfaz na hora.
  if (action === 'frames.move') return { name, swallowsUndo: true };
  // Cenas: o Desfazer e o Refazer escolhem a cena atual pelo tipo do passo (restoreScenes).
  if (action.startsWith('scene.')) return { name, scene: action.slice(6) as SceneStepKind };
  if (action === 'text.change') return { name, merge: TEXT_CHANGE_MERGE };
  return action === 'selection.nudge' || action === 'freeTransform.nudge' ? { name, merge: NUDGE_MERGE } : { name };
}

/** Ícone da linha: o de uma ferramenta do Tools ou o documento de comando de menu. */
export type StepIcon =
  | Extract<ToolId, 'selection' | 'freeTransform' | 'line' | 'rectangle' | 'oval' | 'pencil' | 'brush' | 'pen' | 'paintBucket' | 'inkBottle' | 'eraser' | 'text'>
  | 'command'
  // O ícone do botão das Options da Selection, sem ×.
  | 'smooth' | 'straighten'
  // As telas: o desenho de uma tela (Screen Outline), sem ×.
  | 'screen'
  // Fill Transform: documento com uma seta dupla em cima, com ×.
  | 'fillTransform'
  // Cut, Copy e Paste do Edit: documento de comando próprio, sem ×.
  | 'cut' | 'copy' | 'paste'
  // Desenhos próprios das linhas Font Size (um "A"), Apply Font (dois "A") e Remove Italic (traço inclinado).
  | 'fontSize' | 'applyFont' | 'removeItalic';
export interface StepLook {
  icon: StepIcon;
  /** × vermelho: passo que o Replay do original não repete. */
  noReplay: boolean;
}

const COMMAND: StepLook = { icon: 'command', noReplay: false };
/** O ícone e o × de cada família de nome, lidos nos recortes do painel do original. */
const LOOKS = new Map<string, StepLook>([
  ['Move', { icon: 'selection', noReplay: false }],
  ['Move Point', { icon: 'selection', noReplay: false }],
  ['Scale', { icon: 'freeTransform', noReplay: false }],
  ['Rotate', { icon: 'freeTransform', noReplay: false }],
  ['Skew', { icon: 'freeTransform', noReplay: false }],
  ['Distort', { icon: 'freeTransform', noReplay: false }],
  // O ícone da Free Transform com ×; o Delete Envelope fica no padrão, documento de comando sem ×.
  ['Envelope', { icon: 'freeTransform', noReplay: true }],
  ['Set Transformation Point', { icon: 'freeTransform', noReplay: false }],
  ['Reset Transformation', { icon: 'freeTransform', noReplay: false }],
  ['Transform', { icon: 'freeTransform', noReplay: false }],
  ['Fill Color', { icon: 'paintBucket', noReplay: false }],
  // O ícone de comando com ×: o Color mexe na seleção, não é o balde.
  ['Fill Gradient', { icon: 'command', noReplay: true }],
  ['Fill Bitmap', { icon: 'command', noReplay: true }],
  ['Fill Hatch', { icon: 'command', noReplay: true }],
  ['Fill Transform', { icon: 'fillTransform', noReplay: true }],
  ['Stroke', { icon: 'inkBottle', noReplay: false }],
  ['Stroke Color', { icon: 'inkBottle', noReplay: false }],
  ['Swap Fill and Stroke', { icon: 'command', noReplay: true }],
  ['Stroke Size', { icon: 'inkBottle', noReplay: false }],
  ['Stroke Style', { icon: 'inkBottle', noReplay: false }],
  ['Line', { icon: 'line', noReplay: false }],
  ['Rectangle', { icon: 'rectangle', noReplay: false }],
  ['Oval', { icon: 'oval', noReplay: false }],
  ['Pencil', { icon: 'pencil', noReplay: true }],
  ['Brush', { icon: 'brush', noReplay: true }],
  ['Pen', { icon: 'pen', noReplay: true }],
  ['Eraser', { icon: 'eraser', noReplay: true }],
  ['Reshape', { icon: 'command', noReplay: true }],
  ['Undefined', { icon: 'command', noReplay: true }],
  ['Edit Stroke', { icon: 'command', noReplay: true }],
  ['Smooth', { icon: 'smooth', noReplay: false }],
  ['Straighten', { icon: 'straighten', noReplay: false }],
  // Documento de comando, sem ×.
  ['Optimize Curves', COMMAND],
  ['Convert Lines to Fills', COMMAND],
  // O documento de comando com ×.
  ['Modify Library Item', { icon: 'command', noReplay: true }],
  ['Run Command', { icon: 'command', noReplay: true }],
  ['Cut', { icon: 'cut', noReplay: false }],
  ['Copy', { icon: 'copy', noReplay: false }],
  // O duplo clique num bitmap: documento de comando, sem ×.
  ['Double Click', { icon: 'command', noReplay: false }],
  ['Paste', { icon: 'paste', noReplay: false }],
  // Filtros: o documento de comando com ×.
  ['Enable Filter', { icon: 'command', noReplay: true }],
  ['Disable Filter', { icon: 'command', noReplay: true }],
  ['Enable All Filters', { icon: 'command', noReplay: true }],
  ['Disable All Filters', { icon: 'command', noReplay: true }],
  ['Set Motion Tween Attributes', { icon: 'command', noReplay: true }],
  // Só o Rename Scene vem com o ×; os outros são documento de comando sem ×.
  ['Rename Scene', { icon: 'command', noReplay: true }],
  // Telas: o ícone de tela, sem ×; Rename e Move têm o mesmo.
  ['Insert Screen', { icon: 'screen', noReplay: false }],
  ['Insert Nested Screen', { icon: 'screen', noReplay: false }],
  ['Delete Screen', { icon: 'screen', noReplay: false }],
  ['Rename Screen', { icon: 'screen', noReplay: false }],
  ['Move Screen', { icon: 'screen', noReplay: false }],
  ['Screen Property', { icon: 'screen', noReplay: false }],
  // O documento de comando com × nas duas linhas do Import.
  ['Import', { icon: 'command', noReplay: true }],
  ['Import to Library', { icon: 'command', noReplay: true }],
  // O "T" do Tools nas linhas Text e Text Change; Resize Text e Text Property são comando.
  ['Text', { icon: 'text', noReplay: false }],
  ['Text Change', { icon: 'text', noReplay: false }],
  // Font Size, Apply Font e Remove Italic têm ícone próprio; Fill Color usa o balde; o resto, o documento de comando.
  ['Font Size', { icon: 'fontSize', noReplay: false }],
  ['Apply Font', { icon: 'applyFont', noReplay: false }],
  ['Remove Italic', { icon: 'removeItalic', noReplay: false }],
]);

/** Aparência da linha pelo nome (famílias acima). Nome fora da tabela ('' dos replays, os comandos de menu): documento de comando, sem ×. */
export function stepLook(name: string): StepLook {
  return LOOKS.get(name) ?? COMMAND;
}

/** As ferramentas cujo desenho passa por `onDraw` (DRAWING_TOOLS + Pencil e Brush). */
export type DrawStepTool = 'line' | 'rectangle' | 'oval' | 'pencil' | 'brush';
export function isDrawStepTool(tool: ToolId): tool is DrawStepTool {
  return DRAWING_TOOLS.has(tool) || tool === 'pencil' || tool === 'brush';
}
/** Desenho de uma ferramenta; com o Object Drawing ligado (e a ferramenta em OBJECT_DRAWING_TOOLS), a variante `.objectDrawing`. */
export function drawStepAction(tool: DrawStepTool, objectDrawing: boolean): StepAction {
  return objectDrawing ? `draw.${tool}.objectDrawing` : `draw.${tool}`;
}

const FREE_TRANSFORM_ACTIONS: Record<TransformZone['kind'], StepAction> = {
  move: 'freeTransform.move',
  scale: 'freeTransform.scale',
  rotate: 'freeTransform.rotate',
  skew: 'freeTransform.skew',
  distort: 'freeTransform.distort',
  envelope: 'freeTransform.envelope',
  pivot: 'freeTransform.pivotMove',
};
/** Arraste da Free Transform pela zona apertada: mover o ponto de transformação é Set Transformation Point. */
export const freeTransformStepAction = (zone: TransformZone['kind']): StepAction => FREE_TRANSFORM_ACTIONS[zone];

const TRANSFORM_ACTIONS: Record<TransformCommand, StepAction> = {
  'Flip Horizontal': 'transform.flipHorizontal',
  'Flip Vertical': 'transform.flipVertical',
  'Rotate 90° CW': 'transform.rotate90CW',
  'Rotate 90° CCW': 'transform.rotate90CCW',
};
/** Modify > Transform: Flip H/V → transform.flip*, Rotate 90° CW/CCW → transform.rotate90*. */
export const transformCommandStepAction = (cmd: TransformCommand): StepAction => TRANSFORM_ACTIONS[cmd];

const ARRANGE_ACTIONS: Record<ArrangeCommand, StepAction> = {
  front: 'arrange.bringToFront',
  forward: 'arrange.bringForward',
  backward: 'arrange.sendBackward',
  back: 'arrange.sendToBack',
};
/** Modify > Arrange: os quatro comandos dão a mesma linha Arrange. */
export const arrangeStepAction = (cmd: ArrangeCommand): StepAction => ARRANGE_ACTIONS[cmd];

/** Smooth e Straighten da área Options da Selection: uma ação por botão. */
export const adjustStepAction = (mode: AdjustMode): StepAction => (mode === 'smooth' ? 'selection.smooth' : 'selection.straighten');

/** Modify > Combine Objects: combine.<cmd>. */
export const combineStepAction = (cmd: CombineCommand): StepAction => `combine.${cmd}`;

/** Properties/Color/Swatches/Tools: o nome depende do atributo mudado; "sem cor" no traço é Edit Stroke e no preenchimento é Fill Color. */
export function paintStepAction(change: PaintChange): StepAction {
  switch (change.kind) {
    case 'fillColor':
      return 'paint.fillColor';
    case 'noFill':
      return 'paint.noFill';
    case 'strokeColor':
      return 'paint.strokeColor';
    case 'wholeStroke':
      return 'paint.strokeDialog';
    case 'noStroke':
      return 'paint.noStroke';
    case 'thickness':
      return 'paint.thickness';
    case 'cap':
      return 'paint.cap';
    case 'join':
      return 'paint.join';
    case 'miterLimit':
      return 'paint.miter';
    case 'fillGradient':
      return 'paint.fillGradient';
    case 'fillBitmap':
      return 'paint.fillBitmap';
    case 'fillHatch':
      return 'paint.fillHatch';
    case 'strokeGradient':
      return 'paint.strokeGradient';
    case 'strokeBitmap':
      return 'paint.strokeBitmap';
    case 'strokePattern':
      return 'paint.strokeStyle';
    case 'hairline':
      return 'paint.hairline';
    case 'strokeDialog':
      return 'paint.strokeDialog';
    case 'strokeScale':
      return 'paint.scale';
    case 'strokeHinting':
      return 'paint.hinting';
  }
}

/**
 * As linhas que uma mudança grava com seleção, na ordem: o Hairline grava duas (Stroke Size e Stroke Style), o traço em
 * gradiente a tabela do gesto, o resto uma.
 */
export function paintStepActions(change: PaintChange): StepAction[] {
  if (change.kind === 'hairline') return ['paint.hairline', 'paint.strokeStyle'];
  const action = paintStepAction(change);
  return Array.from({ length: change.kind === 'strokeGradient' ? STROKE_GRADIENT_LINES[change.gesture] : 1 }, () => action);
}

/**
 * Quantas linhas "Stroke Color" o original grava por gesto de gradiente no traço:
 * o Type vindo de Solid grava 3; Linear ↔ Radial, arrastar, acrescentar e tirar ponteiro, Linear RGB e Overflow gravam 2; hex, R/G/B,
 * Alpha e a amostra do seletor gravam 1.
 */
export const STROKE_GRADIENT_LINES: Readonly<Record<GradientGesture, number>> = {
  typeFromSolid: 3,
  typeSwitch: 2,
  addStop: 2,
  dragStop: 2,
  removeStop: 2,
  linearRGB: 2,
  overflow: 2,
  stopColor: 1,
  sample: 1,
};

/** Quantas linhas a mudança grava com seleção: a tabela do gesto no traço em gradiente, uma em todo o resto. */
export const paintStepLines = (change: PaintChange): number => paintStepActions(change).length;

/** O passo do Paint Bucket: "Fill Bitmap" com bitmap, "Fill Hatch" com hachura, "Fill Gradient" com gradiente, "Fill Color" sem. */
export const bucketStepAction = (fill: Fill): StepAction =>
  fill.bitmap ? 'paintBucket.bitmap' : fill.hatch ? 'paintBucket.hatch' : fill.gradient ? 'paintBucket.gradient' : 'paintBucket';

/**
 * Um aperto no palco com esta ferramenta encerra a soma das setas: o original grava uma mudança de seleção a cada clique, mesmo na
 * própria seleção e sem mover. A Hand e a Zoom não selecionam nada.
 */
export function pressEndsNudge(tool: ToolId): boolean {
  return tool !== 'hand' && tool !== 'zoom';
}

/** Altura de uma linha do painel, em px (os recortes do original). */
export const HISTORY_ROW_PX = 19;
/**
 * O slider solto a `y` px do topo das linhas: a linha sob ele é o passo (position = índice + 1); acima da primeira, 0;
 * abaixo da última, `rowCount`.
 */
export function positionAtOffset(y: number, rowCount: number, rowPx = HISTORY_ROW_PX): number {
  if (y < 0) return 0;
  return Math.min(rowCount, Math.floor(y / rowPx) + 1);
}
