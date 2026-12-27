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

De 0 a 100, multiplicada pela participação (cantar em 35% da música já vale cheio):

- 50% afinação: notas consistentes entre si, mesmo que o vídeo esteja em outro tom
- 30% constância: notas sustentadas
- 20% por cantar

O YouTube não informa a melodia, então **a nota não verifica se você cantou a
música certa**. O som da TV captado pelo celular é descontado por um limite de
volume; o celular perto da boca ajuda muito.

Encerrar pelo celular antes de um minuto não gera nota. Quem é chamado tem 90
segundos para tocar em "Cantar".
