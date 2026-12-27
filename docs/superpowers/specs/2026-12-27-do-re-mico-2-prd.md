# PRD: Dó Ré Mico 2.0, de karaokê a jogo

Texto do dono do projeto. Base: branch `claude/exciting-volta-6jkcav`.

## Como trabalhar
- Este PRD já é o desenho aprovado: não refazer o brainstorming. Perguntar só se algo impedir o trabalho.
- Branch novo a partir da base. Sem merge no main sem pedido.
- Usar writing-plans, test-driven-development e verification-before-completion; frontend-design na fase 3.
- Uma fase por vez. Ao fim: testes, capturas da TV (1280x720) e do celular (390x844), resumo e esperar o ok.

## Objetivo
Quem canta bem ganha de quem engana, e a sala inteira sente que está num show.

## Não pode quebrar
- A voz nunca é gravada, enviada nem tocada na TV. Só saem contadores e números das notas.
- Nada cobre o player do YouTube. Efeitos durante a música ficam na faixa inferior.
- TV: JavaScript conservador, sem módulos, `?.`, `??` ou framework; uso por controle remoto.
- Uma instância Node, salas em memória, sem banco nem contas.
- Respeitar prefers-reduced-motion e as telas em pé.
- Os 25 testes atuais continuam passando. Se a regra da nota mudar um deles, explicar.

## Fase 1: nota justa (P0)
Problema medido em 60 s de voz sintética: zumbido numa nota só = 100; melodia afinada com vibrato de 50 cents = 47; notas aleatórias = 54.

Fórmula de partida, já testada em protótipo:
- Janela das últimas 7 notas (20 quadros/s), que zera no silêncio ou em salto acima de 1,5 semitom da mediana. Calcular só com 4 ou mais.
- Centro da nota = (máximo + mínimo) / 2 da janela, o que neutraliza o vibrato.
- Afinação = concentração dos centros em relação ao semitom / 0,7, máximo 1.
- Constância = quadros com centro variando menos de 0,35 semitom por 3 ou mais quadros / quadros com voz / 0,45, máximo 1.
- Variedade = (semitons distintos sustentados por 6 ou mais quadros no total - 1) / 4, entre 0 e 1.
- Participação = como hoje.
- Nota = 100 x participação x (0,1 + 0,9 x afinação x (0,65 + 0,35 x constância)) x (0,4 + 0,6 x variedade).

O celular envia também os semitons sustentados. O servidor valida os campos novos com o mesmo rigor dos atuais e continua dono da nota.

| Voz (teste automático) | Nota |
|---|---|
| Melodia afinada, sem vibrato | 90 ou mais |
| Melodia com vibrato de 30, 50 e 80 cents | 90 ou mais |
| Zumbido numa nota só | 45 ou menos |
| Notas aleatórias | 30 ou menos |
| Fala | 30 ou menos |
| Silêncio | 0 |

- Resultado mostra também a Variedade.
- Constantes juntas num só lugar, para calibrar com vozes reais. Amadores não podem cair todos abaixo de 30.
- README continua dizendo que a nota não confere a melodia da música.

## Fase 2: som e combo (P0)
Som na TV, liberado pelo botão "Abrir o palco":
- Entrada na sala, chamada do cantor, cortina, rufar na contagem da nota, aplauso conforme o resultado, reações da plateia.
- Durante a música, nenhum efeito sonoro: ele vazaria para o microfone e afetaria a nota.
- Sintetizar com Web Audio ou usar arquivos CC0, com origem e licença registradas. Até 1 MB no total.
- Botão de silenciar acessível pelo controle, com a escolha salva.

Frases e combo, calculados no servidor:
- Frase termina com 600 ms de silêncio ou 6 s de canto. Menos de 1 s de voz não conta.
- Avaliação: Perfeito, Muito bom, Bom ou Quase, conforme a afinação da frase.
- Perfeito e Muito bom somam 1 ao combo; Bom mantém; Quase zera. Pausa não quebra o combo.
- Combo não altera a nota. Mostrar o maior combo no resultado.
- Celular: vibração curta no Perfeito, onde houver suporte.

Aceite: testes de frase curta, pausa longa, quebra e reconexão; o combo aparece na TV até 1 s após o fim da frase.

## Fase 3: palco vivo (P1)
Manter o teatro, as cores e as fontes atuais. O complemento abaixo prevalece em caso de conflito.
- Corrigir a emenda vertical visível no centro da cortina fechada.
- Cortina com ondulação sutil e profundidade; silhuetas de plateia que reagem a reações e aplausos.
- Entrada do cantor com refletor e nome.
- Na faixa inferior: voz como rastro de luz, avaliação da frase e combo com brilho crescente.
- Resultado em sequência: suspense, nota, estrelas, detalhes, posição. Recorde da noite tem celebração própria.

Aceite: animar só transform e opacity, ou canvas leve; reduzir efeitos sozinho se cair abaixo de 30 fps; legível a 3 metros.

### Complemento da Fase 3: direção de arte
Conceito: teatro de veludo clássico, comandado por um mico cheio de pose. Elegante no cenário, engraçado no personagem.

1. **Mascote original.** Mico apresentador, silhueta simples e legível a 3 metros. 5 poses: convida, anuncia, torce, comemora, consola com humor. SVG em camadas: piscar, respirar e gesticular. Não imitar personagem existente. Mostrar 3 esboços antes de finalizar.
2. **Logo.** "Dó Ré Mico" desenhado, com o mico ou o rabo integrado às letras. Versões grande, pequena e ícone.
3. **Um cenário por momento.** Início: fachada com letreiro de lâmpadas. Espera: bastidor, com os convidados chegando. Chamada: escuro, um refletor e o nome. Música: vídeo limpo; o show fica na faixa inferior. Resultado: palco aberto, com plateia. 3 camadas (fundo, palco, plateia) com paralaxe leve.
4. **Luz e cor.** Refletor dourado de verdade, sem esverdear o veludo. Feixes, poeira no ar e brilho suave, pré-renderizados ou em canvas. Combo muda a luz da faixa: vinho, rosa, dourado, branco quente.
5. **Resultado por nível.** 0 a 39: mico consola, luz baixa, tom carinhoso. 40 a 74: aplausos e luz quente. 75 a 89: plateia de pé e confete. 90 ou mais: chuva dourada, letreiro aceso e mico em festa. Recorde da noite: selo próprio.
6. **Avatares e celular.** 12 avatares originais no mesmo traço, escolhidos na entrada; o nome continua visível. Preencher a tela inicial com próximas da fila, posição da pessoa e destaque da noite. Botão de cantar que reage ao toque e à voz.
7. **Movimento.** Toque: 100 a 200 ms. Troca de tela: 400 a 700 ms. Só os grandes momentos passam de 1 s. Um destaque por vez, sem tudo piscar junto. Sem flashes rápidos.

**Limites e aceite.** Arte da TV até 2 MB; SVG ou WebP com alternativa PNG para TVs antigas. Modo leve automático abaixo de 30 fps. Cada momento reconhecível por uma captura sem texto. Mostrar primeiro uma tela de chamada e uma de resultado prontas; só aplicar ao resto depois do ok.

## Fase 4: modos de festa (P1)
- Livre: como hoje.
- Duelo: duas pessoas, uma música cada, em sequência, com placar final.
- Times: dois times; vence a maior média, com número igual de músicas.
- Escolha do modo na TV pelo controle, sem apagar a fila.

Aceite: testes para desistência, ausência, empate e queda de conexão em cada modo.

## Fase 5: melodia mapeada (P2, só com ok)
Modo separado do YouTube, com música original, licenciada ou em domínio público: instrumental, letra sincronizada e MIDI da voz. Barras de notas na tela e nota pela melodia real, aceitando outra oitava, com ajuste de atraso do microfone. Antes de programar, apresentar um desenho curto.

## Fora do escopo
Contas, ranking permanente, gravação ou transmissão da voz, extrair áudio do YouTube, uso de músicas sem licença.

## Entrega final
README atualizado, testes passando e lista do que só dá para validar em TV e celular reais.
