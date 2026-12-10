// O botão System color picker do seletor das caixas: a janela de cores do sistema. O core só monta os comandos e lê a resposta
// (strings puras); quem executa é o processo principal (src/main/systemColor.ts).

import { opaqueColor, parseColor, toHex } from './color';

/** A cor com que a janela abre: a da caixa sem o alfa; sem cor ou "---" (o ColorPicker recebe null) abre em branco. */
export function systemPickerInitial(current: string | null): string {
  const c = current === null ? undefined : parseColor(current);
  return c ? opaqueColor(current!) : '#ffffff';
}

/**
 * O script do PowerShell (texto; o main o codifica em UTF-16LE base64). Como a janela "Color" do original: aberta por inteiro (FullOpen,
 * AnyColor), modal, com a cor inicial e, se houver `ownerHandle` (HWND em decimal), a janela do Flush como dona. Imprime 'rrggbb' no OK e
 * nada no Cancel.
 */
export function windowsColorDialogScript(initial: string, ownerHandle: string | null): string {
  const c = parseColor(initial) ?? { r: 255, g: 255, b: 255, a: 255 };
  const owner = ownerHandle !== null && /^[0-9]+$/.test(ownerHandle) ? ownerHandle : null;
  return [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d = New-Object System.Windows.Forms.ColorDialog',
    '$d.FullOpen = $true',
    '$d.AnyColor = $true',
    `$d.Color = [System.Drawing.Color]::FromArgb(${c.r}, ${c.g}, ${c.b})`,
    ...(owner
      ? [
          '$w = New-Object System.Windows.Forms.NativeWindow',
          `$w.AssignHandle([IntPtr]${owner})`,
          'try { $r = $d.ShowDialog($w) } finally { $w.ReleaseHandle() }',
        ]
      : ['$r = $d.ShowDialog()']),
    "if ($r -eq [System.Windows.Forms.DialogResult]::OK) { '{0:x2}{1:x2}{2:x2}' -f $d.Color.R, $d.Color.G, $d.Color.B }",
  ].join('\n');
}

/** Os comandos do Linux, na ordem de tentativa: o seletor do GTK (zenity) e, sem ele, o do KDE (kdialog). */
export function linuxColorDialogCommands(initial: string): { command: string; args: string[] }[] {
  const hex = toHex(parseColor(initial) ?? { r: 255, g: 255, b: 255 });
  return [
    { command: 'zenity', args: ['--color-selection', '--show-palette', '--modal', '--title=Color', `--color=${hex}`] },
    { command: 'kdialog', args: ['--getcolor', '--default', hex] },
  ];
}

/** A resposta da janela → '#rrggbb'; vazio ou outra coisa = null (Cancel). */
export function parseSystemColorOutput(text: string): string | null {
  const t = text.trim().toLowerCase();
  const six = /^#?([0-9a-f]{6})$/.exec(t);
  if (six) return `#${six[1]}`;
  // zenity antigo: 16 bits por canal, vale o byte alto
  const wide = /^#([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})$/.exec(t);
  if (wide) return `#${wide[1]!.slice(0, 2)}${wide[2]!.slice(0, 2)}${wide[3]!.slice(0, 2)}`;
  const fn = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*[0-9.]+\s*)?\)$/.exec(t);
  if (fn) {
    const [r, g, b] = [fn[1], fn[2], fn[3]].map(Number) as [number, number, number];
    return r <= 255 && g <= 255 && b <= 255 ? toHex({ r, g, b }) : null;
  }
  return null;
}

/** O OK da janela: a cor opaca. O Alpha volta a 100% sempre (`same`: #33669980 → #336699). */
export const systemPickerResult = (picked: string): string => opaqueColor(picked);
