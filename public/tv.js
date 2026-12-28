/* Navegadores de TV são antigos: sem módulos, ?. ou ??. */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var SCREENS = ['start', 'lobby', 'calling', 'opening', 'result'];
  var COLORS = ['#ffcf8a', '#ff7d8c', '#9fd8c8', '#c9b6ff', '#ffb199', '#a9d3ff'];
  var STAR = 'M12 2l3 6.6 7 .8-5.2 4.9 1.4 7.1L12 17.9 5.8 21.4l1.4-7.1L2 9.4l7-.8z';
  var CALM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var ws = null, state = null, room = load(), awake = false;
  var player = null, playerReady = false, loadedItem = null, stuckTimer = null;
  var callEnds = 0, armed = null, armTimer = null, offline = false, localNotice = '', shownResult = null;
  var RATINGS = { perfect: 'Perfeito!', great: 'Muito bom!', good: 'Bom!', almost: 'Quase!' };
  var sound = window.TvSound, heardItem = null, soundItem = null, ratingTimer = null;
  var curtainOpen = false, curtainTimer = null, stageTimer = null, seenMembers = null;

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

  function avatar(name) {
    var sum = 0;
    for (var i = 0; i < name.length; i++) sum += name.charCodeAt(i);
    var node = el('span', 'avatar', name.charAt(0).toUpperCase());
    node.style.background = COLORS[sum % COLORS.length];
    return node;
  }
  /* Nomes compridos encolhem até caber em uma linha. */
  function fit(node, text) {
    if (node.textContent === text && node.style.fontSize) return;
    node.textContent = text;
    node.style.fontSize = '100px';
    var limit = node.parentNode.offsetWidth;
    node.style.maxWidth = 'none';
    node.style.fontSize = Math.min(window.innerHeight * (window.innerWidth > window.innerHeight ? 0.3 : 0.13), 100 * limit / node.offsetWidth) + 'px';
  }
  /* Poses do mico: WebP e, nas TVs que não abrem, PNG. */
  function pose(img, name) {
    if (img.getAttribute('data-id') === name) return;
    img.setAttribute('data-id', name);
    img.onerror = function () { img.onerror = null; img.src = '/art/mico-' + name + '.png'; };
    img.src = '/art/mico-' + name + '.webp';
  }
  function art(img, videoId) {
    if (img.getAttribute('data-id') === videoId) return;
    img.setAttribute('data-id', videoId);
    img.hidden = false;
    img.onerror = function () { img.hidden = true; };
    img.src = 'https://i.ytimg.com/vi/' + videoId + '/mqdefault.jpg';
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
      } else if (msg.t === 'live') { showLive(msg.score); trail(msg.quality); verdict(msg.phrase, msg.combo); }
      else if (msg.t === 'react') { react(msg.emoji); if (state && state.phase !== 'playing') sound.play(msg.emoji); }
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
    scene();
    if (phase === 'playing' && state.started) openCurtain();
    if (phase !== 'playing') closeCurtain();
    show(phase === 'playing' ? (curtainOpen ? '' : 'opening') : { idle: 'lobby', calling: 'calling', result: 'result' }[phase]);
    $('light').className = phase === 'idle' && state.ranking.length ? 'lobby' : curtainOpen || phase === 'calling' || phase === 'result' ? 'off' : '';
    $('reactions').className = phase === 'playing' ? 'playing' : '';
    var canSkip = phase === 'calling' || phase === 'playing';
    $('skip').hidden = !canSkip;
    $('mute').hidden = !sound.supported || phase === 'playing';
    if (canSkip && document.activeElement !== $('skip') && ($('mute').hidden || document.activeElement !== $('mute'))) $('skip').focus();
    if (!cur || armed !== cur.id) disarm();

    if (phase === 'playing') startVideo(cur); else stopVideo();
    if (phase === 'idle') renderLobby();
    renderMembers();
    if (phase === 'calling' && !confetti.length) dust();
    if (phase !== 'calling' && phase !== 'result' || confetti.length && confetti[0].dust && phase !== 'calling') confetti = [];
    if (phase === 'calling') {
      fit($('callName'), cur.singer);
      art($('callArt'), cur.videoId);
      $('callTitle').textContent = cur.title;
      var next = state.queue.slice(0, 3).map(function (i) { return i.singer; }).join(', ');
      $('upNext').textContent = next ? 'Depois: ' + next : '';
      clock();
    }
    if (phase === 'playing') {
      if ($('stage').getAttribute('data-id') !== cur.id) {
        $('stage').setAttribute('data-id', cur.id);
        var face = avatar(cur.singer);
        $('stageAvatar').textContent = face.textContent;
        $('stageAvatar').style.background = face.style.background;
        $('stageName').textContent = cur.singer;
        $('stageTitle').textContent = cur.title;
        verdict(null, 0);
        $('rating').textContent = '';
        $('trail').textContent = '';
        for (var i = 0; i < 28; i++) $('trail').appendChild(document.createElement('i'));
      }
      showLive(state.score);
      verdict(null, state.combo);
    }
    if (phase === 'result') renderResult();
    else { shownResult = null; $('result').className = 'screen scene'; }
  }

  /* O som de cada mudança de cena. Na reconexão a cena é a mesma, então nada se repete. */
  function scene() {
    var id = state.current ? state.current.id : null, key = state.phase + id;
    sound.setLive(state.phase === 'playing' && (state.started || heardItem === id));
    if (key === soundItem) return;
    soundItem = key;
    if (state.phase === 'calling') sound.play('call');
    if (state.phase === 'playing' || state.phase === 'result') sound.play('curtain');
  }

  /* Cortina: abre quando o vídeo toca e fecha antes de esconder o palco. */
  function openCurtain() {
    if (curtainOpen) return;
    curtainOpen = true;
    $('curtain').className = 'open';
  }
  function closeCurtain() {
    clearTimeout(curtainTimer);
    curtainTimer = null;
    if (!curtainOpen && !$('stage').hidden && !stageTimer) $('stage').hidden = true;
    if (!curtainOpen) return;
    curtainOpen = false;
    $('curtain').className = '';
    stageTimer = setTimeout(function () { stageTimer = null; $('stage').hidden = true; }, 1900);
  }

  function renderMembers() {
    var names = state.members, box = $('members');
    var fresh = seenMembers === null ? 0 : names.length - seenMembers;
    seenMembers = names.length;
    if (fresh > 0) sound.play('join');
    if (state.phase !== 'idle') return;
    box.textContent = '';
    names.slice(-9).forEach(function (name, i, shown) {
      var a = avatar(name);
      if (i >= shown.length - fresh) a.className += ' new';
      box.appendChild(a);
    });
    if (names.length) {
      box.appendChild(el('span', '', names.length === 1 ? names[0] + ' já está na sala' : names.length + ' pessoas na sala'));
    }
  }

  function renderLobby() {
    $('lobbyTitle').textContent = state.ranking.length ? 'Quem é a próxima estrela?' : 'O palco é seu';
    $('rankBox').hidden = !state.ranking.length;
    $('lobby').className = 'screen lobby' + (state.ranking.length ? '' : ' solo');
    var list = $('ranking');
    list.textContent = '';
    state.ranking.slice(0, 6).forEach(function (r, i) {
      var li = document.createElement('li'), who = el('div', 'who', '');
      who.appendChild(el('b', '', r.singer));
      who.appendChild(el('small', '', r.title));
      li.appendChild(el('span', 'pos display', String(i + 1)));
      li.appendChild(avatar(r.singer));
      li.appendChild(who);
      li.appendChild(el('span', 'pts display', String(r.score)));
      list.appendChild(li);
    });
  }
  function showLive(score) {
    if (!state || state.phase !== 'playing') return;
    state.score = score;
    $('stageScore').textContent = score;
  }
  /* Rastro da voz: cada barra é meio segundo; dourada quando afinou. */
  function trail(quality) {
    var box = $('trail'), bar = box.firstChild;
    if (!bar) return;
    bar.className = quality > 0.55 ? 'good' : '';
    bar.style.transform = 'scaleY(' + Math.max(0.06, quality).toFixed(2) + ')';
    box.appendChild(bar);
  }
  /* Avaliação da frase que acabou e combo atual. */
  function verdict(rating, combo) {
    $('combo').textContent = combo > 1 ? 'Combo ' + combo : '';
    if (!rating) return;
    var node = $('rating');
    clearTimeout(ratingTimer);
    node.className = 'display';
    node.textContent = RATINGS[rating];
    void node.offsetWidth; // recomeça a animação
    node.className = 'display pop ' + rating;
    ratingTimer = setTimeout(function () { node.textContent = ''; }, 2500);
  }
  function react(emoji) {
    var box = $('reactions');
    cheer();
    if (!awake || box.childNodes.length > 24) return;
    var node = el('span', '', emoji);
    node.style.left = (box.className && window.innerWidth > window.innerHeight ? 26 + Math.random() * 20 : 8 + Math.random() * 84) + '%';
    box.appendChild(node);
    setTimeout(function () { box.removeChild(node); }, 3000);
  }

  function renderResult() {
    var cur = state.current, score = state.score;
    if (shownResult === cur.id) return;
    shownResult = cur.id;
    $('resultWho').textContent = cur.singer + ' cantou ' + cur.title;
    $('resultPhrase').textContent = '';
    $('resultPlace').textContent = '';
    $('result').className = 'screen scene suspense';
    $('seal').className = 'display';
    pose($('resultMico'), 'anuncia');
    renderParts();
    setTimeout(function () { if (shownResult === cur.id) sound.play('drums'); }, 900);
    var stars = $('resultStars');
    stars.textContent = '';
    for (var i = 0; i < 5; i++) {
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.setAttribute('viewBox', '0 0 24 24');
      path.setAttribute('d', STAR);
      svg.appendChild(path);
      stars.appendChild(svg);
    }
    var began = Date.now();
    (function count() {
      if (shownResult !== cur.id) return;
      var p = Math.min(1, Math.max(0, Date.now() - began - 900) / 2600);
      var n = Math.round(score * (1 - Math.pow(1 - p, 3)));
      $('resultScore').textContent = n;
      for (var k = 0; k < 5; k++) {
        if (n >= k * 20 + 10) stars.childNodes[k].setAttribute('class', 'on');
      }
      if (p < 1) { setTimeout(count, 40); return; }
      reveal(cur, score);
    })();
  }

  /* A plateia pula com as reações e com os aplausos. */
  var cheerTimer = null;
  function cheer() {
    clearTimeout(cheerTimer);
    var set = $('result');
    if (set.className.indexOf(' cheer') < 0) set.className += ' cheer';
    cheerTimer = setTimeout(function () { set.className = set.className.replace(' cheer', ''); }, 1800);
  }
  /* Depois do suspense: cada nível tem a sua cena, e os detalhes entram um por vez. */
  function reveal(cur, score) {
    var level = score >= 90 ? 'star' : score >= 75 ? 'high' : score >= 40 ? 'mid' : 'low';
    var place = state.ranking.map(function (r) { return r.id; }).indexOf(cur.id) + 1;
    var record = place === 1 && state.ranking.length > 1;
    $('resultPhrase').textContent = { star: 'Uma estrela nasceu!', high: 'A plateia ficou de pé!', mid: 'Segurou o palco!',
      low: state.parts && state.parts.participation < 30 ? 'Chegue mais perto do microfone!' : 'Valeu a coragem!' }[level];
    $('result').className = 'screen scene ' + level;
    pose($('resultMico'), level === 'star' || level === 'high' ? 'comemora' : level === 'mid' ? 'anuncia' : 'consola');
    sound.play('applause', score);
    if (level !== 'low') cheer();
    if (score >= 75) celebrate(level === 'star');
    later(700, function () { $('resultParts').className = 'shown'; });
    later(1500, function () {
      var line = place ? place + 'º lugar da noite' : '';
      if (state.bestCombo > 1) line += (line ? ', ' : '') + 'maior combo: ' + state.bestCombo;
      $('resultPlace').textContent = line;
      if (record) $('seal').className = 'display shown';
    });
    function later(ms, run) { setTimeout(function () { if (shownResult === cur.id) run(); }, ms); }
  }

  function renderParts() {
    var box = $('resultParts'), parts = state.parts;
    box.className = '';
    box.textContent = '';
    if (!parts) return;
    [['Afinação', parts.tune], ['Constância', parts.steadiness], ['Variedade', parts.variety], ['Participação', parts.participation]].forEach(function (p) {
      var item = el('div', 'part', ''), bar = el('i', '', ''), fill = el('i', '', '');
      item.appendChild(el('span', '', p[0]));
      item.appendChild(el('b', '', String(p[1])));
      fill.style.width = p[1] + '%';
      bar.appendChild(fill);
      item.appendChild(bar);
      box.appendChild(item);
    });
  }

  /* Partículas num canvas pequeno: confete, chuva dourada e a poeira do refletor. */
  var confetti = [], drawing = false, lite = CALM;
  function celebrate(gold) {
    for (var i = 0; i < (gold ? 150 : 110); i++) {
      confetti.push({ x: Math.random() * 960, y: -Math.random() * (gold ? 900 : 540), s: gold ? 2 + Math.random() * 3 : 4 + Math.random() * 7,
        v: (gold ? 2.6 : 1.6) + Math.random() * 2.6, a: Math.random() * 6, c: COLORS[i % 3 || gold ? 0 : 1], gold: gold });
    }
    draw();
  }
  function dust() {
    if (confetti.length) return;
    for (var i = 0; i < 26; i++) {
      confetti.push({ x: 90 + Math.random() * 330, y: Math.random() * 450, s: 1 + Math.random() * 1.6, v: -0.12 - Math.random() * 0.2, a: Math.random() * 6, c: '#ffcf8a', dust: true });
    }
    draw();
  }
  function draw() {
    if (lite) { confetti = []; return; }
    if (drawing) return;
    drawing = true;
    var canvas = $('confetti'), ctx = canvas.getContext('2d'), w = canvas.width = 960, h = canvas.height = 540;
    var frames = 0, since = Date.now();
    (function frame() {
      ctx.clearRect(0, 0, w, h);
      confetti = confetti.filter(function (c) { return c.y < h + 20; });
      confetti.forEach(function (c) {
        c.y += c.v; c.a += c.dust ? 0.015 : 0.07;
        if (c.dust && c.y < 0) c.y = 450;
        ctx.fillStyle = c.c;
        ctx.globalAlpha = c.dust ? 0.2 + 0.25 * Math.sin(c.a) : 1;
        if (c.dust) ctx.fillRect(c.x + Math.sin(c.a) * 12, c.y, c.s, c.s);
        else if (c.gold) ctx.fillRect(c.x, c.y, c.s, c.s * 5 * Math.abs(Math.cos(c.a)) + 2);
        else ctx.fillRect(c.x + Math.sin(c.a) * 14, c.y, c.s, c.s * Math.abs(Math.cos(c.a)) + 1);
      });
      // TV lenta: abaixo de 30 quadros por segundo, fica no modo leve até recarregar.
      frames++;
      if (Date.now() - since >= 1500) {
        if (frames < 45) { lite = true; confetti = []; document.body.className = 'lite'; }
        frames = 0;
        since = Date.now();
      }
      if (confetti.length) requestAnimationFrame(frame);
      else { drawing = false; ctx.clearRect(0, 0, w, h); }
    })();
  }

  function clock() {
    if (state && state.phase === 'calling') {
      $('callTime').textContent = '(' + Math.max(0, Math.ceil((callEnds - Date.now()) / 1000)) + ' s)';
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
              heardItem = loadedItem;
              sound.setLive(true); // corta já, sem esperar o servidor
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
    clearTimeout(stageTimer);
    stageTimer = null;
    $('stage').hidden = false;
    // Se o vídeo pedir atenção (anúncio, erro), a cortina não pode escondê-lo.
    curtainTimer = setTimeout(function () { openCurtain(); render(); }, 6000);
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
    loadedItem = heardItem = null;
    clearTimeout(stuckTimer);
    localNotice = '';
    showNotice();
    player.stopVideo();
  }

  /* Controle remoto: dois OK para pular, porque um só é fácil de apertar sem querer. */
  function disarm() {
    clearTimeout(armTimer);
    armed = null;
    $('skip').className = '';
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
    $('skip').className = 'armed';
    $('skip').textContent = 'OK de novo';
    armTimer = setTimeout(disarm, 4000);
  };
  $('startBtn').onclick = function () {
    awake = true;
    sound.unlock();
    preload();
    loadApi();
    render();
  };
  var set = document.querySelectorAll('.mico[data-pose]');
  for (var m = 0; m < set.length; m++) pose(set[m], set[m].getAttribute('data-pose'));
  /* Letreiro em volta do palco: acende por inteiro nas melhores notas. */
  for (var n = 0; n < 34; n++) {
    var bulb = document.createElement('i'), side = n < 10 ? 0 : n < 24 ? 1 : 2, k = side === 0 ? n : side === 1 ? n - 10 : n - 24;
    bulb.style.left = side === 0 ? '1.6%' : side === 2 ? '98.4%' : 8.5 + k * 6.4 + '%';
    bulb.style.top = side === 1 ? '2.6%' : 5 + k * 8 + '%';
    if (n % 2) bulb.className = 'odd';
    $('bulbs').appendChild(bulb);
  }
  /* As outras poses e cenas carregam antes de serem usadas, para não piscar. */
  function preload() {
    ['comemora', 'consola'].forEach(function (name) { pose(new Image(), name); });
    new Image().src = '/art/cena-resultado.jpg';
  }
  function showMute() { $('mute').textContent = sound.muted() ? 'Ligar sons' : 'Silenciar'; }
  $('mute').onclick = function () {
    sound.toggle();
    showMute();
    sound.play('join');
  };
  showMute();
  /* Setas do controle: alternam entre os botões visíveis, mesmo em TVs que não fazem isso sozinhas. */
  document.addEventListener('keydown', function (e) {
    if (e.keyCode < 37 || e.keyCode > 40 || !awake) return;
    var buttons = [$('skip'), $('mute')].filter(function (b) { return !b.hidden; });
    if (!buttons.length) return;
    e.preventDefault();
    buttons[(buttons.indexOf(document.activeElement) + 1) % buttons.length].focus();
  });
  /* Hospedagens gratuitas desligam o servidor sem visitas; a TV aberta conta como visita. */
  setInterval(function () {
    fetch('/healthz', { cache: 'no-store' }).catch(function () { /* a reconexão já avisa */ });
  }, 5 * 60 * 1000);

  if (window.innerWidth > window.innerHeight) $('startBtn').focus();
  connect();
})();
