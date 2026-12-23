import { ExternalLink, Globe, ShieldCheck } from 'lucide-react'
import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { apiGet, apiList, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'

type Server = { id:number; name:string; domain?:string }
type Inbound = { revision?:number; id:number; server_id:number; type:string; tag:string; listen_port:number; tls_id:number; enabled:boolean; upstream_broken?:boolean }
type Cert = { id:number; name:string; domain:string; status?:string; decrypt_failed?:boolean; self_signed?:boolean }
type Tls = { id:number; name:string; server_id:number; cert_id:number; mode:string; server_json?:string; client_json?:string }
type Check = { ok:boolean; stage?:string; warnings?:string[] }
type Onboarding = { steps:{id:string; title:string; detail:string; path?:string; done:boolean}[] }
const allowedLinks = new Set(['/admin/settings','/admin/servers','/admin/singbox','/admin/packages','/admin/certs','/admin/content','/admin/codes'])
const labels=['选择用途与服务器','域名与证书','配置入站','校验与下一步']
const presets = [
  { key:'https',title:'HTTPS 代理（Mixed）',type:'mixed',port:7648,tag:'https-proxy',options:{},tls:true },
  { key:'trojan',title:'Trojan + TLS',type:'trojan',port:443,tag:'trojan',options:{},tls:true },
  { key:'vless',title:'VLESS + WebSocket + TLS',type:'vless',port:443,tag:'vless-ws',options:{flow:'none',transport:{type:'ws',path:'/ws'}},tls:true },
  { key:'hysteria2',title:'Hysteria2',type:'hysteria2',port:8443,tag:'hy2',options:{up_mbps:100,down_mbps:100},tls:true },
  { key:'tuic',title:'TUIC',type:'tuic',port:8443,tag:'tuic',options:{congestion_control:'bbr'},tls:true },
  { key:'ss',title:'Shadowsocks',type:'shadowsocks',port:8388,tag:'ss',options:{method:'2022-blake3-aes-128-gcm'},tls:false },
]
function obj(raw?:string):Record<string,unknown> {
  try { return raw ? JSON.parse(raw) || {} : {} } catch { return {} }
}
function covers(certDomain:string, host:string) {
  const cert=certDomain.toLowerCase().trim(), name=host.toLowerCase().trim()
  if(!cert||!name)return false
  if(cert===name)return true
  const base=cert.slice(1)
  return cert.startsWith('*.')&&name.endsWith(base)&&!!name.slice(0,-base.length)&&!name.slice(0,-base.length).includes('.')
}

export function AdminSetup() {
  const [params,setParams]=useSearchParams()
  const queryServer=Number(params.get('server'))||0
  const queryInbound=Number(params.get('inbound'))||0
  const from=params.get('from')
  const toast=useToast()
  const [servers,setServers]=useState<Server[]>([])
  const [inbounds,setInbounds]=useState<Inbound[]>([])
  const [tls,setTls]=useState<Tls[]>([])
  const [certs,setCerts]=useState<Cert[]>([])
  const [site,setSite]=useState<Onboarding|null>(null)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')
  const [serverId,setServerId]=useState(queryServer)
  const [editId,setEditId]=useState(queryInbound)
  const [editRevision,setEditRevision]=useState<number|undefined>()
  const [editConflict,setEditConflict]=useState(false)
  const [editing,setEditing]=useState(!!queryInbound)
  const [step,setStep]=useState(0)
  const [preset,setPreset]=useState(presets[0])
  const [tag,setTag]=useState(presets[0].tag)
  const [port,setPort]=useState(String(presets[0].port))
  const [certId,setCertId]=useState(0)
  const [tlsId,setTlsId]=useState(0)
  const [saved,setSaved]=useState<Inbound|null>(null)
  const [check,setCheck]=useState<Check|null>(null)
  const [busy,setBusy]=useState(false)
  const [confirm,setConfirm]=useState(false)
  const lock=useRef(false)
  const edit=inbounds.find(i=>i.id===editId)
  const server=servers.find(s=>s.id===serverId)
  const domain=server?.domain?.trim()||''
  const availableCerts=certs.filter(c=>!c.decrypt_failed&&!c.self_signed&&['valid','expiring'].includes(c.status||'')&&covers(c.domain,domain))
  const trustedTls=tls.filter(t=>{
    const serverConfig=obj(t.server_json), client=obj(t.client_json)
    return t.mode==='tls'&&(!t.server_id||t.server_id===serverId)&&availableCerts.some(c=>c.id===t.cert_id)&&serverConfig.server_name===domain&&client.insecure!==true
  })
  const usableTls=trustedTls.find(t=>t.id===tlsId)
  const chosenCert=availableCerts.find(c=>c.id===certId)
  const needsTls=!editing&&preset.tls
  const validTag=!!tag.trim()&&!/\s/.test(tag.trim())&&!inbounds.some(i=>i.tag===tag.trim()&&i.id!==editId)
  const validPort=/^\d+$/.test(port)&&Number(port)>0&&Number(port)<=65535&&!inbounds.some(i=>i.server_id===serverId&&i.listen_port===Number(port)&&i.id!==editId)
  const canSave = !!server&&validTag&&validPort&&(!editing||(!!edit&&!edit.upstream_broken))&&(!needsTls||!!usableTls||!!chosenCert)
  const back = from==='servers'?['/admin/servers','返回服务器']:from==='nodes'?['/admin/nodes','返回节点管理']:['/admin/singbox','返回入站配置']

  async function load() {
    setLoading(true);setError('')
    try {
      const [s,i,t,c]=await Promise.all([
        apiList<Server>('/api/admin/servers'),apiList<Inbound>('/api/admin/sb/inbounds'),
        apiList<Tls>('/api/admin/sb/tls'),apiList<Cert>('/api/admin/certs'),
      ])
      setServers(s);setInbounds(i);setTls(t);setCerts(c)
      const contextual=i.find(x=>x.id===queryInbound)
      if(contextual&&s.some(x=>x.id===contextual.server_id)) {setEditing(true);setEditId(contextual.id);setEditRevision(contextual.revision);setEditConflict(false);setServerId(contextual.server_id);setTag(contextual.tag);setPort(String(contextual.listen_port))}
      if((queryInbound&&!contextual)||(queryServer&&!s.some(x=>x.id===queryServer)))setError('入口指定的入站或服务器不可用，请重新选择已纳管资源。')
    } catch {setError('向导未能读取配置，请重新加载。')}
    finally {setLoading(false)}
    try {setSite(await apiGet<Onboarding>('/api/admin/onboarding'))}catch{setSite(null)}
  }
  useEffect(()=>{void load()},[])
  function start(mode:boolean) {
    setEditing(mode);setEditId(0);setEditRevision(undefined);setEditConflict(false);setCertId(0);setTlsId(0);setSaved(null);setCheck(null);setStep(0)
    setTag(preset.tag);setPort(String(preset.port));setServerId(queryServer)
    if(queryInbound){const q=new URLSearchParams(params);q.delete('inbound');setParams(q,{replace:true})}
  }
  function selectEdit(id:number) {
    const item=inbounds.find(i=>i.id===id)
    setEditId(id);setEditRevision(item?.revision);setEditConflict(false);setServerId(item?.server_id||0);setTag(item?.tag||'');setPort(item?String(item.listen_port):'')
  }
  async function save() {
    if(!canSave||lock.current)return
    lock.current=true;setBusy(true)
    let tlsRef=usableTls?.id||0
    try {
      if(needsTls&&!tlsRef&&chosenCert) {
        const created=await apiPost<Tls>('/api/admin/sb/tls/cert',{name:`${domain} TLS`,server_id:serverId,server_name:domain,cert_id:chosenCert.id,insecure:false})
        if(!created?.id) throw new Error()
        tlsRef=created.id
        setTls(list=>[...list,{...created,server_id:serverId,cert_id:chosenCert.id,mode:'tls',server_json:JSON.stringify({server_name:domain})}])
        setTlsId(tlsRef)
      }
      const fields={tag:tag.trim(),listen_port:Number(port),...(editing&&editRevision?{revision:editRevision}:{})}
      const result=editing
        ? await apiPut<Inbound>(`/api/admin/sb/inbounds/${editId}`,fields)
        : await apiPost<Inbound>('/api/admin/sb/inbounds',{...fields,server_id:serverId,type:preset.type,listen:'::',tls_id:tlsRef,enabled:false,options:JSON.stringify(preset.options)})
      if(!result?.id||result.server_id!==serverId||(editing&&result.id!==editId)) { setConfirm(false);setError('没有收到已保存的入站记录。请先到入站配置核对，避免重复创建。');setStep(0);return }
      setInbounds(list=>[...list.filter(i=>i.id!==result.id),result]);setSaved(result);setConfirm(false);setCheck(null);setStep(3)
      toast.success(editing?'入站已保存；请核对配置同步状态。':'已保存为停用配置。')
    } catch (err) {
      if((err as {status?:number})?.status===409||(err as {status?:number})?.status===428) {
        setConfirm(false);setEditConflict(true)
        toast.error('入站配置已更新，草稿未保存。请对照最新配置后再修改。')
        return
      }
      toast.error(tlsRef&&!usableTls?'TLS 已准备，入站未确认保存；请先核对入站列表。':'未能确认保存，请先在入站列表核对。')
      setConfirm(false);setStep(0)
    } finally { lock.current=false;setBusy(false) }
  }
  async function verify() {
    if(!saved||!servers.some(s=>s.id===saved.server_id)||lock.current)return
    lock.current=true;setBusy(true);setCheck(null)
    try {
      const result=await apiGet<Check>(`/api/admin/sb/check?server_id=${saved.server_id}`)
      if(typeof result?.ok!=='boolean')throw new Error()
      setCheck(result)
    }catch{toast.error('无法读取此服务器的配置校验结果。')}
    finally{lock.current=false;setBusy(false)}
  }

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><Link className="text-sm text-muted-foreground underline" to={back[0]}>{back[1]}</Link><h1 className="text-xl font-semibold">节点配置向导</h1><p className="text-sm text-muted-foreground">按步骤配置已纳管服务器上的入站。连接授权与用户分配请在节点管理完成。</p></div>
      <Button size="sm" variant="outline" disabled={loading||busy||step>0} onClick={load}>重新加载</Button>
    </div>
    {editConflict&&<p role="alert">入站已改动，当前草稿未被覆盖。请记录所需变更并重新打开入站编辑。</p>}
    {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
    <Card className="space-y-4 p-4 sm:p-5">
      <ol aria-label="配置步骤" className="flex flex-wrap gap-2 text-sm">{labels.map((label,i)=><li key={label} aria-current={i===step?'step':undefined} className={i===step?'rounded-md bg-primary px-2 py-1 text-primary-foreground':'rounded-md bg-muted px-2 py-1 text-muted-foreground'}>{i+1}. {label}</li>)}</ol>
      {loading?<p role="status">正在读取已纳管资源…</p>:<>
        {step===0&&<section className="space-y-3" aria-label={labels[0]}>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant={!editing?'default':'outline'} aria-pressed={!editing} onClick={()=>start(false)}>新建配置</Button><Button size="sm" variant={editing?'default':'outline'} aria-pressed={editing} disabled={!inbounds.some(i=>servers.some(s=>s.id===i.server_id))} onClick={()=>start(true)}>编辑已有入站</Button></div>
          {editing?<label className="grid max-w-md gap-1">选择已有入站<Select value={editId} onChange={e=>selectEdit(Number(e.target.value))}><option value={0}>请选择</option>{inbounds.filter(i=>servers.some(s=>s.id===i.server_id)).map(i=><option key={i.id} value={i.id}>{i.tag}</option>)}</Select></label>:<>
            <label className="grid max-w-md gap-1">选择用途<Select value={preset.key} onChange={e=>{const p=presets.find(p=>p.key===e.target.value);if(p){setPreset(p);setTag(p.tag);setPort(String(p.port))}}}>{presets.map(p=><option value={p.key} key={p.key}>{p.title}</option>)}</Select></label>
            <label className="grid max-w-md gap-1">选择服务器<Select value={serverId} onChange={e=>{setServerId(Number(e.target.value));setTlsId(0);setCertId(0)}}><option value={0}>选择已纳管服务器</option>{servers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</Select></label>
          </>}
          {server&&<p className="text-sm">当前服务器：{server.name}</p>}
          {edit?.upstream_broken&&<p role="alert">当前入站的上游缺失。请先到入站配置修复链路，向导不会移除这项警告。</p>}
          <p className="text-sm text-muted-foreground">面板本机及特殊协议请在 <Link className="underline" to="/admin/singbox">入站配置</Link> 管理。没有服务器？<Link className="underline" to="/admin/servers">前往服务器管理</Link>。</p>
        </section>}
        {step===1&&<section className="space-y-3" aria-label={labels[1]}>
          <h2 className="font-semibold">域名与证书</h2><p className="text-sm">已绑定域名：{domain||'尚未绑定'}。</p>
          {editing?<p className="text-sm">保留已有证书、TLS 配置和传输参数；需要修改请到 <Link className="underline" to="/admin/singbox">入站配置</Link>。</p>:!needsTls?<p className="text-sm">此用途无需 TLS 证书。</p>:<>
            <p className="text-sm">只显示有效、非自签且覆盖该域名的证书。下方入口在新标签打开，处理完成后回到向导重新加载。</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2 rounded-md border p-3">
                <div className="flex items-center gap-2 text-sm font-medium"><Globe className="size-4" />域名与 DNS</div>
                <p className="text-xs text-muted-foreground">为当前服务器绑定域名，并按需同步 A / AAAA 记录。</p>
                <Button size="sm" variant="outline" asChild><Link to={server ? `/admin/servers?dns_server=${server.id}` : '/admin/servers'} target="_blank" rel="noopener noreferrer">配置域名与 DNS <ExternalLink className="size-3.5" /></Link></Button>
              </div>
              <div className="grid gap-2 rounded-md border p-3">
                <div className="flex items-center gap-2 text-sm font-medium"><ShieldCheck className="size-4" />受信证书</div>
                <p className="text-xs text-muted-foreground">在证书中心申请 ACME 证书或导入受信证书。</p>
                <Button size="sm" variant="outline" asChild><Link to="/admin/certs" target="_blank" rel="noopener noreferrer">打开证书中心 <ExternalLink className="size-3.5" /></Link></Button>
              </div>
            </div>
            <Button size="sm" variant="outline" disabled={busy || loading} onClick={load}>重新加载域名与证书</Button>
            {domain&&<><label className="grid max-w-lg gap-1">复用 TLS 配置<Select value={tlsId} onChange={e=>{setTlsId(Number(e.target.value));setCertId(0)}}><option value={0}>不复用</option>{trustedTls.map(t=><option value={t.id} key={t.id}>{t.name}</option>)}</Select></label>
            {!usableTls&&<label className="grid max-w-lg gap-1">选择受信证书<Select value={certId} onChange={e=>setCertId(Number(e.target.value))}><option value={0}>请选择证书</option>{availableCerts.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>}</>}
            {chosenCert&&<p className="text-sm">保存时会新建 TLS 配置并安排配置重建，不关闭证书验证。</p>}
          </>}
        </section>}
        {step===2&&<section className="space-y-3" aria-label={labels[2]}>
          <h2 className="font-semibold">{editing?'编辑入站':'新建停用入站'}</h2>
          <p className="text-sm">{server?.name} · {editing?edit?.type:preset.title}</p>
          <label className="grid max-w-sm gap-1">入站名称（tag）<Input value={tag} onChange={e=>setTag(e.target.value)} /></label>
          <label className="grid max-w-sm gap-1">监听端口<Input type="number" min={1} max={65535} value={port} onChange={e=>setPort(e.target.value)} /></label>
          {!validTag&&<p className="text-sm">名称不能为空，不能包含空格，也不能与已有入站重名。</p>}
          {!validPort&&<p className="text-sm">端口应为 1–65535，且不能与本机已配置的入站重复。</p>}
          <p className="text-sm">核对服务器防火墙：{['tuic','hysteria','hysteria2'].includes(editing?edit?.type||'':preset.type)?'UDP':'TCP'} {port}。向导不会修改防火墙。</p>
        </section>}
        {step===3&&saved&&<section className="space-y-3" aria-label={labels[3]}>
          <h2 className="font-semibold">入站「{saved.tag}」已保存</h2>
          {!saved.enabled&&<p className="text-sm">入站当前停用，不会提供服务。启用前请检查证书、防火墙及节点授权。</p>}
          <Button size="sm" variant="outline" disabled={busy} onClick={verify}>校验当前服务器配置</Button>
          {check&&<div role="status" className="space-y-1 text-sm"><p>{check.stage==='no-binary'?'只完成结构检查，未执行 sing-box 校验。':check.ok?'服务器配置通过校验；不代表已下发或客户端可达。':'服务器配置未通过校验。'}</p>{check.warnings?.map((warning,i)=><p key={i}>{warning}</p>)}</div>}
          <div className="flex flex-wrap gap-3 text-sm"><Link className="underline" to="/admin/nodes">去节点管理绑定</Link><Link className="underline" to="/admin/singbox">查看入站配置</Link><Button variant="outline" size="sm" onClick={()=>start(false)}>再配一个</Button></div>
        </section>}
        {step<3&&<footer className="flex flex-wrap justify-between gap-2 border-t pt-3">
          {step>0?<Button size="sm" variant="outline" disabled={busy} onClick={()=>setStep(step-1)}>上一步</Button>:<Link className="text-sm underline" to={back[0]}>取消并返回</Link>}
          {step<2?<Button size="sm" disabled={step===0?!server||(editing&&(!edit||!!edit.upstream_broken)):needsTls&&!usableTls&&!chosenCert} onClick={()=>setStep(step+1)}>下一步</Button>:<Button size="sm" disabled={!canSave||busy||editConflict} onClick={()=>setConfirm(true)}>核对并保存</Button>}
        </footer>}
      </>}
    </Card>
    {site?.steps?.length?<details className="rounded-md border p-3"><DisclosureSummary className="cursor-pointer font-medium">站点初始化检查（另行查看）</DisclosureSummary><ul className="divide-y text-sm">{site.steps.map(s=><li key={s.id} className="py-2"><strong>{s.title} · {s.done?'已就绪':'待处理'}</strong>{s.path&&allowedLinks.has(s.path)&&<Link className="ml-2 underline" to={s.path}>前往配置</Link>}<p className="text-muted-foreground">{s.detail}</p></li>)}</ul></details>:null}
    <ConfirmDialog open={confirm} loading={busy} onOpenChange={open=>{if(!lock.current)setConfirm(open)}} title={`确认保存入站「${tag.trim()}」？`} description={editing?'保存会安排后台同步；保留原高级参数、TLS 和链路。改名后请核对节点绑定。':'新入站以停用状态保存，不会自动启用。若新建 TLS，系统会安排常规配置重建。'} confirmText="确认保存" onConfirm={save}/>
  </div>
}
