# 接入认证中心（OAuth2 / OIDC）

入口：轻舟管理后台 → 系统设置 → OAuth2 / OIDC。认证中心需提供标准 OIDC discovery，轻舟自动读取授权、令牌、JWKS、userinfo 地址。

## 认证中心应用

在认证中心创建 Web/OIDC 应用：

- 授权模式：Authorization Code；启用 PKCE S256。
- 回调地址：`https://你的轻舟域名/api/auth/oauth2/callback`，必须完整、精确匹配；没有 `#`、查询参数或末尾斜杠。
- Scope：`openid profile email`。轻舟不请求离线访问或刷新令牌。
- 机密客户端：复制 Client ID 和 Client Secret，令牌认证方式为 `client_secret_basic`。公共客户端可以留空 Secret，使用 `none`。

认证中心项目已提供 `/.well-known/openid-configuration`、`/oauth/authorize`、`/oauth/token`、`/.well-known/jwks.json` 和 `/oauth/userinfo`，按其公开协议实现接入。Issuer 必须与认证中心 APP_ORIGIN / discovery 中 issuer 一致。

## 轻舟配置

填写登录按钮名称、Issuer、Client ID、Client Secret 和上述回调地址。两端均使用有效证书的公开 HTTPS 域名；Issuer 的全部认证端点须同源。私网/回环地址、跨域认证端点和 HTTP 地址不受支持。

点击“测试认证中心连接”检查 discovery 及端点；该测试不验证 Client Secret。保存并启用后，登录弹窗显示“使用认证中心登录”，再完成一次实际授权验证客户端密钥和回调登记。

密钥保存后显示 `***`，不修改即保留；主动清空则切换为公共客户端。配置更改使未完成的旧登录流程失效，请重新发起。

## 账号规则

已有轻舟账号：先用本地账号登录，进入账户设置，输入当前轻舟密码并授权绑定。绑定只增加该账号的登录方式；不能覆盖其他绑定，不按邮箱或同名账号自动合并，也不采用认证中心下发的管理员角色。

新用户默认不能自动开户。管理员启用“允许首次登录创建轻舟账号”后，默认仅在本站开放注册时允许开户。本站要求验证邮箱时，认证中心必须返回有效且已验证的邮箱。未要求验证时，缺失、无效或未验证的邮箱不会保存。已验证邮箱若属于现有账号，须先登录原账号绑定。

自动创建的用户名为 `oauth_` 加随机标识，角色为普通用户，适用本站首次积分/额度配置。不会为用户分配一个已知的本地密码；需要本地密码时，可在已配置邮件服务的站点通过已验证邮箱找回密码，或联系管理员。停用账号不能通过认证中心重新登录。

## 使用 Authentik 控制开户资格

在 Authentik 为轻舟创建独立应用，限制可以访问应用的用户或组。按上文配置回调和 Scope。假设应用的发现文档位于 `https://sso.example.com/application/o/qingzhou/.well-known/openid-configuration`，其中的 `issuer` 为 `https://sso.example.com/application/o/qingzhou/`，请把这个值原样填入轻舟的 Issuer，保留尾斜杠。

如果希望把开户资格交给该应用管理，在 Compose 的现有服务中加入以下环境变量，然后运行 `docker compose up -d qingzhou` 重建容器。

```yaml
services:
  qingzhou:
    environment:
      QZ_OIDC_SIGNUP_ISSUER: "https://sso.example.com/application/o/qingzhou/"
```

启用 OIDC 和自动开户后，只有与该 HTTPS 地址逐字匹配的来源才能在关闭注册或邀请码模式下创建普通账号，不消耗邀请码。本地注册规则不变。此变量只接受一个地址，端口、路径和尾斜杠均须匹配，不支持通配符。请先确认上游访问策略，所有获准登录该应用的用户都可能开户。

来自该来源的新账号会把 UserInfo 的 `preferred_username` 去除首尾空白后取前 200 个字符作为管理员备注，便于搜索。缺失、空白或非字符串时留空。已有账号绑定、重复登录和上游改名都不会改写备注。身份仍由 Issuer 和 `sub` 共同确定。

关闭自动开户可停止新账号创建，已绑定的正常账号仍可登录。移除变量后重建容器，或在原生部署中移除变量后重启进程，即恢复默认规则。

**升级提醒** 旧版保存时会去掉 Issuer 尾斜杠。升级后请对照发现文档核对旧配置，再测试连接。系统不会自动修改已保存的地址或迁移绑定。尾斜杠不同会被视为不同来源，修改前请确认已有用户仍有可用的本地登录方式，以便重新绑定。

## 故障处理

- “登录请求已过期或失效”：状态有效期 10 分钟且只能使用一次，请从登录入口重新发起，不要刷新或重用认证中心回调链接。每次流程独立保存浏览器校验 Cookie，同一浏览器的多个标签页可以分别完成登录或绑定，不会相互覆盖。发起登录的页面须与配置的回调地址使用相同的 HTTPS 主机名；HTTP、不同域名或浏览器禁用 Cookie 都可能导致回调无法取得校验信息，即使认证中心已完成授权也无法建立轻舟会话。
  - 如果在同一浏览器仍能复现，管理员可临时设置 `QZ_OAUTH_DIAGNOSTICS=1`，重启后重新发起一次登录。默认关闭，排查结束后移除并重启。失败时在浏览器网络面板的回调 303 响应头查找 `X-QZ-Login-Trace`，只向管理员提供该随机编号和时间。不要分享完整请求、Cookie、回调地址或 HAR。
  - 在服务端按编号查找 `oauth callback failed`。`missing_cookie` / `invalid_cookie` 先核对浏览器是否接收并回传 Cookie。`unmatched_or_consumed` 可能是回调重复、已过期、浏览器不匹配或实例不共享数据库。`config_changed` / `config_changed_during_exchange` 表示配置已变化或复核失败。`storage_unavailable` / `verifier_unavailable` 请检查数据库和当前实例密钥配置。`invalid_request` / `invalid_code` 请核对回调参数是否被代理截断。外部错误页面不区分原因。
- “认证中心验证失败”：检查公开 HTTPS、Issuer、Client ID/Secret、精确回调地址、S256、系统时钟、签名密钥及 userinfo subject。错误页面不会展示令牌或原始上游错误。
- “尚未绑定”：按本站注册模式先创建本地账号并绑定，或检查自动开户及邮箱验证条件。
- 停用接入：关闭“启用认证中心登录”。现有轻舟会话仍按轻舟会话策略管理，不提供认证中心退出联动。

升级自动新增 `oauth_identities` 与 `oauth_states`，无需手工改表。密钥沿用站点的 `QZ_SECRET_KEY` 加密体系；备份/恢复应保留一致的加密密钥。

实现依据：[go-oidc 文档](https://pkg.go.dev/github.com/coreos/go-oidc/v3/oidc)、[OAuth 2.0 安全最佳实践 RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)。
