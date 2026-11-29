/* 더코 — 한국·해외 영화 명대사·명장면 퀴즈 (정적 웹 앱, 의존성 없음)
 * ─────────────────────────────────────────────────────────
 *  · 일반 퀴즈 (명대사 · 명장면 · 혼합) 10문제
 *  · 🔥 서든데스 — 목숨 3개, 문제당 15초, 틀릴 때까지
 *  · 🔗 비동기 도전장 — 같은 10문제로 승부 (?c=코드 / ?challenge=압축본)
 *  · ⚡ 실시간 방 대결 — 6자리 코드 + 초대 링크 (?room=코드)
 *  · 🏆 전체 랭킹 (일반 / 서든데스)
 */
(function () {
  "use strict";

  var DATA = window.THEKO_DATA;
  var NET = window.ThekoNet;
  var STORE_KEY = "theko.stats.v1";
  var NICK_KEY = "theko.nick.v1";

  var ROUND = 10;
  var POINTS = 10;
  var SUDDEN_LIVES = 3;
  var SUDDEN_SECONDS = 15;
  var REVEAL_SECONDS = 5;
  var ROOM_CAP = 4;          /* 실시간 방 정원 */
  var ROOM_SECONDS = 5;      /* 방 대결 문제당 제한시간 */
  var CHAT_MAX = 120;        /* 대기실 채팅 한 메시지 최대 글자 */
  var CHAT_KEEP = 60;        /* 대기실 채팅 보관 개수 */

  /* 방 초대 공유 문구 — {code} 자리에 방 코드가 들어간다 */
  var INVITE_TEXT = "🍿 [더코] 나랑 영화 명대사 대결할 사람? 최대 4명까지 들어올 수 있어! (방 코드 {code})";

  var MODES = [
    { id: "quote", emoji: "💬", name: "명대사", sub: "→ 영화", desc: "대사를 읽고 영화 맞히기" },
    { id: "scene", emoji: "🖼️", name: "명장면", sub: "→ 대사", desc: "장면을 보고 대사 맞히기" },
    { id: "mix", emoji: "🎲", name: "혼합", sub: "10문제", desc: "명대사 + 명장면 섞어서" },
    { id: "sudden", emoji: "🔥", name: "서든데스", sub: "목숨 3개", desc: "15초 안에! 틀리면 끝" }
  ];

  var SCREENS = [
    "screen-home", "screen-quiz", "screen-result",
    "screen-ch-intro", "screen-ch-result",
    "screen-room-entry", "screen-room", "screen-room-result",
    "screen-rank"
  ];

  var state = {
    mode: "quote",
    genre: "all",
    nick: "",
    roomMode: "mix",
    roomGenre: "all",
    rankBoard: "solo"
  };

  var run = null;            /* 진행 중인 판 */
  var lastResult = null;     /* 결과 화면·공유 카드용 */
  var roomSession = null;    /* 실시간 방 세션 */
  var pendingChallenge = null;

  var revealTimer = null;    /* 해설 팝업 자동 넘김 타이머 */
  var revealEnd = 0;
  var revealOpen = false;
  var advancing = false;     /* 중복 점프 방지 */

  var QMAP = {};
  DATA.questions.forEach(function (q) { QMAP[q.id] = q; });

  /* ───────── 저장소 ───────── */

  function loadStats() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveStats(stats) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(stats)); } catch (e) { /* 무시 */ }
  }

  function statKey(genre, mode) { return genre + ":" + mode; }

  function cleanNick(value) {
    var v = String(value == null ? "" : value);
    v = v.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, "");
    v = v.replace(/[\u0000-\u001f]/g, " ");
    v = v.replace(/\s+/g, " ").trim();
    return v.slice(0, 16);
  }

  function loadNick() {
    var n = "";
    try { n = localStorage.getItem(NICK_KEY) || ""; } catch (e) { n = ""; }
    return cleanNick(n);
  }

  function saveNick(n) {
    state.nick = n;
    try { localStorage.setItem(NICK_KEY, n); } catch (e) { /* 무시 */ }
    var inputs = ["room-nick", "rank-name-input"];
    inputs.forEach(function (id) {
      var input = el(id);
      if (input && input.value !== n) input.value = n;
    });
    var label = el("rank-name");
    if (label) label.textContent = n;
  }

  /* ───────── 유틸 ───────── */

  function el(id) { return document.getElementById(id); }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function genreName(id) {
    for (var i = 0; i < DATA.genres.length; i++) {
      if (DATA.genres[i].id === id) return DATA.genres[i].name;
    }
    return "전체";
  }

  function pool(genre, type) {
    return DATA.questions.filter(function (q) {
      var inGenre = genre === "all" || q.genre === genre;
      var inType = !type || q.type === type;
      return inGenre && inType;
    });
  }

  function roundSize(mode, genre) {
    if (mode === "sudden") return pool(genre).length;
    if (mode === "mix") return Math.min(ROUND, pool(genre).length);
    return Math.min(ROUND, pool(genre, mode).length);
  }

  function buildDeck(mode, genre) {
    var size = roundSize(mode, genre);
    if (mode === "sudden") return shuffle(pool(genre)).slice(0, size);
    if (mode === "mix") {
      var scenes = shuffle(pool(genre, "scene")).slice(0, Math.min(3, size));
      var quotes = shuffle(pool(genre, "quote")).slice(0, Math.max(0, size - scenes.length));
      return shuffle(quotes.concat(scenes));
    }
    return shuffle(pool(genre, mode)).slice(0, size);
  }

  function modeLabel(mode) {
    if (mode === "quote") return "명대사";
    if (mode === "scene") return "명장면";
    if (mode === "sudden") return "서든데스";
    return "혼합";
  }

  function correctAnswer(q) {
    return q.type === "quote" ? q.film : q.answer;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function secondsOf(results) {
    var ms = 0;
    results.forEach(function (r) { ms += r.ms || 0; });
    return Math.round(ms / 100) / 10;
  }

  function correctCount(results) {
    return results.filter(function (r) { return r.ok; }).length;
  }

  function fmtSecs(sec) {
    if (sec == null) return "—";
    if (sec < 60) return (Math.round(sec * 10) / 10) + "초";
    var m = Math.floor(sec / 60);
    var s = Math.round(sec - m * 60);
    return m + "분 " + s + "초";
  }

  function toast(message, nodeId) {
    var node = el(nodeId || "share-note");
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { node.hidden = true; }, 3200);
  }

  function base64url(text) {
    var bytes = new TextEncoder().encode(text);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function fromBase64url(code) {
    var b64 = String(code).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  /* ───────── 홈 화면 ───────── */

  function renderModes() {
    var wrap = el("mode-list");
    wrap.innerHTML = "";
    MODES.forEach(function (m) {
      var b = document.createElement("button");
      b.className = "mode" + (m.id === "sudden" ? " mode-sudden" : "");
      b.type = "button";
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(state.mode === m.id));
      b.innerHTML =
        '<span class="mode-emoji" aria-hidden="true">' + m.emoji + "</span>" +
        '<span class="mode-body"><span class="mode-name">' + m.name + '</span>' +
        '<span class="mode-sub">' + m.sub + "</span></span>" +
        '<span class="mode-check" aria-hidden="true"></span>';
      b.addEventListener("click", function () {
        state.mode = m.id;
        renderModes();
        renderGenres();
      });
      wrap.appendChild(b);
    });
    var desc = MODES.filter(function (m) { return m.id === state.mode; })[0];
    el("mode-desc").textContent = desc ? desc.desc : "";
  }

  function bestText(record, mode, compact) {
    if (!record || !record.plays) return "첫 도전";
    if (mode === "sudden") {
      var streak = record.bestStreak || record.maxCombo || 0;
      return streak ? "최고 " + streak + "연속" : "첫 도전";
    }
    if (compact) return "최고 " + record.best + "점";
    return "최고 " + record.best + "점 · " + record.bestAcc + "%";
  }

  function renderGenres() {
    var wrap = el("genre-list");
    var stats = loadStats();
    wrap.innerHTML = "";

    DATA.genres.forEach(function (g) {
      var size = roundSize(state.mode, g.id);
      var rec = stats[statKey(g.id, state.mode)];
      var b = document.createElement("button");
      b.type = "button";
      b.className = "genre" + (g.id === "all" ? " genre-all" : "");
      if (size === 0) b.dataset.empty = "true";

      if (g.id === "all") {
        b.innerHTML =
          '<span class="g-emoji" aria-hidden="true">' + g.emoji + "</span>" +
          '<span class="g-text"><span class="g-name">전체 랜덤 시작</span>' +
          '<span class="g-sub">' + bestText(rec, state.mode, "compact") + '</span></span>' +
          '<span class="g-count">' + size + "문제</span>" +
          '<span class="g-arrow" aria-hidden="true">▶</span>';
        b.title = g.name + " · " + g.desc;
      } else {
        b.innerHTML =
          '<span class="g-top"><span class="g-emoji" aria-hidden="true">' + g.emoji + "</span>" +
          '<span class="g-name">' + g.name + "</span></span>" +
          '<span class="g-meta"><span class="g-count">' + size + "문제</span>" +
          '<span class="g-best">' + bestText(rec, state.mode, "compact") + "</span></span>";
        b.title = g.name + " · " + g.desc;
      }

      b.addEventListener("click", function () {
        if (size === 0) return;
        startRound(g.id);
      });
      wrap.appendChild(b);
    });

    el("pool-count").textContent = roundSize(state.mode, state.genre) + "문제";
  }

  function renderTotalLine() {
    var q = pool("all", "quote").length;
    var s = pool("all", "scene").length;
    el("total-line").textContent =
      "총 " + DATA.questions.length + "문제 · 명대사 " + q + " · 명장면 " + s + " (한국·해외)";
  }

  /* ───────── 화면 전환 ───────── */

  function showScreen(id) {
    SCREENS.forEach(function (s) {
      var node = el(s);
      if (node) node.classList.toggle("active", s === id);
    });
    window.scrollTo(0, 0);
  }

  /* ───────── 퀴즈 엔진 ───────── */

  function startRound(genre) {
    state.genre = genre;
    var mode = state.mode;
    var deck = buildDeck(mode, genre);
    if (!deck.length) return;
    startQuiz({
      kind: mode === "sudden" ? "sudden" : "solo",
      mode: mode,
      genre: genre,
      deck: deck
    });
  }

  function startQuiz(cfg) {
    stopTimer();
    stopRoomClock();
    if (run) {
      clearTimeout(run.revealFallback);
      clearTimeout(run.roomRevealDelay);
    }
    run = {
      kind: cfg.kind,
      mode: cfg.mode || state.mode,
      genre: cfg.genre || "all",
      deck: cfg.deck,
      idx: 0,
      answered: false,
      hintUsed: false,
      score: 0,
      combo: 0,
      maxCombo: 0,
      lives: SUDDEN_LIVES,
      results: [],
      startedAt: Date.now(),
      qStart: Date.now(),
      challenge: cfg.challenge || null,
      room: cfg.room || null,
      peers: cfg.peers || null,
      matchKeys: cfg.matchKeys || [],
      pendingReveal: null,
      revealFallback: null,
      roomRevealDelay: null,
      roomTimer: null,
      roomDeadline: 0,
      finished: false,
      theirCorrect: 0,
      theirDone: false,
      themLeft: false,
      rankEntry: null,
      timer: null,
      timeLeft: SUDDEN_SECONDS
    };

    el("screen-quiz").classList.toggle("is-sudden", run.kind === "sudden");
    el("screen-quiz").classList.toggle("is-vs", run.kind === "challenge" || run.kind === "room");
    el("sudden-bar").hidden = run.kind !== "sudden";
    el("vs-bar").hidden = !(run.kind === "challenge" || run.kind === "room");
    el("vs-bar").classList.toggle("is-room", run.kind === "room");
    el("vs-room-head").hidden = run.kind !== "room";
    el("vs-players").hidden = run.kind !== "room";
    el("q-vs").hidden = true;

    if (run.kind === "room" && roomSession) {
      roomSession.inGame = true;
    }

    showScreen("screen-quiz");
    renderQuestion();
    updateLiveHud();
  }

  function renderQuestion() {
    var q = run.deck[run.idx];
    if (!q) return;

    closeReveal();
    advancing = false;
    run.answered = false;
    run.hintUsed = false;
    run.qStart = Date.now();

    var total = run.deck.length;
    el("q-index").textContent = run.kind === "sudden" ? "🔥 " + (run.idx + 1) + "번째" : (run.idx + 1) + " / " + total;
    el("q-genre").textContent = genreName(run.genre) + " · " + modeLabel(run.mode);
    el("progress-fill").style.width = (run.idx / total * 100) + "%";
    updateCombo();

    el("q-type").textContent = q.type === "quote" ? "💬 명대사 → 영화 맞추기" : "🖼️ 명장면 → 대사 맞추기";
    el("q-ask").textContent = q.type === "quote" ? "이 대사가 나온 영화는?" : "이 장면에서 나온 대사는?";

    var media = el("q-media");
    media.innerHTML = "";
    if (q.type === "quote") {
      var p = document.createElement("p");
      p.className = "q-quote" + (q.quote.length > 34 ? " long" : "");
      p.textContent = q.quote;
      media.appendChild(p);
    } else {
      var box = document.createElement("div");
      box.className = "scene";
      var img = document.createElement("img");
      img.src = q.image;
      img.alt = "영화 명장면 일러스트";
      img.decoding = "sync";
      box.appendChild(img);
      var tag = document.createElement("span");
      tag.className = "scene-tag";
      tag.textContent = "SCENE";
      box.appendChild(tag);
      media.appendChild(box);
    }

    var hintBtn = el("hint-btn");
    hintBtn.disabled = false;
    hintBtn.innerHTML = '💡 힌트 보기 <span>1회</span>';
    el("hint-text").hidden = true;
    el("hint-text").textContent = "";

    var opts = el("options");
    opts.innerHTML = "";
    var longOpt = q.options.some(function (o) { return o.length > 34; });
    q.options.forEach(function (text, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "option";
      b.innerHTML = '<span class="badge">' + "ABCD".charAt(i) + '</span><span class="opt-text"></span>';
      b.querySelector(".opt-text").textContent = text;
      if (longOpt) b.classList.add("long");
      b.addEventListener("click", function () { answer(i, b); });
      opts.appendChild(b);
    });

    el("q-vs").hidden = true;
    el("q-vs").textContent = "";

    if (run.kind === "sudden") startTimer();
    if (run.kind === "room") {
      run.pendingReveal = null;
      clearTimeout(run.revealFallback);
      startRoomClock();
    }

    updateLiveHud();
  }

  function updateCombo() {
    var c = el("combo");
    c.textContent = "🔥 " + run.combo;
    c.classList.toggle("hot", run.combo >= 2);
    if (run.combo > 0) {
      c.classList.remove("pop");
      void c.offsetWidth;
      c.classList.add("pop");
    }
  }

  function updateLivesUi() {
    var hearts = "";
    for (var i = 0; i < SUDDEN_LIVES; i++) hearts += i < run.lives ? "❤️" : "🖤";
    var node = el("lives");
    if (node) node.textContent = hearts;
  }

  function updateLiveHud() {
    if (!run) return;
    if (run.kind === "sudden") {
      updateLivesUi();
      paintTimer();
    }
    if (run.kind === "challenge" || run.kind === "room") {
      var mine = correctCount(run.results);
      el("vs-my-score").textContent = String(mine);
      el("vs-them-score").textContent = String(run.theirCorrect);
      if (run.kind === "challenge") {
        el("vs-them-name").textContent = run.challenge.n;
        el("vs-note").textContent = "도전자 " + run.challenge.co + "/" + run.challenge.de.length;
        el("vs-note").classList.remove("live");
      } else {
        renderRoomScoreboard();
      }
    }
  }

  /* ───────── 서든데스 타이머 ───────── */

  function paintTimer() {
    if (!run) return;
    var left = Math.max(0, run.timeLeft);
    var num = el("timer-num");
    var fill = el("timer-fill");
    if (num) num.textContent = String(Math.ceil(left));
    if (fill) {
      fill.style.width = (left / SUDDEN_SECONDS * 100) + "%";
      fill.classList.toggle("danger", left <= 5);
    }
  }

  function startTimer() {
    stopTimer();
    run.timeLeft = SUDDEN_SECONDS;
    paintTimer();
    run.timer = setInterval(function () {
      if (!run || run.answered) return;
      run.timeLeft -= 0.1;
      if (run.timeLeft <= 0) {
        run.timeLeft = 0;
        paintTimer();
        stopTimer();
        answer(-1, null);
        return;
      }
      paintTimer();
      if (run.timeLeft <= 3.05 && run.timeLeft >= 2.95) {
        var bar = el("sudden-bar");
        if (bar) { bar.classList.remove("tick"); void bar.offsetWidth; bar.classList.add("tick"); }
      }
    }, 100);
  }

  function stopTimer() {
    if (run && run.timer) {
      clearInterval(run.timer);
      run.timer = null;
    }
  }

  /* ───────── 답변 ───────── */

  function showHint() {
    var q = run && run.deck[run.idx];
    if (!q || run.answered || run.hintUsed) return;
    run.hintUsed = true;
    var hint = el("hint-text");
    hint.textContent = q.year + "년 · " + q.director + " 감독 · " + q.cast;
    hint.hidden = false;
    var b = el("hint-btn");
    b.disabled = true;
    b.innerHTML = "💡 힌트 사용함";
  }

  function answer(index, btn) {
    if (!run || run.answered) return;
    var q = run.deck[run.idx];
    var chosen = index >= 0 ? q.options[index] : null;
    var right = correctAnswer(q);
    var ok = chosen === right;
    var ms = Date.now() - run.qStart;

    run.answered = true;
    stopTimer();

    var buttons = el("options").querySelectorAll(".option");
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      b.disabled = true;
      var text = q.options[i];
      if (text === right) b.classList.add("correct");
      else if (b === btn) b.classList.add("wrong");
      else b.classList.add("muted");
    }

    if (ok) {
      run.score += POINTS;
      run.combo += 1;
      if (run.combo > run.maxCombo) run.maxCombo = run.combo;
    } else {
      run.combo = 0;
      if (run.kind === "sudden") run.lives = Math.max(0, run.lives - 1);
    }
    updateCombo();

    run.results.push({ q: q, chosen: chosen, ok: ok, ms: ms, timeout: index < 0 });

    var film = q.type === "quote"
      ? q.film + " (" + q.year + ")"
      : "“" + q.answer + "” (" + q.year + ")";
    var meta = q.director + " 감독 · " + q.cast;
    var head = ok ? "⭕ 정답!" : (index < 0 ? "⏰ 시간 초과" : "❌ 아쉽네요");
    var tone = ok ? "ok" : (index < 0 ? "time" : "no");
    var chips = [];
    var infoRoomPeers = false;

    if (ok) chips.push('<span class="rv-chip gain">+' + POINTS + "점</span>");
    if (run.combo >= 2) chips.push('<span class="rv-chip combo">🔥 ' + run.combo + "연속</span>");
    if (run.kind === "challenge" && run.challenge) {
      var theyOk = !!run.challenge.an[run.idx];
      chips.push('<span class="rv-chip ' + (theyOk ? "they-ok" : "they-no") + '">' +
        escapeHtml(run.challenge.n) + " 도전자 " + (theyOk ? "정답" : "오답") + "</span>");
    }
    if (run.kind === "sudden") {
      chips.push('<span class="rv-chip' + (ok ? "" : " life-lost") + '">' +
        (ok ? "❤️ 목숨 " : "💔 남은 목숨 ") + run.lives + "개</span>");
    }
    if (run.kind === "room" && run.peers) {
      /* 상대 정답 현황은 해설 팝업이 뜨는 순간의 최신 상태로 채운다 */
      infoRoomPeers = true;
    }

    var last = run.idx >= run.deck.length - 1;
    var dead = run.kind === "sudden" && run.lives <= 0;

    el("progress-fill").style.width = ((run.idx + 1) / run.deck.length * 100) + "%";
    updateLiveHud();

    var info = {
      head: head,
      tone: tone,
      film: film,
      meta: meta,
      text: q.explanation,
      extra: chips.join(""),
      roomPeers: infoRoomPeers,
      nextLabel: (last || dead) ? "결과 보기 →" : "다음 문제 →"
    };

    if (run.kind === "room") {
      /* 방 대결은 모두의 답이 모이거나 제한시간이 끝나면 해설 팝업으로 함께 넘어간다 */
      run.pendingReveal = info;
      recordMyRoomAnswer(ok, index < 0);
      stopRoomClock();
      renderRoomScoreboard();
      maybeOpenRoomReveal();
      armRoomRevealFallback();
      return;
    }

    openReveal(info);
  }

  /* ───────── 해설 레이어 팝업 (가운데 · 5초 자동 넘김) ───────── */

  function isRevealOpen() { return revealOpen; }

  function closeReveal() {
    if (revealTimer) { clearInterval(revealTimer); revealTimer = null; }
    revealOpen = false;
    var node = el("reveal");
    if (!node) return;
    node.classList.remove("show");
    node.hidden = true;
  }

  /* 타이머·버튼·뒤로가기가 겹쳐도 한 번만 넘어가도록 */
  function dismissReveal() {
    if (!revealOpen) return false;
    closeReveal();
    return true;
  }

  function paintRevealCountdown(left) {
    var secs = Math.max(1, Math.ceil(left / 1000));
    el("rv-count").textContent = secs + "초";
    el("rv-auto").textContent = secs + "초 후 자동 넘김";
    el("rv-progress-fill").style.width = (left / (REVEAL_SECONDS * 1000) * 100) + "%";
  }

  function tickReveal() {
    if (!revealOpen) return;
    var left = revealEnd - Date.now();
    if (left <= 0) {
      if (dismissReveal()) next();
      return;
    }
    paintRevealCountdown(left);
  }

  function openReveal(info) {
    closeReveal();

    var head = el("rv-head");
    head.textContent = info.head;
    head.className = "rv-head " + info.tone;
    el("rv-film").textContent = info.film;
    el("rv-meta").textContent = info.meta;
    el("rv-text").textContent = info.text;

    var extra = el("rv-extra");
    if (info.extra) {
      extra.innerHTML = info.extra;
      extra.hidden = false;
    } else {
      extra.innerHTML = "";
      extra.hidden = true;
    }

    el("rv-next-label").textContent = (run && run.kind === "room")
      ? "5초 뒤 함께 넘어가요"
      : info.nextLabel;
    paintRevealCountdown(REVEAL_SECONDS * 1000);

    var node = el("reveal");
    node.hidden = false;
    void node.offsetWidth;
    node.classList.add("show");

    revealOpen = true;
    revealEnd = Date.now() + REVEAL_SECONDS * 1000;
    revealTimer = setInterval(tickReveal, 100);

    var btn = el("rv-next");
    if (btn && btn.focus) {
      try { btn.focus({ preventScroll: true }); } catch (e) { btn.focus(); }
    }
  }

  function next() {
    if (!run || !run.answered || advancing) return;
    advancing = true;
    closeReveal();

    var dead = run.kind === "sudden" && run.lives <= 0;
    if (run.idx >= run.deck.length - 1 || dead) {
      finish();
      return;
    }
    run.idx += 1;
    renderQuestion();
    if (run.kind === "room" && roomSession && roomSession.net && roomSession.isHost) {
      roomSession.net.broadcast("sync", { idx: run.idx, from: roomSession.key });
    }
  }

  /* ───────── 결과 (일반 · 서든데스) ───────── */

  function gradeOf(acc) {
    if (acc === 1) return { title: "🏆 더코 마스터", line: "영화로 밥 먹고 사는 사람" };
    if (acc >= 0.8) return { title: "🎬 시네필", line: "영화관 VIP석이 어울려요" };
    if (acc >= 0.6) return { title: "🍿 영화 덕후", line: "주말엔 무조건 영화관" };
    if (acc >= 0.4) return { title: "🎞️ 필름 수집가 지망생", line: "명작 리스트 하나 더 늘릴 때" };
    return { title: "🎟️ 팝콘 관객", line: "오늘은 팝콘이 더 맛있었죠" };
  }

  function suddenGrade(streak) {
    if (streak >= 25) return { title: "🔥 전설의 시네필", line: "영화관이 곧 집" };
    if (streak >= 15) return { title: "🔥 명대사 사냥꾼", line: "대사를 통째로 외우는 중" };
    if (streak >= 8) return { title: "🍿 영화 덕후", line: "주말엔 무조건 영화관" };
    if (streak >= 4) return { title: "🎞️ 필름 수집가 지망생", line: "명작 리스트 하나 더 늘릴 때" };
    return { title: "🎟️ 팝콘 관객", line: "다음엔 더 갈 수 있어요" };
  }

  function finish() {
    stopTimer();
    stopRoomClock();
    closeReveal();
    if (!run) { advancing = false; return; }
    var kind = run.kind;
    advancing = false;
    if (kind === "challenge") { finishChallenge(); return; }
    if (kind === "room") { finishRoom(); return; }
    finishSolo();
  }

  function finishSolo() {
    var total = run.results.length || run.deck.length;
    var correct = correctCount(run.results);
    var acc = total ? Math.round(correct / total * 100) : 0;
    var isSudden = run.kind === "sudden";
    var seconds = secondsOf(run.results);
    var grade = isSudden ? suddenGrade(run.maxCombo) : gradeOf(total ? correct / total : 0);

    var stats = loadStats();
    var key = statKey(run.genre, run.mode);
    var prev = stats[key] || { plays: 0, best: 0, bestAcc: 0, bestStreak: 0 };
    var prevPlays = prev.plays || 0;
    var prevBest = prev.best || 0;

    stats[key] = {
      plays: prevPlays + 1,
      best: Math.max(prevBest, run.score),
      bestAcc: Math.max(prev.bestAcc || 0, acc),
      bestStreak: Math.max(prev.bestStreak || 0, run.maxCombo),
      last: run.score,
      lastAcc: acc
    };
    saveStats(stats);

    el("r-score").textContent = isSudden ? run.maxCombo : run.score;
    el("r-score-unit").textContent = isSudden ? "연속" : "점";
    el("r-grade").textContent = grade.title;
    el("r-sub").textContent = isSudden
      ? "맞힌 문제 " + correct + "개 · " + run.score + "점 · 정답률 " + acc + "% · " + fmtSecs(seconds)
      : total + "문제 중 " + correct + "문제 정답 · 정답률 " + acc + "%" +
        (run.maxCombo >= 2 ? " · 최고 " + run.maxCombo + "연속 정답" : "");
    el("score-ring").style.setProperty("--pct", isSudden ? Math.min(100, run.maxCombo * 8) : acc);

    var best = el("r-best");
    if (isSudden) {
      if (prevPlays > 0 && run.maxCombo > (prev.bestStreak || 0)) {
        best.textContent = "🏅 최고 연속 기록 갱신! (이전 " + (prev.bestStreak || 0) + "연속)";
      } else if (prevPlays > 0) {
        best.textContent = grade.line + " · 장르 최고 " + Math.max(prev.bestStreak || 0, run.maxCombo) + "연속";
      } else {
        best.textContent = grade.line + " · 첫 기록 저장됨";
      }
    } else if (prevPlays > 0 && run.score > prevBest) {
      best.textContent = "🏅 최고 기록 갱신! (이전 " + prevBest + "점)";
    } else if (prevPlays > 0) {
      best.textContent = grade.line + " · 장르 최고 " + Math.max(prevBest, run.score) + "점";
    } else {
      best.textContent = grade.line + " · 첫 기록 저장됨";
    }

    lastResult = {
      kind: run.kind,
      board: isSudden ? "sudden" : "solo",
      total: total,
      correct: correct,
      acc: acc,
      score: run.score,
      streak: run.maxCombo,
      maxCombo: run.maxCombo,
      seconds: seconds,
      grade: grade,
      genre: run.genre,
      mode: run.mode
    };

    renderShareCard(lastResult);
    renderReview(run.results, "review", "wrong-count");
    renderResultExtras(lastResult);

    showScreen("screen-result");
    renderGenres();
  }

  function renderResultExtras(r) {
    el("sc-label-1").textContent = "정답";
    el("sc-label-2").textContent = "정답률";
    el("sc-label-3").textContent = r.kind === "sudden" ? "최고 연속" : "최고 콤보";

    var rankBlock = el("rank-block");
    rankBlock.hidden = false;
    el("rank-title").textContent = r.kind === "sudden" ? "🏆 서든데스 랭킹" : "🏆 전체 랭킹";
    el("rank-note").textContent = "등록 중…";
    el("rank-pos").textContent = "—";
    el("rank-name").textContent = state.nick;
    el("rank-rename-form").hidden = true;

    var entry = {
      board: r.board,
      nickname: state.nick,
      score: r.score,
      correct: r.correct,
      total: r.total,
      streak: r.streak,
      seconds: r.seconds,
      genre: r.genre
    };
    if (run) run.rankEntry = entry;

    submitRank(entry);

    var chBlock = el("challenge-block");
    var canChallenge = r.board === "solo";
    chBlock.hidden = !canChallenge;
    if (canChallenge) {
      el("challenge-link").hidden = true;
      el("make-challenge").disabled = false;
      el("make-challenge").innerHTML = '<span aria-hidden="true">🔗</span> 도전장 링크 만들기';
    }
  }

  function submitRank(entry) {
    if (!NET) {
      el("rank-note").textContent = "랭킹 서버를 불러오지 못했어요";
      return;
    }
    NET.submitScore(entry).then(function (res) {
      if (!res) return;
      el("rank-pos").textContent = res.rank ? res.rank + "위" : "—";
      var best = res.best || {};
      el("rank-name").textContent = best.nickname || entry.nickname;
      el("rank-note").textContent = res.saved
        ? "내 최고 기록으로 등록됐어요"
        : "이미 더 좋은 기록이 있어요 (" + (best.score || 0) + "점)";
    }).catch(function () {
      el("rank-note").textContent = "랭킹 서버에 연결하지 못했어요 · 기록은 기기에 저장";
      el("rank-pos").textContent = "—";
    });
  }

  function renderReview(records, listId, countId) {
    var wrong = records.filter(function (r) { return !r.ok; });
    var countNode = el(countId);
    if (countNode) countNode.textContent = wrong.length ? wrong.length + "문제" : "없음";

    var review = el(listId);
    if (!review) return;
    review.innerHTML = "";
    if (!wrong.length) {
      var empty = document.createElement("div");
      empty.className = "review-empty";
      empty.textContent = "틀린 문제가 없습니다. 완벽해요! 🏆";
      review.appendChild(empty);
      return;
    }
    wrong.forEach(function (r) {
      var q = r.q;
      var d = document.createElement("details");
      d.className = "review-item";
      var chosenText = r.timeout ? "시간 초과" : (q.type === "quote" ? r.chosen : "“" + r.chosen + "”");
      var head = document.createElement("summary");
      head.innerHTML = '<span class="rv-no">오답</span><span class="rv-q"></span>';
      head.querySelector(".rv-q").textContent = q.type === "quote" ? q.quote : q.film + " 명장면";
      var body = document.createElement("div");
      body.className = "rv-body";
      body.innerHTML =
        '<div class="rv-line">내 답: <span class="rv-chosen"></span></div>' +
        '<div class="rv-film">' + escapeHtml(q.film + " (" + q.year + ")") + "</div>" +
        '<div class="rv-answer"></div>' +
        '<div class="rv-text">' + escapeHtml(q.explanation) + "</div>";
      body.querySelector(".rv-chosen").textContent = chosenText;
      body.querySelector(".rv-answer").textContent =
        q.type === "quote" ? "정답 영화: " + correctAnswer(q) : "정답 대사: “" + correctAnswer(q) + "”";
      d.appendChild(head);
      d.appendChild(body);
      review.appendChild(d);
    });
  }

  /* ───────── 결과 공유 카드 ───────── */

  function plainGrade(grade) {
    return String(grade.title).replace(/^[\s\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]+/u, "");
  }

  function renderShareCard(r) {
    if (!r) return;
    el("sc-mode").textContent = genreName(r.genre) + " · " + modeLabel(r.mode);
    el("sc-score").textContent = r.score;
    el("sc-grade").textContent = r.grade.title;
    el("sc-line").textContent = r.kind === "sudden"
      ? r.correct + "문제 정답 · 최고 " + r.streak + "연속"
      : r.total + "문제 중 " + r.correct + "문제 정답";
    el("sc-correct").textContent = r.correct + " / " + r.total;
    el("sc-acc").textContent = r.acc + "%";
    el("sc-combo").textContent = String(r.kind === "sudden" ? r.streak : r.maxCombo);
  }

  function shareText(r) {
    return (
      "더코 — 한국·해외 영화 명대사·명장면 퀴즈\n" +
      genreName(r.genre) + " · " + modeLabel(r.mode) + "\n" +
      (r.kind === "sudden"
        ? r.score + "점 · 최고 " + r.streak + "연속 (" + r.correct + "문제 정답)"
        : r.score + "점 (" + r.correct + "/" + r.total + " · 정답률 " + r.acc + "%)") +
      " · " + plainGrade(r.grade) + "\n" +
      "너는 몇 점 나올까?"
    );
  }

  function shareUrl() {
    return location.origin + location.pathname;
  }

  function roundRect(ctx, x, y, w, h, radius) {
    var r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function buildShareCanvas(r) {
    var W = 1080, H = 1350, P = 88;
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d");
    var font = "'Paperlogy', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";

    var bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
    bg.addColorStop(0, "#221e2e");
    bg.addColorStop(0.52, "#0c0c13");
    bg.addColorStop(1, "#15111b");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    var glow = ctx.createRadialGradient(W * 0.88, -40, 20, W * 0.88, -40, 660);
    glow.addColorStop(0, "rgba(232, 200, 122, 0.22)");
    glow.addColorStop(0.55, "rgba(232, 200, 122, 0.05)");
    glow.addColorStop(1, "rgba(232, 200, 122, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    var warm = ctx.createRadialGradient(-60, H + 40, 20, -60, H + 40, 620);
    warm.addColorStop(0, "rgba(196, 92, 60, 0.2)");
    warm.addColorStop(1, "rgba(196, 92, 60, 0)");
    ctx.fillStyle = warm;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(232, 200, 122, 0.3)";
    ctx.lineWidth = 2;
    roundRect(ctx, 34, 34, W - 68, H - 68, 34);
    ctx.stroke();

    var topLine = ctx.createLinearGradient(0, 0, W, 0);
    topLine.addColorStop(0, "rgba(232, 200, 122, 0)");
    topLine.addColorStop(0.5, "rgba(232, 200, 122, 0.9)");
    topLine.addColorStop(1, "rgba(232, 200, 122, 0)");
    ctx.strokeStyle = topLine;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(34, 34);
    ctx.lineTo(W - 34, 34);
    ctx.stroke();

    var GOLD = "#e8c87a";
    var CREAM = "#f6efe2";
    var MUTED = "#9a97a8";
    var MUTED2 = "#6f6c7d";

    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3.5;
    roundRect(ctx, P, P + 6, 58, 42, 9);
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.moveTo(P + 23, P + 19);
    ctx.lineTo(P + 39, P + 27);
    ctx.lineTo(P + 23, P + 35);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = GOLD;
    ctx.font = "800 30px " + font;
    ctx.textBaseline = "middle";
    ctx.fillText("THEKO", P + 76, P + 27);

    var modeText = genreName(r.genre) + " · " + modeLabel(r.mode);
    ctx.font = "500 24px " + font;
    var chipW = ctx.measureText(modeText).width + 44;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1.5;
    roundRect(ctx, W - P - chipW, P + 6, chipW, 42, 21);
    ctx.stroke();
    ctx.fillStyle = MUTED;
    ctx.textAlign = "center";
    ctx.fillText(modeText, W - P - chipW / 2, P + 28);
    ctx.textAlign = "left";

    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "rgba(232, 200, 122, 0.16)";
    ctx.font = "800 118px " + font;
    var mark = "THEKO";
    var gap = 34;
    var widths = mark.split("").map(function (ch) { return ctx.measureText(ch).width; });
    var totalW = widths.reduce(function (a, b) { return a + b; }, 0) + gap * (mark.length - 1);
    var mx = W / 2 - totalW / 2;
    for (var mi = 0; mi < mark.length; mi++) {
      ctx.textAlign = "left";
      ctx.fillText(mark.charAt(mi), mx, 470);
      mx += widths[mi] + gap;
    }
    ctx.textAlign = "center";
    ctx.fillStyle = MUTED2;
    ctx.font = "500 26px " + font;
    ctx.fillText("한국·해외 영화 명대사 · 명장면 퀴즈", W / 2, 552);
    ctx.textAlign = "left";

    var scoreGrad = ctx.createLinearGradient(0, 520, 0, 800);
    scoreGrad.addColorStop(0, "#fff8e6");
    scoreGrad.addColorStop(0.5, "#f0d79b");
    scoreGrad.addColorStop(1, "#c9a34f");
    ctx.fillStyle = scoreGrad;
    ctx.font = "800 300px " + font;
    ctx.textBaseline = "alphabetic";
    var scoreText = String(r.score);
    ctx.fillText(scoreText, P - 6, 790);

    var scoreW = ctx.measureText(scoreText).width;
    ctx.fillStyle = MUTED;
    ctx.font = "500 40px " + font;
    ctx.fillText("점", P + scoreW + 10, 786);

    ctx.fillStyle = CREAM;
    ctx.font = "800 58px " + font;
    ctx.fillText(plainGrade(r.grade), P, 872);

    ctx.fillStyle = MUTED;
    ctx.font = "500 30px " + font;
    ctx.fillText(r.kind === "sudden"
      ? r.correct + "문제 정답 · 최고 " + r.streak + "연속 · 정답률 " + r.acc + "%"
      : r.total + "문제 중 " + r.correct + "문제 정답 · 정답률 " + r.acc + "%", P, 922);

    ctx.strokeStyle = "rgba(232, 200, 122, 0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(P, 986);
    ctx.lineTo(W - P, 986);
    ctx.stroke();

    var stats = [
      { label: "정답", value: r.correct + " / " + r.total },
      { label: "정답률", value: r.acc + "%" },
      r.kind === "sudden"
        ? { label: "최고 연속", value: String(r.streak) }
        : { label: "최고 콤보", value: String(r.maxCombo) }
    ];
    var colW = (W - P * 2) / 3;
    stats.forEach(function (s, i) {
      var x = P + colW * i;
      if (i > 0) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
        ctx.beginPath();
        ctx.moveTo(x, 1010);
        ctx.lineTo(x, 1096);
        ctx.stroke();
      }
      ctx.fillStyle = MUTED2;
      ctx.font = "500 24px " + font;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(s.label, x + 22, 1036);
      ctx.fillStyle = "#f2e7d2";
      ctx.font = "700 34px " + font;
      ctx.fillText(s.value, x + 22, 1082);
    });

    ctx.setLineDash([10, 10]);
    ctx.strokeStyle = "rgba(232, 200, 122, 0.24)";
    ctx.beginPath();
    ctx.moveTo(P, 1152);
    ctx.lineTo(W - P, 1152);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = GOLD;
    ctx.font = "700 32px " + font;
    ctx.fillText("너는 몇 점 나올까?", P, 1216);
    ctx.fillStyle = MUTED2;
    ctx.font = "500 24px " + font;
    ctx.textAlign = "right";
    ctx.fillText("deoco.vercel.app", W - P, 1216);
    ctx.textAlign = "left";

    return canvas;
  }

  function canvasBlob(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error("toBlob failed"));
      }, "image/png");
    });
  }

  function fileName(r) {
    var d = new Date();
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    return "theko-" + r.score + "jeom-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + ".png";
  }

  /* 캔버스에 Paperlogy 가 실제로 적용되도록 폰트를 먼저 불러온다 */
  function ensureFonts() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    var jobs = ["400", "500", "700", "800"].map(function (w) {
      return document.fonts.load(w + " 40px Paperlogy");
    });
    return Promise.all(jobs)['catch'](function () { return null; }).then(function () {
      return document.fonts.ready;
    })['catch'](function () { return null; });
  }

  function saveImage() {
    if (!lastResult) return;
    try {
      ensureFonts().then(function () {
        var canvas = buildShareCanvas(lastResult);
        return canvasBlob(canvas);
      }).then(function (blob) { 
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = fileName(lastResult);
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        toast("이미지를 저장했어요. 새 창이 열리면 이미지를 길게 눌러 '사진에 저장'을 눌러주세요.");
      })['catch'](function () {
        toast("이미지를 만들지 못했어요. 공유하기를 눌러보세요.");
      });
    } catch (e) {
      toast("이미지를 만들지 못했어요. 공유하기를 눌러보세요.");
    }
  }

  function sendShare() {
    if (!lastResult) return;
    var text = shareText(lastResult);
    var url = shareUrl();

    function copyFallback() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text + "\n" + url).then(function () {
          toast("공유 문구와 주소를 복사했어요. 카톡에 붙여넣어 보세요.");
        }).catch(function () {
          toast("복사가 막혀 있어요. 주소를 직접 적어 보내주세요: " + url);
        });
        return;
      }
      toast("이 브라우저에서는 공유를 지원하지 않아요. 주소: " + url);
    }

    if (!navigator.share) { copyFallback(); return; }

    try {
      ensureFonts().then(function () {
        return canvasBlob(buildShareCanvas(lastResult));
      }).then(function (blob) {
        var file = null;
        try { file = new File([blob], fileName(lastResult), { type: "image/png" }); } catch (e) { file = null; }
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          return navigator.share({ files: [file], text: text + "\n" + url });
        }
        return navigator.share({ title: "더코", text: text, url: url });
      }).catch(function () {
        navigator.share({ title: "더코", text: text, url: url }).catch(copyFallback);
      });
    } catch (e) {
      navigator.share({ title: "더코", text: text, url: url }).catch(copyFallback);
    }
  }

  /* ───────── 🔗 비동기 도전장 ───────── */

  function makeChallenge() {
    if (!run || !run.results.length) return;
    var payload = challengePayload();
    var btn = el("make-challenge");
    btn.disabled = true;
    btn.textContent = "링크 만드는 중…";

    var base = shareUrl();

    function useLink(url) {
      var box = el("challenge-link");
      box.hidden = false;
      el("challenge-url").value = url;
      btn.disabled = false;
      btn.innerHTML = '<span aria-hidden="true">🔗</span> 도전장 링크 다시 만들기';
    }

    var fallback = function () {
      useLink(base + "?challenge=" + base64url(JSON.stringify(payload)));
    };

    if (!NET) { fallback(); return; }

    NET.createChallenge(payload).then(function (res) {
      if (res && res.ok && res.code) useLink(base + "?c=" + res.code);
      else fallback();
    }).catch(fallback);
  }

  function challengePayload() {
    return {
      v: 1,
      n: state.nick,
      sc: run.score,
      co: correctCount(run.results),
      se: secondsOf(run.results),
      de: run.results.map(function (r) { return r.q.id; }),
      an: run.results.map(function (r) { return r.ok ? 1 : 0; })
    };
  }

  /* 도전장 결과 화면에서 "내 도전장 만들기" */
  function makeChallengeAgain() {
    if (!run || !run.results.length) return;
    var payload = challengePayload();
    var box = el("chv-link");
    var btn = el("chv-make");
    btn.disabled = true;
    var base = shareUrl();

    function useLink(url) {
      box.hidden = false;
      el("chv-url").value = url;
      btn.disabled = false;
    }

    var fallback = function () {
      useLink(base + "?challenge=" + base64url(JSON.stringify(payload)));
    };

    if (!NET) { fallback(); return; }
    NET.createChallenge(payload).then(function (res) {
      if (res && res.ok && res.code) useLink(base + "?c=" + res.code);
      else fallback();
    }).catch(fallback);
  }

  function copyTo(inputId) {
    var input = el(inputId);
    if (!input || !input.value) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(function () {
        toast("링크를 복사했어요. 친구에게 붙여넣어 보내세요.");
      }).catch(function () {
        input.select();
        toast("링크를 길게 눌러 복사해 주세요.");
      });
      return;
    }
    input.select();
    toast("링크를 길게 눌러 복사해 주세요.");
  }

  function shareFromUrl(inputId) {
    var url = el(inputId).value;
    if (!url) return;
    if (navigator.share) {
      navigator.share({
        title: "더코 도전장",
        text: state.nick + "님의 도전장 — 같은 10문제로 겨눠보세요!",
        url: url
      }).catch(function () { /* 취소 */ });
      return;
    }
    copyTo(inputId);
  }

  function openChallenge(payload) {
    if (!payload || !Array.isArray(payload.de) || !payload.de.length) {
      el("ch-hint").textContent = "도전장을 읽지 못했어요. 링크가 만료됐거나 일부가 잘렸을 수 있어요.";
      el("ch-accept").disabled = true;
      el("ch-name").textContent = "알 수 없음";
      el("ch-score").textContent = "?";
      el("ch-time").textContent = "";
      showScreen("screen-ch-intro");
      return;
    }
    var deck = [];
    var answers = [];
    payload.de.forEach(function (id, i) {
      if (QMAP[id]) {
        deck.push(QMAP[id]);
        answers.push(payload.an && payload.an[i] ? 1 : 0);
      }
    });
    if (!deck.length) {
      el("ch-hint").textContent = "도전장의 문제를 찾지 못했어요.";
      el("ch-accept").disabled = true;
      showScreen("screen-ch-intro");
      return;
    }

    pendingChallenge = {
      n: cleanNick(payload.n) || "영화팬",
      co: Number(payload.co) || 0,
      se: Number(payload.se) || 0,
      de: deck.map(function (q) { return q.id; }),
      an: answers,
      sc: Number(payload.sc) || 0
    };

    el("ch-name").textContent = pendingChallenge.n;
    el("ch-score").textContent = String(pendingChallenge.co);
    el("ch-time").textContent = pendingChallenge.se ? fmtSecs(pendingChallenge.se) + " 만에 완주" : "기록을 남기고 떠났어요";
    el("ch-line").textContent = "같은 " + deck.length + "문제, 같은 순서로 겨룹니다";
    el("ch-accept").disabled = false;
    el("ch-hint").textContent = "점수가 같으면 더 빨리 끝낸 쪽이 이깁니다.";
    showScreen("screen-ch-intro");
  }

  function loadChallengeCode(code) {
    if (!NET) return;
    showScreen("screen-ch-intro");
    el("ch-hint").textContent = "도전장을 여는 중…";
    el("ch-accept").disabled = true;
    NET.getChallenge(code).then(function (res) {
      if (res && res.ok && res.payload) openChallenge(res.payload);
      else {
        el("ch-hint").textContent = "도전장을 찾지 못했어요. 링크가 만료됐을 수 있어요.";
        el("ch-accept").disabled = true;
        el("ch-name").textContent = "만료된 도전장";
        el("ch-score").textContent = "?";
        el("ch-time").textContent = "";
      }
    }).catch(function () {
      el("ch-hint").textContent = "도전장을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.";
    });
  }

  function acceptChallenge() {
    if (!pendingChallenge) return;
    var deck = pendingChallenge.de.map(function (id) { return QMAP[id]; }).filter(Boolean);
    var answers = pendingChallenge.an.slice(0, deck.length);
    startQuiz({
      kind: "challenge",
      mode: "mix",
      genre: "all",
      deck: deck,
      challenge: { n: pendingChallenge.n, co: pendingChallenge.co, se: pendingChallenge.se, an: answers, de: pendingChallenge.de, sc: pendingChallenge.sc }
    });
  }

  function finishChallenge() {
    var total = run.results.length;
    var mine = correctCount(run.results);
    var mySecs = secondsOf(run.results);
    var ch = run.challenge;
    var theirs = ch.co;
    var verdict;
    if (mine > theirs) verdict = "win";
    else if (mine < theirs) verdict = "lose";
    else if (mySecs + 0.05 < ch.se) verdict = "win";
    else if (mySecs > ch.se + 0.05) verdict = "lose";
    else verdict = "draw";

    var map = {
      win: { title: "승리!", sub: "도전자를 이겼습니다" },
      lose: { title: "패배", sub: "다음엔 이길 수 있어요" },
      draw: { title: "무승부", sub: "점수도 시간도 똑같습니다" }
    };
    var v = map[verdict];
    if (verdict === "win" && mine === theirs) v.sub = "같은 점수, 더 빠른 기록으로 이겼습니다";
    if (verdict === "lose" && mine === theirs) v.sub = "같은 점수, 상대가 더 빨랐습니다";

    el("chv-verdict").textContent = v.title;
    el("chv-verdict").className = "vs-verdict " + verdict;
    el("chv-sub").textContent = v.sub;
    el("chv-me-score").textContent = String(mine);
    el("chv-me-meta").textContent = mine + "/" + total + " · " + fmtSecs(mySecs);
    el("chv-them-score").textContent = String(theirs);
    el("chv-them-name").textContent = ch.n;
    el("chv-them-meta").textContent = theirs + "/" + ch.de.length + " · " + fmtSecs(ch.se);

    var same = 0;
    var rows = el("chv-rows");
    rows.innerHTML = "";
    run.results.forEach(function (r, i) {
      var theyOk = !!ch.an[i];
      if (theyOk === r.ok) same += 1;
      var row = document.createElement("div");
      row.className = "vs-row " + (r.ok && !theyOk ? "win" : (!r.ok && theyOk ? "lose" : "tie"));
      row.innerHTML =
        '<span class="vr-no">' + (i + 1) + "</span>" +
        '<span class="vr-q"></span>' +
        '<span class="vr-me">' + (r.ok ? "⭕" : "❌") + "</span>" +
        '<span class="vr-them">' + (theyOk ? "⭕" : "❌") + "</span>";
      row.querySelector(".vr-q").textContent = r.q.type === "quote" ? r.q.quote : r.q.film + " 명장면";
      rows.appendChild(row);
    });
    el("chv-summary").textContent = "같은 결과 " + same + "문제";

    lastResult = null;
    showScreen("screen-ch-result");
  }

  /* ───────── ⚡ 실시간 방 대결 (2~4명) ───────── */

  var ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  function roomCode() {
    var s = "";
    for (var i = 0; i < 6; i++) s += ROOM_ALPHABET.charAt(Math.floor(Math.random() * ROOM_ALPHABET.length));
    return s;
  }

  function normalizeCode(value) {
    return String(value == null ? "" : value).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  }

  function openRoomEntry(prefill) {
    el("room-nick").value = loadNick();
    clearNickError();
    var note = el("room-entry-note");
    if (prefill) {
      el("room-code-input").value = normalizeCode(prefill);
      switchRoomTab("join");
      note.hidden = false;
      note.textContent = "초대 링크로 들어왔어요. 닉네임을 확인하고 ‘대결방 입장’을 누르면 바로 대결 로비로 이동합니다.";
    } else {
      note.hidden = true;
      switchRoomTab("create");
    }
    renderRoomChips();
    showScreen("screen-room-entry");

    /* 저장된 닉네임이 없으면 빈 입력란에 바로 입력할 수 있게 */
    if (!loadNick()) {
      var input = el("room-nick");
      if (input && input.focus) {
        try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
      }
    }
  }

  function switchRoomTab(kind) {
    var create = kind === "create";
    el("tab-create").classList.toggle("active", create);
    el("tab-join").classList.toggle("active", !create);
    el("tab-create").setAttribute("aria-selected", String(create));
    el("tab-join").setAttribute("aria-selected", String(!create));
    el("panel-create").hidden = !create;
    el("panel-join").hidden = create;
  }

  function renderRoomChips() {
    var modes = el("room-mode-chips");
    modes.innerHTML = "";
    MODES.filter(function (m) { return m.id !== "sudden"; }).forEach(function (m) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (state.roomMode === m.id ? " on" : "");
      b.textContent = m.emoji + " " + m.name;
      b.addEventListener("click", function () {
        state.roomMode = m.id;
        renderRoomChips();
      });
      modes.appendChild(b);
    });

    var genres = el("room-genre-chips");
    genres.innerHTML = "";
    DATA.genres.forEach(function (g) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (state.roomGenre === g.id ? " on" : "");
      b.textContent = g.name;
      b.addEventListener("click", function () {
        state.roomGenre = g.id;
        renderRoomChips();
      });
      genres.appendChild(b);
    });
  }

  function clearNickError() {
    var err = el("room-nick-error");
    if (err) err.hidden = true;
    var input = el("room-nick");
    if (input) input.classList.remove("invalid");
  }

  function showNickError(message) {
    var err = el("room-nick-error");
    if (err) { err.textContent = message; err.hidden = false; }
    var input = el("room-nick");
    if (input) {
      input.classList.add("invalid");
      if (input.focus) {
        try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
      }
    }
  }

  /* 입장 전 닉네임 확인 — 비어 있으면 입장하지 않고, 입력한 값은 저장한다 */
  function nickFromEntry() {
    var value = cleanNick(el("room-nick").value);
    if (!value) {
      showNickError("닉네임을 입력하고 입장해 주세요.");
      return null;
    }
    clearNickError();
    el("room-nick").value = value;
    saveNick(value);
    return value;
  }

  function createRoom() {
    var nick = nickFromEntry();
    if (!nick) return;
    enterRoom(roomCode(), true, nick);
  }

  function joinRoomInput() {
    var code = normalizeCode(el("room-code-input").value);
    if (code.length !== 6) {
      var note = el("room-entry-note");
      note.hidden = false;
      note.textContent = "방 코드는 6자리입니다. 코드를 다시 확인해 주세요.";
      return;
    }
    var nick = nickFromEntry();
    if (!nick) return;
    enterRoom(code, false, nick);
  }

  function leaveRoom(silent) {
    closeReveal();
    advancing = false;
    stopRoomClock();
    if (run) clearTimeout(run.revealFallback);
    if (roomSession && roomSession.net) {
      if (roomSession.inGame && !silent) {
        roomSession.net.broadcast("leave", { nickname: roomSession.nick, from: roomSession.key });
      }
      roomSession.net.close();
    }
    roomSession = null;
    if (run && run.kind === "room") {
      run = null;
    }
  }

  function enterRoom(code, isHost, nick) {
    leaveRoom(true);
    roomSession = {
      code: code,
      isHost: isHost,
      nick: nick,
      net: null,
      key: "",
      players: [],
      opponent: null,
      inGame: false,
      started: false,
      matchLive: false,
      status: "connecting",
      ejected: false,
      prevKeys: [],
      sawHost: !!isHost,
      hostWaitDone: false,
      chat: []
    };

    el("lobby-code").textContent = code;
    el("lobby-mode").textContent = genreName(state.roomGenre) + " · " + modeLabel(state.roomMode) + " · " + ROUND + "문제";
    el("lobby-status").textContent = "연결 중…";
    el("lobby-status").className = "lobby-status";
    el("lobby-error").hidden = true;
    el("room-start").disabled = true;
    el("room-start").hidden = !isHost;
    renderLobbyPlayers();
    el("lc-input").value = "";
    renderLobbyChat();
    updateChatAvailability();
    showScreen("screen-room");

    var net = NET.room(code, {
      nick: nick,
      host: isHost,
      state: { joinedAt: Date.now() },
      onStatus: function (status) { onRoomStatus(status); },
      onPlayers: function (players) { onRoomPlayers(players); },
      onEvent: function (event, payload) { onRoomEvent(event, payload); }
    });
    roomSession.net = net;
    roomSession.key = net.clientId;
    net.connect();
  }

  function byJoinOrder(a, b) {
    var d = (a.joinedAt || 0) - (b.joinedAt || 0);
    if (d !== 0) return d;
    var ka = String(a.key || "");
    var kb = String(b.key || "");
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  }

  function onRoomStatus(status) {
    if (!roomSession) return;
    roomSession.status = status;
    var statusNode = el("lobby-status");
    if (status === "connecting") {
      statusNode.textContent = "연결 중…";
    } else if (status === "offline") {
      statusNode.textContent = "연결이 끊겼어요 · 다시 연결 중…";
      statusNode.classList.add("warn");
    } else if (status === "lost") {
      statusNode.textContent = "연결할 수 없어요. 네트워크를 확인하고 다시 시도해 주세요.";
      statusNode.classList.add("warn");
      el("lobby-error").hidden = false;
      el("lobby-error").textContent = "실시간 서버에 연결하지 못했습니다.";
    } else if (status === "online") {
      statusNode.classList.remove("warn");
      updateLobbyStatus();
    }
    updateChatAvailability();
    if (status === "lost" && run && run.kind === "room") {
      /* 내 연결이 끊겨도 남은 문제는 계속 풀 수 있게 한다 */
      updateRoomHead();
    }
  }

  function onRoomPlayers(players) {
    if (!roomSession) return;
    roomSession.players = players;
    var others = players.filter(function (p) { return !p.self; });
    roomSession.opponent = others[0] || null;

    enforceRoomCapacity();
    if (!roomSession) return;   /* 정원 초과로 내보내진 경우 */
    promoteHostIfNeeded();
    renderLobbyPlayers();
    updateLobbyStatus();
    syncPeersWithPresence();

    /* 대결 중에 새로 들어온 사람에게 진행 중임을 알린다 */
    var keys = players.map(function (p) { return p.key; });
    var arrived = keys.filter(function (k) { return roomSession.prevKeys.indexOf(k) < 0; }).length;
    roomSession.prevKeys = keys;
    if (arrived > 1 && run && run.kind === "room" && !run.finished && roomSession.net) {
      roomSession.net.broadcast("live", { playing: true, from: roomSession.key });
    }
  }

  /* 최대 4명 — 5번째로 들어온 사람은 로비에 들이지 않고 돌려보낸다 */
  function enforceRoomCapacity() {
    if (!roomSession || roomSession.ejected) return;
    var players = roomSession.players;
    if (players.length <= ROOM_CAP) return;

    var ordered = players.slice().sort(byJoinOrder);
    var allowed = ordered.slice(0, ROOM_CAP).map(function (p) { return p.key; });
    if (allowed.indexOf(roomSession.key) >= 0) return;

    var code = roomSession.code;
    roomSession.ejected = true;
    leaveRoom(true);
    openRoomEntry(code);
    var note = el("room-entry-note");
    note.hidden = false;
    note.textContent = "정원이 다 찼어요 (최대 4명). 방 " + code + "에는 이미 4명이 있어요. 새 방을 만들거나 다른 코드로 입장해 주세요.";
  }

  /* 방장이 나가면 남은 사람 중 가장 먼저 들어온 사람이 방장을 이어받는다.
     단, 입장 직후 방장의 presence 가 아직 도착하지 않은 순간에는 넘겨받지 않는다. */
  function promoteHostIfNeeded() {
    if (!roomSession || roomSession.ejected) return;
    if (!roomSession.players.length) return;
    var hostPlayer = roomSession.players.filter(function (p) { return p.host; })[0];
    if (hostPlayer) {
      roomSession.sawHost = true;
      roomSession.isHost = !!hostPlayer.self;
      el("room-start").hidden = !roomSession.isHost;
      return;
    }
    if (!roomSession.sawHost && !roomSession.hostWaitDone) {
      clearTimeout(roomSession.hostTimer);
      roomSession.hostTimer = setTimeout(function () {
        if (!roomSession) return;
        roomSession.hostWaitDone = true;
        promoteHostIfNeeded();
        updateLobbyStatus();
      }, 1800);
      return;
    }
    if (roomSession.isHost) return;
    var ordered = roomSession.players.slice().sort(byJoinOrder);
    var me = roomSession.players.filter(function (p) { return p.self; })[0];
    if (ordered.length && ordered[0].self && !roomSession.isHost) {
      roomSession.isHost = true;
      if (roomSession.net) {
        roomSession.net.opts.host = true;
        roomSession.net.track({ joinedAt: (me && me.joinedAt) || Date.now() });
      }
    }
    el("room-start").hidden = !roomSession.isHost;
  }

  function renderLobbyPlayers() {
    var wrap = el("lobby-players");
    if (!wrap || !roomSession) return;
    wrap.innerHTML = "";

    var players = roomSession.players.slice().sort(function (a, b) {
      if (a.host !== b.host) return a.host ? -1 : 1;
      if (a.self !== b.self) return a.self ? -1 : 1;
      return byJoinOrder(a, b);
    });
    /* 아직 presence 가 도착하기 전에도 내 자리는 보이게 */
    if (!players.some(function (p) { return p.self; })) {
      players.unshift({ key: roomSession.key || "me", nick: roomSession.nick, host: roomSession.isHost, self: true, joinedAt: Date.now() });
    }

    players.forEach(function (p) {
      wrap.appendChild(playerCard({
        nick: p.nick,
        mine: p.self,
        host: p.host,
        ready: true,
        state: p.self ? "me" : "them"
      }));
    });

    var count = el("lobby-count");
    if (count) count.textContent = players.length + " / " + ROOM_CAP + "명";

    for (var i = players.length; i < ROOM_CAP; i++) {
      wrap.appendChild(playerCard({
        nick: "빈 자리",
        tag: "기다리는 중",
        state: "empty",
        ready: false
      }));
    }
  }

  /* ── 대기실 채팅 (Realtime Broadcast, 별도 테이블 없음) ── */

  function chatText(raw) {
    var text = String(raw == null ? "" : raw)
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length > CHAT_MAX) text = text.slice(0, CHAT_MAX);
    return text;
  }

  function chatNick(raw) {
    var nick = String(raw == null ? "" : raw)
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!nick) return "참가자";
    return nick.length > 16 ? nick.slice(0, 16) : nick;
  }

  function addLobbyChat(msg) {
    if (!roomSession) return;
    roomSession.chat.push(msg);
    if (roomSession.chat.length > CHAT_KEEP) {
      roomSession.chat = roomSession.chat.slice(-CHAT_KEEP);
    }
    renderLobbyChat();
  }

  function renderLobbyChat() {
    var list = el("lc-list");
    if (!list) return;
    var msgs = (roomSession && roomSession.chat) || [];
    list.innerHTML = "";
    msgs.forEach(function (m) {
      var li = document.createElement("li");
      li.className = "lc-msg" + (m.mine ? " mine" : "");
      var nick = document.createElement("span");
      nick.className = "lc-nick";
      nick.textContent = m.nick + (m.mine ? " (나)" : "");
      var text = document.createElement("span");
      text.className = "lc-text";
      text.textContent = m.text;      /* XSS 방어 — 사용자 글은 항상 텍스트로만 넣는다 */
      li.appendChild(nick);
      li.appendChild(text);
      list.appendChild(li);
    });
    var empty = el("lc-empty");
    if (empty) empty.hidden = msgs.length > 0;
    /* 새 메시지는 항상 맨 아래로 자동 스크롤 */
    list.scrollTop = list.scrollHeight;
  }

  function sendLobbyChat() {
    if (!roomSession || !roomSession.net || roomSession.status !== "online") return;
    var input = el("lc-input");
    if (!input) return;
    var text = chatText(input.value);
    if (!text) {                                /* 빈 메시지·공백만은 보내지 않는다 */
      input.value = "";
      updateChatSendState();
      return;
    }
    input.value = "";
    updateChatSendState();
    addLobbyChat({ nick: roomSession.nick, text: text, mine: true });
    roomSession.net.broadcast("chat", {
      from: roomSession.key,
      nickname: roomSession.nick,
      text: text
    });
    if (input.focus) {
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    }
  }

  function updateChatSendState() {
    var input = el("lc-input");
    var btn = el("lc-send");
    if (!input || !btn) return;
    btn.disabled = input.disabled || !chatText(input.value);
    var hint = el("lc-hint");
    if (hint) {
      var len = String(input.value || "").length;
      if (len >= 80) {
        hint.textContent = Math.min(len, CHAT_MAX) + "/" + CHAT_MAX;
        hint.classList.toggle("full", len >= CHAT_MAX);
      } else {
        hint.textContent = "Enter로 보내기";
        hint.classList.remove("full");
      }
    }
  }

  function updateChatAvailability() {
    var input = el("lc-input");
    if (!input) return;
    var online = !!(roomSession && roomSession.status === "online");
    input.disabled = !online;
    input.placeholder = online ? "메시지를 입력하세요" : "연결되면 채팅할 수 있어요";
    updateChatSendState();
  }

  function playerCard(info) {
    var card = document.createElement("div");
    card.className = "lobby-player " + info.state;
    card.innerHTML =
      '<span class="lp-avatar" aria-hidden="true">' + (info.ready ? "🍿" : "＋") + "</span>" +
      '<span class="lp-body"><span class="lp-name"></span><span class="lp-tag"></span></span>' +
      '<span class="lp-dot" aria-hidden="true"></span>';
    card.querySelector(".lp-name").textContent = info.nick + (info.mine ? " (나)" : "");
    var tag = info.host ? "방장" : "참가자";
    if (!info.ready) tag = info.tag || "입장 대기";
    card.querySelector(".lp-tag").textContent = info.ready ? tag + " · 연결됨" : tag;
    return card;
  }

  function updateLobbyStatus() {
    if (!roomSession) return;
    var statusNode = el("lobby-status");
    if (!statusNode) return;
    var count = roomSession.players.length;
    var ready = count >= 2;

    if (run && run.kind === "room" && !run.finished) {
      statusNode.textContent = "대결이 진행 중이에요 · 끝나면 같은 방에서 다시 시작할 수 있어요";
      statusNode.classList.remove("ready");
      el("room-start").disabled = true;
      return;
    }
    if (roomSession.matchLive) {
      statusNode.textContent = "대결이 진행 중이에요 · 끝나면 함께 시작할 수 있어요";
      statusNode.classList.remove("ready");
      el("room-start").disabled = true;
      return;
    }
    if (roomSession.status !== "online") return;

    if (ready) {
      statusNode.textContent = roomSession.isHost
        ? count + "명 모였어요 · 대결 시작을 눌러주세요!"
        : count + "명 모였어요 · 방장이 시작하길 기다리는 중…";
      statusNode.classList.add("ready");
    } else {
      statusNode.textContent = "친구를 기다리는 중… (2명부터 시작할 수 있어요)";
      statusNode.classList.remove("ready");
    }
    el("room-start").hidden = !roomSession.isHost;
    el("room-start").disabled = !(roomSession.isHost && ready && roomSession.status === "online");
  }

  function startRoomMatch() {
    if (!roomSession || !roomSession.isHost) return;
    if (roomSession.players.length < 2) {
      el("lobby-status").textContent = "2명부터 시작할 수 있어요 · 친구를 기다려 주세요";
      el("lobby-status").classList.remove("ready");
      return;
    }
    var deck = buildDeck(state.roomMode, state.roomGenre);
    var ids = deck.map(function (q) { return q.id; });
    roomSession.net.broadcast("start", {
      deck: ids,
      mode: state.roomMode,
      genre: state.roomGenre,
      nick: roomSession.nick
    });
    beginRoomQuiz(deck, state.roomMode, state.roomGenre);
  }

  function beginRoomQuiz(deck, mode, genre) {
    if (!roomSession) return;
    roomSession.started = true;
    roomSession.inGame = true;
    roomSession.matchLive = true;

    var peers = {};
    /* 모든 화면에서 같은 순서로 보이도록 입장 순서로 정렬한다 */
    roomSession.players.slice().sort(byJoinOrder).forEach(function (p) {
      peers[p.key] = {
        key: p.key, nick: p.nick, host: !!p.host, self: !!p.self,
        score: 0, correct: 0, seconds: 0, ans: {}, done: false, left: false
      };
    });
    if (!peers[roomSession.key]) {
      peers[roomSession.key] = {
        key: roomSession.key, nick: roomSession.nick, host: roomSession.isHost, self: true,
        score: 0, correct: 0, seconds: 0, ans: {}, done: false, left: false
      };
    }
    var keys = Object.keys(peers);

    startQuiz({
      kind: "room",
      mode: mode,
      genre: genre,
      deck: deck,
      room: { code: roomSession.code },
      peers: peers,
      matchKeys: keys
    });
    renderRoomScoreboard();
  }

  function roomActivePeers() {
    if (!run || !run.peers) return [];
    return (run.matchKeys || []).map(function (k) { return run.peers[k]; })
      .filter(function (p) { return p && !p.left; });
  }

  function updateRoomHead() {
    if (!run || run.kind !== "room") return;
    var node = el("vs-room-count");
    if (!node) return;
    node.textContent = roomActivePeers().length + "명 · " + (run.idx + 1) + "/" + run.deck.length + "문제";
  }

  function renderRoomScoreboard() {
    var wrap = el("vs-players");
    if (!wrap || !run || run.kind !== "room" || !run.peers) return;
    wrap.innerHTML = "";
    (run.matchKeys || []).forEach(function (key) {
      var p = run.peers[key];
      if (!p) return;
      var card = document.createElement("div");
      card.className = "vs-player" + (p.self ? " me" : "") + (p.left ? " gone" : "");
      card.innerHTML =
        '<span class="vp-name"></span>' +
        '<span class="vp-line"><b class="vp-score">0</b><span class="vp-state"></span></span>';
      card.querySelector(".vp-name").textContent = p.nick;
      card.querySelector(".vp-score").textContent = String(p.score || 0);
      var answered = p.ans[run.idx];
      card.querySelector(".vp-state").textContent =
        p.left ? "🚪" : (answered === undefined ? "⏳" : (answered ? "⭕" : "❌"));
      wrap.appendChild(card);
    });
    updateRoomHead();
  }

  /* ── 문제 제한시간 (방 대결 전용) ── */

  function startRoomClock() {
    if (!run) return;
    stopRoomClock();
    run.roomDeadline = Date.now() + ROOM_SECONDS * 1000;
    run.roomTimer = setInterval(function () {
      if (!run || run.kind !== "room") return;
      paintRoomClock();
      if (!run.answered && Date.now() >= run.roomDeadline) {
        stopRoomClock();
        answer(-1, null);
      }
    }, 100);
    paintRoomClock();
  }

  function stopRoomClock() {
    if (run && run.roomTimer) clearInterval(run.roomTimer);
    if (run) run.roomTimer = null;
  }

  function paintRoomClock() {
    if (!run) return;
    var node = el("vs-timer");
    if (!node) return;
    var left = Math.max(0, Math.ceil(((run.roomDeadline || 0) - Date.now()) / 1000));
    node.textContent = "⏱ " + left;
    node.classList.toggle("danger", left <= 2);
  }

  /* ── 답 제출 · 동기화 ── */

  function recordMyRoomAnswer(ok, timeout) {
    if (!run || !roomSession) return;
    var me = run.peers && run.peers[roomSession.key];
    if (me) {
      me.ans[run.idx] = !!ok;
      me.score = run.score;
      me.correct = correctCount(run.results);
    }
    broadcastRoomAnswer(ok, timeout);
  }

  function broadcastRoomAnswer(ok, timeout) {
    if (!roomSession || !roomSession.net || !run) return;
    roomSession.net.broadcast("answer", {
      from: roomSession.key,
      nickname: roomSession.nick,
      idx: run.idx,
      ok: !!ok,
      timeout: !!timeout,
      score: run.score,
      correct: correctCount(run.results)
    });
  }

  function roomAllAnswered() {
    if (!run || !run.peers) return true;
    var keys = run.matchKeys || [];
    for (var i = 0; i < keys.length; i++) {
      var p = run.peers[keys[i]];
      if (!p || p.left || p.done) continue;
      if (p.ans[run.idx] === undefined) return false;
    }
    return true;
  }

  function maybeOpenRoomReveal() {
    if (!run || run.kind !== "room" || revealOpen || advancing) return;
    if (!run.answered || !run.pendingReveal) return;
    if (!roomAllAnswered()) return;
    clearTimeout(run.roomRevealDelay);
    run.roomRevealDelay = setTimeout(openRoomReveal, 320);
  }

  function openRoomReveal() {
    if (!run || run.kind !== "room" || revealOpen) return;
    var info = run.pendingReveal;
    if (!info) return;
    run.pendingReveal = null;
    clearTimeout(run.revealFallback);
    if (info.roomPeers) info.extra = (info.extra || "") + roomPeerChipsHtml();
    openReveal(info);
    renderRoomScoreboard();
  }

  function roomPeerChipsHtml() {
    var html = "";
    if (!run || !run.peers) return html;
    (run.matchKeys || []).forEach(function (key) {
      var peer = run.peers[key];
      if (!peer || peer.self) return;
      var theirOk = peer.ans[run.idx];
      if (peer.left) theirOk = false;
      html += '<span class="rv-chip ' + (theirOk ? "they-ok" : "they-no") + '">' +
        escapeHtml(peer.nick) + " " + (theirOk === undefined ? "…" : theirOk ? "⭕" : "❌") + "</span>";
    });
    return html;
  }

  /* 누군가의 제출 신호가 유실돼도 제한시간 뒤에는 반드시 해설로 넘어간다 */
  function armRoomRevealFallback() {
    if (!run) return;
    clearTimeout(run.revealFallback);
    var wait = Math.max(0, (run.roomDeadline || Date.now()) + 2500 - Date.now());
    run.revealFallback = setTimeout(function () {
      if (!run || run.kind !== "room" || !run.pendingReveal) return;
      openRoomReveal();
    }, wait + 300);
  }

  function syncPeersWithPresence() {
    if (!run || run.kind !== "room" || !run.peers || !roomSession) return;
    var present = {};
    roomSession.players.forEach(function (p) { present[p.key] = p; });
    (run.matchKeys || []).forEach(function (key) {
      var peer = run.peers[key];
      if (!peer) return;
      if (present[key]) {
        if (!peer.done) peer.left = false;
        peer.nick = present[key].nick || peer.nick;
      } else if (!peer.self && !peer.done) {
        peer.left = true;
      }
    });
    renderRoomScoreboard();
    maybeOpenRoomReveal();
    if (run.finished) renderRoomResult();
  }

  function onRoomEvent(event, payload) {
    if (!roomSession) return;

    if (event === "start") {
      if (roomSession.isHost) return;
      if (run && run.kind === "room") return;
      var deck = (payload.deck || []).map(function (id) { return QMAP[id]; }).filter(Boolean);
      if (!deck.length) return;
      state.roomMode = payload.mode || state.roomMode;
      state.roomGenre = payload.genre || state.roomGenre;
      beginRoomQuiz(deck, payload.mode, payload.genre);
      return;
    }

    if (event === "answer") {
      if (!run || run.kind !== "room" || !run.peers) return;
      var peer = payload.from && run.peers[payload.from];
      if (!peer || peer.self) return;
      if (Number(payload.idx) !== run.idx) return;
      peer.ans[run.idx] = !!payload.ok;
      peer.score = Number(payload.score) || 0;
      peer.correct = Number(payload.correct) || 0;
      renderRoomScoreboard();
      maybeOpenRoomReveal();
      return;
    }

    if (event === "finish") {
      if (!run || run.kind !== "room" || !run.peers) return;
      var fin = payload.from && run.peers[payload.from];
      if (fin) {
        fin.done = true;
        fin.correct = Number(payload.correct) || 0;
        fin.score = Number(payload.score) || 0;
        fin.seconds = Number(payload.seconds) || 0;
        if (payload.answers) {
          payload.answers.forEach(function (ok, i) {
            if (fin.ans[i] === undefined) fin.ans[i] = !!ok;
          });
        }
      }
      if (run.finished) renderRoomResult();
      return;
    }

    /* 방장이 다음 문제로 넘어갈 때 문제 번호를 맞춘다 */
    if (event === "sync") {
      if (!run || run.kind !== "room" || run.finished) return;
      var nextIdx = Number(payload.idx);
      if (!isFinite(nextIdx) || nextIdx <= run.idx || nextIdx >= run.deck.length) return;
      closeReveal();
      advancing = false;
      run.idx = nextIdx;
      renderQuestion();
      return;
    }

    if (event === "live") {
      roomSession.matchLive = !!payload.playing;
      updateLobbyStatus();
      return;
    }

    if (event === "leave") {
      if (!run || run.kind !== "room" || !run.peers) return;
      var gone = payload.from ? run.peers[payload.from] : null;
      if (gone) gone.left = true;
      renderRoomScoreboard();
      maybeOpenRoomReveal();
      if (run.finished) renderRoomResult();
      return;
    }

    /* 대기실 채팅 — 방 채널로만 오가는 글 (DB 저장 없음) */
    if (event === "chat") {
      if (payload.from && payload.from === roomSession.key) return;   /* 내 글은 이미 표시됨 */
      var chatBody = chatText(payload.text);
      if (!chatBody) return;
      /* 닉네임은 presence 에서 확인되는 값을 우선 쓴다(보낸 사람이 적어 보낸 이름은 대체값) */
      var known = null;
      roomSession.players.forEach(function (p) { if (p.key === payload.from) known = p; });
      addLobbyChat({
        nick: chatNick(known ? known.nick : payload.nickname),
        text: chatBody,
        mine: false
      });
      return;
    }

    if (event === "lobby") {
      closeReveal();
      advancing = false;
      stopRoomClock();
      roomSession.started = false;
      roomSession.inGame = false;
      roomSession.matchLive = false;
      run = null;
      renderLobbyPlayers();
      renderLobbyChat();
      showScreen("screen-room");
      updateLobbyStatus();
      return;
    }
  }

  function finishRoom() {
    if (!run || !roomSession) return;
    run.finished = true;
    stopRoomClock();
    clearTimeout(run.revealFallback);
    clearTimeout(run.roomRevealDelay);
    run.myCorrect = correctCount(run.results);
    run.mySeconds = secondsOf(run.results);
    var me = run.peers && run.peers[roomSession.key];
    if (me) {
      me.correct = run.myCorrect;
      me.score = run.score;
      me.seconds = run.mySeconds;
      me.done = true;
    }
    broadcastRoomFinish();
    renderRoomResult();
  }

  function broadcastRoomFinish() {
    if (!roomSession || !roomSession.net || !run) return;
    roomSession.net.broadcast("finish", {
      from: roomSession.key,
      nickname: roomSession.nick,
      correct: run.myCorrect,
      score: run.score,
      seconds: run.mySeconds,
      answers: run.results.map(function (r) { return !!r.ok; })
    });
  }

  /* 1위~4위 순위표 — 점수 → 정답 수 → 빠른 시간 순 */
  function renderRoomResult() {
    if (!run || run.kind !== "room") return;
    var total = run.deck.length;
    var rows = (run.matchKeys || []).map(function (key, i) {
      var p = run.peers[key];
      if (!p) return null;
      return {
        nick: p.nick, self: !!p.self, left: !!p.left, done: !!p.done,
        score: p.score || 0, correct: p.correct || 0, seconds: p.seconds || 0, order: i
      };
    }).filter(Boolean);

    if (!rows.some(function (r) { return r.self; })) {
      rows.push({
        nick: roomSession ? roomSession.nick : "나", self: true, left: false, done: true,
        score: run.score, correct: run.myCorrect || 0, seconds: run.mySeconds || 0, order: 99
      });
    }

    rows.sort(function (a, b) {
      if (a.left !== b.left) return a.left ? 1 : -1;
      if (a.done !== b.done) return a.done ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.seconds !== b.seconds) return a.seconds - b.seconds;
      return a.order - b.order;
    });

    var prev = null;
    rows.forEach(function (r, i) {
      if (prev && !prev.left && !r.left && prev.done && r.done &&
          prev.score === r.score && prev.correct === r.correct) {
        r.rank = prev.rank;
      } else {
        r.rank = i + 1;
      }
      prev = r;
    });

    var board = el("rm-board");
    board.innerHTML = "";
    rows.forEach(function (r) {
      var li = document.createElement("li");
      li.className = "rm-row" + (r.self ? " me" : "") + (r.left ? " gone" : "");
      var medal = r.left ? "🚪" : r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : String(r.rank);
      li.innerHTML =
        '<span class="rm-pos">' + medal + "</span>" +
        '<span class="rm-name"></span>' +
        '<span class="rm-correct"></span>' +
        '<span class="rm-score"><b>' + r.score + "</b><span>점</span></span>";
      var suffix = r.self ? " (나)" : "";
      if (r.left) suffix += " · 나감";
      else if (!r.done) suffix += " · 진행 중";
      li.querySelector(".rm-name").textContent = r.nick + suffix;
      li.querySelector(".rm-correct").textContent = r.done ? r.correct + "/" + total : "—";
      board.appendChild(li);
    });

    var me = rows.filter(function (r) { return r.self; })[0];
    var pending = rows.filter(function (r) { return !r.done && !r.left; }).length;
    var ranked = rows.filter(function (r) { return r.done && !r.left; });

    var verdictNode = el("rm-verdict");
    if (me && me.done) {
      verdictNode.textContent = me.rank === 1 ? "우승!" : me.rank + "위";
      verdictNode.className = "vs-verdict " + (me.rank === 1 ? "win" : (me.rank >= ranked.length ? "lose" : "draw"));
    } else {
      verdictNode.textContent = "결과 집계 중";
      verdictNode.className = "vs-verdict wait";
    }

    var sub = rows.length + "명 대결";
    if (me) sub += " · " + me.correct + "/" + total + " 정답";
    if (pending > 0) sub += " · " + pending + "명 아직 푸는 중";
    el("rm-sub").textContent = sub;

    renderReview(run.results, "rm-review", "rm-wrong");
    showScreen("screen-room-result");
  }

  /* ───────── 🏆 전체 랭킹 ───────── */

  function renderRankTabs() {
    var solo = state.rankBoard === "solo";
    el("rank-tab-solo").classList.toggle("active", solo);
    el("rank-tab-sudden").classList.toggle("active", !solo);
    el("rank-tab-solo").setAttribute("aria-selected", String(solo));
    el("rank-tab-sudden").setAttribute("aria-selected", String(!solo));
    el("rank-caption").textContent = solo
      ? "점수 → 최고 연속 정답 → 빠른 시간 순 · 10문제 기준"
      : "점수 → 최고 연속 정답 → 빠른 시간 순 · 틀릴 때까지";
  }

  function openRanking(boardName) {
    if (boardName) state.rankBoard = boardName;
    renderRankTabs();
    showScreen("screen-rank");
    loadRanking();
  }

  function loadRanking() {
    var boardName = state.rankBoard;
    el("rank-loading").hidden = false;
    el("rank-list").innerHTML = "";
    el("rank-empty").hidden = true;
    el("rank-self").hidden = true;

    if (!NET) {
      el("rank-loading").textContent = "랭킹 서버를 불러오지 못했어요";
      return;
    }

    NET.board(boardName, 20).then(function (res) {
      el("rank-loading").hidden = true;
      if (!res) return;
      renderRankRows(res, boardName);
    }).catch(function () {
      el("rank-loading").textContent = "랭킹을 불러오지 못했어요 · 잠시 뒤 다시 열어 주세요";
    });
  }

  function renderRankRows(res, boardName) {
    var list = el("rank-list");
    var rows = res.rows || [];
    list.innerHTML = "";
    if (!rows.length) {
      el("rank-empty").hidden = false;
    }
    rows.forEach(function (row) {
      var li = document.createElement("li");
      li.className = "rank-row" + (row.rank <= 3 ? " top" + row.rank : "");
      var medal = row.rank === 1 ? "🥇" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : String(row.rank);
      li.innerHTML =
        '<span class="rr-pos">' + medal + "</span>" +
        '<span class="rr-body"><span class="rr-name"></span><span class="rr-meta"></span></span>' +
        '<span class="rr-score"><b>' + row.score + "</b><span>점</span></span>";
      li.querySelector(".rr-name").textContent = row.nickname;
      li.querySelector(".rr-meta").textContent = boardName === "sudden"
        ? "최고 " + row.streak + "연속 · " + row.correct + "문제 정답 · " + fmtSecs(row.seconds)
        : row.correct + "/" + row.total + " 정답 · " + fmtSecs(row.seconds);
      list.appendChild(li);
    });

    var me = res.me;
    var self = el("rank-self");
    if (me) {
      self.hidden = false;
      el("rank-self-pos").textContent = me.rank + "위";
      el("rank-self-name").textContent = me.nickname;
      el("rank-self-meta").textContent = boardName === "sudden"
        ? me.score + "점 · 최고 " + me.streak + "연속"
        : me.score + "점 · " + me.correct + "/" + me.total;
    } else {
      self.hidden = true;
    }
  }

  /* ───────── 초기화 ───────── */

  function quitQuiz() {
    stopTimer();
    closeReveal();
    advancing = false;
    if (run && run.kind === "room") {
      leaveRoom(false);
      showScreen("screen-home");
      renderGenres();
      return;
    }
    run = null;
    showScreen("screen-home");
    renderGenres();
  }

  function bind() {
    el("hint-btn").addEventListener("click", showHint);
    el("rv-next").addEventListener("click", function () {
      if (run && run.kind === "room") return;   /* 방 대결은 5초 자동 넘김으로만 진행 */
      if (dismissReveal()) next();
    });
    el("quit").addEventListener("click", quitQuiz);

    el("retry").addEventListener("click", function () {
      if (!lastResult) return;
      startQuiz({
        kind: lastResult.kind,
        mode: lastResult.mode,
        genre: lastResult.genre,
        deck: buildDeck(lastResult.mode, lastResult.genre)
      });
    });
    el("home").addEventListener("click", function () {
      run = null;
      showScreen("screen-home");
      renderGenres();
    });

    el("share").addEventListener("click", saveImage);
    el("share-send").addEventListener("click", sendShare);

    el("reset-stats").addEventListener("click", function () {
      if (window.confirm("저장된 최고 기록을 모두 지울까요?")) {
        saveStats({});
        renderGenres();
      }
    });

    el("rank-rename").addEventListener("click", function () {
      var form = el("rank-rename-form");
      form.hidden = !form.hidden;
      if (!form.hidden) {
        el("rank-name-input").value = state.nick;
        el("rank-name-input").focus();
      }
    });
    el("rank-rename-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var next = cleanNick(el("rank-name-input").value);
      if (!next) return;
      saveNick(next);
      el("rank-rename-form").hidden = true;
      el("rank-name").textContent = next;
      if (run && run.rankEntry) {
        run.rankEntry.nickname = next;
        submitRank(run.rankEntry);
      }
    });

    el("make-challenge").addEventListener("click", makeChallenge);
    el("challenge-copy").addEventListener("click", function () { copyTo("challenge-url"); });
    el("challenge-share").addEventListener("click", function () { shareFromUrl("challenge-url"); });
    el("chv-copy").addEventListener("click", function () { copyTo("chv-url"); });
    el("chv-share").addEventListener("click", function () { shareFromUrl("chv-url"); });

    el("ch-accept").addEventListener("click", acceptChallenge);
    el("chv-again").addEventListener("click", function () {
      if (pendingChallenge) acceptChallenge();
    });
    el("chv-make").addEventListener("click", makeChallengeAgain);

    /* 홈 진입 */
    el("go-room").addEventListener("click", function () { openRoomEntry(); });
    el("go-rank").addEventListener("click", function () { openRanking("solo"); });

    /* 방 */
    el("tab-create").addEventListener("click", function () { switchRoomTab("create"); });
    el("tab-join").addEventListener("click", function () { switchRoomTab("join"); });
    el("room-create").addEventListener("click", createRoom);
    el("room-join").addEventListener("click", joinRoomInput);
    el("room-code-input").addEventListener("input", function (e) {
      var v = normalizeCode(e.target.value);
      if (e.target.value !== v) e.target.value = v;
    });
    el("room-nick").addEventListener("input", clearNickError);
    el("room-nick").addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (el("tab-join").classList.contains("active")) joinRoomInput();
      else createRoom();
    });
    el("room-nick").addEventListener("change", function (e) {
      var v = cleanNick(e.target.value);
      if (v) saveNick(v);
      e.target.value = v;
    });

    el("room-copy").addEventListener("click", copyInvite);
    el("room-share").addEventListener("click", shareInvite);

    /* 대기실 채팅 — Enter 또는 전송 버튼 */
    el("lc-form").addEventListener("submit", function (e) {
      e.preventDefault();
      sendLobbyChat();
    });
    el("lc-input").addEventListener("input", updateChatSendState);
    el("lc-input").addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;   /* 한글 조합 중 Enter는 무시 */
      e.preventDefault();
      e.stopPropagation();
      sendLobbyChat();
    });

    el("room-start").addEventListener("click", startRoomMatch);
    el("room-leave").addEventListener("click", function () {
      leaveRoom(false);
      showScreen("screen-home");
      renderGenres();
    });
    el("room-exit").addEventListener("click", function () {
      leaveRoom(false);
      showScreen("screen-home");
      renderGenres();
    });

    el("rm-again").addEventListener("click", function () {
      if (!roomSession) { showScreen("screen-home"); return; }
      roomSession.started = false;
      roomSession.inGame = false;
      roomSession.matchLive = false;
      stopRoomClock();
      run = null;
      renderLobbyPlayers();
      renderLobbyChat();
      if (roomSession.net) roomSession.net.broadcast("lobby", { nickname: roomSession.nick });
      showScreen("screen-room");
      updateLobbyStatus();
    });
    el("rm-leave").addEventListener("click", function () {
      leaveRoom(false);
      showScreen("screen-home");
      renderGenres();
    });

    /* 랭킹 */
    el("rank-tab-solo").addEventListener("click", function () { state.rankBoard = "solo"; renderRankTabs(); loadRanking(); });
    el("rank-tab-sudden").addEventListener("click", function () { state.rankBoard = "sudden"; renderRankTabs(); loadRanking(); });
    el("rank-play").addEventListener("click", function () {
      state.mode = state.rankBoard === "sudden" ? "sudden" : "quote";
      renderModes();
      renderGenres();
      showScreen("screen-home");
      startRound(state.genre);
    });

    /* 공통 뒤로 */
    document.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest("[data-go]") : null;
      if (!btn) return;
      var target = btn.getAttribute("data-go");
      if (target === "home") {
        closeReveal();
        advancing = false;
        if (run) { stopTimer(); run = null; }
        showScreen("screen-home");
        renderGenres();
      }
    });

    document.addEventListener("keydown", function (e) {
      if (!el("screen-quiz").classList.contains("active") || !run) return;
      if (e.key >= "1" && e.key <= "4") {
        var btns = el("options").querySelectorAll(".option");
        var i = Number(e.key) - 1;
        if (btns[i] && !btns[i].disabled) btns[i].click();
      } else if (e.key === "Enter" && isRevealOpen() && !(run && run.kind === "room")) {
        e.preventDefault();
        if (dismissReveal()) next();
      }
    });

    window.addEventListener("beforeunload", function () {
      closeReveal();
      if (roomSession && roomSession.net) roomSession.net.close();
    });
  }

  function inviteUrl() {
    return location.origin + location.pathname + "?room=" + (roomSession ? roomSession.code : "");
  }

  /* 공유 시트에 올리는 초대 문구 — 방 코드가 함께 나간다 */
  function inviteMessage() {
    return INVITE_TEXT.replace("{code}", roomSession ? roomSession.code : "");
  }

  function copyInvite() {
    var url = inviteUrl();
    var payload = inviteMessage() + "\n" + url;   /* 붙여넣기만 해도 초대 문구 + 링크가 함께 */
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(payload).then(function () {
        toast("초대 문구와 링크를 복사했어요. 친구에게 그대로 붙여넣으세요.", "lobby-error");
      }).catch(function () {
        toast("복사가 막혔어요. 링크: " + url, "lobby-error");
      });
      return;
    }
    toast("링크: " + url, "lobby-error");
  }

  function shareInvite() {
    var url = inviteUrl();
    if (navigator.share) {
      navigator.share({
        title: "더코 실시간 대결",
        text: inviteMessage(),
        url: url
      }).catch(function () { /* 취소 */ });
      return;
    }
    copyInvite();
  }

  function routeFromUrl() {
    var params = new URLSearchParams(location.search);
    var code = params.get("c");
    var challenge = params.get("challenge");
    var room = params.get("room");

    if (room) { openRoomEntry(room); return true; }
    if (code) { loadChallengeCode(code); return true; }
    if (challenge) {
      try {
        openChallenge(JSON.parse(fromBase64url(challenge)));
      } catch (e) {
        showScreen("screen-ch-intro");
        el("ch-hint").textContent = "도전장 주소를 읽지 못했어요.";
      }
      return true;
    }
    return false;
  }

  function init() {
    state.nick = loadNick();
    renderModes();
    renderGenres();
    renderTotalLine();
    bind();
    document.title = DATA.title + " — " + DATA.subtitle;
    if (NET) NET.trackVisit();
    routeFromUrl();
  }

  init();
})();
