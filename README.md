# Goldbach 我的成果 · 浏览器扩展

把「我的证明成果」页面做成 Chrome / Edge（Manifest V3）扩展，直接内嵌进 goldbach.tech 站点的顶部导航（「科研成果」那排导航），点击 **我的成果** 即可在站点页面内切换查看，无需离开站点。

## 相关链接

- Goldbach 平台：<https://www.goldbach.tech/>
- 科研成果页（卡片风格来源）：<https://www.goldbach.tech/?view=papers&lang=zh>
- 官方 CLI：<https://github.com/Goldbach-Proofs/goldbach-proofs-cli>
- 证明仓库：<https://github.com/CGandGameEngineLearner/goldbach-proofs>
- 本扩展仓库：<https://github.com/ooseven-zh2013/Goldbach-MyProofs>

> 本扩展是面向 Goldbach 平台用户的第三方社区工具，并非官方出品；仅通过 goldbach.tech 的公开接口读取数据，不读取或保存任何 Cookie、令牌。

## 安装（加载已解压的扩展程序）

1. 打开 Chrome/Edge 的扩展管理页：`chrome://extensions`（Edge 为 `edge://extensions`）。
2. 打开右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择本文件夹 `Goldbach-MyProofs`。
4. 在地址栏右侧的扩展程序菜单里把「Goldbach 我的证明成果」固定到工具栏（可选）。点击工具栏图标会打开/切换到 goldbach.tech 的「我的成果」视图。

## 使用

- 打开 <https://www.goldbach.tech/>（或任意研究台页面），顶部导航会出现 **我的成果**。
- 首次进入会显示**手动登录**面板：输入提交证明所用的 GitHub 用户名（例如 `octocat`），点击「登录并查看」。用户名保存在本机 `chrome.storage.local`，之后自动加载。
- 右上角「账号」可更换用户名或退出；「刷新」重新拉取最新通过的记录。
- 也可以直接访问 <https://www.goldbach.tech/?view=my-proofs&lang=zh> 自动打开该视图（扩展的地址栏图标也指向这里）。

## 自动跟随站点

- **明暗主题**：完全使用站点自身的 CSS 变量（`--paper` / `--sheet` / `--ink` / `--foil` 等）与 Papers 样式，站点切换浅色/深色/跟随系统时，内嵌视图即时同步，无需单独开关。
- **站点登录状态**：每次打开/回到页面或刷新时请求站点自己的 `/api/frontend/account?lang=zh`（同源携带站点 cookie），在右上角显示「站点已登录 · 昵称」或「站点未登录」，并监听页头账号链接变化自动刷新。站点登录走知乎（`__Host-goldbach-zhihu`，HttpOnly，页面脚本和本地脚本都读不到，扩展也不读取它）；若站点账号接口返回了 GitHub 用户名字段（`handle` / `github_handle` 等）会自动采用，否则使用手动登录的 GitHub 用户名。
- **页面路由**：视图通过 `?view=my-proofs` 表示，点击其他站点导航会自动退出该视图；浏览器前进/后退同步。

## 数据来源

- `GET /api/v1/submissions?handle=<GitHub 用户名>&limit=1000` → 筛选 `state === "accepted"`（即已通过权威 Lean 核验）。
- `GET /api/v1/tasks/{task_id}` → 题面、要点、等级 `battle_rating.rarity`、模块、来源、Lean 冻结命题等。
- 均为 goldbach.tech 同源公开接口；题目详情缓存在 `chrome.storage.local`（`gbmp:tasks`），提交列表缓存 15 秒。

## 文件

- `manifest.json` — MV3 配置（content script + 工具栏图标 + service worker）
- `content.js` — 导航注入、内嵌视图、手动登录、数据拉取与渲染
- `content.css` — 站点 Papers 卡片样式副本 + 内嵌视图补充样式（自动适配明暗）
- `background.js` — 点击工具栏图标时聚焦/打开 goldbach.tech 的「我的成果」视图
- `icons/` — 16 / 32 / 48 / 128 图标
