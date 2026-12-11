<p align="center"><img src="icone/banner/flush-banner.svg" alt="Flush — Desenho e animação vetorial" width="100%"></p>

**Ferramenta de desenho e animação vetorial para Windows e Linux, em modo escuro**: formas que se fundem e se cortam, timeline com
camadas, keyframes e onion skin, símbolos, Classic e Shape Tween, abre `.fla` e XFL e exporta imagem, filme e HTML Canvas.

O Flush foi desenvolvido com auxílio de ferramentas de IA.

![O Flush com a Timeline, o palco, os painéis e a barra de ferramentas](docs/img/flush.png)

## O que faz

- Desenho vetorial com formas que se fundem e se cortam, como em uma ferramenta de animação clássica: a forma desenhada por cima de outra
  a recorta, e o traço e o preenchimento se comportam como arestas e regiões.
- Seleção e remodelagem de traços e preenchimentos.
- Timeline com camadas, keyframes e onion skin.
- Símbolos e Library, com instâncias no palco.
- Classic Tween e Shape Tween.
- Abrir arquivos `.fla` e XFL.
- Exportar imagem, filme e HTML Canvas (menu File > Export).

## Instalar

Os pacotes ficam em [Releases](https://github.com/smithofpaws/geoinfra-flush/releases). Não há instalador, e os pacotes não são
assinados.

- **Windows:** `Flush-<versão>-win-x64.zip` ou `Flush-<versão>-win-arm64.zip`. Descompacte e abra `Flush.exe`. O SmartScreen pode avisar,
  por causa da falta de assinatura.
- **Linux:** `Flush-<versão>-x86_64.AppImage` ou `Flush-<versão>-arm64.AppImage`. Dê permissão com `chmod +x` e abra o arquivo.

## Compilar a partir do código

Precisa do Node.js 24.

```
npm ci            # instala as dependências
npm run dev       # abre o programa em modo de desenvolvimento
npm test          # roda os testes
npm run dist      # gera os pacotes do sistema em que roda (zips no Windows, AppImages no Linux) em dist/
```

## Licença

Copyright (C) 2026 Diego Arthur Hartmann

O Flush é software livre: pode ser redistribuído e modificado nos termos da Licença Pública Geral GNU (GPL), versão 3 ou, à escolha
de quem o recebe, qualquer versão posterior. Ele vem sem nenhuma garantia, nem mesmo a de servir para um fim específico. O texto da
licença está em [LICENSE](LICENSE).

O ícone do programa (a pasta `icone/`) fica fora da GPL: tem todos os direitos reservados e só pode ser redistribuído dentro dos
pacotes oficiais do Flush, sem modificação. Os termos estão em [LICENCA-ICONE.md](LICENCA-ICONE.md).

Os componentes de terceiros que vão nos pacotes estão em [TERCEIROS.md](TERCEIROS.md).
