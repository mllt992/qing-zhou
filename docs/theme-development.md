# 轻舟前端主题包开发指南

轻舟（QingZhou）内置 React 工作台，同时支持管理员通过「系统管理 → 外观主题」在线安装官方主题或离线上传 `.zip` 主题包，实现多套前端共存、管理员个人 Cookie 试用、全站切换、一键回滚与 `/_qz/recovery` 独立恢复。`vue` 与 `builtin-vue` 是选择这套内嵌前端的保留标识。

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
| `version` | 是 | 匹配 `^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$`，不可含 `..`；同 `id@version` 仅允许同摘要幂等重装，修改内容请升级版本号。删除后再导入不同内容也会被拒绝；相同摘要可以重新导入 |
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
       verified: false,       // 是否通过官方目录签名校验
       trialExp: 1735689600,  // 试用 Cookie 到期的 Unix 秒；非试用时省略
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
- `POST /api/admin/themes/rollback` — 回滚到上一个主题或内嵌 React 工作台
- `DELETE /api/admin/themes/{id}/{version}` — 删除未启用且非回滚目标的已安装版本

### 信任与二次确认

主题包是第三方代码，运行在管理员浏览器中，并与面板同源。它能读取 `localStorage['qz_token']`、携带登录 Cookie 调用全部 `/api/admin/*`。只发布和安装你信任的包。

- 离线上传，以及未通过官方目录签名校验的目录（含 `QZ_THEME_CATALOG_URL`），在试用和设为全站默认时，请求体必须带 `"confirm": true`。没有该字段时服务端直接拒绝。
- 已验证（官方地址 + `catalog.json.sig` 校验通过）的主题不需要这个字段。

### 试用条与应急入口（外部主题必须实现）

当 `window.__QZ_THEME__?.trial === true` 时，主题必须在页面顶部展示醒目的试用条，并提供：

1. **退出试用**：`DELETE /api/admin/themes/trial`（Cookie `qz_theme_trial` 会被清掉），然后整页刷新。
2. **设为全站默认**：`POST /api/admin/themes/activate`，body 为 `{ "id", "version", "confirm": true }`。`confirm` 在 `window.__QZ_THEME__.verified === false` 时必填；已签名主题可以不带。
3. **应急恢复**：链接到 `window.__QZ_THEME__.recoveryUrl`（固定为 `/_qz/recovery`）。
4. **试用到期**：`trialExp` 是 Unix 秒。在该时刻之后数秒整页刷新，服务端会丢掉过期 Cookie 并恢复默认前端。到期后不要继续显示「约 1 分钟后自动恢复」。

内嵌 React 在「试用的主题文件缺失」或 `QZ_THEME=builtin` 且浏览器仍带着试用 Cookie 时，会把同一份 `window.__QZ_THEME__` 注入自己的 HTML，因此自带同样的试用条，并按 `trialExp` 自动刷新。外部主题替换了整页，必须自己实现上述行为，否则管理员只能靠 `/_qz/recovery` 或服务器上的 `QZ_THEME=builtin` / `qingzhou theme reset` 退出。`qingzhou theme reset` 会清空回滚目标，正在运行的面板下一次请求即回到内嵌 React，不必为此再重启。

试用 Cookie 绑定开启试用时的管理员会话。退出登录后 Cookie 会被清除，旧 Cookie 即使被重放也不会再生效。

### 内置工作台路由

内置前端使用 Hash 路由。下面与 `frontend/src/App.tsx` 一致；同一页面的多个路径都要能打开。

- **公开页面**：`/`（访客首页）、`/#/oauth2/callback`
- **用户工作台**：`/#/dashboard`、`/#/sub`、`/#/routing`、`/#/shop`、`/#/orders`、`/#/points`、`/#/notices`、`/#/tickets`、`/#/help`、`/#/account`
- **管理工作台**：`/#/admin`、`/#/admin/users`、`/#/admin/user-groups`、`/#/admin/packages`、`/#/admin/codes`、`/#/admin/point-codes`、`/#/admin/reg-codes`、`/#/admin/orders`、`/#/admin/refunds`、`/#/admin/routing`、`/#/admin/servers`、`/#/admin/monitor`、`/#/admin/monitor/:id`、`/#/admin/singbox`、`/#/admin/nodes`、`/#/admin/certs`、`/#/admin/setup`、`/#/admin/content`、`/#/admin/announcements`、`/#/admin/manual-notifications`、`/#/admin/tickets`、`/#/admin/help`、`/#/admin/settings`、`/#/admin/api-tokens`、`/#/admin/upstreams`、`/#/admin/update`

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
4. 切换全站默认后，确认旧页面标签页仍可正常懒加载，且可通过后台回滚与 `/_qz/recovery` 恢复至内嵌 React；
5. 向 `themes/catalog.json` 提交 PR，填写稳定的 Release `downloadUrl` 与精确 `sha256` 摘要。不要在 PR 里提交新的 `themes/catalog.json.sig`：私钥只在 CI 的 `RELEASE_SIGNING_KEY` 里，合并到 `main` 后会自动签名。

---

## 5. 内容安全策略

外部主题的入口 HTML 和 `/_qz/themes/...` 资源响应带有：

```text
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
```

`connect-src 'self'` 允许主题调用同源 `/api`。不要依赖外部 CDN、远程字体或第三方统计脚本，这些请求会被浏览器拦住。`frame-ancestors 'none'` 禁止别的网站把主题嵌进 iframe。

这不能阻止主题读取 `localStorage['qz_token']` 后用顶层导航把令牌带到别的网站。登录令牌目前同时放在 HttpOnly Cookie 和 `localStorage` 里，后者是给现有前端和 `apiContract: 1` 用的。把令牌完全移出 JavaScript 是后续独立改动，不在本约定内。

## 6. 目录签名

官方目录的可信来源不是「SHA-256 写在 JSON 里」（那份 JSON 与下载地址来自同一处，攻击者可以一起改），而是 ed25519 公钥，外加仓库里的脱离签名 `themes/catalog.json.sig`。

公钥是公开的，源码里 `themes.CatalogPublicKey` 的默认值就是它（与 v0.3.0 起的发行公钥相同：`6aZJh1fIBSQKxBiCOFIyTRn/9yVvWOuKXZ88o6KLzWs=`）。因此 fork 的 PR 和普通 `go build` 都能核对签名，不需要 Actions secret。`RELEASE_PUBLIC_KEY` 只覆盖升级包公钥 `updater.ReleasePublicKey`，不再覆盖目录公钥。fork 要接管主题目录时，另设 `THEME_CATALOG_PUBLIC_KEY`，并用同一把私钥重签 `themes/catalog.json`；发行构建会用这把公钥核对已提交的 `.sig`，对不上就失败。不要轮换官方密钥：已经装好的面板信任现在这把公钥。

在线更新用的是另一个变量 `updater.ReleasePublicKey`。它在源码里保持为空，只有 `release.yml` 在 secret 存在时注入。升级校验一旦有公钥就是失败即拒绝；目录校验没有公钥或没有 `.sig` 时只是「未验证」。把同一把公钥做成升级校验的默认值会让未签名的源码构建、Docker 镜像和未配置 secret 的 fork 无法安装升级包，所以没有那样做。

签名由 CI 自动完成，用的是现有的 `RELEASE_SIGNING_KEY`（和发版同一把私钥，只放在 GitHub secret 里）：

- 推到 `main` 且改了 `themes/catalog.json` 时，`.github/workflows/sign-catalog.yml` 会签名、用公钥核对，并在 `themes/catalog.json.sig` 有变化时以 `github-actions[bot]` 提交回 `main`。
- 只改 `.sig` 的提交不会再次触发该工作流，避免循环。
- 仓库里第一次出现这个工作流时，合并提交本身不改 `themes/catalog.json`，需要在 Actions 里对 `main` 手动运行一次 **Sign catalog**。之后改目录会自动签名。
- secret 不存在时工作流会跳过并写明原因，不会打印密钥，也不会生成新密钥。

贡献者没有私钥。改 `themes/catalog.json` 的 PR **不要**附带新的 `.sig`。CI（`TestCommittedCatalogSignature`）的约定：

| 情况 | 结果 |
| --- | --- |
| 没有 `.sig`，这次改动也没动它 | 通过 |
| 签名能对上当前 JSON | 通过 |
| PR 改了 `themes/catalog.json.sig`，但和 JSON 对不上（包括同时改了目录又提交了错误签名，或删掉 `.sig`） | 失败 |
| PR 没改 `.sig`（只改了目录，或 main 上签名还没补上） | 警告后通过，合并后由上面的工作流补签 |
| 推到 `main`，且这次改了目录，或这次没改 `.sig` | 警告后通过。这是补签落地前的窗口；secret 缺失时后续提交也不会一直红 |
| 推到 `main`，且只改了 `.sig` 但校验失败 | 失败 |

手工签名是可选替代，私钥不要入库、不要写进日志：

```bash
QZ_SIGNING_KEY=<base64 私钥> bash scripts/sign-catalog.sh
# 等价于
QZ_SIGNING_KEY=<base64 私钥> go run ./tools/sign themes/catalog.json
```

签名覆盖 `themes/catalog.json` 的原始字节。未签名、签名错误，或通过 `QZ_THEME_CATALOG_URL` 指向别处的目录，都可以显示和下载，但安装结果一律是「未验证来源」，试用和启用需要 `confirm: true`。官方地址上的签名如果存在但校验失败，面板会丢弃该目录并回退内置目录。

官方地址的比较忽略大小写（仅协议和主机）、路径末尾的 `/`、默认端口 `:443`，以及查询字符串和片段。路径本身区分大小写。这样 `HTTPS://Raw.GitHubusercontent.com/.../catalog.json/?cache=1` 仍是官方目录，换成别的主机则不是。

拉取目录和主题包时会使用环境变量 `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY`。直连仍然拒绝回环、私网、链路本地和 CGNAT 地址；若目标应走代理，则连接你配置的代理地址（包括本机或局域网代理），方便在需要代理才能访问 GitHub 的网络里安装主题。

源码构建和 Docker 镜像使用上面的默认目录公钥，官方目录在 `.sig` 有效时算已验证。把 `CatalogPublicKey` 用 `-X` 设成空字符串后，任何目录都不会被当成已验证。已经在用内嵌 React、没有安装主题的实例不受影响。

## 7. 应急恢复 (`/_qz/recovery`)

即使某个第三方主题出现白屏、JS 崩溃或缺少主题管理入口，管理员始终可以直接在浏览器访问：

```text
https://你的面板域名/_qz/recovery
```

该页面由 Go 服务端直接渲染，零外部资源依赖；输入管理员账号密码即可一键「退出当前浏览器试用」「回滚到上一版本主题」，或点「恢复全站为内置默认（Vue 3）」回到编进二进制的 React 工作台。

只使用 OIDC、数据库里密码为 `!oauth2` 的管理员没有本地密码，这个页面无法验证身份。此时在服务器上：

```bash
# 立刻强制内嵌 React（同时忽略 QZ_WEB_DIR），重启后生效
# 在 qingzhou.env 中加入：
QZ_THEME=builtin

# 或者清除已保存的全站主题（不需要管理员密码）
qingzhou theme reset
```

确认面板恢复后可以去掉 `QZ_THEME`，再重启。

## 8. 分流规则契约（草稿）

`apiContract` 仍是 `1`。主题用公开接口 `GET /api/config` 的 `capabilities.routing_rules` 判断要不要画分流界面：缺字段或 `0` 时不显示入口，也不要请求下面的接口。当前面板在这个能力为 `1` 时提供管理员规则库、订阅叠加，以及登录后的用户接口。

成功响应仍是 `{"code":0,"msg":"","data":…}`。失败是 `{"code":<HTTP 状态>,"msg":"中文说明","data":null}`。校验失败时 `data.issues` 会带行号。变更请求带上一次响应里的 `version`，不一致返回 409，文案是「规则已被修改，请刷新后重试」。

```
GET /api/config
  data.capabilities.routing_rules = 1
```

用户（需登录）：

```
GET    /api/user/routing
PUT    /api/user/routing/policies/{id}/pref    { "enabled": true, "version": 17 }
POST   /api/user/routing/rules                 { "name", "action", "text", "version" }
PUT    /api/user/routing/rules/{id}            { "name", "action", "enabled", "text", "version" }
DELETE /api/user/routing/rules/{id}?version=
POST   /api/user/routing/rules/reorder         { "ids": [31, 32], "version": 18 }
POST   /api/user/routing/parse                 { "text", "format"? }
GET    /api/user/routing/rule-sets/{id}/entries?offset=&limit=&q=
GET    /api/user/routing/effective?profile=cn-direct|proxy-all|legacy
```

`GET /api/user/routing` 的 `data` 含 `version`、`enabled`（总开关）、`permissions`（`user_rules` / `user_import` / `user_url_import`）、`limits`、`usage`、`has_ai_nodes`、`applies_to`（`cn-direct` 与 `legacy`）、`admin_rules`、`my_rules`。`admin_rules[].control` 为 `locked` 或 `optional`。锁定规则不能通过 `pref` 修改，服务端返回「管理员设定，不能修改」。`permissions.user_rules` 为 false 时，已有自建规则仍会返回，但暂停生效，增删改和排序会被拒绝。

`profile=proxy-all` 的生效清单 `applies` 为 false，`items` 为空，说明全部代理不应用任何规则。base64 订阅本身不携带规则。

导入预览与确认：

```
POST /api/user/routing/rules/import?dry_run=1
POST /api/admin/routing/rule-sets/import?dry_run=1
POST /api/user/routing/rules/import-url
POST /api/admin/routing/rule-sets/import-url
```

`dry_run` 返回 `preview_id`（10 分钟内有效，每人最多保留 3 份）。确认时再提交 `{ "preview_id", "name", "action", "version" }`，不要把文件传第二次。过期返回 410，「预览已过期，请重新导入」。URL 导入只接受 http/https，内网地址返回「该地址指向内部网络，不允许导入」，HTML 页面返回「内容看起来是网页，不是规则文件」。用户 URL 导入默认关闭，并按每小时次数限制。

大规则集不写进订阅正文。客户端改为下载：

```
GET /sub/{token}/rules/{set_id}.json|yaml|srs|txt|list
```

只允许下载该用户当前生效叠加里的规则集，响应带 `ETag`。`.srs` 原样返回，Clash 与 Surge 会跳过并在配置里说明。

管理员预览：

```
POST /api/admin/routing/preview
{ "user_id": 3, "profile": "cn-direct", "format": "clash" }
```

返回生效清单和叠加片段，不含节点或凭据，并写入审计日志。`profile=proxy-all` 时清单说明全部代理不应用规则。

主题清单可以声明：

```json
{ "capabilities": { "routing_rules": 1 }, "requiresCapabilities": { "routing_rules": 1 } }
```

`capabilities` 表示主题自己做了分流页。没声明时，面板在主题首页注入「分流规则」入口，指向 `/_qz/routing`（用户）和 `/_qz/admin/routing`（管理员）。这两页由面板直接返回，不依赖主题，功能与内置页面相同。`requiresCapabilities` 超过面板能力时，安装和激活会被拒绝。

直连且匹配 `geosite`/`geoip` 为 `cn` 的叠加规则，会在旧链接上补上与智能分流相同的国内 DNS。链接本身已是智能分流时不重复添加。全部代理不调整 DNS，也不应用规则。

### 分流策略适用范围

`GET /api/admin/routing/policies` 返回 `audience_options` 中可选的用户组和套餐。创建策略、启用预设及确认导入可带 `audience`，例如 `{"kind":"user_group","id":7}` 或 `{"kind":"package","id":12}`。省略时新策略适用于全体用户。编辑时省略字段保留原范围，显式传入 `{"kind":"all","id":0}` 可切回全体用户。服务端根据 ID 查询名称和校验目标。

用户端策略列表、预览和命中测试的管理员策略包含 `audience`。界面可展示 `name` 和 `id`，以用户当前可见的服务端结果为准。

### 管理端注册码查询

`GET /api/admin/reg-codes` 返回 `data.items` 和筛选后的 `data.total`，按 ID 降序分页。旧主题需要把直接读取 `data` 数组的代码改为读取 `data.items`。查询参数 `page` 从 1 开始，`page_size` 默认为 20，范围为 1 至 100。`status` 支持 `all`、`available`、`exhausted` 和 `disabled`。`q` 按码、备注、核销用户或邮箱快照搜索，一条码只返回一次。

列表含授权组 ID，不含核销明细。按需调用 `GET /api/admin/reg-codes/{id}/uses`，使用相同的分页参数和返回结构。批次导出及停用仍按完整批次 ID 操作。MCP 的 `manage_reg_codes` 列表保留原有的 `reg_codes` 数组与明细。
