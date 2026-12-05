---
title: 从一张纸开始：这个博客的 Astro + Cloudflare 技术栈
description: 一次完整的个人博客架构复盘：Astro 内容站、React 岛屿、Tailwind 设计系统、Cloudflare Pages 与 Workers、D1、OAuth、搜索和部署流程。
heroImage: ../../assets/covers/tech-cover.webp
pubDate: 2026-11-29
updatedDate: 2026-11-29
category: 前端
tags:
  - Astro
  - Cloudflare
  - 技术栈
  - 架构
  - 部署
---

这个博客看起来像一张有点旧、但被认真整理过的纸：米白底色、墨色正文、朱红强调，边角还有一点手写的味道。可它并不是一张静态的图片，背后其实是一套完整的、能读能搜能评论的个人站点系统。

我重新搭这个博客时给自己定了几个目标：首屏要快，文章要好读，功能要够用但别把简单的事情做复杂，部署成本尽量低，最好还能保留一点只属于这个站点的性格。最后落下来的组合是 **Astro + React 岛屿 + Tailwind + Cloudflare Pages / Workers / D1**。

这篇文章不打算写成“框架入门”，而是把这个站点真正用到的技术、每一层为什么存在、以及它们之间怎么配合讲清楚。你可以把它当成一次架构复盘。

## 先看全貌

整个站点可以分成两条线：一条负责内容和界面，一条负责需要后端的交互。

```text
浏览器
  │
  ├─ Cloudflare Pages
  │     └─ Astro 构建出的静态页面
  │           ├─ HTML / CSS
  │           ├─ 极少量页面脚本
  │           └─ React 岛屿（评论、随机文案）
  │
  └─ Cloudflare Worker
        ├─ /auth/*      GitHub / Google OAuth
        ├─ /me          当前登录用户
        ├─ /comments    评论读写
        └─ D1           users / comments
```

静态页面承担了绝大部分访问：首页、文章列表、文章详情、分类、标签、归档、友链、关于、404，全部在构建时生成。只有评论和随机文案这两块需要浏览器里的 JavaScript；登录、发评论、删评论这些真正需要服务端状态的操作，才交给 Worker。

用一张表概括技术选择：

| 层 | 技术 | 在这个站点里负责什么 |
| --- | --- | --- |
| 框架 | Astro 7 | 路由、内容集合、静态生成、页面结构 |
| 交互 | React 19 | 评论区、随机文案这两个岛屿 |
| 样式 | Tailwind CSS 4 + 自定义 CSS | 设计 token、排版、组件样式、动效 |
| 语言 | TypeScript | 内容 schema、组件 props、Worker 类型 |
| 托管 | Cloudflare Pages | 静态站点部署与全球 CDN |
| 接口 | Cloudflare Workers | OAuth、会话、评论 API |
| 数据 | Cloudflare D1 | 用户与评论的 SQLite 数据库 |
| 部署 | Wrangler | Worker、D1、密钥与本地开发 |
| 图片 | Astro Assets + Sharp | 构建时压缩、尺寸与格式转换 |

这套组合最舒服的地方在于：**静态的部分真的静态，动态的部分才付运行时的代价**。没有为了评论功能把整个博客改成 SSR，也没有为了主题切换引入一整套状态管理。

## Astro 负责“内容”，不负责“应用”

Astro 在这个项目里的角色非常明确：把 Markdown 和少量页面组件，变成一套可以缓存的 HTML。

### 文件路由比配置文件更直观

`src/pages/` 下的文件就是路由：

```text
src/pages/
├─ index.astro                  /
├─ about.astro                  /about/
├─ friends.astro                /friends/
├─ 404.astro                    /404
├─ blog/
│  ├─ index.astro               /blog/
│  ├─ [...slug].astro           /blog/<slug>/
│  └─ archive/[year].astro      /blog/archive/<year>/
├─ categories/
│  ├─ index.astro               /categories/
│  └─ [category].astro          /categories/<category>/
├─ tags/
│  ├─ index.astro               /tags/
│  └─ [tag].astro               /tags/<tag>/
└─ archive/index.astro          /archive/
```

动态路由用 `getStaticPaths()` 在构建时把所有可能的页面枚举出来。文章、分类、标签、年份归档都是这样生成的，所以线上不需要任何数据库查询就能打开一篇文章。

### 内容集合把“文章”变成有类型的数据

文章放在 `src/content/blog/`，由 Content Collections 管理。`src/content.config.ts` 定义了 frontmatter 的 schema：

```ts
const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.{md,mdx}' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      description: z.string(),
      pubDate: z.coerce.date(),
      updatedDate: z.coerce.date().optional(),
      heroImage: z.union([image(), z.string()]).optional(),
      category: z.string().optional(),
      tags: z.array(z.string()).optional(),
    }),
});
```

这意味着如果一篇新文章写错了日期格式、漏了标题、标签不是数组，构建会直接报错，而不是等到页面渲染时才发现。对个人博客来说，这种“写作时就被 schema 接住”的体验比运行时校验更值。

文章页通过 `getCollection('blog')` 拿到全部内容，再按 `pubDate` 倒序排序。首页取前四篇，文章列表页拿全部，标签页、分类页、归档页、相关文章和搜索索引都从同一份集合派生出来。

### 静态输出，但保留岛屿

Astro 默认把页面渲染成静态 HTML。这个站点没有开启 SSR，绝大多数组件只运行在构建时。真正需要浏览器状态的只有两个：

```astro
<CommentSection postId={postId} postTitle={title} client:load />
<QuoteShuffle client:load />
```

`client:load` 会为这两个组件加载 React 运行时，其他页面完全不背这个包袱。评论区和随机文案确实是“应用”而不是“文档”，所以让它们成为岛屿是合理的；博客正文、导航、归档页则没有理由变成客户端应用。

### 字体、图片、预取和订阅

这些小能力单独看都不起眼，但它们决定了站点“像一个成品”还是“像一个模板”。

- **字体**：通过 Astro 的 Fonts API 使用本地 Atkinson 字体，并预加载。正文用 Atkinson，标题用 Iowan Old Style / Palatino / Songti 这一组衬线字体，代码和标签用等宽字体。
- **图片**：`astro:assets` 负责构建时优化，`sharp` 负责转换。`PostImage` 统一处理宽度、高度和 `object-fit`，避免文章封面把布局撑坏。
- **预取**：`astro.config.mjs` 里开启了 `prefetchAll` 和 `viewport` 策略，鼠标附近的站内链接会提前取回页面，点击时的感觉会更接近单页应用。
- **订阅**：RSS 由 `@astrojs/rss` 生成，站点地图由 `@astrojs/sitemap` 生成，两者都在构建产物里。

这些能力没有一条需要额外服务器，但合在一起就是“这个站点很快、很完整”的来源。

## 样式层：设计 token 比 utility 更重要

项目里确实装了 Tailwind CSS 4，通过 Vite 插件接入，`global.css` 第一行是：

```css
@import "tailwindcss";
```

但实际写页面时，真正撑起视觉的是自定义 CSS 和一组设计 token。Tailwind 更像一个方便的基础层，而不是把每个组件都写成一长串 class。

`src/styles/global.css` 顶部的 token 大概是这样：

```css
:root {
  --paper: #f3efe6;
  --surface: #fffdf7;
  --surface-2: #eae4d8;
  --ink: #1a1714;
  --muted: #6c665c;
  --line: #ded6c7;
  --accent: #e8402f;
  --accent-strong: #c93020;
  --accent-soft: #f8ddd7;
  --teal: #2c6e63;
  --shadow-hard: 5px 5px 0 var(--ink);
  --shadow-soft: 0 18px 44px rgba(26, 23, 20, 0.08);
  --content: 1140px;
  --reading: 760px;
  --radius: 16px;
}
```

颜色、阴影、圆角、内容宽度、阅读宽度都从这里来。深色模式不是另写一套样式，而是覆盖同一组 token：

```css
:root[data-theme="dark"] {
  --paper: #121110;
  --surface: #1b1917;
  --ink: #f2ede3;
  --accent: #ff6b57;
  --line: #322e28;
}
```

页面切换主题时，只需要把 `data-theme` 改掉，所有组件自然跟着变。这个做法的好处不是“代码少”，而是**约束**：如果某个颜色没有进 token，它就不应该出现在页面里。

动效也是同理。缓动曲线和时长统一成 `--ease-out`、`--ease-soft`、`--ease-back`、`--dur-fast`、`--dur-mid`、`--dur-slow` 几个变量。首页入场、滚动 reveal、按钮按压都从这套语言里取参数，不会出现每个组件各用一套 `cubic-bezier` 的混乱。

## Cloudflare 负责“动态”

静态页面之外，真正需要服务端的东西只有评论和登录。为此站点单独部署了一个名为 `blog-comments` 的 Worker，前面挂 D1。

### 一个 Worker，一组很克制的接口

路由表大概是：

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| `GET` | `/` | 健康检查，返回 `{"ok":true}` |
| `GET` | `/me` | 当前登录用户 |
| `GET` | `/auth/github` | 发起 GitHub OAuth |
| `GET` | `/auth/google` | 发起 Google OAuth |
| `GET` | `/auth/github/callback` | GitHub 回调 |
| `GET` | `/auth/google/callback` | Google 回调 |
| `POST` | `/auth/logout` | 清除会话 |
| `GET` | `/comments?post=<slug>` | 读取某篇文章的评论 |
| `POST` | `/comments` | 发表评论 |
| `DELETE` | `/comments/:id` | 删除自己的评论 |

所有接口都在一个 `fetch` 入口里按 `pathname` 和 `method` 分发。没有路由框架，没有中间件栈，够用就好。

### D1 只存两类数据

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  provider_id TEXT NOT NULL,
  username TEXT,
  display_name TEXT,
  avatar_url TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (provider, provider_id)
);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  post_slug TEXT NOT NULL,
  user_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX idx_comments_post
  ON comments (post_slug, created_at DESC);
```

`users` 保存第三方账号映射，`comments` 只保存文章 slug、用户 id、正文和时间。文章本身仍然在 Git 里，数据库不参与内容管理。这个边界很重要：内容是可版本化的，评论是运行时数据，两者不要混在一起。

### OAuth 的完整链路

登录流程没有用第三方认证库，而是直接按 OAuth 的标准流程实现：

1. 前端跳到 `Worker/auth/github?redirect=<文章地址>`。
2. Worker 生成一个带 `provider`、`redirect`、`nonce`、`exp` 的 state token，用 `SESSION_SECRET` 做 HMAC 签名，同时写入 `blog_oauth_state` Cookie。
3. Worker 302 到 GitHub / Google 的授权页，带上 `client_id`、`redirect_uri`、`scope` 和 `state`。
4. 用户在第三方页面授权后，浏览器回到 `/auth/<provider>/callback`。
5. Worker 校验 state 参数和 Cookie 是否一致，再用 code 换 access token。
6. 用 access token 拉取用户资料，按 `(provider, provider_id)` upsert 到 `users`。
7. Worker 签发一个包含 `userId` 和过期时间的会话 token，302 回文章页，并在 URL fragment 里带上 token。

GitHub 只请求 `read:user`，Google 只请求 `openid email profile`。Worker 不保存 access token，只拿它读一次用户资料，所以第三方 token 的生命周期非常短。

### 跨站 Cookie 的问题，以及 Bearer Token

博客在 `pages.dev`，评论 API 在 `workers.dev`，这是两个不同的站点。Safari、Firefox 以及开启了隐私设置的 Chrome/Edge 会把 Worker 的 Cookie 当作第三方 Cookie 拦截。结果就是：登录成功了，回到文章页又变成未登录。

最后的方案是“Cookie + Bearer Token”双轨：

- Worker 仍然设置 `HttpOnly; SameSite=Lax` 的 `blog_session` Cookie，方便同站部署和直接用 `curl` 调试。
- 回调成功时，会话 token 也会放在跳转地址的 fragment 里，例如 `#comments;session=...`。
- 前端加载后立刻读取 fragment，把 token 存进 `localStorage`，并用 `history.replaceState` 从地址栏移除。
- 之后所有 `/me`、`/comments` 请求都带 `Authorization: Bearer <token>`。

fragment 不会发送给服务器，token 本身是签名过的，30 天过期。这个方案不依赖第三方 Cookie，也不需要为了评论功能把博客和 API 强行放到同一个域名下。

### 边界与限制

Worker 里有一组很朴素的限制：

- 评论正文 1–1000 字；
- 文章 slug 最长 200 字符；
- 一次最多返回 200 条评论；
- 删除评论时 SQL 同时匹配 `id` 和 `user_id`，只能删自己的；
- OAuth state 10 分钟过期；
- 会话 30 天过期；
- CORS 只允许 `SITE_URL` 对应的来源。

这些东西不复杂，但每一条都在缩小攻击面。个人项目不需要企业级风控，但“谁能写、能写多长、能删什么”必须在服务端说清楚，不能只靠前端按钮隐藏。

## 本地开发与部署

项目和 Worker 的配置是分开的：

| 配置 | 位置 | 作用 |
| --- | --- | --- |
| `PUBLIC_COMMENTS_API` | 根目录 `.env` / Pages 环境变量 | 前端请求的 Worker 地址 |
| `GITHUB_CLIENT_ID` | Worker Variable | GitHub OAuth 客户端 id |
| `GITHUB_CLIENT_SECRET` | Worker Secret | GitHub OAuth 客户端密钥 |
| `GOOGLE_CLIENT_ID` | Worker Variable | Google OAuth 客户端 id |
| `GOOGLE_CLIENT_SECRET` | Worker Secret | Google OAuth 客户端密钥 |
| `SESSION_SECRET` | Worker Secret | state 和 session 的 HMAC 密钥 |
| `SITE_URL` | `worker/wrangler.toml` | CORS 与回跳白名单 |
| `database_id` | `worker/wrangler.toml` | D1 绑定 |

本地开发时，前端可以直连线上 Worker，也可以启动本地 Worker：

```bash
cd worker
npm run db:local
npm run dev
```

另一端：

```bash
PUBLIC_COMMENTS_API=http://localhost:8787
npm run dev
```

部署顺序也很直接：

```bash
npm run build          # 生成静态站点
cd worker
npx wrangler d1 execute blog-comments --remote --file=schema.sql
npx wrangler deploy    # 部署 Worker
```

前端交给 Cloudflare Pages 连接仓库自动构建，Worker 和 D1 则由 Wrangler 管理。两边独立部署，互不阻塞。

## 这套架构的取舍

它不是一个“什么都能做”的架构，而是一个明确偏向个人内容站的架构。

**好处：**

- 文章页面是纯静态的，CDN 直接命中，速度快、成本低；
- 内容在 Git 里，历史、回滚、离线写作都很自然；
- 只有评论和 OAuth 需要运行时，故障面很小；
- 设计 token 和动效 token 让视觉保持一致；
- Cloudflare 的免费额度对个人站点非常友好。

**代价：**

- 评论没有实时推送，也没有分页，文章评论特别多时需要再改；
- OAuth 的跨站会话需要自己处理，不能只依赖 Cookie；
- Worker 和前端是两套部署，环境变量容易配错；
- 静态站点的搜索只能是构建时索引，文章量特别大时要换方案。

但对一个以“写东西”为主的个人博客来说，这些代价是值得的。技术栈不是为了展示复杂度，而是为了让我打开编辑器时不用先想“这套东西今天会不会又挂”。

## 结语

这个博客的技术核心其实只有一句话：**把内容交给静态构建，把交互交给最小的运行时，把设计交给一组稳定的 token。**

Astro 负责把文章变成快得可以忽略加载过程的页面，React 岛屿负责评论和随机文案，Cloudflare 负责登录与数据，Tailwind 和自定义 CSS 负责把这一切收进同一套视觉语言。每一层都不算新奇，但它们组合在一起，刚好够用，也刚好能继续长大。

下一篇我会具体拆评论区、搜索、主题切换和阅读体验的实现细节，看看这些功能是怎么从“能用”变成“愿意用”的。
