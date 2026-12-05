---
title: 把功能做成体验：搜索、评论、主题与阅读细节
description: 从全局搜索、OAuth 评论、主题切换，到阅读进度、目录高亮和代码复制，这个博客的功能实现方案与踩坑记录。
heroImage: ../../assets/covers/features-cover.webp
pubDate: 2026-11-28
updatedDate: 2026-11-28
category: 文档
tags:
  - 搜索
  - OAuth
  - Cloudflare Workers
  - D1
  - 用户体验
---

上一篇讲了这个博客的整体技术栈：Astro 负责静态内容，Cloudflare Worker 负责动态接口，D1 负责存评论。这一篇换一个角度，专门拆功能。

技术选型只决定“能不能做”，真正决定“好不好用”的是一堆很具体的小决定：搜索要不要请求后端、主题切换会不会闪白、评论登录回来为什么又变成未登录、目录高亮该在什么时机更新、代码块复制按钮什么时候出现。这些问题单看都不大，但叠在一起，就是一个站点给人的手感。

下面按功能逐个拆。

## 搜索：把索引放在构建时

### 为什么不做后端搜索

文章数量是个位数到几十篇的量级，没有理由为搜索维护一个索引服务。Astro 在构建时已经拿到了全部文章，直接在 `SearchDialog.astro` 的 frontmatter 里生成一份轻量索引：

```ts
const posts = (await getCollection('blog'))
  .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf())
  .map((post) => ({
    title: post.data.title,
    description: post.data.description,
    href: withBase(`/blog/${post.id}/`),
    category: post.data.category || '随笔',
    tags: post.data.tags || [],
    timestamp: post.data.pubDate.valueOf(),
  }));
```

然后用 `define:vars` 把这份数组注入到页面脚本里。搜索完全在浏览器里完成，不产生任何请求。

这个方案的上限很明显：文章几百篇以后，索引体积和匹配成本都会上来。但在个人博客的规模里，它换来的是零延迟、零后端、零维护。

### 打分而不是简单 includes

搜索逻辑没有只用 `includes` 过滤，而是给不同字段不同权重：

```js
let score = 0;
if (title.includes(needle)) score += 6;
if (tags.some((tag) => tag.includes(needle))) score += 4;
if (category.includes(needle)) score += 2;
if (description.includes(needle)) score += 1;
```

标题命中权重最高，标签其次，分类再次，描述最后。这样搜“Astro”时，标题里带 Astro 的文章会排在只在描述里提了一句的文章前面。结果再按分数和发布时间排序，最多取 10 条。

结果里的关键词会用 `<mark>` 高亮。实现上不是直接拼 HTML，而是用正则把文本切开，逐段创建文本节点和 `mark` 元素，避免把用户输入当 HTML 注入。

### 键盘优先的对话框

搜索框使用原生 `<dialog>`：

- 点击搜索按钮或按 `Ctrl/Cmd + K` 打开；
- `↑` / `↓` 在结果间移动，`Enter` 打开当前项；
- `Esc` 关闭，关闭后焦点回到触发按钮；
- 点击遮罩关闭；
- 输入变化时实时重算结果；
- 没有结果时显示空状态文案。

这些细节不难，但它们决定搜索是“一个能用的输入框”还是“一个像样的命令面板”。原生 `dialog` 的好处是焦点管理、遮罩和 Esc 行为都由浏览器兜底，不需要自己造一套。

## 主题切换：先别闪，再谈动画

### 首屏不能闪白

主题切换最容易翻车的地方不是动画，而是首屏。如果等 JavaScript 加载完再读 `localStorage`，用户会先看到一帧浅色页面，然后突然变暗。

所以主题判断放在 `<head>` 里的内联脚本中，在样式生效前执行：

```js
document.documentElement.classList.add('js');
let stored = null;
try { stored = localStorage.getItem('theme'); } catch {}
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
const theme = stored === 'light' || stored === 'dark'
  ? stored
  : prefersDark ? 'dark' : 'light';
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;
```

同时把 `class="js"` 加到 `<html>` 上。这个类有两个用途：一是让滚动 reveal 只在 JavaScript 可用时隐藏内容，二是给一些渐进增强样式提供开关。

### 圆形扩散切换

桌面浏览器支持 View Transitions API 时，主题切换会从按钮位置扩散出一个圆形：

```js
const rect = toggle.getBoundingClientRect();
root.style.setProperty('--theme-x', `${rect.left + rect.width / 2}px`);
root.style.setProperty('--theme-y', `${rect.top + rect.height / 2}px`);

const transition = document.startViewTransition(() => applyTheme(nextTheme));
```

对应的 CSS：

```css
::view-transition-old(root),
::view-transition-new(root) { animation: none; mix-blend-mode: normal; }
::view-transition-new(root) {
  animation: theme-reveal 0.58s var(--ease-soft);
}
@keyframes theme-reveal {
  from { clip-path: circle(0% at var(--theme-x) var(--theme-y)); }
  to { clip-path: circle(150% at var(--theme-x) var(--theme-y)); }
}
```

不支持这个 API 的浏览器会走降级分支：给根元素加一个临时类，让背景色、文字色、边框色用 0.45 秒过渡，然后移除类。用户不会看到报错，也不会卡住。

### 同步浏览器 UI

除了页面颜色，还要同步 `<meta name="theme-color">`，否则移动端地址栏还是旧颜色。主题切换时顺手改掉它，成本很低，但观感差别很大。

## 评论：一个跨站 OAuth 的完整案例

评论区是这个博客里最“像后端”的部分。它的目标不是做一个论坛，而是让读者能用已有的 GitHub / Google 账号留一句话。

### 数据流

```text
文章页 CommentSection
  │
  ├─ GET  /me                 读取当前用户
  ├─ GET  /comments?post=...  读取评论
  ├─ POST /comments           发表评论
  └─ DELETE /comments/:id     删除自己的评论
          │
          ▼
    Cloudflare Worker
          │
          ▼
          D1
```

前端是一个 React 岛屿，Worker 是一个独立的 Cloudflare Worker，数据库是 D1。文章 slug 由 Astro 传给组件，评论和文章内容完全解耦。

### 登录状态的两种携带方式

这是整个评论区踩坑最多的地方。

博客在 `pages.dev`，API 在 `workers.dev`，属于不同站点。Worker 设置的会话 Cookie 会被浏览器当作第三方 Cookie 拦截。Safari、Firefox 和开启了隐私设置的 Chrome/Edge 都可能复现：授权成功、跳回文章，但 `/me` 仍然返回 `null`。

最后采用的方案是：

1. OAuth 回调成功后，Worker 把签名后的 session token 放进跳转地址的 fragment：`#comments;session=...`。
2. 前端加载时读取 fragment，把 token 写进 `localStorage` 的 `blog-comments-session`。
3. 用 `history.replaceState` 把 token 从地址栏移除，避免复制链接时带出去。
4. 之后所有请求都带 `Authorization: Bearer <token>`。
5. Worker 同时仍然接受 `HttpOnly` Cookie，方便同站部署和直接用 `curl` 调试。

fragment 不会发送给服务器，token 有签名和 30 天过期时间。这个方案不优雅，但它解决了一个很现实的问题：不能为了评论功能要求用户换浏览器，也不能强行把两个域名绑在一起。

### OAuth state 不是摆设

发起登录时，Worker 会生成一个带 `provider`、`redirect`、`nonce` 和过期时间的 state token，用 `SESSION_SECRET` 做 HMAC 签名，同时写入一个短生命周期的 Cookie。

回调时要求：

- URL 里的 `state` 和 Cookie 里的 state 完全一致；
- state token 的签名有效；
- 没有过期；
- `provider` 和当前回调路径匹配。

任何一条不满足，就跳回站点并带上 `auth_error`，而不是继续换 token。这个校验防的是 CSRF 和登录流程被拼接。

### 只存必要的东西

Worker 拿到第三方 access token 后，只做两件事：读取用户资料、立即丢弃 token。数据库里保存的是：

- provider（github / google）
- provider_id
- username
- display_name
- avatar_url

不保存 access token，也不保存邮箱以外的敏感信息。评论表只保存 `post_slug`、`user_id`、正文和时间。删除评论时 SQL 条件是 `WHERE id = ? AND user_id = ?`，前端隐藏删除按钮只是体验层，权限判断仍然在服务端。

### 评论区的交互细节

- 未登录时显示 GitHub / Google 登录按钮，并说明头像和昵称来自哪个账号；
- 已登录时显示头像、昵称、登录方式徽章和退出按钮；
- 输入框实时显示字数 `n / 1000`；
- 提交中按钮变成 spinner，防止重复提交；
- 删除前有确认，删除后列表立即更新；
- 请求失败时把 Worker 返回的中文错误显示出来；
- `PUBLIC_COMMENTS_API=demo` 时使用本地演示数据，方便没有部署 Worker 时预览界面。

评论列表按时间倒序，最多返回 200 条。对个人博客来说，这已经远超实际需要；真到了需要分页的量级，再改也不迟。

## 阅读体验：让长文不那么累

### 阅读时间

阅读时间不是随便写一个数字，而是按中英文分别估算：

```ts
const chinese = (text.match(/[一-鿿]/g) || []).length;
const words = text.replace(/[一-鿿]/g, ' ').trim().split(/\s+/).filter(Boolean).length;
return Math.max(1, Math.round(chinese / 400 + words / 200));
```

中文按每分钟 400 字，英文按每分钟 200 词，代码块和 HTML 标签先去掉。结果至少为 1 分钟。

### 阅读进度条

文章页顶部有一条 3px 的朱红色进度条。计算方式是：

```js
const top = article.getBoundingClientRect().top + window.scrollY;
const distance = Math.max(article.offsetHeight - window.innerHeight * 0.65, 1);
const pct = ((window.scrollY - top + 120) / distance) * 100;
bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
```

它监听 `scroll` 和 `resize`，但只改一个宽度，成本很低。进度条不抢内容，也不做花哨的发光效果，安静地告诉读者“还剩多少”。

### 目录高亮

文章目录不是简单的锚点列表。页面滚动时，脚本会遍历所有标题，找出最后一个已经越过视口上方 132px 的标题，把对应的目录项标成 `active`。

这个 132px 大致等于吸顶 header 的高度加一点缓冲。高亮项会有左边框、浅色背景和强调色文字，读者不需要自己判断读到哪一节。

### 代码复制

Astro 渲染出的 `<pre>` 没有复制按钮。文章页脚本会遍历 `.article-content pre`，为每个代码块插入一个“复制”按钮：

- 点击后调用 `navigator.clipboard.writeText`；
- 成功时按钮变成“已复制 ✓”，1.6 秒后恢复；
- 失败时显示“复制失败”；
- 按钮默认半透明，hover 或 focus 时完全显示；
- 触屏设备上保持 0.9 的不透明度，避免完全看不见。

这是一个很小的功能，但它决定了读者愿不愿意把代码带走。

### 相关文章与上一篇 / 下一篇

文章底部会显示同分类或同标签的相关文章，以及按时间排序的上一篇 / 下一篇。相关文章的计算在构建时完成，不增加运行时负担。

上一篇 / 下一篇用左右两张卡片呈现，没有文章的一侧留空但保持布局。这样即使只有一侧有链接，底部也不会突然塌掉。

## 随机文案：一个很小的 React 岛屿

首页的“NOTE TO SELF”会随机展示一句话，每 9 秒自动切换，也可以手动点“换一句”。

这个组件有几个小设计：

- 句子从 `src/config/homeQuotes.ts` 里随机取，避免连续重复；
- 切换时先用 180ms 淡出，再换内容淡入；
- 鼠标悬停时暂停自动切换；
- 右侧的圆环显示剩余时间，用的是 `conic-gradient`；
- `prefers-reduced-motion` 下不自动切换，只保留手动按钮；
- 用 `aria-live="polite"` 让屏幕阅读器知道内容变了。

它不是一个必要功能，但它是首页性格的一部分。技术上也很轻：一个 React 岛屿，几个 `setTimeout` 和 `setInterval`，没有额外依赖。

## 文章筛选：状态放进 URL

文章列表页有分类筛选按钮。点击按钮时：

- 切换按钮的 `aria-pressed`；
- 显示 / 隐藏对应的 `.post-row`；
- 更新“共 N 篇文章”的状态文本；
- 用 `history.replaceState` 把 `?category=...` 写进 URL；
- 页面加载时读取 URL 参数，恢复上次的筛选。

这样刷新页面、复制链接、前进后退都不会丢失筛选状态。筛选本身完全在客户端完成，因为文章列表已经在构建时全部输出了。

## 那些“看不见但很重要”的细节

### 预热下一页

`astro.config.mjs` 里开启了：

```js
prefetch: {
  prefetchAll: true,
  defaultStrategy: 'viewport',
}
```

鼠标移动到站内链接附近时，浏览器会提前取回目标页面。静态页面体积小，预取成本低，点击后的感觉会明显更顺。

### 渐进增强

- 没有 JavaScript 时，`data-reveal` 不会隐藏内容，文章照常可读；
- 主题判断在 head 内联执行，不依赖 React；
- 搜索、评论这些增强功能失效时，正文和导航仍然完整；
- `prefers-reduced-motion` 下，入场、浮动、reveal 全部降级为即时显示。

### 错误也要说人话

Worker 返回的错误都是中文的，例如“请先登录后再评论”“评论长度需要在 1–1000 字之间”“评论不存在，或你没有权限删除”。前端直接把这些信息展示给用户，而不是统一显示“操作失败”。

对个人项目来说，这种细节比抽象的错误码更有用。

## 复盘：功能应该做到什么程度

这个博客的功能集不算多，但每个功能都尽量做到“闭环”：

- 搜索有键盘操作、空状态和高亮；
- 评论有登录、退出、提交、删除和错误反馈；
- 主题有首屏防闪、动画和降级；
- 阅读有进度、目录、复制和上下篇；
- 筛选有 URL 状态。

它们没有一个是“为了展示技术”而存在的。反过来，如果某个功能不能形成完整体验，我宁愿先不做。个人博客最怕的不是功能少，而是每个功能都停在“demo 能用”的程度。

下一篇会聊这个博客的视觉和动效：纸感、墨色、朱红、二次元细节，以及为什么最后把动效删掉了大半。
