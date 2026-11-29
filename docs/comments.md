# 评论系统完整部署指南（Cloudflare Worker + D1 + GitHub / Google OAuth）

这份文档从零开始，按顺序做完就能上线评论。

## 先说清楚：哪些会自动创建？

| 资源 | 会自动创建吗 | 说明 |
|---|---|---|
| Worker `blog-comments` | 第一次 `wrangler deploy` 时自动创建 | 之后再 deploy 就是更新 |
| D1 数据库 `blog-comments` | **不会** | 必须手动 `wrangler d1 create` |
| D1 表结构 | **不会** | 必须执行 `schema.sql` |
| GitHub / Google OAuth App | **不会** | 在对应平台手动创建 |
| Worker Secret | **不会** | `wrangler secret put` 或 Dashboard 添加 |
| Cloudflare Pages 前端 | **不会** | Pages 单独连接仓库 |

所以第一次需要手动做几步，之后改代码只需要重新 deploy。

---

## 变量到底填在哪个文件？

这是最容易搞混的地方，先看这张表：

| 变量 | 本地填哪里 | 线上填哪里 | Cloudflare 要加密吗 |
|---|---|---|---|
| `PUBLIC_COMMENTS_API` | 根目录 `.env` | Cloudflare Pages 环境变量 | 否 |
| `GITHUB_CLIENT_ID` | `worker/.dev.vars` | Worker Variable | 否 |
| `GITHUB_CLIENT_SECRET` | `worker/.dev.vars` | Worker Secret | **是** |
| `GOOGLE_CLIENT_ID` | `worker/.dev.vars` | Worker Variable | 否 |
| `GOOGLE_CLIENT_SECRET` | `worker/.dev.vars` | Worker Secret | **是** |
| `SESSION_SECRET` | `worker/.dev.vars` | Worker Secret | **是** |
| `SITE_URL` | `worker/wrangler.toml` | `worker/wrangler.toml` | 否 |
| D1 `database_id` | `worker/wrangler.toml` | `worker/wrangler.toml` | 否 |

关键点：

- **GitHub / Google 的 Client ID 和 Client Secret 不填在根目录 `.env`。**
  它们是 Worker 后端的变量：本地填 `worker/.dev.vars`，线上填 Cloudflare Worker 的 Variables and Secrets。
- **根目录 `.env` 只放一个东西：`PUBLIC_COMMENTS_API`**，也就是 Worker 的 URL。
- **本地开发有两种方式**：
  - **直接用线上 Worker（推荐，免启动本地 Worker）**：
    ```env
    PUBLIC_COMMENTS_API=https://blog-comments.shane0413.workers.dev
    ```
    根目录 `.env` 现在默认就是这个地址；本地 `npm run dev` 也能直接连线上评论。
  - **连本地 Worker**：
    ```env
    PUBLIC_COMMENTS_API=http://localhost:8787
    ```
    然后必须在另一个终端运行 `cd worker && npm run dev`，否则前端会报连接错误。
  - 无论哪种方式，`worker/.dev.vars` 用于本地 Worker 自己读取 OAuth 配置；不用本地 Worker 时可以先不填。
- 如果想只看演示数据：
  ```env
  PUBLIC_COMMENTS_API=demo
  ```
  代码里没配置时也会默认使用线上 Worker，不再默认进入演示模式。

### 本地 `.dev.vars` 完整示例

```env
GITHUB_CLIENT_ID=你的-github-client-id
GITHUB_CLIENT_SECRET=你的-github-client-secret
GOOGLE_CLIENT_ID=你的-google-client-id
GOOGLE_CLIENT_SECRET=你的-google-client-secret
SESSION_SECRET=openssl-rand-hex-32-生成的值
```

`SESSION_SECRET` 生成：

```bash
openssl rand -hex 32
```

### 线上 Cloudflare Worker 完整示例

Dashboard → Workers & Pages → `blog-comments` → Settings → Variables and Secrets：

```text
GITHUB_CLIENT_ID        Variable（明文）
GOOGLE_CLIENT_ID        Variable（明文）
GITHUB_CLIENT_SECRET    Secret（加密）
GOOGLE_CLIENT_SECRET    Secret（加密）
SESSION_SECRET          Secret（加密）
```

`SITE_URL` 和 `database_id` 不在这里填，它们已经在 `worker/wrangler.toml`。

---

## 0. 先认识三个地址

评论系统涉及两个不同的网址，不要混在一起：

```text
博客页面（用户看的）
https://shaneblog.pages.dev
        │
        │ 浏览器里的评论组件 fetch 请求
        ▼
Worker API（后端接口）
https://blog-comments.shane0413.workers.dev
        │
        │ Worker 内部绑定
        ▼
D1 数据库（没有公网地址）
```

### 0.1 博客地址 = `SITE_URL`

就是你的 Astro 博客地址：

```text
https://shaneblog.pages.dev
```

这个值用于：

- Worker 的 CORS 允许来源
- OAuth 登录成功后跳回哪里
- 防止开放重定向

它配置在 `worker/wrangler.toml`：

```toml
[vars]
SITE_URL = "https://shaneblog.pages.dev"
```

如果你用自定义域名，比如 `https://blog.example.com`，就改成那个。

### 0.2 Worker 地址 = `PUBLIC_COMMENTS_API`

这是评论后端的 API 地址，不是博客页面。它长得像：

```text
https://blog-comments.shane0413.workers.dev
```

拆开看：

```text
https:// + blog-comments + . + shane0413 + .workers.dev
             ↑                ↑
       wrangler.toml 里的    Cloudflare 账户的
       Worker 名称           workers.dev 子域名
```

它由 Cloudflare 分配，第一次 `wrangler deploy` 时就会打印出来。

这个地址用于：

- 前端 `.env` 的 `PUBLIC_COMMENTS_API`
- GitHub / Google OAuth 的 callback URL
- 浏览器直接打开时应该返回 JSON，例如 `{"ok":true,"service":"blog-comments"}`

它不是秘密，可以放在前端代码里；**D1 的 `database_id` 也不是这个地址**。

### 0.3 D1 地址

D1 没有公网地址。Worker 通过 `wrangler.toml` 里的绑定访问：

```toml
[[d1_databases]]
binding = "DB"
database_name = "blog-comments"
database_id = "..."
```

`database_id` 是 D1 的内部 ID，不是 URL，也不需要加密。

---

## 1. 准备工作

需要：

- 一个 Cloudflare 账号
- Node.js 22+
- 这个博客仓库
- `worker/` 目录里的代码

### 1.1 Cloudflare workers.dev 子域名

这个 Cloudflare 账号的 workers.dev 子域名是：

```text
shane0413
```

Worker 名称是 `blog-comments`，所以部署后的 Worker 地址就是：

```text
https://blog-comments.shane0413.workers.dev
```

登录 Cloudflare Dashboard → Workers & Pages，在账户设置里可以确认 **Workers.dev 子域名**。

如果没有设置，第一次 `wrangler deploy` 通常会提示你创建；也可以先到 Dashboard 设置好再继续。

### 1.2 已经生成好的文件

```text
.env                       # 前端变量，已生成，填值即可
worker/.dev.vars           # 本地 Worker 变量，已生成，填值即可
worker/.dev.vars.example   # 模板
worker/wrangler.toml       # Worker 名称 / D1 绑定 / SITE_URL
worker/src/index.ts        # Worker 代码
worker/schema.sql          # D1 表结构
```

`.env` 和 `worker/.dev.vars` 都已经在 `.gitignore` 里，不会提交。

---

## 2. 安装 Worker 依赖并登录

```bash
cd worker
npm install
npx wrangler login
```

`wrangler login` 会打开浏览器让你授权 Cloudflare 账号。

检查登录状态：

```bash
npx wrangler whoami
```

能看到账号邮箱和 Account ID 就对了。

---

## 3. 创建 D1 数据库

```bash
npx wrangler d1 create blog-comments
```

成功后会输出类似：

```toml
[[d1_databases]]
binding = "DB"
database_name = "blog-comments"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

把 `database_id` 复制到 `worker/wrangler.toml`，替换这一行：

```toml
database_id = "PASTE_YOUR_D1_DATABASE_ID"
```

改完后这一段应该类似：

```toml
[[d1_databases]]
binding = "DB"
database_name = "blog-comments"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

> `database_id` 可以在 Cloudflare Dashboard → Storage & Databases → D1 里再次找到。

### 3.1 创建线上表

```bash
cd worker
npm run db:remote
```

它等价于：

```bash
npx wrangler d1 execute blog-comments --remote --file=schema.sql
```

会创建：

- `users`
- `comments`
- `idx_comments_post`

可以检查：

```bash
npx wrangler d1 execute blog-comments --remote --command "SELECT name FROM sqlite_master WHERE type='table';"
```

能看到 `users` 和 `comments` 就说明表建好了。

---

## 4. 第一次部署 Worker（先拿到 Worker 地址）

在 `worker/` 目录执行：

```bash
npx wrangler deploy
```

输出大概长这样：

```text
Total Upload: ...
Uploaded blog-comments (x.xx sec)
Deployed blog-comments triggers (x.xx sec)
  https://blog-comments.shane0413.workers.dev
Current Version ID: ...
```

最后那一行就是 **Worker 地址**。

### 4.1 这一步做了什么

- 第一次 deploy：在 Cloudflare 创建名为 `blog-comments` 的 Worker
- 上传 `worker/src/index.ts`
- 读取 `worker/wrangler.toml` 里的 D1 绑定和 `SITE_URL`
- 之后每次 deploy 都是更新已有 Worker

### 4.2 先验证 Worker 是否活着

浏览器或终端访问：

```bash
curl https://blog-comments.shane0413.workers.dev/
```

应该返回：

```json
{"ok":true,"service":"blog-comments"}
```

再试：

```bash
curl https://blog-comments.shane0413.workers.dev/me
```

应该返回：

```json
{"user":null}
```

再试：

```bash
curl "https://blog-comments.shane0413.workers.dev/comments?post=hello-world"
```

应该返回：

```json
{"comments":[]}
```

如果这三个都正常，说明 Worker、D1 绑定、CORS 基础结构都通了。

### 4.3 这时候 OAuth 还不会工作

正常。现在还没填 GitHub / Google 的 Client ID / Secret，所以登录会报：

```json
{"error":"Worker 还没有配置 SESSION_SECRET。"}
```

或者提示缺少 GitHub/Google 变量。下一步填完就好。

---

## 5. 创建 GitHub / Google OAuth App

现在你已经有了 Worker 地址，例如：

```text
https://blog-comments.shane0413.workers.dev
```

### 5.1 GitHub OAuth App（新版页面）

GitHub → Settings → Developer settings → OAuth Apps → New OAuth App。

新版页面字段是 **Redirect URIs**，不再是旧版的单个 “Authorization callback URL”：

- **Application name**：随意，例如 `Shane Blog Comments`
- **Homepage URL**：

```text
https://shaneblog.pages.dev
```

- **Application description**：可留空
- **Redirect URIs**：点 **Add redirect URI**，填入：

```text
https://blog-comments.shane0413.workers.dev/auth/github/callback
```

  如果也要本地调试，再点 **Add redirect URI** 加一条：

```text
http://localhost:8787/auth/github/callback
```

  新版 GitHub 最多支持 10 个 redirect URI，所以线上和本地可以放在同一个 App 里。

- **Allow wildcard matching**：不要勾选。
- **Enable Device Flow**：不要勾选（我们用的是网页 OAuth 流程）。
- **Expire user access tokens**：保持默认即可。Worker 不保存 access token，只用来读取一次用户资料，所以这个选项不影响评论登录。

填好后点 **Register application**，然后：

- **Client ID** → 明文 Variable `GITHUB_CLIENT_ID`
- 点 **Generate a new client secret**，得到 **Client Secret** → 加密 Secret `GITHUB_CLIENT_SECRET`

> 如果你看到的是旧版 GitHub 页面（只有一个 “Authorization callback URL”），就填线上地址；本地调试时单独建一个 App 填 localhost 地址。

### 5.2 Google OAuth 客户端（新版中文控制台）

新版 Google Cloud 控制台叫 **Google Auth Platform**。左侧菜单通常是：

```text
概览
品牌塑造
目标对象
客户端
数据访问
验证中心
设置
```

> 建议给博客单独新建一个 Google Cloud 项目，例如 `shaneblog-comments`，避免和现有的 Gemini / Telegram 项目混在一起。顶部项目选择器 → 新建项目。

#### A. 先创建品牌信息

路径：

```text
Google Cloud 控制台 → Google Auth Platform → 概览 / 品牌塑造 → 创建品牌信息
```

如果看到的是 **“项目配置 · 创建品牌信息”** 页面，按它的四个步骤填：

1. **应用信息**
   - **应用名称**：必填，例如 `Shane Blog Comments`
   - **用户支持邮箱**：默认就是你的 Google 邮箱
   - 点 **“下一步”**

   > 如果提示 **“应用名称不能为空”**，就是这里没填。

2. **受众群体**
   - 个人博客选 **“外部”**（External）
   - 只有 Google Workspace 组织内部使用才选 **“内部”**
   - 点 **“下一步”**

3. **联系信息**
   - 填一个开发者联系邮箱，通常和上面一样
   - 点 **“下一步”**

4. **完成**
   - 勾选用户数据政策同意项
   - 点 **“创建”**

#### B. 添加测试用户 / 发布应用

左侧 **“目标对象”**（旧版叫“受众”）→ **“测试用户”** → **“添加用户”**：

```text
填你自己的 Google 账号邮箱
```

- 应用处于 **测试** 状态时，只有测试用户能登录。
- 如果希望所有访客都能用 Google 登录，测试完成后在“目标对象”里点 **“发布应用”**。
- 我们只用了 `openid email profile` 这些基础权限，通常不需要敏感权限审核；是否需要验证以控制台提示为准。

#### C. 创建 OAuth 客户端

左侧 **“客户端”** → **“创建客户端”**：

- 应用类型选 **“Web 应用”**
- 名称随便填，例如 `Blog Comments Web`
- **“已获授权的 JavaScript 来源”**：

```text
https://shaneblog.pages.dev
http://localhost:4321
```

- **“已获授权的重定向 URI”**：

```text
https://blog-comments.shane0413.workers.dev/auth/google/callback
```

- 如果也要本地调试，点 **“添加 URI”** 再加一条：

```text
http://localhost:8787/auth/google/callback
```

- 点 **“创建”**

创建成功后会弹出：

- **“客户端 ID”** → 本地填 `worker/.dev.vars` 的 `GOOGLE_CLIENT_ID`，线上填 Cloudflare 明文 Variable
- **“客户端密钥”** → 本地填 `worker/.dev.vars` 的 `GOOGLE_CLIENT_SECRET`，线上填 Cloudflare 加密 Secret

客户端密钥通常只显示一次，复制不出来就点 **“重置密钥”** 重新生成。

#### 旧版中文界面

如果你看到的是旧版页面：

```text
API 和服务 → OAuth 同意屏幕
凭据 → 创建凭据 → OAuth 客户端 ID
```

字段和上面完全一样，按同样的值填即可。

### 5.3 本地调试的 callback

如果本地跑 Worker（`http://localhost:8787`），callback 是：

```text
http://localhost:8787/auth/github/callback
http://localhost:8787/auth/google/callback
```

新版 GitHub 和 Google 都支持一个 OAuth 应用配置多个 redirect URI，可以直接把线上和本地地址都加进去。只有旧版 GitHub 页面（单个 callback 输入框）才需要为本地单独建一个 App。

### 5.4 为什么 GitHub 的本地 callback 是 8787，Google 还有 4321？

这不是写错，两个端口对应两个不同的服务：

```text
4321 = 博客前端    npm run dev
8787 = 评论 Worker  npx wrangler dev
```

OAuth 的 **Redirect URI / callback** 必须指向真正处理 OAuth 的后端，也就是 Worker，所以 GitHub 和 Google 的本地 callback 都是：

```text
http://localhost:8787/auth/github/callback
http://localhost:8787/auth/google/callback
```

Google 的页面还会多一个 **“已获授权的 JavaScript 来源”**，这个字段问的是前端页面来源，不是 callback，所以填：

```text
http://localhost:4321
```

GitHub 新版页面只有 Redirect URIs，没有 JavaScript origins 字段，所以你只会看到 8787，不会看到 4321。

登录成功后，Worker 会 302 回到前端文章页，例如：

```text
http://localhost:4321/blog/hello-world/#comments
```

---

## 6. 填 Worker 变量和 Secret

### 6.1 变量表

| 变量 | 值从哪里来 | Cloudflare 类型 | 需要加密 |
|---|---|---|---|
| `GITHUB_CLIENT_ID` | GitHub OAuth App | Variable | 否 |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App | Secret | **是** |
| `GOOGLE_CLIENT_ID` | Google OAuth 客户端 | Variable | 否 |
| `GOOGLE_CLIENT_SECRET` | Google OAuth 客户端 | Secret | **是** |
| `SESSION_SECRET` | 自己生成 | Secret | **是** |
| `SITE_URL` | 博客地址 | Variable | 否 |

`SESSION_SECRET` 生成：

```bash
openssl rand -hex 32
```

### 6.2 在 Cloudflare Dashboard 填

Dashboard → Workers & Pages → `blog-comments` → Settings → Variables and Secrets：

- 点 **Add** 添加 `GITHUB_CLIENT_ID`，类型选 Variable（明文）
- 点 **Add** 添加 `GOOGLE_CLIENT_ID`，类型选 Variable（明文）
- 点 **Add** 添加 `GITHUB_CLIENT_SECRET`，类型选 Secret（加密）
- 点 **Add** 添加 `GOOGLE_CLIENT_SECRET`，类型选 Secret（加密）
- 点 **Add** 添加 `SESSION_SECRET`，类型选 Secret（加密）

Secret 保存后只能覆盖、不能查看原值，这是正常的。

`SITE_URL` 已经写在 `worker/wrangler.toml` 的 `[vars]`，一般不用在 Dashboard 再填。如果你用自定义域名，改 `wrangler.toml` 后重新 deploy。

### 6.3 或者用命令行

```bash
cd worker

npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
```

`GITHUB_CLIENT_ID` / `GOOGLE_CLIENT_ID` 不是 Secret，也可以在 Dashboard 用 Variable 添加；如果你不介意它们被加密，用 `wrangler secret put` 也能工作。

### 6.4 验证登录配置

设置完成后，再访问：

```bash
curl https://blog-comments.shane0413.workers.dev/me
```

仍然应该返回 `{"user":null}`（未登录）。

然后访问授权入口：

```bash
curl -s -o /dev/null -D - "https://blog-comments.shane0413.workers.dev/auth/github?redirect=https%3A%2F%2Fshaneblog.pages.dev%2Fblog%2Fhello-world%2F%23comments"
```

应该返回 `302`，`Location` 指向 `https://github.com/login/oauth/authorize...`，并带 `Set-Cookie: blog_oauth_state=...`。

> 不要用 `curl -I`。`-I` 发送的是 HEAD 请求，而 Worker 的 `/auth/*` 只处理 GET，HEAD 会命中路由的 404。用上面的 GET 命令，或者直接在浏览器打开该地址。

Google 同理：

```bash
curl -s -o /dev/null -D - "https://blog-comments.shane0413.workers.dev/auth/google?redirect=https%3A%2F%2Fshaneblog.pages.dev%2Fblog%2Fhello-world%2F%23comments"
```

### 6.5 变量什么时候生效？

| 修改方式 | 生效时间 |
|---|---|
| Cloudflare Dashboard 里加 Variable / Secret | 立即生效，不需要重新 deploy 代码 |
| `npx wrangler secret put NAME` | 立即生效，会自动更新 Worker |
| 修改 `worker/wrangler.toml` 的 `[vars]` | 需要重新 `npx wrangler deploy` |
| 修改 `worker/.dev.vars` | 只影响本地 `wrangler dev`，需要重启本地 Worker |
| 修改根目录 `.env` | 只影响前端构建，需要重启 `npm run dev` 或重新部署 Pages |
| 修改 `worker/src/index.ts` | 需要 `npx wrangler deploy` |

刚才 500 报 `Worker 还没有配置 SESSION_SECRET。`，就是因为 Cloudflare 线上 Worker 还没有加这个 Secret；加上之后立即生效，不用重新部署代码。

---

## 7. 配置前端

### 7.1 根目录 `.env`

根目录 `.env` 已经生成，默认指向线上 Worker：

```env
PUBLIC_COMMENTS_API=https://blog-comments.shane0413.workers.dev
```

本地开发想连本地 Worker 时改成：

```env
PUBLIC_COMMENTS_API=http://localhost:8787
```

并确保本地 Worker 已启动：

```bash
cd worker
npm run dev
```

- 不要带结尾 `/`
- 这是前端唯一需要的评论变量
- 不需要加密
- 想只看演示数据时填 `demo`
- 代码里没有配置 `PUBLIC_COMMENTS_API` 时也会默认使用线上 Worker

### 7.2 Cloudflare Pages

如果博客部署在 Cloudflare Pages：

Pages 项目 → Settings → Environment variables → Production（需要的话也加 Preview）：

```text
PUBLIC_COMMENTS_API = https://blog-comments.shane0413.workers.dev
```

保存后 **重新部署一次 Pages**，因为 `PUBLIC_` 变量在构建时注入。

### 7.3 访问文章页

打开任意文章，例如：

```text
https://shaneblog.pages.dev/blog/hello-world/
```

滚动到评论区：

- 不再显示「评论后端尚未连接」的演示提示
- 显示 GitHub / Google 登录按钮
- 登录后显示头像、昵称、登录方式徽章和评论框

如果仍显示演示数据，说明 `PUBLIC_COMMENTS_API` 没有生效，检查：

1. `.env` 是否填了
2. 是否重启了 `npm run dev`
3. Pages 是否重新构建

### 7.4 登录状态是怎么保存的

博客在 `shaneblog.pages.dev`，评论 API 在 `*.workers.dev`，两者属于不同的站点。Safari、Firefox 以及开启了隐私设置的 Chrome/Edge 都会把 Worker 的 Cookie 当作第三方 Cookie 拦截，导致「登录成功后评论区又变回未登录」。

所以现在的流程不依赖第三方 Cookie：

1. OAuth 回调成功后，Worker 在跳回文章页的 URL 片段里带上签名后的会话 token，例如 `#comments;session=...`。
2. 前端加载后立刻读取这个 token，把它从地址栏移除（`history.replaceState`），保存到 `localStorage` 的 `blog-comments-session`。
3. 之后所有 `/me`、`/comments` 请求都会带上 `Authorization: Bearer <token>`。
4. Worker 同时仍然支持原来的 Cookie，方便同站部署和直接用 `curl` 调试。

URL 片段不会发送给任何服务器；token 和原来的登录 Cookie 一样，有效期 30 天。

---

## 8. 端到端验证清单

按顺序检查：

1. `GET /` 返回 `{"ok":true,...}`
2. `GET /me` 返回 `{"user":null}`
3. `GET /comments?post=hello-world` 返回 `{"comments":[]}`
4. 文章页点击 GitHub 登录，跳转 GitHub，授权后回到文章 `#comments`
5. 评论区显示 GitHub 头像和昵称，昵称旁有 GitHub 徽章
6. 发一条评论，列表立即出现，右侧有删除按钮
7. 刷新页面，评论仍然存在（说明 D1 写入成功）
8. 退出登录，登录按钮重新出现
9. Google 登录重复 4–7 步
10. 用另一个浏览器/未登录状态打开文章，能看到评论列表，但没有删除按钮

---

## 9. 日常更新

### 只改 Worker 代码

```bash
cd worker
npx wrangler deploy
```

### 只改 Secret

在 Dashboard 改，或者：

```bash
npx wrangler secret put SESSION_SECRET
```

改 Secret 不需要重新 deploy 代码。

### 改 `wrangler.toml` 的 `SITE_URL`

```bash
cd worker
npx wrangler deploy
```

### 只改博客前端

正常提交并让 Cloudflare Pages 重新构建。

---

## 10. 本地开发

### 10.1 Worker 本地变量

`worker/.dev.vars` 已经生成，填入本地值：

```env
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
SESSION_SECRET=...
```

`.dev.vars` 已被 gitignore。

### 10.2 启动本地 D1 和 Worker

```bash
cd worker
npm run db:local
npm run dev
```

Worker 默认监听：

```text
http://localhost:8787
```

### 10.3 前端本地 `.env`

```env
PUBLIC_COMMENTS_API=http://localhost:8787
```

然后：

```bash
cd ..
npm run dev
```

本地前端在 `http://localhost:4321`。

### 10.4 没有真实 OAuth 时

评论区演示模式里有一个「预览登录后的评论框」按钮，可以先看表单和发表效果。

真实登录需要 OAuth App 的 callback 包含：

```text
http://localhost:8787/auth/github/callback
http://localhost:8787/auth/google/callback
```

---

## 11. 自定义域名（可选，推荐）

如果你的博客有自定义域名，可以把 Worker 也放到同站子域名，例如：

```text
博客：  https://blog.example.com
Worker：https://comments.blog.example.com
```

步骤：

1. Cloudflare Dashboard → Workers & Pages → `blog-comments` → Settings → Domains & Routes → Add Custom Domain。
2. 填 `comments.blog.example.com`，按提示完成 DNS。
3. 前端 `PUBLIC_COMMENTS_API` 改成 `https://comments.blog.example.com`。
4. OAuth callback 改成：
   - `https://comments.blog.example.com/auth/github/callback`
   - `https://comments.blog.example.com/auth/google/callback`
5. `worker/wrangler.toml` 的 `SITE_URL` 保持博客地址（`https://blog.example.com`），不要写成 Worker 地址。

同站域名的好处是评论接口和博客属于同一个站点，session cookie 不会被浏览器的第三方 Cookie 策略拦截。现在的登录流程已经改用 Bearer token，这一步不再是必须的，但配上同站域名会让调试和后续扩展更简单。

---

## 12. 常见报错

### 页面一直显示演示数据

- 根目录 `.env` 被显式写成了 `PUBLIC_COMMENTS_API=demo`
- 改了 `.env` 但没重启 dev server / 没重新构建 Pages
- 线上 Pages 还在用旧构建，重新部署一次

### 本地 dev 报连接错误

- `.env` 写的是 `http://localhost:8787`，但本地 Worker 没启动
- 要么启动：
  ```bash
  cd worker
  npm run dev
  ```
- 要么把根目录 `.env` 直接改成线上 Worker：
  ```env
  PUBLIC_COMMENTS_API=https://blog-comments.shane0413.workers.dev
  ```

### 浏览器控制台 CORS 报错

- `worker/wrangler.toml` 的 `SITE_URL` 和实际博客地址不一致
- 博客用了 `www` 或 preview URL，但 `SITE_URL` 没包含
- 改完 `SITE_URL` 后要重新 `wrangler deploy`

### 登录后马上回到未登录状态

- 旧版 Worker / 前端还在依赖跨站 Cookie：重新部署 Worker（`npx wrangler deploy`）并重新构建 Pages
- 新版会通过 URL 片段把会话 token 交给前端并保存在 `localStorage`（键名 `blog-comments-session`），不再依赖第三方 Cookie
- 打开浏览器控制台检查 `/me` 请求是否带有 `Authorization: Bearer ...`
- 清除该站点的 `localStorage` 后重新登录

### `redirect_uri_mismatch`

GitHub / Google 里的 callback 和 Worker 实际地址不完全一致。注意：

- 协议必须是 `https`
- 不能多 `/`
- 路径必须是 `/auth/github/callback` 或 `/auth/google/callback`

### `The client_id and/or client_secret passed are incorrect`

这条错误来自 GitHub 的 token 交换接口（`https://github.com/login/oauth/access_token`），说明 Worker 上的 `GITHUB_CLIENT_SECRET` 和 OAuth App 的 Client Secret 不匹配。

看起来像「没有跳转到 GitHub 登录页」，通常是因为浏览器已经登录 GitHub 并授权过这个 App，GitHub 直接回调 `/auth/github/callback`，然后在换 token 时失败，Worker 再带着 `auth_error` 跳回文章页显示这条错误。

排查和修复：

- 确认 Cloudflare Worker 的 `GITHUB_CLIENT_ID` 与 GitHub OAuth App 页面上的 Client ID 完全一致
- 在 GitHub OAuth App 页面复制现有 Client Secret，或点 **Generate a new client secret** 生成新值
- 更新线上 Secret：
  ```bash
  cd worker
  npx wrangler secret put GITHUB_CLIENT_SECRET
  ```
- 粘贴时不要带前后空格或换行；保存后立即生效，不需要重新 deploy
- 可以开 `npx wrangler tail` 后点一次登录验证：回调返回 `302`、日志里没有 `OAuth callback failed`，并且随后 `/me` 返回已登录用户，就说明修复成功

### `Worker 还没有配置 SESSION_SECRET`

`SESSION_SECRET` 没填，或者填在了错误的环境（本地填 `.dev.vars`，线上填 Cloudflare Secret）。

### D1 报 `no such table: comments`

线上表没建：

```bash
cd worker
npm run db:remote
```

### `database_id` 报错 / deploy 失败

`worker/wrangler.toml` 里还是 `PASTE_YOUR_D1_DATABASE_ID`，粘贴真实 ID。

### 登录成功但发评论 401

- Cookie 没带上
- CORS 没允许当前前端 origin
- `SITE_URL` 不对
- 检查浏览器 Network 里 `/me` 是否返回了用户

### `workers.dev` 地址打不开

- Worker 没部署成功
- workers.dev 子域名没创建
- Worker 被删除或改名

---

## 13. 代码和接口速查

Worker 代码：

```text
worker/src/index.ts
```

接口：

```text
GET    /
GET    /me
GET    /auth/github?redirect=<url>
GET    /auth/google?redirect=<url>
GET    /auth/github/callback
GET    /auth/google/callback
POST   /auth/logout
GET    /comments?post=<post-slug>
POST   /comments
DELETE /comments/:id
```

需要登录的接口既接受 `Cookie: blog_session=...`，也接受：

```text
Authorization: Bearer <session-token>
```

D1 表结构：

```text
worker/schema.sql
```

前端评论组件：

```text
src/components/CommentSection.tsx
```
