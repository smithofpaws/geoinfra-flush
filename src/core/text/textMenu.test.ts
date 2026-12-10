import { describe, expect, it } from 'vitest';
import { sampleField } from './fixtures';
import { TEXT_MENU_COMMANDS, TEXT_SIZE_ITEMS, textMenuChange, textMenuState } from './textMenu';
import { TEXT_TOOL_FACTORY } from './textTool';

describe('textMenu: o TextChange de cada item', () => {
  it('Bold, Italic, Sub/Super, Align, Letter Spacing, Size e Font', () => {
    expect(textMenuChange({ kind: 'bold' })).toEqual({ kind: 'toggleBold' });
    expect(textMenuChange({ kind: 'italic' })).toEqual({ kind: 'toggleItalic' });
    expect(textMenuChange({ kind: 'superscript' })).toEqual({ kind: 'toggleCharacterPosition', position: 'superscript' });
    expect(textMenuChange({ kind: 'align', alignment: 'justify' })).toEqual({ kind: 'alignment', alignment: 'justify' });
    expect(textMenuChange({ kind: 'letterSpacing', step: 'reset' })).toEqual({ kind: 'letterSpacingStep', step: 'reset' });
    expect(textMenuChange({ kind: 'size', size: 24 })).toEqual({ kind: 'size', size: 24 });
    expect(textMenuChange({ kind: 'font', family: 'Arial', style: null })).toEqual({ kind: 'family', face: 'Arial', via: 'menu' });
    expect(textMenuChange({ kind: 'font', family: 'Arial', style: 'Bold' })).toEqual({ kind: 'fontStyle', style: 'Bold', via: 'menu', face: 'Arial' });
  });
  it('Scrollable alterna pelo estado do 1º campo', () => {
    const dyn = sampleField({ textType: 'dynamic' });
    expect(textMenuChange({ kind: 'scrollable' }, { kind: 'fields', fields: [dyn] })).toEqual({ kind: 'scrollable', on: true });
    expect(textMenuChange({ kind: 'scrollable' }, { kind: 'fields', fields: [{ ...dyn, scrollable: true }] })).toEqual({ kind: 'scrollable', on: false });
  });
  it('todo command da tabela tem o TextChange e os tamanhos são os treze do original', () => {
    expect(TEXT_SIZE_ITEMS).toEqual([8, 9, 10, 11, 12, 14, 18, 24, 36, 48, 72, 96, 120]);
    for (const cmd of Object.values(TEXT_MENU_COMMANDS)) expect(textMenuChange(cmd).kind).toBeTruthy();
  });
  it('sem nada escolhido vale a Text: Size 8 marcado pelo tamanho dela, Letter Spacing e Scrollable cinza', () => {
    const s = textMenuState(null, { ...TEXT_TOOL_FACTORY, size: 8 });
    expect(s.checked.has('Text Size 8')).toBe(true);
    expect(s.checked.has('Align Left')).toBe(true);
    expect(s.disabled).toEqual(new Set(['Letter Spacing Increase', 'Letter Spacing Decrease', 'Letter Spacing Reset', 'Text Scrollable']));
  });
});
