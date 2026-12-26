# 轻舟 (QingZhou)

> 面向终端用户的**轻量级多用户代理订阅管理面板** —— 单文件部署，自管原生 sing-box，把「人 / 钱 / 节点 / 订阅 / 统计」一站式管起来。

![Go](https://img.shields.io/badge/Go-1.25-00ADD8?logo=go&logoColor=white)
![React](https://img.shields.io/badge/React-前端-61DAFB?logo=react&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-WAL-003B57?logo=sqlite&logoColor=white)
![Single Binary](https://img.shields.io/badge/deploy-single%20binary-success)
![Platform](https://img.shields.io/badge/platform-Linux%20amd64%20%7C%20arm64-lightgrey)

![轻舟面板 · QingZhou · 全新 React 工作台](docs/images/cover.png)

轻舟是一个**开箱即用的代理业务前台**：管理员在 **React 工作台**里管理节点、套餐和用户，普通用户注册后用积分自助购买流量包 / 订阅套餐，拿到一条**多端自适应**的订阅链接。真正承载流量的是 **sing-box**（作为独立进程运行），轻舟负责生成并下发它的配置、采集每用户流量、并把整套业务（注册登录、计费、订阅、统计、运营）包好。

**它适合谁**：想给一小群人（家庭 / 朋友 / 小团队）自建、自管代理订阅服务，又不想被臃肿面板和一堆依赖折腾的人。**一台 1H1G 的小机器**就能把面板和落地节点一起跑起来。

---

## ✨ 核心优势

- **🪶 单文件部署** —— 一个 Go 二进制内嵌了 React 前端和 SQLite 驱动，无需 Node 构建、无需 CGO、无需外部数据库。丢到服务器上配个 systemd 就能跑。
- **🔌 不依赖任何外部面板** —— 轻舟**自管原生 sing-box**：面板直接生成 `config.json`、下发、reload，并通过 sing-box 官方 `v2ray_api` 读回每用户流量。不套壳、不二次代理别的面板。
- **🎛️ 9 协议纯可视化** —— 下拉、开关、零手写 JSON 即可管理 TLS / Reality 和入站，覆盖 **vless / vmess / trojan / tuic / hysteria2 / shadowsocks / anytls / hysteria**，外加 **mixed（HTTP/SOCKS5 代理账号）**；含传输层（ws/grpc/httpupgrade）与 uTLS / ALPN / Mux / Brutal。
- **📜 证书中心** —— 面板内一键 **ACME 签发真实证书**（Let's Encrypt · Cloudflare DNS-01，只填一个 CF Token），或粘贴已有证书 / 一键自签；证书全局复用、被入站引用、**到期自动续期并推送到各落地机**。
- **🌉 第三方静态 IP 出口** —— 入站可指定一个购买来的 **SOCKS5 / HTTP 代理**作为出口，流量经它出网、出口 IP 即代理 IP；密码库内加密、失效则「fail-closed」不回落直连。
- **📱 订阅多端自适应** —— 订阅页可选分流模式（**默认规则 / 国内直连 / 全局代理**）和客户端格式。默认按 `User-Agent` 返回 **Clash / sing-box / Surge**（含官方 SFA/SFI/SFM/SFT），其余回退 base64。下发的策略组是 **「◎ 固定节点」**（记住手动选择）和 **「⚡ 故障转移」**（只在当前节点不可用时按顺序切换），并带上系统策略、个人规则和已上架的社区规则。用浏览器打开订阅链接会看到一张**可读的信息页**（剩余流量 / 到期 / 节点数，可复制）。
- **⚡ 面向网速/延迟的调优下发** —— **Brutal / Mux / TCP Fast Open / MPTCP、tuic 0-RTT、ws early-data** 从入站自动镜像到客户端出站——这些两端对称才生效的项，以前配了却在订阅里丢掉，现在端到端对齐（vless vision flow 时自动避让 mux）。
- **🔀 中转 / 落地链路（多级链式）** —— 入站可设「落地 / 中转」：选一个落地入站，本入站即变**线路机**，流量转发到**落地机**再出网（`客户端 → 线路机 → 落地机 → 互联网`）；支持**多级串联**（A→B→C→…）与末端接第三方代理出口；复用已有落地入站、自动派生并注入中转凭据，无需手工配隧道，**链路拓扑图**可视化。
- **🧾 多套餐独立计费（桶模型）** —— 一个用户可同时持有多个套餐，每个套餐是独立的「桶」（各自流量 / 到期 / 节点 / 计量身份）；某套餐到期只下线它名下的节点，互不影响。重复购买**同一套餐自动排队**（不再叠加：一次只跑一份，用完/到期后下一份自动顶上），退款按**剩余流量/时间比例**结算（详见[计费与退款业务说明](docs/计费与退款业务说明.md)）。
- **🌐 多落地服务器** —— 面板在中心机，通过 SSH 把配置下发到多台落地 sing-box，统一管理；主机密钥首连固定、之后逐字节校验，较大的配置文件经 stdin 写入，不出现在远端命令行里。
- **📐 逐用户中转计量（可选，默认关闭）** —— 中转链路上入口和落地各自实测每个用户的上下行，套餐只在业务入口扣一次；覆盖 VLESS / VMess / Trojan / TUIC / Hysteria / Hysteria2 / AnyTLS / SS2022（mixed 仅作入口）。启用前有预检，按「落地先接受、入口再切换」顺序下发，并核验节点**实际运行**的核心能力（详见[中转计量说明](docs/TRAFFIC_METERING.md)）。
- **🔑 OAuth2 / OIDC 登录** —— 可接入外部认证中心（授权码 + PKCE），已有账号在账户设置里用当前密码确认绑定，不按邮箱自动合并（详见[接入说明](docs/oauth2.md)）。
- **✉️ 业务邮件与运营工具** —— 到期 / 流量提醒、用户退订、业务邮件总开关（**默认关闭**，详见[业务邮件](docs/business-email.md)）；一次性**积分兑换码**（原子到账、防爆破，详见[积分兑换](docs/point-redemption.md)）；可选的**部署检查清单**引导首次配置（详见[部署清单](docs/admin-onboarding.md)）。
- **🔢 节点 sing-box 版本可见可升** —— 「服务器」页长期显示每台机器实际在跑的 sing-box 版本（数据来自面板本来就在做的能力探测，不额外连机器），低于面板要求的最低版本会标红 —— 那种情况下节点的 `sing-box check` 会失败、面板**停止向它下发任何配置**而表面看不出来；装成官方版（不含 `v2ray_api`）导致**流量统计不到**也会当场点破。对正在运行的默认托管内核，可**逐台升级**为面板指定的内核版本；首装仍用本文的安装脚本。升级先核对发布文件和现有配置，再切换并验活，失败时尝试恢复原内核。当前节点核心基于官方 sing-box **v1.14.11**（已包含 Vision 帧头与 WS/HTTPUpgrade 读缓冲修复），另含轻舟 Trojan 分段首包维护补丁，完整标识 `1.14.11+qz-trojan.b85be9da`。已安装的历史审定 1.14.2、`1.14.4+qz-trojan.b85be9da`、`1.14.5+qz-trojan.b85be9da`、`1.14.8+qz-trojan.b85be9da` 与 `1.14.10+qz-trojan.b85be9da` 标记仍然有效；面板升级不会自动替换节点核心。
- **📊 服务器监控** —— 内置探针，多机 CPU / 内存 / 磁盘 / 负载 / 流量实时采集，可用性热力图 + 每机趋势卡片；可按时间段回看单机**流量状态**（网卡进出、TCP 连接数、探针中断），访客首页可分别显示公开机器卡和网络时间线，登录后的工作台也可单独显示机器健康条。详见[首页监控指南](docs/homepage-monitor.md)。
- **机器更新** —— 在「服务器」选择 sing-box 内核或资源探针，一键升级当前组件的全部在线、已确认待升级机器，提交前可核对名单。主程序、探针、sing-box 各自判断版本；面板发布新版本不代表节点组件有新版本，也不会自动更新节点。
- **🔒 安全内建** —— 敏感配置（SMTP 密码 / Reality 私钥等）库内 **AES-256-GCM 加密**；登录 / 注册 / 找回按 IP 限流；JWT 绑 `jti` 支持会话吊销；生成的节点配置**默认阻断私网出口**（内网段 / `127.0.0.1` / 云元数据 `169.254.169.254`），用 IP 或域名访问都拦得住（先解析再判断，否则一个指向内网的 A 记录就能绕过），用户拿不到落地机的内网身份。
- **⏮️ 版本可回退** —— 「版本更新 → 在线更新」可**一键回滚到上一个版本**（使用本机保留的旧二进制，**不联网、不重新下载**），或指定安装历史版本。替换前自动创建带版本、revision 和校验信息的一致性数据库快照，失败则中止，最多保留 5 份。**二进制回滚不等于数据库降级**：页面提供对应快照下载和[恢复指引](docs/disaster-recovery.md)；新版本完全无法启动时，需由服务器管理员停服恢复配套数据库与二进制。
- **🎨 可选前端主题** —— 默认是编进二进制的 React 工作台。管理员可在「系统管理 → 外观主题」安装另一套前端（HTTPS 目录或离线 ZIP）、只在当前浏览器试用，再设为全站默认或回滚。主题包在浏览器里以管理员权限调用接口，只应安装信任来源。白屏时打开 `/_qz/recovery`，或在服务器上设 `QZ_THEME=builtin` / 执行 `qingzhou theme reset`。详见下文「外观主题」。
- **💾 在线备份** —— 面板一键导出整库一致性快照（`VACUUM INTO`，单文件、无 `-wal` 附件），也可在「系统管理 → 备份与恢复」配置定时上传到 S3 兼容存储（如 Cloudflare R2，详见[灾备说明](docs/disaster-recovery.md)）。WAL 模式下直接拷贝 `.db` 拿到的是残缺副本，这里由 SQLite 自己在读事务上生成，导出期间面板照常读写。整库快照不含主题包：灾备清单要带上数据库旁边的 `themes/`（或 `QZ_THEMES_DIR`），否则只恢复数据库时，`theme_active_state` 可能指向已经不在磁盘上的版本。
- **🚀 为小机器而生** —— WAL 模式 SQLite、纯 Go 无 CGO、内存占用低，1H1G 可同时跑面板 + 落地。
- **🤖 AI 一键部署与内置 Remote MCP 智能运维** —— 面板原生内置符合官方 Go MCP SDK 的 **Streamable HTTP `/mcp`** 端点（复用分级 `api_tokens` 鉴权、敏感字段严格脱敏、破坏性操作两段确认、全量审计日志），配合仓库自带的 **[AI 运维 Skill](skills/qingzhou/SKILL.md)**，新手可直接让 AI 完成从安装部署、签发 MCP 密钥到建节点、配套餐、查故障的全链路运维。

---

## 📸 界面预览

<table>
<tr>
<td width="50%"><img src="docs/images/overview.png" alt="运营工作台：在线用户、服务器状态、流量与积分" /></td>
<td width="50%"><img src="docs/images/singbox-topology.png" alt="入站配置的出口链路拓扑" /></td>
</tr>
<tr>
<td align="center"><b>运营工作台</b> · 在线用户、服务器、流量与积分收入</td>
<td align="center"><b>出口链路</b> · 客户端 → 入口 → 中转 / 落地 → 互联网</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/routing.png" alt="分流规则中的系统策略" /></td>
<td width="50%"><img src="docs/images/monitor.png" alt="网络监控与机器可用性" /></td>
</tr>
<tr>
<td align="center"><b>分流规则</b> · 系统策略；同页含规则集库与社区投稿审核</td>
<td align="center"><b>服务器监控</b> · 流量采样与机器可用性</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/machine-upgrade.png" alt="服务器与 sing-box、探针一键升级" /></td>
<td width="50%"><img src="docs/images/subscription.png" alt="用户订阅管理、分流模式与多套餐" /></td>
</tr>
<tr>
<td align="center"><b>服务器</b> · 查看内核版本，一键升级 sing-box 或探针</td>
<td align="center"><b>订阅管理</b> · 分流模式、客户端格式与多套餐额度</td>
</tr>
<tr>
<td colspan="2"><img src="docs/images/mcp-tokens.png" alt="系统管理中的 API 与 Remote MCP Token" /></td>
</tr>
<tr>
<td colspan="2" align="center"><b>系统管理</b> · API / Remote MCP Token 与近期调用记录</td>
</tr>
</table>

> 截图使用演示数据，域名、账号和用量都是示例。前端为单页应用，移动端自适应（侧栏转顶部、宽表横向滚动）。

---

## 🧩 功能一览

以当前发布 [v0.5.16](https://github.com/mllt992/qing-zhou/releases/tag/v0.5.16) 为准。入口、完整功能和边界见[逐页功能清单](docs/功能清单.md)。

| 谁使用 | 在哪里 | 可以做什么 |
| --- | --- | --- |
| 访客 | 站点首页 | 了解服务、注册或登录；管理员可控制哪些机器状态和网络趋势对外可见。 |
| 用户 | 总览、订阅管理 | 查看各套餐额度、到期和重置；选择默认规则、国内直连或全局代理，并按客户端复制或下载订阅。 |
| 用户 | 分流规则 | 维护个人规则，启停系统策略，从社区规则库添加已审核版本；可预览对当前订阅的生效结果。 |
| 用户 | 积分商城、订单、个人中心 | 兑换积分、购买套餐或流量包、查看订单和退款；管理设备以及通知偏好。 |
| 用户 | 通知、工单、帮助 | 查看公告和通知，提交并跟进工单，阅读帮助文档。 |
| 管理员 | 运营、用户、商品、订单 | 管理用户和分组、产品与权益、积分码与注册码；按维度核对流量和交易。 |
| 管理员 | 服务器、入站、证书与链路 | 管理 sing-box 入站、证书和出口链路，检查每台机器的同步状态；监控采样与可用性，并一键升级待更新的内核或探针。 |
| 管理员 | 系统、内容、API/MCP | 设站点规则和主题、备份、发公告与通知；按权限签发令牌，MCP 支持分流查询与预览。 |

开发和维护使用[重构验收清单](docs/功能回归清单.md)：重构不能静默删除旧功能，入口、字段、权限、保存与重开都要核对。 界面改动遵循[全站界面设计规范](docs/界面设计规范.md)。

## 🏗️ 架构

```
                          用户浏览器 / 代理客户端
                                   │  HTTPS
                          ┌────────▼─────────┐
                          │   Nginx / Caddy  │  443 + 证书
                          └────────┬─────────┘
                                   │  反向代理
                       ┌───────────▼────────────┐
                       │   轻舟面板 (单 Go 二进制) │   ← 内嵌 React 前端 + SQLite
                       │   业务 / 订阅 / 统计 / 管理 │
                       └───┬───────────────┬─────┘
              生成配置+SSH下发 │               │ v2ray_api gRPC 读流量
                       ┌───▼───┐        ┌───▼───┐
                       │sing-box│  ....  │sing-box│   ← 一台或多台落地
                       │ 落地#1 │        │ 落地#N │
                       └────────┘        └────────┘
```

- **面板与 sing-box 可同机**（最简单）**，也可分离**：面板在中心机，落地 sing-box 在多台机器，面板用 SSH 下发。
- 轻舟生成 sing-box 的 `config.json` → `sing-box check` 校验 → 原子替换 → reload；再按 `v2ray_api` 采集每用户上下行流量。
- **中转链路（可选）**：某个入站可指定「落地入站」，其流量经出站转发到另一台机器的落地入站再出网 —— `客户端 → 线路机入站 → 落地机入站 → 互联网`；可**多级串联**，末端还能接第三方代理出口，套餐只在入口侧扣量；开启逐用户中转计量后，入口与落地还会各自记录每用户的实测流量。

---

## 🚀 快速开始

### 环境要求

- **Go 1.25+**（仅编译时需要；用 release 二进制或 Docker 则不需要）
- 一台 **Linux amd64 / arm64** 服务器（落地节点用）；面板本身跨平台，但**在线更新与一键安装脚本仅支持 Linux**
- 可选：域名 + HTTPS 证书（生产强烈建议）、SMTP（邮箱验证 / 找回密码用）
- **节点 sing-box 请用面板发布的核心**（当前基于 v1.14.11，标识 `1.14.11+qz-trojan.b85be9da`，见下文「最小可用部署」），面板升级**不会**自动替换节点核心
- **客户端 sing-box ≥ 1.12**（仅当用户使用 sing-box 格式订阅时）。下发的 sing-box 模板用 1.12 引入的
  DNS 服务器写法（`{"type":"https","server":"1.1.1.1"}`），因为 **1.14 已移除旧的 `address` 写法**——
  继续用旧写法的订阅在 1.14 上不是告警而是直接加载失败。两种写法无法同时满足 1.11 和 1.14，因此底线定在 1.12。
  Clash / Surge / base64 订阅不受影响。管理员自定义的 sing-box 模板会在下发时自动改写成新写法，无需手工迁移。
  远程规则集同样按客户端版本分两份：1.12 / 1.13（以及读不出版本号的请求）继续用 `download_detour`；
  User-Agent 显示 ≥ 1.14 时改写为 `http_client`，这份文档在 1.14 到 1.16 上都能加载。详见[订阅使用指南](docs/订阅使用指南.md)。

### 〇、脚本一键安装 / 更新（Linux 裸机推荐）

自动识别架构（amd64/arm64）、下载 GitHub 最新 release、SHA-256 校验、交互式引导配置（监听地址 / 访问地址 / 管理员账号，密钥自动生成）、装好 systemd 并启动；**已安装则原地升级**（配置与数据库不动，二进制原子替换）：

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/mllt992/qing-zhou/main/install.sh)
```

> ⚠️ **升级前**请自行独立备份一份一致性数据库，并妥善保存原 `QZ_SECRET_KEY`。新版本带数据库迁移，旧二进制不能直接用新库回退；从 **v0.2.84 或更早**首次升级尤其要备份（旧更新器只备份二进制）。节点核心需在「服务器」里逐台重装。

常用选项：`--version vX.Y.Z` 装指定版本；`--force` 同版本强制重装；`--proxy https://mirror.ghproxy.com/` 国内下载加速；`--init-mcp` 安装启动后自动签发管理员 MCP 密钥并打印客户端配置 JSON。装完后升级可重跑脚本，或直接用面板内「在线更新」。

#### 🤖 AI 一键部署与智能运维（推荐新手）

不想手动翻找多个配置页面，可以把仓库内的 **[`skills/qingzhou/SKILL.md`](skills/qingzhou/SKILL.md)** 交给你的 AI 客户端（Claude Code / Antigravity / Cursor / OpenClaw 等）：

1. AI 按 Skill 自动完成面板与含 `with_v2ray_api` 的 sing-box 部署；
2. 在面板机运行 `/opt/qingzhou/qingzhou token create --name ai-ops --preset mcp-admin --json`（或安装时传 `--init-mcp`）签发 MCP 令牌；公开入口是 `https://<你的面板域名>/mcp`，明文令牌只放在受信客户端配置或密码管理器里，不粘贴到聊天、Issue 或日志；
3. 接入后即可直接用自然语言让 AI 执行一站式诊断（`diagnose_panel`）、一键建节点（`quick_setup_node`）、维护服务器/监控/流量、绑定 Telegram、管理套餐与用户。

> 也可随时登录后台 **「API / MCP Token」** 页面创建分级权限的 MCP 令牌（只读监控 / 日常运维 / 全量管理）、一键复制客户端 JSON 配置、查看全部 MCP 调用审计日志或随时吊销令牌。

安装时会问「面板打算怎么访问」：**直接用 IP:端口打开选 1**（监听 `0.0.0.0:8081`，默认项）；前面有 nginx/caddy 反代才选 2（监听 `127.0.0.1:8081`）。选错了不用重装，改配置重启即可：

```bash
sed -i 's|^QZ_LISTEN=.*|QZ_LISTEN=0.0.0.0:8081|' /opt/qingzhou/qingzhou.env && systemctl restart qingzhou
```

**卸载**（脚本安装时已把自己存了一份到 `/opt/qingzhou/install.sh`）：

```bash
bash /opt/qingzhou/install.sh uninstall
```

先停服务、删 systemd 与二进制，再单独确认是否连数据库和配置一起删（输 `yes` 才删 `/opt/qingzhou`）。老版本装的没有这份副本，直接 `bash <(curl -fsSL https://raw.githubusercontent.com/mllt992/qing-zhou/main/install.sh) uninstall`。

### 一、Docker 一键部署（最省事）

面板是中心机、SSH 管远程落地，容器不需要跑 sing-box；镜像内置两架构探针，支持 amd64/arm64。

```bash
git clone https://github.com/mllt992/qing-zhou.git && cd qing-zhou
# 新装：生成一次并保管 .env。已有 .env 时跳过此命令。
(umask 077; set -C; key=$(openssl rand -hex 32) && printf 'QZ_SECRET_KEY=%s\n' "$key" > .env)
# 在 docker-compose.yml 中设置 QZ_PUBLIC_BASE
docker compose up -d
docker compose logs -f qingzhou     # 首启打印随机管理员密码（未设 QZ_ADMIN_PASS 时）
```

已有部署的升级步骤见下方「升级说明」。新装若把 `QZ_SECRET_KEY` 留空，首次启动会在数据卷生成 `secret.key`。

或直接用镜像：`docker run -d -p 8081:8081 --env-file .env -v qingzhou-data:/data ghcr.io/mllt992/qing-zhou:latest`。不传 `QZ_SECRET_KEY` 时，密钥会写进该数据卷的 `secret.key`。镜像只含面板和探针，不含 sing-box。发布流程会同时更新版本标签与 `latest`，生产建议固定明确的版本标签（例如 `ghcr.io/mllt992/qing-zhou:v0.5.16`）。**Docker 用「拉新镜像 + 重建容器」升级**，不要用面板内「在线更新」。镜像不编入升级包公钥，源码里的主题目录公钥仍然有效。详见 [Wiki · Docker 部署](https://github.com/mllt992/qing-zhou/wiki/Docker-部署)。

### 升级说明

升级前请先做一份**一致性数据库备份**，并备份数据目录里的 `secret.key`（如果已经生成）。新版本带数据库迁移，旧二进制不能直接打开新库。

- **一直用 Compose 里的公开示例密钥、没有自己设过 `QZ_SECRET_KEY`**：不用改配置。拉新镜像后重启即可。程序发现示例密钥 `please-change-me-openssl-rand-hex-32`，或库里的密文仍是用它加密的，会在数据卷生成 `secret.key`（容器内 `/data/secret.key`，权限 0600），并在一个事务里用新密钥重新加密敏感字段；失败则整段回滚，不会留下半套新密文。日志里会有一条中文警告。请把 `secret.key` 和数据库一起备份。
- **在旧版 `docker-compose.yml` 里手写过自己的 `QZ_SECRET_KEY`**：这个值必须原样保留。可以继续写在 compose 的环境变量里，或原样抄到同目录 `.env` 的 `QZ_SECRET_KEY=`。环境变量里的独立密钥优先于自动生成的 `secret.key`。换成另一个值会解不开已有数据。
- **留空不会阻止启动**。当前 compose 写的是 `QZ_SECRET_KEY: "${QZ_SECRET_KEY:-}"`。没有 `.env`、也没有旧密钥时，首次启动自动生成 `secret.key` 并只记录一次日志。
- **从未设置过 `QZ_SECRET_KEY`（旧版用库内 `jwt_secret` 加密）**：不用做任何事。环境变量和 `secret.key` 都没有、且库里已有密文能用 `jwt_secret` 解开时，程序会生成 `secret.key`（权限 0600），在一个事务里用新密钥重新加密敏感字段并重算中转计量认证摘要，然后记下密钥指纹。失败则整段回滚，不会留下半套新密文。日志里会有一条中文提示。请把 `secret.key` 和数据库一起备份。
- **启动报「加密密钥与当前数据库不匹配」**：当前密钥解不开这套库（或与库里记下的密钥指纹不一致）。请从升级前的 `docker-compose.yml` 把原来的 `QZ_SECRET_KEY` 原样恢复后再启动。指纹不是密钥本身，不能拿它反推密钥。不要把密钥写进日志或工单。
- **外观主题不用为升级做任何事**。不安装主题时，所有人仍看到内嵌 React，配置和数据库都不用改。主题开关写在已有 `settings` 表的 `theme_active_state`，不单独建表，也只有真正切换主题时才写入。主题文件在第一次安装时才出现在数据库旁边的 `themes/`（Docker 为数据卷里的 `/data/themes`，沿用现有 `/data` 卷，不用新挂载）。这个目录不在 SQLite 快照里，升级或迁机时要和数据库一起拷贝，或写进[灾备清单](docs/disaster-recovery.md)。官方「在线更新」仍下载 `qingzhou-linux-amd64` / `qingzhou-linux-arm64` 及同名 `.sig`；`install.sh` 只核对 `SHA256SUMS.txt`，不读 `.sig`。

找回密码仍发给账号当前邮箱。升级时会把已有邮箱视为当时的找回地址并标为已验证，因此旧账号可以继续自助重置。之后新注册的账号：要求邮箱验证时，要点开验证邮件才能重置；关闭验证或用邀请码注册时，填写的邮箱在创建时就是找回地址。

通过当前发布工作流新构建的 GHCR 镜像会携带构建来源证明（provenance）与 SBOM，并标记
对应的源码 revision。可用 Buildx 查看镜像清单和证明；把示例版本换成实际安装的 tag：

```bash
docker buildx imagetools inspect ghcr.io/mllt992/qing-zhou:vX.Y.Z
docker buildx imagetools inspect ghcr.io/mllt992/qing-zhou:vX.Y.Z --format '{{json .Provenance}}'
docker buildx imagetools inspect ghcr.io/mllt992/qing-zhou:vX.Y.Z --format '{{json .SBOM}}'
```

### 二、本地开发运行

前端产物不入库（仓库里 `frontend/dist` 只有一个占位文件），所以**先构建一次前端**，否则面板是白页：

```bash
cd frontend && npm ci && npm run build && cd ..
QZ_LISTEN=127.0.0.1:8081 go run .
```

Windows PowerShell 可直接用 `./start.ps1`（已设好上述环境变量）。

改前端时有两种方式：

| 方式 | 做法 | 适用 |
| --- | --- | --- |
| **热更新**（推荐） | 另开终端 `cd frontend && npm run dev`，访问 <http://127.0.0.1:5173> | 改前端，vite 把 `/api`、`/sub` 代理到 8081 的后端 |
| **直读磁盘** | `npm run build` 后设 `QZ_WEB_DIR=frontend/dist` 启动 | 想在 8081 一个端口上看完整效果，改完重新 build 刷新即可，无需重编 Go |

> `npm run build` 与 CI/Release 使用同一入口：先执行严格类型检查，再打包。也可分别运行 `npm run typecheck` 和 `npm test`；后者包含逻辑回归与 React 组件交互测试。

浏览器访问 <http://127.0.0.1:8081>。**首次启动**会自动初始化数据库并创建管理员账号：

- 用户名默认 `mllt992`（可用 `QZ_ADMIN_USER` 指定）
- 未设 `QZ_ADMIN_PASS` 时，会**随机生成密码并打印到启动日志**（请到终端查看并首登后立即改密）

自助换绑需通过当前密码或已绑定认证中心重新认证，再点击新邮箱收到的验证链接。确认前仍由原已验证邮箱找回密码。升级后，以前签发的验证和找回链接需要重新申请。

### 三、编译生产二进制（单文件，内嵌前端）

```bash
cd frontend && npm run build && cd ..     # 前端产物会被编译进二进制，必须先构建
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 \
  go build -trimpath -ldflags "-s -w" -o qingzhou .
```

不设 `QZ_WEB_DIR` 时使用内嵌前端资源，**单文件即可部署**。注意 `frontend/dist` 是在 `go build` 时被内嵌的——改了前端只重编 Go 是没用的，要先 `vite build`。

自己编译出来的二进制不校验升级包签名（见下「发布签名」），无需配置私钥。主题目录公钥已经写在源码里，能核对官方 `themes/catalog.json.sig`。

### 四、最小可用部署（单机把面板 + 落地一起跑，手动版）

```bash
# 1) 在落地服务器上一键安装 sing-box（含 v2ray_api 的构建 + systemd + 内核调优）
#    脚本由面板托管，把域名换成你自己的面板地址（也可在「系统管理 → 访问地址」一键复制）：
curl -fsSL https://<你的面板域名>/install-singbox.sh | bash
#    ⚠️ 装的是本项目发布页的 sing-box —— 与上游同版本，但额外编入了 with_v2ray_api。
#    官方 release 不带这个插件，而面板正是靠它读每用户流量：装官方版的节点流量恒为 0、
#    配额永不生效，且界面上看不出异常。脚本下载失败时会回退官方版并明确告警。

# 2) 放置二进制并写配置
install -Dm755 qingzhou /opt/qingzhou/qingzhou
cat >/opt/qingzhou/qingzhou.env <<'EOF'
QZ_LISTEN=127.0.0.1:8081
QZ_DB=/opt/qingzhou/qingzhou.db
QZ_SECRET_KEY=<openssl rand -hex 32 生成>
QZ_PUBLIC_BASE=https://<你的面板域名>
QZ_SINGBOX_BIN=/usr/local/bin/sing-box
QZ_SINGBOX_CONFIG=/etc/sing-box/config.json
QZ_SINGBOX_UNIT=sing-box
QZ_SINGBOX_V2RAY=127.0.0.1:18080
EOF
chmod 600 /opt/qingzhou/qingzhou.env

# 3) 安装 systemd 服务
cp deploy/qingzhou.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now qingzhou

# 4) 用 Nginx/Caddy 反代到 127.0.0.1:8081，配好 443 证书（转发 Host 与 X-Forwarded-*）
```

> 完整部署、多落地、协议选型、排错见 **[部署与配置手册](docs/部署与配置手册.md)**。

---

## 🗺️ 部署后怎么用

### 管理员（首次配置顺序）

登录后台后，按此顺序一次配好即可对外服务：

1. **服务器** —— 单机落地用默认值即可；多落地则「新增」，填一键脚本输出的 host / SSH / 路径。
2. **TLS / Reality** —— 在「入站配置 → TLS 配置」一键生成 Reality 密钥对 + short_id，填个借用域名（如 `www.microsoft.com`），抗封锁且无需自有证书。需要真实证书（套 CDN 的 WS-TLS 等）时，去 **证书中心** 一键 ACME 签发（Let's Encrypt，在「系统管理 → ACME 与 DNS」填 Cloudflare Token 走 DNS-01）或粘贴已有证书，再在入站里引用。
3. **入站（节点）** —— 在「入站配置 → 入站代理」选协议建入站并绑定上一步的 TLS；同机可建多协议入站。需要中转时，在入站的「落地 / 中转」里选一个落地入站，或在该入站的更多操作里点「串联新落地」（支持多级）。想让某入站从**购买的静态 IP** 出网，则在「出口链路拓扑」录入 SOCKS5/HTTP 代理后，在入站上选它作出口。
4. **分组** —— 在「节点与分组」把节点归类（免费 / 高级…），订阅与套餐都按分组授权；在「系统管理」里可指定**免费分组**（所有用户可见）。
5. **套餐（商品）** —— 建流量包 / 订阅套餐并绑定可访问的分组。
6. **机场订阅源（可选）** —— 粘贴外部机场订阅链接，定时抓取聚合进来。

### 普通用户

注册 → （用积分购买套餐，或由管理员开通）→ 打开「**订阅管理**」复制链接或扫码 → 导入客户端。同一条链接通用所有客户端，自动返回对应格式。

> 客户端导入、策略组、分流模式见 **[订阅使用指南](docs/订阅使用指南.md)**。

---

## ⚙️ 配置项

环境变量在启动时读取，优先级高于面板内「系统管理」。**SMTP 相关改后即时生效**，其余环境变量改动需重启服务。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `QZ_LISTEN` | `0.0.0.0:8081` | 监听地址，默认公网可达（明文 HTTP，建议尽快套反代 + 证书）。**前置 nginx/Caddy 时改成 `127.0.0.1:8081`**，面板就只有本机连得上。升级时若配置里没有这一项，一键脚本会按原行为写入回环，不会替你扩大监听范围 |
| `QZ_DB` | `qingzhou.db` | SQLite 数据库文件路径（相对路径基于进程工作目录） |
| `QZ_PUBLIC_BASE` | 设置页/请求推断 | 面板对外地址（订阅链接、探针安装、邮件链接、sing-box 安装命令），如 `https://node.example.com`。也可在「系统管理 → 访问地址」填；本变量优先，且设了之后设置页对应字段变只读 |
| `QZ_TRUSTED_PROXIES` | 空（仅信回环） | 受信任反代的 IP / CIDR，逗号分隔。**反代不在本机时必须设**，否则转发头被忽略，限流与链接生成会拿到反代的 IP |
| `QZ_PROBE_DIR` | `cmd/probe/dist` | 探针二进制目录，面板据此提供下载与「一键安装」。二进制部署须设为绝对目录（放入 `probe-linux-amd64/arm64`），否则探针安装 404。`install.sh`、面板「在线更新」、以及新版本启动时都会把该目录对齐到当前 release，避免只升面板、一键安装仍下发旧探针 |
| `QZ_WEB_DIR` | 空 | 设为 `frontend/dist` 从磁盘读前端；生产留空用内嵌资源。`QZ_THEME` 为 `builtin` / `vue` / `builtin-vue` 时本变量被忽略 |
| `QZ_THEMES_DIR` | 数据库同级 `themes/` | 已安装主题包目录。启动时不创建，第一次安装主题时才建。Docker 默认是数据卷里的 `/data/themes`。整库快照不含此目录，灾备清单要列入，见[灾备说明](docs/disaster-recovery.md) |
| `QZ_THEME_CATALOG_URL` | 官方目录（见下） | 改用其他 HTTPS 主题目录。自定义目录**不会**被当成已签名的官方目录，试用和设为全站默认都要再次确认 |
| `QZ_THEME` | 空 | `builtin`、`vue` 或 `builtin-vue`（忽略大小写）时强制使用内嵌 React，忽略已安装主题、浏览器试用和 `QZ_WEB_DIR`。主题白屏且管理员没有本地密码时用它恢复 |
| `QZ_ADMIN_USER` | `mllt992` | 初始管理员用户名（仅首次 seed 生效）。**一键脚本安装时会问，默认写入 `admin`** |
| `QZ_ADMIN_PASS` | 随机生成 | 初始管理员密码；留空则随机生成并打印到日志 |
| `QZ_SECRET_KEY` | 数据目录 `secret.key`（没有则自动生成） | **加密库内敏感配置的主密钥**。留空时读数据库同目录的 `secret.key`，没有就生成 32 字节并写入（0600）。显式设置的环境变量优先于该文件。**一旦使用勿再更换**，否则已加密内容无法解密；启动时会对照库内密钥指纹，不匹配则拒绝启动 |
| `QZ_UPDATE_REPO` | `mllt992/qing-zhou` | 「在线更新」检查的 GitHub 仓库；fork 后想发自己的版本就改成你的仓库 |
| `QZ_UPDATE_GITHUB_TOKEN` | 空 | 仅用于提升 GitHub API 匿名速率上限（60/时），公开仓库无需任何权限。主题目录请求也只用它访问 `github.com` / `api.github.com`，不会发给 `raw.githubusercontent.com` 或主题包下载地址 |
| `QZ_SINGBOX_BIN` | 自动探测 | sing-box 可执行路径。顺序：本变量 → 常见安装路径 → `PATH` |
| `QZ_SINGBOX_CONFIG` | `/etc/sing-box/config.json` | 面板下发的配置路径 |
| `QZ_SINGBOX_UNIT` | `sing-box` | sing-box 的 systemd 服务名 |
| `QZ_SINGBOX_V2RAY` | `127.0.0.1:18080` | v2ray_api gRPC 监听地址（统计用，须与配置一致） |
| `QZ_MONITOR_PROBE_INTERVAL` | `60s` | 节点探针与面板本机的指标采集周期；可在「系统管理 → 采集与同步」在线修改，本变量设置后界面只读 |
| `QZ_SINGBOX_STATS_INTERVAL` | `10m` | 采集用量并生成期望配置（剔除超额/到期用户）的周期；可在设置页在线修改，本变量优先 |
| `QZ_SINGBOX_RECONCILE_INTERVAL` | `60m` | 绕过摘要缓存，核对远端配置文件与 sing-box 运行状态的周期；可在设置页在线修改，本变量优先 |
| `QZ_SSH_KEY_DIR` | 数据库同级 `ssh-keys/` | 远程服务器 SSH 私钥文件目录 |
| `QZ_TELEGRAM_BOT_TOKEN` / `QZ_TELEGRAM_BOT_USERNAME` | — | Telegram 通知机器人（也可在设置页填；本变量优先） |
| `QZ_BACKUP_MANIFEST` | 空 | 设为灾备清单的绝对路径后，远端备份改为上传完整灾备包。清单应包含 `themes/` 或 `QZ_THEMES_DIR`，见[灾备说明](docs/disaster-recovery.md) |
| `QZ_SMTP_HOST` / `PORT` / `USER` / `PASS` / `FROM` / `FROM_NAME` / `SECURITY` | — | SMTP 配置（也可在面板「设置」页填，密码加密存储） |

> 完整示例见 [`deploy/qingzhou.env.example`](deploy/qingzhou.env.example)。

### 外观主题

默认前端是内嵌 React，不安装主题时和以前一样。「系统管理 → 外观主题」可以再装一套。**主题包是第三方前端代码，会在管理员的浏览器里以完整管理权限运行：它可以读取登录状态并调用全部管理接口。请只从你信任的来源安装。** 两种安装方式：

- **离线 ZIP**（上限 32 MiB）：上传后落在 `QZ_THEMES_DIR`。
- **在线目录**：默认地址是 [`themes/catalog.json`](https://raw.githubusercontent.com/mllt992/qing-zhou/main/themes/catalog.json)。条目必须带 HTTPS `downloadUrl` 和 SHA-256，否则面板拒绝在线安装并提示改用 ZIP。仓库里现在的 `official-react` 1.0.0 这两项是空的，所以这条还不能在线安装。拉目录失败，或官方地址上的签名对不上时，面板丢掉这次响应，改用编进程序的内置目录（同样没有下载地址）。

离线上传，以及未签名或自定义目录（`QZ_THEME_CATALOG_URL`）里的主题，在「试用」和「设为全站默认」之前必须再次确认。服务端拒绝没有 `confirm: true` 的请求。已通过官方目录签名的条目可以不带这个字段。

旁边的 [`themes/catalog.json.sig`](https://github.com/mllt992/qing-zhou/blob/main/themes/catalog.json.sig) 是分离签名（对 `catalog.json` 原始字节的 ed25519）。只有「请求的就是内置官方地址」并且「签名通过」时，目录条目才算已验证。自定义地址即使签名能通过，也不会被当成官方目录。公钥是公开的，`themes.CatalogPublicKey` 的默认值就是它（`6aZJh1fIBSQKxBiCOFIyTRn/9yVvWOuKXZ88o6KLzWs=`，与 v0.3.0 起的发行公钥相同）。`go build -ldflags "-X qingzhou/internal/themes.CatalogPublicKey=..."` 可以覆盖。`RELEASE_PUBLIC_KEY` 只覆盖升级包公钥 `updater.ReleasePublicKey`，不再覆盖目录公钥。fork 要接管主题目录时，另设 Actions secret `THEME_CATALOG_PUBLIC_KEY`，并用同一把私钥重签 `themes/catalog.json`；发行构建会用这把公钥核对已提交的 `.sig`，对不上就失败。不设 `THEME_CATALOG_PUBLIC_KEY` 时，目录公钥保持源码里的官方值。不要轮换官方密钥，已经装好的面板信任它。升级包公钥在源码里默认为空，不会因为目录公钥有默认值就变成强制验升级包。

目录签名由 CI 用现有的 `RELEASE_SIGNING_KEY` 完成：推到 `main` 且改了 `themes/catalog.json` 时，[`.github/workflows/sign-catalog.yml`](.github/workflows/sign-catalog.yml) 签名、核对，并在 `.sig` 有变化时提交回 `main`。贡献者没有私钥，PR 里不要提交新的 `.sig`。细节见 [主题开发指南](docs/theme-development.md)。

手工签名（可选；私钥不要入库、不要进日志）：

```bash
QZ_SIGNING_KEY=<私钥> go run ./tools/sign themes/catalog.json
# 或
QZ_SIGNING_KEY=<私钥> bash scripts/sign-catalog.sh
```

拉取主题目录和主题包时遵守 `HTTPS_PROXY`、`HTTP_PROXY` 和 `NO_PROXY`。直连仍拒绝内网地址；配置了代理时，连的是你自己的代理（可以在本机或局域网），以便在需要代理的网络访问 GitHub。订阅源抓取不走这套代理，避免把地址检查交到代理上。

主题会换成自己的整页。若页面白屏：

- 有本地密码：打开 `/_qz/recovery`，验证管理员后退出试用、回滚，或点「恢复全站为内置默认（Vue 3）」回到编进二进制的 React 工作台。这个页面不依赖当前主题。「恢复内置」会清掉回滚目标。在「系统管理」里主动切回内置 React 仍保留上一版本，之后还可以回滚。
- 只有 OIDC、没有本地密码：这个页面验不过，提交后的提示和密码错误一样，不会单独说明账号是 OIDC。页面上写了改用服务器上的办法。在 `qingzhou.env` 里设 `QZ_THEME=builtin`（`vue`、`builtin-vue` 同等）后重启，或执行下面的命令。两条都不需要管理员密码：

```bash
qingzhou theme status
qingzhou theme reset
# 数据库不在默认路径时：
qingzhou theme reset --env-file /opt/qingzhou/qingzhou.env
```

`qingzhou theme status` 和 `theme reset` 读写的是同一行 `theme_active_state`。正在运行的面板下一次请求就会读到新值，不必为了这次恢复再重启。`theme reset` 把全站默认清回内置 React，并清掉回滚目标；不删除已安装的主题包。`QZ_THEME` 写在环境里，改完仍要重启进程才会生效。确认面板恢复后可以去掉 `QZ_THEME` 再重启。

浏览器试用写在 HttpOnly Cookie `qz_theme_trial` 里，并绑定当时的管理员登录会话。退出登录、会话被吊销、账号被封禁或降级后，试用立即失效。内置 React 会在试用到期（`trialExp`）后数秒整页刷新；外部主题要自己做这件事，不要停在「约 1 分钟后自动恢复」。开发约定（试用条、CSP、`window.__QZ_THEME__`）见 [主题开发指南](docs/theme-development.md)。

---

## 🛠️ 技术栈

| 层 | 选型 |
|---|---|
| 后端 | Go 1.25，路由 `go-chi/v5`，鉴权 `golang-jwt/v5` |
| 数据库 | SQLite（`modernc.org/sqlite`，纯 Go 免 CGO，WAL 模式） |
| 前端 | React + TypeScript + Vite + Tailwind CSS + shadcn/ui，构建产物由 `embed.FS` 编进二进制（**改前端必须先 `vite build`**）。默认就是这套页面；可选主题包可整页替换。图表为手绘 SVG，订阅二维码用 `qrcode` |
| sing-box 对接 | `internal/singbox`（配置生成 / 分享链接 / Reality 密钥）、`sbproc`（写→check→原子替换→reload）、`sbstats`（手写 gRPC-over-h2c 读 v2ray 统计）、`sbctl`（编排）、`sshctl`（多机下发）、`acmesh`（ACME 证书签发 / 续期） |
| 订阅转换 | `internal/subconv`：vless/vmess/ss/trojan/hysteria2/tuic ↔ base64 / Clash / sing-box / Surge，注入优选组 + 防泄漏分流模板 |

---

## 🔌 API 概览

鉴权：`Authorization: Bearer <JWT 或 API Token>` 或 `qz_token` Cookie。

机器用 **API Token**（`qz_at_…`，管理端 → 系统管理 → API / MCP Token）：可 scope / 过期 / 吊销。REST scope 为 `stats:read`、`users:read`、`nodes:read`、`servers:read`、`backup:write`。MCP scope 为 `mcp:read`、`mcp:nodes`、`mcp:servers`、`mcp:users`、`mcp:settings`、`mcp:routing:read`（只用于 `/mcp`，不放宽上述 REST；预设 `mcp-readonly` / `mcp-ops` / `mcp-admin`）。Token **不能**调用 `update/*` 或主题管理接口；管理 Token 本身只能用管理员登录会话。明文只在创建时返回一次，库内仅存哈希。

- **公开**：`GET /api/health`、`GET /api/config`、`POST /api/auth/{login,register,forgot,reset}`、`GET /api/auth/verify`、`/api/auth/oauth2/*`、`GET /sub/{token}`（聚合订阅，UA 自适应或 `?format=clash|singbox|surge`）、`GET /install-singbox.sh`、`GET /api/monitor/{public,heatmap,install.sh,agent/{arch}}`、`GET /_qz/recovery`、`POST /_qz/recovery/action`（主题应急页；动作要管理员本地密码）
- **用户**：`/api/user/{dashboard,plans,subscription,reset-sub,reset-node-creds,packages,purchase,orders,points,points/redeem,announcements,sessions,nodes,proxies,stats/traffic,password,email,notifications/email,telegram,oauth2}`、`GET /api/auth/me`
- **管理**：
  - 业务 `/api/admin/{users,user-groups,packages,orders,reg-codes,point-codes,announcements,help,settings,tokens,oauth2,onboarding,manual-notifications,ops-recipients,upstreams}`（含 `orders/{id}/refund-preview`、`packages/{id}/retire`；`tokens` 为 API Token 创建/列表/吊销）
  - 节点 `/api/admin/{nodes,node-groups,node-sources,servers}`（含 `nodes/singbox` 版本探测与 `nodes/{id}/singbox/upgrade` 一键重装）
  - 原生 sing-box `/api/admin/sb/*`（TLS、入站、代理出口 `sb/egresses`、`sb/preview`、`sb/port-check`、`sb/sni-test`、`sb/import-remote/*`）
  - 证书中心 `/api/admin/certs/*`
  - 统计 `/api/admin/stats/{overview,traffic,distribution,packages,users,audience,usage,usage/users,usage/packages,usage/machine}`；逐用户中转计量 `/api/admin/relay-metering/*`（含 `preflight`）
  - 监控 `/api/admin/monitor/{dashboard,servers,heatmap,health-timeline,alerts}`（含 `servers/{id}/traffic-status`）
  - 运维 `/api/admin/{backup,backups,rebuild,update/*}`（`update` 含 `check`/`apply`/`releases`/`rollback`/`status`/`snapshots`）
  - 主题 `/api/admin/themes`（`catalog`、`upload`、`install`、`install-status`、`trial`、`activate`、`rollback`、`DELETE /{id}/{version}`）。需管理员登录会话，不接受 API Token

---

## 📖 文档

- **[项目 Wiki](https://github.com/mllt992/qing-zhou/wiki)** · **[GitHub Releases](https://github.com/mllt992/qing-zhou/releases)**
- **[访客首页与机器健康](docs/homepage-monitor.md)** · **[MCP 分流规则查询与预览](docs/mcp-routing.md)**（单独勾选权限；不修改分流规则）

- **[部署与配置手册](docs/部署与配置手册.md)** —— 从零把面板 + sing-box 跑起来、多落地、协议选型、运维排错。
- **[主题开发指南](docs/theme-development.md)** —— 主题包结构、试用条、目录签名、`/_qz/recovery` 与 `qingzhou theme reset`。
- **[订阅使用指南](docs/订阅使用指南.md)** —— 面向普通用户：各客户端导入、策略组、分流模式、常见问题。
- **[OAuth2 / OIDC 接入](docs/oauth2.md)**、**[业务邮件](docs/business-email.md)**、**[积分兑换码](docs/point-redemption.md)**、**[部署检查清单](docs/admin-onboarding.md)**、**[机器用量报表](docs/admin-usage-report.md)**
- **[中转计量说明](docs/TRAFFIC_METERING.md)** · **[协议矩阵](docs/TRAFFIC_PROTOCOL_MATRIX.md)** · **[Trojan 握手修复](docs/CORE_TROJAN_HANDSHAKE_FIX.md)** · **[灾备与恢复](docs/disaster-recovery.md)** · **[数据库迁移](docs/database-migrations.md)**
- **[计费与退款业务说明](docs/计费与退款业务说明.md)** —— 面向运营者：桶模型、重复购买排队生效、多套餐并存、按剩余比例退款与后台操作。

---

## 🤝 贡献

欢迎 Issue 与 PR。提交前请确保：

```bash
go build ./...   # 编译通过
go vet ./...     # 静态检查通过
```

数据库使用[版本化原子迁移](docs/database-migrations.md)：在 `internal/store/migration_runner.go` 的注册表追加递增 ID 和具名迁移，DDL、回填、索引及版本标记在同一 IMMEDIATE 事务中提交。`internal/store/migrate.go` 为冻结历史基线，不要将新 schema 改动追加到已发布迁移；SQL/IO 错误会回滚并中止启动。

### 发布签名（只有发版的人需要看）

面板的「在线更新」会用编进二进制的公钥校验新版本的签名。GitHub 给出的 sha256
只能证明下载没损坏，不能证明是本项目发的——有了签名，即使发布渠道被攻破也推不动
恶意版本。

**普通使用者和贡献者不用管这一节**。`go build` 出来的二进制没有升级包公钥（`updater.ReleasePublicKey` 默认为空），就不校验升级包签名，和以前一样。主题目录公钥是另一件事，源码里就有默认值，见上文「外观主题」。没有把目录公钥的默认值照搬到升级校验：升级校验一旦编进公钥，缺少 `.sig` 的包会被拒绝，而 `release.yml` 在没有 `RELEASE_PUBLIC_KEY` 时会故意发布未签名产物。`-X` 仍可分别覆盖 `updater.ReleasePublicKey` 和 `themes.CatalogPublicKey`。

本仓库的 `RELEASE_SIGNING_KEY` 已经配好。不要重新生成：已安装面板信任公钥 `6aZJh1fIBSQKxBiCOFIyTRn/9yVvWOuKXZ88o6KLzWs=`。

自己 fork、而且尚未配置密钥时，才需要生成一对：

```bash
go run ./tools/sign -genkey     # 在自己机器上生成，私钥不要进 CI
```

把私钥存为仓库 Actions secret `RELEASE_SIGNING_KEY`，公钥存为 `RELEASE_PUBLIC_KEY`。
`.github/workflows/release.yml` 会用 `RELEASE_PUBLIC_KEY` 编进升级包公钥、给产物签名并上传 `.sig`。它不会改目录公钥。
两个 secret 都不配时 workflow 照常发布，升级包不带签名，面板也不校验升级包。主题目录仍用源码里的官方公钥。fork 要换成自己的目录公钥时，另设 `THEME_CATALOG_PUBLIC_KEY`，并用同一把私钥重签 `themes/catalog.json`；签名对不上则这次发行构建失败。

---

## 📄 许可证

本项目采用 **[CC BY-NC-SA 4.0](LICENSE)**（署名-非商业性使用-相同方式共享）授权：

- ✅ 可自由复制、修改、再分发、个人自用
- 🚫 **禁止商业 / 盈利用途**
- 🔁 任何包含本代码的衍生作品**必须同样以 CC BY-NC-SA 4.0 公开**
- 🖊️ 必须**保留作者署名**（萌狼蓝天 / xrilang）与本许可声明
- ⚖️ 本项目不授予任何专利权；按「现状」提供，作者不承担任何担保与法律责任

> 因禁止商业使用，按 OSI 定义本项目属「源码公开（Source-Available）」，商业授权请联系作者。

版权所有 © 2026 萌狼蓝天 (xrilang)

---

## 🔗 友情链接

- [Linux.do](https://linux.do/) —— 新的理想型社区
