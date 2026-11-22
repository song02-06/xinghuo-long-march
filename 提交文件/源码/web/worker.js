// 星火长征路 · Cloudflare Worker（前端 + Dify 代理一体）
// 部署：Workers & Pages → Create Worker → 粘贴本文件 → Deploy
// Settings → Variables and Secrets → 加 Secret：DIFY_API_KEY
// 可选：加环境变量 GATE_KEY，访问时需带 ?k=GATE_KEY

const HTML = "<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"utf-8\" />\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\" />\n<meta name=\"theme-color\" content=\"#0d0e0b\" />\n<title>星火长征路 · 红小鬼的抉择</title>\n<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230d0e0b'/%3E%3Cpath d='M16 6c2 5 6 6 6 11a6 6 0 1 1-12 0c0-5 4-6 6-11z' fill='%23d8a33c'/%3E%3C/svg%3E\" />\n<style>\n  :root {\n    --ink: #0d0e0b;\n    --ink-2: #14150f;\n    --ink-3: #1b1c15;\n    --paper: #e9e3d3;\n    --paper-dim: #b3ac99;\n    --paper-faint: #8b8571;\n    --amber: #d8a33c;\n    --amber-dim: #8a6a2a;\n    --blood: #9b3a2c;\n    --olive: #6f7757;\n    --line: rgba(233, 227, 211, 0.12);\n    --radius: 16px;\n    --ease: cubic-bezier(0.16, 1, 0.3, 1);\n    --space-xs: 4px;\n    --space-sm: 8px;\n    --space-md: 24px;\n    --space-lg: 32px;\n  }\n\n  * { box-sizing: border-box; }\n\n  html, body {\n    margin: 0;\n    height: 100%;\n    background: var(--ink);\n    color: var(--paper);\n    font-family: \"PingFang SC\", \"Noto Sans SC\", \"Microsoft YaHei\", system-ui, sans-serif;\n    -webkit-font-smoothing: antialiased;\n    overscroll-behavior: none;\n  }\n\n  /* 环境光 + 颗粒 + 暗角 */\n  .stage {\n    position: relative;\n    display: flex;\n    flex-direction: column;\n    min-height: 100dvh;\n    background:\n      radial-gradient(80% 55% at 18% 8%, rgba(216, 163, 60, 0.10), transparent 62%),\n      radial-gradient(70% 50% at 82% 96%, rgba(111, 119, 87, 0.12), transparent 60%),\n      linear-gradient(180deg, #12130e 0%, #0d0e0b 55%, #0a0b08 100%);\n  }\n\n  .stage::before {\n    content: \"\";\n    position: fixed;\n    inset: 0;\n    pointer-events: none;\n    z-index: 0;\n    opacity: 0.22;\n    background-image: url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix type='saturate' values='0'/></filter><rect width='160' height='160' filter='url(%23n)' opacity='0.5'/></svg>\");\n    mix-blend-mode: overlay;\n  }\n\n  .stage::after {\n    content: \"\";\n    position: fixed;\n    inset: 0;\n    pointer-events: none;\n    z-index: 0;\n    background: radial-gradient(120% 80% at 50% 45%, transparent 40%, rgba(0, 0, 0, 0.55) 100%);\n  }\n\n  /* ---------- 顶部状态 ---------- */\n  .hud {\n    position: sticky;\n    top: 0;\n    z-index: 5;\n    padding: calc(var(--space-sm) + env(safe-area-inset-top)) var(--space-md) var(--space-sm);\n    background: rgba(13, 14, 11, 0.72);\n    backdrop-filter: blur(18px) saturate(120%);\n    -webkit-backdrop-filter: blur(18px) saturate(120%);\n    border-bottom: 1px solid var(--line);\n  }\n\n  .hud-row {\n    display: flex;\n    align-items: center;\n    gap: var(--space-sm);\n    max-width: 720px;\n    margin: 0 auto;\n  }\n\n  .hp-wrap { flex: 1 1 auto; min-width: 0; }\n\n  .hp-label {\n    display: flex;\n    justify-content: space-between;\n    font-size: 11px;\n    letter-spacing: 0.08em;\n    color: var(--paper-faint);\n    margin-bottom: 6px;\n    font-variant-numeric: tabular-nums;\n  }\n\n  .hp-track {\n    height: 6px;\n    border-radius: 99px;\n    background: rgba(233, 227, 211, 0.10);\n    overflow: hidden;\n  }\n\n  .hp-fill {\n    height: 100%;\n    width: 100%;\n    border-radius: 99px;\n    background: linear-gradient(90deg, var(--amber-dim), var(--amber));\n    box-shadow: 0 0 14px rgba(216, 163, 60, 0.45);\n    transition: width 0.6s var(--ease), background 0.6s var(--ease);\n  }\n\n  .hp-fill.low { background: linear-gradient(90deg, #6d2a20, var(--blood)); box-shadow: 0 0 14px rgba(155, 58, 44, 0.5); }\n\n  .meters { display: flex; gap: 10px; align-items: center; flex: 0 0 auto; }\n\n  .meter {\n    display: flex;\n    align-items: center;\n    gap: 6px;\n    font-size: 11px;\n    color: var(--paper-faint);\n    letter-spacing: 0.06em;\n  }\n\n  .meter-dots { display: flex; gap: 4px; }\n\n  .dot {\n    width: 9px; height: 9px; border-radius: 50%;\n    background: #33352b;\n    box-shadow: inset 0 0 0 1px rgba(233, 227, 211, 0.14);\n    transition: background 0.4s var(--ease), box-shadow 0.4s var(--ease);\n  }\n  .dot.on-food { background: #b99a52; box-shadow: 0 0 8px rgba(185, 154, 82, 0.55); }\n  .dot.on-warn { background: var(--blood); box-shadow: 0 0 8px rgba(155, 58, 44, 0.65); }\n\n  /* ---------- 对话流 ---------- */\n  .stream {\n    position: relative;\n    z-index: 1;\n    flex: 1 1 auto;\n    overflow-y: auto;\n    padding: var(--space-md) var(--space-md) var(--space-lg);\n    scroll-behavior: smooth;\n  }\n\n  .thread {\n    max-width: 720px;\n    margin: 0 auto;\n    display: flex;\n    flex-direction: column;\n    gap: var(--space-md);\n  }\n\n  .turn { display: flex; flex-direction: column; gap: 10px; }\n\n  .turn.player { align-items: flex-end; }\n\n  .player-line {\n    max-width: 82%;\n    padding: 10px 14px;\n    border-radius: var(--radius) var(--radius) 4px var(--radius);\n    background: rgba(216, 163, 60, 0.10);\n    border: 1px solid rgba(216, 163, 60, 0.22);\n    color: #f0e7cf;\n    font-size: 15px;\n    line-height: 1.6;\n  }\n\n  .gm { max-width: 100%; }\n\n  .narration {\n    font-family: \"Songti SC\", \"Noto Serif SC\", \"STSong\", serif;\n    font-size: 17px;\n    line-height: 1.9;\n    color: #cfc7b0;\n    letter-spacing: 0.01em;\n    padding-left: 12px;\n    border-left: 2px solid rgba(216, 163, 60, 0.35);\n    margin-bottom: 12px;\n  }\n\n  .body-text {\n    font-size: 16px;\n    line-height: 1.85;\n    color: var(--paper);\n  }\n\n  .status-line {\n    margin-top: 14px;\n    font-family: \"SFMono-Regular\", ui-monospace, Menlo, Consolas, monospace;\n    font-size: 12px;\n    letter-spacing: 0.04em;\n    color: var(--amber);\n    opacity: 0.92;\n  }\n\n  .status-line .warn { color: var(--blood); }\n\n  .ending-line {\n    font-family: \"Songti SC\", \"Noto Serif SC\", serif;\n    font-size: 18px;\n    color: #e6d8bd;\n  }\n\n  /* 打字光标 */\n  .caret {\n    display: inline-block;\n    width: 7px; height: 1.05em;\n    margin-left: 2px;\n    vertical-align: -0.15em;\n    background: rgba(233, 227, 211, 0.55);\n    animation: blink 1s steps(2, start) infinite;\n  }\n  @keyframes blink { 50% { opacity: 0; } }\n\n  /* ---------- 输入区 ---------- */\n  .composer {\n    position: sticky;\n    bottom: 0;\n    z-index: 5;\n    padding: var(--space-sm) var(--space-md) calc(var(--space-sm) + env(safe-area-inset-bottom));\n    background: linear-gradient(180deg, rgba(13, 14, 11, 0), rgba(13, 14, 11, 0.92) 42%);\n    backdrop-filter: blur(14px);\n    -webkit-backdrop-filter: blur(14px);\n  }\n\n  .composer-inner { max-width: 720px; margin: 0 auto; }\n\n  .chips {\n    display: flex;\n    gap: var(--space-sm);\n    overflow-x: auto;\n    padding-bottom: var(--space-sm);\n    scrollbar-width: none;\n  }\n  .chips::-webkit-scrollbar { display: none; }\n\n  .chip {\n    flex: 0 0 auto;\n    padding: 7px 12px;\n    border-radius: 99px;\n    border: 1px solid var(--line);\n    background: rgba(233, 227, 211, 0.04);\n    color: var(--paper-dim);\n    font-size: 13px;\n    cursor: pointer;\n    transition: background 0.2s var(--ease), color 0.2s var(--ease), transform 0.12s var(--ease);\n  }\n  .chip:hover { background: rgba(216, 163, 60, 0.12); color: #f1e7cd; }\n  .chip:active { transform: scale(0.97); }\n  .chip:focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }\n\n  .input-row {\n    display: flex;\n    gap: var(--space-sm);\n    align-items: flex-end;\n    padding: 8px;\n    border-radius: var(--radius);\n    border: 1px solid var(--line);\n    background: rgba(20, 21, 15, 0.86);\n    transition: border-color 0.2s var(--ease);\n  }\n  .input-row:focus-within { border-color: rgba(216, 163, 60, 0.45); }\n\n  textarea {\n    flex: 1 1 auto;\n    min-height: 24px;\n    max-height: 120px;\n    resize: none;\n    border: 0;\n    outline: 0;\n    background: transparent;\n    color: var(--paper);\n    font: inherit;\n    font-size: 15px;\n    line-height: 1.55;\n    padding: 6px 4px;\n  }\n  textarea::placeholder { color: var(--paper-faint); }\n\n  .send {\n    flex: 0 0 auto;\n    width: 40px; height: 40px;\n    display: grid; place-items: center;\n    border: 0;\n    border-radius: 12px;\n    background: linear-gradient(180deg, #e0ab45, #b5842b);\n    color: #1a1509;\n    font-size: 16px;\n    cursor: pointer;\n    box-shadow: 0 0 0 rgba(216, 163, 60, 0);\n    transition: transform 0.12s var(--ease), box-shadow 0.3s var(--ease), opacity 0.2s;\n  }\n  .send:hover { box-shadow: 0 0 22px rgba(216, 163, 60, 0.35); }\n  .send:active { transform: scale(0.96); }\n  .send[disabled] { opacity: 0.4; cursor: not-allowed; box-shadow: none; }\n\n  /* ---------- 结局层 ---------- */\n  .ending {\n    position: fixed;\n    inset: 0;\n    z-index: 20;\n    display: none;\n    place-items: center;\n    padding: var(--space-lg);\n    background: radial-gradient(70% 60% at 50% 40%, rgba(20, 12, 10, 0.86), rgba(6, 6, 5, 0.97));\n    backdrop-filter: blur(6px);\n    -webkit-backdrop-filter: blur(6px);\n    text-align: center;\n  }\n  .ending.show { display: grid; animation: fadeIn 0.8s var(--ease) both; }\n\n  @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }\n\n  .ending-title {\n    font-family: \"Songti SC\", \"Noto Serif SC\", serif;\n    font-size: 13px;\n    letter-spacing: 0.6em;\n    color: var(--blood);\n    margin-bottom: var(--space-md);\n    text-indent: 0.6em;\n  }\n\n  .ending-text {\n    font-family: \"Songti SC\", \"Noto Serif SC\", serif;\n    font-size: clamp(19px, 4.4vw, 26px);\n    line-height: 1.9;\n    color: #e3d6ba;\n    max-width: 24em;\n    margin: 0 auto var(--space-lg);\n  }\n\n  .restart {\n    padding: 12px 26px;\n    border-radius: 99px;\n    border: 1px solid rgba(216, 163, 60, 0.45);\n    background: transparent;\n    color: var(--amber);\n    font-size: 14px;\n    letter-spacing: 0.12em;\n    cursor: pointer;\n    transition: background 0.25s var(--ease), color 0.25s var(--ease);\n  }\n  .restart:hover { background: rgba(216, 163, 60, 0.14); color: #f4e6c4; }\n\n  .sr-only {\n    position: absolute; width: 1px; height: 1px;\n    padding: 0; margin: -1px; overflow: hidden;\n    clip: rect(0 0 0 0); white-space: nowrap; border: 0;\n  }\n\n  @media (min-width: 768px) {\n    .narration { font-size: 18px; }\n    .body-text { font-size: 16.5px; }\n    .thread { gap: 28px; }\n  }\n\n  @media (prefers-reduced-motion: reduce) {\n    * { animation: none !important; transition: none !important; }\n  }\n</style>\n</head>\n<body>\n<div class=\"stage\">\n  <header class=\"hud\" aria-label=\"状态栏\">\n    <div class=\"hud-row\">\n      <div class=\"hp-wrap\">\n        <div class=\"hp-label\">\n          <span>体力</span>\n          <span id=\"hpText\">100 / 100</span>\n        </div>\n        <div class=\"hp-track\"><div class=\"hp-fill\" id=\"hpFill\"></div></div>\n      </div>\n      <div class=\"meters\">\n        <div class=\"meter\" title=\"干粮\">\n          <span>干粮</span>\n          <span class=\"meter-dots\" id=\"foodDots\"></span>\n        </div>\n        <div class=\"meter\" title=\"警告\">\n          <span>警告</span>\n          <span class=\"meter-dots\" id=\"warnDots\"></span>\n        </div>\n      </div>\n    </div>\n  </header>\n\n  <main class=\"stream\" id=\"stream\">\n    <div class=\"thread\" id=\"thread\">\n      <div class=\"turn gm\">\n        <div class=\"narration\">草甸子上的水是黑的，你一脚踩下去，泥一直吸到脚踝。<br>老班长在前面停下，把腰间的鱼钩往里掖了掖：“小梁，看好两个病号。”<br>天快黑了，队伍的影子已经缩进雾里。</div>\n        <div class=\"status-line\">【体力】100/100　【干粮】3/3</div>\n      </div>\n    </div>\n  </main>\n\n  <footer class=\"composer\">\n    <div class=\"composer-inner\">\n      <div class=\"chips\" id=\"chips\" role=\"list\" aria-label=\"可选行动\">\n        <button class=\"chip\" role=\"listitem\" type=\"button\">我扶着病号往前走</button>\n        <button class=\"chip\" role=\"listitem\" type=\"button\">蹲下来看看水洼里有没有鱼</button>\n        <button class=\"chip\" role=\"listitem\" type=\"button\">老班长为什么总说自己吃过了？</button>\n      </div>\n      <div class=\"input-row\">\n        <label class=\"sr-only\" for=\"say\">你想做什么</label>\n        <textarea id=\"say\" rows=\"1\" placeholder=\"写下你要做的事……\" maxlength=\"200\"></textarea>\n        <button class=\"send\" id=\"sendBtn\" type=\"button\" aria-label=\"发送\">↑</button>\n      </div>\n    </div>\n  </footer>\n</div>\n\n<div class=\"ending\" id=\"ending\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"endingTitle\">\n  <div>\n    <div class=\"ending-title\" id=\"endingTitle\">本局结束</div>\n    <p class=\"ending-text\" id=\"endingText\"></p>\n    <button class=\"restart\" id=\"restartBtn\" type=\"button\">重新走一遍</button>\n  </div>\n</div>\n\n<script>\n(function () {\n  \"use strict\";\n\n  var API = \"/api/chat\";\n  var STORE_CONV = \"sxly.conv\";\n  var STORE_USER = \"sxly.user\";\n\n  var elThread = document.getElementById(\"thread\");\n  var elStream = document.getElementById(\"stream\");\n  var elSay = document.getElementById(\"say\");\n  var elSend = document.getElementById(\"sendBtn\");\n  var elHpFill = document.getElementById(\"hpFill\");\n  var elHpText = document.getElementById(\"hpText\");\n  var elFood = document.getElementById(\"foodDots\");\n  var elWarn = document.getElementById(\"warnDots\");\n  var elEnding = document.getElementById(\"ending\");\n  var elEndingText = document.getElementById(\"endingText\");\n  var elRestart = document.getElementById(\"restartBtn\");\n  var elChips = document.getElementById(\"chips\");\n\n  var state = { hp: 100, food: 3, warn: 0, busy: false };\n\n  function userId() {\n    var u = localStorage.getItem(STORE_USER);\n    if (!u) {\n      u = \"web-\" + Math.random().toString(36).slice(2, 10);\n      localStorage.setItem(STORE_USER, u);\n    }\n    return u;\n  }\n\n  function convId() { return localStorage.getItem(STORE_CONV) || \"\"; }\n  function setConvId(id) { if (id) localStorage.setItem(STORE_CONV, id); }\n\n  function dots(container, total, on, cls) {\n    container.innerHTML = \"\";\n    for (var i = 0; i < total; i++) {\n      var d = document.createElement(\"span\");\n      d.className = \"dot\" + (i < on ? \" \" + cls : \"\");\n      container.appendChild(d);\n    }\n  }\n\n  function paintHud() {\n    var pct = Math.max(0, Math.min(100, state.hp));\n    elHpFill.style.width = pct + \"%\";\n    elHpFill.classList.toggle(\"low\", pct <= 30);\n    elHpText.textContent = Math.round(pct) + \" / 100\";\n    dots(elFood, 3, state.food, \"on-food\");\n    dots(elWarn, 2, state.warn, \"on-warn\");\n  }\n\n  function scrollDown() {\n    elStream.scrollTop = elStream.scrollHeight;\n  }\n\n  function parseStatus(text) {\n    var m = text.match(/【体力】\\s*(\\d+)\\s*\\/\\s*100/);\n    if (m) state.hp = parseInt(m[1], 10);\n    var f = text.match(/【干粮】\\s*(\\d+)\\s*\\/\\s*3/);\n    if (f) state.food = parseInt(f[1], 10);\n    var w = text.match(/【警告】\\s*(\\d+)\\s*\\/\\s*2/);\n    state.warn = w ? parseInt(w[1], 10) : 0;\n    paintHud();\n  }\n\n  // 把整段文本拆成 旁白 / 正文 / 状态行 / 结局 / 可选行动\n  function renderGm(container, text, done) {\n    var lines = text.split(/\\n{2,}/).map(function (s) { return s.trim(); }).filter(Boolean);\n    var statusLine = \"\";\n    var narration = \"\";\n    var bodyLines = [];\n    var endingText = \"\";\n    var options = [];\n\n    lines.forEach(function (line, idx) {\n      if (/^【(体力|干粮|警告)】/.test(line)) { statusLine = line; return; }\n      if (/^【(?:可选|参考)行动】/.test(line)) {\n        options = line.replace(/^【(?:可选|参考)行动】\\s*/, \"\").split(/[｜|、]/).map(function (s) { return s.trim(); }).filter(Boolean);\n        return;\n      }\n      if (/^【结局】/.test(line)) { endingText = line.replace(/^【结局】\\s*/, \"\"); return; }\n      if (/^（本局结束/.test(line)) { endingText = (endingText ? endingText + \"\\n\" : \"\") + line; return; }\n      if (idx === 0 && !narration && line.length <= 80 && /[。！？…]$/.test(line)) { narration = line; return; }\n      bodyLines.push(line);\n    });\n\n    if (options.length) setChips(options);\n\n    // 复用节点并按固定顺序重排：旁白 → 正文 → 结局 → 状态\n    function slot(cls) {\n      var el = container.querySelector(\".\" + cls);\n      if (!el) {\n        el = document.createElement(\"div\");\n        el.className = cls;\n      }\n      return el;\n    }\n\n    var n = slot(\"narration\");\n    var b = slot(\"body-text\");\n    var e = slot(\"ending-line\");\n    var s = slot(\"status-line\");\n\n    n.innerHTML = narration ? narration.replace(/</g, \"&lt;\") : \"\";\n    b.textContent = bodyLines.join(\"\\n\\n\");\n    e.textContent = endingText;\n    s.innerHTML = statusLine ? statusLine.replace(/【警告】[^　]*2\\/2/, '<span class=\"warn\">$&</span>') : \"\";\n\n    if (!done && b.textContent) {\n      var c = document.createElement(\"span\");\n      c.className = \"caret\";\n      b.appendChild(c);\n    }\n\n    [n, b, e, s].forEach(function (el) {\n      if (el.textContent.trim()) container.appendChild(el);\n      else if (el.parentNode) el.remove();\n    });\n\n    if (statusLine) parseStatus(statusLine);\n  }\n\n  function setChips(list) {\n    elChips.innerHTML = \"\";\n    list.slice(0, 3).forEach(function (text) {\n      var b = document.createElement(\"button\");\n      b.className = \"chip\";\n      b.type = \"button\";\n      b.setAttribute(\"role\", \"listitem\");\n      b.textContent = text;\n      elChips.appendChild(b);\n    });\n  }\n\n  function addPlayer(text) {\n    var turn = document.createElement(\"div\");\n    turn.className = \"turn player\";\n    var line = document.createElement(\"div\");\n    line.className = \"player-line\";\n    line.textContent = text;\n    turn.appendChild(line);\n    elThread.appendChild(turn);\n    scrollDown();\n  }\n\n  function addGm() {\n    var turn = document.createElement(\"div\");\n    turn.className = \"turn gm\";\n    turn.setAttribute(\"aria-live\", \"polite\");\n    elThread.appendChild(turn);\n    scrollDown();\n    return turn;\n  }\n\n  function showEnding(text) {\n    elEndingText.textContent = text || \"风从草尖上刮过去，没有人再喊你的名字。\";\n    elEnding.classList.add(\"show\");\n    elRestart.focus();\n  }\n\n  function setBusy(v) {\n    state.busy = v;\n    elSend.disabled = v;\n    elSay.disabled = v;\n  }\n\n  function send(text) {\n    text = (text || \"\").trim();\n    if (!text || state.busy) return;\n\n    addPlayer(text);\n    elSay.value = \"\";\n    elSay.style.height = \"auto\";\n    setBusy(true);\n\n    var turn = addGm();\n    var buffer = \"\";\n\n    fetch(API, {\n      method: \"POST\",\n      headers: { \"Content-Type\": \"application/json\" },\n      body: JSON.stringify({ query: text, conversation_id: convId(), user: userId() })\n    }).then(function (res) {\n      if (!res.ok) throw new Error(\"HTTP \" + res.status);\n      var reader = res.body.getReader();\n      var decoder = new TextDecoder(\"utf-8\");\n      var carry = \"\";\n\n      function pump() {\n        return reader.read().then(function (r) {\n          if (r.done) {\n            renderGm(turn, buffer, true);\n            requestAnimationFrame(function () {\n              scrollDown();\n              setTimeout(scrollDown, 120);\n            });\n            setBusy(false);\n            var m = buffer.match(/【结局】\\s*([\\s\\S]*?)(?:\\n{2,}【|（本局结束|$)/);\n            if (m) showEnding(m[1].trim());\n            return;\n          }\n          carry += decoder.decode(r.value, { stream: true });\n          var parts = carry.split(\"\\n\\n\");\n          carry = parts.pop();\n          parts.forEach(function (block) {\n            block.split(\"\\n\").forEach(function (line) {\n              if (line.indexOf(\"data:\") !== 0) return;\n              var payload = line.slice(5).trim();\n              if (!payload || payload === \"[DONE]\") return;\n              try {\n                var j = JSON.parse(payload);\n                if (j.conversation_id) setConvId(j.conversation_id);\n                if (j.event === \"message\" && typeof j.answer === \"string\") {\n                  buffer += j.answer;\n                  renderGm(turn, buffer, false);\n                  scrollDown();\n                }\n              } catch (e) { /* 忽略非 JSON 行 */ }\n            });\n          });\n          return pump();\n        });\n      }\n      return pump();\n    }).catch(function (err) {\n      renderGm(turn, \"【体力】\" + state.hp + \"/100　【干粮】\" + state.food + \"/3\", true);\n      var tip = document.createElement(\"div\");\n      tip.className = \"status-line\";\n      tip.textContent = \"连接失败：\" + err.message + \"（检查代理是否在跑）\";\n      turn.appendChild(tip);\n      setBusy(false);\n    });\n  }\n\n  elSend.addEventListener(\"click\", function () { send(elSay.value); });\n\n  elSay.addEventListener(\"keydown\", function (e) {\n    if (e.key === \"Enter\" && !e.shiftKey) {\n      e.preventDefault();\n      send(elSay.value);\n    }\n  });\n\n  elSay.addEventListener(\"input\", function () {\n    elSay.style.height = \"auto\";\n    elSay.style.height = Math.min(elSay.scrollHeight, 120) + \"px\";\n  });\n\n  elChips.addEventListener(\"click\", function (e) {\n    var chip = e.target.closest(\".chip\");\n    if (chip) send(chip.textContent);\n  });\n\n  elRestart.addEventListener(\"click\", function () {\n    localStorage.removeItem(STORE_CONV);\n    state = { hp: 100, food: 3, warn: 0, busy: false };\n    paintHud();\n    elEnding.classList.remove(\"show\");\n    elThread.innerHTML = \"\";\n    var turn = document.createElement(\"div\");\n    turn.className = \"turn gm\";\n    turn.innerHTML = '<div class=\"narration\">草甸子上的水是黑的，你一脚踩下去，泥一直吸到脚踝。<br>老班长在前面停下，把腰间的鱼钩往里掖了掖：“小梁，看好两个病号。”<br>天快黑了，队伍的影子已经缩进雾里。</div><div class=\"status-line\">【体力】100/100　【干粮】3/3</div>';\n    elThread.appendChild(turn);\n    elSay.focus();\n  });\n\n  paintHud();\n  elSay.focus();\n})();\n</script>\n</body>\n</html>\n";

const DEMO_SCRIPT = [
  {
    answer:
      "草甸子一脚深一脚浅，风从背后推着人。\n\n" +
      "你架着病号的胳膊往前挪，泥水从鞋帮渗进来。老班长回头看了一眼，放慢脚步等着你们。\n\n" +
      "【体力】93/100　【干粮】3/3\n\n" +
      "【可选行动】扶他往前走 ｜ 找块干地歇脚 ｜ 问老班长还有多远",
    conv: "demo-1"
  },
  {
    answer:
      "草甸子上的脚印很快被水渗平，风一阵紧过一阵。\n\n" +
      "你一屁股坐在草墩子上，不动了。老班长走出几步回头，眉头拧着：“小梁，起来。”\n\n" +
      "【体力】82/100　【干粮】3/3　【警告】1/2\n\n" +
      "【可选行动】撑着站起来 ｜ 就这么坐着 ｜ 抓把草根嚼",
    conv: "demo-1"
  },
  {
    answer: "【结局】\n草叶上的雾气漫过脚踝，再没有声音。\n\n（本局结束。刷新页面重新开始。）",
    conv: "demo-1"
  }
];

let demoHit = 0;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

function sse(stream) {
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "connection": "keep-alive"
    }
  });
}

function demoResponse() {
  const item = DEMO_SCRIPT[Math.min(demoHit, DEMO_SCRIPT.length - 1)];
  demoHit += 1;
  const chunks = item.answer.match(/[\s\S]{1,14}/g) || [];
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      let i = 0;
      const tick = () => {
        if (i >= chunks.length) {
          controller.enqueue(enc.encode(`data: ${JSON.stringify({ event: "message_end", conversation_id: item.conv })}\n\n`));
          controller.close();
          return;
        }
        controller.enqueue(enc.encode(`data: ${JSON.stringify({ event: "message", answer: chunks[i], conversation_id: item.conv })}\n\n`));
        i += 1;
        setTimeout(tick, 45);
      };
      tick();
    }
  });
  return sse(stream);
}

function gateOk(request, env) {
  if (!env.GATE_KEY) return true;
  const k = new URL(request.url).searchParams.get("k");
  return k === env.GATE_KEY;
}

const GATE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>需要口令</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0e0b;color:#e9e3d3;font-family:system-ui,"PingFang SC",sans-serif}form{display:flex;gap:8px}input{padding:10px 12px;border-radius:10px;border:1px solid rgba(233,227,211,.2);background:#14150f;color:#e9e3d3;font-size:15px}button{padding:10px 16px;border-radius:10px;border:0;background:#d8a33c;color:#1a1509;font-size:15px}</style></head><body><form method="get"><input name="k" placeholder="输入口令" autofocus><button type="submit">进入</button></form></body></html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!gateOk(request, env)) {
      if (url.pathname.indexOf("/api/") === 0) return json({ error: "need gate key" }, 401);
      return new Response(GATE_HTML, { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return new Response(HTML, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }
      });
    }

    if (request.method === "GET" && url.pathname === "/api/health") {
      return json({ ok: true, mode: env.DIFY_API_KEY ? "dify" : "demo", gated: Boolean(env.GATE_KEY) });
    }

    if (request.method === "POST" && url.pathname === "/api/chat") {
      if (!env.DIFY_API_KEY) return demoResponse();

      let body;
      try {
        body = await request.json();
      } catch (e) {
        return json({ error: "bad json" }, 400);
      }

      const base = (env.DIFY_BASE || "https://api.dify.ai/v1").replace(/\/+$/, "");
      const upstream = await fetch(`${base}/chat-messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.DIFY_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          inputs: {},
          query: body.query,
          response_mode: "streaming",
          conversation_id: body.conversation_id || "",
          user: body.user || "web-visitor"
        })
      });

      if (!upstream.ok || !upstream.body) {
        const detail = await upstream.text().catch(() => "");
        return json({ error: "dify error", status: upstream.status, detail: detail.slice(0, 500) }, upstream.status || 502);
      }

      return sse(upstream.body);
    }

    return new Response("not found", { status: 404 });
  }
};
