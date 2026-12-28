# 管理员发放套餐后的 HTTPS 请求回归

对应 [#68](https://github.com/mllt992/qing-zhou/issues/68)。这个测试用构建后的管理页面和模拟管理员操作两个发放入口。测试站点仅监听本机回环地址，没有连接用户数据库或线上服务的配置项。

## 运行

在 Linux 上准备 Node.js 22 或更高版本、Chromium、OpenSSL 3 和 NSS 的 `certutil`。将 Playwright Core 安装在独立的工具目录中，避免改动项目依赖与锁文件。以下命令从仓库根目录运行。

```bash
(cd frontend && npm ci && npm run build)
tool_dir="$(mktemp -d)"
npm install --prefix "$tool_dir" --ignore-scripts --no-audit --no-fund playwright-core@1.62.1
NODE_PATH="$tool_dir/node_modules" CHROMIUM_PATH=/usr/bin/chromium node scripts/check-assignment-https.cjs
```

脚本为本次 Chromium 创建临时用户目录和 NSS 数据库，只将本次生成的测试 CA 导入这个临时目录。浏览器照常校验证书。脚本结束后自动清理临时用户目录及证书。每次只输出阶段、方法、白名单路径模板、资源类型、状态及模拟写入次数，省略参数、请求体、账号编号、认证头和 Cookie。

## 用例与判定

| 操作入口 | 写入 | 写入成功后的读取 |
| --- | --- | --- |
| 用户管理 → 套餐 → 确认发放 | `POST /api/admin/users/:id/assign-plan` | `GET /api/admin/users/:id/plans`、用户列表、用户组及商品列表 |
| 商品管理 → 已开通权益 → 开通 / 赠送 | 同一接口 | `GET /api/admin/package-entitlements` |

每个入口执行两次独立场景，各使用新的模拟数据。

1. 正常 HTTPS 下要求写入一次，返回 200，刷新成功并显示发放结果。
2. 在发放成功后，仅把第一次套餐或权益刷新 GET 转到故意返回明文 HTTP 的本地测试端口。要求 Chromium 实际报告 `net::ERR_SSL_PROTOCOL_ERROR`，页面保留成功提示并提供读取重试。点击「重试」只重新读取，发放总次数仍为一次。

第二个场景用来区分写入与读取失败。人为制造的协议不匹配不能确定现场的根因。正常浏览器环境若遇到相同提示，应先核对套餐是否已增加，避免重复发放。定位时只需记录脱敏后的失败请求路径、方法、发起资源、时间、版本和写入状态。不要提交含认证信息的 HAR、带签名参数的完整 URL 或证书私钥。
