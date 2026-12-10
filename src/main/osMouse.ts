import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { app, screen, type BrowserWindow } from 'electron';

// Clique e arraste com o mouse do SISTEMA (cursor de verdade), só para o e2e. O `sendInputEvent` dos roteiros injeta o
// evento depois do hit-test do sistema e por isso não vê a área de arrastar da barra (WM_NCHITTEST); este caminho passa por ele.

export type ScreenPoint = { x: number; y: number };

/** Ponto da página (px CSS do conteúdo) → ponto da tela em DIP: canto do conteúdo + ponto × zoom da página. */
export function clientToScreen(content: { x: number; y: number }, zoomFactor: number, p: ScreenPoint): ScreenPoint {
  return { x: Math.round(content.x + p.x * zoomFactor), y: Math.round(content.y + p.y * zoomFactor) };
}

export type OsMouseGesture =
  | { kind: 'click'; at: ScreenPoint; double?: boolean }
  | { kind: 'drag'; from: ScreenPoint; to: ScreenPoint; steps: number };

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true });
    let err = '';
    child.stderr.on('data', (d) => (err += String(d)));
    child.on('error', (e) => reject(new Error(e.message)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `${cmd} saiu com código ${code}`))));
  });
}

/**
 * Faz o gesto com o cursor do sistema sobre `win` (pontos em DIP da tela). Põe a janela na frente durante o gesto e confere que o
 * primeiro ponto cai nela; senão rejeita sem clicar. O cursor volta para onde estava.
 */
export async function osMouse(win: BrowserWindow, gesture: OsMouseGesture): Promise<void> {
  const first = gesture.kind === 'click' ? gesture.at : gesture.from;
  const wasOnTop = win.isAlwaysOnTop();
  win.setAlwaysOnTop(true);
  win.show();
  win.focus();
  try {
    if (process.platform === 'win32') {
      const phys = (p: ScreenPoint) => screen.dipToScreenPoint(p);
      const pts = gesture.kind === 'click' ? [phys(gesture.at)] : [phys(gesture.from), phys(gesture.to)];
      const handle = win.getNativeWindowHandle();
      const hwnd = handle.length >= 8 ? Number(handle.readBigUInt64LE(0)) : handle.readUInt32LE(0);
      const script = join(app.getAppPath(), 'tools', 'os-mouse.ps1');
      const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Hwnd', String(hwnd),
        '-Mode', gesture.kind === 'click' ? (gesture.double ? 'double' : 'click') : 'drag',
        '-Points', pts.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';')];
      if (gesture.kind === 'drag') args.push('-Steps', String(gesture.steps));
      await run('powershell.exe', args);
    } else if (process.platform === 'linux') {
      const b = win.getBounds();
      if (first.x < b.x || first.y < b.y || first.x >= b.x + b.width || first.y >= b.y + b.height) throw new Error('osClick: o ponto cai fora da janela');
      const xdo = (a: string[]) => run('xdotool', a).catch((e: Error) => {
        throw new Error(/ENOENT/.test(e.message) ? 'osClick: precisa do xdotool no Linux' : e.message);
      });
      const at = (p: ScreenPoint) => xdo(['mousemove', '--sync', String(Math.round(p.x)), String(Math.round(p.y))]);
      if (gesture.kind === 'click') {
        await at(gesture.at);
        await xdo(gesture.double ? ['click', '--repeat', '2', '--delay', '80', '1'] : ['click', '1']);
      } else {
        await at(gesture.from);
        await xdo(['mousedown', '1']);
        for (let i = 1; i <= gesture.steps; i++) {
          await at({ x: gesture.from.x + ((gesture.to.x - gesture.from.x) * i) / gesture.steps, y: gesture.from.y + ((gesture.to.y - gesture.from.y) * i) / gesture.steps });
          await new Promise((r) => setTimeout(r, 15));
        }
        await xdo(['mouseup', '1']);
      }
    } else {
      throw new Error('osClick: só Windows e Linux');
    }
  } finally {
    win.setAlwaysOnTop(wasOnTop);
  }
}
