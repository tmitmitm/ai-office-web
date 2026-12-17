/* ==========================================================================
   AI 비서실 — 피클 + 메타 뮤즈 (대시보드)
   · 세션 토큰은 sessionStorage에만 보관합니다 (localStorage 사용 안 함)
   · 401 응답을 받으면 즉시 로그아웃 화면으로 돌아갑니다
   · '정리·되돌리기'는 화면에서만 동작하고 서버에는 아무것도 보내지 않습니다
   ========================================================================== */
(function () {
  "use strict";

  var CONFIG = window.AI_OFFICE_CONFIG || {};
  var SESSION_KEY = "ai_office_session";
  var MODE_KEY = "ai_office_mode";
  var TURNS_KEY = "ai_office_turns";

  var POLL_COMMAND_MS = 25000; // 비서실 지시: 25초
  var POLL_CHAT_MS = 28000; // 에이전트 채팅방: 28초

  var SPEAKERS = {
    "agent-room": { label: "메타 뮤즈", className: "muse" },
    pickle: { label: "피클AI", className: "pickle" },
    web: { label: "나", className: "me" },
  };

  var state = {
    session: null,
    items: [],
    hiddenIds: {},
    ackedIds: {},
    tab: "command",
    mode: "single",
    turns: 4,
    sending: false,
    timers: { command: null, chat: null },
    googleReady: false,
  };

  // ------------------------------------------------------------------ //
  // 작은 도구들
  // ------------------------------------------------------------------ //
  function $(id) {
    return document.getElementById(id);
  }

  function relayBase() {
    return String(CONFIG.RELAY_BASE_URL || "").replace(/\/+$/, "");
  }

  function isPlaceholder(value, patterns) {
    var text = String(value || "");
    if (!text) return true;
    return patterns.some(function (pattern) {
      return pattern.test(text);
    });
  }

  function googleConfigured() {
    return !isPlaceholder(CONFIG.GOOGLE_CLIENT_ID, [/^YOUR_/, /apps\.googleusercontent\.com$/]);
  }

  function relayConfigured() {
    return !isPlaceholder(CONFIG.RELAY_BASE_URL, [/YOUR-RELAY/, /example\.com/]);
  }

  function showToast(message) {
    var toast = $("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(showToast._timer);
    showToast._timer = window.setTimeout(function () {
      toast.hidden = true;
    }, 2600);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    var now = new Date();
    var sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    var time = date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
    if (sameDay) return time;
    return (
      date.toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" }) + " " + time
    );
  }

  function stripMeetingHeader(text) {
    return String(text || "").replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*(?:주제\s*:\s*)?/, "").trim();
  }

  function speakerOf(source) {
    return SPEAKERS[source] || { label: "알 수 없음", className: "muse" };
  }

  function isMeeting(item) {
    return Boolean(item && item.meeting_id && item.max_turns >= 2);
  }

  function displayTopic(item) {
    if (!item) return "";
    if (isMeeting(item)) {
      return (item.topic || stripMeetingHeader(item.message) || "").trim();
    }
    return String(item.message || "").trim();
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  // ------------------------------------------------------------------ //
  // 세션
  // ------------------------------------------------------------------ //
  function loadSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      if (parsed.expiresAt && Date.now() >= Number(parsed.expiresAt) * 1000) return null;
      return parsed;
    } catch (error) {
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function clearSession() {
    state.session = null;
    sessionStorage.removeItem(SESSION_KEY);
  }

  // ------------------------------------------------------------------ //
  // API
  // ------------------------------------------------------------------ //
  function apiFetch(path, options) {
    options = options || {};
    var headers = Object.assign({ Accept: "application/json" }, options.headers || {});
    if (state.session && state.session.token) {
      headers.Authorization = "Bearer " + state.session.token;
    }
    if (options.body) {
      headers["Content-Type"] = "application/json";
    }
    return fetch(relayBase() + path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    }).then(function (response) {
      if (response.status === 401) {
        handleUnauthorized();
        throw new Error("세션이 만료됐어요.");
      }
      return response
        .json()
        .catch(function () {
          return {};
        })
        .then(function (payload) {
          if (!response.ok) {
            var detail = payload && payload.detail;
            var message =
              (detail && (detail.message || detail.error)) ||
              (payload && (payload.message || payload.error)) ||
              "요청이 실패했어요 (" + response.status + ")";
            if (response.status === 429) {
              var wait = response.headers.get("Retry-After") || (payload && payload.retry_after);
              message = "요청이 너무 잦아요. " + (wait ? wait + "초" : "잠시") + " 뒤에 다시 시도해 주세요.";
            }
            var error = new Error(message);
            error.status = response.status;
            throw error;
          }
          return payload;
        });
    });
  }

  function handleUnauthorized() {
    stopTimers();
    clearSession();
    showLogin("세션이 만료됐어요. 다시 로그인해 주세요.");
  }

  // ------------------------------------------------------------------ //
  // 로그인 / 로그아웃
  // ------------------------------------------------------------------ //
  function showLogin(message) {
    $("app-shell").hidden = true;
    $("login-screen").hidden = false;
    var errorBox = $("login-error");
    if (message) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    } else {
      errorBox.hidden = true;
    }
    renderGoogleButton();
  }

  function showApp() {
    $("login-screen").hidden = true;
    $("app-shell").hidden = false;
    $("login-error").hidden = true;
    $("account-email").textContent = (state.session && state.session.email) || "";
    applyTab(state.tab);
    applyMode();
    startTimers();
    syncFeed();
  }

  function loginWithCredential(credential) {
    var errorBox = $("login-error");
    errorBox.hidden = true;
    apiFetch("/api/auth/google", {
      method: "POST",
      body: { credential: credential },
    })
      .then(function (payload) {
        saveSession({
          token: payload.token,
          email: payload.email,
          expiresAt: payload.expires_at,
        });
        showApp();
        showToast(payload.email + " 님, 어서 오세요");
      })
      .catch(function (error) {
        errorBox.textContent = error.message || "로그인하지 못했어요.";
        errorBox.hidden = false;
      });
  }

  function logout(message) {
    if (window.google && window.google.accounts && window.google.accounts.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch (error) {
        /* noop */
      }
    }
    handleUnauthorized();
    if (message) showToast(message);
  }

  function renderGoogleButton() {
    var button = $("google-button");
    var notice = $("login-notice");
    if (!relayConfigured()) {
      button.innerHTML = "";
      notice.textContent =
        "config.js의 RELAY_BASE_URL을 Render 주소로 바꿔 주세요. 설정 전에는 로그인할 수 없어요.";
      notice.hidden = false;
      return;
    }
    if (!googleConfigured()) {
      button.innerHTML = "";
      notice.textContent =
        "config.js의 GOOGLE_CLIENT_ID를 Google Cloud OAuth 클라이언트 ID로 바꿔 주세요.";
      notice.hidden = false;
      return;
    }
    notice.hidden = true;
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      window.setTimeout(renderGoogleButton, 400);
      return;
    }
    if (!state.googleReady) {
      window.google.accounts.id.initialize({
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        callback: function (response) {
          if (response && response.credential) {
            loginWithCredential(response.credential);
          }
        },
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      state.googleReady = true;
    }
    button.innerHTML = "";
    window.google.accounts.id.renderButton(button, {
      type: "standard",
      theme: "filled_black",
      size: "large",
      shape: "pill",
      text: "signin_with",
      locale: "ko",
      width: 300,
    });
  }

  // ------------------------------------------------------------------ //
  // 탭 / 입력 모드
  // ------------------------------------------------------------------ //
  function applyTab(tab) {
    state.tab = tab === "chat" ? "chat" : "command";
    ["command", "chat"].forEach(function (name) {
      var button = $("tab-button-" + name);
      var panel = $("tab-" + name);
      var active = name === state.tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      panel.classList.toggle("is-active", active);
      panel.hidden = !active;
    });
    if (state.tab === "chat") {
      renderChat();
    } else {
      renderCommands();
    }
  }

  function applyMode() {
    var meeting = state.mode === "meeting";
    $("mode-single").classList.toggle("is-active", !meeting);
    $("mode-meeting").classList.toggle("is-active", meeting);
    $("mode-single").setAttribute("aria-pressed", meeting ? "false" : "true");
    $("mode-meeting").setAttribute("aria-pressed", meeting ? "true" : "false");
    $("turns-row").hidden = !meeting;

    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (pill) {
      var value = Number(pill.getAttribute("data-turns"));
      pill.classList.toggle("is-active", meeting && value === state.turns);
    });

    $("chat-input").placeholder = meeting
      ? "회의 주제를 적어 주세요. 예: 이번 주 희스토리 52 쇼츠 기획"
      : "한 번만 물어볼 질문을 적어 주세요.";
    $("chat-hint").textContent = meeting
      ? "🤝 " + state.turns + "턴 자동 회의 · 28초마다 동기화"
      : "28초마다 대화를 맞춰요";
  }

  function setMode(mode) {
    state.mode = mode === "meeting" ? "meeting" : "single";
    if (state.mode === "meeting" && [4, 6, 8].indexOf(state.turns) === -1) {
      state.turns = 4;
    }
    sessionStorage.setItem(MODE_KEY, state.mode);
    sessionStorage.setItem(TURNS_KEY, String(state.turns));
    applyMode();
  }

  function setTurns(turns) {
    var value = Number(turns);
    if ([4, 6, 8].indexOf(value) === -1) return;
    state.turns = value;
    sessionStorage.setItem(TURNS_KEY, String(value));
    applyMode();
  }

  // ------------------------------------------------------------------ //
  // 피드 동기화
  // ------------------------------------------------------------------ //
  function syncFeed() {
    return apiFetch("/api/agent-chat/feed")
      .then(function (payload) {
        state.items = (payload && payload.items) || [];
        if (state.tab === "chat") {
          renderChat();
        } else {
          renderCommands();
        }
      })
      .catch(function (error) {
        if (error.status !== 401) {
          console.warn("feed sync failed", error.message);
        }
      });
  }

  function startTimers() {
    stopTimers();
    state.timers.command = window.setInterval(function () {
      if (state.tab === "command") syncFeed();
    }, POLL_COMMAND_MS);
    state.timers.chat = window.setInterval(function () {
      if (state.tab === "chat") syncFeed();
    }, POLL_CHAT_MS);
  }

  function stopTimers() {
    if (state.timers.command) window.clearInterval(state.timers.command);
    if (state.timers.chat) window.clearInterval(state.timers.chat);
    state.timers.command = null;
    state.timers.chat = null;
  }

  // ------------------------------------------------------------------ //
  // 탭 1: 지시 기록
  // ------------------------------------------------------------------ //
  function renderCommands() {
    var list = $("command-list");
    list.innerHTML = "";
    var items = state.items.slice().reverse();
    if (!items.length) {
      list.appendChild(el("p", "empty-state", "아직 보낸 지시가 없어요."));
      return;
    }

    items.forEach(function (item) {
      var speaker = speakerOf(item.source);
      var card = el("div", "command-item");

      var meta = el("div", "command-meta");
      var chip = el("span", "target-chip " + (item.source === "pickle" ? "pickle" : "muse"));
      chip.textContent = "🤖 " + speaker.label;
      meta.appendChild(chip);
      var status = el(
        "span",
        "status-chip" + (item.status === "done" ? " done" : ""),
        item.status === "done" ? "답변 완료" : "답변 대기 중"
      );
      meta.appendChild(status);
      card.appendChild(meta);

      if (isMeeting(item)) {
        var caption = el("span", "meeting-caption", "🤝 자동 회의 " + item.turn_index + "/" + item.max_turns);
        card.appendChild(caption);
      }

      card.appendChild(el("p", "command-question", displayTopic(item)));

      if (item.status === "done" && item.reply) {
        var answer = el("div", "command-answer" + (speaker.className === "muse" ? " muse" : ""));
        answer.appendChild(el("span", "answer-label", speaker.label + "의 답변"));
        answer.appendChild(document.createTextNode(item.reply));
        card.appendChild(answer);
      } else {
        card.appendChild(el("p", "waiting", "아직 답변이 없어요. 확인 중…"));
      }

      card.appendChild(el("p", "command-time", fmtTime(item.created_at)));
      list.appendChild(card);
    });

    ackVisible(items);
  }

  function ackVisible(items) {
    var ids = items
      .filter(function (item) {
        return item && item.id && !state.ackedIds[item.id] && !item.acked;
      })
      .map(function (item) {
        return item.id;
      });
    if (!ids.length) return;
    ids.forEach(function (id) {
      state.ackedIds[id] = true;
    });
    apiFetch("/api/muse-chat/ack", { method: "POST", body: { ids: ids } }).catch(function (error) {
      if (error.status !== 401) console.warn("ack failed", error.message);
    });
  }

  // ------------------------------------------------------------------ //
  // 탭 2: 채팅방
  // ------------------------------------------------------------------ //
  function renderChat() {
    var log = $("chat-log");
    log.innerHTML = "";

    var visible = state.items.filter(function (item) {
      return !state.hiddenIds[item.id];
    });

    if (!visible.length) {
      log.appendChild(
        el(
          "p",
          "empty-state",
          state.items.length
            ? "대화를 화면에서 접어 뒀어요. '되돌리기'로 다시 볼 수 있어요."
            : "아직 대화가 없어요. 아래에서 첫 질문을 보내 보세요."
        )
      );
      return;
    }

    visible.forEach(function (item) {
      if (isMeeting(item) && item.turn_index >= 2) {
        log.appendChild(relayBadge(item));
        if (item.status === "done" && item.reply) {
          log.appendChild(otherBubble(speakerOf(item.source), item.reply, item.replied_at));
        } else {
          log.appendChild(pendingBubble(item.source));
        }
        return;
      }

      // 1턴(또는 1회 질문): 주제/질문은 내 말풍선
      var mine = myBubble(displayTopic(item), item.created_at);
      if (isMeeting(item)) {
        var caption = el("span", "meeting-caption", "🤝 자동 회의 1/" + item.max_turns + " · 주제");
        mine.insertBefore(caption, mine.firstChild);
      }
      log.appendChild(mine);

      if (item.status === "done" && item.reply) {
        log.appendChild(otherBubble(speakerOf(item.source), item.reply, item.replied_at));
      } else {
        log.appendChild(pendingBubble(item.source));
      }
    });

    log.scrollTop = log.scrollHeight;
  }

  function myBubble(text, at) {
    var row = el("div", "row me");
    var bubble = el("div", "bubble me", text);
    if (at) bubble.appendChild(el("span", "bubble-time", fmtTime(at)));
    row.appendChild(bubble);
    return row;
  }

  function otherBubble(speaker, text, at) {
    var row = el("div", "row other");
    row.appendChild(el("span", "who", speaker.label));
    var bubble = el("div", "bubble " + speaker.className, text);
    if (at) bubble.appendChild(el("span", "bubble-time", fmtTime(at)));
    row.appendChild(bubble);
    return row;
  }

  function pendingBubble(source) {
    var speaker = speakerOf(source);
    var row = el("div", "row other");
    row.appendChild(el("span", "who", speaker.label + " · 답변 대기"));
    var bubble = el("div", "bubble " + speaker.className);
    var typing = el("span", "typing");
    typing.appendChild(el("span"));
    typing.appendChild(el("span"));
    typing.appendChild(el("span"));
    bubble.appendChild(typing);
    row.appendChild(bubble);
    return row;
  }

  function relayBadge(item) {
    var speaker = speakerOf(item.source);
    var wrap = el("div", "relay");
    var text =
      "🤝 회의 " + item.turn_index + "/" + item.max_turns + " · " + speaker.label + "에게 전달 중";
    var badge = el("span", "relay-badge", text);
    badge.title = stripMeetingHeader(item.message);
    wrap.appendChild(badge);
    return wrap;
  }

  // ------------------------------------------------------------------ //
  // 보내기
  // ------------------------------------------------------------------ //
  function sendMessage(payload, successMessage) {
    if (state.sending) return;
    state.sending = true;
    var buttons = [$("command-send"), $("chat-send")];
    buttons.forEach(function (button) {
      button.disabled = true;
    });

    apiFetch("/api/muse-chat/send", { method: "POST", body: payload })
      .then(function () {
        showToast(successMessage);
        return syncFeed();
      })
      .catch(function (error) {
        if (error.status !== 401) showToast(error.message || "보내지 못했어요.");
      })
      .then(function () {
        state.sending = false;
        buttons.forEach(function (button) {
          button.disabled = false;
        });
      });
  }

  function handleCommandSubmit(event) {
    event.preventDefault();
    var input = $("command-input");
    var message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }
    var target = $("command-target").value === "pickle" ? "pickle" : "agent-room";
    sendMessage(
      { message: message, source: target, meeting_turns: 1 },
      speakerOf(target).label + "에게 지시를 보냈어요"
    );
    input.value = "";
  }

  function handleChatSubmit(event) {
    event.preventDefault();
    var input = $("chat-input");
    var message = input.value.trim();
    if (!message) {
      input.focus();
      return;
    }

    if (state.mode === "meeting") {
      sendMessage(
        { message: message, source: "web", meeting_turns: state.turns },
        "🤝 자동 회의 " + state.turns + "턴을 시작했어요"
      );
    } else {
      sendMessage(
        { message: message, source: "web", meeting_turns: 1 },
        "질문을 보냈어요. 답변이 오면 채팅방에 표시돼요"
      );
    }
    input.value = "";
  }

  // ------------------------------------------------------------------ //
  // 이벤트 연결
  // ------------------------------------------------------------------ //
  function bindEvents() {
    $("logout-button").addEventListener("click", function () {
      logout("로그아웃했어요");
    });

    ["command", "chat"].forEach(function (name) {
      $("tab-button-" + name).addEventListener("click", function () {
        applyTab(name);
        syncFeed();
      });
    });

    $("command-form").addEventListener("submit", handleCommandSubmit);
    $("chat-form").addEventListener("submit", handleChatSubmit);
    $("command-refresh").addEventListener("click", function () {
      syncFeed();
      showToast("새로 확인했어요");
    });

    $("mode-single").addEventListener("click", function () {
      setMode("single");
    });
    $("mode-meeting").addEventListener("click", function () {
      setMode("meeting");
    });

    Array.prototype.forEach.call(document.querySelectorAll(".pill"), function (pill) {
      pill.addEventListener("click", function () {
        setTurns(pill.getAttribute("data-turns"));
      });
    });

    // 화면에서만 정리 / 되돌리기 — 서버 요청 없음
    $("chat-clear").addEventListener("click", function () {
      state.hiddenIds = {};
      state.items.forEach(function (item) {
        state.hiddenIds[item.id] = true;
      });
      renderChat();
      showToast("이 화면에서만 접어 뒀어요 (서버 기록은 그대로)");
    });

    $("chat-restore").addEventListener("click", function () {
      state.hiddenIds = {};
      renderChat();
      showToast("대화를 되돌렸어요");
    });

    ["command-input", "chat-input"].forEach(function (id) {
      $(id).addEventListener("keydown", function (event) {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          $(id).form.requestSubmit();
        }
      });
    });
  }

  // ------------------------------------------------------------------ //
  // 시작
  // ------------------------------------------------------------------ //
  var started = false;

  function init() {
    if (started) return;
    started = true;
    state.mode = sessionStorage.getItem(MODE_KEY) === "meeting" ? "meeting" : "single";
    var savedTurns = Number(sessionStorage.getItem(TURNS_KEY));
    state.turns = [4, 6, 8].indexOf(savedTurns) !== -1 ? savedTurns : 4;

    bindEvents();

    var session = loadSession();
    if (session) {
      state.session = session;
      showApp();
    } else {
      state.session = null;
      showLogin();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
  // defer 스크립트라 DOMContentLoaded 이전에 실행될 수 있습니다.
  if (document.readyState === "interactive" || document.readyState === "complete") {
    init();
  }
})();
