# 部署：把游戏放到 2 核 2G 的公网服务器上

**当前线上地址：<http://47.100.213.253/>**（2026-11-17 更新：HEAD 探活修复 + 新手引导 / 回看剧情 / 结局分享卡；Ubuntu 22.04，Node 20，本地引擎 + DeepSeek）

> 如果这个地址上还是旧版（没有「判定轨迹」、`/api/health` 里没有 `"rules":"v4"`），按下面 0—2 步重新打包上传即可；本版新增 `rules.mjs` / `agent.mjs` / `agent.html` / `/api/state`，必须整包更新。

| 项 | 值 |
|---|---|
| 服务 | `systemctl status xinghuo`（Node，127.0.0.1:8787） |
| 入口 | nginx `server_name 47.100.213.253` → 反代 8787 |
| 代码 | `/opt/xinghuo/web`，知识库 `/opt/xinghuo/web/kb` |
| 配置 | `/etc/xinghuo.env`（Key、PORT、RATE_LIMIT） |
| 对局 | `/opt/xinghuo/web/.engine-store.json` |
| 同机旧站 | `https://47-100-213-253.sslip.io`（数字决策沙盘，Docker，未改动） |

> ⚠️ 部署时用的 API Key 曾出现在聊天记录里，演示完请到 DeepSeek 控制台吊销重发，再改 `/etc/xinghuo.env` → `systemctl restart xinghuo`。

目标：拿到一个别人能直接打开的链接，例如 `http://1.2.3.4/`。

不用 Dify、不用数据库、不用构建，Node 进程内存约 80 MB（systemd 里把 V8 堆压到 256 MB）。模型走 `api.deepseek.com`（国内直连）。

## 0. 先在本机打包（Windows）

```powershell
powershell -ExecutionPolicy Bypass -File deploy\pack.ps1
```

生成 `deploy/xinghuo-web.tar.gz`（约 24 MB，主要是水彩场景图），里面是 `web/`、`web/kb/`（7 个知识库 md）和 `deploy/`。`_*.mjs` 与 `*.test.mjs` 会被自动剔除，不带上线。

## 1. 传到服务器

```powershell
scp deploy\xinghuo-web.tar.gz deploy\setup.sh root@你的服务器IP:/tmp/
```

（Windows 10 自带 `scp`/`ssh`，不用装额外工具。）

## 2. 一条命令装好

```bash
ssh root@你的服务器IP
bash /tmp/setup.sh /tmp/xinghuo-web.tar.gz
```

脚本会做：建 `xinghuo` 用户 → 解包到 `/opt/xinghuo`（保留上一版的对局文件）→ 缺 Node 就装 Node 20（走 npmmirror）→ 装 systemd 服务 → 内存小于 1.5G 时加 1G swap → 自检并打印访问地址。

## 3. 填 API Key（必须）

```bash
nano /etc/xinghuo.env      # 把 DEEPSEEK_API_KEY= 后面填上 sk-...
systemctl restart xinghuo
curl -s http://127.0.0.1/api/health
```

返回里应该是：

```json
{"ok":true,"mode":"engine","engine":{"chunks":76,"rules":"v4","base":"https://api.deepseek.com/v1",...}}
```

- `mode` 必须是 `engine`；如果是 `demo`，说明 Key 没读到。
- `chunks` 必须是 **76**；少于这个数就是 `web/kb/` 没传全。
- `rules` 应为 `v4`（说明新规则引擎已上线）；`base` 是实际模型地址。

想一次性看全（服务状态、模式、块数、端口、日志、逐页 HEAD 自检）：

```bash
scp deploy\check.sh root@你的服务器IP:/tmp/ && ssh root@你的服务器IP 'bash /tmp/check.sh'
```

> `curl -I`、WebFetch、部分 SEO/探活工具先发 **HEAD**；旧版 `server.mjs` 只处理 GET，会让这些请求误报 404。现在 HEAD 与 GET 同路由，`check.sh` 会对 `/`、`home.html`、`story.html`、`agent.html` 和首页大图逐页发 HEAD。

## 4. 开端口

云厂商控制台 → 安全组 → 放行 **TCP 80**（用 443 就再放行 443）。服务器本机若开了 ufw，`setup.sh` 已经执行 `ufw allow 80`。

打开 `http://你的服务器IP/` 就是封面，点「走进草地」开局。

## 可选：域名 + HTTPS

有域名（且已备案）时：

```bash
apt install -y nginx certbot python3-certbot-nginx
sed 's/PORT=.*/PORT=8787/' -i /etc/xinghuo.env
systemctl restart xinghuo
cp /opt/xinghuo/deploy/nginx.conf /etc/nginx/sites-available/xinghuo
# 把里面的 YOUR_DOMAIN 换成你的域名
ln -s /etc/nginx/sites-available/xinghuo /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d 你的域名
```

> 国内服务器绑定域名需要 ICP 备案；没有备案就先用 `http://IP/`，一样能给别人看。

## 本机已经有 nginx / 别的站点时

2026-11-16 这台服务器（47.100.213.253）就是这种情况：80 被 nginx 占着，`47-100-213-253.sslip.io` 上还跑着另一个「数字决策沙盘」，不能抢端口。

做法是**只加一个按 IP 匹配的 server 块**，不碰现有站点：

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name 47.100.213.253;   # 只有直接用 IP 访问时才会命中，域名站点不受影响

    gzip on;
    gzip_types text/plain text/css application/json application/javascript image/svg+xml;

    location /assets/ { alias /opt/xinghuo/web/assets/; expires 7d; }

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_buffering off;        # SSE 必须
        proxy_read_timeout 180s;
    }
}
```

两个容易踩的点：

1. `/etc/xinghuo.env` 里 **`PORT=8787`**（不是 80），否则会和 nginx 抢端口。
2. `/opt/xinghuo` 默认是 `drwxr-x---`，nginx 读不到 `assets`，必须 `chmod 755 /opt/xinghuo`（`setup.sh` 已自动做）。

## 日常运维

| 事 | 命令 |
|---|---|
| 看状态 | `systemctl status xinghuo` |
| 看日志 | `journalctl -u xinghuo -f` |
| 重启 | `systemctl restart xinghuo` |
| 更新代码 | 重新打包上传 → `bash /tmp/setup.sh /tmp/xinghuo-web.tar.gz`（会保留 `/etc/xinghuo.env`） |
| 清空所有对局 | `rm -f /opt/xinghuo/web/.engine-store.json && systemctl restart xinghuo` |

## 出问题先看这三处

| 现象 | 原因 |
|---|---|
| 打开是“离线演示”剧情 | `/etc/xinghuo.env` 里的 Key 没生效，`journalctl -u xinghuo -n 30` 会打印当前模式 |
| 点选项报“连接失败：HTTP 502” | Key 错误 / 余额不足 / 服务器访问不了 `api.deepseek.com`；日志里有具体状态码 |
| 模型回答很慢（> 20 秒） | 正常范围 4—12 秒；超过 20 秒看服务器出网和 DeepSeek 侧状态页 |
| 中文乱码 | 打包时用了非 UTF-8 的 tar；用 `deploy\pack.ps1` 重新打 |
| 刷新后 HUD 回到 100 | 旧版没有 `/api/state`；更新到本版后自动恢复上一局 |
| 看不到「判定轨迹」 | 旧版 `server.mjs` 不发送 `meta` 事件；重新打包上传并重启 |

## 安全边界

- API Key 只在服务器环境变量里，前端拿不到。
- 同一 IP 每小时最多 120 次（`/etc/xinghuo.env` 的 `RATE_LIMIT`，0 为关闭）。
- 对局状态存在 `web/.engine-store.json`，最多 200 局，重启不丢。
