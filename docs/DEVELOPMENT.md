# 开发与维护说明

供代码助手和维护者使用。用户部署与操作说明放在根目录 `README.md`。

## 项目结构

- `backend/`：Node.js 24、TypeScript、Express 5、better-sqlite3；负责登录、API、图片和 JSON 备份。
- `frontend/`：React、TypeScript、Vite、Tailwind CSS、PWA；生产静态文件由后端 Express 托管。
- `Dockerfile`：前后端多阶段构建，运行镜像只带后端生产依赖和前端产物。
- `docker-compose.yml`：映射端口、传入初始管理员与注册选项，并把 SQLite 数据和图片挂载到 `notes-data` 卷。
- `.github/workflows/docker-publish.yml`：`main` 分支更新（或手动触发）时，在 GitHub Actions 上多阶段构建 `linux/amd64` 与 `linux/arm64` 镜像并推送到 Docker Hub；标签为 `latest` 和 `sha-<短哈希>`。需要仓库 Secrets 中配置 `DOCKERHUB_USERNAME` 与 `DOCKERHUB_TOKEN`。
- `deploy/`：首次申请证书和正式 HTTPS 代理的 Nginx 配置。

## 本地开发

需要 Node.js 24。首次安装依赖：

```bash
npm --prefix backend ci
npm --prefix frontend ci
```

后端开发服务器：

```bash
cd backend
npm run build
npm start
```

前端开发服务器：

```bash
cd frontend
npm run dev
```

Vite 将 `/api` 代理到 `http://localhost:3000`。生产构建在仓库根目录运行：

```bash
npm --prefix frontend run build
npm --prefix backend run build
```

生产服务启动：

```bash
npm --prefix backend start
```

后端默认端口为 `3000`，生产默认托管 `frontend/dist`。常用环境变量：

- `PORT`：监听端口，默认 `3000`。
- `DB_PATH`：SQLite 文件路径，默认 `backend/data/notes.db`；上传图片放在数据库同级的 `uploads/` 目录。
- `JWT_SECRET`：可选 JWT 密钥；不设置时生成随机值并保存在 SQLite `meta` 表中，重启时复用。
- `INITIAL_ADMIN_USERNAME`：初始管理员用户名，默认 `admin`；只在数据库没有账号且设置了初始密码时使用。
- `INITIAL_ADMIN_PASSWORD`：初始管理员密码（6-128 位）；留空时不自动创建账号。首次启动复用账号创建逻辑、scrypt 哈希和历史数据接管；配置无效时启动失败。已有任何账号时完全忽略初始管理员配置，重启不会新增账号或重置密码。真实密码只放在本机环境变量或 VPS 的 `.env` 中。
- `ALLOW_REGISTER`：公开注册开关；服务默认允许注册，Docker Compose 默认关闭。数据库管理员在界面保存的设置优先于环境变量。关闭后仍允许创建首个管理员。
- `STATIC_DIR`：可选生产静态文件目录；默认解析到 `frontend/dist`，可用于隔离部署测试。

部署时先在 `.env` 中配置初始管理员，再启动服务并配置 HTTPS 反向代理，即可通过 HTTPS 登录，无需先建立 SSH 隧道。登录后在「账号设置」修改密码，在「用户管理」新增账号；「用户管理 → 开放注册」开关通过管理员接口保存到 SQLite `meta.allow_register`，重启后仍生效。未配置初始密码时保留首个注册用户成为管理员的流程。

## 检查

修改前端后运行：

```bash
npm --prefix frontend run build
npm --prefix frontend run lint
```

修改后端后运行：

```bash
npm --prefix backend run build
node --test backend/test/*.test.cjs
```

所有接口测试必须使用系统临时目录中的独立数据库和上传目录；不要用 `backend/data/` 里的本机数据进行测试。测试程序应清理它创建的进程和临时文件。
测试子进程应显式清空初始管理员环境变量，只有验证首启初始化行为时才设置，避免继承本机配置影响首个注册用户。

## 数据与权限约定

- 看板登录后每 5 秒从服务器读取便签、列和标签，窗口获得焦点、回到前台或网络恢复时也会检查；隐藏或离线时暂停。编辑、拖动、待保存/删除期间延后读取，未完成的读取在退出或视图切换时取消，网络超时后下轮重试。API GET 禁用浏览器缓存；读取结果必须通过会话和写入版本检查后才能应用。
- PWA 的 `theme-color` 与页面背景随浅色/深色主题更新，安全区使用相同背景；清单颜色只作为启动时的默认值。修改清单后已安装的 PWA 可能需要关闭重开，系统缓存的启动画面更新由浏览器控制。

- 每条便签通过 `user_id` 隔离；读取、排序、更新、删除、导入导出都必须限定当前账号。
- 自定义分组以 `groups:<uid>` 保存在 `meta`，`notes.group_id` 通过启动迁移补上；分组只属于一列，跨列移动默认移出原组，显式归组需验证账号和栏目。删除组同时清除活跃/归档便签的引用，删除列则将组与便签一起迁到备用列。绿色完成列按日期展示所有便签，改回待办颜色后可继续使用原分组。
- 分组参与每 5 秒同步及写入版本保护；撤回、移动和失效组的重试走同一便签的串行保存队列。展开偏好保存在当前浏览器的账号专属 `closed-groups:<uid>`，搜索使用独立临时展开状态。JSON v1 备份新增 `groups` 和 `group_id`；缺少这些字段的旧备份按无分组导入，导入时分组与便签在同一事务中替换。
- 首个注册用户为管理员，并接管升级前未分配用户的数据；后续账号使用独立的列、标签、图片目录和便签。
- 旧版 `/uploads/<文件名>` 图片仅属于管理员；新上传图片使用 `/api/uploads/<uid>/<文件名>`，访问时校验当前用户。
- 密码用 scrypt 哈希；修改密码递增 `auth_version`，使之前签发的会话失效。API Token 与网页 JWT 用途不同。
- 备份导入会替换当前账号的便签、列、标签及图片；图片应搬运到目标账号目录并重写引用。验证失败不得留下半成品数据或图片。
- 不提交本机 `.env`、数据库、上传文件、日志和任何认证凭据；测试密钥不得复用到生产。

## 部署约定

- Docker 容器内 SQLite 路径为 `/app/data/notes.db`，`/app/data/uploads/` 与数据库共用持久化卷。
- Compose 默认只在宿主机 `127.0.0.1:3000` 发布端口；公开访问由 HTTPS 反向代理承接。
- `deploy/nginx-http.conf` 用于 ACME HTTP-01 首次签发证书；证书存在后启用 `deploy/nginx-https.conf`。域名、证书路径必须一致；配置模板及部署概览见根目录 README。
- 备份、导入、图片上传可能传输较大的请求体。反向代理要允许 `100m` 请求体，并设置足够的读取与发送超时。
- 更新时保留 `notes-data` 卷。禁止以 `docker compose down -v` 作为普通更新步骤。
- 发布到 Docker Hub 由 `.github/workflows/docker-publish.yml` 完成；镜像名 `tarkyn915/stacknote`，`latest` 跟随 `main`，每次发布同时打 `sha-<短哈希>` 标签用于回滚。`docker-compose.yml` 默认用 `${NOTES_IMAGE:-tarkyn915/stacknote:latest}` 拉镜像运行，`NOTES_IMAGE` 可指向本地镜像并配合 `--build` 做本机调试。
