import { describe, expect, it } from 'vitest';
import { linuxColorDialogCommands, parseSystemColorOutput, systemPickerInitial, systemPickerResult, windowsColorDialogScript } from './systemColorPicker';

describe('systemColorPicker', () => {
  it('systemPickerInitial: cor da caixa sem alfa; sem cor e --- abrem com #ffffff', () => {
    expect(systemPickerInitial('#336699')).toBe('#336699');
    expect(systemPickerInitial('#33669980')).toBe('#336699');
    expect(systemPickerInitial(null)).toBe('#ffffff');
    expect(systemPickerInitial('---')).toBe('#ffffff');
  });

  it('windowsColorDialogScript: janela aberta por inteiro com a cor inicial e a dona', () => {
    const s = windowsColorDialogScript('#336699', '4242');
    expect(s).toContain('$d.FullOpen = $true');
    expect(s).toContain('$d.AnyColor = $true');
    expect(s).toContain('FromArgb(51, 102, 153)');
    expect(s).toContain('AssignHandle([IntPtr]4242)');
    expect(s).toContain('ReleaseHandle()');
    expect(s).toContain('ShowDialog($w)');
    const free = windowsColorDialogScript('#000000', null);
    expect(free).not.toContain('AssignHandle');
    expect(free).toContain('ShowDialog()');
    // o valor da dona vem do main: só algarismos entram no script
    expect(windowsColorDialogScript('#000000', '1; calc')).not.toContain('calc');
  });

  it('linuxColorDialogCommands: zenity com a cor inicial, depois kdialog', () => {
    const [z, k] = linuxColorDialogCommands('#336699');
    expect(z).toEqual({ command: 'zenity', args: ['--color-selection', '--show-palette', '--modal', '--title=Color', '--color=#336699'] });
    expect(k).toEqual({ command: 'kdialog', args: ['--getcolor', '--default', '#336699'] });
  });

  it('parseSystemColorOutput: rrggbb, #rrrrggggbbbb, rgb() e rgba(); vazio é Cancel', () => {
    expect(parseSystemColorOutput('336699\r\n')).toBe('#336699');
    expect(parseSystemColorOutput('#3366AA')).toBe('#3366aa');
    expect(parseSystemColorOutput('#33336666aaaa')).toBe('#3366aa');
    expect(parseSystemColorOutput('rgb(51,102,153)\n')).toBe('#336699');
    expect(parseSystemColorOutput('rgba(51, 102, 153, 0.5)')).toBe('#336699');
    expect(parseSystemColorOutput('rgb(300,0,0)')).toBeNull();
    expect(parseSystemColorOutput('')).toBeNull();
    expect(parseSystemColorOutput('azul')).toBeNull();
  });

  it('systemPickerResult: o OK volta o Alpha a 100%', () => {
    expect(systemPickerResult('#336699')).toBe('#336699');
    expect(systemPickerResult('#33669980')).toBe('#336699');
  });
});
