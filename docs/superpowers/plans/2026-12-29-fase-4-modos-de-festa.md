# Fase 4: modos de festa — plano

**Goal:** a sala escolhe na TV entre Livre, Duelo e Times, sem perder a fila.
**Spec:** `docs/superpowers/specs/2026-12-27-do-re-mico-2-prd.md`, Fase 4.

## Decisões
- **Onde mora a regra:** `src/modes.js`, sem relógio nem rede. A sala cuida de fases e prazos.
- **Duelo:** começa quando há músicas de duas pessoas na fila; joga a primeira música de cada uma. Ausência ou desistência vale W.O.; a outra pessoa canta mesmo assim. Duas ausências: sem vencedor.
- **Times:** Dó e Ré, 3 músicas para cada. Quem entra vai para o time menor e pode trocar pelo celular entre partidas. Canta o time com menos músicas; se ele não tem ninguém na fila, o outro adianta, até o limite. Ausência não gasta a vez do time; desistir depois que a música começou vale zero.
- **Vídeo que não toca** (erro ou pulado antes de começar): a vez continua sendo da pessoa ou do time. No duelo há 90 s para escolher outra música.
- **Pular pela TV:** em partida, depois de um minuto de música a nota vale. No modo Livre, como hoje.
- **Empate:** continua empate; não há desempate por critério escondido.
- **Queda de conexão:** a partida fica no servidor. Quem volta com o token mantém vez, time e placar.
- **Trocar de modo:** encerra a partida; quem está no palco continua; a fila fica.
- **Ordem da fila:** o servidor envia a ordem em que as músicas vão tocar (`planned` = quantas já têm par ou vez).

## Tasks
- [x] `src/modes.js`: `Match`, `startMatch`, `plan`. Testes em `test/modes.test.js`.
- [x] `src/room.js`, `src/server.js`: `setMode`, `switchTeam`, fase `final`. Testes de desistência, ausência, empate e queda em cada modo.
- [x] TV: botão e painel de modo pelo controle, chamada, faixa, resultado e placar final.
- [x] Celular: modo, time, troca de time, espera por par e placar final.
- [x] README e capturas.
