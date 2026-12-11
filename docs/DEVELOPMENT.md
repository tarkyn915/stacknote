# 开发与维护说明

供代码助手和维护者使用。用户部署与操作说明放在根目录 `README.md`。

## 项目结构

- `backend/`：Node.js 24、TypeScript、Express 5、better-sqlite3；负责登录、API、图片和 JSON 备份。
- `frontend/`：React、TypeScript、Vite、Tailwind CSS、PWA；生产静态文件由后端 Express 托管。
- `Dockerfile`：前后端多阶段构建，运行镜像只带后端生产依赖和前端产物。
- `docker-compose.yml`：映射端口、配置注册选项，并把 SQLite 数据和图片挂载到 `notes-data` 卷。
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
- `ALLOW_REGISTER`：公开注册开关；服务默认允许注册，Docker Compose 默认关闭。数据库管理员在界面保存的设置优先于环境变量。关闭后仍允许创建首个管理员。
- `STATIC_DIR`：可选生产静态文件目录；默认解析到 `frontend/dist`，可用于隔离部署测试。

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

## 数据与权限约定

- 每条便签通过 `user_id` 隔离；读取、排序、更新、删除、导入导出都必须限定当前账号。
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
