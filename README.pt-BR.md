# Bucky Laser

[English](README.md) · **Português** · [Español](README.es.md)

Um app gratuito de computador para desenhar, gravar e cortar com lasers de diodo GRBL. Para Windows, funciona sem internet, em português, inglês e espanhol.

![Bucky Laser com um desenho, camadas e o simulador conectado](docs/screenshot.png)

## O que ele faz

- Importa SVG, PDF, AI, PNG, JPG e BMP; desenha formas e textos com as fontes do computador.
- Camadas nos modos linha, tracejado, preenchimento e imagem, cada uma com velocidade, potência e passadas próprias.
- Fotos com vários tipos de pontilhado, traçado de imagem, QR e código de barras.
- Nomes e números a partir de uma lista, cópias em grade ou círculo, juntar peças, deformar e combinar formas.
- Editar linhas: mover e curvar pedaços, aparar, emendar pontas soltas, arredondar ou chanfrar cantos, medir.
- Caixas de encaixe, peças embutidas, texturas e madeira que dobra (conferidas na conta, ainda não cortadas em madeira).
- Compensação do corte, pontes, picote, assistência de ar e rotativo.
- Grades de teste e biblioteca de materiais.
- Enquadrar, origem salva, simulação do trabalho no tempo, com barra para pausar e arrastar, tempo estimado, pausar e parar, e continuar perto de onde o trabalho parou.
- Um simulador para experimentar tudo sem laser.

## Segurança

Um laser de diodo pode cegar e causar incêndio. Use óculos próprios para o comprimento de onda do seu laser, ventile o lugar, deixe um extintor por perto e **nunca saia de perto da máquina ligada**. Nunca corte PVC ou vinil: soltam gás tóxico. Fique com a mão perto do botão de energia: programas falham, e se o cabo USB cair o app não consegue mais apagar o laser.

## Situação do projeto

Este é um projeto de hobby, feito por uma pessoa no tempo livre, e ainda é novo. Até agora foi usado em uma única máquina de verdade: um laser de diodo com placa MKS DLC32 (GRBL 1.1h). Outras placas GRBL devem funcionar, mas não foram testadas. Nessa máquina, movimentos acima de 5700 mm/min e trabalhos no primeiro minuto depois de conectar às vezes falharam; a causa não é conhecida. O app espera 30 segundos depois de conectar, e dá para mudar ou desligar isso em **Opções**.

Comece pelo simulador, depois enquadre com o laser apagado e teste numa sobra.

## Como compilar

Você precisa do [Node.js](https://nodejs.org), do [Rust](https://rustup.rs) e dos [requisitos do Tauri para Windows](https://v2.tauri.app/start/prerequisites/).

```powershell
cd app
npm install
npm run tauri dev     # abrir
npm run tauri build   # gerar o instalador
```

Se o linker reclamar de caminho longo, rode antes `$env:CARGO_TARGET_DIR = "C:\t\laser-target"`.

Testes:

```powershell
cargo test -p laser_core                      # núcleo
cd app; npx playwright install chromium; npx playwright test   # interface
```

## Como está organizado

| Pasta | O que tem |
| --- | --- |
| `core/` | Rust: importação, planejamento, GCode e conversa com o GRBL. Sem interface. |
| `app/src/` | A interface, em React e TypeScript. |
| `app/src-tauri/` | Liga os dois com o Tauri. |
| `app/e2e/` | Testes da interface. |

O código e os comentários estão em português.

## Ajude a traduzir

As traduções ficam em `app/src/i18n/en.json` e `es.json`: o texto em português à esquerda, a tradução à direita. `npm run idiomas`, dentro de `app/`, lista o que falta. Correções de quem fala a língua são muito bem-vindas, principalmente nos avisos de segurança.

## Licença

[GPL-3.0](LICENSE). Você pode usar, mudar e compartilhar, até comercialmente; se distribuir uma versão alterada, precisa abrir o código dela com a mesma licença. Não há garantia. As bibliotecas usadas, com as licenças delas, estão em [`TERCEIROS.txt`](app/src-tauri/licencas/TERCEIROS.txt).
