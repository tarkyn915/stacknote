# Stacknote 便利贴

多账号云端便利贴看板，支持手机访问、自动保存和 SQLite 数据持久化。

开发、构建和维护说明见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)。

## Docker 部署

镜像 `tarkyn915/stacknote` 在 Docker Hub 上，`main` 每次推送后自动构建。VPS 上只需要 `docker-compose.yml` 和 `.env`：

```bash
mkdir -p /opt/stacknote && cd /opt/stacknote
curl -fsSLO https://raw.githubusercontent.com/tarkyn915/stacknote/main/docker-compose.yml
echo "INITIAL_ADMIN_PASSWORD='your-password'" > .env
docker compose pull && docker compose up -d --wait
```

`.env` 里把 `INITIAL_ADMIN_PASSWORD` 改成 6-128 位的密码（只在首次启动创建管理员时用）。其余配置都有默认值，端口默认 `127.0.0.1:3000`，要改就按需加 `BIND_ADDRESS` / `PORT`。

更新：`docker compose pull && docker compose up -d --wait`。回滚：`.env` 里加 `NOTES_IMAGE=tarkyn915/stacknote:sha-xxxxxxx`（标签见 [Docker Hub](https://hub.docker.com/r/tarkyn915/stacknote/tags)），删掉即恢复最新。

## Nginx HTTPS 反向代理

先将域名解析到 VPS，并开放 TCP 80、443。首次申请证书使用 [`deploy/nginx-http.conf`](deploy/nginx-http.conf)，正式代理配置见 [`deploy/nginx-https.conf`](deploy/nginx-https.conf)。将模板中的 `notes.example.com` 替换为自己的域名，申请 Let's Encrypt 证书后启用 HTTPS 配置。

HTTPS 模板代理至 `127.0.0.1:3000`，并设置 `client_max_body_size 100m`，用于导入较大的数据备份。启用后请使用 HTTPS 访问；PWA 安装也需要 HTTPS。

## 数据备份

在「账号设置 → 数据备份」中导出或导入 JSON 文件。备份包含当前账号的便签、列、分组、标签、排序和图片；导入会替换当前账号数据。

Docker 会将数据保存到 `notes-data` 卷。更新或重启时保留数据卷；**不要执行 `docker compose down -v`**，该命令会删除账号和数据。建议更新前先在界面里导出一份 JSON 备份。

## 使用

- 便签停止输入后自动保存；支持多列、拖动排序、归档、标签、待办和 Markdown。
- 在待办列点击「新建分组」创建购物清单等分组。点击组名展开或收起，有多个分组时可「全部收起」或「全部展开」。搜索组名可查看整组，清除搜索后恢复之前的折叠状态。
- 点击组头「+」后可连续按回车添加便签。快速新建时可选择栏目和分组，已有便签可通过「更多 → 移至」归组，桌面端也可拖入分组。删除分组会保留便签。
- 桌面端可用 `Alt + Space` 快速记录，也可在账号设置中查看 API Token。
- 手机浏览器可访问看板；通过 HTTPS 可将页面安装为 PWA。
