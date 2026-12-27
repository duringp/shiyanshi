# 具身智能实验室 · 全栈官网与管理平台（完整可部署版）

基于对 [https://wuyuan.me/](https://wuyuan.me/) 公开下发前端的 REA 静态分析与完整架构重建，保留原版官网与管理平台的全部页面、样式与交互，并实现了**完整、独立、可直接部署到自建服务器的全栈后端**（Node.js 原生 SQLite 数据库 + RSA-OAEP 加密认证 + 服务端 RBAC + SSE 实时推送 + 动态签到二维码 + 本地磁盘媒体/照片存储）。

- **运行时零第三方依赖**：基于 Node.js 22.5+ / 24+ 内置 `node:sqlite`、`node:crypto`、`node:http`、`node:tls`，无需安装 MySQL/PostgreSQL/Redis 或编译 C++ 扩展。
- **纯净空库启动**：默认首次启动仅初始化系统角色、导航配置、官网默认模板、初始招新批次和 **1 个系统管理员账号**，不包含原站业务数据库数据；业务记录与后续上传的照片全部持久化在你的服务器 `storage/` 目录中。

## 前端加载与性能验证

服务启动时按 `public/login/index.html` 的顺序生成带内容哈希的入口和工作区资源，并在内存中预压缩。修改 JS、CSS、页面模板后需重启 Node 服务。后台更新官网文案、媒体和招新状态无需重启。浏览器会在登录页空闲时预取工作区资源，开启省流量模式时跳过。

运行 `node tests/perf.mjs` 会在独立临时数据库上用 Chrome 模拟 60 ms 延迟、20 Mbps 带宽，输出三轮原始数据。登录计时从提交开始，提交前等待 800 ms。`feedback` 表示状态表单提交后首个显示变化的动画帧回调，`status` 表示单独一次状态请求等到服务器确认的时间。`network` 只统计有传输量的 JS 和 CSS。`npm test` 另外验证缓存、回滚和会话隔离。

## 快速启动

### 方式一：本地 / 服务器直接运行（推荐 Node.js 24+）

```sh
cp .env.example .env
# 建议编辑 .env 修改初始管理员密码、HOST=0.0.0.0、BASE_URL=https://你的域名
npm start
```

- 官网首页：`http://127.0.0.1:4188/`
- 管理平台：`http://127.0.0.1:4188/login/`
- 招新报名：`http://127.0.0.1:4188/login/#register`
- 健康检查：`http://127.0.0.1:4188/api/health`

如需在测试环境预置少量示例账号与器材，可运行：`npm run start:demo`（即 `SEED_DEMO=1 npm start`）。

### 方式二：Docker Compose 一键部署到服务器

```sh
cp .env.example .env
# 在 .env 中设置 BASE_URL、INIT_ADMIN_PASSWORD、TRUST_PROXY=1、COOKIE_SECURE=1
docker compose up -d --build
```

Nginx HTTPS 反代（含 SSE `/events` 无缓冲配置与 120MB 上传上限）参考 [deploy/nginx.conf.example](deploy/nginx.conf.example)。

## 初始管理员账号

首次空数据库启动时自动创建唯一初始管理员（可在 `.env` 中通过 `INIT_ADMIN_*` 自定义）：

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `INIT_ADMIN_USER` | `teacher` | 初始管理员用户名（具备 `superadmin` + `teacher` 全权限） |
| `INIT_ADMIN_PASSWORD` | `Lab@123456` | 初始密码，首次上线后请在「个人中心」修改 |
| `INIT_ADMIN_NAME` | `系统管理员` | 显示名称 |

## 照片与媒体存储说明（全部保存在你的服务器）

所有通过网页上传或替换的照片、视频、头像和附件均持久化在 `STORAGE_DIR`（默认 `./storage`）下，按业务分类存放，方便你备份、迁移或直接用 Nginx 加速：

```text
storage/
  lab.sqlite                           SQLite 完整业务数据库（WAL 模式）
  media/
    public/homepage/                   官网首页替换后的轮播图、视频、原图（支持重新裁剪）
    public/homepage/works/             官网作品集照片
    public/homepage/avatars/           官网团队展示头像
    public/homepage/docs/              官网招新报名材料（PDF/DOC/DOCX）
    assets/                            硬件模块实物照片（需登录访问）
    checkins/                          实验室打卡照片（需登录访问）
    tasks/                             任务附件与示例图/视频（需登录访问）
    levels/                            技能关卡示例视频与作品提交（需登录访问）
    forum/                             社区帖子与需求板图片/视频/文件（分片上传，需登录访问）
    reminders/                         登录提醒附件（需登录访问）
```

- 官网首次启动时，如未在后台替换图片，会自动回退展示 `public/assets/` 与 `public/media/public/` 中的默认素材；在管理平台「主页管理」上传你自己的照片后，会保存到 `storage/media/public/homepage/` 并立即生效，且支持一键恢复默认。
- 私有业务媒体（`/media/forum/`、`/media/assets/`、`/media/checkins/` 等）均受服务端登录态鉴权保护，不会裸露给未登录访客。

## 已完整实现的系统模块

- **官网展示与 CMS & 分享/SEO 优化**：首屏视频/竖版适配、短片播放灯箱、作品轮播、瀑布流作品集、团队履历、招新状态实时联动、后台实时预览（`?preview=1`）、文案/图片裁剪/焦点构图/作品/团队/报名材料与「分享与 SEO」管理（动态输出 Open Graph / Twitter Card / JSON-LD 及 `/sitemap.xml`、`/robots.txt`）。
- **管理端「行业前沿与实时热点」中心（面向实验室全体成员）**：置顶在管理平台侧栏，**严格只收录带真实 `http(s)://` 原文跳转链接与原始作者/媒体的外部资讯**（零伪造示例新闻），支持实时热点自动轮播、分类筛选与即时关键词搜索、点击标题直达原文 + 站内弹窗速读，内置 **8 个实测可用的行业 RSS/Atom 源**（量子位、IT之家、IEEE Spectrum Robotics、TechCrunch Robotics、arXiv cs.RO / cs.CV、Hugging Face、少数派），并开放 **`POST /api/openapi/news/ingest`**（`write:news` Bearer Token）供外部 Python / n8n / 爬虫自动化批量抓取推送（自动去重与外链校验）。
- **DeepSeek 大模型即插即用接口**：同时支持服务器 `.env`（`DEEPSEEK_API_KEY` / `LLM_API_KEY`）与管理后台「DeepSeek 配置」弹窗（AES-256-GCM 加密存储 + 一键测试连接，兼容 `deepseek-chat` 与 `deepseek-reasoner`），统一赋能智能体助手、社区 AI 需求简报、管理端「行业前沿」AI 行业快报生成（`/api/news/ai-brief`）与单篇速读摘要提炼（`/api/news/ai-summarize`）；未填 Key 时自动优雅降级。
- **认证与权限体系**：RSA-OAEP 密码传输加密（`/api/auth/pubkey`）、scrypt 随机盐密码哈希、HttpOnly 数据库会话、细粒度 RBAC 权限矩阵、自定义角色、成员特例覆盖、动态侧边栏导航配置、乐观锁冲突检测、登录日志与操作审计日志。
- **成员与硬件资产**：成员全生命周期管理、成员目录、成员个人主页与收藏、硬件模块录入/照片上传/维修/报废、借用审批→发放→归还申请→验收完整状态机、请假审批与销假。
- **任务、比赛与技能关卡**：任务看板/批量派发/成果提交/验收评分/附件上传、比赛日历/统计/参赛意向、技能关卡连线图/全局与单关示例视频/作品提交审核/首通星级与经验等级成长档案。
- **招新考核系统**：招新批次管理（定时开放/截止/结束/历史归档）、自助报名与往期重报、领板确认/48小时倒计时/延期/定档转正、考核排行榜。
- **打卡与实验室大厅（实时推送）**：动态轮换签到码 + 原生 SVG 二维码（支持手机扫码带 `?c=` 直达）、拍照打卡与签退、自定义实验室网格布局、入座/在岗状态/人物形象/气泡/大厅聊天，并通过内置 **SSE 推送服务**（`/api/push/ticket` + `/events`）实时同步给所有在线成员。
- **实验室社区与需求板**：富文本 Markdown + Mermaid 流程图本地沙箱渲染、5MB 分片上传大文件、图文混排与宽度缩放、嵌套评论回复、点赞/转发/关注、多收藏夹管理、举报与社区禁言管理、需求收集板与 AI 需求简报。
- **通知、提醒、助手与集成**：统一未读红点与待审核队列、公告管理、平台更新公告（支持定时发布与已读统计）、登录强提醒与回执统计、全局搜索（`Ctrl/⌘ + K`）、积分规则与排行趋势、OpenAI/DeepSeek 兼容智能体助手（未配置 Key 时自动回退内置数据规则助手）、原生 SMTP 邮件通知（SSL/STARTTLS）、只读 API 令牌与 `/api/openapi/{assets,loans,tasks}`、全模块 CSV 导出。

## 目录结构

```text
server.mjs                HTTP/SSE 主服务入口（静态文件、HTTP Range 视频流、私有/公开媒体鉴权）
server/
  config.mjs              环境变量与路径加载（内置 .env 读取）
  db.mjs                  node:sqlite 数据库初始化（50 张表 + 索引 + 默认系统配置）
  auth.mjs                RSA-OAEP 解密、scrypt 哈希、Cookie 会话、RBAC 与 Bearer 令牌
  push.mjs                SSE 实时推送中心（/api/push/ticket + /events）
  qr.mjs                  纯 JS ISO/IEC 18004 二维码 SVG 生成器与滚动签到码引擎
  markdown.mjs            防 XSS Markdown 渲染器（保留社区图宽标注与 Mermaid 代码块）
  mailer.mjs              零依赖原生 Node TLS/STARTTLS SMTP 客户端与规则触发器
  llm.mjs                 OpenAI/DeepSeek 兼容接口封装与本地规则助手降级
  workspace.mjs           完整 /api/workspace 快照、待办聚合、未读统计与等级计算
  routes/                 11 个业务路由模块（覆盖全部前端接口）
public/                   最新采集的官网与管理平台前端源码（含本地 Mermaid 沙箱与静态素材）
deploy/nginx.conf.example Nginx 反向代理参考配置
Dockerfile                Node 24 精简镜像构建文件
docker-compose.yml        持久化挂载 ./storage 的编排文件
tests/e2e-full.mjs        全栈端到端自动化验收脚本（独立临时目录，不污染线上数据）
```

## 自动化测试

运行完整全栈自动化测试（自动拉起临时隔离实例 + Playwright 驱动本机 Chrome 验证全部页面、API、SSE 实时推送、文件上传及重启持久化）：

```sh
npm ci
npm test
```

测试报告输出至 `test-results/e2e-full.json`，页面截图输出至 `test-results/*.png`。

## 来源与说明

前端公开文件采集及 REA 静态分析元数据见 [docs/PROVENANCE.md](docs/PROVENANCE.md) 与 [docs/source-manifest.json](docs/source-manifest.json)。原站品牌标识及公开展示素材保持原有权属，建议部署上线前在「主页管理」中替换为你的服务器照片与实验室文案。
