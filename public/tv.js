/* Navegadores de TV são antigos: sem módulos, ?. ou ??. */
(function () {
  'use strict';
  function $(id) { return document.getElementById(id); }
  var SCREENS = ['start', 'lobby', 'calling', 'opening', 'result', 'final'];
  var COLORS = ['#ffcf8a', '#ff7d8c'];
  var STAR = 'M12 2l3 6.6 7 .8-5.2 4.9 1.4 7.1L12 17.9 5.8 21.4l1.4-7.1L2 9.4l7-.8z';
  var CALM = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var ws = null, state = null, room = load(), awake = false;
  var player = null, playerReady = false, loadedItem = null, stuckTimer = null;
  var callEnds = 0, armed = null, armTimer = null, offline = false, localNotice = '', shownResult = null;
  var RATINGS = { perfect: 'Perfeito!', great: 'Muito bom!', good: 'Bom!', almost: 'Quase!' };
  var sound = window.TvSound, heardItem = null, soundItem = null, ratingTimer = null;
  /* Ícones dos modos: um microfone, dois cruzados, dois grupos. */
  var MIC = '<path d="M20 20l2 23h4l2-23z"/><circle cx="24" cy="13" r="8"/><path d="M16.5 15.5h15"/>';
  var PAIR = '<circle cx="21" cy="17" r="4.5"/><path d="M14 36v-4a7 7 0 0 1 14 0v4z"/><circle cx="10" cy="20" r="4.5"/><path d="M3 39v-4a7 7 0 0 1 14 0v4z"/>';
  var MODES = [
    { id: 'free', name: 'Livre', text: 'Cada pessoa canta na ordem da fila.', icon: MIC },
    { id: 'duel', name: 'Duelo', text: 'Duas pessoas, uma música cada. A maior nota vence.', icon: '<g transform="rotate(42 24 27)">' + MIC + '</g><g transform="rotate(-42 24 27)">' + MIC + '</g>' },
    { id: 'teams', name: 'Times', text: 'Dó contra Ré, três músicas para cada. A maior média vence.', wide: true, icon: PAIR + '<path d="M36 10v32"/><g transform="translate(72 0) scale(-1 1)">' + PAIR + '</g>' }
  ];
  var TEAMS = ['Dó', 'Ré'], shownFinal = null;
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

  function face(img, id) {
    var src = '/art/rosto-' + id + '.jpg';
    if (img.getAttribute('src') !== src) img.src = src;
    return img;
  }
  function avatar(id) {
    var img = new Image();
    img.className = 'avatar';
    img.alt = '';
    return face(img, id);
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
        ['address', 'address2'].forEach(function (id) { $(id).textContent = location.host + '\u200b/entrar'; }); // quebra antes da barra, não no meio do nome
        $('qr').src = '/qr/' + room.code + '.png';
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
    show(phase === 'playing' ? (curtainOpen ? '' : 'opening') : { idle: 'lobby', calling: 'calling', result: 'result', final: 'final' }[phase]);
    $('light').className = phase === 'playing' && !curtainOpen ? '' : 'off';
    $('reactions').className = phase === 'playing' ? 'playing' : '';
    var canSkip = phase === 'calling' || phase === 'playing';
    $('skip').hidden = !canSkip;
    $('mute').hidden = !sound.supported || phase === 'playing';
    $('mode').hidden = phase === 'playing';
    $('mode').textContent = 'Modo: ' + modeOf(state.mode).name;
    if (phase === 'playing') closeModes(); // nada cobre o vídeo
    if (canSkip && controls().indexOf(document.activeElement) < 0) $('skip').focus();
    if (!cur || armed !== cur.id) disarm();

    if (phase === 'playing') startVideo(cur); else stopVideo();
    if (phase === 'idle') renderLobby();
    renderMembers();
    if (phase === 'calling' && !confetti.length) dust();
    if (phase !== 'calling' && phase !== 'result' && phase !== 'final' || confetti.length && confetti[0].dust && phase !== 'calling') confetti = [];
    if (phase === 'calling') {
      fit($('callName'), cur.singer);
      face($('callFace'), cur.avatar);
      $('callRole').textContent = role() || 'No palco agora';
      art($('callArt'), cur.videoId);
      $('callTitle').textContent = cur.title;
      var next = state.queue.slice(0, 3).map(function (i) { return i.singer; }).join(', ');
      $('upNext').textContent = next ? 'Depois: ' + next : '';
      clock();
    }
    if (phase === 'playing') {
      if ($('stage').getAttribute('data-id') !== cur.id) {
        $('stage').setAttribute('data-id', cur.id);
        face($('stageAvatar'), cur.avatar);
        $('stageName').textContent = cur.singer;
        $('stageTitle').textContent = role() || cur.title;
        verdict(null, 0);
        $('rating').textContent = '';
        voice = [];
      }
      showLive(state.score);
      verdict(null, state.combo);
    }
    if (phase === 'result') renderResult();
    else { shownResult = null; $('result').className = 'screen scene'; }
    if (phase === 'final') renderFinal(); else shownFinal = null;
  }

  /* Modos de festa */
  function modeOf(id) { return MODES.filter(function (m) { return m.id === id; })[0]; }
  function points(n) { return n === null ? '–' : String(n).replace('.', ','); }
  /* O que está em jogo para quem canta agora; vazio no modo Livre. */
  function role() {
    var m = state.match;
    if (!m || m.turn === null) return '';
    var rival = m.sides[1 - m.turn];
    if (m.kind === 'teams') return m.sides[m.turn].name + ', música ' + (m.sides[m.turn].scores.length + 1) + ' de ' + m.goal;
    return rival.scores.length && rival.scores[0] !== null ? 'Duelo: a nota a bater é ' + rival.scores[0] : 'Duelo contra ' + rival.name;
  }
  /* Placar parcial, mostrado com a nota de cada música. */
  function partial() {
    var m = state.match;
    if (!m || m.done) return '';
    if (m.kind === 'duel') return 'Agora é a vez de ' + m.sides[m.sides[0].scores.length ? 1 : 0].name;
    return 'Dó ' + points(m.sides[0].average) + ' x ' + points(m.sides[1].average) + ' Ré';
  }
  function renderFinal() {
    var m = state.match, key = JSON.stringify(m), boxes = document.querySelectorAll('.side');
    if (!m || shownFinal === key) return;
    shownFinal = key;
    $('final').className = 'screen scene suspense ' + m.kind;
    $('finalTitle').textContent = m.kind === 'duel' ? 'Placar do duelo' : 'Placar final';
    pose($('finalMico'), 'anuncia');
    m.sides.forEach(function (side, i) {
      var box = boxes[i], faces = el('div', 'faces', '');
      box.className = 'side';
      box.textContent = '';
      (m.kind === 'duel' ? [side] : state.members.filter(function (p) { return p.team === i; }).slice(-4)).forEach(function (p) { faces.appendChild(avatar(p.avatar)); });
      box.appendChild(faces);
      box.appendChild(el('h2', '', side.name));
      var absent = m.kind === 'duel' && side.scores[0] === null;
      box.appendChild(el('p', 'points display' + (absent ? ' absent' : ''), absent ? 'W.O.' : points(side.average)));
      if (m.kind === 'teams') box.appendChild(el('p', 'soft', 'média de ' + side.scores.join(', ')));
    });
    sound.play('drums');
    setTimeout(function () {
      if (shownFinal !== key) return;
      var won = m.winner !== null;
      $('finalTitle').textContent = m.headline;
      $('final').className = 'screen scene ' + m.kind + (won ? ' star' : ' high');
      if (won) { boxes[m.winner].className = 'side won'; boxes[1 - m.winner].className = 'side lost'; }
      pose($('finalMico'), won ? 'comemora' : 'torce');
      sound.play('applause', won ? 100 : 60);
      cheer();
      if (won) celebrate(true);
    }, 2600);
  }
  function openModes() {
    var list = $('modeList');
    list.textContent = '';
    MODES.forEach(function (m) {
      var button = el('button', 'mode', ''), icon = el('span', 'icon', ''), text = el('span', 'about', '');
      icon.innerHTML = '<svg viewBox="0 0 ' + (m.wide ? 72 : 48) + ' 48" aria-hidden="true">' + m.icon + '</svg>';
      text.appendChild(el('b', 'display', m.name));
      text.appendChild(el('span', '', m.text));
      button.appendChild(icon);
      button.appendChild(text);
      button.setAttribute('aria-pressed', String(m.id === state.mode));
      button.onclick = function () { send({ t: 'mode', mode: m.id }); closeModes(); };
      list.appendChild(button);
    });
    $('modesNote').textContent = (state.match && !state.match.done ? 'Mudar de modo encerra a partida atual. ' : '') + 'A fila continua a mesma.';
    $('modes').hidden = false;
    list.querySelector('[aria-pressed=true]').focus();
  }
  function closeModes() {
    if ($('modes').hidden) return;
    $('modes').hidden = true;
    if (!$('mode').hidden) $('mode').focus();
  }
  /* O que as setas do controle alcançam agora. */
  function controls() {
    if (!$('modes').hidden) return Array.prototype.slice.call($('modeList').childNodes);
    return [$('skip'), $('mode'), $('mute')].filter(function (b) { return !b.hidden; });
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
    var people = state.members, box = $('members');
    var fresh = seenMembers === null ? 0 : people.length - seenMembers;
    seenMembers = people.length;
    if (fresh > 0) sound.play('join');
    if (state.phase !== 'idle') return;
    box.textContent = '';
    var room = window.innerWidth > window.innerHeight ? 5 : 4;
    people.slice(-room).forEach(function (person, i, shown) {
      var guest = el('div', 'guest', '');
      if (i >= shown.length - fresh) guest.className += ' new';
      guest.appendChild(avatar(person.avatar));
      guest.appendChild(el('b', '', person.name));
      if (state.mode === 'teams') guest.appendChild(el('small', 'team' + person.team, TEAMS[person.team]));
      box.appendChild(guest);
    });
    if (people.length > room) box.appendChild(el('span', '', 'e mais ' + (people.length - room)));
  }

  function renderLobby() {
    $('lobbyTitle').textContent = state.waiting || { duel: 'Quem vai duelar?', teams: 'Dó contra Ré' }[state.mode] ||
      (state.ranking.length ? 'Quem é a próxima estrela?' : 'O palco é seu');
    $('lobbyTitle').className = state.waiting ? 'waiting' : '';
    $('rankBox').hidden = !state.ranking.length;
    $('lobby').className = 'screen scene lobby' + (state.ranking.length ? '' : ' solo') +
      (state.members.length ? '' : ' empty') + (state.waiting ? ' long' : '');
    var list = $('ranking');
    list.textContent = '';
    state.ranking.slice(0, 6).forEach(function (r, i) {
      var li = document.createElement('li'), who = el('div', 'who', '');
      who.appendChild(el('b', '', r.singer));
      who.appendChild(el('small', '', r.title));
      li.appendChild(el('span', 'pos display', String(i + 1)));
      li.appendChild(avatar(r.avatar));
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
  /* Rastro da voz: um facho de luz que engrossa e fica dourado quando a pessoa afina. */
  var voice = [], voiceAt = 0, glowing = false, BEATS = 20;
  function trail(quality) {
    voice.push(quality || 0);
    if (voice.length > BEATS + 2) voice.shift();
    voiceAt = Date.now();
    if (lite) { drawTrail(1, 0); return; }
    if (glowing) return;
    glowing = true;
    var slow = pace(), first = Date.now();
    (function frame() {
      var on = state && state.phase === 'playing' && curtainOpen;
      if (!on || lite || slow()) { glowing = false; if (!on) voice = []; drawTrail(1, 0); return; }
      drawTrail(Math.min(1, (Date.now() - voiceAt) / 500), (Date.now() - first) / 1000);
      requestAnimationFrame(frame);
    })();
  }
  function drawTrail(step, time) {
    var canvas = $('trail'), ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height, gap = (w - 50) / BEATS;
    ctx.clearRect(0, 0, w, h);
    if (voice.length < 2) return;
    var ink = ctx.createLinearGradient(0, 0, w, 0), spine = [], last = voice.length - 1, head = null;
    for (var i = 0; i <= last; i++) {
      var x = w - 40 - (last - i + step - 1) * gap, q = voice[i];
      if (i === last) { q = voice[i - 1] + (q - voice[i - 1]) * step; x = w - 40; }
      if (x < 0) continue;
      var y = h / 2 + Math.sin(x * 0.03 + time * 2.4) * 14 * q;
      spine.push([x, y, q]);
      ink.addColorStop(Math.min(1, x / w), (q > 0.55 ? 'rgba(255,207,138,' : 'rgba(255,125,140,') + (0.95 * x / w).toFixed(2) + ')');
      head = { x: x, y: y, q: q };
    }
    ctx.fillStyle = ink;
    beam(0.4, 0.22); // brilho em volta
    beam(0.24, 0.35);
    beam(0.08, 1); // fio de luz no meio
    ctx.globalAlpha = 1;
    var r = 9 + head.q * 28, halo = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, r);
    halo.addColorStop(0, 'rgba(255,244,232,1)');
    halo.addColorStop(0.3, head.q > 0.55 ? 'rgba(255,207,138,.9)' : 'rgba(255,125,140,.9)');
    halo.addColorStop(1, 'rgba(255,150,70,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(head.x - r, head.y - r, r * 2, r * 2);
    function beam(width, alpha) {
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      curve(spine.map(function (p) { return [p[0], p[1] - 1 - p[2] * h * width]; }), true);
      curve(spine.map(function (p) { return [p[0], p[1] + 1 + p[2] * h * width]; }).reverse(), false);
      ctx.closePath();
      ctx.fill();
    }
    function curve(points, start) {
      if (start) ctx.moveTo(points[0][0], points[0][1]); else ctx.lineTo(points[0][0], points[0][1]);
      for (var k = 1; k < points.length; k++) {
        var a = points[k - 1], b = points[k], mid = (a[0] + b[0]) / 2;
        ctx.bezierCurveTo(mid, a[1], mid, b[1], b[0], b[1]);
      }
    }
  }
  /* TV lenta: abaixo de 30 quadros por segundo, fica no modo leve até recarregar. */
  function pace() {
    var frames = 0, since = Date.now();
    return function () {
      frames++;
      if (Date.now() - since < 1500) return false;
      if (frames < 45 && !document.hidden) { lite = true; document.body.className = 'lite'; }
      frames = 0;
      since = Date.now();
      return lite;
    };
  }
  /* Avaliação da frase que acabou e combo atual. */
  function verdict(rating, combo) {
    $('combo').textContent = combo > 1 ? 'Combo ' + combo : '';
    // A luz da faixa esquenta: vinho, rosa, dourado, branco quente.
    $('strip').className = 'strip heat' + (combo >= 7 ? 3 : combo >= 4 ? 2 : combo >= 2 ? 1 : 0);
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
    var set = $(state && state.phase === 'final' ? 'final' : 'result');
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
      if (state.bestCombo > 1 && !partial()) line += (line ? ', ' : '') + 'maior combo: ' + state.bestCombo;
      if (partial()) line += (line ? '. ' : '') + partial();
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
    var slow = pace();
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
      if (slow()) confetti = [];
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
  /* Lâmpadas em volta do letreiro da entrada e do palco do resultado. */
  function lights(box, across, down, bottom) {
    function bulb(left, top, n) {
      var node = document.createElement('i');
      node.style.left = left + '%';
      node.style.top = top + '%';
      if (n % 2) node.className = 'odd';
      box.appendChild(node);
    }
    for (var i = 0; i < across; i++) {
      var x = 100 * (i + 0.5) / across;
      bulb(x, 0, i);
      if (bottom) bulb(x, 100, i + 1);
    }
    for (var k = 0; k < down; k++) {
      var y = 100 * (k + 0.75) / (down + 0.5);
      bulb(0, y, k + 1);
      bulb(100, y, k);
    }
  }
  lights($('signBulbs'), 14, 5, true);
  lights($('bulbs'), 15, 10, false);
  /* As próximas cenas carregam antes de serem usadas, para não piscar. */
  function preload() {
    ['comemora', 'consola'].forEach(function (name) { pose(new Image(), name); });
    ['cena-chamada', 'cena-resultado', 'cortina'].forEach(function (name) { new Image().src = '/art/' + name + '.jpg'; });
  }
  new Image().src = '/art/cena-espera.jpg';
  function showMute() { $('mute').textContent = sound.muted() ? 'Ligar sons' : 'Silenciar'; }
  $('mute').onclick = function () {
    sound.toggle();
    showMute();
    sound.play('join');
  };
  showMute();
  $('mode').onclick = openModes;
  /* Setas do controle: alternam entre os botões visíveis, mesmo em TVs que não fazem isso sozinhas. */
  document.addEventListener('keydown', function (e) {
    if (!awake) return;
    // Voltar: Esc no computador, 461 na LG, 10009 na Samsung.
    if (!$('modes').hidden && [8, 27, 461, 10009].indexOf(e.keyCode) >= 0) { e.preventDefault(); closeModes(); return; }
    if (e.keyCode < 37 || e.keyCode > 40) return;
    var buttons = controls(), at = buttons.indexOf(document.activeElement);
    if (!buttons.length) return;
    e.preventDefault();
    if (at < 0) at = 0;
    else at = (at + (e.keyCode < 39 ? buttons.length - 1 : 1)) % buttons.length;
    buttons[at].focus();
  });
  /* Hospedagens gratuitas desligam o servidor sem visitas; a TV aberta conta como visita. */
  setInterval(function () {
    fetch('/healthz', { cache: 'no-store' }).catch(function () { /* a reconexão já avisa */ });
  }, 5 * 60 * 1000);

  if (window.innerWidth > window.innerHeight) $('startBtn').focus();
  connect();
})();
