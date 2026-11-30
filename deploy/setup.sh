#!/usr/bin/env bash
# 星火长征路：小红军的抉择 · 一键部署（Ubuntu / Debian）
# 用法：sudo bash setup.sh /tmp/xinghuo-web.tar.gz
set -euo pipefail

APP_DIR=/opt/xinghuo
RUN_USER=xinghuo
ENV_FILE=/etc/xinghuo.env
UNIT=/etc/systemd/system/xinghuo.service
TARBALL="${1:-/tmp/xinghuo-web.tar.gz}"

log()  { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m!! %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = "0" ] || fail "请用 root 运行：sudo bash $0 $TARBALL"
[ -f "$TARBALL" ] || fail "找不到 $TARBALL，先把 tar 包 scp 到 /tmp"

log "1/7 运行用户"
id "$RUN_USER" >/dev/null 2>&1 || \
  useradd --system --create-home --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$RUN_USER"

log "2/7 解包（保留已有对局）"
mkdir -p "$APP_DIR"
systemctl stop xinghuo 2>/dev/null || true
if [ -f "$APP_DIR/web/.engine-store.json" ]; then
  cp "$APP_DIR/web/.engine-store.json" /tmp/engine-store.bak
fi
rm -rf "$APP_DIR/web" "$APP_DIR/deploy"
tar -xzf "$TARBALL" -C "$APP_DIR"
[ -f "$APP_DIR/web/server.mjs" ] || fail "包里没有 web/server.mjs，打包可能失败"
[ -d "$APP_DIR/web/kb" ] || fail "包里没有 web/kb，知识库没打进去"
if [ -f /tmp/engine-store.bak ]; then
  mv /tmp/engine-store.bak "$APP_DIR/web/.engine-store.json"
fi
chown -R "$RUN_USER:$RUN_USER" "$APP_DIR"
# nginx 走 alias 直接读 assets 时，需要能穿过 /opt/xinghuo
chmod 755 "$APP_DIR"

log "3/7 Node"
need=1
if command -v node >/dev/null 2>&1; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  [ "$major" -ge 18 ] && need=0
fi
if [ "$need" = "1" ]; then
  case "$(uname -m)" in
    aarch64|arm64) node_arch=arm64 ;;
    *)             node_arch=x64 ;;
  esac
  ver=20.18.0
  url="https://npmmirror.com/mirrors/node/v${ver}/node-v${ver}-linux-${node_arch}.tar.xz"
  echo "下载 $url"
  curl -fL --retry 2 "$url" -o /tmp/node.tar.xz || fail "Node 下载失败，请手动安装 Node 18+ 后重跑"
  tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1
  ln -sf /usr/local/bin/node /usr/bin/node
fi
echo "node $(node -v)"

log "4/7 内存"
mem_mb=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
if [ "$mem_mb" -lt 1500 ] && [ ! -f /swapfile ]; then
  echo "内存 ${mem_mb}MB，加 1G swap"
  (fallocate -l 1G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=1024) >/dev/null 2>&1
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

log "5/7 环境变量"
NEW_ENV=0
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<'EOF'
# 必填：DeepSeek API Key
DEEPSEEK_API_KEY=
# 直接对外用 80；挂 nginx 时改成 8787
PORT=80
DEEPSEEK_MODEL=deepseek-chat
# 同一 IP 每小时最多多少次，0 = 不限
RATE_LIMIT=120
EOF
  chmod 600 "$ENV_FILE"
  NEW_ENV=1
fi

log "6/7 systemd"
cat > "$UNIT" <<'EOF'
[Unit]
Description=星火长征路：小红军的抉择 (Node)
After=network.target

[Service]
Type=simple
User=xinghuo
WorkingDirectory=/opt/xinghuo/web
EnvironmentFile=/etc/xinghuo.env
# 2 核 2G：V8 堆压到 256M，给系统和 nginx 留余量；本服务常驻约 80M
Environment=NODE_OPTIONS=--max-old-space-size=256
ExecStart=/usr/bin/env node server.mjs
Restart=always
RestartSec=3
AmbientCapabilities=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
PrivateTmp=true
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable xinghuo >/dev/null 2>&1 || true

log "7/7 启动 + 自检"
systemctl restart xinghuo
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
fi

ok=0
PORT_LOCAL=$(awk -F= '/^PORT=/{print $2}' "$ENV_FILE" | tail -1)
PORT_LOCAL=${PORT_LOCAL:-80}
for _ in $(seq 1 20); do
  sleep 1
  if curl -fsS --max-time 2 "http://127.0.0.1:${PORT_LOCAL}/api/health" >/tmp/health.json 2>/dev/null; then ok=1; break; fi
done

echo
if [ "$ok" = "1" ]; then
  echo "健康检查："; cat /tmp/health.json; echo
else
  echo "健康检查没通过，看日志：journalctl -u xinghuo -n 50 --no-pager"
fi

ip=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
echo
echo "---------------------------------------------"
if [ "$NEW_ENV" = "1" ]; then
  echo "还差一步：填 API Key"
  echo "  nano $ENV_FILE     # DEEPSEEK_API_KEY=sk-..."
  echo "  systemctl restart xinghuo"
  echo "  curl -s http://127.0.0.1:${PORT_LOCAL}/api/health   # mode 应为 engine，chunks 应为 76"
else
  echo "环境变量已存在，未覆盖：$ENV_FILE"
fi
echo
if [ -n "$ip" ]; then echo "公网地址： http://$ip/"; else echo "公网地址： http://<服务器IP>/"; fi
echo "别忘了在云厂商安全组放行 TCP 80。"
echo "---------------------------------------------"
