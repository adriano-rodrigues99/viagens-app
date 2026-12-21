# DESIGN.md · Viagens

> Se este arquivo e o código discordarem, o código vale até o Adriano decidir. Anotar o conflito em Perguntas abertas.

## Product
App de Mac (Tauri) que monitora preço de passagem e cruzeiro (hotel numa segunda fase). Vive na barra de menu e abre uma janela.
O Adriano cadastra **viagens** (pastas com nome, ex.: "ESL Rio 2027", "Argentina") com vários **monitores** dentro (voo, cruzeiro, depois hotel), ou **monitores avulsos** fora de viagem.
Trabalho da tela mais usada: bater o olho e saber, em 5 segundos, o que subiu, o que caiu e se é hora de comprar; um clique abre a oferta.

## Audience and voice
Uso pessoal (Adriano, talvez a esposa). Nada técnico na tela. Português do Brasil, informal e direto, frases curtas, sem jargão.
Formatos: R$ 1.952 (sem centavos), datas 06/05, intervalo 06 → 10/05, horários 19h50, códigos de aeroporto em maiúsculas (FLN → GIG).
Preço sempre **por pessoa** em destaque; total do grupo em segundo plano.

## Mood
Palavras: calmo e limpo, clima de viagem, microanimações.
Nunca: dashboard SaaS genérico (cards cinza iguais, gráfico por todo lado, cara de painel admin). Sem emojis na interface.

## Brand
Nenhuma marca existente; tudo abaixo é proposta (assumed) até o Adriano aprovar.
- Superfícies: papel quente (off-white levemente areia) no claro; grafite quente (não preto puro) no escuro. (assumed)
- Acento: azul-petróleo/oceano, usado só em ação principal e seleção. (assumed)
- Semântica de preço: caiu = verde-mar; subiu = terracota; igual = neutro. Nunca vermelho/verde berrantes. (assumed)
- Tipo: fonte do sistema (SF Pro) na interface; números com algarismos tabulares pra alinhar preços; um título de viagem com serifa suave pra dar clima. (assumed)
- Ícones: um conjunto de linha só (Lucide), nada de emoji. (assumed)

## References
- Things 3 — pegar: respiro, sensação nativa de Mac, microanimações ao mover/concluir; evitar: a falta quase total de cor. (evitar = sugestão)
- Airbnb — pegar: foto do destino no topo da viagem, tons quentes, cantos arredondados; evitar: grade de fotos de marketplace. (evitar = sugestão)
- Flighty — pegar: trajeto FLN → GIG grande e claro, números alinhados, cara de painel de aeroporto bem feito; evitar: ser só escuro/pesado. (evitar = sugestão)
- Google Flights — pegar: gráfico de preço ao longo do tempo pra saber se é hora de comprar; evitar: tabelas densas e o azul do Google. (evitar = sugestão)

## Constraints
- macOS, janela redimensionável (mínimo ~900×600) e um painel compacto da barra de menu (~360 px de largura).
- Claro e escuro, seguindo o macOS automaticamente.
- Ícones Lucide (linha). Sem emoji em nenhum lugar da interface.
- Movimento: microanimações curtas (150–250 ms) em mudança de preço, abrir/fechar viagem, atualizar; respeitar "reduzir movimento" do macOS.
- Contraste WCAG AA nos dois temas; navegação por teclado (busca com ⌘K).
- Notificações nativas do macOS só quando um preço muda (subiu ou caiu) e um resumo diário.

## Decisions log
- 2026-12-14 — Viagens agrupam monitores; monitores avulsos existem fora de viagem — o Adriano quer planejar viagens inteiras (voo + hotel) e também acompanhar um cruzeiro solto.
- 2026-12-14 — Sem total somado por viagem por enquanto — com várias cotações lado a lado, somar não faz sentido; rever quando hotel entrar.
- 2026-12-14 — Notificar só quando o preço muda + resumo diário (9h) + botão Resumo (últimas 24h) — preço igual não merece interromper.
- 2026-12-14 — Claro e escuro seguindo o Mac — pedido do Adriano.
- 2026-12-14 — Sem emojis na interface, com microanimações — pedido do Adriano.
- 2026-12-14 — Telas v1 no canvas (https://claude.ai/artifact/LCCgg4QCev5dRSeQ8uB9pr): lista de monitores dentro da viagem com selo de variação; gráfico só no monitor aberto — mantém a tela principal calma.
- 2026-12-14 — Capa da viagem sem foto usa areia + pôr do sol + mar — resolve a falta de foto sem depender de API.
- 2026-12-14 — Erro de um monitor fica na linha dele, mostrando o último preço e quando tenta de novo; erro de uma fonte inteira (ex.: Costa) vai pro Resumo — regra do craft-states.
- 2026-12-14 — ⌘K cria monitor direto do texto ("floripa rio") e acha os que já existem — é o caminho rápido pedido pelo Adriano.
- 2026-12-14 — Novo monitor: "± dias" vira um select ao lado de "Datas fixas | Período" (o canvas juntava no campo Ida); mês do cruzeiro é um select dos próximos 18 meses — o WebKit do Tauri não tem input type=month.
- 2026-12-14 — Autocomplete mostra 4 lugares e, no mesmo nível de busca, os do Brasil antes — "rio" dá RIO, GIG, SDU, RBR como no canvas.
- 2026-12-14 — Capa da viagem: 6 capas prontas desenhadas com os tokens (praia, montanha, cidade, neve, mar, campo; sem a "bola"), a padrão escolhida pelo nome, ou uma foto escolhida pelo Adriano no Mac (copiada pra pasta do app, degradê escuro atrás do título) — sem API de imagens e sem depender de internet; substitui a capa areia + pôr do sol + mar.
- 2026-12-14 — Telegram dentro do app (mesmo banco): seção "Telegram" nos Ajustes com token (só os 4 últimos depois de salvo), estado da conexão, "Conversa: <nome> · trocar" e "Mandar avisos no Telegram"; o primeiro /start vira o dono; /novo cria avulso com saídas nos próximos 90 dias (6 a 8 dias) — o ⌘K não tem período padrão, e o worker reduz janela longa a quartas de 7 dias — decidido pelo Adriano: "opção 1 dentro do app agora e depois evoluímos para distribuir".
- 2026-12-14 — Roteiro do cruzeiro: "Ver roteiro" em cada saída abre, abaixo dela, resumo + mapinha SVG offline (costa Natural Earth 1:110m, mar = superfície com tinta do acento, terra = areia, rota tracejada pelo mar, embarque com anel, rótulos empurrados sem sobrepor) + dia a dia com datas; mapa em cima e lista embaixo, porque a coluna de opções não cabe os dois lado a lado (o canvas punha lado a lado). Dados vêm da própria página (Costa: resposta dos tiles; MSC: 1 requisição do "Ver Roteiro" por card); sem roteiro: "Roteiro indisponível para esta saída." — pedido do Adriano ("ver em algum tipo de mapinha").
- 2026-12-14 — Hospedagem (telas R3-Hosp no canvas): aba "Hospedagem" no Novo monitor (lugar em texto livre, datas fixas ou período + noites, adultos/crianças com idade/quartos em contadores, limite por noite, nota mínima, tipo), linha da viagem com "por noite" e o total embaixo, monitor com hotéis recolhidos (faixa entre os sites; abrir mostra site, preço por noite, total e Abrir) e 6 primeiros + "mostrar os outros"; ⌘K entende "hotel buenos aires". Nota na escala do Google (1 a 5: 3,5+, 4+, 4,5+), não 8+ como no canvas, porque é o que a fonte dá; o "quarto" de cada linha vira o site (Booking, Hoteis.com, site do hotel), porque a lista do Google não traz o tipo de quarto; avisa só queda/alta de hotel já visto (hotel novo ou que sumiu da lista não avisa) — a lista do Google muda a cada busca.
- 2026-12-14 — Hospedagem sem campo "Quartos" (o canvas tinha): o Google Hotels não tem esse campo, busca sempre 1 quarto pra todo mundo; mostrar "2 quartos" dava a entender um preço que a fonte não dá. Monitor antigo com quartos salvo continua igual. Avisos e selo da hospedagem são só do menor preço por noite (como a passagem), com o nome do hotel; hotel que mexe sem mudar o mínimo não avisa.
- 2026-12-14 — Mais cruzeiros: portos de embarque viram chips (Itajaí, Balneário Camboriú, São Francisco do Sul, Paranaguá, Santos, Rio de Janeiro; padrão Itajaí + BC) e cai o aviso "A Costa só sai de Itajaí" — cada linha só busca nos portos onde embarca e devolve vazio no resto. Costa mostra cabine por cabine (Interna, Vista para o mar, Varanda, Suíte, mesmos nomes da MSC; a suíte é a tarifa tudo incluído, a única que o site publica); cabine que some de uma saída que segue à venda não vira "esgotou" (a Costa não publica esgotado por cabine) e ao voltar não vira "opção nova" — isso cobre também a troca "A partir de" ↔ cabines da atualização. Corazul ficou de fora: cancelou a temporada 26/27 — pedido do Adriano ("o máximo de cruzeiros possível").
- 2026-12-15 — Opções de hoje do hotel ganham filtros: site (select), tipo, até R$/noite e cancelamento grátis, mais a ordem Mais barato | Melhor nota. Só mudam a tela, não a busca nem os avisos, e zeram ao sair do monitor. A faixa e as linhas mostram só os sites que passaram. Preço do Google menor que o de todos os sites vira a linha "Google Hotels" — pedido do Adriano.
- 2026-12-15 — Hospedagem ganha "Perto de (opcional)": a busca vira "hotéis perto de X, lugar" e o próprio Google devolve a distância em linha reta. Os km têm coluna própria (nome comprido não corta), com filtro e ordem "Mais perto". Lugar que o Google não acha vira erro no monitor, em vez de preço de hotel qualquer — pedido do Adriano (Farmasi Arena).
- 2026-12-15 — Total da viagem no topo: tudo que foi comprado + o mais barato de cada tipo (passagem, cruzeiro, hospedagem). Monitores do mesmo tipo são alternativas e não se somam; com um tipo só e nada comprado o painel some (repetiria a linha). É o total do grupo, não por pessoa. Aviso opcional pelo total em Editar viagem, só com todos os tipos com preço.
- 2026-12-15 — Marcar como comprado (menu do monitor): guarda o total pago e para de buscar. Na hospedagem dá pra escolher o hotel reservado e seguir de olho só nele (mesmas datas); avisa se ficar mais barato que o pago. Vem ligado quando há cancelamento grátis.
- 2026-12-17 — Hover no gráfico de preço: linha vertical no ponto mais perto do mouse e caixinha com dia (dia da semana), preço, quanto mudou desde o ponto anterior (verde/vermelho) e distância do limite. Setas ← → fazem o mesmo pelo teclado. A caixinha vira pro lado esquerdo na parte direita do gráfico.
- 2026-12-21 — Aeroporto de origem nos Ajustes (campo de lugar, igual ao "De"), logo abaixo do intervalo, com uma linha de ajuda. Sem origem, o ⌘K mostra "Monitorar voo para X" e o formulário abre com o "De" vazio, em vez de assumir Florianópolis.

## Open questions
- O nome "Viagens" é provisório.
- Horário do resumo diário: 9h (assumed).
