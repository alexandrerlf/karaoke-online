/* Navegadores de TV são antigos: sem módulos, ?. ou ??. */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var SCREENS = ['start', 'lobby', 'calling', 'stage', 'result'];
  var ws = null, state = null, room = load(), awake = false;
  var player = null, playerReady = false, loadedItem = null, stuckTimer = null;
  var callEnds = 0, armed = null, armTimer = null, offline = false, localNotice = '', shownResult = null;

  function load() {
    try { return JSON.parse(localStorage.getItem('karaoke-tv')) || {}; } catch (e) { return {}; }
  }
  function save() {
    try { localStorage.setItem('karaoke-tv', JSON.stringify(room)); } catch (e) { /* TV sem armazenamento */ }
  }
  function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    node.textContent = text;
    return node;
  }

  function wipe(node, text) {
    if (node.getAttribute('data-text') === text) return;
    node.setAttribute('data-text', text);
    node.textContent = '';
    var box = el('span', 'wipe', '');
    box.appendChild(el('span', '', text));
    var over = el('span', 'over', text);
    over.setAttribute('aria-hidden', 'true');
    box.appendChild(over);
    node.appendChild(box);
    // Nomes compridos encolhem até caber.
    node.style.fontSize = '';
    var room_ = node.parentNode.clientWidth * (node.id === 'stageName' ? 0.55 : 0.9);
    if (box.scrollWidth > room_) {
      node.style.fontSize = parseFloat(getComputedStyle(node).fontSize) * room_ / box.scrollWidth + 'px';
    }
  }
  function paint(node, percent) {
    var over = node.querySelector('.over');
    if (over) over.style.width = percent + '%';
  }

  function connect() {
    ws = new WebSocket(location.protocol.replace('http', 'ws') + '//' + location.host + '/ws');
    ws.onopen = function () { send({ t: 'tv', code: room.code, key: room.key }); };
    ws.onmessage = function (e) {
      var msg = JSON.parse(e.data);
      if (msg.t === 'room') {
        room = { code: msg.code, key: msg.key };
        save();
        offline = false;
        ['code', 'code2', 'code3'].forEach(function (id) { $(id).textContent = room.code; });
        ['address', 'address2'].forEach(function (id) { $(id).textContent = location.host + '/entrar'; });
        $('qr').src = '/qr/' + room.code + '.svg';
      } else if (msg.t === 'state') {
        state = msg.state;
        callEnds = Date.now() + (state.remainingMs || 0);
        render();
      } else if (msg.t === 'live') showLive(msg.score);
      else if (msg.t === 'error') { localNotice = msg.message; render(); }
    };
    ws.onclose = function () {
      offline = true;
      render();
      setTimeout(connect, 2000);
    };
  }

  function show(name) {
    SCREENS.forEach(function (s) { $(s).hidden = s !== name; });
  }
  function showNotice() {
    var text = offline ? 'Sem conexão. Tentando de novo…' : localNotice || (state ? state.notice : '');
    $('notice').textContent = text;
    $('notice').hidden = !text || !awake;
  }

  function render() {
    showNotice();
    if (!awake) { show('start'); return; }
    if (!state) return;
    var phase = state.phase, cur = state.current;
    show({ idle: 'lobby', calling: 'calling', playing: 'stage', result: 'result' }[phase]);
    var canSkip = phase === 'calling' || phase === 'playing';
    $('skip').hidden = !canSkip;
    if (canSkip && document.activeElement !== $('skip')) $('skip').focus();
    if (!cur || armed !== cur.id) disarm();

    if (phase === 'playing') startVideo(cur); else stopVideo();
    if (phase === 'idle') renderLobby();
    if (phase === 'calling') {
      wipe($('callName'), cur.singer);
      $('callTitle').textContent = cur.title;
      var next = state.queue.slice(0, 3).map(function (i) { return i.singer; }).join(', ');
      $('upNext').textContent = next ? 'Depois: ' + next : '';
      clock();
    }
    if (phase === 'playing') {
      wipe($('stageName'), cur.singer);
      showLive(state.score);
    }
    if (phase === 'result') renderResult();
    if (phase !== 'result') shownResult = null;
  }

  function renderLobby() {
    $('lobbyTitle').textContent = state.ranking.length ? 'Quem canta agora?' : 'Escolha a primeira música';
    fill($('ranking'), state.ranking.slice(0, 8), function (i) {
      return [['who', i.singer], ['what', i.title], ['pts', String(i.score)]];
    }, 'As notas aparecem aqui.');
  }
  function fill(list, items, cells, empty) {
    list.textContent = '';
    items.forEach(function (item) {
      var li = document.createElement('li');
      cells(item).forEach(function (c) { li.appendChild(el('span', c[0], c[1])); });
      list.appendChild(li);
    });
    if (!items.length) list.appendChild(el('li', 'empty', empty));
  }

  function showLive(score) {
    if (!state || state.phase !== 'playing') return;
    state.score = score;
    $('stageScore').textContent = score;
    paint($('stageName'), score);
  }

  function renderResult() {
    var cur = state.current, score = state.score;
    if (shownResult === cur.id) return;
    shownResult = cur.id;
    $('resultWho').textContent = cur.singer + ' cantou ' + cur.title;
    $('resultPhrase').textContent = '';
    $('resultPlace').textContent = '';
    var began = Date.now(), last = -1;
    (function count() {
      if (shownResult !== cur.id) return;
      var p = Math.min(1, (Date.now() - began) / 2500);
      var n = Math.round(score * (1 - Math.pow(1 - p, 3)));
      if (n !== last) { wipe($('resultScore'), String(n)); last = n; }
      if (p < 1) { setTimeout(count, 40); return; }
      var over = $('resultScore').querySelector('.over');
      void over.offsetWidth; // garante a animação a partir do zero
      paint($('resultScore'), score);
      $('resultPhrase').textContent = score >= 90 ? 'Parou o bar!' : score >= 75 ? 'Mandou muito bem!'
        : score >= 50 ? 'Segurou bem!' : score >= 25 ? 'Valeu a coragem!' : 'Chegue mais perto do microfone!';
      var place = state.ranking.map(function (r) { return r.id; }).indexOf(cur.id) + 1;
      if (place) $('resultPlace').textContent = place + 'º lugar da noite';
    })();
  }

  function clock() {
    if (state && state.phase === 'calling') {
      $('callTime').textContent = 'Restam ' + Math.max(0, Math.ceil((callEnds - Date.now()) / 1000)) + ' s.';
    }
  }
  setInterval(clock, 1000);

  /* Vídeo */
  function loadApi() {
    window.onYouTubeIframeAPIReady = function () {
      player = new YT.Player('player', {
        host: 'https://www.youtube.com',
        playerVars: { autoplay: 1, controls: 0, disablekb: 1, playsinline: 1, rel: 0, origin: location.origin },
        events: {
          onReady: function () { playerReady = true; localNotice = ''; render(); },
          onStateChange: function (e) {
            if (!loadedItem) return;
            if (e.data === 1) {
              clearTimeout(stuckTimer);
              localNotice = '';
              showNotice();
              send({ t: 'started', itemId: loadedItem });
            }
            if (e.data === 0) send({ t: 'ended', itemId: loadedItem });
          },
          onError: function () { if (loadedItem) send({ t: 'failed', itemId: loadedItem }); }
        }
      });
    };
    var script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = function () {
      script.parentNode.removeChild(script);
      localNotice = 'O YouTube não carregou. Confira a internet da TV.';
      showNotice();
      setTimeout(loadApi, 5000);
    };
    document.head.appendChild(script);
  }
  function startVideo(item) {
    if (!playerReady || loadedItem === item.id) return;
    loadedItem = item.id;
    player.loadVideoById(item.videoId);
    clearTimeout(stuckTimer);
    stuckTimer = setTimeout(function () {
      localNotice = 'O vídeo não começou. Se continuar assim, pule esta música.';
      showNotice();
      player.playVideo();
    }, 15000);
  }
  function stopVideo() {
    if (!loadedItem) return;
    loadedItem = null;
    clearTimeout(stuckTimer);
    localNotice = '';
    showNotice();
    player.stopVideo();
  }

  /* Controle remoto: dois OK para pular, porque um só é fácil de apertar sem querer. */
  function disarm() {
    clearTimeout(armTimer);
    armed = null;
    $('skip').textContent = 'Pular';
  }
  $('skip').onclick = function () {
    if (!state || !state.current) return;
    if (armed === state.current.id) {
      send({ t: 'skip', itemId: armed });
      disarm();
      return;
    }
    armed = state.current.id;
    $('skip').textContent = 'OK de novo para pular';
    armTimer = setTimeout(disarm, 4000);
  };
  $('startBtn').onclick = function () {
    awake = true;
    loadApi();
    render();
  };
  /* Hospedagens gratuitas desligam o servidor sem visitas; a TV aberta conta como visita. */
  setInterval(function () {
    fetch('/healthz', { cache: 'no-store' }).catch(function () { /* a reconexão já avisa */ });
  }, 5 * 60 * 1000);

  $('startBtn').focus();
  connect();
})();
