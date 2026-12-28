type Action = 'push' | 'core' | 'probe' | 'check'

function safeInboundPrefix(value: string): string {
  const m = /入站\s*#?(\d+)/.exec(value)
  return m ? `入站 #${m[1]} ` : '入站'
}

function safeVerifyReason(value: string): string {
  if (/AllowTcpForwarding|端口转发被禁止/.test(value)) return 'SSH 端口转发被禁止，请检查 sshd AllowTcpForwarding 配置。'
  if (/部署证书不匹配/.test(value)) return '实际提供的证书与登记部署证书不一致，请核对证书配置。'
  if (/域名（SNI）不匹配/.test(value)) return 'TLS 证书域名（SNI）不匹配，请核对证书与入站 SNI。'
  if (/已过期或尚未生效/.test(value)) return 'TLS 证书已过期或尚未生效，请先续签或更换证书。'
  if (/证书链不受信任/.test(value)) return 'TLS 证书链不受信任，请核对证书配置或客户端校验设置。'
  if (/TLS 握手超时|回环连接超时|验收超时|deadline exceeded/i.test(value)) return '验收超时或端口未及时响应，请检查机器负载、网络延迟与监听端口。'
  if (/未就绪或拒绝连接/.test(value)) return '监听端口未就绪或拒绝连接，请检查服务状态与端口配置。'
  if (/SOCKS5 协商|HTTP 协商|HTTP 服务状态异常/.test(value)) return '协议握手响应异常，请核对入站协议与监听端口配置。'
  if (/回环连接失败/.test(value)) return 'SSH 回环连接失败，请核对监听状态与 SSH 转发权限。'
  if (/TLS 握手|证书/.test(value)) return 'TLS 握手或证书校验失败，请核对证书和入站 SNI 配置。'
  return ''
}

export function safeMachineFailure(action: Action, value?: string): string {
  if (!value) return '未收到明确原因。先刷新状态，并在服务器运维记录中核对后再决定是否重试。'
  // Runtime errors can carry addresses, paths and secrets. Only expose fixed,
  // allowlisted explanations; never echo any fragment of a remote error.
  if (/灰度服务器.*验收未通过|停止全量下发/.test(value)) return '首台机器未通过灰度验收，已停止本轮全量下发。'
  if (/灰度入站|灰度服务器没有|部分已启用入站/.test(value)) return '首台必须能验证所有启用入站的协议握手。请改选支持握手检查的远端落地机。'
  if (/该机器依赖下游|无下游依赖/.test(value)) return '请先选择没有下游依赖的远端落地机。'
  if (/循环中转依赖/.test(value)) return '已停止涉及循环依赖的下发，请核对中转和落地关系。'
  if (/已中止入口/.test(value)) return '下游落地机未通过验收或未启用，已中止该入口的下发。'
  if (/已有下发任务/.test(value)) return '已有下发任务，请等待本轮完成。'
  if (/回退复验/.test(value)) {
    const detail = safeVerifyReason(value)
    if (detail) return `已恢复原配置，但${safeInboundPrefix(value)}复验未通过：${detail}`
    return '已恢复原配置，入站复验未通过。请核对监听和协议配置。'
  }
  if (/业务验收失败|回环连接失败|端口转发被禁止/.test(value)) {
    const detail = safeVerifyReason(value)
    if (detail) return `${safeInboundPrefix(value)}验收失败：${detail}`
    return '入站验收失败。请核对 SSH 转发权限、监听端口和协议配置。'
  }
  if (action==='core' && /固定发布版本|校验清单|内核文件校验和|发布内核标记|未固定/i.test(value)) return '内核发布资产不可用或版本、校验信息不匹配。未替换原内核，请核对当前面板版本和发布文件。'
  if (action==='core' && /默认托管 sing-box|自定义内核路径|不支持后台托管升级/i.test(value)) return '该机器不符合自动升级条件。请核对核心是否运行、服务名称和配置路径；首次安装或自定义部署请按部署文档处理。'
  if (/host key|known.?hosts|主机密钥/i.test(value)) return 'SSH 主机身份核验未通过。请通过可信渠道核对主机身份，再由管理员处理。'
  if (/permission denied|unable to authenticate|no supported methods|身份验证|认证失败|未配置 SSH/i.test(value)) return 'SSH 身份验证未通过。请检查本机配置的账号、凭据和访问权限。'
  if (/certificate|x509|tls|证书/i.test(value)) return '证书或 TLS 设置检查未通过。请在入站配置和证书中心核对所引用的证书。'
  if (/sing-box check|invalid config|解析|配置校验|unknown field|decode config/i.test(value)) return '配置校验未通过。请核对当前保存的入站字段及该机内核兼容性。'
  if (/address already in use|端口占用|bind:/i.test(value)) return '监听端口可能已被占用。请核对该机器已配置的监听端口。'
  if (/unit [^\r\n]+ (?:not found|could not be found)|unit .* does not exist/i.test(value)) return '找不到要重启的系统服务。请核对这台机器的服务名称及安装状态。'
  if (/未在 10 秒内就绪/i.test(value)) return '重启后服务未在 10 秒内稳定运行。请核对该机的服务日志和配置。'
  if (/dial tcp|ssh:|握手失败|connection refused|timed? ?out|deadline exceeded|no route to host|超时/i.test(value)) return '连接或执行未及时完成。请核对机器在线状态及面板到该机器的 SSH 连通。'
  if (/restart|启动失败|未确认恢复|无法确认恢复|systemctl/i.test(value)) return '新配置或内核未通过启动检查。请核对监听端口、服务权限及机器上的服务记录。'
  if (action==='core') return '内核未确认更新成功。请核对 SSH、系统权限和该机器的运行服务，再决定是否重试。'
  if (action==='probe') return '探针未确认更新成功。请检查 SSH、面板访问地址和探针上报。'
  if (action==='check') return '未取得可靠的内核检测结果。请检查服务器连接，再重新检测版本。'
  return '配置下发未确认成功。请检查机器连通与入站配置，再决定是否重试。'
}
