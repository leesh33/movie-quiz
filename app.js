/* 더코 — 한국 영화 명대사·명장면 퀴즈 (정적 웹 앱, 의존성 없음) */
(function () {
  "use strict";

  var DATA = window.THEKO_DATA;
  var STORE_KEY = "theko.stats.v1";

  var MODES = [
    { id: "quote", emoji: "💬", name: "명대사", sub: "→ 영화", desc: "대사를 읽고 영화 맞히기" },
    { id: "scene", emoji: "🖼️", name: "명장면", sub: "→ 대사", desc: "장면을 보고 대사 맞히기" },
    { id: "mix",   emoji: "🎲", name: "혼합", sub: "10문제", desc: "명대사 + 명장면 섞어서" }
  ];

  var state = {
    mode: "quote",
    genre: "all",
    deck: [],
    idx: 0,
    score: 0,
    combo: 0,
    maxCombo: 0,
    answered: false,
    hintUsed: false,
    records: [],
    lastResult: null
  };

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
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(stats));
    } catch (e) {
      /* 저장이 막힌 브라우저에서도 퀴즈는 계속 진행 */
    }
  }

  function statKey(genre, mode) {
    return genre + ":" + mode;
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
    if (mode === "mix") {
      var all = pool(genre).length;
      return Math.min(10, all);
    }
    return Math.min(10, pool(genre, mode).length);
  }

  function buildDeck() {
    var size = roundSize(state.mode, state.genre);

    if (state.mode === "mix") {
      var scenes = shuffle(pool(state.genre, "scene")).slice(0, Math.min(3, size));
      var quotes = shuffle(pool(state.genre, "quote")).slice(0, Math.max(0, size - scenes.length));
      return shuffle(quotes.concat(scenes));
    }
    return shuffle(pool(state.genre, state.mode)).slice(0, size);
  }

  /* ───────── 홈 화면 ───────── */

  function renderModes() {
    var wrap = el("mode-list");
    wrap.innerHTML = "";
    MODES.forEach(function (m) {
      var b = document.createElement("button");
      b.className = "mode";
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

  function bestText(record) {
    if (!record || !record.plays) return "첫 도전";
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
          '<span class="g-text"><span class="g-name">전체 · 랜덤</span>' +
          '<span class="g-desc">' + g.desc + '</span>' +
          '<span class="g-meta"><span class="g-count">' + size + "문제</span>" +
          '<span class="g-best">' + bestText(rec) + "</span></span></span>" +
          '<span class="g-arrow" aria-hidden="true">▶</span>';
      } else {
        b.innerHTML =
          '<span class="g-emoji" aria-hidden="true">' + g.emoji + "</span>" +
          '<span class="g-name">' + g.name + "</span>" +
          '<span class="g-desc">' + g.desc + "</span>" +
          '<span class="g-meta"><span class="g-count">' + size + "문제</span>" +
          '<span class="g-best">' + bestText(rec) + "</span></span>";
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
      "총 " + DATA.questions.length + "문제 · 명대사 " + q + " · 명장면 " + s + " (한국 영화)";
  }

  /* ───────── 퀴즈 화면 ───────── */

  function showScreen(id) {
    ["screen-home", "screen-quiz", "screen-result"].forEach(function (s) {
      el(s).classList.toggle("active", s === id);
    });
    window.scrollTo(0, 0);
  }

  function startRound(genre) {
    state.genre = genre;
    state.deck = buildDeck();
    state.idx = 0;
    state.score = 0;
    state.combo = 0;
    state.maxCombo = 0;
    state.records = [];
    if (!state.deck.length) return;
    showScreen("screen-quiz");
    renderQuestion();
  }

  function renderQuestion() {
    var q = state.deck[state.idx];
    if (!q) return;

    state.answered = false;
    state.hintUsed = false;

    el("q-index").textContent = (state.idx + 1) + " / " + state.deck.length;
    el("q-genre").textContent = genreName(state.genre) + " · " + (state.mode === "mix" ? "혼합" : state.mode === "scene" ? "명장면" : "명대사");
    el("progress-fill").style.width = ((state.idx) / state.deck.length * 100) + "%";
    updateCombo();

    el("q-type").textContent = q.type === "quote" ? "💬 명대사 → 영화 맞추기" : "🖼️ 명장면 → 대사 맞추기";
    el("q-ask").textContent = q.type === "quote"
      ? "이 대사가 나온 영화는?"
      : "이 장면에서 나온 대사는?";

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
      b.innerHTML =
        '<span class="badge">' + "ABCD".charAt(i) + "</span>" +
        '<span class="opt-text"></span>';
      b.querySelector(".opt-text").textContent = text;
      if (longOpt) b.classList.add("long");
      b.addEventListener("click", function () { answer(i, b); });
      opts.appendChild(b);
    });

    el("feedback").hidden = true;
    el("feedback").className = "feedback";
    el("next-btn").hidden = true;
    el("next-btn").textContent = state.idx === state.deck.length - 1 ? "결과 보기 →" : "다음 문제 →";
  }

  function updateCombo() {
    var c = el("combo");
    c.textContent = "🔥 " + state.combo;
    c.classList.toggle("hot", state.combo >= 2);
    if (state.combo > 0) {
      c.classList.remove("pop");
      void c.offsetWidth;
      c.classList.add("pop");
    }
  }

  function showHint() {
    var q = state.deck[state.idx];
    if (!q || state.answered || state.hintUsed) return;
    state.hintUsed = true;
    var hint = el("hint-text");
    hint.textContent = q.year + "년 · " + q.director + " 감독 · " + q.cast;
    hint.hidden = false;
    var b = el("hint-btn");
    b.disabled = true;
    b.innerHTML = "💡 힌트 사용함";
  }

  function correctAnswer(q) {
    return q.type === "quote" ? q.film : q.answer;
  }

  function answer(index, btn) {
    if (state.answered) return;
    var q = state.deck[state.idx];
    var chosen = q.options[index];
    var right = correctAnswer(q);
    var ok = chosen === right;
    state.answered = true;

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
      state.score += 10;
      state.combo += 1;
      if (state.combo > state.maxCombo) state.maxCombo = state.combo;
    } else {
      state.combo = 0;
    }
    updateCombo();

    state.records.push({ q: q, chosen: chosen, correct: ok });

    var fb = el("feedback");
    fb.className = "feedback " + (ok ? "ok" : "no");
    fb.hidden = false;
    var film = q.film + " (" + q.year + ")";
    var meta = q.director + " 감독 · " + q.cast;
    fb.innerHTML =
      '<div class="fb-head">' + (ok ? "⭕ 정답!" : "❌ 아쉽네요") + "</div>" +
      '<p class="fb-film">' + escapeHtml(film) + " <span>" + escapeHtml(meta) + "</span></p>" +
      '<p class="fb-text">' + escapeHtml(q.explanation) + "</p>";

    el("next-btn").hidden = false;

    el("progress-fill").style.width = ((state.idx + 1) / state.deck.length * 100) + "%";
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function next() {
    if (!state.answered) return;
    if (state.idx >= state.deck.length - 1) {
      finish();
      return;
    }
    state.idx += 1;
    renderQuestion();
  }

  /* ───────── 결과 ───────── */

  function gradeOf(acc) {
    if (acc === 1) return { title: "🏆 더코 마스터", line: "한국 영화로 밥 먹고 사는 사람" };
    if (acc >= 0.8) return { title: "🎬 시네필", line: "영화관 VIP석이 어울려요" };
    if (acc >= 0.6) return { title: "🍿 영화 덕후", line: "주말엔 무조건 영화관" };
    if (acc >= 0.4) return { title: "🎞️ 필름 수집가 지망생", line: "명작 리스트 하나 더 늘릴 때" };
    return { title: "🎟️ 팝콘 관객", line: "오늘은 팝콘이 더 맛있었죠" };
  }

  function finish() {
    var total = state.deck.length;
    var correct = state.records.filter(function (r) { return r.correct; }).length;
    var acc = total ? Math.round(correct / total * 100) : 0;
    var grade = gradeOf(total ? correct / total : 0);

    var stats = loadStats();
    var key = statKey(state.genre, state.mode);
    var prev = stats[key] || { plays: 0, best: 0, bestAcc: 0 };
    var prevBest = prev.best;
    var prevPlays = prev.plays;

    stats[key] = {
      plays: prevPlays + 1,
      best: Math.max(prevBest, state.score),
      bestAcc: Math.max(prev.bestAcc || 0, acc),
      last: state.score,
      lastAcc: acc
    };
    saveStats(stats);

    el("r-score").textContent = state.score;
    el("r-grade").textContent = grade.title;
    el("r-sub").textContent =
      total + "문제 중 " + correct + "문제 정답 · 정답률 " + acc + "%" +
      (state.maxCombo >= 2 ? " · 최고 " + state.maxCombo + "연속 정답" : "");
    el("score-ring").style.setProperty("--pct", acc);

    var best = el("r-best");
    if (prevPlays > 0 && state.score > prevBest) {
      best.textContent = "🏅 최고 기록 갱신! (이전 " + prevBest + "점)";
    } else if (prevPlays > 0) {
      best.textContent = grade.line + " · 장르 최고 " + Math.max(prevBest, state.score) + "점";
    } else {
      best.textContent = grade.line + " · 첫 기록 저장됨";
    }

    state.lastResult = {
      total: total,
      correct: correct,
      acc: acc,
      score: state.score,
      maxCombo: state.maxCombo,
      grade: grade,
      genre: state.genre,
      mode: state.mode
    };
    renderShareCard(state.lastResult);

    var wrong = state.records.filter(function (r) { return !r.correct; });
    el("wrong-count").textContent = wrong.length ? wrong.length + "문제" : "없음";

    var review = el("review");
    review.innerHTML = "";
    if (!wrong.length) {
      var empty = document.createElement("div");
      empty.className = "review-empty";
      empty.textContent = "틀린 문제가 없습니다. 완벽해요! 🏆";
      review.appendChild(empty);
    } else {
      wrong.forEach(function (r) {
        var q = r.q;
        var d = document.createElement("details");
        d.className = "review-item";
        var chosenText = q.type === "quote" ? r.chosen : "“" + r.chosen + "”";
        var head = document.createElement("summary");
        head.innerHTML = '<span class="rv-no">오답</span><span class="rv-q"></span>';
        head.querySelector(".rv-q").textContent =
          q.type === "quote" ? q.quote : q.film + " 명장면";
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

    showScreen("screen-result");
    renderGenres();
  }

  /* ───────── 결과 공유 카드 ───────── */

  function modeLabel(mode) {
    return mode === "quote" ? "명대사" : mode === "scene" ? "명장면" : "혼합";
  }

  function plainGrade(grade) {
    /* 카드에서는 이모지를 빼고 칭호만 씁니다 */
    return String(grade.title).replace(/^[\s\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]+/u, "");
  }

  function renderShareCard(r) {
    if (!r) return;
    el("sc-mode").textContent = genreName(r.genre) + " · " + modeLabel(r.mode);
    el("sc-score").textContent = r.score;
    el("sc-grade").textContent = r.grade.title;
    el("sc-line").textContent = r.total + "문제 중 " + r.correct + "문제 정답";
    el("sc-correct").textContent = r.correct + " / " + r.total;
    el("sc-acc").textContent = r.acc + "%";
    el("sc-combo").textContent = String(r.maxCombo);
  }

  function shareText(r) {
    return (
      "더코 — 한국 영화 명대사·명장면 퀴즈\n" +
      genreName(r.genre) + " · " + modeLabel(r.mode) + " " + r.total + "문제\n" +
      r.score + "점 (" + r.correct + "/" + r.total + " · 정답률 " + r.acc + "%) · " + plainGrade(r.grade) + "\n" +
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

  /* 1080×1350 카드 이미지를 그립니다 */
  function buildShareCanvas(r) {
    var W = 1080, H = 1350, P = 88;
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d");
    var font = "-apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Pretendard', 'Malgun Gothic', 'Noto Sans KR', system-ui, sans-serif";

    /* 배경 */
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

    /* 테두리 */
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

    /* 브랜드 */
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

    /* 장르·모드 칩 */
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

    /* 카드 상단 여백: 옅은 워드마크와 한 줄 소개 */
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
    ctx.fillText("한국 영화 명대사 · 명장면 퀴즈", W / 2, 552);
    ctx.textAlign = "left";

    /* 점수 */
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

    /* 칭호 */
    ctx.fillStyle = CREAM;
    ctx.font = "800 58px " + font;
    ctx.fillText(plainGrade(r.grade), P, 872);

    /* 한 줄 요약 */
    ctx.fillStyle = MUTED;
    ctx.font = "500 30px " + font;
    ctx.fillText(r.total + "문제 중 " + r.correct + "문제 정답 · 정답률 " + r.acc + "%", P, 922);

    /* 통계 */
    ctx.strokeStyle = "rgba(232, 200, 122, 0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(P, 986);
    ctx.lineTo(W - P, 986);
    ctx.stroke();

    var stats = [
      { label: "정답", value: r.correct + " / " + r.total },
      { label: "정답률", value: r.acc + "%" },
      { label: "최고 콤보", value: String(r.maxCombo) }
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

    /* 푸터 */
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
    ctx.fillText("movie-quiz-bice.vercel.app", W - P, 1216);
    ctx.textAlign = "left";

    return canvas;
  }

  function showNote(msg) {
    var n = el("share-note");
    n.textContent = msg;
    n.hidden = false;
    clearTimeout(showNote.timer);
    showNote.timer = setTimeout(function () { n.hidden = true; }, 4200);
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

  function saveImage() {
    var r = state.lastResult;
    if (!r) return;
    try {
      var canvas = buildShareCanvas(r);
      canvasBlob(canvas).then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        a.href = url;
        a.download = fileName(r);
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        showNote("이미지를 저장했어요. 새 창이 열리면 이미지를 길게 눌러 '사진에 저장'을 눌러주세요.");
      }).catch(function () {
        showNote("이미지를 만들지 못했어요. 공유하기를 눌러보세요.");
      });
    } catch (e) {
      showNote("이미지를 만들지 못했어요. 공유하기를 눌러보세요.");
    }
  }

  function sendShare() {
    var r = state.lastResult;
    if (!r) return;
    var text = shareText(r);
    var url = shareUrl();

    function copyFallback() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text + "\n" + url).then(function () {
          showNote("공유 문구와 주소를 복사했어요. 카톡에 붙여넣어 보세요.");
        }).catch(function () {
          showNote("복사가 막혀 있어요. 주소를 직접 적어 보내주세요: " + url);
        });
        return;
      }
      showNote("이 브라우저에서는 공유를 지원하지 않아요. 주소: " + url);
    }

    if (!navigator.share) { copyFallback(); return; }

    try {
      var canvas = buildShareCanvas(r);
      canvasBlob(canvas).then(function (blob) {
        var file = null;
        try { file = new File([blob], fileName(r), { type: "image/png" }); } catch (e) { file = null; }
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

  /* ───────── 초기화 ───────── */

  function bind() {
    el("hint-btn").addEventListener("click", showHint);
    el("next-btn").addEventListener("click", next);
    el("quit").addEventListener("click", function () {
      showScreen("screen-home");
      renderGenres();
    });
    el("retry").addEventListener("click", function () { startRound(state.genre); });
    el("home").addEventListener("click", function () {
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

    document.addEventListener("keydown", function (e) {
      if (!el("screen-quiz").classList.contains("active")) return;
      if (e.key >= "1" && e.key <= "4") {
        var btns = el("options").querySelectorAll(".option");
        var i = Number(e.key) - 1;
        if (btns[i] && !btns[i].disabled) btns[i].click();
      } else if (e.key === "Enter" && !el("next-btn").hidden) {
        next();
      }
    });
  }

  function init() {
    renderModes();
    renderGenres();
    renderTotalLine();
    bind();
    document.title = DATA.title + " — " + DATA.subtitle;
  }

  init();
})();
