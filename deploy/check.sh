#!/usr/bin/env bash
# 部署后自检：服务活着吗、模式对不对、知识库齐不齐
set -uo pipefail

echo "== 服务状态"
systemctl is-active xinghuo || true
systemctl status xinghuo --no-pager -n 5 2>/dev/null | tail -n 8

echo
echo "== 健康检查"
PORT_LOCAL=$(awk -F= '/^PORT=/{print $2}' /etc/xinghuo.env 2>/dev/null | tail -1)
PORT_LOCAL=${PORT_LOCAL:-80}
body=$(curl -fsS --max-time 5 "http://127.0.0.1:${PORT_LOCAL}/api/health" 2>/dev/null || true)
if [ -z "$body" ]; then
  echo "❌ 连不上 127.0.0.1:${PORT_LOCAL}/api/health，看日志：journalctl -u xinghuo -n 50 --no-pager"
  exit 1
fi
if command -v python3 >/dev/null 2>&1; then
  echo "$body" | python3 -m json.tool
else
  echo "$body"
fi

case "$body" in
  *'"mode":"engine"'*) echo "✅ 模式正确" ;;
  *'"mode":"demo"'*)   echo "❌ 还在演示模式：/etc/xinghuo.env 里的 DEEPSEEK_API_KEY 没读到" ;;
  *)                   echo "⚠️ 模式不是 engine，检查环境变量" ;;
esac

case "$body" in
  *'"chunks":76'*) echo "✅ 知识库 76 块齐全" ;;
  *'"chunks":'*)   echo "⚠️ 知识库块数不是 76：web/kb 里的 md 可能没传全" ;;
esac

case "$body" in
  *'"rules":"v4"'*) echo "✅ 规则引擎 v4（确定性结算 + Agent 轨迹）" ;;
  *)                echo "⚠️ 不是 v4：服务器还在跑旧版 server.mjs/engine.mjs，重新打包上传" ;;
esac

echo
echo "== 页面（HEAD，评委/爬虫/探活都先发 HEAD）"
for p in / /home.html /story.html /agent.html /assets/home.webp; do
  code=$(curl -s -o /dev/null -w '%{http_code}' -I --max-time 5 "http://127.0.0.1:${PORT_LOCAL}${p}")
  if [ "$code" = "200" ]; then echo "✅ HEAD ${p} 200"; else echo "❌ HEAD ${p} ${code}"; fi
done

echo
echo "== 端口"
ss -ltnp 2>/dev/null | grep -E ":(${PORT_LOCAL}|80|443)\b" || echo "没看到 ${PORT_LOCAL}/80/443 监听"

echo
echo "== 最近日志"
journalctl -u xinghuo -n 15 --no-pager 2>/dev/null | tail -n 15
