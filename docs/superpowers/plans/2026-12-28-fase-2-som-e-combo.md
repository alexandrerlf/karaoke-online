# Fase 2: som e combo — plano

**Goal:** a sala ouve o show entre as músicas, e quem canta vê cada frase avaliada na hora.
**Spec:** `docs/superpowers/specs/2026-12-27-do-re-mico-2-prd.md`, Fase 2.

## Decisões
- **Frases:** o lote ganha dois contadores, `lead` e `tail` (quadros de silêncio no começo e no fim). Um lote tem até 10 quadros, menos que os 12 que encerram uma frase, então nunca mistura duas. O celular envia o lote na hora em que completa 600 ms de silêncio.
- **Avaliação:** concentração da afinação na frase. Cortes medidos com vozes sintéticas: 0,88 Perfeito, 0,70 Muito bom, 0,45 Bom, abaixo disso Quase. Ficam em `TUNING`.
- **6 s de canto:** contados desde a primeira nota da frase, incluindo respiros curtos; corte no fim do lote (até 0,5 s depois).
- **Queda de conexão acima de 2 s:** vale como pausa; encerra a frase aberta e mantém o combo.
- **Som:** tudo sintetizado com Web Audio em `public/tv-sound.js`. Nenhum arquivo, nenhuma licença de terceiros.
- **Cortina:** soa ao abrir o palco, antes de o vídeo tocar, e ao fechar. Quando a música começa, qualquer efeito é cortado.
- **Silenciar:** botão em todas as telas, menos durante a música, quando não há efeitos.

## Tasks
- [x] `public/scoring.js`: `lead`, `tail`, constantes de frase. Testes em `test/scoring.test.js`.
- [x] `src/phrases.js`: `PhraseTracker.add(batch, gapMs) -> avaliação | null`, `finish()`, `combo`, `best`. Testes: frase curta, pausa longa, 6 s, quebra, Bom mantém, nota que termina no lote seguinte, reconexão.
- [x] `src/room.js`, `src/server.js`: validação dos campos; `live` leva `combo` e `phrase`; estado leva `combo` e `bestCombo`.
- [x] `public/tv-sound.js`: `unlock`, `play`, `setLive`, `toggle`. Teste com áudio falso: nada toca durante a música nem no mudo.
- [x] TV e celular: avaliação, combo, maior combo no resultado, vibração no Perfeito, botão de som pelo controle.
- [x] README e capturas.
