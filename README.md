<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="128" alt="Ícone do Viagens">

# Viagens

**Monitora o preço da passagem, da hospedagem e do cruzeiro no seu Mac, e avisa quando cai.**

[![macOS](https://img.shields.io/badge/macOS-Apple%20Silicon%20e%20Intel-2C6E6A?logo=apple&logoColor=white)](#requisitos)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app)
[![Release](https://img.shields.io/github/v/release/adriano-rodrigues99/viagens-app?color=2C6E6A&label=release)](https://github.com/adriano-rodrigues99/viagens-app/releases/latest)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-lightgrey)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/main-dark.png">
  <img src="docs/images/main.png" alt="Janela principal: a barra lateral com as viagens Chile e Peru e Lisboa e Porto e um cruzeiro avulso; a viagem Chile e Peru aberta com cinco voos saindo de GRU, cada um com o preço por pessoa e se caiu ou subiu" width="100%">
</picture>

</div>

## Baixar

**[Baixe a última versão](https://github.com/adriano-rodrigues99/viagens-app/releases/latest)**: abra o `.dmg` e arraste o Viagens para Aplicativos.

### Primeira abertura

O app não é assinado pela Apple, então o Mac bloqueia na primeira vez. Abra o app uma vez, feche o aviso e vá em **Ajustes do Sistema › Privacidade e Segurança**. Lá embaixo, clique em **Abrir Mesmo Assim**. Depois disso ele abre normal.

### Requisitos

- Um Mac (Apple Silicon ou Intel).
- [uv](https://docs.astral.sh/uv/), que roda os buscadores em Python: `curl -LsSf https://astral.sh/uv/install.sh | sh`
- Google Chrome, que os buscadores de hotel e de cruzeiro usam escondido.
- Internet na primeira busca de cada tipo, para o `uv` baixar as dependências. Depois elas ficam em cache.

## O que ele faz

- **Viagens com tudo junto.** Crie uma viagem e coloque nela os voos, a hospedagem e o cruzeiro. O total da viagem soma o mais barato de cada parte, e você pode pedir um aviso quando o total ficar abaixo de um valor.
- **Passagens.** Busca no Google Flights e no Kiwi, com datas fixas ou uma janela de dias, quantos dias de viagem e quantas pessoas. Escolha seu aeroporto de origem nos Ajustes e digite só o destino.
- **Hospedagem.** Busca no Google Hotels com o preço de cada site (Booking, Hoteis.com, Airbnb, site do hotel…). Dá para filtrar por site, tipo, preço máximo por noite e cancelamento grátis, e ordenar pela distância de um ponto de referência.
- **Cruzeiros.** Busca na MSC e na Costa, com o preço por cabine e o roteiro de cada navio num mapa.
- **Gráfico do menor preço.** Passe o mouse para ver o dia, o preço e quanto mudou desde o dia anterior.
- **Avisos que importam.** Notifica quando o preço cai, sobe ou passa do seu limite. Uma vez por dia chega um resumo das últimas 24 horas.
- **Já comprei.** Marque o que comprou e quanto pagou. O total da viagem passa a usar esse valor, e o app avisa se a mesma reserva ficar mais barata.
- **Barra de menus.** Um painel com o que mexeu, sem abrir a janela.
- **Telegram, se quiser.** Use um bot seu para receber os avisos no celular e mandar comandos (`/monitores`, `/resumo`, `/atualizar`, `/pausar`, `/novo`…).

<table>
  <tr>
    <td width="50%"><img src="docs/images/voo.png" alt="Monitor de voo GRU para REC: gráfico do menor preço por dia com a caixinha do hover mostrando o dia, o preço e quanto caiu, a linha do limite e as opções de hoje"></td>
    <td width="50%"><img src="docs/images/hotel.png" alt="Monitor de hospedagem em Alfama, Lisboa: preço por noite, gráfico, filtros por site, tipo, preço e cancelamento grátis e a lista de hotéis com a distância do Castelo de São Jorge"></td>
  </tr>
  <tr>
    <td align="center"><sub>Passe o mouse no gráfico para ver cada dia</sub></td>
    <td align="center"><sub>Hospedagem com filtros e distância até um ponto de referência</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/cruzeiro-dark.png" alt="Cruzeiro MSC Seaview no tema escuro: o roteiro de 7 noites saindo de Santos num mapa, com cada parada numerada e os dias de navegação"></td>
    <td><img src="docs/images/resumo.png" alt="Resumo das últimas 24 horas: dois preços caíram, um subiu, dezenove iguais, a lista do que mexeu e um aviso de que a Costa falhou nas duas últimas checagens"></td>
  </tr>
  <tr>
    <td align="center"><sub>O roteiro do cruzeiro no mapa</sub></td>
    <td align="center"><sub>O que mexeu nas últimas 24 horas</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/ajustes.png" alt="Ajustes: checar preços a cada 2 horas, resumo diário às 9h, abrir ao ligar o Mac e o Telegram conectado a um bot próprio"></td>
    <td align="center"><img src="docs/images/tray-dark.png" alt="Painel da barra de menus no tema escuro com três preços que mexeram nas últimas 24 horas" width="60%"></td>
  </tr>
  <tr>
    <td align="center"><sub>Ajustes e Telegram</sub></td>
    <td align="center"><sub>O painel da barra de menus</sub></td>
  </tr>
</table>

## Privacidade

Tudo roda no seu Mac. Não existe servidor do Viagens.

- Os monitores, os preços e o histórico ficam num SQLite em `~/Library/Application Support/com.adriano.viagens/viagens.db`.
- As buscas saem do seu Mac direto para o Google Flights, o Kiwi, o Google Hotels, a MSC e a Costa.
- O Telegram só é usado se você colocar o token de um bot seu nos Ajustes. O token fica no mesmo banco local, e a tela mostra só os 4 últimos caracteres.

### Ligar o Telegram

1. No Telegram, fale com o [@BotFather](https://t.me/BotFather), mande `/newbot` e copie o token.
2. No Viagens, abra **Ajustes › Telegram**, cole o token e salve.
3. Ainda nos Ajustes, clique no link do bot e toque em **Começar**. O link leva um código secreto, então só a sua conversa consegue se ligar ao app.

## Aviso

O Viagens lê as páginas públicas dessas buscas como um navegador. Quando um desses sites muda a página, a busca dele pode quebrar até sair uma correção. É um projeto pessoal, sem ligação com nenhum desses sites. Use com moderação.

## Desenvolvimento

Precisa de Node com pnpm, Rust e uv.

```sh
pnpm i
pnpm tauri dev
```

Para ver só a interface no navegador, com dados de exemplo: `pnpm dev` e abra `http://localhost:1420`.

### Testes

```sh
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml
uv run --with pytest --with fast-flights==3.1.0 --with playwright==1.66.1 --with typing_extensions --with certifi pytest worker/tests
```

### Build

```sh
pnpm tauri build   # gera src-tauri/target/release/bundle/macos/Viagens.app
```

Os buscadores vão dentro do app, em `Contents/Resources/worker`. Uma tag `v*` no GitHub gera o `.dmg` sozinha (`.github/workflows/release.yml`) e cria um rascunho de release.

### Como é feito

- **Núcleo em Rust** (`src-tauri/src`): banco, agenda das buscas, comparação de preços, notificações e o bot do Telegram.
- **Interface em React e TypeScript** (`src/`).
- **Buscadores em Python** (`worker/`): cada um recebe JSON e devolve JSON, e roda com `uv` num processo separado.

## Licença

[MIT](LICENSE)
