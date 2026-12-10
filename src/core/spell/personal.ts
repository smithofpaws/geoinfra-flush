// O dicionário pessoal (userData/personal-dictionary.txt, UTF-8, uma palavra por linha). Puro: o main lê e grava o arquivo.

/** Uma palavra por linha (\n ou \r\n), sem espaço nas pontas, sem vazias. Texto vazio (arquivo apagado) = []. */
export function personalWords(text: string): string[] {
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return clean.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
}

/** O arquivo com a palavra acrescentada no fim (já presente sem diferença de maiúsculas = o mesmo texto). Termina em \n. */
export function addPersonalWord(text: string, word: string): string {
  const words = personalWords(text);
  const w = word.trim();
  if (w === '' || words.some((x) => x.toLowerCase() === w.toLowerCase())) return text;
  return [...words, w].join('\n') + '\n';
}

/** O OK do Edit Personal Dictionary: o que foi digitado normalizado (personalWords + \n no fim). */
export function personalFileText(typed: string): string {
  const words = personalWords(typed);
  return words.length === 0 ? '' : words.join('\n') + '\n';
}
