/* 읽혔다! — 규칙(화면과 무관). 같은 seed와 같은 입력이면 같은 결과가 나온다. */
(function (root) {
  'use strict';
  var AI = root.GotReadAI || (typeof require !== 'undefined' ? require('./ai.js') : null);

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 타자 3종. trust = 더그아웃 노트를 얼마나 믿고 노리나(= 배우는 빠르기)
  var BATTERS = [
    { id: 'eye', name: '선구안', role: '1번', band: '#4cc3e6', trust: 0.55, chase: 0.07, power: 0.55, line: '볼은 안 쳐요. 천천히 볼게요.' },
    { id: 'rookie', name: '신인', role: '9번', band: '#efefef', trust: 0.18, chase: 0.34, power: 0.5, line: '저… 아무거나 칠게요!' },
    { id: 'slugger', name: '노림수', role: '4번', band: '#b11226', trust: 1.0, chase: 0.22, power: 1.35, line: '앞에서 다 봤어요.' }
  ];
  // 구종별 제구 난도(타이밍이 어긋날 때 옆 칸으로 흐르는 정도)와 비행 시간
  var PITCH = [
    { drift: 0.55, flight: 0.46, ring: 1.05 },
    { drift: 0.85, flight: 0.52, ring: 0.95 },
    { drift: 1.05, flight: 0.6, ring: 0.85 },
    { drift: 0.75, flight: 0.62, ring: 0.95 }
  ];

  function isStrikeCell(r, c) { return r >= 1 && r <= 3 && c >= 1 && c <= 3; }

  function newGame(seed, mode) {
    var g = {
      seed: seed, rand: rng(seed), mode: mode || 'quick',
      model: new AI.Model(),
      lineup: [0, 1, 2], batterIdx: 0, battersFaced: 0,
      balls: 0, strikes: 0, outs: 0, runs: 0, pitchNo: 0, prevType: -1,
      score: 0, history: [], atBats: [], readWindow: [], over: false, chat: null
    };
    g.chat = BATTERS[g.lineup[0]].line;
    return g;
  }
  function currentBatter(g) { return BATTERS[g.lineup[g.batterIdx % g.lineup.length]]; }
  function ctxOf(g) { return { balls: g.balls, strikes: g.strikes, prevType: g.prevType, pitchNo: g.pitchNo }; }

  // 던지기 전 AI의 노림(화면에는 던진 뒤에 열린다)
  function aiGuess(g) { return g.model.predict(ctxOf(g), currentBatter(g).trust); }

  // 한 구를 판정한다. aim = {r, c}(5×5), acc = 타이밍 정확도 0~1
  function resolvePitch(g, type, aim, acc) {
    var R = g.rand, B = currentBatter(g), ctx = ctxOf(g);
    var pred = g.model.predict(ctx, B.trust);
    var gt = pred.guessType, gr = pred.guessRegion;

    // 1) 제구: 정확할수록 찍은 칸
    var row = aim.r, col = aim.c;
    var miss = (1 - acc) * PITCH[type].drift;
    if (R() < miss) {
      var dir = Math.floor(R() * 4);
      if (type === 2 && R() < 0.5) dir = 1;                 // 커브는 아래로
      if (type === 1 && R() < 0.5) dir = 3;                 // 슬라이더는 바깥으로
      var dr = [-1, 1, 0, 0][dir], dc = [0, 0, -1, 1][dir];
      var steps = (acc < 0.3 && R() < 0.5) ? 2 : 1;
      row = Math.max(0, Math.min(4, row + dr * steps));
      col = Math.max(0, Math.min(4, col + dc * steps));
    }
    var rg = AI.regionOf(row, col);
    var strike = isStrikeCell(row, col);
    var center = (row === 2 && col === 2);
    var corner = (row === 1 || row === 3) && (col === 1 || col === 3);

    // 2) 노림이 맞았나
    var typeHit = gt === type;
    var gR = Math.floor(gr / 3), gC = gr % 3, aR = Math.floor(rg / 3), aC = rg % 3;
    var regDist = Math.abs(gR - aR) + Math.abs(gC - aC);
    var regHit = regDist === 0, regNear = regDist === 1;
    var sure = pred.conf;                                   // 확신이 클수록 노림에 크게 건다
    var fooledSpeed = (gt === 0 && type === 3) || (gt === 3 && type === 0);

    // 3) 스윙 여부
    var swingP;
    if (strike) swingP = 0.42 + (typeHit ? 0.2 : 0) + (g.strikes === 2 ? 0.32 : g.strikes === 1 ? 0.12 : 0) + (center ? 0.15 : 0);
    else swingP = B.chase + (typeHit ? 0.22 * sure * 2 : 0) + (g.strikes === 2 ? 0.14 : 0) + (regNear || regHit ? 0.06 : 0);
    var swing = R() < Math.min(0.97, swingP);

    // 4) 타격 질
    var q = 0;
    if (swing) {
      q = 0.22 + (typeHit ? 0.22 + 0.35 * sure : -0.05) + (regHit ? 0.24 : regNear ? 0.1 : -0.06)
        + (center ? 0.3 : 0) - (corner ? 0.1 : 0) - (strike ? 0 : 0.28)
        - (type !== 0 ? 0.12 * acc : 0.04 * acc) - (fooledSpeed ? 0.18 : 0)
        - (!typeHit && sure > 0.5 ? 0.12 : 0);
    }
    var outcome;
    if (!swing) outcome = strike ? 'called' : 'ball';
    else {
      var whiffP = Math.max(0.04, Math.min(0.85, 0.5 - q));
      var x = R();
      if (x < whiffP) outcome = 'whiff';
      else {
        var y = R();
        var hrP = Math.max(0, q - 0.55) * 0.55 * B.power;
        var hitP = Math.max(0.04, 0.12 + 0.42 * q) * (0.7 + 0.3 * B.power);
        var foulP = 0.44;
        if (y < hrP) outcome = 'hr';
        else if (y < hrP + hitP) outcome = 'hit';
        else if (y < hrP + hitP + foulP) outcome = 'foul';
        else outcome = 'out';
      }
    }

    // 5) 볼카운트·결과
    var before = { balls: g.balls, strikes: g.strikes, outs: g.outs };
    var ended = null;
    if (outcome === 'ball') { g.balls++; if (g.balls >= 4) ended = 'walk'; }
    else if (outcome === 'called' || outcome === 'whiff') { g.strikes++; if (g.strikes >= 3) ended = 'k'; }
    else if (outcome === 'foul') { if (g.strikes < 2) g.strikes++; }
    else ended = outcome; // hit, hr, out

    // 역읽기: AI가 확신(50%+)한 구종을 깨서 헛스윙·삼진·범타
    var recent = g.history.slice(-3).filter(function (h) { return h.type === gt; }).length;
    var reverse = !typeHit && sure >= 0.5 && recent >= 2 && (outcome === 'whiff' || outcome === 'called' || outcome === 'out');

    var pts = 0;
    if (ended === 'k') pts += 300; else if (ended === 'out') pts += 150;
    else if (ended === 'hit') pts -= 100; else if (ended === 'hr') pts -= 300; else if (ended === 'walk') pts -= 50;
    if (reverse) pts += 200;
    g.score += pts;

    var readScore = (typeHit ? 0.6 : 0) + (regHit ? 0.4 : regNear ? 0.15 : 0);
    g.readWindow.push(readScore); if (g.readWindow.length > 15) g.readWindow.shift();

    var res = {
      n: g.history.length + 1, batter: B.id, type: type, aim: aim, row: row, col: col, region: rg, acc: acc,
      strike: strike, swing: swing, outcome: outcome, ended: ended, reverse: reverse, points: pts,
      guessType: gt, guessRegion: gr, conf: sure, typeHit: typeHit, regHit: regHit, before: before,
      typeProb: Array.prototype.slice.call(pred.type), regionProb: Array.prototype.slice.call(pred.region),
      countAfter: null
    };
    g.model.learn(ctx, type, rg, pred.parts);
    g.history.push(res);
    g.prevType = type; g.pitchNo++;

    if (ended) {
      if (ended === 'k' || ended === 'out') g.outs++;
      if (ended === 'hr') g.runs += 1 + (g.onBase || 0), g.onBase = 0;
      else if (ended === 'hit' || ended === 'walk') { g.onBase = (g.onBase || 0) + 1; if (g.onBase > 3) { g.runs++; g.onBase = 3; } }
      g.atBats.push({ batter: B.id, result: ended, pitches: g.pitchNo });
      g.balls = 0; g.strikes = 0; g.pitchNo = 0; g.battersFaced++; g.batterIdx++;
      if (g.mode === 'quick' && g.battersFaced >= 3) g.over = true;
      if (g.mode === 'inning' && (g.outs >= 3 || g.runs >= 3)) g.over = true;
      var nb = currentBatter(g);
      var hb = g.model.habits()[0];
      g.chat = (hb && hb.score > 1.2 && nb.trust > 0.3) ? AI.habitLine(hb) : nb.line;
    } else {
      var h = g.model.habits()[0];
      if (res.typeHit && (outcome === 'hit' || outcome === 'hr' || outcome === 'foul') && h && h.score > 0.8 && B.trust > 0.3) g.chat = AI.habitLine(h);
      else if (reverse) g.chat = '어? ' + AI.TYPE_NAMES[gt] + '인 줄…';
      else g.chat = null;
    }
    res.countAfter = { balls: g.balls, strikes: g.strikes, outs: g.outs };
    var hb2 = g.model.habits()[0];
    res.reaction = reverse ? '어? ' + AI.TYPE_NAMES[gt] + '인 줄…'
      : (typeHit && (outcome === 'hit' || outcome === 'hr') && B.trust > 0.3 && hb2 && hb2.score > 0.8) ? AI.habitLine(hb2) : null;
    return res;
  }

  function readPct(g) {
    if (!g.readWindow.length) return 0;
    var s = 0; for (var i = 0; i < g.readWindow.length; i++) s += g.readWindow[i];
    return s / g.readWindow.length;
  }

  // 끝난 뒤 투구 습관 리포트
  function report(g) {
    var H = g.history, n = H.length;
    var typeHits = H.filter(function (h) { return h.typeHit; }).length;
    var habits = g.model.habits().filter(function (h) { return h.share >= 0.5 || h.rshare >= 0.5; });
    var seen = {}, top = [];
    for (var i = 0; i < habits.length && top.length < 3; i++) {
      var lab = AI.habitLabel(habits[i]); if (seen[lab]) continue; seen[lab] = 1; top.push(lab);
    }
    var kBy = [0, 0, 0, 0];
    H.forEach(function (h) { if (h.ended === 'k' || h.ended === 'out') kBy[h.type]++; });
    var best = kBy.indexOf(Math.max.apply(null, kBy));
    var nick;
    var hb = habits[0];
    if (hb) {
      var T = hb.rshare > hb.share + 0.1 ? AI.regionName(hb.region) : AI.TYPE_NAMES[hb.type];
      if (hb.kind === 'count' && hb.key[1] === '2') nick = '2스트라이크 ' + T + ' 장인';
      else if (hb.kind === 'seq' && hb.key === 'n0') nick = '초구 ' + T + ' 고집쟁이';
      else if (hb.kind === 'prev') nick = AI.TYPE_NAMES[+hb.key[1] || 0] + '→' + T + ' 공식파';
      else nick = T + ' 사랑꾼';
    } else nick = '읽히지 않는 투수';
    var reverses = H.filter(function (h) { return h.reverse; }).length;
    return {
      pitches: n, aiTypeAcc: n ? typeHits / n : 0, top: top, nickname: nick,
      bestPitch: Math.max.apply(null, kBy) > 0 ? AI.TYPE_NAMES[best] : '-', reverses: reverses,
      score: g.score, atBats: g.atBats.slice(), runs: g.runs, outs: g.outs
    };
  }

  var api = { rng: rng, BATTERS: BATTERS, PITCH: PITCH, newGame: newGame, currentBatter: currentBatter,
    aiGuess: aiGuess, resolvePitch: resolvePitch, readPct: readPct, report: report, isStrikeCell: isStrikeCell };
  root.GotReadCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
