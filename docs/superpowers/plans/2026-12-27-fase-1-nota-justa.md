# Fase 1: nota justa — plano de implementação

> **Para quem executa:** use superpowers:executing-plans, tarefa por tarefa, com teste antes do código.

**Goal:** quem canta afinado ganha de quem cantarola uma nota só, fala ou chuta notas.
**Architecture:** o celular agrupa os quadros em notas, neutraliza vibrato e ataque e envia só contadores. O servidor valida, acumula e calcula a nota. Nada muda no transporte nem na privacidade.
**Tech Stack:** o atual (Node, `ws`, JavaScript puro, `node:test`). Nenhuma dependência nova.
**Spec:** `docs/superpowers/specs/2026-12-27-do-re-mico-2-prd.md`, Fase 1.

## Fórmula

Partida: a do PRD. Ajustes propostos, medidos com 200 vozes simuladas por linha
(mediana e faixa onde caem 95% das vozes; simulação no nível das notas, 60 s):

| Voz | Meta | Fórmula do PRD | Proposta |
|---|---|---|---|
| Melodia, sem vibrato ou com 30, 50 e 80 cents | ≥ 90 | 100 | 100 |
| Melodia rápida (0,3 s por nota) | — | **27** | 100 |
| Zumbido numa nota só | ≤ 45 | 40 | 40 |
| Notas aleatórias (0,4 a 1 s) | ≤ 30 | 19 a 24, **até 40** | 10 a 11, até 30 |
| Fala | ≤ 30 | 6, até 9 | 10, até 14 |
| Amador, erro de 15 cents e notas escorregadas | > 30 | **31 (26–34)** | 91 (78–100) |
| Amador, erro de 20 cents | > 30 | **24 (19–29)** | 63 (45–79) |
| Amador, erro de 25 cents | > 30 | **19 (13–26)** | 39 (20–58) |

Os três ajustes:
1. **Ataque ignorado:** se a nota dura 6 quadros ou mais, os 3 primeiros não contam na afinação. A escorregada inicial distorcia o centro (máximo + mínimo) / 2.
2. **Janela mínima de 3 quadros e estabilidade em 2** (eram 4 e 3): notas de 0,2 s passam a valer.
3. **Piso de 0,1 na concentração:** (concentração - 0,1) / 0,6 no lugar de concentração / 0,7. Poucas notas ao acaso já concentram perto de 0,1.

**Limites conhecidos**
- Quem erra 29 cents em média é estatisticamente igual a notas aleatórias: sem a melodia de referência, nenhuma fórmula separa os dois.
- Notas de 0,25 s totalmente ligadas, a música inteira, ficam perto de 10.
- A nota começa mais baixa ao vivo e sobe conforme aparecem semitons novos.

## Global Constraints
- A voz não é gravada nem enviada; saem só contadores e semitons.
- `public/tv.*`: sem módulos, `?.`, `??` ou framework.
- Todas as constantes da nota no objeto `TUNING` de `public/scoring.js`.
- O README continua dizendo que a nota não confere a melodia da música.

## Review Focus
1. Nota que atravessa dois lotes: não perde nem conta quadros em dobro.
2. Reconexão ou recarga no meio: os semitons já acumulados continuam.
3. `notes` malicioso (chave fora da faixa, `__proto__`, lista, milhares de chaves, soma acima de `steady`): lote recusado inteiro.
4. Só um trecho curto cantado: variedade não infla a nota.
5. Resultado sem voz: quatro zeros, sem `NaN`.

## Tasks

### 1. Rastreador de notas no celular
**Files:** `public/scoring.js`, `test/scoring.test.js`, criar `test/voices.js` (sintetizador compartilhado, semente fixa)
**Produces:** `Batch = {frames, voiced, tuned, cx, cy, steady, notes}`; `notes` é `{[semitom MIDI]: quadros sustentados}`; `VoiceMeter.push/take` com as assinaturas atuais; `emptyBatch()`.
- [ ] Testes que falham: vibrato de 50 cents concentra ≥ 0,7; escorregada de 1,2 semitom não reduz `hypot(cx,cy)/tuned` abaixo de 0,9; salto de 2 semitons abre nota nova; silêncio zera a janela; somar lotes de 10 em 10 quadros dá o mesmo total que um lote só (diferença ≤ 6 quadros, os pendentes do fim).
- [ ] Implementar: janela de 7; zera no silêncio ou em salto acima de 1,5 semitom da mediana; contribuições dos primeiros 5 quadros ficam pendentes e são descartadas quando a nota chega ao 6º quadro, ou somadas se ela acabar antes.
- [ ] Rodar e commitar.

### 2. Cálculo e aceite
**Files:** `public/scoring.js`, criar `test/scoring-accept.test.js` e `test/scoring-cheats.test.js` (dois arquivos para rodarem em paralelo)
**Produces:** `TUNING`; `computeScore(batch, elapsedSec): number`; `scoreParts(batch, elapsedSec): {tune, steadiness, variety, participation}` (0 a 100)
- [ ] Testes com áudio sintético de 60 s, passando pelo detector de tom: as seis linhas do aceite do PRD, com 5 sementes fixas para aleatórias e fala; melodia rápida ≥ 90; amador de 15 cents ≥ 70 e de 20 cents ≥ 40; Review Focus 4 e 5.
- [ ] Implementar `100 x participação x (0,1 + 0,9 x afinação x (0,65 + 0,35 x constância)) x (0,4 + 0,6 x variedade)`.
- [ ] Rodar e commitar.

### 3. Validação no servidor
**Files:** `src/room.js`, `test/room.test.js`, `test/server.test.js`
- [ ] Testes que falham: Review Focus 1, 2 e 3; a nota sai dos totais acumulados.
- [ ] Regras: inteiros, exceto `cx` e `cy`; `tuned <= voiced + 6`; `steady <= voiced + 1`; `hypot(cx,cy) <= tuned + 0,01`; `notes` é objeto simples com até 20 chaves inteiras de 37 a 84, valores inteiros positivos e soma `<= steady`. Qualquer falha recusa o lote.
- [ ] `quality` ao vivo = `hypot(cx,cy) / tuned x voiced / frames`, limitada a 1.
- [ ] Rodar e commitar.

### 4. Variedade no resultado
**Files:** `public/tv.js`, `public/tv.css`, `public/phone.html`, `public/phone.js`, `public/phone.css`, `README.md`
- [ ] Mostrar "Variedade" (no celular: "passear por notas diferentes") na TV e no celular; caber em 1280x720, 390x844, 360x640 e 540x720.
- [ ] README: fórmula nova, limites e onde calibrar.
- [ ] Fluxo completo no navegador e capturas da TV (1280x720) e do celular (390x844).

## Testes atuais que mudam
Dos 25, 22 ficam como estão. Três mudam porque a regra ou o formato do lote mudou:
- `do pedido ao ranking...`: o lote de exemplo ganha os campos novos e o detalhe passa a ter `variety`.
- `contadores absurdos são recusados`: usa o mesmo lote de exemplo e ganha os casos de `notes`.
- `o detalhe explica a nota`: os valores esperados seguem a fórmula nova.

## Só dá para validar com gente de verdade
Se amadores reais ficam acima de 30; se o som da TV vaza; se `TUNING` precisa de ajuste. Pedido: 3 a 5 pessoas, uma música inteira cada, com foto do resultado.
