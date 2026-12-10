// Executa a janela de cores do sistema: no Windows a janela "Color" (ColorDialog num powershell.exe, com a janela do Flush como
// dona), no Linux o zenity (GTK) e, sem ele, o kdialog. O texto dos comandos e a leitura da resposta ficam em src/core/systemColorPicker.ts.
import { execFile } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import { linuxColorDialogCommands, parseSystemColorOutput, windowsColorDialogScript } from '../core/systemColorPicker';

interface Ran {
  /** false: o programa não existe (passa ao próximo comando). */
  found: boolean;
  /** Código de saída 0 (OK); diferente disso é Cancel. */
  ok: boolean;
  stdout: string;
}

const run = (command: string, args: string[]) =>
  new Promise<Ran>((resolve) => {
    try {
      execFile(command, args, { windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        resolve({ found: code !== 'ENOENT', ok: !error, stdout: String(stdout) });
      });
    } catch {
      resolve({ found: false, ok: false, stdout: '' });
    }
  });

/** O HWND da janela em decimal (8 bytes em 64 bits, 4 em 32). */
function handleOf(win: BrowserWindow): string | null {
  try {
    const b = win.getNativeWindowHandle();
    return (b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0))).toString();
  } catch {
    return null;
  }
}

/** Abre a janela de cores do sistema e devolve '#rrggbb' (OK) ou null (Cancel, erro, programa ausente). Nunca rejeita. */
export async function pickSystemColor(platform: NodeJS.Platform, initial: string, owner: BrowserWindow | null): Promise<string | null> {
  try {
    if (platform === 'win32') {
      const live = owner && !owner.isDestroyed() ? owner : null;
      const script = windowsColorDialogScript(initial, live ? handleOf(live) : null);
      const b64 = Buffer.from(script, 'utf16le').toString('base64');
      try {
        const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64]);
        return r.ok ? parseSystemColorOutput(r.stdout) : null;
      } finally {
        // Se o PowerShell morrer com a janela aberta, a dona não pode ficar desabilitada.
        if (live && !live.isDestroyed()) live.setEnabled(true);
      }
    }
    if (platform === 'linux') {
      for (const { command, args } of linuxColorDialogCommands(initial)) {
        const r = await run(command, args);
        if (!r.found) continue;
        return r.ok ? parseSystemColorOutput(r.stdout) : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}
