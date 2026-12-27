# 来源与复现边界

本项目前端完整同步自 `https://wuyuan.me/` 公开下发的静态 HTML/CSS/JavaScript 与官网公开媒体，并结合 REA 静态分析完全独立重建了全栈 Node.js + SQLite 后端。

## REA 静态分析证据

- 最新前端源码全量静态分析（44 个 JS 模块）：`ev_f3c56c64af1c65d066226ee3c8d9f97a9297f13c3037f9ac1a375e19a3b4dc39`（REA `6.5.0`，`analyze-javascript-application`）
- 历史参考观察证据（2026-10-18）：
  - 首页观察：`ev_2b913b666ea5f63bb18279e8cb05bf20d35ca8c0bb4696b69fa9d0a6b01fa454`
  - 登录页观察：`ev_3fbc98003644e845788a327167baca087b8065665009cb9498eb2d935b626657`
  - 注册页观察：`ev_008d5ffd4a4d0e333f7e5902abc9e526ba4c3ee8995c8b1f7a10e252e39256d1`

81 个公开源码文件（HTML/CSS/JS 及本地 Mermaid 渲染沙箱）的 URL 与 SHA-256 见 [source-manifest.json](source-manifest.json)；44 个官网公开媒体/文档清单见根目录 [assets-manifest.json](../assets-manifest.json)。

## 代码变更与实现边界

- **前端极小修复**：
  - 保持公开前端源码以原生 `CONFIG.mode = 'api'` 模式直接对接真实后端，移除早期 `local-adapter.js` 浏览器本地模拟层。
  - 修复 `public/src/app.js` 中 `submit` 事件监听读取 `e.target.id` 被表单 `<input name="id">` 遮蔽的问题（改为 `e.target.getAttribute('id')`）。
- **独立全栈后端重建**：
  - `server.mjs` 与 `server/` 下全部代码均为基于公开前端契约独立编写的 Node.js + SQLite 实现，未获取、未访问、未宣称恢复原站服务端源代码或任何内部业务数据库数据。
  - 所有操作均仅基于公开静态页面与资源，未对原站进行注册、登录探测或数据修改。
