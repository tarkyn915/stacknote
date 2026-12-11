# 便利贴 (Sticky Notes)

极简云端看板便利贴：多列看板 + 手机 PWA，SQLite 持久化，密钥鉴权，自动保存与同步。

## 本地启动

```bash
# 后端（Node.js 24，端口 3000）
cd backend && npm ci && npm run build && npm start

# 前端开发服务器（端口 5173，/api 代理到 3000）
cd frontend && npm ci && npm run dev
```

生产模式需构建前后端，由 Express 直接托管 `frontend/dist`，在项目根目录执行后访问 http://localhost:3000：

```bash
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix backend ci
npm --prefix backend run build
npm --prefix backend start
```

环境变量：`PORT`（默认 `3000`）、`DB_PATH`（默认 `backend/data/notes.db`）、`JWT_SECRET`（不设则自动生成并持久化）、`ALLOW_REGISTER`（默认 `true`，设 `false` 后已有账号时关闭注册）。

## Docker 部署

VPS 安装好 Docker Engine 和 Compose 插件后，在项目根目录执行：

```bash
cp .env.example .env
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 notes
```

默认只监听 VPS 的 `127.0.0.1:3000`。可先在本机建立 SSH 隧道 `ssh -L 3000:127.0.0.1:3000 用户名@VPS地址`，再打开 http://localhost:3000 创建首个管理员账号。首个账号会接管历史数据，请使用自己的强密码。

### Nginx + HTTPS

仓库提供了 Nginx 配置模板：`deploy/nginx-http.conf` 用于首次签发证书，`deploy/nginx-https.conf` 用于正式 HTTPS 反向代理。以下步骤适用于使用 Debian 或 Ubuntu 的 VPS；先将域名的 DNS A 记录指向 VPS，并在防火墙开放 TCP 80、443。

先安装 Nginx 和 Certbot，创建 ACME 验证目录，并启用 HTTP 验证配置。将示例域名替换成你自己的域名：

```bash
sudo apt update
sudo apt install -y nginx certbot
sudo install -d -m 755 /var/www/certbot
sudo cp deploy/nginx-http.conf /etc/nginx/sites-available/stacknote
sudo nano /etc/nginx/sites-available/stacknote
sudo ln -s /etc/nginx/sites-available/stacknote /etc/nginx/sites-enabled/stacknote
sudo nginx -t && sudo systemctl reload nginx
```

确认域名解析已生效且 VPS 的 80 端口可从公网访问后，申请证书，再启用正式 HTTPS 配置。复制配置后，将模板中的 `notes.example.com` 替换为你的域名：

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d 你的域名
sudo cp deploy/nginx-https.conf /etc/nginx/sites-available/stacknote
sudo nano /etc/nginx/sites-available/stacknote
sudo nginx -t && sudo systemctl reload nginx
sudo certbot renew --dry-run
```

HTTPS 模板会将 HTTP 请求重定向到 HTTPS，并将请求代理到仅监听 VPS 本机的 `127.0.0.1:3000`；包含所需的 `client_max_body_size 100m`、转发头及较长超时，以支持大文件备份。首次创建账号时，可使用 SSH 隧道 `ssh -L 3000:127.0.0.1:3000 用户名@VPS地址`，再通过 `http://localhost:3000` 创建管理员。公开登录请只使用 HTTPS。登录和注册路径建议在 Nginx 上另配请求限流。

PWA 安装需要 HTTPS。若明确需要直接通过 VPS IP 和端口访问，将 `.env` 的 `BIND_ADDRESS` 改为 `0.0.0.0` 并开放对应端口，但公网登录请使用 HTTPS。

Compose 默认 `ALLOW_REGISTER=false`：仍允许创建首个管理员，此后默认关闭公开注册。管理员可在「用户管理」里创建账号或调整注册开关，界面保存的注册设置优先于环境变量。每个账号拥有独立看板。`ACCESS_KEY` 已废弃；外部脚本使用账号设置中的 API Token。

数据持久化在命名卷 `notes-data`（容器内 `/app/data/notes.db`，图片也在此卷）。JWT 密钥自动生成并保存在数据库中，容器重启无需重新配置。

更新时保留数据卷，拉取代码后重新构建：

```bash
git pull --ff-only
docker compose up -d --build
docker compose ps
```

更新或迁移前先导出 JSON 备份。不要执行 `docker compose down -v`，它会删除数据卷及账号、便签和图片。

## 上线前检查

```bash
npm --prefix backend run build
node --test backend/test/*.test.cjs
npm --prefix frontend run build
npm --prefix frontend run lint
```

## 数据备份与恢复

打开「账号设置」→「数据备份」，可导出当前账号的 JSON 备份。备份包含全部便签（包括归档）、列、标签、排序、图片附件以及当前设备的主题/快捷键偏好，不包含密码、API Token 或其他账号数据。

在另一台部署中注册/登录账号后，选择「导入数据」并选取备份文件即可恢复；导入前会显示数据数量并要求确认，确认后会替换当前账号的便签、列、标签和图片。导入前请先导出当前数据。备份文件最大 100MB，图片原始数据总量最大 70MB。

Docker 数据卷用于服务重启/更新时保留数据，JSON 导入导出用于手动备份及从本机迁移到 VPS；日常更新请保留 `notes-data` 数据卷。

## 使用

- 行首输入 `[] ` 或 `[x] ` 自动转为可勾选待办，勾选后该行带删除线
- 停止输入 500ms 后自动保存；切回窗口时自动同步
- PC：看板视图，拖便签顶栏到其他列 / 同列上下排序；拖列标题调整列顺序；点列名改名，点色点改列颜色（列内默认色跟随列）；列头 📦 一键归档整列；顶部「归档」查看 / 搜索 / 恢复
- 快速记录：`Alt + Space` 或顶部按钮，回车即存入所选列
- 桌面小组件：顶栏「小组件」打开独立小窗口（或直接访问 `/widget`），按日期分组显示所选列 / 标签的便签，可勾选待办、快速添加，每 30 秒自动刷新；设置存在本机
- 便签：行首 `- [ ]` / `[ ] ` 待办（可点击勾选），`**粗体**`、`` `代码` ``（点击复制）、`https://` 链接（点击新开）、`![img](/uploads/x.png)` 图片（Ctrl+V 粘贴自动上传，点击看大图）；超过 5 行自动折叠；悬停右上角：复制 / 置顶 / 时间 / 标签 / 颜色 / 删除；底部显示截止时间（过期橙色）与创建时间
- 删除后 5 秒内可在底部提示条「撤回」；顶栏「API」可复制 curl / `note` 函数，从终端或快捷指令直接写入
- 手机：横向滑动切换列，便签底部下拉框切换所属列，右下角 `+` 新建
