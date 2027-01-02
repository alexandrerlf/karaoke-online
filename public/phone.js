import { FRAMES_PER_SEC, TUNING, VoiceMeter } from '/scoring.js';

const $ = (id) => document.getElementById(id);
const pathCode = location.pathname.match(/^\/s\/([a-z]{4})$/i)?.[1].toUpperCase();
let code = pathCode ?? '';
let ws = null;
let me = null;
let state = null;
let wanted = false; // a pessoa já pediu para entrar
let retry = null;
let mic = null;
let micBusy = false;
let pendingAdd = null;
let canSearch = false;
let seenResult = null; // resultado que a pessoa já fechou
let review = null; // nota do ranking aberta, pelo id
let rankScroll = 0;

const FACES = ['laranja', 'rosa', 'azul', 'amarelo', 'verde-água', 'roxo', 'branco', 'vermelho', 'verde', 'cinza', 'laranja de paletó azul', 'marrom'];
const STAR = 'M12 2l3 6.6 7 .8-5.2 4.9 1.4 7.1L12 17.9 5.8 21.4l1.4-7.1L2 9.4l7-.8z';
const IDEAS = ['Evidências', 'Garçom', 'Boate Azul', 'Anna Júlia', 'Como nossos pais', 'Tempo perdido', 'I Will Survive', 'Bohemian Rhapsody'];

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* navegação privada */ } },
};
const send = (msg) => {
  if (ws?.readyState !== 1) return false;
  ws.send(JSON.stringify(msg));
  return true;
};

let noticeTimer;
function notice(text, sticky = false) {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  $('notice').hidden = !text;
  if (text && !sticky) noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6000);
}

let toastTimer;
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

function el(tag, cls, text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
function avatar(id) {
  const img = el('img', 'avatar');
  img.alt = '';
  img.src = `/art/rosto-${id}.jpg`;
  return img;
}
/** Poses do mico: WebP e, em navegador antigo, PNG. */
function pose(img, name) {
  if (img.dataset.id === name) return;
  img.dataset.id = name;
  img.onerror = () => { img.onerror = null; img.src = `/art/mico-${name}.png`; };
  img.src = `/art/mico-${name}.webp`;
}
function art(img, videoId) {
  if (img.dataset.id === videoId) return img;
  img.dataset.id = videoId;
  img.hidden = false;
  img.onerror = () => { img.hidden = true; };
  img.src = `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
  return img;
}

/* Conexão */
function connect() {
  clearTimeout(retry);
  const socket = new WebSocket(`${location.protocol.replace('http', 'ws')}//${location.host}/ws`);
  ws = socket;
  socket.onopen = () => send({ t: 'join', code, name: $('name').value, avatar: chosenFace(), token: store.get(`karaoke-${code}`) ?? undefined });
  socket.onmessage = (e) => onMessage(JSON.parse(e.data));
  socket.onclose = () => {
    if (ws !== socket || !wanted) return;
    notice('Sem conexão. Tentando de novo…', true);
    settleAdd(false);
    retry = setTimeout(connect, 1500);
  };
}

function leave(message) {
  wanted = false;
  me = state = null;
  ws?.close();
  code = '';
  $('codeField').hidden = false;
  $('code').disabled = false;
  $('code').value = '';
  render();
  notice(message, true);
}

function onMessage(msg) {
  if (msg.t === 'joined') {
    me = msg;
    canSearch = msg.search;
    store.set(`karaoke-${code}`, msg.token);
    store.set('karaoke-name', msg.name);
    store.set('karaoke-face', msg.avatar);
    if (location.pathname !== `/s/${code}`) history.replaceState(null, '', `/s/${code}`);
    notice('');
  } else if (msg.t === 'state') {
    state = msg.state;
    render();
    if (justAdded) {
      justAdded = false;
      const place = state.queue.findLastIndex?.((i) => i.singerId === me.id) ?? -1;
      if (place >= 0) toast(place >= state.planned ? `Na fila! ${pairing()}` : place ? `Na fila! ${place + 1} músicas antes da sua.` : 'Na fila! A sua é a próxima.');
    }
  } else if (msg.t === 'live') {
    showScore(msg.score);
    if (state?.current?.singerId === me?.id) showPhrase(msg.phrase, msg.combo);
  } else if (msg.t === 'added') {
    settleAdd(true);
    justAdded = true;
  } else if (msg.t === 'gone') {
    leave('Essa sala não existe mais. Digite o código que está na TV.');
  } else if (msg.t === 'error') {
    settleAdd(false);
    notice(msg.message);
    if (!me) {
      wanted = false;
      ws.close();
    }
  }
}

let justAdded = false;

/* Telas */
function showScore(score) {
  $('live').textContent = score;
  $('ring').style.strokeDasharray = `${score} 100`;
}

const RATINGS = { perfect: 'Perfeito!', great: 'Muito bom!', good: 'Bom!', almost: 'Quase!' };
let phraseTimer = null;
/** Avaliação da frase que acabou; vibra só no Perfeito, onde houver suporte. */
function showPhrase(rating, combo) {
  if (!rating) return;
  clearTimeout(phraseTimer);
  $('verdict').textContent = RATINGS[rating] + (combo > 1 ? ` Combo ${combo}` : '');
  phraseTimer = setTimeout(() => { $('verdict').textContent = ''; }, 2500);
  if (rating === 'perfect') navigator.vibrate?.(40);
}

function render() {
  const mine = me && state?.current?.singerId === me.id;
  const phase = state?.phase;
  const onStage = mine && (['calling', 'playing'].includes(phase) || (phase === 'result' && seenResult !== state.current.id));
  if (onStage) review = null; // a vez de cantar e a própria nota vêm antes
  const past = state?.ranking.find((r) => r.id === review);
  const screen = !me || !state ? 'join'
    : mine && phase === 'calling' ? 'turn'
    : mine && phase === 'playing' ? 'singing'
    : onStage || past ? 'result' : 'home';
  if ($(screen).hidden && screen === 'turn') navigator.vibrate?.([200, 100, 200]);
  for (const id of ['join', 'home', 'turn', 'singing', 'result']) $(id).hidden = id !== screen;
  if (screen !== 'singing' && screen !== 'turn') stopMic();
  if (screen === 'join') return;

  const cur = state.current;
  if (screen === 'turn') {
    resetHeard();
    $('turnTitle').textContent = cur.title;
    art($('turnArt'), cur.videoId);
  }
  if (screen === 'singing') {
    $('singTitle').textContent = cur.title;
    showScore(state.score);
    $('micOn').hidden = Boolean(mic);
    $('hint').textContent = !mic ? 'O microfone está desligado.'
      : state.started ? 'Cante perto do celular!' : 'Olhe para a TV: a música já vai começar.';
  }
  if (screen === 'result') renderResult(past);
  if (screen === 'home') renderHome(cur);
}

/** Botão invisível sobre a linha do ranking: toca em qualquer ponto e abre a nota. */
function openButton(entry) {
  const button = el('button', 'open');
  button.type = 'button';
  button.setAttribute('aria-label', `Ver a nota de ${entry.singer}: ${entry.score} em ${entry.title}`);
  button.onclick = () => {
    review = entry.id;
    rankScroll = scrollY;
    history.pushState({ review }, ''); // o Voltar do celular fecha a nota, sem sair da sala
    render();
    scrollTo(0, 0);
    $('again').focus({ preventScroll: true });
  };
  return button;
}
function closeReview() {
  if (!review) return;
  const index = state?.ranking.findIndex((r) => r.id === review) ?? -1;
  review = null;
  render();
  scrollTo(0, rankScroll);
  $('ranking').querySelectorAll('.open')[index]?.focus({ preventScroll: true });
}
addEventListener('popstate', closeReview);

/** A tela da nota: a que acabou de sair ou, com past, a de alguém do ranking. */
function renderResult(past) {
  const result = past ?? state;
  $('finalWho').textContent = past ? `Nota de ${past.singer}` : 'Sua nota';
  $('finalSong').hidden = !past;
  $('finalSong').textContent = past?.title ?? '';
  $('again').textContent = past ? 'Voltar ao ranking' : 'Escolher outra música';
  $('final').textContent = result.score;
  pose($('finalMico'), result.score >= 75 ? 'comemora' : result.score >= 40 ? 'anuncia' : 'consola');
  $('bestCombo').textContent = `Maior combo: ${result.bestCombo}`;
  $('bestCombo').hidden = result.bestCombo < 2;
  $('parts').hidden = !result.parts;
  for (const [id, key] of [['partTune', 'tune'], ['partSteady', 'steadiness'], ['partVariety', 'variety'], ['partVoice', 'participation']]) {
    const value = result.parts?.[key] ?? 0;
    $(id).textContent = value;
    $(id).parentElement.style.setProperty('--n', `${value}%`);
  }
  $('finalStars').innerHTML = Array.from({ length: 5 }, (_, i) =>
    `<svg viewBox="0 0 24 24" class="${result.score >= i * 20 + 10 ? 'on' : ''}"><path d="${STAR}"/></svg>`).join('');
  const percent = (part, all) => `${Math.round((100 * part) / (all || 1))}%`;
  $('heard').hidden = Boolean(past) || !heard.frames;
  $('heard').textContent = `Escuta do celular: voz ${percent(heard.voiced, heard.frames)}, `
    + `notas firmes ${percent(heard.steady, heard.voiced)}, som de fundo ${percent(heard.background, heard.frames)}`;
}

function row({ videoId, title, detail, tag, lead, tail }) {
  const li = el('li', 'row');
  const text = el('div', '');
  if (tag) text.append(el('span', 'tag', tag));
  text.append(el('b', '', title), el('small', '', detail));
  li.append(...(lead ?? []), ...(videoId ? [art(new Image(), videoId)] : []), text, ...(tail ?? []));
  return li;
}
function rowButton(label, title, cls, onClick) {
  const button = el('button', cls, label);
  button.type = 'button';
  button.setAttribute('aria-label', `${label}: ${title}`);
  button.onclick = () => onClick(button);
  return button;
}

function renderHome(cur) {
  $('nowArt').hidden = !cur;
  if (cur) art($('nowArt'), cur.videoId);
  $('nowWho').textContent = cur
    ? `${cur.singer} ${state.phase === 'calling' ? 'vai cantar' : state.phase === 'result' ? `tirou ${state.score} em` : 'está no palco com'}`
    : state.phase === 'final' ? 'Placar final' : 'O palco está livre';
  $('nowTitle').textContent = cur?.title ?? (state.match?.headline || state.waiting || 'Escolha uma música e comece a noite');
  $('cheer').hidden = !cur && state.phase !== 'final';
  pose($('fan'), state.phase === 'final' ? 'comemora' : cur ? 'torce' : 'convida');
  renderParty();
  renderTonight();

  $('badge').hidden = !state.queue.length;
  $('badge').textContent = state.queue.length;
  $('queue').replaceChildren(...state.queue.map((item) => {
    const own = item.singerId === me.id;
    return row({
      title: item.title,
      lead: [avatar(item.avatar)],
      detail: own ? 'Você' : item.singer,
      tail: own ? [rowButton('Tirar', item.title, 'soft', () => send({ t: 'remove', itemId: item.id }))] : [],
    });
  }));
  if (!state.queue.length) $('queue').append(el('li', 'empty', 'Ninguém esperando. A próxima música entra direto.'));
  $('ranking').replaceChildren(...state.ranking.map((r, i) => row({
    title: r.singer,
    detail: r.title,
    lead: [el('span', 'pos display', String(i + 1)), avatar(r.avatar)],
    tail: [el('span', 'pts display', String(r.score)), openButton(r)],
  })));
  if (!state.ranking.length) $('ranking').append(el('li', 'empty', 'As notas aparecem aqui depois da primeira música.'));
}

const TEAMS = ['Dó', 'Ré'];
const points = (n) => (n === null ? '–' : String(n).replace('.', ','));
/** Por que a música da pessoa ainda não tem vez certa. */
const pairing = () => (state.mode === 'duel' ? 'Falta alguém para duelar com você.' : 'Falta música do outro time.');

/** Duelo ou times: de que lado a pessoa está e o placar até agora. */
function renderParty() {
  const { mode, match } = state;
  $('party').hidden = mode === 'free';
  if (mode === 'free') return;
  const team = state.members.find((m) => m.id === me.id)?.team ?? 0;
  $('partyName').textContent = mode === 'teams' ? `Você é do Time ${TEAMS[team]}`
    : match ? `${match.sides[0].name} x ${match.sides[1].name}` : 'Noite de duelos';
  const [a, b] = match?.sides ?? [];
  $('partyScore').textContent = !match ? (mode === 'duel' ? 'Uma música cada. A maior nota vence.' : 'Três músicas para cada time. A maior média vence.')
    : mode === 'teams' ? `Média: Dó ${points(a.average)}, Ré ${points(b.average)}`
    : [a, b].map((s) => `${s.name}: ${!s.scores.length ? 'vai cantar' : s.scores[0] === null ? 'W.O.' : s.scores[0]}`).join(', ');
  $('switchTeam').hidden = mode !== 'teams' || Boolean(match);
  $('switchTeam').textContent = `Mudar para o Time ${TEAMS[1 - team]}`;
}

/** A noite num relance: a vez da pessoa, o destaque, quem vem depois e quem está na sala. */
function renderTonight() {
  const place = state.queue.findIndex((i) => i.singerId === me.id);
  $('myTurn').hidden = place < 0;
  if (place >= 0) {
    $('myPlace').textContent = place >= state.planned ? pairing() : place === 0 ? 'Você é a próxima pessoa' : place === 1 ? 'Falta 1 música para a sua vez' : `Faltam ${place} músicas para a sua vez`;
    $('mySong').textContent = state.queue[place].title;
  }
  const best = state.ranking[0];
  $('starBox').hidden = !best;
  $('star').replaceChildren(...(best ? [row({ title: best.singer, detail: best.title, lead: [avatar(best.avatar)], tail: [el('span', 'pts display', String(best.score))] })] : []));
  const next = state.queue.slice(0, 3);
  $('nextBox').hidden = !next.length;
  $('next').replaceChildren(...next.map((i) => row({ title: i.singerId === me.id ? 'Você' : i.singer, detail: i.title, lead: [avatar(i.avatar)] })));
  $('people').replaceChildren(...state.members.slice(-12).reverse().map((m) => {
    const li = el('li', '');
    li.append(avatar(m.avatar), el('span', '', m.name));
    if (state.mode === 'teams') li.append(el('small', `team${m.team}`, TEAMS[m.team]));
    return li;
  }));
}
/** Resultados e ajuda da busca tomam o lugar do resumo da noite. */
function showTonight(on) { $('tonight').hidden = !on; }

for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => {
    for (const b of document.querySelectorAll('nav button')) {
      const on = b === button;
      $(b.dataset.tab).hidden = !on;
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    scrollTo(0, 0);
  };
}
for (const button of document.querySelectorAll('#cheer button')) {
  button.onclick = () => {
    send({ t: 'react', emoji: button.textContent });
    navigator.vibrate?.(15);
    $('fan').classList.remove('hop');
    void $('fan').offsetWidth; // recomeça o pulo
    $('fan').classList.add('hop');
  };
}

/* Busca */
function settleAdd(ok) {
  if (!pendingAdd) return;
  pendingAdd.disabled = ok;
  pendingAdd.textContent = ok ? 'Na fila' : 'Cantar';
  pendingAdd = null;
}

let searchId = 0;
$('searchForm').onsubmit = async (e) => {
  e.preventDefault();
  const id = ++searchId;
  const q = $('q').value.trim();
  $('q').blur();
  $('results').replaceChildren();
  $('helper').hidden = true;
  showTonight(false);
  if (!canSearch && !/youtu\.?be/i.test(q)) {
    showHelper(q);
    return;
  }
  $('searchStatus').textContent = 'Buscando…';
  let data;
  try {
    const res = await fetch(`/api/search?${new URLSearchParams({ code, q })}`);
    data = await res.json();
  } catch {
    data = { error: 'A busca falhou. Confira a internet e tente de novo.' };
  }
  if (id !== searchId) return;
  const results = data.results ?? [];
  $('searchStatus').textContent = data.error ?? (results.length ? '' : 'Nada encontrado. Tente só o nome da música.');
  // Cota esgotada ou busca fora do ar: o caminho pelo link continua valendo.
  if (data.error && canSearch && !/youtu\.?be/i.test(q)) showHelper(q);
  $('results').replaceChildren(...results.map((v) => row({ ...v, detail: v.channel, tag: v.recommended && 'Recomendado', tail: [rowButton('Cantar', v.title, '', (button) => {
    if (pendingAdd) return;
    if (!send({ t: 'add', videoId: v.videoId, title: v.title })) return;
    pendingAdd = button;
    button.disabled = true;
  })] })));
};

function showHelper(q) {
  $('searchStatus').textContent = canSearch ? $('searchStatus').textContent : '';
  $('helperTitle').textContent = `Ache “${q}” no YouTube`;
  $('openYt').href = `https://www.youtube.com/results?${new URLSearchParams({ search_query: /karaok/i.test(q) ? q : `${q} karaokê` })}`;
  $('helper').hidden = false;
}
$('q').oninput = () => {
  if ($('q').value) return;
  searchId++;
  $('results').replaceChildren();
  $('searchStatus').textContent = '';
  $('helper').hidden = true;
  showTonight(true);
};
$('paste').onclick = async () => {
  let text = '';
  try {
    text = (await navigator.clipboard.readText()).trim();
  } catch { /* sem permissão: a pessoa cola à mão */ }
  if (/youtu\.?be/i.test(text)) {
    $('q').value = text;
    $('searchForm').requestSubmit();
    return;
  }
  $('q').value = '';
  $('q').focus();
  toast(text ? 'O que você copiou não é um link do YouTube.' : 'Segure o dedo no campo de busca e toque em Colar.');
};
$('ideas').append(...IDEAS.map((idea) => {
  const button = el('button', '', idea);
  button.type = 'button';
  button.onclick = () => {
    $('q').value = idea;
    $('searchForm').requestSubmit();
  };
  return button;
}));

/* Microfone: o som é analisado aqui e descartado; só contadores saem do aparelho. */
// Como o celular ouviu a última música, para explicar a nota.
let heard = null;
const resetHeard = () => { heard = { frames: 0, voiced: 0, steady: 0, background: 0 }; };
resetHeard();

async function startMic() {
  if (mic || micBusy) return Boolean(mic);
  if (!navigator.mediaDevices?.getUserMedia) {
    notice('Este navegador não libera o microfone. Abra o link com https no Chrome ou no Safari.');
    return false;
  }
  micBusy = true;
  // Criado ainda dentro do toque, como o Safari exige.
  const context = new (window.AudioContext ?? window.webkitAudioContext)();
  try {
    context.resume();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    const source = context.createMediaStreamSource(stream);
    // Tira o grave e os pratos da música da TV, que escondem a voz.
    let node = source;
    for (const [type, hz] of [['highpass', 200], ['highpass', 200], ['lowpass', 1500]]) {
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = hz;
      node = node.connect(filter);
    }
    node.connect(analyser);
    mic = { context, stream, source, analyser, meter: new VoiceMeter(), buf: new Float32Array(2048) };
    mic.timer = setInterval(listen, 1000 / FRAMES_PER_SEC);
    stream.getAudioTracks()[0].onended = () => {
      stopMic();
      render();
    };
    keepAwake();
    return true;
  } catch (err) {
    context.close();
    notice(err.name === 'NotAllowedError'
      ? 'O microfone está bloqueado. Libere o microfone para este site nas configurações do navegador e tente de novo.'
      : 'Não consegui ligar o microfone. Feche outros aplicativos que usam o microfone e tente de novo.');
    return false;
  } finally {
    micBusy = false;
  }
}

function listen() {
  if (mic.context.state !== 'running') {
    mic.context.resume();
    return;
  }
  mic.analyser.getFloatTimeDomainData(mic.buf);
  const { level, voiced } = mic.meter.push(mic.buf, mic.context.sampleRate);
  $('level').style.transform = `scale(${0.6 + Math.min(0.4, level * 2)})`;
  $('level').classList.toggle('voice', voiced);
  $('halo').style.transform = `scale(${voiced ? 0.8 + Math.min(0.55, level * 3) : 0.7})`;
  $('halo').style.opacity = voiced ? 1 : 0;
  mic.frames = (mic.frames ?? 0) + 1;
  mic.quiet = voiced ? 0 : (mic.quiet ?? 0) + 1;
  // Meio segundo por lote, ou já quando o silêncio encerra a frase.
  if (mic.frames < 10 && mic.quiet !== TUNING.phraseGap) return;
  mic.frames = 0;
  const batch = mic.meter.take();
  if (state?.phase !== 'playing' || !state.started) return;
  send({ t: 'batch', batch });
  heard.frames += batch.frames;
  heard.voiced += batch.voiced;
  heard.steady += batch.steady;
  heard.background += mic.meter.background * batch.frames;
}

function stopMic() {
  if (!mic) return;
  clearInterval(mic.timer);
  for (const track of mic.stream.getTracks()) track.stop();
  mic.context.close();
  mic = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}

let wakeLock = null;
async function keepAwake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen') ?? null;
  } catch { /* sem suporte: a tela pode apagar */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (mic) keepAwake();
  if (wanted && ws?.readyState > 1) connect();
});

/* Botões */
$('again').onclick = () => {
  if (review) return history.back();
  seenResult = state?.current?.id ?? null;
  $('q').value = '';
  $('q').oninput();
  document.querySelector('nav button').click();
  render();
};
async function singNow() {
  const on = await startMic();
  if (on) send({ t: 'ready' });
  render();
}
$('switchTeam').onclick = () => send({ t: 'team' });
$('sing').onclick = singNow;
$('micOn').onclick = singNow;

function twice(button, label, action) {
  let timer = null;
  const reset = () => {
    clearTimeout(timer);
    timer = null;
    button.textContent = label;
  };
  button.onclick = () => {
    if (timer) {
      reset();
      action();
      return;
    }
    button.textContent = 'Toque de novo para confirmar';
    timer = setTimeout(reset, 4000);
  };
}
twice($('giveUp'), 'Desistir desta música', () => send({ t: 'skip' }));
twice($('finish'), 'Encerrar', () => send({ t: 'skip' }));

$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  if (!code) code = $('code').value.trim().toUpperCase();
  if (!code) return;
  $('codeField').hidden = true;
  wanted = true;
  notice('');
  connect();
};

/* Doze micos para escolher; o nome continua valendo em todas as telas. */
$('faces').append(...FACES.map((name, i) => {
  const label = el('label', '');
  const input = el('input', '');
  input.type = 'radio';
  input.name = 'face';
  input.value = i;
  input.setAttribute('aria-label', `Mico ${name}`);
  label.append(input, avatar(i));
  return label;
}));
const chosenFace = () => Number(document.querySelector('#faces input:checked').value);
const savedFace = document.querySelector(`#faces input[value="${Number.parseInt(store.get('karaoke-face'), 10)}"]`);
(savedFace ?? document.querySelectorAll('#faces input')[Math.floor(Math.random() * FACES.length)]).checked = true;

$('name').value = store.get('karaoke-name') ?? '';
$('codeField').hidden = Boolean(code);
$('code').disabled = Boolean(code);
render();
if (code && store.get(`karaoke-${code}`) && $('name').value) {
  wanted = true;
  connect();
}
