/* 읽혔다! — AI 타자의 머리.
 * 서버·API 키 없이 브라우저 안에서 도는 작은 학습 모델이다(생성형 AI 아님).
 * 다음 공의 (구종 4 × 코스 구역 9 = 36가지)를 확률로 예측한다.
 * 예측기 4개: 전체 빈도 · 볼카운트별 · 직전 구종 다음 · 타석 안 몇 번째 공.
 * 예측기마다 맞힌 만큼 가중치가 오른다(곱셈 가중치). 표본이 적으면 평균 쪽으로 당긴다. */
(function (root) {
  'use strict';
  var NT = 4, NR = 9, NJ = 36;
  var TYPE_NAMES = ['직구', '슬라이더', '커브', '체인지업'];
  var COL_NAMES = ['바깥쪽', '가운데', '몸쪽']; // 타자는 화면 오른쪽(좌타석)에 선다
  var ROW_NAMES = ['높은', '', '낮은'];

  // 5×5 칸(row, col) → 3×3 구역. 0–1 / 2 / 3–4
  function band(i) { return i <= 1 ? 0 : (i === 2 ? 1 : 2); }
  function regionOf(row, col) { return band(row) * 3 + band(col); }
  function regionName(rg) {
    var r = Math.floor(rg / 3), c = rg % 3;
    if (r === 1 && c === 1) return '한가운데';
    if (r === 1) return COL_NAMES[c];
    if (c === 1) return (r === 0 ? '높은' : '낮은') + ' 가운데';
    return COL_NAMES[c] + ' ' + ROW_NAMES[r];
  }

  function Table() { this.map = {}; }
  Table.prototype.get = function (k) {
    var e = this.map[k];
    if (!e) { e = this.map[k] = { n: 0, t: new Float64Array(NT), r: new Float64Array(NR), j: new Float64Array(NJ) }; }
    return e;
  };

  var PRED_KINDS = ['all', 'count', 'prev', 'seq'];
  function ctxKey(kind, c) {
    if (kind === 'all') return '*';
    if (kind === 'count') return 's' + c.strikes + 'b' + Math.min(c.balls, 2);
    if (kind === 'prev') return c.prevType < 0 ? 'none' : 'p' + c.prevType;
    return 'n' + Math.min(c.pitchNo, 3);
  }

  function Model() {
    this.tables = PRED_KINDS.map(function () { return new Table(); });
    this.w = [1, 1, 1, 1];
    this.seen = 0;
  }

  Model.prototype.predictOne = function (i, c) {
    var e = this.tables[i].map[ctxKey(PRED_KINDS[i], c)];
    var out = new Float64Array(NJ);
    if (!e || e.n === 0) { for (var j = 0; j < NJ; j++) out[j] = 1 / NJ; return out; }
    var a = 1.5, b = 2.0, s = 0;
    for (var t = 0; t < NT; t++) {
      var pt = (e.t[t] + a / NT) / (e.n + a);
      for (var r = 0; r < NR; r++) {
        var pr = (e.r[r] + a / NR) / (e.n + a);
        var k = t * NR + r;
        out[k] = (e.j[k] + b * pt * pr) / (e.n + b);
        s += out[k];
      }
    }
    for (j = 0; j < NJ; j++) out[j] /= s;
    return out;
  };

  // trust: 0이면 아무것도 모르는 타자, 1이면 더그아웃 노트를 그대로 믿는 타자
  Model.prototype.predict = function (c, trust) {
    var parts = [], ws = 0, P = new Float64Array(NJ), i, j;
    for (i = 0; i < 4; i++) { parts.push(this.predictOne(i, c)); ws += this.w[i]; }
    for (i = 0; i < 4; i++) for (j = 0; j < NJ; j++) P[j] += parts[i][j] * this.w[i] / ws;
    if (trust === undefined) trust = 1;
    for (j = 0; j < NJ; j++) P[j] = trust * P[j] + (1 - trust) / NJ;
    var pt = new Float64Array(NT), pr = new Float64Array(NR);
    for (j = 0; j < NJ; j++) { pt[Math.floor(j / NR)] += P[j]; pr[j % NR] += P[j]; }
    var gt = 0; for (i = 1; i < NT; i++) if (pt[i] > pt[gt]) gt = i;
    var gr = 0; for (i = 1; i < NR; i++) if (P[gt * NR + i] > P[gt * NR + gr]) gr = i;
    return { joint: P, type: pt, region: pr, guessType: gt, guessRegion: gr, conf: pt[gt], parts: parts };
  };

  Model.prototype.learn = function (c, type, rg, parts) {
    var k = type * NR + rg, i;
    if (parts) {
      var ws = 0;
      for (i = 0; i < 4; i++) { this.w[i] *= Math.pow(parts[i][k] * NJ, 0.5); ws += this.w[i]; }
      for (i = 0; i < 4; i++) this.w[i] = Math.max(0.05, this.w[i] / ws * 4);
    }
    for (i = 0; i < 4; i++) {
      var e = this.tables[i].get(ctxKey(PRED_KINDS[i], c));
      e.n += 1; e.t[type] += 1; e.r[rg] += 1; e.j[k] += 1;
    }
    this.seen++;
  };

  // 지금 모델이 가장 강하게 붙잡은 버릇 하나 → 타자의 한마디·리포트에 쓴다
  Model.prototype.habits = function () {
    var out = [];
    for (var i = 0; i < 4; i++) {
      var m = this.tables[i].map;
      for (var key in m) {
        var e = m[key]; if (e.n < 3) continue;
        var bt = 0; for (var t = 1; t < NT; t++) if (e.t[t] > e.t[bt]) bt = t;
        var share = e.t[bt] / e.n;
        var br = 0; for (var r = 1; r < NR; r++) if (e.r[r] > e.r[br]) br = r;
        var rshare = e.r[br] / e.n;
        out.push({ kind: PRED_KINDS[i], key: key, n: e.n, type: bt, share: share, region: br, rshare: rshare,
          score: (Math.max(share, rshare) - 0.3) * Math.min(e.n, 8) * (PRED_KINDS[i] === 'all' ? 0.7 : 1) });
      }
    }
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  };

  function habitLine(h) {
    var T = TYPE_NAMES[h.type];
    var useRegion = h.rshare > h.share + 0.1;
    var what = useRegion ? regionName(h.region) + ' 공' : T;
    if (h.kind === 'count') {
      var s = +h.key[1];
      if (s === 2) return '2스트라이크면 ' + what + ' 맞죠?';
      if (s === 0 && h.key[3] === '2') return '볼 몰리면 ' + what + ' 오잖아요.';
      if (s === 0) return '카운트 잡을 땐 ' + what + ' 맞죠?';
      return '1스트라이크 뒤엔 ' + what + '?';
    }
    if (h.kind === 'seq') {
      if (h.key === 'n0') return '초구는 늘 ' + what + '던데요?';
      return (+h.key[1] + 1) + '구째는 ' + what + ', 맞죠?';
    }
    if (h.kind === 'prev') {
      if (h.key === 'none') return '첫 공은 ' + what + '죠?';
      return TYPE_NAMES[+h.key[1]] + ' 다음엔 ' + what + '!';
    }
    return what + ', 너무 자주 보여요.';
  }
  function habitLabel(h) {
    var T = h.rshare > h.share + 0.1 ? regionName(h.region) + ' 공' : TYPE_NAMES[h.type];
    var pct = Math.round(100 * Math.max(h.share, h.rshare));
    if (h.kind === 'count') { var s = +h.key[1]; return (s === 2 ? '2스트라이크' : s === 1 ? '1스트라이크' : '노스트라이크') + ' → ' + T + ' ' + pct + '%'; }
    if (h.kind === 'seq') return (h.key === 'n0' ? '초구' : (+h.key[1] + 1) + '구째') + ' → ' + T + ' ' + pct + '%';
    if (h.kind === 'prev') return (h.key === 'none' ? '첫 공' : TYPE_NAMES[+h.key[1]] + ' 다음') + ' → ' + T + ' ' + pct + '%';
    return '전체 ' + T + ' ' + pct + '%';
  }

  var api = { Model: Model, regionOf: regionOf, regionName: regionName, TYPE_NAMES: TYPE_NAMES,
    habitLine: habitLine, habitLabel: habitLabel, NT: NT, NR: NR, NJ: NJ };
  root.GotReadAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
