# Karaokê online — plano de implementação

**Goal:** TV toca karaokê do YouTube; celulares entram por QR code e pontuam pelo microfone.
**Architecture:** um processo Node serve as páginas e um WebSocket. O servidor é dono do estado (salas em memória). O celular analisa o som e envia só contadores; o servidor acumula e calcula a nota.
**Tech Stack:** Node >= 20, `ws`, `qrcode`, JavaScript puro, `node:test`, Playwright para o fluxo completo.
**Spec:** docs/superpowers/specs/2026-12-27-karaoke-online-design.md

## Global Constraints
- `public/tv.*` sem módulos, `?.`, `??`, nem `gap` em flexbox (TVs antigas).
- Texto de usuário e títulos só entram na página via `textContent`.
- Nenhum áudio sai do celular.

## Review Focus
1. Celular cai no meio da música: volta com o mesmo token e a pontuação continua.
2. TV recarrega: recupera a mesma sala e fila.
3. Cantor sumiu: a chamada expira em 90 s e a fila anda.
4. Mensagem atrasada da TV sobre música já pulada: ignorada.
5. Mensagem malformada ou contadores absurdos: não derrubam o servidor nem inflam a nota.

## Tasks
### 1. Pontuação — `public/scoring.js`, `test/scoring.test.js`
- `detectPitch(Float32Array, sampleRate): number|null` (YIN, 70–1000 Hz)
- `class VoiceMeter { push(buf, sampleRate): {level, voiced}; take(): Batch }`
- `Batch = {frames, voiced, steady, cx, cy}`; `cx, cy` somam o desvio de cada quadro em relação ao semitom como vetor, o que torna a nota independente da afinação do vídeo
- `computeScore(Batch, elapsedSec): 0..100`
- Testes: seno detectado; silêncio = 0; canto afinado > fala deslizante; poucos segundos cantados não dão nota alta.

### 2. Sala — `src/room.js`, `test/room.test.js`
- Fases `idle → calling → playing → result → próxima`; `tick(now)` aplica prazos (chamada 90 s, resultado 12 s)
- `join, add, remove, ready, skip, tvSkip, tvStarted, tvEnded, tvFailed, addBatch, publicState`
- Testes: fluxo feliz, permissões, Review Focus 1, 3, 4, 5.

### 3. YouTube — `src/youtube.js`, `test/youtube.test.js`
- `parseVideoId(text): string|null`, `searchVideos(q, {key, fetch})`, `lookupVideo(id, {fetch})`

### 4. Servidor — `src/server.js`, `test/server.test.js`
- `createApp({youtubeKey, publicUrl, fetch}): http.Server`; rotas `/`, `/s/:code`, `/qr/:code.svg`, `/api/search`, `/api/video`, `/healthz`; WebSocket `/ws`
- Testes: Review Focus 2 e 5 pela rede.

### 5. Telas — `public/tv.*`, `public/phone.*`
### 6. Fluxo completo no Chromium (YouTube simulado, microfone falso), Dockerfile, README
