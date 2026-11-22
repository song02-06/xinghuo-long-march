import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEngine } from "./engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 启动时读取同目录 .env（不覆盖已存在的系统环境变量）。
// 这样直接 `node server.mjs` 就能用本地 Key；部署平台注入的环境变量优先级更高。
try {
  const envText = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
} catch {}

const PORT = Number(process.env.PORT || 8787);
const DIFY_BASE = (process.env.DIFY_BASE || "https://api.dify.ai/v1").replace(/\/+$/, "");
const DIFY_API_KEY = process.env.DIFY_API_KEY || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";
const FORCE_DEMO = process.env.DEMO === "1";

// 优先级：本地引擎（DeepSeek）> Dify 云端 > 离线剧本
const ENGINE = !FORCE_DEMO && !!DEEPSEEK_API_KEY;
const DEMO = FORCE_DEMO || (!ENGINE && !DIFY_API_KEY);
const MODE = DEMO ? "demo" : ENGINE ? "engine" : "dify";
const engine = ENGINE ? createEngine({ apiKey: DEEPSEEK_API_KEY }) : null;

// 公网演示用的简易限流：同一 IP 每小时最多 RATE_LIMIT 次（0 = 不限）
const RATE_LIMIT = Number(process.env.RATE_LIMIT || 120);
const rateMap = new Map();
function limited(ip) {
  if (!RATE_LIMIT || RATE_LIMIT <= 0) return false;
  const now = Date.now();
  const rec = rateMap.get(ip);
  if (!rec || now > rec.reset) {
    rateMap.set(ip, { n: 1, reset: now + 3600 * 1000 });
    return false;
  }
  rec.n += 1;
  return rec.n > RATE_LIMIT;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, rec] of rateMap) if (now > rec.reset) rateMap.delete(ip);
}, 10 * 60 * 1000).unref();
const DIFY_TIMEOUT_MS = Number(process.env.DIFY_TIMEOUT_MS || 180000);

const indexPath = path.join(__dirname, "index.html");
const storyPath = path.join(__dirname, "story.html");
const homePath = path.join(__dirname, "home.html");
const agentPath = path.join(__dirname, "agent.html");
const assetDir = path.join(__dirname, "assets");
const MIME = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".mp3": "audio/mpeg",
  ".svg": "image/svg+xml"
};

// head = true 时只回头，不写体：curl -I、WebFetch、SEO/探活都先发 HEAD，
// 只认 GET 会让这些请求拿到 404，看起来像页面不存在。
function sendFile(res, file, type, cache, head) {
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(head ? undefined : "not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": buf.length,
      "Cache-Control": cache
    });
    res.end(head ? undefined : buf);
  });
}

// ---- 离线演示：没有 API Key 时用剧本跑通界面 ----
// 覆盖七天七夜的关键六幕：分粮 → 断粮 → 鱼钩 → 撞见嚼鱼骨 → 濒死 → 出草地
const demoScript = [
  {
    answer:
      "毛儿盖的夜，风把油灯吹得直晃。\n\n" +
      "三份青稞面摊在油布上。老班长把烟按灭，没说话。你把多的半份推给了他。\n\n" +
      "【体力】96/100　【干粮】3/3　【鱼获】0　【违规】0/3　【掉队】0/3　【第 1 轮】\n\n" +
      "【参考行动】三份匀开（-2体） ｜ 多留半份给他（-1体） ｜ 问进草地要几天（-2体）",
    conv: "demo-1"
  },
  {
    answer:
      "锅底刮出最后一把青稞面，水一开就没了影。\n\n" +
      "汤寡得能照见人。老班长把碗先端给小周和小郑，自己蹲在一边，说“吃过了”。\n\n" +
      "【日结】第 1 天结束　行军 -3　断粮 -3\n\n" +
      "【体力】74/100　【干粮】0/3　【鱼获】0　【违规】0/3　【掉队】0/3　【第 5 轮】\n\n" +
      "【参考行动】翻草根找野菜（-4体） ｜ 追问他吃了什么（-2体） ｜ 把碗推给小郑（-3体）",
    conv: "demo-1"
  },
  {
    answer:
      "水塘边没有风，只有蚊子。\n\n" +
      "一根缝衣针弯成钩，绑腿拆下来搓成线。钩子甩进水里，过了很久浮子才动。一共三条，小的只有指头长。\n\n" +
      "【体力】51/100　【干粮】0/3　【鱼获】3　【违规】0/3　【掉队】0/3　【第 9 轮】\n\n" +
      "【参考行动】守塘再钓一会儿（-6体） ｜ 把鱼全下锅（-2体） ｜ 问他为什么不吃（-3体）",
    conv: "demo-1"
  },
  {
    answer:
      "火堆暗下去，只剩一点红。\n\n" +
      "小周喝了汤睡下。你回头，看见老班长蹲在暗处——手里是两根草根，还有你碗底剩下的鱼骨头。他抬眼看你，把手指按在嘴唇上。\n\n" +
      "【体力】36/100　【干粮】0/3　【鱼获】1　【违规】0/3　【掉队】0/3　【第 13 轮】\n\n" +
      "【参考行动】装作没看见（-2体） ｜ 把剩的推给他（-4体） ｜ 低声说你也得吃（-4体）",
    conv: "demo-1"
  },
  {
    answer:
      "雨下了半夜，火彻底灭了。\n\n" +
      "你的腿再也抬不起来，坐下去，水漫到腰。有人掰开你的嘴，一口滚烫的汤灌进来——是老班长。他只剩半张脸在雨里，说：走。\n\n" +
      "【体力】12/100　【干粮】0/3　【鱼获】0　【违规】0/3　【掉队】0/3　【第 16 轮】\n\n" +
      "【参考行动】抓住他递来的手（-3体） ｜ 把汤推回去（-2体） ｜ 问他还能不能走（-2体）",
    conv: "demo-1"
  },
  {
    answer:
      "【结局·走出草地】\n" +
      "草变硬了。你把手伸进衣袋，摸到那枚钩子。\n\n" +
      "【第 21 轮】\n\n" +
      "（本局结束。刷新页面重新开始。）",
    conv: "demo-1"
  }
];
let demoHit = 0;

// 离线演示也给一条轨迹，保证前端“判定轨迹”面板在任何模式下都看得见
const DEMO_TRACE = {
  route: "离线演示",
  role: "剧情 GM · 时空引导员",
  sources: ["D1 / 七天七夜剧情锚点"],
  router: null,
  tool: { name: "demo_script", action: "固定剧本", before: null, after: null, deltas: {}, dayReport: [], notes: [] },
  validation: { ok: true, issues: [], repaired: false },
  options: [],
  note: "没有 API Key 时的界面演示，数值不代表真实结算",
  model: "demo"
};

// ---- Dify 健康度 + 熔断 ----
let difyFailStreak = 0;          // 连续失败次数
let difyCooldownUntil = 0;       // 被熔断后，到这个时间戳之前都返回友好提示
const DIFY_FAIL_THRESHOLD = 3;   // 连续失败几次后熔断
const DIFY_COOLDOWN_MS = 45000;  // 熔断冷却 45 秒

function difyAvailable() {
  if (DEMO) return false;
  if (Date.now() < difyCooldownUntil) return false;
  return true;
}

function markDifyFail() {
  difyFailStreak += 1;
  if (difyFailStreak >= DIFY_FAIL_THRESHOLD) {
    difyCooldownUntil = Date.now() + DIFY_COOLDOWN_MS;
    console.log(`[dify] 熔断！连续失败 ${difyFailStreak} 次，${DIFY_COOLDOWN_MS/1000}s 内返回友好提示`);
  }
}
function markDifyOk() {
  difyFailStreak = 0;
}

// Dify 不可用时，返回 SSE 格式的友好提示（不是 demo 剧本，不跳剧情）
function runWarmDown(res) {
  const remain = Math.max(0, Math.ceil((difyCooldownUntil - Date.now()) / 1000));
  const text = `\u2026网络不太稳，老班长的话还没传过来\u2026（${remain}秒后自动重试）`;
  sseHead(res);
  res.write(`data: ${JSON.stringify({ event: "message", answer: text, conversation_id: "" })}\n\n`);
  res.write(`data: ${JSON.stringify({ event: "message_end", conversation_id: "" })}\n\n`);
  res.end();
}

function sseHead(res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
}

function sseWrite(res, obj) {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  } catch {
    /* 客户端已经断开，不再往外写 */
  }
}

function runDemo(res) {
  const item = demoScript[Math.min(demoHit, demoScript.length - 1)];
  demoHit += 1;
  sseHead(res);
  res.write(`data: ${JSON.stringify({ event: "meta", trace: DEMO_TRACE })}\n\n`);
  const chunks = item.answer.match(/[\s\S]{1,14}/g) || [];
  let i = 0;
  const timer = setInterval(() => {
    if (i >= chunks.length) {
      clearInterval(timer);
      res.write(`data: ${JSON.stringify({ event: "message_end", conversation_id: item.conv })}\n\n`);
      res.end();
      return;
    }
    res.write(
      `data: ${JSON.stringify({
        event: "message",
        answer: chunks[i],
        conversation_id: item.conv
      })}\n\n`
    );
    i += 1;
  }, 45);
}

// 引擎是一次性拿到整段再逐块吐给前端，保留打字机的观感
function streamAnswer(res, text, conv, trace) {
  sseHead(res);
  if (trace) {
    res.write(`data: ${JSON.stringify({ event: "meta", trace })}\n\n`);
  }
  const chunks = String(text).match(/[\s\S]{1,14}/g) || [];
  let i = 0;
  const timer = setInterval(() => {
    if (i >= chunks.length) {
      clearInterval(timer);
      res.write(`data: ${JSON.stringify({ event: "message_end", conversation_id: conv })}\n\n`);
      res.end();
      return;
    }
    res.write(
      `data: ${JSON.stringify({
        event: "message",
        answer: chunks[i],
        conversation_id: conv
      })}\n\n`
    );
    i += 1;
  }, 24);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    // 按 Buffer 收集再一次性解码：直接 raw += chunk 会把每个 chunk 单独 toString，
    // 中文（UTF-8 三字节）被 TCP 切成两半时会产生 U+FFFD，query 内容被静默破坏。
    const chunks = [];
    let bytes = 0;
    let done = false;
    req.on("data", (c) => {
      if (done) return;
      chunks.push(c);
      bytes += c.length;
      if (bytes > 1e6) {
        done = true;
        reject(new Error("payload too large"));
        // 不 req.destroy()：让服务端能正常回 413；done 标记已停止累积，内存不再增长。
      }
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (e) => { if (!done) { done = true; reject(e); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const HEAD = req.method === "HEAD";
  const GET = req.method === "GET" || HEAD;

  // 入口是封面 home.html；点【进入】带 ?from=home 进 story.html，那边会跳过自己的开场
  if (GET && (url.pathname === "/" || url.pathname === "/home.html")) {
    sendFile(res, homePath, "text/html; charset=utf-8", "no-cache", HEAD);
    return;
  }

  if (GET && url.pathname === "/story.html") {
    sendFile(res, storyPath, "text/html; charset=utf-8", "no-cache", HEAD);
    return;
  }

  if (GET && (url.pathname === "/agent.html" || url.pathname === "/agent")) {
    sendFile(res, agentPath, "text/html; charset=utf-8", "no-cache", HEAD);
    return;
  }

  if (GET && url.pathname === "/index.html") {
    sendFile(res, indexPath, "text/html; charset=utf-8", "no-cache", HEAD);
    return;
  }

  if (GET && url.pathname.startsWith("/assets/")) {
    const file = path.join(assetDir, path.normalize(url.pathname.slice("/assets/".length)));
    if (!file.startsWith(assetDir + path.sep)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(HEAD ? undefined : "forbidden");
      return;
    }
    sendFile(res, file, MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "public, max-age=31536000, immutable", HEAD);
    return;
  }

  if (GET && url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, mode: MODE, engine: engine ? engine.stats() : null }));
    return;
  }

  // 刷新页面后恢复上一局；没有对局或非引擎模式就返回 state:null
  if (GET && url.pathname === "/api/state") {
    const conv = url.searchParams.get("conversation_id") || "";
    const data = engine && conv ? engine.stateOf(conv) : null;
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(data || { state: null }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    let raw;
    try {
      raw = await readBody(req);
    } catch (err) {
      // 超大 body / 连接中断不能变成未处理的 Promise 拒绝，否则 Node 会终止整个进程
      console.log(`[chat] 请求体读取失败：${err.message}`);
      if (!res.headersSent) {
        res.writeHead(413, { "Content-Type": "application/json; charset=utf-8" });
      }
      if (!res.writableEnded) res.end(JSON.stringify({ error: "请求太大，请缩短内容。" }));
      return;
    }
    let body = {};
    try { body = JSON.parse(raw || "{}"); } catch (e) {}

    // 公网演示：先挡一下刷量的
    const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "?";
    if (limited(ip)) {
      res.writeHead(429, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "这一局先看到这里，过一会儿再来。" }));
      return;
    }

    // ===== 纯 DEMO 模式（没配 Key）→ 固定剧本跑 =====
    if (DEMO) {
      const convId = body.conversation_id;
      if (!convId) demoHit = 0;
      console.log(`[chat] → demo 剧本`);
      runDemo(res);
      return;
    }

    // ===== 本地引擎：关键词检索 + DeepSeek + 结算（不经过 Dify）=====
    if (ENGINE) {
      let opened = false;
      const ensureSse = () => {
        if (!opened) {
          if (!res.destroyed && !res.writableEnded) sseHead(res);
          opened = true;
        }
      };
      try {
        console.log(`[chat] → engine stream query="${(body.query || "").slice(0, 40)}" conv="${(body.conversation_id || "").slice(0, 14)}"`);
        const out = await engine.chat({
          query: body.query,
          conversationId: body.conversation_id,
          stream: true,
          onMeta(meta) {
            ensureSse();
            sseWrite(res, meta);
          },
          onDelta(text) {
            ensureSse();
            sseWrite(res, { event: "delta", text });
          }
        });

        if (out.streamed) {
          ensureSse();
          sseWrite(res, {
            event: "message_end",
            conversation_id: out.conversationId,
            answer: out.answer,
            state: out.state,
            options: out.options,
            dayReport: out.dayReport,
            trace: out.trace,
            ending: out.ending || ""
          });
          res.end();
        } else {
          // 玩法求助 / 史实问答这类不走叙述的回合，沿用整段流
          streamAnswer(res, out.answer, out.conversationId, out.trace);
        }
      } catch (err) {
        console.error(`[chat] engine 失败:`, err.message);
        if (!res.headersSent) {
          res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: err.message }));
        } else {
          sseWrite(res, { event: "error", message: err.message });
          res.end();
        }
      }
      return;
    }

    // ===== 接了 Dify，熔断中 → 友好提示（不跳剧情）=====
    if (!difyAvailable()) {
      const cdLeft = Math.ceil((difyCooldownUntil - Date.now()) / 1000);
      console.log(`[chat] → 熔断中，友好提示（剩 ${cdLeft}s）`);
      runWarmDown(res);
      return;
    }

    try {
      console.log(`[chat] query="${(body.query||"").slice(0,40)}" conv="${(body.conversation_id||"").slice(0,12)}..."`);

      async function askDify(convId) {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), DIFY_TIMEOUT_MS);
        try {
          return await fetch(`${DIFY_BASE}/chat-messages`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${DIFY_API_KEY}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              inputs: {},
              query: body.query,
              response_mode: "streaming",
              conversation_id: convId || "",
              user: body.user || "web-visitor"
            }),
            signal: controller.signal
          });
        } finally { clearTimeout(t); }
      }

      let upstream;
      try {
        upstream = await askDify(body.conversation_id || "");
      } catch (netErr) {
        markDifyFail();
        console.log(`[chat] Dify 网络错误 → 友好提示: ${netErr.message}`);
        runWarmDown(res);
        return;
      }

      // conv 问题（404 不存在 / 400 格式不对）→ 清空重试一次
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => "");
        const convErr = text.indexOf("Conversation Not Exists") !== -1
          || text.indexOf("must be a valid UUID") !== -1
          || text.indexOf("invalid_param") !== -1;
        if (convErr && body.conversation_id) {
          console.log(`[chat] conv 无效（${upstream.status}），重开`);
          upstream = await askDify("");
        }
      }

      // 还是不行 → 记失败 + 友好提示
      if (!upstream.ok || !upstream.body) {
        const text = await upstream.text().catch(() => "");
        markDifyFail();
        console.log(`[chat] Dify ${upstream.status} → 友好提示: ${text.slice(0,150)}`);
        runWarmDown(res);
        return;
      }

      markDifyOk();
      sseHead(res);
      let nChunks = 0;
      const reader = upstream.body.getReader();
      const pump = async () => {
        const { done, value } = await reader.read();
        if (done) {
          console.log(`[chat] ✓ Dify 流式完成，${nChunks} chunks`);
          res.end();
          return;
        }
        nChunks++;
        res.write(value);
        await pump();
      };
      await pump();
    } catch (err) {
      markDifyFail();
      console.error(`[chat] catch → 友好提示:`, err.message);
      runWarmDown(res);
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("not found");
});

server.listen(PORT, () => {
  console.log(`星火长征路前端已启动： http://localhost:${PORT}`);
  const label = {
    demo: "离线演示（无 Key，用内置六幕剧本）",
    engine: "本地引擎（DeepSeek 直连，免 Dify）",
    dify: "接入 Dify 云端"
  }[MODE];
  console.log(`模式： ${label}`);
  if (engine) {
    const s = engine.stats();
    console.log(`知识库： ${s.chunks} 块 · ${s.kbDir || "未找到目录"}`);
    console.log(`模型： ${s.model} · ${s.base}`);
  }
});
