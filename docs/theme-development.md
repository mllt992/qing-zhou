# 轻舟前端主题包开发指南

轻舟（QingZhou）内置稳定的 Vue 3 默认前端，同时支持管理员通过「系统设置 → 外观主题」在线安装官方主题或离线上传 `.zip` 主题包，实现多套前端共存、管理员个人 Cookie 试用、全站切换、一键回滚与 `/_qz/recovery` 独立恢复。

本文面向希望为轻舟制作自定义主题包（如 React / Vue / Svelte / Solid 等任意静态 SPA）的开发者。

---

## 1. 主题包目录结构与 `theme.json`

主题包是一个标准 `.zip` 压缩包（允许根目录直接平铺文件，也允许包一层单根目录）。最小结构如下：

```text
my-theme-1.0.0.zip
├── theme.json            # 必填：主题清单
├── index.html            # 必填：入口 HTML（与 theme.json 的 entry 一致）
├── preview.png           # 可选：主题预览图（16:10 推荐）
├── qingzhou-mark.svg     # 可选：默认品牌图标
└── assets/
    ├── index-xxxx.js
    └── index-xxxx.css
```

### `theme.json` 字段规范

```json
{
  "manifestVersion": 1,
  "id": "official-react",
  "name": "轻舟 React (HeroUI)",
  "version": "1.0.0",
  "author": "Your Name",
  "description": "现代 Bento 风格全量主题，支持日夜模式与自定义主色。",
  "apiContract": 1,
  "entry": "index.html",
  "pages": ["public", "user", "admin"],
  "preview": "preview.png",
  "minQingzhou": "v0.3.2"
}
```

| 字段 | 必填 | 约束 |
|---|---|---|
| `manifestVersion` | 是 | 固定为 `1` |
| `id` | 是 | 匹配 `^[a-z0-9][a-z0-9-]{0,63}$`，不可使用保留 ID（`builtin`、`builtin-vue`、`default`、`vue`、`recovery`） |
| `version` | 是 | 匹配 `^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$`，不可含 `..`；同 `id@version` 仅允许同摘要幂等重装，修改内容请升级版本号 |
| `name` | 是 | 非空，最多 64 字符 |
| `author` | 否 | 缺省为 `未知作者` |
| `description` | 否 | 主题简介 |
| `apiContract` | 是 | 固定为 `1`（与当前轻舟后端 API 契约匹配） |
| `entry` | 否 | 默认 `index.html`，必须是相对 POSIX 路径且以 `.html` 结尾 |
| `pages` | 是 | 首版要求全站覆盖，必须同时包含 `["public", "user", "admin"]` |
| `preview` | 否 | 包内预览图相对路径 |
| `minQingzhou` | 否 | 建议的最低轻舟版本说明 |

### 安全与体积上限（Go 服务端强校验）

- ZIP 压缩包上限：**32 MiB**
- 解压总大小上限：**50 MiB**
- 单文件上限：**20 MiB**
- 文件总数上限：**512**
- 严禁符号链接（symlink）、绝对路径、`..` 路径穿越（ZipSlip）以及保留文件 `.qz-meta.json`

---

## 2. 静态资源路径与版本隔离（最关键）

轻舟后端会将每个已安装主题版本挂载到**独立且不可变的版本化命名空间**：

```text
/_qz/themes/<id>/<version>/
```

- 入口 HTML（如 `/`）始终以 `Cache-Control: no-store` 与 `Vary: Cookie` 返回；
- 服务端会自动向入口 HTML `<head>` 注入：
  1. `<base href="/_qz/themes/<id>/<version>/">`
  2. `window.__QZ_THEME__` 运行时上下文对象：
     ```js
     window.__QZ_THEME__ = {
       id: "official-react",
       version: "1.0.0",
       name: "轻舟 React (HeroUI)",
       trial: true,           // 当前请求是否处于管理员试用态
       recoveryUrl: "/_qz/recovery",
       assetBase: "/_qz/themes/official-react/1.0.0/"
     }
     ```
- `assets/` 下的哈希资源会以 `Cache-Control: public, max-age=31536000, immutable` 返回；即使管理员切换了默认主题，已打开的旧页面仍能继续按旧版本号懒加载剩余 JS chunk，不会出现 chunk 404 或白屏。

### Vite 构建配置要求

务必在 `vite.config.ts` 中配置相对路径 `base: './'`：

```ts
export default defineConfig({
  base: './',
  // ...
})
```

同时，代码中引用的 `public/` 静态资源请使用相对路径（如 `./qingzhou-mark.svg`），不要硬编码根路径 `/assets/...` 或 `/qingzhou-mark.svg`。

---

## 3. 路由与 API 契约 (`apiContract: 1`)

### 路由模式

- 必须使用 **Hash 路由**（如 `HashRouter` / `createWebHashHistory`），确保任意前端路由刷新都落回后端 `/` 入口，且与 `/api/*`、`/sub/*`、`/_qz/*` 零冲突。
- OAuth2 流程通过 `POST /api/auth/oauth2/start` 发起，后端处理回调并下发 `HttpOnly` 会话 Cookie 后重定向至 `/#/oauth2/callback`，前端在该页面清理旧本地令牌并调用 `GET /api/auth/me`（`credentials: 'include'`）恢复登录态。

### 认证与接口约定

- 公开配置：`GET /api/config`
- 登录/注册/当前用户：`/api/auth/*`、`GET /api/auth/me`、`POST /api/auth/logout`
- 鉴权请求头：`Authorization: Bearer <token>`（令牌存放在 `localStorage['qz_token']`）
- 响应格式：标准接口返回 `{ code: 0, data: ..., msg: "..." }`（部分端点直接返回原始 JSON，请兼容）

### 主题管理与试用接口

新主题应包含「外观主题」设置入口与试用提示条，让管理员切换后仍可在新主题内继续管理主题：

- `GET /api/admin/themes` — 获取当前默认主题、回滚目标、试用状态与已安装列表
- `GET /api/admin/themes/catalog` — 获取官方主题目录（离线自动回退内置目录）
- `POST /api/admin/themes/upload` — `multipart/form-data` 上传 `file` 字段 `.zip`
- `POST /api/admin/themes/install` — 异步下载官方目录指定 `{ id, version }`
- `GET /api/admin/themes/install-status` — 轮询下载安装状态
- `POST /api/admin/themes/trial` / `DELETE /api/admin/themes/trial` — 开启或退出管理员个人试用 Cookie（2 小时有效，仅影响当前浏览器）
- `POST /api/admin/themes/activate` — 设为全站默认主题
- `POST /api/admin/themes/rollback` — 回滚到上一个主题或内置默认 Vue 主题
- `DELETE /api/admin/themes/{id}/{version}` — 删除未启用且非回滚目标的已安装版本

当 `window.__QZ_THEME__?.trial === true` 时，建议在页面顶部展示醒目的试用条，提供「退出试用」「设为全站默认」与「应急恢复 (`/_qz/recovery`)」按钮。

### 全量 31 个路由清单

- **公开页面**：`/`（探针监控首页）、`/#/oauth2/callback`
- **用户控制台**：`/#/dashboard`、`/#/sub`、`/#/shop`、`/#/orders`、`/#/points`、`/#/notices`、`/#/help`、`/#/account`
- **管理后台**：`/#/admin`、`/#/admin/monitor`、`/#/admin/monitor/:id`、`/#/admin/servers`、`/#/admin/nodes`、`/#/admin/singbox`、`/#/admin/setup`、`/#/admin/certs`、`/#/admin/users`、`/#/admin/user-groups`、`/#/admin/reg-codes`、`/#/admin/packages`、`/#/admin/orders`、`/#/admin/point-codes`、`/#/admin/announcements`、`/#/admin/manual-notifications`、`/#/admin/help`、`/#/admin/settings`、`/#/admin/update`、`/#/admin/api-tokens`、`/#/admin/upstreams`

---

## 4. 打包、校验与本地联调

仓库内置零依赖的 Node.js 打包与校验工具（需 Node 18+）：

```bash
# 1. 构建你的主题前端（确保 vite.config.ts 设置了 base: './'）
npm run build

# 2. 打包为标准主题 ZIP 并生成 SHA-256
node scripts/pack-theme.mjs \
  --dist ../your-theme/dist \
  --manifest ./theme.json \
  --out ./dist/my-theme-1.0.0.zip

# 3. 严格校验（模拟服务端全部安全与资源路径检查）
node scripts/verify-theme.mjs ./dist/my-theme-1.0.0.zip --strict
```

### 发布到官方目录的验收清单

1. `node scripts/verify-theme.mjs <zip> --strict` 零错误、零警告通过；
2. 在轻舟后台上传该 ZIP 并开启「仅我试用」，验证访客/无痕窗口仍显示原主题；
3. 核验公开页、登录/OAuth2、用户订阅与管理后台核心页面无控制台报错、无资源 404；
4. 切换全站默认后，确认旧页面标签页仍可正常懒加载，且可通过后台回滚与 `/_qz/recovery` 恢复至内置 Vue 主题；
5. 向 `themes/catalog.json` 提交 PR，填写稳定的 Release `downloadUrl` 与精确 `sha256` 摘要。

---

## 5. 应急恢复 (`/_qz/recovery`)

即使某个第三方主题出现白屏、JS 崩溃或缺少主题管理入口，管理员始终可以直接在浏览器访问：

```text
https://你的面板域名/_qz/recovery
```

该页面由 Go 服务端直接渲染，零外部资源依赖；输入管理员账号密码即可一键「退出试用」「回滚上一版本」或「恢复默认内置 Vue 主题」。
