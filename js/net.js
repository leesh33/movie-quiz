/* 더코 — 네트워크 계층
 * ─────────────────────────────────────────────────────────
 *  · Supabase REST  : 접속자 기록 · 전체 랭킹 · 도전장 짧은 코드
 *  · Supabase Realtime(WebSocket) : 실시간 방 대결 (Broadcast + Presence)
 *
 *  라이브러리 없이 동작하도록 Realtime 프로토콜(Phoenix)을 직접 다룹니다.
 *  실패해도 퀴즈 본체는 그대로 돌아가고, 부가 기능만 조용히 안내합니다.
 */
window.ThekoNet = (function () {
  "use strict";

  var REST = "https://zdcdvjlssncsawpqsjwe.supabase.co";
  var KEY = "sb_publishable_pLkbspw3eIAOO41uVSr-tA_9Asecqzq";
  var WS_URL = "wss://zdcdvjlssncsawpqsjwe.supabase.co/realtime/v1/websocket?apikey=" + KEY + "&vsn=1.0.0";
  var VISITOR_KEY = "theko.visitor.v1";
  var TIMEOUT = 8000;

  /* ───────── 공통 ───────── */

  function rand(n) {
    var chars = "abcdefghijkmnpqrstuvwxyz23456789";
    var s = "";
    for (var i = 0; i < n; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
  }

  function visitorId() {
    var id = "";
    try { id = localStorage.getItem(VISITOR_KEY) || ""; } catch (e) { id = ""; }
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = "v" + Date.now().toString(36) + rand(12);
      try { localStorage.setItem(VISITOR_KEY, id); } catch (e) { /* 저장 막힘 */ }
    }
    return id;
  }

  function rpc(name, body) {
    if (typeof fetch !== "function") return Promise.reject(new Error("offline"));
    var ctrl = null;
    var timer = null;
    var opts = {
      method: "POST",
      headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    };
    if (typeof AbortController === "function") {
      ctrl = new AbortController();
      opts.signal = ctrl.signal;
      timer = setTimeout(function () { ctrl.abort(); }, TIMEOUT);
    }
    return fetch(REST + "/rest/v1/rpc/" + name, opts).then(function (res) {
      if (timer) clearTimeout(timer);
      return res.text().then(function (raw) {
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var err = new Error((data && (data.message || data.hint)) || ("HTTP " + res.status));
          err.status = res.status;
          err.body = data;
          throw err;
        }
        return data;
      });
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw e;
    });
  }

  /* ───────── 접속자 · 랭킹 · 도전장 ───────── */

  var tracked = false;
  function trackVisit() {
    if (tracked) return Promise.resolve(null);
    tracked = true;
    return rpc("app_visit_track", { p_app_id: "theko", p_visitor_id: visitorId() })
      .catch(function () { return null; });
  }

  function submitScore(entry) {
    return rpc("theko_lb_submit", {
      p_board: entry.board,
      p_visitor_id: visitorId(),
      p_nickname: entry.nickname,
      p_score: entry.score,
      p_correct: entry.correct,
      p_total: entry.total,
      p_streak: entry.streak,
      p_seconds: Math.round((entry.seconds || 0) * 100) / 100,
      p_genre: entry.genre || "all"
    });
  }

  function board(name, limit) {
    return rpc("theko_lb_list", {
      p_board: name,
      p_limit: limit || 20,
      p_visitor_id: visitorId()
    });
  }

  function createChallenge(payload) {
    return rpc("theko_challenge_create", { p_payload: payload });
  }

  function getChallenge(code) {
    return rpc("theko_challenge_get", { p_code: code });
  }

  /* ───────── Realtime (Broadcast + Presence) ───────── */

  function Room(code, opts) {
    this.code = String(code || "").toUpperCase();
    this.topic = "realtime:theko:room:" + this.code;
    this.opts = opts || {};
    this.clientId = "c" + rand(12);
    this.ref = 0;
    this.joinRef = null;
    this.ws = null;
    this.joined = false;
    this.closed = false;
    this.retries = 0;
    this.players = {};
    this.heartbeat = null;
    this.reconnectTimer = null;
  }

  Room.prototype.emit = function (name, args) {
    if (typeof this.opts[name] === "function") this.opts[name].apply(null, args || []);
  };

  Room.prototype.connect = function () {
    if (this.closed) return;
    var self = this;
    self.emit("onStatus", ["connecting"]);
    var ws;
    try {
      ws = new WebSocket(WS_URL);
    } catch (e) {
      self.emit("onStatus", ["error"]);
      return;
    }
    this.ws = ws;

    ws.addEventListener("open", function () { self.join(); });
    ws.addEventListener("message", function (ev) {
      var msg = null;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      self.handle(msg);
    });
    ws.addEventListener("close", function () { self.onClose(); });
    ws.addEventListener("error", function () { /* close 이벤트가 뒤따른다 */ });
  };

  Room.prototype.send = function (event, payload, withJoin) {
    if (!this.ws || this.ws.readyState !== 1) return false;
    this.ref += 1;
    var frame = { topic: this.topic, event: event, payload: payload, ref: String(this.ref) };
    if (withJoin && this.joinRef) frame.join_ref = this.joinRef;
    try { this.ws.send(JSON.stringify(frame)); } catch (e) { return false; }
    return true;
  };

  Room.prototype.join = function () {
    var self = this;
    if (!this.ws || this.ws.readyState !== 1) return;
    this.ref += 1;
    this.joinRef = String(this.ref);
    var frame = {
      topic: this.topic,
      event: "phx_join",
      payload: {
        config: {
          broadcast: { self: false, ack: false },
          presence: { key: this.clientId },
          private: false
        }
      },
      ref: this.joinRef,
      join_ref: this.joinRef
    };
    try { this.ws.send(JSON.stringify(frame)); } catch (e) { return; }

    clearInterval(this.heartbeat);
    this.heartbeat = setInterval(function () {
      if (!self.ws || self.ws.readyState !== 1) return;
      self.send("heartbeat", {}, false);
    }, 25000);
  };

  Room.prototype.track = function (state) {
    var payload = state || {};
    payload.nickname = this.opts.nick || payload.nickname || "참가자";
    payload.host = !!this.opts.host;
    this.send("presence", { type: "presence", event: "track", payload: payload }, true);
  };

  Room.prototype.broadcast = function (event, data) {
    return this.send("broadcast", { type: "broadcast", event: event, payload: data || {} }, true);
  };

  Room.prototype.handle = function (msg) {
    var self = this;
    var event = msg.event;
    var payload = msg.payload || {};

    if (event === "phx_reply") {
      if (payload.status === "ok" && String(msg.ref) === String(self.joinRef)) {
        self.joined = true;
        self.retries = 0;
        self.emit("onStatus", ["online"]);
        self.track(self.opts.state || {});
      } else if (payload.status === "error") {
        self.emit("onStatus", ["error"]);
      }
      return;
    }

    if (event === "phx_error" || event === "phx_close") {
      self.onClose();
      return;
    }

    if (event === "presence_state") {
      self.applyState(payload);
      return;
    }

    if (event === "presence_diff") {
      var joins = payload.joins || {};
      var leaves = payload.leaves || {};
      Object.keys(leaves).forEach(function (key) {
        if (joins[key]) return;
        delete self.players[key];
      });
      Object.keys(joins).forEach(function (key) {
        self.players[key] = self.toPlayer(key, joins[key]);
      });
      self.emit("onPlayers", [self.playerList()]);
      return;
    }

    if (event === "broadcast") {
      self.emit("onEvent", [payload.event, payload.payload || {}]);
    }
  };

  Room.prototype.toPlayer = function (key, entry) {
    var meta = (entry && entry.metas && entry.metas[0]) || {};
    return {
      key: key,
      self: key === this.clientId,
      nick: meta.nickname || "참가자",
      host: !!meta.host,
      joinedAt: Number(meta.joinedAt) || 0,
      state: meta
    };
  };

  Room.prototype.applyState = function (state) {
    var self = this;
    var next = {};
    Object.keys(state || {}).forEach(function (key) {
      next[key] = self.toPlayer(key, state[key]);
    });
    this.players = next;
    this.emit("onPlayers", [this.playerList()]);
  };

  Room.prototype.playerList = function () {
    var self = this;
    return Object.keys(this.players).map(function (k) { return self.players[k]; })
      .sort(function (a, b) {
        if (a.self !== b.self) return a.self ? -1 : 1;
        if (a.host !== b.host) return a.host ? -1 : 1;
        return (a.joinedAt || 0) - (b.joinedAt || 0);
      });
  };

  Room.prototype.onClose = function () {
    if (this.closed) return;
    var self = this;
    this.joined = false;
    clearInterval(this.heartbeat);
    this.emit("onStatus", ["offline"]);
    if (this.retries >= 3) {
      this.emit("onStatus", ["lost"]);
      return;
    }
    this.retries += 1;
    clearTimeout(this.reconnectTimer);
    var wait = 500 * this.retries + 200;
    this.reconnectTimer = setTimeout(function () {
      if (self.closed) return;
      self.connect();
    }, wait);
  };

  Room.prototype.close = function () {
    this.closed = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.reconnectTimer);
    if (this.ws && this.ws.readyState === 1) {
      try { this.ws.close(); } catch (e) { /* 무시 */ }
    }
    this.players = {};
  };

  return {
    visitorId: visitorId,
    trackVisit: trackVisit,
    submitScore: submitScore,
    board: board,
    createChallenge: createChallenge,
    getChallenge: getChallenge,
    room: function (code, opts) { return new Room(code, opts); }
  };
})();
