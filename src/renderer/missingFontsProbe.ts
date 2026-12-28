// Só com ?e2e: num computador sem as fontes do Windows a janela Font Mapping cobriria os menus e pararia o roteiro que não trata dela. Aqui ela não
// abre nesse caso, como com a caixa Show for missing fonts desmarcada, e o processo principal fica sabendo que fontes faltaram.
import { missingOnlyHere } from '../core/text/machineFonts';

/** Onde o roteiro que esconde famílias de propósito as anota antes de recarregar a página. */
const HIDDEN_KEY = 'e2e.hiddenFonts';

/** Sem ?e2e devolve sempre false. Quando devolve true, escreve no console a linha que o processo principal repassa. */
export function fontWindowSkipped(missing: readonly string[], fileName: string): boolean {
  if (!new URLSearchParams(window.location.search).has('e2e')) return false;
  if (!missingOnlyHere(missing, JSON.parse(window.sessionStorage.getItem(HIDDEN_KEY) ?? '[]') as string[])) return false;
  console.info(`e2e-missing-fonts ${JSON.stringify({ fileName, missing })}`);
  return true;
}
