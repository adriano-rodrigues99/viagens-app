# Viagens

Monitor de preço de passagem e cruzeiro, no Mac. Calmo e limpo, com clima de viagem: o preço é o herói, a cor só aparece quando algo muda.

Fonte da verdade: este design system e o `DESIGN.md` na raiz do repositório `viagens-app`. Nada aqui é marca existente: cores e tipos são proposta aprovada para o app.

## Princípios

1. **O preço por pessoa manda.** Em qualquer linha, o olho cai primeiro no valor (`price`), depois na variação, depois no resto.
2. **Cor é sinal, não enfeite.** A interface é neutra (papel quente / grafite quente). `price-down`, `price-up` e `price-limit` só aparecem quando o preço mudou ou passou do limite. `primary` só na ação principal e na seleção.
3. **Clima de viagem em poucos lugares.** Capa da viagem (foto, ou `sand` + `sunset` quando não há foto) e o título em serifa (`trip-title`). O resto é sóbrio.
4. **Nada de dashboard genérico.** Sem grades de cards cinza iguais, sem gráfico em todo lugar: um gráfico só, dentro do monitor aberto.
5. **Sem emoji.** Ícones de linha Lucide, 16 px na lista e 20 px em botões, traço 1.5.

## Cores

| Papel | Uso |
| --- | --- |
| `page`, `surface` | Fundo da janela; cards e painéis |
| `fill-1`, `fill-2` | Campos, botões secundários; trilho do gráfico e chips |
| `text`, `text-muted`, `text-placeholder`, `text-disabled` | Hierarquia de texto (placeholder mais claro que muted) |
| `border`, `border-hover`, `divider` | Uma espessura de linha; divider é mais leve para as linhas não parecerem caixas |
| `primary` (+ `-hover`, `-pressed`), `on-primary`, `focus` | Azul-petróleo: "Atualizar agora", "Salvar monitor", seleção |
| `price-down` / `price-down-bg` | Verde-mar: caiu |
| `price-up` / `price-up-bg` | Terracota: subiu |
| `price-limit` / `price-limit-bg` | Âmbar: abaixo do limite que você definiu |
| `danger` / `danger-bg` | Erro de busca, apagar |
| `sand`, `sunset` | Só clima (capa sem foto). Nunca texto, nunca significado de preço |

Caiu e subiu diferem em claridade, não só em matiz, e sempre vêm com seta (↓ ↑) e a palavra ou o valor: a cor nunca é o único sinal.

## Tipografia

- **Interface:** fonte do sistema (SF Pro). `body` 14/20, `small` 13/18, `title` 17/24, `caption` 11/14 em maiúsculas espaçadas para rótulos ("POR PESSOA").
- **Números:** `route` 26/30 (FLN → GIG), `price` 22/28, `price-sm` 15/20, sempre com `font-variant-numeric: tabular-nums` para os preços alinharem.
- **Clima:** `trip-title` 30/36 e `trip-title-sm` 20/26 na serifa do sistema (New York), só no nome da viagem.

## Espaço, cantos, sombra, layout

- Espaço em base 4: `space-1` 4, `space-2` 8, `space-3` 12, `space-4` 16, `space-6` 24, `space-8` 32.
- Cantos: `radius-sm` 6 (selos), `radius-md` 10 (botões, campos), `radius-lg` 16 (cards, capa), `radius-full`.
- Sombra só no que flutua: `shadow` (menus, autocomplete), `shadow-strong` (diálogos, painel da barra de menu).
- Layout: `sidebar-width` 240, `content-max` 760, `menubar-width` 360. Janela mínima 900×600.

## Movimento

- Durações: rápido 150 ms (hover, toggles), médio 220 ms (abrir viagem, autocomplete), lento 320 ms (diálogo, troca de preço). Abrir é mais lento que fechar. Curva única: `cubic-bezier(.2,.8,.2,1)`.
- **Troca de preço:** o número antigo sobe e some, o novo entra de baixo (220 ms); o selo de variação aparece com um leve pulso uma vez.
- **Atualizando:** o ícone de atualizar gira; a linha mantém o tamanho exato, e o preço fica em `text-muted` até chegar o novo.
- Com "reduzir movimento" do macOS ligado: só troca de opacidade, sem deslocamento nem giro.

## Regras de interação (valem para todo componente)

| Estado | Peças com borda (card, campo) | Peças sem borda (linha da lista, item de menu) | Ação principal |
| --- | --- | --- | --- |
| Hover | só a borda escurece (`border-hover`) | `tint-hover-soft` | `primary-hover` |
| Clique | `tint-pressed` por cima | `tint-pressed` | `primary-pressed` |
| Foco (só teclado) | anel 2 px `focus`, 2 px de folga | idem | idem |
| Desabilitado | texto `text-disabled`, sem hover | idem | `fill-2` com `text-disabled` |
| Carregando | mantém o tamanho; spinner no lugar do ícone | idem | spinner no lugar do rótulo, largura fixa |
| Selecionado | borda `primary` | `tint-selected`, sem mudar o peso da fonte | — |

Hover é sempre mais sutil que selecionado. Itens empilhados têm 2 px de folga entre si. No máximo uma ação principal por tela.

## Como escrevemos

- Português informal e curto. "Atualizar agora", não "Executar nova consulta".
- Preço: `R$ 1.952` por pessoa, sem centavos; total do grupo menor ao lado: "R$ 7.809 os 4".
- Datas `06/05`, intervalos `06 → 10/05`, horas `19h50`, aeroportos em maiúsculas.
- Variação diz o quanto: "caiu R$ 40", "subiu R$ 12", "igual". Primeira cotação: "1ª cotação".
- Erros dizem o que fazer: "Não deu pra falar com o Google Flights. Tento de novo em 2h, ou atualize agora."
