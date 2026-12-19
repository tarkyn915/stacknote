# Stacknote 便利贴

多账号云端便利贴看板，支持手机访问、自动保存和 SQLite 数据持久化。

开发、构建和维护说明见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)。

## Docker 部署

镜像 `tarkyn915/stacknote` 由 GitHub Actions 在 `main` 分支更新时自动构建并推送到 Docker Hub，无需在 VPS 上编译。只需要 `docker-compose.yml` 和 `.env` 两个文件（可以直接从仓库下载，或 `git clone` 整个仓库）。

### 首次部署

在装有 Docker Engine 和 Compose 的 VPS 上：

```bash
mkdir -p /opt/stacknote && cd /opt/stacknote
curl -fsSLO https://raw.githubusercontent.com/tarkyn915/stacknote/main/docker-compose.yml
curl -fsSLO https://raw.githubusercontent.com/tarkyn915/stacknote/main/.env.example
cp .env.example .env
nano .env   # 填写 INITIAL_ADMIN_PASSWORD
docker compose pull
docker compose up -d --wait
```

`docker compose up -d --wait` 会等容器健康检查通过后才返回；如果卡住，用 `docker compose logs notes` 看启动日志。

`.env` 中需要关注的只有初始管理员密码（6-128 位），写在 `INITIAL_ADMIN_PASSWORD=''` 的单引号内，避免密码中的 `$` 被 Compose 展开；密码含单引号时用 `\'` 转义。`INITIAL_ADMIN_USERNAME` 默认是 `admin`。初始管理员只在数据库没有账号时创建；已有账号时不会覆盖用户名或密码。真实密码只保存在 VPS 的 `.env` 中，不要提交到仓库。

### 日常更新

`main` 有新提交后，Actions 自动发布新镜像（约 5 分钟），在 Actions 页面看到成功后，VPS 上执行：

```bash
docker compose pull && docker compose up -d --wait
```

数据保存在 `notes-data` 卷里，更新只是换容器，不会丢；期间只有几秒钟无法访问。

想固定在某个版本、或新版本有问题需要回滚时，在 `.env` 里指定提交标签（每次发布都会同时打 `sha-<短哈希>` 标签，可在 [Docker Hub 标签页](https://hub.docker.com/r/tarkyn915/stacknote/tags) 或 Actions 运行记录里找到）：

```bash
# .env 中写：NOTES_IMAGE=tarkyn915/stacknote:sha-a4b1a1f
docker compose up -d
```

改回 `NOTES_IMAGE=tarkyn915/stacknote:latest` 即恢复跟随最新版。

### 本地构建（可选）

想在自己机器上改代码并构建镜像调试，而不是拉 Docker Hub：

```bash
git clone https://github.com/tarkyn915/stacknote.git && cd stacknote
cp .env.example .env
sed -i 's|^NOTES_IMAGE=.*|NOTES_IMAGE=stacknote:local|' .env
docker compose up -d --build
```

默认服务只绑定 VPS 本机 `127.0.0.1:3000`。配置好下面的 Nginx HTTPS 反向代理后，直接打开自己的 HTTPS 域名，用初始管理员账号登录，无需 SSH 隧道。

登录后可在「账号设置」修改密码，在「用户管理」创建账号。公开注册默认关闭；通过「用户管理 → 开放注册」可随时开启或关闭，设置会保存并在重启后保留。修改密码后可清空 `.env` 中的初始密码。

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
