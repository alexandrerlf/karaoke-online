# Karaokê online — desenho

**Status:** aprovado em 2026-12-27.

## Intenção
Site aberto no navegador da TV que toca karaokê; os celulares dos convidados
entram por QR code e servem de microfone **apenas para pontuar**.
Uso presumido (proposta nossa, não corrigida): festas e encontros em casa.

## Experiência aprovada
1. **TV:** abre o site, mostra QR code e código da sala.
2. **Celular:** lê o QR, digita o nome, busca música (ou cola link) e põe na fila.
3. **Na vez:** a TV chama o nome, o celular vira microfone, o vídeo começa.
4. **Durante:** barra de pontuação ao vivo na TV. O som é analisado no próprio
   celular, que envia só pontos.
5. **Fim:** nota de 0 a 100 animada e ranking da noite.

## Regras
- Uma pessoa canta por vez. Sem cadastro nem senha.
- Quem canta pula a própria música; a TV pula qualquer uma.
- A voz nunca é gravada, enviada nem tocada na TV.
- Silêncio não dá pontos.
- A tela do celular orienta a segurá-lo perto da boca.

## Fora do escopo
Dueto, contas, histórico entre noites, voz nas caixas da TV, comparação com a
melodia original (o YouTube não a informa).

## Abordagens
**Origem das músicas** (escolha do usuário): vídeos do YouTube, pelo catálogo;
preterido: arquivos com melodia mapeada, mais precisos, mas exigem cadastro e
direitos de cada música.

**Construção** (escolha nossa):
- **Um servidor Node com WebSocket e salas em memória — escolhida.** Um só
  processo, testável localmente, sem contas externas. Exige hospedagem que
  mantenha o processo ligado; reiniciar apaga as salas.
- Site estático + serviço de tempo real (Supabase): hospedagem mais simples,
  mas depende de conta externa e deixa a TV como dona do estado.
- WebRTC direto celular–TV: menor atraso, desnecessário para enviar só pontos.

## Restrições
- Microfone exige HTTPS (ou localhost).
- Navegadores de TV são antigos: página da TV em JavaScript conservador, sem
  framework, utilizável com controle remoto (OK/Enter e setas).
- O navegador pode bloquear vídeo com som sem interação: a TV pede um "OK" inicial.
- Vídeos que não permitem incorporação: avisar e passar para o próximo.
- Busca exige `YOUTUBE_API_KEY` no servidor, com limite diário; sem chave ou
  sem cota, o celular orienta a colar o link.

## Nota
Afinação (proximidade dos semitons), constância (notas sustentadas) e
participação (tempo cantando). Não verifica a melodia da música.

## A cargo de quem constrói
Pesos da nota, visual, reconexão após queda, limites de sala e de fila.
