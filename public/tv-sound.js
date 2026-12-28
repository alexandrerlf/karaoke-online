/* Efeitos da TV, todos sintetizados aqui: nenhum arquivo de som.
   Durante a música nada toca, porque vazaria para o microfone e mudaria a nota. */
(function () {
  'use strict';
  var Context = window.AudioContext || window.webkitAudioContext;
  var ctx = null, output = null, bus = null, noise = null, live = false, lastAt = {};
  var silent = false;
  try { silent = localStorage.getItem('karaoke-tv-mute') === '1'; } catch (e) { /* TV sem armazenamento */ }

  /* Volume que sobe rápido até peak e some em length segundos. */
  function fade(at, peak, length, attack) {
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(peak, at + (attack || 0.01));
    g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    g.connect(bus);
    return g;
  }
  function tone(at, from, to, length, peak, type) {
    var o = ctx.createOscillator();
    o.type = type || 'triangle';
    o.frequency.setValueAtTime(from, at);
    o.frequency.exponentialRampToValueAtTime(to, at + length * 0.8);
    o.connect(fade(at, peak, length));
    o.start(at);
    o.stop(at + length);
  }
  function hiss(at, from, to, length, peak, type, attack) {
    var s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
    s.buffer = noise;
    s.loop = true;
    f.type = type;
    f.frequency.setValueAtTime(from, at);
    f.frequency.exponentialRampToValueAtTime(to, at + length);
    s.connect(f);
    f.connect(fade(at, peak, length, attack));
    s.start(at, Math.random());
    s.stop(at + length);
  }
  /* Palmas: estalos curtos espalhados, mais cheios no começo. */
  function claps(at, count, length, peak) {
    for (var i = 0; i < count; i++) {
      var hz = 900 + Math.random() * 1500;
      hiss(at + Math.pow(Math.random(), 1.4) * length, hz, hz * 0.8, 0.05 + Math.random() * 0.04, peak * (0.4 + Math.random() * 0.6), 'bandpass', 0.002);
    }
  }

  var EFFECTS = {
    join: function (at) { tone(at, 659, 659, 0.35, 0.22); tone(at + 0.11, 988, 988, 0.5, 0.22); },
    call: function (at) {
      [[0, 523], [0.14, 523], [0.28, 784]].forEach(function (n, i) {
        var length = i === 2 ? 1.1 : 0.16;
        tone(at + n[0], n[1], n[1], length, 0.16, 'sawtooth');
        tone(at + n[0], n[1] * 1.26, n[1] * 1.26, length, 0.12);
      });
    },
    curtain: function (at) { hiss(at, 500, 2200, 1.1, 0.4, 'lowpass', 0.4); },
    drums: function (at) {
      for (var t = 0; t < 2.5; t += 0.05) {
        hiss(at + t, 1100, 500, 0.07, 0.15 + 0.35 * t / 2.5, 'lowpass', 0.004);
      }
    },
    applause: function (at, score) {
      tone(at, 130, 45, 0.7, 0.5, 'sine');
      hiss(at, 6000, 3000, 1.2, 0.12, 'highpass');
      if (score >= 75) {
        claps(at, 170, 3.6, 0.5);
        [523, 659, 784, 1047].forEach(function (hz, i) { tone(at + i * 0.09, hz, hz, 0.9, 0.13); });
      } else if (score >= 40) claps(at, 90, 2.6, 0.42);
      else claps(at, 28, 1.6, 0.34);
    },
    '👏': function (at) { claps(at, 9, 0.6, 0.4); },
    '🔥': function (at) { hiss(at, 300, 3200, 0.5, 0.25, 'bandpass', 0.2); },
    '😍': function (at) { tone(at, 784, 784, 0.18, 0.16, 'sine'); tone(at + 0.12, 1175, 1175, 0.4, 0.16, 'sine'); },
    '😂': function (at) { for (var i = 0; i < 4; i++) tone(at + i * 0.1, 620 - i * 60, 470 - i * 60, 0.1, 0.16); }
  };

  /* Tudo passa por um canal só, para poder cortar de uma vez. */
  function openBus() {
    if (bus) bus.disconnect();
    bus = ctx.createGain();
    bus.connect(output);
  }

  window.TvSound = {
    supported: Boolean(Context),
    /* Precisa ser chamado num toque ou OK: os navegadores exigem. */
    unlock: function () {
      if (ctx || !Context) return;
      try {
        ctx = new Context();
        output = ctx.createDynamicsCompressor();
        output.connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        var data = noise.getChannelData(0);
        for (var i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        openBus();
        ctx.resume();
      } catch (e) { ctx = null; }
    },
    play: function (name, arg) {
      if (!ctx || silent || live || !EFFECTS[name]) return;
      var now = ctx.currentTime;
      if (lastAt[name] !== undefined && now > lastAt[name] && now - lastAt[name] < 0.15) return;
      lastAt[name] = now;
      EFFECTS[name](now + 0.02, arg);
    },
    /* true enquanto a música toca. */
    setLive: function (on) {
      if (on && !live && ctx) openBus();
      live = on;
    },
    muted: function () { return silent; },
    toggle: function () {
      silent = !silent;
      if (silent && ctx) openBus();
      try { localStorage.setItem('karaoke-tv-mute', silent ? '1' : '0'); } catch (e) { /* vale até recarregar */ }
      return silent;
    }
  };
})();
