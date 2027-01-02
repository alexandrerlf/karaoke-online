# Dó Ré Mico, karaokê online

A TV abre o site e toca vídeos de karaokê do YouTube. Os convidados leem o QR
code com o celular, põem músicas na fila e cantam nele: o celular é o microfone
que dá a nota. A voz é analisada no próprio aparelho e nunca é gravada, enviada
nem tocada na TV. Quem está na plateia manda reações pelo celular.

## Rodar

Precisa do Node 20 ou mais novo.

```
npm install
npm start      # http://localhost:3000
npm test
```

| Variável | Para quê |
|---|---|
| `YOUTUBE_API_KEY` | Liga a busca por nome (YouTube Data API v3, com cota diária). Sem ela, dá para colar o link do vídeo. |
| `PUBLIC_URL` | Endereço usado no QR code, ex.: `https://karaoke.exemplo.com`. Se vazio, usa o endereço aberto na TV. |
| `PORT` | Porta do servidor. Padrão: 3000. |

## Publicar

O navegador do celular só libera o microfone em **https**, então abrir pelo IP
da rede local não basta. Use uma hospedagem que mantenha um processo Node ligado
e aceite WebSocket (Render, Railway, Fly.io etc.); há um `Dockerfile`. Rode
**uma única instância**: as salas ficam na memória e somem se o servidor reiniciar.

Em hospedagens que desligam o servidor sem uso (como o plano gratuito do Render),
a TV aberta faz uma visita a cada 5 minutos para mantê-lo ligado. Com a TV
fechada, ele pode desligar e as salas se perdem.

## Como funciona a nota

O celular mede o tom da voz 20 vezes por segundo, agrupa em notas e envia só
contadores. O servidor calcula quatro partes, mostradas no resultado:

- **Afinação:** até metade vem de sustentar notas firmes (o que a fala não faz) e o resto de acertá-las em cheio, e não "entre" uma e outra, mesmo que o vídeo esteja em outro tom. É medida em trechos de 5 s de canto, para quem muda de tom aos poucos não perder a nota. Vibrato e a escorregada no começo da nota não atrapalham.
- **Constância:** quanto da voz são notas sustentadas.
- **Variedade:** quantas notas diferentes apareceram; cinco já valem o máximo. Cantarolar uma nota só fica perto de 40.
- **Participação:** quanto dos trechos cantáveis foi cantado; 35% já vale o máximo. Silêncio além de 2 s (solo, introdução) não conta, mas é preciso cantar ao menos 15% da música inteira para a parte valer cheia.

`100 x participação x (0,1 + 0,9 x afinação x (0,65 + 0,35 x constância)) x (0,4 + 0,6 x variedade)`

O YouTube não informa a melodia, então **a nota não verifica se você cantou a
música certa**. Por isso também não há como separar quem desafina muito (cerca
de 30 cents por nota ou mais) de quem canta notas firmes ao acaso: os dois ficam
perto de 60. Músicas com sílabas muito rápidas saem com nota mais baixa. O som da TV captado pelo
celular é reduzido por um filtro (200 a 1500 Hz) e por um limite de volume; o celular
perto da boca ajuda muito. A linha "Escuta do celular", no resultado, mostra quanto
ele ouviu de voz, de notas firmes e de som de fundo.

No celular, tocar em alguém no ranking abre esse mesmo detalhe daquela música.

Durante a música, cada frase (até 600 ms de silêncio ou 6 s de canto) recebe
Perfeito, Muito bom, Bom ou Quase, conforme a afinação. Perfeito e Muito bom
somam no combo, Bom mantém e Quase zera. O combo não muda a nota.

Para calibrar, mude só `TUNING`, em `public/scoring.js`, e rode `npm test`: os
testes cantam com vozes sintéticas (afinada, com vibrato, amadora, zumbido, fala,
notas aleatórias e silêncio).

Encerrar pelo celular antes de um minuto não gera nota. Quem é chamado tem 90
segundos para tocar em "Cantar".

## Modos de festa

O botão "Modo", na TV, troca entre os três sem apagar a fila (setas e OK no
controle; Voltar fecha). As regras ficam em `src/modes.js`.

- **Livre:** cada pessoa canta na ordem da fila.
- **Duelo:** duas pessoas, uma música cada; a maior nota vence. Quem não aparece ou desiste perde por W.O.
- **Times:** Dó contra Ré, três músicas para cada lado; a maior média vence. Quem entra vai para o time menor e pode trocar pelo celular entre as partidas. Ausência não gasta a vez do time; desistir com a música tocando vale zero.

Empate continua empate. Vídeo que não abre não prejudica ninguém: a vez continua
sendo da mesma pessoa ou do mesmo time. Em partida, pular pela TV depois de um
minuto de música conta a nota. Mudar de modo encerra a partida atual.

## Sons da TV

Os efeitos são sintetizados com Web Audio em `public/tv-sound.js`; não há
arquivos de som nem licenças de terceiros. Durante a música nenhum efeito toca,
porque vazaria para o microfone. "Silenciar" fica salvo no navegador da TV.

## Arte da TV

`public/art` tem as poses do mico (WebP, com PNG para TVs antigas), os cenários, a
cortina, a plateia, os 12 avatares e o ícone. Tudo é gerado por `python3 scripts/arte.py` a partir das imagens
originais em `docs/superpowers/arte`, criadas com IA para este projeto.
