// Catálogo das ferramentas do painel Tools do original, na ordem em que aparecem.
// Ferramentas do mesmo grupo dividem um botão; segurar o botão abre a lista do grupo.

export type ToolId =
  | 'selection' | 'subselection' | 'freeTransform' | 'gradientTransform'
  | 'rotate3d' | 'translate3d' | 'lasso'
  | 'pen' | 'addAnchor' | 'deleteAnchor' | 'convertAnchor'
  | 'text' | 'line'
  | 'rectangle' | 'oval' | 'rectanglePrimitive' | 'ovalPrimitive'
  | 'pencil' | 'brush' | 'sprayBrush' | 'deco' | 'bone' | 'bind'
  | 'paintBucket' | 'inkBottle' | 'eyedropper' | 'eraser'
  | 'hand' | 'zoom';

export interface ToolInfo {
  id: ToolId;
  label: string;
  /** Atalho de fábrica do original (uma tecla, sem modificadores); o do conjunto escolhido em Edit > Keyboard Shortcuts vem de `shortcuts.ts`. */
  shortcut?: string;
  /** false = aparece na interface, mas fica fora do escopo do MVP. */
  inScope: boolean;
}

const t = (id: ToolId, label: string, shortcut: string | undefined, inScope = true): ToolInfo =>
  shortcut === undefined ? { id, label, inScope } : { id, label, shortcut, inScope };

/**
 * Grupos na ordem do painel; `null` marca um separador. É o catálogo e também a fábrica dos lugares do Tools (FACTORY_TOOL_SLOTS em
 * toolSlots.ts): o que o painel mostra vem dos lugares escolhidos em Edit > Customize Tools Panel.
 */
export const TOOL_GROUPS: (ToolInfo[] | null)[] = [
  [t('selection', 'Selection Tool', 'V')],
  [t('subselection', 'Subselection Tool', 'A')],
  [t('freeTransform', 'Free Transform Tool', 'Q'), t('gradientTransform', 'Gradient Transform Tool', 'F')],
  [t('rotate3d', '3D Rotation Tool', 'W', false), t('translate3d', '3D Translation Tool', 'G', false)],
  [t('lasso', 'Lasso Tool', 'L')],
  null,
  [
    t('pen', 'Pen Tool', 'P'),
    t('addAnchor', 'Add Anchor Point Tool', '='),
    t('deleteAnchor', 'Delete Anchor Point Tool', '-'),
    t('convertAnchor', 'Convert Anchor Point Tool', 'C'),
  ],
  [t('text', 'Text Tool', 'T')],
  [t('line', 'Line Tool', 'N')],
  [
    t('rectangle', 'Rectangle Tool', 'R'),
    t('oval', 'Oval Tool', 'O'),
    t('rectanglePrimitive', 'Rectangle Primitive Tool', 'R', false),
    t('ovalPrimitive', 'Oval Primitive Tool', 'O', false),
  ],
  [t('pencil', 'Pencil Tool', 'Y')],
  [t('brush', 'Brush Tool', 'B'), t('sprayBrush', 'Spray Brush Tool', 'B', false)],
  [t('deco', 'Deco Tool', 'U', false)],
  null,
  [t('bone', 'Bone Tool', 'X', false), t('bind', 'Bind Tool', 'M', false)],
  [t('paintBucket', 'Paint Bucket Tool', 'K'), t('inkBottle', 'Ink Bottle Tool', 'S')],
  [t('eyedropper', 'Eyedropper Tool', 'I')],
  [t('eraser', 'Eraser Tool', 'E')],
  null,
  [t('hand', 'Hand Tool', 'H')],
  [t('zoom', 'Zoom Tool', 'Z')],
];

export const ALL_TOOLS: ToolInfo[] = TOOL_GROUPS.flatMap((g) => g ?? []);

export function toolByShortcut(key: string): ToolInfo | undefined {
  const k = key.length === 1 ? key.toUpperCase() : key;
  return ALL_TOOLS.find((tool) => tool.shortcut === k);
}

// Cada ferramenta recusa "No color" na cor que ela pinta (como o original com
// o roteiro de ações no-color*.json): o botão fica desabilitado, e a ferramenta usa a última cor escolhida.
/** Ferramentas que só pintam com o preenchimento. */
export const FILL_ONLY_TOOLS: ReadonlySet<ToolId> = new Set(['brush', 'paintBucket']);
/** Ferramentas que só pintam com o traço. */
export const STROKE_ONLY_TOOLS: ReadonlySet<ToolId> = new Set(['line', 'pen', 'pencil', 'inkBottle']);

/** Ferramentas que selecionam formas: trocar entre elas não solta a seleção. */
export const SELECTION_TOOLS: ReadonlySet<ToolId> = new Set(['selection', 'freeTransform']);

/**
 * Trocar entre estas ferramentas não solta a seleção: a Eraser em Erase Selected Fills usa a seleção
 * feita com a Selection (como o original:, teclas V, clique, E). O Lasso entra
 * porque os fazem V, clique, L e passam dos dois jeitos (não visto, decidido no).
 * A Subselection guarda a seleção da Selection sem mostrá-la. O Brush a mantém porque o Paint
 * Selection pinta só dentro do preenchimento que a Selection selecionou (conferido:, V, clique, B).
 * O Eyedropper repinta a seleção com o que pega, e o Paint Bucket e o Ink Bottle, que ele escolhe em seguida, a mantêm de pé.
 */
export const KEEPS_SELECTION_TOOLS: ReadonlySet<ToolId> = new Set(['selection', 'freeTransform', 'eraser', 'lasso', 'subselection', 'brush', 'eyedropper', 'paintBucket', 'inkBottle']);

/**
 * Ferramentas que desenham um Drawing Object com o modo ligado (o `onDraw` do App e os nomes do History dependem deste conjunto). O botão
 * Object Drawing, o primeiro da área Options, aparece também nas ferramentas de ponto, que não desenham: quem diz
 * onde o botão aparece é `toolOptions` (toolOptions.ts).
 */
export const OBJECT_DRAWING_TOOLS: ReadonlySet<ToolId> = new Set(['line', 'pencil', 'brush', 'rectangle', 'oval', 'pen']);

/** Tecla que alterna o Object Drawing com qualquer ferramenta, também a Selection (não é atalho de ferramenta). */
export const OBJECT_DRAWING_KEY = 'J';

/**
 * Guardam a seleção da Selection sem destaque. O palco não a destaca, mas o Properties a mostra e os controles de cor a repintam
 *. Entrar numa delas com a seleção movida ou transformada a funde antes
 * (App.selectTool, com `stageSelectionChanged`). A repintada fica guardada, e o aperto e as teclas de editar pontos a soltam antes
 * de editar o desenho (`storedOnSubselectionPress`, `stageHoldsEdits`).
 */
export const HIDES_SELECTION_TOOLS: ReadonlySet<ToolId> = new Set(['subselection']);

/**
 * A seleção da forma solta sem destaque (sem pontilhado nem traço grosso): a Subselection e a Gradient Transform.
 * A caixa de grupo e de Drawing Object continua.
 */
export const PLAIN_SELECTION_TOOLS: ReadonlySet<ToolId> = new Set(['subselection', 'gradientTransform']);

/**
 * Ferramentas que mostram caminhos (a Subselection e o grupo da Pen): trocar entre elas mantém os caminhos
 * mostrados; sair delas os esconde.
 */
export const SHOWS_PATHS_TOOLS: ReadonlySet<ToolId> = new Set(['subselection', 'pen', 'addAnchor', 'deleteAnchor', 'convertAnchor']);

/**
 * Escolhidas, estas ferramentas mantêm a seleção venha de onde vier: a Selection (V ou o botão do Tools: dobj-ui-v-key, -v-tools e
 * -v-loose) e a Free Transform, a Eraser e o Lasso (Q, E, L ou o botão, partindo da Rectangle: dobj-ui-sw-q, -e, -l e -buttons, com a
 * forma solta, o grupo e o Drawing Object). Delas de volta para a Rectangle solta.
 */
export const KEEPS_SELECTION_FROM_ANY: ReadonlySet<ToolId> = new Set(['selection', 'freeTransform', 'eraser', 'lasso']);

/**
 * Teclas e botões que trocam de ferramenta: trocar de `from` para `to` mantém a seleção quando é a mesma ferramenta, quando `to` é uma
 * de KEEPS_SELECTION_FROM_ANY (a Selection, a Free Transform, a Eraser e o Lasso; a seta move a seleção mantida) ou quando as duas guardam a seleção (KEEPS_SELECTION_TOOLS). Para qualquer outra
 * ferramenta, a de desenho entre elas, o original solta a seleção (dobj-ui-v-other) e V depois não a traz de volta.
 * A fusão antes de entrar na Subselection com a seleção movida ou transformada é do chamador, antes desta regra.
 */
export function keepsSelectionOnSwitch(from: ToolId, to: ToolId): boolean {
  // O Eyedropper que pega uma letra passa à Text sem soltar a seleção; V → T continua soltando.
  if (from === 'eyedropper' && to === 'text') return true;
  return from === to || KEEPS_SELECTION_FROM_ANY.has(to) || (KEEPS_SELECTION_TOOLS.has(from) && KEEPS_SELECTION_TOOLS.has(to));
}

/**
 * A tecla J (OBJECT_DRAWING_KEY) com qualquer ferramenta: alterna o Object Drawing e termina o caminho da Pen aberto, como o Esc
 * (o segmento seguinte não liga o último ponto de antes ao clique de depois). `repeat` é o `KeyboardEvent.repeat` do
 * keydown: segurar a tecla alterna uma vez só, a repetição do teclado não conta. Não olha a ferramenta:
 * sem caminho aberto, terminar não faz nada.
 */
export function objectDrawingKey(objectDrawing: boolean, repeat: boolean): { objectDrawing: boolean; endsPenPath: boolean } {
  return repeat ? { objectDrawing, endsPenPath: false } : { objectDrawing: !objectDrawing, endsPenPath: true };
}

/** Ferramentas com painel próprio no Properties quando nada está selecionado (as que pintam, mais o Ink Bottle e o Paint Bucket). */
export const PROPERTIES_TOOLS: ReadonlySet<ToolId> = new Set(['line', 'pen', 'pencil', 'brush', 'rectangle', 'oval', 'inkBottle', 'paintBucket']);

/** O que o duplo clique no botão de uma ferramenta do Tools faz (o 1º clique já a escolheu): a Eraser apaga tudo, a Hand dá o Show Frame e a Zoom 100%. */
export type ToolButtonDoubleClick = 'eraseAll' | 'showFrame' | 'zoom100';
export const TOOL_BUTTON_DOUBLE_CLICK: Readonly<Partial<Record<ToolId, ToolButtonDoubleClick>>> = { eraser: 'eraseAll', hand: 'showFrame', zoom: 'zoom100' };
