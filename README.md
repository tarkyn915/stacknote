# Stacknote 便利贴

多账号云端便利贴看板，支持手机访问、自动保存和 SQLite 数据持久化。

开发、构建和维护说明见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)。

## Docker 部署

在装有 Docker Engine 和 Compose 的 VPS 上，在项目目录运行：

```bash
cp .env.example .env
docker compose up -d --build
```

默认服务只绑定 VPS 本机 `127.0.0.1:3000`。首次创建管理员，可从本机建立 SSH 隧道后访问：

```bash
ssh -L 3000:127.0.0.1:3000 用户名@VPS地址
```

打开 `http://localhost:3000` 注册首个账号。之后公开注册默认关闭，管理员可在用户管理中创建账号或重新开放注册。

## Nginx HTTPS 反向代理

先将域名解析到 VPS，并开放 TCP 80、443。首次申请证书使用 [`deploy/nginx-http.conf`](deploy/nginx-http.conf)，正式代理配置见 [`deploy/nginx-https.conf`](deploy/nginx-https.conf)。将模板中的 `notes.example.com` 替换为自己的域名，申请 Let's Encrypt 证书后启用 HTTPS 配置。

HTTPS 模板代理至 `127.0.0.1:3000`，并设置 `client_max_body_size 100m`，用于导入较大的数据备份。启用后请使用 HTTPS 访问；PWA 安装也需要 HTTPS。

## 数据备份

在「账号设置 → 数据备份」中导出或导入 JSON 文件。备份包含当前账号的便签、列、标签、排序和图片；导入会替换当前账号数据。

Docker 会将数据保存到 `notes-data` 卷。更新或重启时保留数据卷；**不要执行 `docker compose down -v`**，该命令会删除账号和数据。

## 使用

- 便签停止输入后自动保存；支持多列、拖动排序、归档、标签、待办和 Markdown。
- 桌面端可用 `Alt + Space` 快速记录，也可在账号设置中查看 API Token。
- 手机浏览器可访问看板；通过 HTTPS 可将页面安装为 PWA。
