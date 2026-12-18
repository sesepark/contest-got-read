/* 읽혔다! — 화면·입력·소리. 규칙은 core.js, AI는 ai.js.
 * GotReadGame.create({canvas, seed, mode, images, interactive}) → 게임 하나.
 * interactive:false 면 입력 대신 act()로 움직인다(영상 렌더·재생용, 같은 입력 → 같은 화면). */
(function (root) {
  'use strict';
  var C = root.GotReadCore, AI = root.GotReadAI;
  var W = 1280, H = 720;
  var COL = { bg: '#0a0a0a', panel: 'rgba(21,21,21,0.88)', text: '#efefef', sub: '#8c8c8c', red: '#b11226', ai: '#4cc3e6', line: 'rgba(239,239,239,0.18)' };
  var FONT = 'SUIT, Pretendard, "Apple SD Gothic Neo", sans-serif';
  var ZONE = { cx: 590, cy: 392, cell: 58 };
  ZONE.x0 = ZONE.cx - ZONE.cell * 2.5; ZONE.y0 = ZONE.cy - ZONE.cell * 2.5;
  var RELEASE = { x: 640, y: 368 };
  var TYPE_SHORT = ['직구', '슬라이더', '커브', '체인지업'];
  var BTN = [0, 1, 2, 3].map(function (i) { return { x: 268 + i * 192, y: 628, w: 176, h: 64 }; });
  var MODE_BTN = { x: 1096, y: 666, w: 164, h: 38 };
  var END_BTNS = { again: { x: 812, y: 470, w: 380, h: 66 }, save: { x: 812, y: 552, w: 380, h: 66 } };
  var OUT_TEXT = { ball: '볼', called: '스트라이크', whiff: '헛스윙', foul: '파울', out: '범타 아웃', hit: '안타', hr: '홈런' };
  var END_TEXT = { k: '삼진!', walk: '볼넷', out: '아웃', hit: '안타', hr: '홈런' };

  function cellCenter(r, c) { return { x: ZONE.x0 + (c + 0.5) * ZONE.cell, y: ZONE.y0 + (r + 0.5) * ZONE.cell }; }
  function ease(t) { return 1 - Math.pow(1 - t, 3); }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function txt(ctx, s, x, y, size, color, weight, align, base) {
    ctx.font = (weight || 400) + ' ' + size + 'px ' + FONT; ctx.fillStyle = color || COL.text;
    ctx.textAlign = align || 'left'; ctx.textBaseline = base || 'alphabetic'; ctx.fillText(s, x, y);
  }

  function Sound(enabled) {
    this.on = enabled; this.cache = {}; this.ac = null;
  }
  Sound.prototype.play = function (name, vol) {
    if (!this.on) return;
    try {
      var a = new Audio('assets/' + name + '.wav'); a.volume = vol || 0.5; a.play().catch(function () {});
    } catch (e) {}
  };
  Sound.prototype.crack = function (strong) {
    if (!this.on) return;
    try {
      if (!this.ac) this.ac = new (window.AudioContext || window.webkitAudioContext)();
      var ac = this.ac, n = Math.floor(ac.sampleRate * (strong ? 0.22 : 0.12));
      var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < n; i++) { var k = i / n; d[i] = (Math.sin(i * 0.09) * 0.4 + (((i * 7919) % 2000) / 1000 - 1)) * Math.pow(1 - k, strong ? 3 : 5); }
      var src = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = strong ? 1400 : 2200; g.gain.value = strong ? 0.9 : 0.5;
      src.buffer = buf; src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
    } catch (e) {}
  };

  function create(opts) {
    var canvas = opts.canvas, ctx = canvas.getContext('2d');
    var imgs = opts.images || {};
    var self = {
      g: C.newGame(opts.seed || 1, opts.mode || 'quick'),
      phase: 'ready', t: 0, pt: 0, selType: 0, aim: null, hover: null, ringDur: 1, last: null,
      shake: 0, newBatterT: 0, pitches: 0, tutorial: opts.tutorial !== false, interactive: opts.interactive !== false,
      sound: new Sound(opts.interactive !== false), report: null, flash: null, saved: false
    };

    function setPhase(p) { self.phase = p; self.pt = 0; }
    function chooseType(i) { if (self.phase === 'ready' || self.phase === 'aim') { self.selType = i; self.sound.play('tick', 0.25); } }
    function aimAt(r, c) {
      if (self.phase !== 'ready') return;
      self.aim = { r: r, c: c };
      self.ringDur = 1.15 * C.PITCH[self.selType].ring;
      setPhase('ring');
      self.sound.play('rise', 0.25);
    }
    function ringRadius(pt) { var T = 34; return T * 2.8 * Math.max(0, 1 - pt / self.ringDur); }
    function accAt(pt) { var T = 34, r = ringRadius(pt); return clamp(1 - Math.abs(r - T) / (T * 1.1), 0, 1); }
    function release(accOverride) {
      if (self.phase !== 'ring') return;
      var acc = accOverride !== undefined ? accOverride : accAt(self.pt);
      self.last = C.resolvePitch(self.g, self.selType, self.aim, acc);
      self.last.accLabel = acc > 0.85 ? '완벽' : acc > 0.6 ? '좋음' : acc > 0.3 ? '흔들림' : '실투';
      self.pitches++;
      setPhase('flight');
      self.sound.play('whoosh', 0.35);
    }
    function instantPitch(type, r, c, acc) {           // 영상·시험용: 연출 없이 바로 판정
      self.selType = type;
      var res = C.resolvePitch(self.g, type, { r: r, c: c }, acc); self.last = res; self.pitches++;
      return res;
    }
    function finishFlight() {
      var L = self.last;
      setPhase('result');
      if (L.swing && L.outcome !== 'whiff') self.sound.crack(L.outcome === 'hr' || L.outcome === 'hit');
      else self.sound.play('pop', 0.6);
      if (L.outcome === 'hr') self.shake = 0.6;
      else if (L.ended === 'k') self.shake = 0.25;
      self.flash = null;
      if (L.reverse) self.flash = { text: '역으로 읽었다!', color: COL.ai };
      else if (L.typeHit && (L.outcome === 'hit' || L.outcome === 'hr')) self.flash = { text: '읽혔다!', color: COL.red };
    }
    function finishResult() {
      if (self.g.over) { self.report = C.report(self.g); setPhase('over'); self.sound.play('rise', 0.4); return; }
      if (self.last && self.last.ended) self.newBatterT = 1.4;
      setPhase('ready');
    }
    function restart(mode) {
      self.g = C.newGame((self.g.seed * 31 + 7) % 100000 + 1, mode || self.g.mode);
      self.last = null; self.report = null; self.saved = false; self.tutorial = false; self.newBatterT = 1.2;
      setPhase('ready');
    }

    function step(dt) {
      self.t += dt; self.pt += dt;
      self.shake = Math.max(0, self.shake - dt); self.newBatterT = Math.max(0, self.newBatterT - dt);
      if (self.phase === 'ring' && self.pt >= self.ringDur) release(0);
      else if (self.phase === 'flight' && self.pt >= C.PITCH[self.last.type].flight) finishFlight();
      else if (self.phase === 'result' && self.pt >= (self.last.outcome === 'hr' ? 2.1 : self.last.ended ? 1.6 : 1.15)) finishResult();
    }

    // ---------- 그리기 ----------
    function drawImgCover(im, x, y, w, h) {
      var s = Math.max(w / im.width, h / im.height), iw = im.width * s, ih = im.height * s;
      ctx.drawImage(im, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    }
    function drawBackground() {
      ctx.fillStyle = COL.bg; ctx.fillRect(0, 0, W, H);
      if (imgs.bg) { drawImgCover(imgs.bg, 0, 0, W, H); }
      var gr = ctx.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, 'rgba(10,10,10,0.25)'); gr.addColorStop(0.7, 'rgba(10,10,10,0.15)'); gr.addColorStop(1, 'rgba(10,10,10,0.8)');
      ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    }
    function batterPose() {
      if (self.phase === 'result' || (self.phase === 'flight' && self.pt > C.PITCH[self.last.type].flight * 0.7)) {
        var L = self.last; if (!L.swing) return 'idle';
        return L.outcome === 'whiff' ? 'whiff' : 'hit';
      }
      return 'idle';
    }
    function drawBatter() {
      var pose = batterPose(), im = imgs['batter_' + pose] || imgs.batter_idle;
      if (!im) return;
      var h = 560, w = h * im.width / im.height, x = 742, y = H - h + 18;
      if (self.newBatterT > 0) { var k = ease(1 - self.newBatterT / 1.4); x += (1 - k) * 260; ctx.globalAlpha = k; }
      ctx.drawImage(im, x, y, w, h);
      ctx.globalAlpha = 1;
      var B = C.currentBatter(self.g);
      if (self.phase === 'result' && self.last && self.last.ended) B = C.BATTERS.filter(function (b) { return b.id === self.last.batter; })[0];
      // 이름표
      ctx.save(); rr(ctx, x + w * 0.2, y + 18, 150, 34, 17); ctx.fillStyle = 'rgba(10,10,10,0.75)'; ctx.fill();
      ctx.fillStyle = B.band; ctx.beginPath(); ctx.arc(x + w * 0.2 + 18, y + 35, 6, 0, 7); ctx.fill();
      txt(ctx, B.role + ' ' + B.name, x + w * 0.2 + 32, y + 41, 17, COL.text, 800); ctx.restore();
    }
    function drawChat() {
      var s = self.g.chat;
      if (self.phase === 'result' && self.last) s = self.last.reaction || (self.last.ended ? null : s);
      if (!s || self.phase === 'over') return;
      if (self.phase === 'ring' || self.phase === 'flight') return;
      ctx.font = '700 19px ' + FONT; var w = Math.min(380, ctx.measureText(s).width + 36), x = 1238 - w, y = 214;
      ctx.save(); rr(ctx, x, y, w, 46, 14); ctx.fillStyle = 'rgba(239,239,239,0.94)'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(x + w - 70, y + 46); ctx.lineTo(x + w - 52, y + 62); ctx.lineTo(x + w - 46, y + 46); ctx.fill();
      txt(ctx, s, x + 18, y + 30, 19, '#151515', 700); ctx.restore();
    }
    function drawZone() {
      var z = ZONE, cs = z.cell;
      ctx.save();
      ctx.fillStyle = 'rgba(10,10,10,0.28)'; ctx.fillRect(z.x0, z.y0, cs * 5, cs * 5);
      ctx.strokeStyle = COL.line; ctx.lineWidth = 1;
      for (var i = 0; i <= 5; i++) {
        ctx.beginPath(); ctx.moveTo(z.x0 + i * cs, z.y0); ctx.lineTo(z.x0 + i * cs, z.y0 + cs * 5); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(z.x0, z.y0 + i * cs); ctx.lineTo(z.x0 + cs * 5, z.y0 + i * cs); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(239,239,239,0.85)'; ctx.lineWidth = 2.5; ctx.strokeRect(z.x0 + cs, z.y0 + cs, cs * 3, cs * 3);
      if (self.phase === 'ready' && self.hover) {
        ctx.fillStyle = 'rgba(239,239,239,0.16)'; ctx.fillRect(z.x0 + self.hover.c * cs, z.y0 + self.hover.r * cs, cs, cs);
      }
      // 결과 단계: AI가 노린 구역(하늘색)과 실제 공(빨강)
      if ((self.phase === 'result' || self.phase === 'flight') && self.last) {
        var L = self.last, gr = Math.floor(L.guessRegion / 3), gc = L.guessRegion % 3;
        var bands = [[0, 2], [2, 1], [3, 2]];
        ctx.strokeStyle = COL.ai; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
        ctx.strokeRect(z.x0 + bands[gc][0] * cs + 3, z.y0 + bands[gr][0] * cs + 3, bands[gc][1] * cs - 6, bands[gr][1] * cs - 6);
        ctx.setLineDash([]);
        txt(ctx, 'AI가 노린 곳', z.x0 + bands[gc][0] * cs + 6, z.y0 + bands[gr][0] * cs - 8, 14, COL.ai, 700);
      }
      ctx.restore();
    }
    function ballPos(L, k) {
      var end = cellCenter(L.row, L.col), x = RELEASE.x + (end.x - RELEASE.x) * k, y = RELEASE.y + (end.y - RELEASE.y) * k;
      var t = L.type;
      if (t === 1) x += Math.sin(k * Math.PI) * -38 * (k < 0.7 ? k / 0.7 : 1);
      if (t === 2) y += -Math.sin(k * Math.PI) * 46;
      if (t === 3) y += -Math.sin(k * Math.PI * 0.8) * 16;
      return { x: x, y: y, r: 3 + 15 * k * k };
    }
    function drawBall() {
      var L = self.last; if (!L) return;
      if (self.phase === 'flight') {
        var k = clamp(self.pt / C.PITCH[L.type].flight, 0, 1);
        k = L.type === 3 ? Math.pow(k, 1.25) : L.type === 0 ? Math.pow(k, 0.85) : k;
        for (var i = 6; i >= 1; i--) {
          var pk = Math.max(0, k - i * 0.035), p = ballPos(L, pk);
          ctx.fillStyle = 'rgba(239,239,239,' + (0.06 * (7 - i)) + ')'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill();
        }
        var b = ballPos(L, k); drawBallAt(b.x, b.y, b.r, self.t * 30);
      } else if (self.phase === 'result') {
        var e = cellCenter(L.row, L.col);
        if (L.swing && L.outcome !== 'whiff') {
          var kk = clamp(self.pt / 0.9, 0, 1), dir = L.outcome === 'foul' ? -1 : 1;
          var x = e.x + dir * kk * 520, y = e.y - kk * (L.outcome === 'hr' ? 420 : L.outcome === 'out' ? -80 : 220), r = 18 * (1 - 0.8 * kk);
          if (kk < 1) drawBallAt(x, y, r, self.t * 40);
        } else drawBallAt(e.x, e.y, 18, 0);
      }
    }
    function drawBallAt(x, y, r, rot) {
      ctx.save(); ctx.translate(x, y);
      ctx.fillStyle = '#f4f1ea'; ctx.shadowColor = 'rgba(255,255,255,0.5)'; ctx.shadowBlur = r * 0.8;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.shadowBlur = 0;
      if (r > 6) { ctx.rotate(rot); ctx.strokeStyle = COL.red; ctx.lineWidth = Math.max(1, r * 0.12);
        ctx.beginPath(); ctx.arc(-r * 0.9, 0, r * 0.7, -0.9, 0.9); ctx.stroke(); ctx.beginPath(); ctx.arc(r * 0.9, 0, r * 0.7, Math.PI - 0.9, Math.PI + 0.9); ctx.stroke(); }
      ctx.restore();
    }
    function drawRing() {
      if (self.phase !== 'ring') return;
      var p = cellCenter(self.aim.r, self.aim.c), T = 34, r = ringRadius(self.pt), a = accAt(self.pt);
      ctx.save();
      ctx.strokeStyle = 'rgba(239,239,239,0.9)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, T, 0, 7); ctx.stroke();
      ctx.strokeStyle = a > 0.85 ? COL.ai : a > 0.5 ? COL.text : COL.red; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1, r), 0, 7); ctx.stroke();
      ctx.fillStyle = 'rgba(239,239,239,0.9)'; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 7); ctx.fill();
      ctx.restore();
    }
    function drawHUD() {
      var g = self.g, B = C.currentBatter(g);
      ctx.save(); rr(ctx, 20, 20, 300, 112, 16); ctx.fillStyle = COL.panel; ctx.fill();
      var cnt = self.phase === 'result' && self.last ? self.last.countAfter : { balls: g.balls, strikes: g.strikes, outs: g.outs };
      if (self.phase === 'result' && self.last && self.last.ended) cnt = { balls: self.last.before.balls + (self.last.outcome === 'ball' ? 1 : 0), strikes: Math.min(3, self.last.before.strikes + (self.last.ended === 'k' ? 1 : 0)), outs: self.last.countAfter.outs };
      var rows = [['B', cnt.balls, 3, '#6fcf7b'], ['S', cnt.strikes, 2, '#f2c14e'], ['O', cnt.outs, 2, COL.red]];
      rows.forEach(function (rw, i) {
        txt(ctx, rw[0], 40, 52 + i * 30, 19, COL.sub, 800);
        for (var k = 0; k < rw[2]; k++) { ctx.beginPath(); ctx.arc(76 + k * 26, 46 + i * 30, 9, 0, 7); ctx.fillStyle = k < rw[1] ? rw[3] : 'rgba(239,239,239,0.15)'; ctx.fill(); }
      });
      txt(ctx, g.mode === 'quick' ? '빠른 판 · 타자 ' + Math.min(3, g.battersFaced + 1) + '/3' : '한 이닝 · ' + g.runs + '실점', 300, 52, 16, COL.sub, 700, 'right');
      txt(ctx, String(g.score), 300, 112, 34, COL.text, 800, 'right');
      txt(ctx, '점수', 300, 80, 14, COL.sub, 400, 'right');
      ctx.restore();
      // 읽힘 게이지
      var pct = C.readPct(g), warn = pct >= 0.7 && g.readWindow.length >= 4;
      ctx.save(); rr(ctx, 360, 26, 400, 44, 14); ctx.fillStyle = COL.panel; ctx.fill();
      txt(ctx, '읽힘', 378, 55, 17, COL.sub, 800);
      rr(ctx, 428, 41, 240, 14, 7); ctx.fillStyle = 'rgba(239,239,239,0.12)'; ctx.fill();
      if (pct > 0) { rr(ctx, 428, 41, Math.max(14, 240 * pct), 14, 7); ctx.fillStyle = warn ? (Math.floor(self.t * 4) % 2 ? COL.red : '#e0485c') : COL.text; ctx.fill(); }
      txt(ctx, Math.round(pct * 100) + '%', 744, 56, 20, warn ? '#ff5a6e' : COL.text, 800, 'right');
      ctx.restore();
    }
    function drawNote() {
      var x = 900, y = 20, w = 360, h = 182;
      ctx.save(); rr(ctx, x, y, w, h, 16); ctx.fillStyle = COL.panel; ctx.fill();
      ctx.strokeStyle = 'rgba(76,195,230,0.45)'; ctx.lineWidth = 1.5; ctx.stroke();
      txt(ctx, 'AI 노트', x + 20, y + 32, 18, COL.ai, 800);
      var L = self.last, open = L && (self.phase === 'flight' || self.phase === 'result');
      if (!open) {
        txt(ctx, '공을 던지면 AI의 노림수가 열립니다', x + 20, y + 70, 16, COL.sub, 400);
        var seen = self.g.model.seen;
        txt(ctx, seen ? '지금까지 공 ' + seen + '개를 보고 배웠다' : '아직 아무것도 모른다', x + 20, y + 98, 16, COL.text, 700);
        ctx.restore(); return;
      }
      var label = AI.regionName(L.guessRegion) + ' ' + TYPE_SHORT[L.guessType];
      txt(ctx, Math.round(L.conf * 100) + '%', x + w - 20, y + 34, 26, COL.ai, 800, 'right');
      txt(ctx, '노림: ' + label, x + 20, y + 64, 20, COL.text, 800);
      for (var i = 0; i < 4; i++) {
        var by = y + 84 + i * 22, p = L.typeProb[i];
        txt(ctx, TYPE_SHORT[i], x + 20, by + 14, 14, i === L.type ? COL.text : COL.sub, i === L.type ? 800 : 400);
        rr(ctx, x + 96, by + 4, 150, 12, 6); ctx.fillStyle = 'rgba(239,239,239,0.1)'; ctx.fill();
        rr(ctx, x + 96, by + 4, Math.max(8, 150 * p), 12, 6); ctx.fillStyle = i === L.guessType ? COL.ai : 'rgba(239,239,239,0.45)'; ctx.fill();
        if (i === L.type) txt(ctx, '← 던진 공', x + 252, by + 15, 13, L.typeHit ? '#ff5a6e' : COL.text, 700);
      }
      // 구역 열지도 3×3
      var hx = x + w - 66, hy = y + 90, hs = 16, mx = Math.max.apply(null, L.regionProb);
      for (var r = 0; r < 9; r++) {
        var a = L.regionProb[r] / mx; ctx.fillStyle = 'rgba(76,195,230,' + (0.1 + 0.8 * a) + ')';
        ctx.fillRect(hx + (r % 3) * (hs + 2), hy + Math.floor(r / 3) * (hs + 2), hs, hs);
        if (r === L.region) { ctx.strokeStyle = '#ff5a6e'; ctx.lineWidth = 2.5; ctx.strokeRect(hx + (r % 3) * (hs + 2) - 1, hy + Math.floor(r / 3) * (hs + 2) - 1, hs + 2, hs + 2); }
      }
      ctx.restore();
    }
    function drawButtons() {
      for (var i = 0; i < 4; i++) {
        var b = BTN[i], on = self.selType === i;
        ctx.save(); rr(ctx, b.x, b.y, b.w, b.h, 14);
        ctx.fillStyle = on ? COL.text : COL.panel; ctx.fill();
        if (!on) { ctx.strokeStyle = COL.line; ctx.lineWidth = 1.5; ctx.stroke(); }
        txt(ctx, String(i + 1), b.x + 18, b.y + 40, 15, on ? '#8c8c8c' : COL.sub, 800);
        txt(ctx, TYPE_SHORT[i], b.x + b.w / 2 + 8, b.y + 42, 23, on ? '#0a0a0a' : COL.text, 800, 'center');
        ctx.restore();
      }
      if (self.interactive) {
        ctx.save(); rr(ctx, MODE_BTN.x, MODE_BTN.y, MODE_BTN.w, MODE_BTN.h, 12); ctx.fillStyle = COL.panel; ctx.fill();
        txt(ctx, self.g.mode === 'quick' ? '한 이닝으로 ↺' : '빠른 판으로 ↺', MODE_BTN.x + MODE_BTN.w / 2, MODE_BTN.y + 25, 15, COL.sub, 700, 'center'); ctx.restore();
      }
    }
    function drawHint() {
      if (!self.tutorial || self.pitches >= 2 || self.phase === 'over') return;
      var step = self.phase === 'ring' ? 2 : self.phase === 'ready' ? 1 : -1; if (step < 0) return;
      var parts = ['① 구종 고르기', '② 칸 찍기', '③ 링이 겹칠 때 클릭'];
      ctx.save(); rr(ctx, 330, 566, 620, 44, 22); ctx.fillStyle = 'rgba(10,10,10,0.82)'; ctx.fill();
      parts.forEach(function (p, i) { txt(ctx, p, 432 + i * 210, 595, 18, i === step || (step === 1 && i === 0) ? COL.text : COL.sub, i === step ? 800 : 400, 'center'); });
      ctx.restore();
    }
    function drawResult() {
      if (self.phase !== 'result') return;
      var L = self.last, k = clamp(self.pt / 0.25, 0, 1);
      var main = L.ended ? END_TEXT[L.ended] : OUT_TEXT[L.outcome];
      var sub = L.accLabel ? TYPE_SHORT[L.type] + ' · 제구 ' + L.accLabel : TYPE_SHORT[L.type];
      ctx.save(); ctx.globalAlpha = k;
      txt(ctx, main, ZONE.cx, ZONE.y0 - 26, 46, L.ended === 'hr' ? '#ff5a6e' : COL.text, 800, 'center');
      txt(ctx, sub, ZONE.cx, ZONE.y0 + ZONE.cell * 5 + 34, 17, COL.sub, 700, 'center');
      if (L.points) txt(ctx, (L.points > 0 ? '+' : '') + L.points, ZONE.cx + 170, ZONE.y0 - 30, 26, L.points > 0 ? COL.ai : '#ff5a6e', 800, 'left');
      ctx.restore();
      if (self.flash) {
        var s = clamp(self.pt / 0.18, 0, 1), sc = 1.8 - 0.8 * ease(s);
        ctx.save(); ctx.translate(ZONE.cx, ZONE.cy); ctx.rotate(-0.12); ctx.scale(sc, sc); ctx.globalAlpha = s;
        ctx.font = '900 88px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        var tw = ctx.measureText(self.flash.text).width;
        ctx.strokeStyle = self.flash.color; ctx.lineWidth = 7; rr(ctx, -tw / 2 - 30, -62, tw + 60, 124, 14); ctx.stroke();
        ctx.fillStyle = self.flash.color; ctx.fillText(self.flash.text, 0, 4);
        ctx.restore();
      }
    }
    function drawNewBatter() {
      if (self.newBatterT <= 0 || self.phase !== 'ready') return;
      var B = C.currentBatter(self.g), a = clamp(self.newBatterT / 0.4, 0, 1);
      ctx.save(); ctx.globalAlpha = a; rr(ctx, 340, 470, 440, 60, 18); ctx.fillStyle = 'rgba(10,10,10,0.85)'; ctx.fill();
      txt(ctx, '다음 타자  ' + B.role + ' ' + B.name, 560, 508, 24, COL.text, 800, 'center'); ctx.restore();
    }
    function drawOver() {
      if (self.phase !== 'over') return;
      var a = clamp(self.pt / 0.4, 0, 1);
      ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = 'rgba(10,10,10,0.86)'; ctx.fillRect(0, 0, W, H);
      ctx.save(); ctx.translate(120, 50); ctx.scale(620 / 1350, 620 / 1350); drawReportCard(ctx, self.report, imgs); ctx.restore();
      txt(ctx, '한 판 끝', 812, 170, 22, COL.sub, 700);
      txt(ctx, self.report.score + '점', 812, 250, 72, COL.text, 800);
      txt(ctx, '역으로 읽기 ' + self.report.reverses + '번 · 공 ' + self.report.pitches + '개', 812, 300, 20, COL.sub, 400);
      txt(ctx, '같은 버릇은 다음 판에도 읽힙니다.', 812, 400, 20, COL.text, 700);
      if (self.interactive) {
        [['again', '다시 던지기 (R)'], ['save', self.saved ? '저장했어요' : '리포트 저장']].forEach(function (b, i) {
          var B = END_BTNS[b[0]]; rr(ctx, B.x, B.y, B.w, B.h, 16); ctx.fillStyle = i === 0 ? COL.text : COL.panel; ctx.fill();
          if (i) { ctx.strokeStyle = COL.line; ctx.stroke(); }
          txt(ctx, b[1], B.x + B.w / 2, B.y + 42, 22, i === 0 ? '#0a0a0a' : COL.text, 800, 'center');
        });
      }
      ctx.restore();
    }
    function draw() {
      ctx.save();
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      if (self.shake > 0) { var m = self.shake * 16; ctx.translate(Math.sin(self.t * 90) * m, Math.cos(self.t * 77) * m); }
      drawBackground(); drawZone(); drawBatter(); drawBall(); drawRing();
      drawHUD(); drawNote(); drawChat(); drawButtons(); drawHint(); drawResult(); drawNewBatter(); drawOver();
      ctx.restore();
      if (opts.footer) { ctx.save(); ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0); txt(ctx, opts.footer, 20, 706, 13, 'rgba(239,239,239,0.45)', 400); ctx.restore(); }
    }

    // ---------- 입력 ----------
    function toLocal(ev) {
      var rect = canvas.getBoundingClientRect();
      return { x: (ev.clientX - rect.left) * W / rect.width, y: (ev.clientY - rect.top) * H / rect.height };
    }
    function hit(b, p) { return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h; }
    function cellAt(p) {
      var c = Math.floor((p.x - ZONE.x0) / ZONE.cell), r = Math.floor((p.y - ZONE.y0) / ZONE.cell);
      return (r >= 0 && r < 5 && c >= 0 && c < 5) ? { r: r, c: c } : null;
    }
    function savePng() {
      var cv = document.createElement('canvas'); cv.width = 1080; cv.height = 1350;
      drawReportCard(cv.getContext('2d'), self.report, imgs);
      var a = document.createElement('a'); a.download = 'got-read-report.png'; a.href = cv.toDataURL('image/png'); a.click(); self.saved = true;
    }
    function onDown(ev) {
      var p = toLocal(ev);
      if (self.phase === 'over') { if (hit(END_BTNS.again, p)) restart(); else if (hit(END_BTNS.save, p)) savePng(); return; }
      if (self.phase === 'ring') { release(); return; }
      if (hit(MODE_BTN, p)) { restart(self.g.mode === 'quick' ? 'inning' : 'quick'); return; }
      for (var i = 0; i < 4; i++) if (hit(BTN[i], p)) { chooseType(i); return; }
      var c = cellAt(p); if (c) aimAt(c.r, c.c);
    }
    if (self.interactive) {
      canvas.addEventListener('pointerdown', function (ev) { ev.preventDefault(); onDown(ev); });
      canvas.addEventListener('pointermove', function (ev) { self.hover = cellAt(toLocal(ev)); });
      window.addEventListener('keydown', function (ev) {
        if (ev.key >= '1' && ev.key <= '4') chooseType(+ev.key - 1);
        else if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); if (self.phase === 'ring') release(); else if (self.phase === 'ready') aimAt((self.hover || { r: 2 }).r, (self.hover || { c: 2 }).c); }
        else if ((ev.key === 'r' || ev.key === 'R') && self.phase === 'over') restart();
        else if (ev.key.indexOf('Arrow') === 0 && self.phase === 'ready') {
          var h = self.hover || { r: 2, c: 2 }, d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[ev.key];
          self.hover = { r: clamp(h.r + d[0], 0, 4), c: clamp(h.c + d[1], 0, 4) }; ev.preventDefault();
        }
      });
    }

    self.step = step; self.draw = draw;
    self.act = function (a) {   // 재생용 입력: {type:'pick', v} {type:'aim', r, c} {type:'release', acc}
      if (a.type === 'pick') chooseType(a.v);
      else if (a.type === 'aim') aimAt(a.r, a.c);
      else if (a.type === 'release') release(a.acc);
      else if (a.type === 'hover') self.hover = { r: a.r, c: a.c };
    };
    self.instantPitch = instantPitch; self.restart = restart; self.ringRadius = ringRadius;
    return self;
  }

  // 투구 습관 리포트 카드(1080×1350)
  function drawReportCard(ctx, R, imgs) {
    var w = 1080, h = 1350;
    ctx.save();
    ctx.fillStyle = '#151515'; ctx.fillRect(0, 0, w, h);
    if (imgs && imgs.batter_idle) { ctx.globalAlpha = 0.18; var im = imgs.batter_idle, ih = 900, iw = ih * im.width / im.height; ctx.drawImage(im, w - iw + 120, h - ih + 40, iw, ih); ctx.globalAlpha = 1; }
    ctx.fillStyle = '#b11226'; ctx.fillRect(0, 0, w, 14);
    txt(ctx, '내 투구 습관 리포트', 80, 130, 40, '#8c8c8c', 800);
    txt(ctx, '읽혔다!', 80, 230, 84, '#efefef', 800);
    txt(ctx, '별명', 80, 340, 28, '#8c8c8c', 700);
    var nick = R ? R.nickname : '-';
    txt(ctx, nick, 80, 420, nick.length > 12 ? 58 : 70, '#4cc3e6', 800);
    txt(ctx, 'AI가 구종을 맞힌 비율', 80, 530, 28, '#8c8c8c', 700);
    var acc = R ? Math.round(R.aiTypeAcc * 100) : 0;
    txt(ctx, acc + '%', 80, 640, 110, acc >= 50 ? '#ff5a6e' : '#efefef', 800);
    txt(ctx, 'AI가 찾아낸 내 버릇', 80, 760, 28, '#8c8c8c', 700);
    var top = R && R.top.length ? R.top : ['뚜렷한 버릇 없음'];
    top.forEach(function (s, i) { txt(ctx, (i + 1) + '. ' + s, 80, 830 + i * 64, 40, '#efefef', 700); });
    txt(ctx, '결정구  ' + (R ? R.bestPitch : '-'), 80, 1100, 40, '#efefef', 800);
    txt(ctx, '점수 ' + (R ? R.score : 0) + ' · 공 ' + (R ? R.pitches : 0) + '개 · 역으로 읽기 ' + (R ? R.reverses : 0) + '번', 80, 1170, 30, '#8c8c8c', 400);
    txt(ctx, '읽혔다! — AI 타자와 벌이는 1분 수싸움', 80, 1290, 26, '#8c8c8c', 400);
    ctx.restore();
  }

  function loadImages(map, done) {
    var out = {}, keys = Object.keys(map), left = keys.length;
    if (!left) return done(out);
    keys.forEach(function (k) {
      var im = new Image(); im.onload = function () { out[k] = im; if (--left === 0) done(out); };
      im.onerror = function () { if (--left === 0) done(out); }; im.src = map[k];
    });
  }

  root.GotReadGame = { create: create, drawReportCard: drawReportCard, loadImages: loadImages, W: W, H: H, ZONE: ZONE, cellCenter: cellCenter };
})(typeof window !== 'undefined' ? window : globalThis);
