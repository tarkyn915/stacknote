# Stacknote 便利贴

多账号便利贴看板，支持手机访问、自动保存和拖动排序。

## Docker 部署

首次部署时，在 `.env` 中添加 `INITIAL_ADMIN_PASSWORD=''`，在单引号内填写 6–128 位密码，登录账号默认为 `admin`。

```bash
mkdir -p /opt/stacknote && cd /opt/stacknote
curl -fsSLO https://raw.githubusercontent.com/tarkyn915/stacknote/main/docker-compose.yml
nano .env
docker compose pull && docker compose up -d --wait
```

更新时在原目录重跑最后一行。`docker compose down -v` 会删除 `notes-data` 数据卷。

用 Nginx 将域名反向代理到 `127.0.0.1:3000`。先用 [HTTP 模板](deploy/nginx-http.conf) 申请证书，再启用 [HTTPS 模板](deploy/nginx-https.conf)。

桌面端按 `Alt + Space` 快速记便签。在「账号设置 → 数据备份」中导出或导入 JSON，导入会覆盖当前账号的数据。

[开发说明](docs/DEVELOPMENT.md)
