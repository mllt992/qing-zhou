# 节点内核 1.14.5 → 1.14.8

本次将发行构建锁定为官方 sing-box v1.14.8（提交 `b5576563db0e9cd475f2140d40c269e99dab0085`），保留全部现有构建标签，尤其是 `with_v2ray_api` 与 `with_grpc`。amd64 / arm64 发行资产仍由既有 release 流程生成；合并本改动不会发布 release，也不会自动升级现有节点。

按 [#148](https://github.com/mllt992/qing-zhou/issues/148) 的后续说明，1.14.6 与 1.14.7 不单独发版，直接落到 1.14.8。v1.14.9（2026-12-11）不在该 issue 的目标里，本次不跟。不升到 1.15 alpha。

官方 v1.14.7 把 sing-vmess 升到 `f97239c0f17e`（`v0.2.9-0.20261130040717-f97239c0f17e`）。相对 1.14.5 的 `4acc92a6f6c6`，这版仍覆盖此前的 Vision 修复。发行构建继续只核对官方 go.mod 已引入该版本，不改写 require。

轻舟 Trojan 分段握手维护补丁（#87，`b85be9da…`）仍然需要。v1.14.8 的 `transport/trojan/service.go` 与 v1.14.2 / v1.14.4 / v1.14.5 文件 hash 相同（`6ffe5d2408d4b391b2e625de0777debecbd02c1a01c1b079f46c18fcac114edf`），补丁在干净官方树上干净应用，补丁 SHA256 不变。当前完整标识为 `1.14.8+qz-trojan.b85be9da`。已安装的历史审定标记（1.14.2 的 Vision / transport / Trojan，以及 `1.14.4+qz-trojan.b85be9da` 与 `1.14.5+qz-trojan.b85be9da`）在能力门禁中仍然有效。官方裸版本号（含 1.14.8）仍不视为已审定。

安装脚本的官方应急回退也锁定 v1.14.8，不随上游 latest 漂移。官方包仍不含 `with_v2ray_api`，也不含 Trojan 维护补丁，不能提供本面板的逐用户流量计量/配额执行；脚本会明确警告，应重新安装面板托管版本。

## Go 工具链

v1.14.6 把上游 `go.mod` 从 `go 1.25.5` 提到 `go 1.26.0`，没有 `toolchain` 指令。提交 `1070f8f500`（Update Go to 1.26.11）改的是上游 CI，不是语言版本行。Go 1.25 无法编译这个模块。节点核心因此改用上游 CI 同一补丁版本 **Go 1.26.11**。面板自身的 `go 1.25.0`、面板测试与面板发行二进制仍用 Go 1.25 / 1.25.14；只有构建节点核心的 job 切换工具链。

## 与节点配置相关的上游变化

已对照 [上游 v1.14.5…v1.14.8](https://github.com/SagerNet/sing-box/compare/v1.14.5...v1.14.8)（43 个提交）。与节点侧相关的变化包括：HTTP/mixed 入站限制请求头大小、DNS 连接复用与失败日志、默认网卡变化时的网络重置、`rp_filter` 丢弃自动重定向报文、REALITY 校验失败的异步回退、Hysteria Brutal ACK、ShadowTLS/Snell/VMess 写出预留、Taildrop 接收目录的符号链接逃逸。`fallback_delay` 改为同时接受数字和时长字符串（数字形式要到 1.17 才移除）。

面板生成的节点配置没有引入 1.15 alpha 字段，也没有新增必须改写的 JSON 选项。`domain_strategy` 等已弃用字段仍由生成路径剥离。`with_v2ray_api` 与 `with_grpc` 构建标签仍在。HTTP/2 的 `connection download closed` 日志形态与 1.14.5 相同，既有 `http-tls` 少计放宽继续适用。

生成配置（含各协议入站）仍须通过新核心的 `sing-box check`。本次合并不附带多机握手或流量实流；那些验收留在发布该核心的 release 上跑。

## 客户端订阅

节点核心升到 1.14.8 不改变订阅格式。订阅侧另有一份按客户端版本区分的文档：1.12 / 1.13 继续使用 `download_detour`；User-Agent 显示 ≥ 1.14 时改写为 `http_client`，以便 1.14 到 1.16 的客户端都能加载。见 [订阅使用指南](../订阅使用指南.md)。

来源：[1.14.8 release](https://github.com/SagerNet/sing-box/releases/tag/v1.14.8)、[完整 compare](https://github.com/SagerNet/sing-box/compare/v1.14.5...v1.14.8)。
