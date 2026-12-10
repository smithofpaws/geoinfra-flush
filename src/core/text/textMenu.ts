// O menu Text (puro): os itens fixos e os dinâmicos (Font com famílias e estilos, Size), a habilitação e as marcas para o alvo de agora e o
// TextChange de cada item. A estrutura do menu (rótulos, ordem, atalhos) fica em renderer/menus.ts; aqui só o que depende do estado.
import type { TextAlignment } from './field';
import { fontFamilyEntries, type FontListOptions, type FontScript } from './fontMenus';
import type { FontFaceInfo } from './sfnt';
import { familyStyles, targetFields, targetRuns } from './textPanel';
import { textChangeEnabled, type TextChange, type TextTarget } from './textProps';
import type { TextToolAttributes } from './textTool';

/** Text > Size: 8 … 120. */
export const TEXT_SIZE_ITEMS: readonly number[] = [8, 9, 10, 11, 12, 14, 18, 24, 36, 48, 72, 96, 120];

export type TextMenuCommand =
  | { readonly kind: 'size'; readonly size: number }
  | { readonly kind: 'font'; readonly family: string; readonly style: string | null }
  | { readonly kind: 'bold' | 'italic' | 'subscript' | 'superscript' | 'scrollable' }
  | { readonly kind: 'align'; readonly alignment: TextAlignment }
  | { readonly kind: 'letterSpacing'; readonly step: 'increase' | 'decrease' | 'reset' };

/** O `command` de cada item de menus.ts (ou o rótulo, quando não há `command`) ⇄ o comando. Font tem família e estilo: vem do submenu montado pelo AppBar. */
export const TEXT_MENU_COMMANDS: Readonly<Record<string, TextMenuCommand>> = {
  ...Object.fromEntries(TEXT_SIZE_ITEMS.map((size) => [`Text Size ${size}`, { kind: 'size', size } as TextMenuCommand])),
  Bold: { kind: 'bold' },
  Italic: { kind: 'italic' },
  Subscript: { kind: 'subscript' },
  Superscript: { kind: 'superscript' },
  'Align Left': { kind: 'align', alignment: 'left' },
  'Align Center': { kind: 'align', alignment: 'center' },
  'Align Right': { kind: 'align', alignment: 'right' },
  Justify: { kind: 'align', alignment: 'justify' },
  'Letter Spacing Increase': { kind: 'letterSpacing', step: 'increase' },
  'Letter Spacing Decrease': { kind: 'letterSpacing', step: 'decrease' },
  'Letter Spacing Reset': { kind: 'letterSpacing', step: 'reset' },
  'Text Scrollable': { kind: 'scrollable' },
};

export interface TextMenuState {
  /** Os commands do menu Text cinza agora. */
  readonly disabled: ReadonlySet<string>;
  /** Os commands marcados (Bold, Align Left, "Text Size 8", Scrollable...). */
  readonly checked: ReadonlySet<string>;
}

/** O TextChange do item (Bold → toggleBold; Font ▸ família → family via 'menu'; Size → size...). `target` decide o Scrollable (alterna). */
export function textMenuChange(cmd: TextMenuCommand, target?: TextTarget | null): TextChange {
  switch (cmd.kind) {
    case 'size':
      return { kind: 'size', size: cmd.size };
    case 'font':
      return cmd.style === null ? { kind: 'family', face: cmd.family, via: 'menu' } : { kind: 'fontStyle', style: cmd.style, via: 'menu', face: cmd.family };
    case 'bold':
      return { kind: 'toggleBold' };
    case 'italic':
      return { kind: 'toggleItalic' };
    case 'subscript':
    case 'superscript':
      return { kind: 'toggleCharacterPosition', position: cmd.kind };
    case 'scrollable': {
      const first = target ? targetFields(target)[0] : undefined;
      return { kind: 'scrollable', on: !(first && first.textType !== 'static' && first.scrollable) };
    }
    case 'align':
      return { kind: 'alignment', alignment: cmd.alignment };
    case 'letterSpacing':
      return { kind: 'letterSpacingStep', step: cmd.step };
  }
}

/**
 * Habilitação e marcas para o alvo; `target` null = nada de texto (sem seleção de texto, sem edição, Text inativa): vale a Text (a ferramenta). As marcas são as do **primeiro** campo (parece o do original com campos diferentes, não isolado). Letter Spacing e Scrollable ficam cinza
 * sem campo e (o Letter Spacing) com dois ou mais; Subscript e Superscript cinza com Dynamic ou Input.
 */
export function textMenuState(target: TextTarget | null, toolAttrs: TextToolAttributes): TextMenuState {
  const t: TextTarget = target ?? { kind: 'tool', attrs: toolAttrs };
  const disabled = new Set<string>();
  const checked = new Set<string>();
  for (const [command, cmd] of Object.entries(TEXT_MENU_COMMANDS)) {
    if (!textChangeEnabled(target, textMenuChange(cmd, t))) disabled.add(command);
  }
  const run = targetRuns(t)[0];
  const field = targetFields(t)[0];
  if (run) {
    if (TEXT_SIZE_ITEMS.includes(run.size)) checked.add(`Text Size ${run.size}`);
    if (run.bold) checked.add('Bold');
    if (run.italic) checked.add('Italic');
    if (run.characterPosition === 'subscript') checked.add('Subscript');
    if (run.characterPosition === 'superscript') checked.add('Superscript');
    checked.add(run.alignment === 'left' ? 'Align Left' : run.alignment === 'center' ? 'Align Center' : run.alignment === 'right' ? 'Align Right' : 'Justify');
  }
  if (field && target && field.textType !== 'static' && field.scrollable) checked.add('Text Scrollable');
  return { disabled, checked };
}

export interface TextFontMenuItem {
  readonly family: string;
  /** O texto do item (inglês ou local). */
  readonly label: string;
  readonly group: 'device' | 'japaneseDevice' | 'symbol' | 'installed';
  /** O grupo de escrita (o separador do menu troca com ele). */
  readonly script: FontScript;
  readonly styles: readonly string[];
  readonly checked: boolean;
}

/** Text > Font: as de dispositivo, separador, as japonesas, separador, os símbolos de fonte, separador, as instaladas (styles.length > 1 = submenu de estilos). */
export function textFontMenu(catalog: readonly FontFaceInfo[], currentFamily: string | null, opts: FontListOptions = { english: false }): readonly TextFontMenuItem[] {
  return fontFamilyEntries(catalog, opts).map((f) => ({
    family: f.key,
    label: f.label,
    group: f.group,
    script: f.script,
    styles: familyStyles(f.key, catalog, opts),
    checked: currentFamily !== null && currentFamily.toLowerCase() === f.key.toLowerCase(),
  }));
}
