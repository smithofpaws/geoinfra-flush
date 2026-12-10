# Dicionários de ortografia embutidos

Dicionários Hunspell livres do projeto LibreOffice (`https://github.com/LibreOffice/dictionaries`, tag `libreoffice-24.8.0.1`), usados
por Text > Check Spelling... e Text > Spelling Setup... (card 0117). São os mesmos no Windows e no Linux e não precisam de internet.
Cada pasta tem o `.aff`, o `.dic` e o `README_<id>.txt` original, que traz a licença e os autores. Os arquivos ficam byte a byte
(`.gitattributes`: `resources/dictionaries/** -text`); o `README_pt_PT.txt` está em Latin-1.

| Id | Nome na Setup | Origem | Licença (conforme o README do dicionário) |
|---|---|---|---|
| `en_US` | American English | `en/en_US.*` (derivado do SCOWL, wordlist.sourceforge.net) | a do SCOWL, ver `README_en_US.txt` |
| `en_GB` | British English | `en/en_GB.*` (Hunspell en-GB) | LGPL v3 e MPL, ver `README_en_GB.txt` |
| `pt_BR` | Brazilian Portuguese | `pt_BR/pt_BR.*` (Raimundo Santos Moura) | LGPL v3 e MPL, ver `README_pt_BR.txt` |
| `pt_PT` | Iberian Portuguese | `pt_PT/pt_PT.*` (José João Almeida e outros, Universidade do Minho) | GPL v2 / LGPL v2.1 / MPL v1.1 conforme `README_pt_PT.txt` |

A lista da Spelling Setup mostra as pastas que existirem aqui. O pacote (`npm run dist`) leva a pasta inteira como `dictionaries/`
(`extraResources`), com as licenças junto; `src/core/packaging.ts` acusa dicionário ou licença faltando.
