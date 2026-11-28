/* 더코 어드민 — 접속자 통계 + 랭킹 현황
 *  · 통계는 Supabase RPC `theko_admin_stats(키, 최근일수)` 하나로 받습니다.
 *  · 키는 이 기기(localStorage)에만 저장되고, 서버가 매번 다시 확인합니다.
 *  · 릴스핀·인생 한 턴·삼국 한 턴 어드민과 같은 화면 구성(오늘/전체 KPI + 일별 막대)입니다.
 */
(function () {
  "use strict";

  var REST = "https://zdcdvjlssncsawpqsjwe.supabase.co";
  var KEY = "sb_publishable_pLkbspw3eIAOO41uVSr-tA_9Asecqzq";
  var KEY_STORE = "theko.admin.key.v1";
  var DAY_OPTIONS = [14, 30];

  var state = { days: 14, key: "", data: null, loading: false };

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function num(v) { return typeof v === "number" && isFinite(v) ? v : Number(v) || 0; }
  function comma(v) { return String(Math.round(num(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function shortDay(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
    return m ? m[2] + "." + m[3] : "";
  }

  function loadKey() {
    try { return localStorage.getItem(KEY_STORE) || ""; } catch (e) { return ""; }
  }
  function saveKey(k) {
    try { localStorage.setItem(KEY_STORE, k); } catch (e) { /* 무시 */ }
  }
  function clearKey() {
    try { localStorage.removeItem(KEY_STORE); } catch (e) { /* 무시 */ }
  }

  function fetchStats(days) {
    var timer = null;
    var opts = {
      method: "POST",
      headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: state.key, p_days: days })
    };
    if (typeof AbortController === "function") {
      var ctrl = new AbortController();
      opts.signal = ctrl.signal;
      timer = setTimeout(function () { ctrl.abort(); }, 9000);
    }
    return fetch(REST + "/rest/v1/rpc/theko_admin_stats", opts).then(function (res) {
      if (timer) clearTimeout(timer);
      return res.text().then(function (raw) {
        var body = null;
        try { body = raw ? JSON.parse(raw) : null; } catch (e) { body = null; }
        return { ok: res.ok, status: res.status, body: body };
      });
    }, function (e) {
      if (timer) clearTimeout(timer);
      throw e;
    });
  }

  function toast(message) {
    var node = $("adminToast");
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    setTimeout(function () { node.hidden = true; }, 2600);
  }

  /* ───────── 게이트 ───────── */

  function showGate(kind, message) {
    var gate = $("adminGate");
    var stats = $("adminStats");
    if (stats) stats.hidden = kind !== "";
    if (!gate) return;
    gate.hidden = kind === "";
    gate.innerHTML = "";
    if (kind === "locked") {
      gate.appendChild(el("p", "gate-lead", "어드민 키를 입력해 주세요"));
      gate.appendChild(el("p", "gate-sub", "더코 어드민 키(8자리)를 넣으면 접속자 통계와 랭킹 현황을 볼 수 있어요."));
      var form = document.createElement("form");
      form.className = "gate-form";
      var input = document.createElement("input");
      input.type = "password";
      input.autocomplete = "off";
      input.maxLength = 32;
      input.placeholder = "어드민 키";
      input.id = "gateKey";
      var btn = document.createElement("button");
      btn.type = "submit";
      btn.className = "gate-btn";
      btn.textContent = "들어가기";
      form.appendChild(input);
      form.appendChild(btn);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var value = String(input.value || "").trim();
        if (!value) return;
        state.key = value;
        load(state.days).then(function (ok) {
          if (ok) { saveKey(value); toast("키를 이 기기에 저장했어요"); }
          else { state.key = ""; showGate("locked", "키가 맞지 않아요"); }
        });
      });
      gate.appendChild(form);
      if (message) gate.appendChild(el("p", "gate-error", message));
      setTimeout(function () { input.focus(); }, 60);
    } else if (kind === "denied") {
      gate.appendChild(el("p", "gate-lead", "키가 맞지 않아요"));
      gate.appendChild(el("p", "gate-sub", message || "어드민 키를 다시 확인해 주세요."));
      var retry = el("button", "gate-btn", "다시 입력");
      retry.type = "button";
      retry.addEventListener("click", function () { clearKey(); state.key = ""; showGate("locked"); });
      gate.appendChild(retry);
    } else if (kind === "error") {
      gate.appendChild(el("p", "gate-lead", "통계를 불러오지 못했어요"));
      gate.appendChild(el("p", "gate-sub", message || "잠시 뒤 다시 시도해 주세요."));
      var again = el("button", "gate-btn", "다시 시도");
      again.type = "button";
      again.addEventListener("click", function () { load(state.days); });
      gate.appendChild(again);
    }
  }

  /* ───────── 그리기 ───────── */

  function buildBars(daily, days) {
    var list = Array.isArray(daily) ? daily : [];
    var max = 1;
    for (var i = 0; i < list.length; i++) max = Math.max(max, num(list[i] && list[i].visitors));
    var every = days > 20 ? 5 : 3;
    return list.map(function (row, index) {
      var visitors = num(row && row.visitors);
      var views = num(row && row.views);
      var height = Math.round((visitors / max) * 100);
      return {
        date: String((row && row.date) || ""),
        label: shortDay(row && row.date),
        visitors: visitors,
        views: views,
        height: visitors > 0 ? Math.max(4, height) : 0,
        showLabel: index === list.length - 1 || (index % every === 0 && index < list.length - 2)
      };
    });
  }

  function renderChart(daily, days) {
    var box = $("visitChart");
    if (!box) return;
    var bars = buildBars(daily, days);
    box.innerHTML = "";
    if (!bars.length) {
      box.appendChild(el("p", "chart-empty", "아직 기록이 없어요."));
      return;
    }
    bars.forEach(function (bar) {
      var col = el("div", "bar-col");
      col.setAttribute("role", "img");
      col.setAttribute("aria-label", bar.label + " 접속자 " + bar.visitors + "명 · 조회 " + bar.views + "회");
      col.appendChild(el("span", "bar-value", bar.visitors > 0 ? bar.visitors : ""));
      var track = el("span", "bar-track");
      var fill = el("span", "bar-fill" + (bar.visitors > 0 ? "" : " zero"));
      fill.style.height = (bar.visitors > 0 ? bar.height : 2) + "%";
      track.appendChild(fill);
      col.appendChild(track);
      col.appendChild(el("span", "bar-day", bar.showLabel ? bar.label : ""));
      box.appendChild(col);
    });
    var hint = $("chartHint");
    if (hint) hint.textContent = "막대 = 그날 접속한 사람 수(순 방문자) · 최근 " + days + "일 · 한국 시간 기준";
  }

  function renderBoards(boards) {
    var list = $("boardList");
    if (!list) return;
    list.innerHTML = "";
    var names = { solo: "일반", sudden: "서든데스" };
    var found = Array.isArray(boards) ? boards : [];
    ["solo", "sudden"].forEach(function (key) {
      var row = found.filter(function (b) { return b && b.board === key; })[0];
      var card = el("div", "board-row");
      var head = el("div", "board-row-head");
      head.appendChild(el("span", "board-name", names[key]));
      head.appendChild(el("em", "board-meta", row ? comma(row.players) + "명 · 최고 " + comma(row.best) + "점" : "기록 없음"));
      card.appendChild(head);

      var top = (row && row.top) || [];
      if (!top.length) {
        card.appendChild(el("p", "board-empty", "아직 참가자가 없어요."));
      } else {
        var ol = el("ol", "board-top");
        top.forEach(function (t, i) {
          var li = el("li");
          li.appendChild(el("span", "bt-rank", String(i + 1)));
          li.appendChild(el("span", "bt-name", t.nickname));
          li.appendChild(el("span", "bt-score", comma(t.score) + "점"));
          li.appendChild(el("span", "bt-meta", key === "sudden" ? t.streak + "연속" : (t.seconds != null ? t.seconds + "초" : "")));
          ol.appendChild(li);
        });
        card.appendChild(ol);
      }
      list.appendChild(card);
    });
  }

  function render() {
    var data = state.data || {};
    var today = $("kpiToday");
    var total = $("kpiTotal");
    if (today) today.textContent = data.today_visitors != null ? comma(data.today_visitors) : "—";
    if (total) total.textContent = data.total_visitors != null ? comma(data.total_visitors) : "—";
    var sub = $("adminSub");
    if (sub && data.today_views != null) {
      sub.textContent = "오늘 조회 " + comma(data.today_views) + "회 · 누적 조회 " + comma(data.total_views) + "회";
    }
    var who = $("adminWho");
    if (who) who.textContent = "더코 · 키 인증됨";
    var ch = $("boardChallenges");
    if (ch) ch.textContent = "도전장 " + comma(data.challenges || 0) + "개 유효";

    var buttons = document.querySelectorAll(".range-btn");
    for (var i = 0; i < buttons.length; i++) {
      var on = num(buttons[i].getAttribute("data-days")) === num(state.days);
      buttons[i].classList.toggle("active", on);
      buttons[i].setAttribute("aria-pressed", on ? "true" : "false");
    }

    renderChart(data.daily, num(data.days) || state.days);
    renderBoards(data.boards);
    showGate("");
  }

  function load(days) {
    state.days = DAY_OPTIONS.indexOf(num(days)) >= 0 ? num(days) : 14;
    state.loading = true;
    if (!state.key) {
      showGate("locked");
      state.loading = false;
      return Promise.resolve(false);
    }
    return fetchStats(state.days).then(function (res) {
      state.loading = false;
      if (res.ok) {
        state.data = res.body || {};
        render();
        return true;
      }
      var body = res.body || {};
      if (res.status === 401 || res.status === 403) {
        showGate("denied", body.message === "forbidden" ? "키가 맞지 않아요." : "");
        return false;
      }
      if (res.status === 404 || body.code === "PGRST202") {
        showGate("error", "통계 DB가 아직 준비되지 않았어요. supabase/theko.sql 을 실행해 주세요.");
        return false;
      }
      showGate("error", body.message || "잠시 뒤 다시 시도해 주세요.");
      return false;
    }).catch(function () {
      state.loading = false;
      showGate("error", "네트워크에 연결하지 못했어요.");
      return false;
    });
  }

  function wire() {
    var buttons = document.querySelectorAll(".range-btn");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener("click", function (e) {
        var days = num(e.currentTarget.getAttribute("data-days"));
        if (days === state.days) return;
        load(days);
      });
    }
    var refresh = $("adminRefresh");
    if (refresh) refresh.addEventListener("click", function () { load(state.days); });
    var out = $("adminSignOut");
    if (out) {
      out.addEventListener("click", function () {
        clearKey();
        state.key = "";
        state.data = null;
        showGate("locked");
        toast("저장된 키를 지웠어요");
      });
    }
  }

  function start() {
    wire();
    state.key = loadKey();
    load(state.days);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
