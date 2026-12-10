# Componentes de terceiros

Copyright (C) 2026 Diego Arthur Hartmann

O Flush é software livre sob a GPL-3.0-or-later (texto em [LICENSE](LICENSE)). Os pacotes (zip do Windows e AppImage do Linux) levam
também os componentes abaixo: os de terceiros, todos sob licenças compatíveis com a GPL-3.0, e o ícone do programa, que é do titular do
Flush e fica fora da GPL, com todos os direitos reservados ([LICENCA-ICONE.md](LICENCA-ICONE.md)). Este arquivo, o texto da licença do
Flush e a licença do ícone vão dentro de cada pacote (`LICENSE.txt`, `TERCEIROS.md` e `LICENCA-ICONE.md`, ao lado do executável no zip
e na raiz do AppImage).

| Componente | Versão | Licença | No pacote | Texto da licença |
|---|---|---|---|---|
| Electron (com Chromium, Node.js e FFmpeg) | 44.7.0 | MIT (Electron e Node.js); BSD-3-Clause e outras permissivas (Chromium); LGPL-2.1-or-later (FFmpeg) | executável e bibliotecas do programa | `LICENSE.electron.txt` e `LICENSES.chromium.html`, na pasta do programa |
| react | 19.3.0 | MIT | compilado em `out/renderer` (o aviso some na minificação) | abaixo |
| react-dom | 19.3.0 | MIT | compilado em `out/renderer` | abaixo |
| scheduler (dependência do react-dom) | 0.28.0 | MIT | compilado em `out/renderer` | abaixo |
| @ruffle-rs/ruffle | 0.8.0-nightly.2026.10.15 | MIT OR Apache-2.0 (usado pela MIT) | `out/renderer/ruffle`, dentro do `app.asar` (o player do Test Movie e da prévia; cópia modificada, ver "Mudanças na cópia do Ruffle") | `LICENSE_MIT` e `LICENSE_APACHE`, ao lado do player |
| Dicionário en_US (SCOWL 2020.12.07) | LibreOffice 24.8.0.1 | SCOWL (permissiva, estilo MIT/BSD) | `resources/dictionaries/en_US` | `README_en_US.txt`, junto do dicionário |
| Dicionário en_GB | LibreOffice 24.8.0.1 | LGPL-3.0 | `resources/dictionaries/en_GB` | `README_en_GB.txt`, junto do dicionário |
| Dicionário pt_BR | LibreOffice 24.8.0.1 | LGPL-3.0 (escolhida; ou MPL) | `resources/dictionaries/pt_BR` | `README_pt_BR.txt`, junto do dicionário |
| Dicionário pt_PT | LibreOffice 24.8.0.1 | LGPL-2.1 (escolhida; ou GPL-2.0 ou MPL-1.1) | `resources/dictionaries/pt_PT` | `README_pt_PT.txt`, junto do dicionário |
| Ícone do programa (`icone/`) | — | Todos os direitos reservados, Diego Arthur Hartmann (fora da GPL) | executável e `resources/icone` | [LICENCA-ICONE.md](LICENCA-ICONE.md) |

As ferramentas de desenvolvimento (Vite, Vitest, TypeScript, electron-builder, fast-check e o resto de `devDependencies`) não vão nos pacotes.

## Mudanças na cópia do Ruffle

A licença do Ruffle (MIT OR Apache-2.0) pede que as mudanças sejam avisadas. O Flush leva uma cópia modificada do Ruffle; o `.wasm` e o que o filme toca não mudam.

- `ruffle.js`: no idioma `en-US`, o título e o corpo do painel de falha (`panic-title` e as chaves `error-*`) e as duas mensagens que citam o formato original (`message-cant-embed` e `message-restored-from-bfcache`) têm textos do Flush; nos outros idiomas essas chaves foram tiradas, e o Ruffle cai no `en-US`. A falha aparece sempre em inglês.
- `ruffle.js`: uma regra de CSS acrescentada ao estilo do player esconde o rodapé do painel de falha (links e "View Error Details") e o modal de detalhes do erro.
- `ruffle.js`: uma linha de comentário no começo diz que é a cópia do Flush.
- Fora do pacote: `README.md`, `package.json` e o mapa de código (`ruffle.js.map`) do Ruffle. Ficam o `ruffle.js`, os dois `.wasm`, `LICENSE_APACHE` e `LICENSE_MIT`.

A troca é feita no build por `ruffleScriptCopy` (`src/core/ruffleCopy.ts`).

## Textos das licenças MIT empacotadas no código

O código do React é compilado dentro do programa e o aviso de cada pacote não sobrevive à minificação; por isso o texto de cada licença
fica aqui.

### react 19.3.0

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### react-dom 19.3.0

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### scheduler 0.28.0

```
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
