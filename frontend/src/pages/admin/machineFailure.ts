type Action = 'push' | 'core' | 'probe' | 'check'
export function safeMachineFailure(action: Action, value?: string): string {
  if (!value) return '未收到明确原因。先刷新状态，并在服务器运维记录中核对后再决定是否重试。'
  // Runtime errors can carry addresses, paths and secrets. Only expose fixed,
  // allowlisted explanations; never echo any fragment of a remote error.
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
