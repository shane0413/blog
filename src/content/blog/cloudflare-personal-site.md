---
title: Cloudflare 为什么适合个人站：Pages、Workers、DNS 和域名
description: 静态站托管、Serverless API、免费 DNS 和按成本价注册域名——从免费额度到实际限制，讲清楚 Cloudflare 对个人博客的性价比。
heroImage: ../../assets/covers/cloudflare-cover.webp
pubDate: 2026-12-04
updatedDate: 2026-12-04
category: 运维
tags:
  - Cloudflare
  - Pages
  - Workers
  - DNS
  - 域名
  - 部署
---

很多人对 Cloudflare 的印象还停留在“套 CDN、防 DDoS”。但对个人站来说，它其实是一套很完整的基础设施：静态托管、Serverless API、数据库、对象存储、DNS、域名注册，而且大部分都有免费额度。

这篇文章不吹“万能”，只讲一个个人博客实际会用到的部分，以及免费额度背后的限制。

## Pages：静态站托管，先把免费的用满

Cloudflare Pages 最适合这种站：Astro、Hugo、Next 静态导出、Vite 构建出来的纯静态文件。连上 Git 仓库，推一次代码就构建、部署、发预览链接。

免费计划的关键限制：

- **每月 500 次构建**，同时只能跑 1 个构建，单次最长 20 分钟；
- **每个站点 20,000 个文件**，单文件最大 25 MiB；
- **每个项目 100 个自定义域名**，每个账户 100 个项目；
- 静态资源的请求是**免费且不限量**的（不触发 Functions 的请求）；
- 如果用了 Pages Functions，请求和 CPU 会算进 Workers 的额度。

对一个博客来说，这些额度基本用不完。500 次构建/月意味着每天可以推十几次；20,000 个文件对 Markdown 博客也绰绰有余；25 MiB 的单文件限制，只要图片走优化流程，也不会碰到。

Pages 还自带免费 SSL、预览部署和回滚。对个人站，这些比“功能多”更重要：你不需要维护服务器，也不需要为了一次改版提心吊胆。

> Cloudflare 现在也提供 Workers + 静态资源的方案，新项目可以对比一下。纯静态博客用 Pages 仍然很省心。

## Workers：给静态站加一点后端

静态站最缺的是“写”的能力：评论、登录、表单、搜索接口、定时任务。Workers 就是补这一块的。

免费计划：

- **每天 100,000 次请求**，UTC 零点重置；
- **每次请求 10ms CPU 时间**；
- 128 MB 内存，单次请求最多 50 个子请求；
- 每个账户 100 个 Worker。

付费计划从 **$5/月** 起，包含每月 1,000 万次请求，超出后 $0.30/百万次；CPU 每月包含 3,000 万 CPU-ms，超出后 $0.02/百万 CPU-ms。

10ms CPU 听起来很少，但对“读一条评论、写一条评论、验一个 OAuth state”这种轻接口足够了。它不适合跑视频转码、复杂爬虫、长时间任务——那些不是 Workers 的定位。

一个很典型的组合：

- Pages 托管静态页面；
- Worker 处理 `/comments`、`/auth/*`、`/me`；
- D1 存用户和评论；
- 前端只 fetch Worker，不碰数据库。

这个博客的评论系统就是这么拆的。

## D1、KV、R2：免费额度也够个人用

如果只做静态站，这些可以不看；一旦要评论、缓存或图片，它们很实用。

**D1（SQLite）免费额度：**

- 每天 500 万行读取；
- 每天 10 万行写入；
- 5 GB 存储；
- 10 个数据库。

**KV 免费额度：**

- 每天 10 万次读取；
- 每天 1,000 次写入/删除/列表；
- 1 GB 存储。

**R2 免费额度：**

- 10 GB-month 存储；
- 每月 100 万次 Class A 请求、1,000 万次 Class B 请求；
- **出站流量免费**（这是 R2 相对很多对象存储的优势）。

对一个个人博客，这些额度通常不是瓶颈。真正的瓶颈往往是“你有没有把数据模型设计好”，而不是“免费额度够不够”。

## DNS：免费，但别神化

Cloudflare 的 DNS 是它最老牌的产品之一：

- 免费套餐就提供权威 DNS；
- Anycast 网络，把查询送到离用户更近的节点；
- 免费 DNSSEC、DDoS 防护、API；
- 支持 Terraform / Ansible，适合把 DNS 也纳入版本管理。

官方说它“被持续测评为最快的权威 DNS 之一”。这类排名会随测试方法变化，不必当成绝对真理；但对个人站，Cloudflare DNS 的稳定性和响应速度确实够用，而且免费。

有一个现实限制：**免费计划没有中国大陆境内的边缘节点。** 如果你的读者主要在中国大陆，Cloudflare 的加速效果会受线路影响，不能和国内 CDN 比。这个要提前知道，别等上线后才发现。

另外，根域名要走 Cloudflare 的代理，通常需要把域名 NS 切到 Cloudflare；子域名也可以用 CNAME 指到 `pages.dev` / `workers.dev`，不一定要全站迁移。

## Registrar：按成本价卖域名

Cloudflare Registrar 的卖点很简单：**按成本价卖，不加价。**

- 注册、续费、转移都按注册局 + ICANN 的实际费用走；
- 免费 WHOIS 隐私保护；
- 免费一键 DNSSEC；
- 域名默认锁定，防止被恶意转移。

以 `.com` 为例，按成本价通常在 **10–12 美元/年** 上下，具体以结账页为准；不同后缀差别很大。它不一定永远是“第一年最便宜”的那个，但续费通常也不会突然翻倍，适合长期持有。

代价是：Cloudflare Registrar 的域名通常要使用 Cloudflare 的 nameserver。对已经用 Cloudflare DNS 的站来说这不是问题；如果你坚持用别家 DNS，就要考虑一下。

## 这套组合的实际成本

一个个人博客可以这样起步：

- 域名：按成本价，`.com` 大约十美元出头一年；
- Pages：静态托管免费；
- Workers：免费额度 10 万请求/天；
- D1：免费额度 500 万行读取/天；
- DNS / SSL / CDN：免费。

也就是说，**除了域名，其他可以先用 0 元跑起来**。等评论、访问量真的上来了，再考虑 Workers 付费（$5/月起）或 R2/D1 的付费额度。

## 也要知道它的边界

- 免费额度有硬限制：Pages 500 次构建/月、Workers 10 万请求/天、D1 每天 10 万行写入；
- Workers 单请求 10ms CPU，不适合重计算；
- 免费计划没有中国大陆边缘节点；
- 平台绑定是存在的：Pages/Workers/D1 的 API 和配置不是完全可移植的。静态产物本身可以搬走，但动态部分要重写；
- 不要把 Secret 放进前端；Worker 的变量和 Secret 要分开管理。

## 最后

Cloudflare 对个人站最大的价值，不是“某个功能特别强”，而是**把一堆原本要花钱、要维护的东西打包成了免费额度**：静态托管、Serverless、数据库、对象存储、DNS、SSL，甚至域名注册。

它不完美，免费额度也有边界，中国大陆访问也要单独考虑。但对一个个人博客，先用 Pages + Workers + DNS 把站跑起来，再按需加 D1/R2，是一条成本很低、迁移也不算太难的路线。

<div class="doc-cards">
  <a class="doc-card" href="https://developers.cloudflare.com/pages/platform/limits/" target="_blank" rel="noreferrer">
    <strong>Cloudflare Pages 限制</strong>
    <span>构建次数、文件数、单文件大小和自定义域名上限。</span>
    <em>developers.cloudflare.com</em>
  </a>
  <a class="doc-card" href="https://developers.cloudflare.com/workers/platform/limits/" target="_blank" rel="noreferrer">
    <strong>Cloudflare Workers 限制</strong>
    <span>免费/付费计划的请求、CPU、内存和子请求额度。</span>
    <em>developers.cloudflare.com</em>
  </a>
  <a class="doc-card" href="https://developers.cloudflare.com/workers/platform/pricing/" target="_blank" rel="noreferrer">
    <strong>Workers 与 D1 定价</strong>
    <span>免费额度、$5/月套餐和超出后的计费方式。</span>
    <em>developers.cloudflare.com</em>
  </a>
  <a class="doc-card" href="https://www.cloudflare.com/products/registrar/" target="_blank" rel="noreferrer">
    <strong>Cloudflare Registrar</strong>
    <span>按成本价注册、WHOIS 隐私和 DNSSEC。</span>
    <em>cloudflare.com</em>
  </a>
  <a class="doc-card" href="https://www.cloudflare.com/dns/" target="_blank" rel="noreferrer">
    <strong>Cloudflare DNS</strong>
    <span>Anycast、DNSSEC、免费 API 和 DDoS 防护。</span>
    <em>cloudflare.com</em>
  </a>
</div>

> 价格和免费额度会调整。本文写于 2026 年 12 月，具体以 Cloudflare 官方文档和结账页为准。
