import { FRAMES_PER_SEC, VoiceMeter } from '/scoring.js';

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

/* Conexão */
function connect() {
  clearTimeout(retry);
  const socket = new WebSocket(`${location.protocol.replace('http', 'ws')}//${location.host}/ws`);
  ws = socket;
  socket.onopen = () => send({ t: 'join', code, name: $('name').value, token: store.get(`karaoke-${code}`) ?? undefined });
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
    store.set(`karaoke-${code}`, msg.token);
    store.set('karaoke-name', msg.name);
    if (location.pathname !== `/s/${code}`) history.replaceState(null, '', `/s/${code}`);
    notice('');
  } else if (msg.t === 'state') {
    state = msg.state;
    render();
  } else if (msg.t === 'live') {
    $('live').textContent = msg.score;
  } else if (msg.t === 'added') {
    settleAdd(true);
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

/* Telas */
function render() {
  const mine = me && state?.current?.singerId === me.id;
  const phase = state?.phase;
  const screen = !me || !state ? 'join'
    : mine && phase === 'calling' ? 'turn'
    : mine && phase === 'playing' ? 'singing'
    : mine && phase === 'result' ? 'result' : 'home';
  if ($(screen).hidden && screen === 'turn') navigator.vibrate?.([200, 100, 200]);
  for (const id of ['join', 'home', 'turn', 'singing', 'result']) $(id).hidden = id !== screen;
  if (screen !== 'singing' && screen !== 'turn') stopMic();
  if (screen === 'join') return;

  const cur = state.current;
  if (screen === 'turn') $('turnTitle').textContent = cur.title;
  if (screen === 'singing') {
    $('singTitle').textContent = cur.title;
    $('live').textContent = state.score;
    $('micOn').hidden = Boolean(mic);
    $('hint').textContent = !mic ? 'O microfone está desligado.'
      : state.started ? 'Cante perto do celular!' : 'Olhe para a TV: a música já vai começar.';
  }
  if (screen === 'result') $('final').textContent = state.score;
  if (screen === 'home') renderHome(cur);
}

function row(title, detail, label, onClick) {
  const li = document.createElement('li');
  const text = document.createElement('div');
  const small = document.createElement('small');
  text.textContent = title;
  small.textContent = detail;
  text.append(small);
  li.append(text);
  if (label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-label', `${label}: ${title}`);
    button.onclick = () => onClick(button);
    li.append(button);
  }
  return li;
}

function renderHome(cur) {
  $('now').textContent = cur
    ? `${cur.singer} ${state.phase === 'calling' ? 'vai cantar' : state.phase === 'result' ? 'cantou' : 'está cantando'} ${cur.title}`
    : 'Ninguém está cantando. Escolha uma música para começar.';
  $('queue').replaceChildren(...state.queue.map((item) => {
    const own = item.singerId === me.id;
    return row(item.title, own ? 'Você' : item.singer, own && 'Tirar', () => send({ t: 'remove', itemId: item.id }));
  }));
  if (!state.queue.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'A fila está vazia.';
    $('queue').append(li);
  }
}

/* Busca */
function settleAdd(ok) {
  if (!pendingAdd) return;
  pendingAdd.disabled = ok;
  pendingAdd.textContent = ok ? 'Na fila' : 'Pôr na fila';
  pendingAdd = null;
}

let searchId = 0;
$('searchForm').onsubmit = async (e) => {
  e.preventDefault();
  const id = ++searchId;
  $('q').blur();
  $('results').replaceChildren();
  $('searchStatus').textContent = 'Buscando…';
  let data;
  try {
    const res = await fetch(`/api/search?${new URLSearchParams({ code, q: $('q').value })}`);
    data = await res.json();
  } catch {
    data = { error: 'A busca falhou. Confira a internet e tente de novo.' };
  }
  if (id !== searchId) return;
  const results = data.results ?? [];
  $('searchStatus').textContent = data.error ?? (results.length ? '' : 'Nada encontrado. Tente só o nome da música.');
  $('results').replaceChildren(...results.map((v) => row(v.title, v.channel, 'Pôr na fila', (button) => {
    if (pendingAdd) return;
    if (!send({ t: 'add', videoId: v.videoId, title: v.title })) return;
    pendingAdd = button;
    button.disabled = true;
  })));
};

/* Microfone: o som é analisado aqui e descartado; só contadores saem do aparelho. */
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
    source.connect(analyser);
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
  mic.frames = (mic.frames ?? 0) + 1;
  if (mic.frames % 10) return;
  const batch = mic.meter.take();
  if (state?.phase === 'playing' && state.started) send({ t: 'batch', batch });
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
async function singNow() {
  const on = await startMic();
  if (on) send({ t: 'ready' });
  render();
}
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

$('name').value = store.get('karaoke-name') ?? '';
$('codeField').hidden = Boolean(code);
$('code').disabled = Boolean(code);
render();
if (code && store.get(`karaoke-${code}`) && $('name').value) {
  wanted = true;
  connect();
}
