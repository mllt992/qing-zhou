import { changedFields } from '@/utils/changedFields'
import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, DownloadCloud, Edit3, GripVertical, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiGet, apiList, apiPost, apiPut } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

type AudienceTarget = { scope: 'node' | 'group'; id: number; name: string }
type AudienceCounts = { nodes: Record<number, number>; groups: Record<number, number> }
type NodeMachine = { id: number; name: string; location?: string; host?: string; host_v6?: string }
type AudienceResult = { users: {user_id: number; username: string}[]; total: number; page_size: number }
export function AdminNodes() {
  const toast = useToast()
  const [nodes, setNodes] = useState<any[]>([])
  const [groups, setGroups] = useState<any[]>([])
  const [sources, setSources] = useState<any[]>([])
  const [selectedGroup, setSelectedGroup] = useState<number | 'all'>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [inbounds, setInbounds] = useState<any[]>([])
  const [machines, setMachines] = useState<NodeMachine[]>([])
  const [counts, setCounts] = useState<AudienceCounts>()
  const [toggling, setToggling] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [showTopologyIP,setShowTopologyIP]=useState(false)
  const [ackTarget,setAckTarget]=useState<{id:number;tag:string}|null>(null)
  const [ackBusy,setAckBusy]=useState(false)
  const acknowledge=async()=>{
    if(!ackTarget||ackBusy)return
    setAckBusy(true)
    try{
      await apiPost('/api/admin/sb/inbounds/'+ackTarget.id+'/ack-upstream',{})
      setInbounds(rows=>rows.map(row=>row.id===ackTarget.id?{...row,upstream_broken:false}:row))
      setAckTarget(null)
      toast.success('已确认，仅清除提示，未更改路由')
    }catch(e:unknown){toast.error(e instanceof Error?e.message:'未能清除提示')}
    finally{setAckBusy(false)}
  }
  const [mode, setMode] = useState<'nodes'|'topology'|'sources'>('nodes')
  const [reuseGroup,setReuseGroup]=useState<{id:number;name:string}|null>(null)
  const [reuseQuery,setReuseQuery]=useState('')
  const [editor, setEditor] = useState<'group'|'node'|'source'|'import'|null>(null)
  const [openedForm, setOpenedForm] = useState<Record<string,any>>({})
  const [form, setForm] = useState<Record<string,any>>({})
  const [busy, setBusy] = useState(false)
  const [orderKind, setOrderKind] = useState<'node'|'group'>('node')
  const [orderGroup, setOrderGroup] = useState<number | null>(null)
  const [expectedOrder, setExpectedOrder] = useState<number[]>([])
  const [dragged, setDragged] = useState<number | null>(null)
  const [orderOpen, setOrderOpen] = useState(false)
  const [draftOrder, setDraftOrder] = useState<number[]>([])
  const [orderBusy, setOrderBusy] = useState(false)
  const [audience, setAudience] = useState<AudienceTarget | null>(null)
  const [audiencePage, setAudiencePage] = useState(1)
  const [audienceResult, setAudienceResult] = useState<AudienceResult>()
  const [audienceError, setAudienceError] = useState(false)
  const [audienceRetry, setAudienceRetry] = useState(0)
  const [syncingSources, setSyncingSources] = useState<number[]>([])
  useEffect(() => {
    if (!audience) return
    const ctl = new AbortController()
    setAudienceResult(undefined)
    setAudienceError(false)
    apiGet<AudienceResult>(`/api/admin/stats/audience?scope=${audience.scope}&id=${audience.id}&page=${audiencePage}`, { signal: ctl.signal })
      .then(response => { if (!ctl.signal.aborted) response ? setAudienceResult(response) : setAudienceError(true) })
      .catch(() => { if (!ctl.signal.aborted) setAudienceError(true) })
    return () => ctl.abort()
  }, [audience, audiencePage, audienceRetry])
  const openAudience = (scope: AudienceTarget['scope'], id: number, name: string) => {
    setAudiencePage(1)
    setAudience({scope, id, name})
  }
  const [deleteTarget, setDeleteTarget] = useState<{name:string,path:string,id:number}|null>(null)
  const show = (type:NonNullable<typeof editor>, data?:any) => {
    setEditor(type)
    const group_ids = selectedGroup === 'all' ? [] : [selectedGroup]
    const initial = data ? { ...data, group_ids: data.group_ids || [] } : { name: '', enabled: true, group_ids, type: 'self_built', output_v4: true, output_v6: true, sort_order: 0 }
    setOpenedForm(initial)
    setForm(initial)
  }
  const openOrder = (kind: 'node'|'group' = 'node', groupId: number | null = null) => {
    const list = kind === 'group' ? groups : groupId === null ? nodes : nodes.filter(n => groupMatches(n, groupId))
    const ids = list.map(n => n.id)
    setOrderKind(kind)
    setOrderGroup(groupId)
    setExpectedOrder(ids)
    setDraftOrder(ids)
    setDragged(null)
    setOrderOpen(true)
  }
  const moveDraftById = (source: number, target: number) => setDraftOrder(ids => {
    const from = ids.indexOf(source), to = ids.indexOf(target)
    if (from < 0 || to < 0 || from === to) return ids
    const next = [...ids]
    next.splice(from, 1); next.splice(to, 0, source)
    return next
  })
  const moveNode = (index: number, step: number) => setDraftOrder(ids => {
    const next = [...ids], to = index + step
    if (to < 0 || to >= next.length) return ids
    ;[next[index], next[to]] = [next[to], next[index]]
    return next
  })
  const saveOrder = async () => {
    if (orderBusy || !draftOrder.length) return
    setOrderBusy(true)
    try {
      await apiPost(orderKind === 'group' ? '/api/admin/node-groups/reorder' : '/api/admin/nodes/reorder', { ids: draftOrder, expected_ids: expectedOrder, ...(orderGroup !== null ? { group_id: orderGroup } : {}) })
      setOrderOpen(false)
      toast.success(orderKind === 'group' ? '已保存分组顺序' : '已保存节点顺序')
      await load()
    } catch (e: any) { toast.error(e?.message || '保存节点排序失败') }
    finally { setOrderBusy(false) }
  }
  const set = (key:string, value:any) => setForm(f=>({...f,[key]:value}))
  const save = async () => {
    if (!editor) return
    const name = String(form.name||'').trim()
    if (editor!=='import'&&!name&&!(editor==='node' && !form.id && form.type==='external' && String(form.share_link||'').trim())) return toast.error('请填写名称。')
    if (editor==='node'&&form.type==='self_built'&&!form.inbound_tag) return toast.error('请选择入口入站。')
    if ((editor==='import'||editor==='node'&&form.type==='external')&&!String(form.share_link||'').trim()) return toast.error('请填写分享链接。')
    if (editor==='group' && !Number.isSafeInteger(Number(form.sort_order||0))) return toast.error('排序必须为整数。')
    if (editor==='source'&&!String(form.url||'').trim()) return toast.error('请填写订阅地址。')
    setBusy(true)
    try {
      if (editor==='import') {
        const res = await apiPost<{imported:number}>('/api/admin/nodes/import',{links:form.share_link,group_ids:form.group_ids||[]})
        if (!res?.imported) return toast.error('没有成功导入的节点，请检查链接格式。')
        toast.success(`已导入 ${res.imported} 个节点`)
      } else {
        const path = {group:'/api/admin/node-groups',node:'/api/admin/nodes',source:'/api/admin/node-sources'}[editor]
        const toPayload = (form: Record<string, any>) => {
          const name = String(form.name || '').trim()
          if (editor === 'group') return { name, description: form.description || '', sort_order: Number(form.sort_order || 0) }
          if (editor === 'source') return { name, url: String(form.url || '').trim(), enabled: form.enabled !== false, group_ids: form.group_ids || [] }
          return {
            name, type: form.type, remark: form.remark || '', enabled: form.enabled !== false,
            group_ids: form.group_ids || [], source_id: form.source_id || 0,
            ...(form.type === 'self_built' ? {
              protocol: inbounds.find(i => i.tag === form.inbound_tag)?.type || form.protocol,
              inbound_tag: form.inbound_tag, route_upstream_inbound_id: form.route_upstream_inbound_id || 0,
              output_v4: form.output_v4 !== false, output_v6: form.output_v6 !== false,
            } : { protocol: form.protocol || '', share_link: form.share_link || '' }),
          }
        }
        const body = toPayload(form)
        if (form.id) {
          // Group editing has a full-replacement API. Node and source PUTs merge missing fields.
          const patch = editor === 'group' ? body : changedFields(body, toPayload(openedForm))
          if (!Object.keys(patch).length) return toast.info('没有需要保存的修改')
          await apiPut(path + '/' + form.id, patch)
        } else await apiPost(path, body)
        toast.success('已保存')
      }
      setEditor(null)
      await load()
    } catch (e:any) { toast.error(e?.message||'提交失败') }
    finally { setBusy(false) }
  }

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [nRes, gRes, sRes, inRes, machineRes, countRes] = await Promise.allSettled([
        apiList<any>('/api/admin/nodes'),
        apiList<any>('/api/admin/node-groups'),
        apiList<any>('/api/admin/node-sources'),
        apiList<any>('/api/admin/inbounds'),
        apiList<NodeMachine>('/api/admin/servers'),
        apiGet<AudienceCounts>('/api/admin/stats/audience/counts'),
      ])
      if (nRes.status === 'fulfilled') setNodes(nRes.value)
      else throw nRes.reason
      if (gRes.status === 'fulfilled') setGroups(gRes.value)
      if (sRes.status === 'fulfilled') setSources(sRes.value)
      setInbounds(inRes.status==='fulfilled'?inRes.value:[])
      setMachines(machineRes.status === 'fulfilled' ? machineRes.value : [])
      setCounts(countRes.status === 'fulfilled' && countRes.value?.nodes && countRes.value?.groups ? countRes.value : undefined)
    } catch (e: any) {
      setError(e?.message || '加载节点与分组失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const groupMatches = (node: any, id: number) => node.group_id === id || (node.group_ids || []).includes(id)
  const visibleNodes = nodes.filter(n =>
    (selectedGroup === 'all' || groupMatches(n, selectedGroup)) &&
    (!query.trim() || [n.name,n.protocol,n.remark,n.inbound_tag].some(x=>String(x||'').toLowerCase().includes(query.trim().toLowerCase()))))
  const selectedGroupName = groups.find(g => g.id === selectedGroup)?.name || '当前分组'
  const groupsByID = new Map(groups.map(g => [g.id, g]))
  const groupBuckets = new Map<number, typeof nodes>()
  const ungrouped: typeof nodes = []
  const unmapped: typeof nodes = []
  if (selectedGroup === 'all') {
    for (const node of visibleNodes) {
      const membership = Array.from(new Set<number>([node.group_id, ...(node.group_ids || [])])).filter(id => id > 0)
      const ids = membership.filter(id => groupsByID.has(id))
      if (ids.length === 0) (membership.length ? unmapped : ungrouped).push(node)
      for (const id of ids) {
        const bucket = groupBuckets.get(id) || []
        bucket.push(node)
        groupBuckets.set(id, bucket)
      }
    }
  }
  const displayGroups = selectedGroup === 'all'
    ? [...groups.filter(g => groupBuckets.has(g.id)).map(g => ({ key: g.id, name: g.name, items: groupBuckets.get(g.id)! })),
      ...(ungrouped.length ? [{ key: 'ungrouped', name: '未分组', items: ungrouped }] : []),
      ...(unmapped.length ? [{ key: 'unmapped', name: '分组不可用', items: unmapped }] : [])]
    : [{ key: selectedGroup, name: selectedGroupName, items: visibleNodes }]

  const brokenInbound=(node:any)=>{
    if(node.type==='external'||node.enabled===false||node.route_upstream_broken)return
    let hop=inboundsByTag.get(node.inbound_tag)
    const visited=new Set<number>()
    while(hop?.enabled&&!visited.has(hop.id)){
      if(hop.upstream_broken)return hop
      const next=(!visited.size&&node.route_upstream_inbound_id)||hop.upstream_inbound_id
      visited.add(hop.id)
      hop=inbounds.find(row=>row.id===next)
    }
  }
  const trace = (n:any, showAddress=false) => {
    if (n.type==='external') return ['外部来源','实际链路不可见']
    if (n.enabled===false) return ['节点已停用']
    if (n.route_upstream_broken) return ['引用的落地不可用']
    const path:string[] = [], seen = new Set<number>()
    let cur=inbounds.find(i=>i.tag===n.inbound_tag)
    if (!cur) return ['入口配置不可用']
    while (cur) {
      if (seen.has(cur.id)) return [...path,'检测到循环']
      seen.add(cur.id)
      const machine=machinesByID.get(cur.server_id)
      const addresses=[...new Set([machine?.host,machine?.host_v6].filter(Boolean))]
      path.push(cur.tag+(showAddress&&addresses.length?' · '+addresses.join(' / '):''))
      if (!cur.enabled) return [...path,'入站已停用']
      if (cur.upstream_broken) return [...path,'引用的落地不可用']
      const next=(path.length===1&&n.route_upstream_inbound_id)||cur.upstream_inbound_id
      if (!next) return [...path,cur.egress_id?'代理出口':'直连出网']
      cur=inbounds.find(i=>i.id===next)
    }
    return [...path,'落地配置不可用']
  }
  const machinesByID = new Map(machines.map(machine => [machine.id, machine]))
  const inboundsByTag = new Map(inbounds.map(inbound => [inbound.tag, inbound]))
  const inboundUse = new Map<string, number>()
  for (const node of nodes) {
    if (node.inbound_tag) inboundUse.set(node.inbound_tag, (inboundUse.get(node.inbound_tag) || 0) + 1)
  }
  const reuseCatalog=inbounds.filter(i=>i.enabled&&nodes.some(node=>node.type==='self_built'&&node.inbound_tag===i.tag))
  const reuseMatches=reuseCatalog.filter(i=>[i.tag,i.type,i.listen_port,machinesByID.get(i.server_id)?.name].join(' ').toLowerCase().includes(reuseQuery.trim().toLowerCase()))
  const toggleNode = async (node: any, enabled: boolean) => {
    if (toggling !== null) return
    setToggling(node.id)
    try {
      await apiPut('/api/admin/nodes/' + node.id, { enabled })
      setNodes(current => current.map(entry => entry.id === node.id ? { ...entry, enabled } : entry))
      // The old count describes the old access state. It must not appear to
      // be the count for the newly enabled or disabled node during refresh.
      setCounts(undefined)
      apiGet<AudienceCounts>('/api/admin/stats/audience/counts')
        .then(next => setCounts(next?.groups && next?.nodes ? next : undefined)).catch(() => {})
      toast.success(enabled ? '节点已启用' : '节点已停用')
    } catch (e: any) {
      toast.error(e?.message || '切换节点状态失败')
    } finally {
      setToggling(null)
    }
  }
  const audienceLabel = (scope: 'nodes' | 'groups', id: number) => counts
    ? `可用用户 ${counts[scope][id] ?? 0}` : '可用用户'
  if (loading && nodes.length === 0) return <LoadingState text="加载节点与分组…" />
  if (error && nodes.length === 0) return <ErrorState message={error} onRetry={load} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">节点与分组</h1>
          <p className="text-xs text-muted-foreground">按分组定位订阅节点，维护节点分组与外部订阅源</p>
        </div>
        <Button variant="outline" size="sm" onClick={load}>
          <RefreshCw className="h-3.5 w-3.5" /> 刷新
        </Button>
      </div>

      <Tabs value={mode} onValueChange={v=>setMode(v as typeof mode)}>
        <TabsList>
          <TabsTrigger value="nodes">节点与分组 ({nodes.length})</TabsTrigger>
          <TabsTrigger value="topology">链路拓扑</TabsTrigger>
          <TabsTrigger value="sources">订阅源 ({sources.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="nodes" className="space-y-4">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['全部节点', nodes.length], ['启用节点', nodes.filter(n => n.enabled !== false).length],
              ['节点分组', groups.length], ['关联入站', new Set(nodes.map(n => n.inbound_tag).filter(Boolean)).size],
            ].map(([label, value]) => (
              <Card key={label} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 px-3 py-2.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums leading-none">{value}</dd>
              </Card>
            ))}
          </dl>
          <Card className="space-y-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="搜索节点" placeholder="名称、协议或入口" className="h-8 min-w-0 flex-1 sm:max-w-60" value={query} onChange={e=>setQuery(e.target.value)}/>
              <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                <Button variant="outline" size="sm" onClick={()=>show('group')}><Plus size={14}/>添加分组</Button>
                <Button variant="outline" size="sm" disabled={groups.length < 2} onClick={()=>openOrder('group')}>分组排序</Button>
                <Button variant="outline" size="sm" disabled={nodes.length < 2} onClick={()=>openOrder()}>全局排序</Button>
                {selectedGroup !== 'all' && <Button size="sm" variant="outline" disabled={nodes.filter(n=>groupMatches(n, selectedGroup)).length < 2} onClick={()=>openOrder('node',selectedGroup)}>组内节点排序</Button>}
                <Button variant="outline" size="sm" onClick={()=>show('import')}>批量导入</Button>
                <Button size="sm" onClick={()=>show('node')}><Plus size={14}/>添加节点</Button>
              </div>
            </div>
            <nav aria-label="节点分组" className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2">
              {[{id:'all' as const,name:'全部节点'}, ...groups].map(g=>(
                <button key={g.id} type="button" onClick={()=>setSelectedGroup(g.id)} aria-pressed={selectedGroup === g.id}
                  className={`max-w-full break-words rounded-md border px-2.5 py-1.5 text-xs outline-offset-2 ${selectedGroup === g.id ? 'border-primary/30 bg-primary/10 font-semibold text-primary' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                  {g.name}
                </button>
              ))}
            </nav>
          </Card>

          {visibleNodes.length === 0 && selectedGroup === 'all' ? (
            <EmptyState title={query.trim() ? '没有符合条件的节点' : '当前分组下暂无节点'} />
          ) : (
            <div className="space-y-3">
              {displayGroups.map(group => {
                const configured = typeof group.key === 'number' ? groupsByID.get(group.key) : undefined
                const groupSize = configured ? nodes.filter(n => groupMatches(n, configured.id)).length : group.items.length
                return (
                  <details key={group.key} open className="rounded-xl border border-border bg-card">
                    <DisclosureSummary className="rounded-t-xl border-b border-border bg-muted/35 px-3 py-2 text-sm font-semibold">
                      <span className="min-w-0 break-words">{group.name}</span>
                      <Badge variant="outline" className="ml-auto shrink-0 tabular-nums">{group.items.length} 个</Badge>
                    </DisclosureSummary>
                    {configured && <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
                      <span className="min-w-0 text-xs text-muted-foreground">{configured.description}</span>
                      <div className="ml-auto flex flex-wrap gap-1">
                        <Button variant="ghost" size="sm" aria-label={`分组 ${configured.name} 的可用用户`} onClick={()=>openAudience('group', configured.id, configured.name)}>{audienceLabel('groups',configured.id)}</Button>
                        <Button size="sm" variant="outline" aria-label={`添加节点到 ${configured.name}`} onClick={()=>show('node',{name:'',type:'self_built',enabled:true,output_v4:true,output_v6:true,group_ids:[configured.id]})}>添加节点</Button>
                        <Button size="sm" variant="outline" aria-label={`复用入口到 ${configured.name}`} disabled={!reuseCatalog.length} onClick={()=>{setReuseQuery('');setReuseGroup(configured)}}>复用入口</Button>
                        {selectedGroup === 'all' && <Button size="sm" variant="ghost" disabled={groupSize < 2} onClick={()=>openOrder('node', configured.id)}><GripVertical className="size-3.5"/>组内排序</Button>}
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`编辑分组 ${configured.name}`} onClick={()=>show('group', configured)}><Edit3 className="size-3.5"/></Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`删除分组 ${configured.name}`} onClick={()=>setDeleteTarget({name:configured.name,path:'/api/admin/node-groups',id:configured.id})}><Trash2 className="size-3.5 text-[var(--status-danger)]"/></Button>
                      </div>
                    </div>}
                    {group.items.length === 0 ? <EmptyState title={query.trim() ? '没有符合条件的节点' : '当前分组下暂无节点'} /> :
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-2.5 p-3">
                        {group.items.map(n => {
                          const entry = inboundsByTag.get(n.inbound_tag)
                          const entryMachine = machinesByID.get(entry?.server_id)
                          const enabled = n.enabled !== false
                          const reuse = n.inbound_tag ? inboundUse.get(n.inbound_tag) || 0 : 0
                          const groupOrder = configured?.id ?? null
                          return (
                            <article key={n.id} aria-label={n.name} className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-background p-3 text-xs shadow-sm">
                              <div className="flex min-w-0 items-start justify-between gap-2">
                                <h3 className="min-w-0 break-words text-sm font-semibold">{n.name}</h3>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <Badge variant={enabled ? 'ok' : 'default'}>{enabled ? '启用' : '停用'}</Badge>
                                  <Switch checked={enabled} disabled={toggling !== null} aria-label={`节点 ${n.name} 启用状态`} onCheckedChange={value => void toggleNode(n, value)}/>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant="outline">{n.type === 'external' ? '外部' : '自建'}</Badge>
                                {n.protocol && <Badge variant="outline">{n.protocol.toUpperCase()}</Badge>}
                                {n.type === 'self_built' && <>
                                  <Badge variant={n.output_v4 === false ? 'default' : 'ok'}>IPv4 {n.output_v4 === false ? '关闭' : '开启'}</Badge>
                                  <Badge variant={n.output_v6 === false ? 'default' : 'ok'}>IPv6 {n.output_v6 === false ? '关闭' : '开启'}</Badge>
                                </>}
                                {reuse > 1 && <Badge variant="outline">入口复用 ×{reuse}</Badge>}
                              </div>
                              {entry && <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
                                <span>入站 <strong className="break-all font-medium text-foreground">{entry.tag}</strong></span>
                                <span>机器 <strong className="font-medium text-foreground">{entryMachine?.name || (entry.server_id ? `服务器 #${entry.server_id}` : '面板本机')}</strong></span>
                              </div>}
                              <ol aria-label={n.name + ' 转发路径'} className="flex flex-wrap items-center gap-1.5 rounded-md border border-primary/10 bg-primary/5 p-2">
                                {trace(n).map((hop, i) => {
                                  const inbound = inboundsByTag.get(hop)
                                  const machine = machinesByID.get(inbound?.server_id)
                                  return <li key={i} className="flex min-w-0 items-center gap-1.5">
                                    {i > 0 && <ArrowRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true"/>}
                                    <span className="min-w-0 break-words"><span className="mr-1 text-muted-foreground">{inbound ? i === 0 ? '入口' : '转发' : ''}</span><strong className="font-medium">{machine?.location || machine?.name || hop}</strong></span>
                                  </li>
                                })}
                              </ol>
                              <div className="mt-auto flex flex-wrap items-center justify-between gap-1 border-t border-border pt-1.5">
                                <Button size="sm" variant="ghost" className="px-1.5 text-muted-foreground" disabled={(configured ? groupSize : nodes.length) < 2} onClick={()=>openOrder('node', groupOrder)}><GripVertical className="size-3.5"/>排序</Button>
                                <div className="ml-auto flex flex-wrap items-center gap-1">
                                  <Button size="sm" variant="ghost" aria-label={`节点 ${n.name} 的可用用户`} onClick={()=>openAudience('node', n.id, n.name)}>{audienceLabel('nodes', n.id)}</Button>
                                  <Button size="sm" variant="outline" onClick={()=>show('node', n)}>编辑</Button>
                                  <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`删除节点 ${n.name}`} onClick={()=>setDeleteTarget({name:n.name,path:'/api/admin/nodes',id:n.id})}><Trash2 className="size-3.5 text-[var(--status-danger)]"/></Button>
                                </div>
                              </div>
                            </article>
                          )
                        })}
                      </div>}
                  </details>
                )
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="topology" className="space-y-3">
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">当前节点组<Select containerClassName="max-w-56" value={String(selectedGroup)} onChange={e=>setSelectedGroup(e.target.value==='all'?'all':Number(e.target.value))}><option value="all">全部节点</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select></label><label className="flex items-center gap-2 text-sm"><Switch checked={showTopologyIP} onCheckedChange={setShowTopologyIP} />显示链路地址</label><Button variant="ghost" onClick={()=>setMode('nodes')}>返回节点列表</Button></div>
            <div className="divide-y divide-border">{visibleNodes.map(n=>{ const broken=brokenInbound(n); return <article key={n.id} className="space-y-1.5 py-2.5"><strong className="text-sm">{n.name}</strong><ol aria-label={n.name+' 链路方向'} className="flex flex-wrap items-center gap-1.5">{trace(n,showTopologyIP).map((hop,i)=><li key={i} className="flex items-center gap-1.5 break-all text-xs">{i>0&&<ArrowRight size={13} aria-hidden="true"/>}<span className="rounded-md bg-muted px-2 py-1">{hop}</span></li>)}</ol>{broken&&<Button size="sm" variant="outline" aria-label={'确认已知晓落地断开：'+broken.tag} onClick={()=>setAckTarget(broken)}>已知晓</Button>}</article>})}</div>
            {!visibleNodes.length&&<EmptyState title="当前分组下暂无链路"/>}
          </Card>
        </TabsContent>

        <TabsContent value="sources" className="space-y-4">
          <div className="flex justify-end"><Button size="sm" onClick={()=>show('source')}><Plus size={14}/>添加订阅源</Button></div>
          {sources.length === 0 ? (
            <EmptyState title="暂无外部订阅源" />
          ) : (
            <Card className="divide-y divide-border">
              {sources.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{s.name}</div>
                    <div className="text-muted-foreground">{s.enabled===false?'已停用':'已启用'} · {s.last_fetched ? `上次拉取 ${new Date(s.last_fetched*1000).toLocaleString('zh-CN')} · ${s.last_count||0} 个节点`:'从未拉取'}</div>
                    {s.last_error&&<p className="text-[var(--status-danger)]">上次拉取失败</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={syncingSources.includes(s.id)}
                      onClick={async () => {
                        if (syncingSources.includes(s.id)) return
                        setSyncingSources(prev=>[...prev,s.id])
                        try {
                          const result = await apiPost<{imported:number}>(`/api/admin/node-sources/${s.id}/fetch`)
                          if (typeof result?.imported !== 'number') toast.error('同步结果未确认，请刷新后核对。')
                          else toast.success(`「${s.name}」已同步 ${result.imported} 个节点`)
                        } catch {
                          toast.error('订阅源同步失败，请检查订阅地址和服务状态。')
                        } finally {
                          await load()
                          setSyncingSources(prev=>prev.filter(id=>id!==s.id))
                        }
                      }}
                    >
                      <DownloadCloud className="h-3.5 w-3.5" /> {syncingSources.includes(s.id)?'正在同步…':'立即同步'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={()=>show('source',s)}>编辑</Button>
                    <Button variant="ghost" size="icon" aria-label={`删除订阅源 ${s.name}`} onClick={()=>setDeleteTarget({name:s.name,path:'/api/admin/node-sources',id:s.id})}><Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]"/></Button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </TabsContent>
      </Tabs>
      <Sheet open={audience != null} onOpenChange={open => { if (!open) setAudience(null) }}>
        <SheetContent size="md">
          <SheetHeader><SheetTitle>{audience?.name} · 可用用户</SheetTitle><SheetDescription>仅显示当前实际具备访问权限的用户；不代表已产生流量。</SheetDescription></SheetHeader>
          <SheetBody className="space-y-2">
            {audienceError ? <div role="status">读取可用用户失败。 <Button size="sm" variant="outline" onClick={()=>setAudienceRetry(r=>r+1)}>重试</Button></div> : !audienceResult ? <p role="status">正在读取权限…</p> : audienceResult.total === 0 ? <p>暂无具备访问权限的用户</p> : <ul className="divide-y">{audienceResult.users.map(user=><li key={user.user_id} className="py-1.5">{user.username || '用户 #' + user.user_id}</li>)}</ul>}
          </SheetBody>
          {audienceResult && <SheetFooter><span className="text-sm text-muted-foreground">共 {audienceResult.total} 人 · 第 {audiencePage} 页</span><Button variant="outline" size="sm" disabled={audiencePage<=1} onClick={()=>setAudiencePage(p=>p-1)}>上一页</Button><Button variant="outline" size="sm" disabled={audiencePage*audienceResult.page_size>=audienceResult.total} onClick={()=>setAudiencePage(p=>p+1)}>下一页</Button></SheetFooter>}
        </SheetContent>
      </Sheet>
      <Sheet open={orderOpen} onOpenChange={open => { if (!orderBusy) setOrderOpen(open) }}>
        <SheetContent size="md">
          <SheetHeader><SheetTitle>{orderKind==='group'?'分组排序':orderGroup===null?'节点全局排序':'组内节点排序'}</SheetTitle><SheetDescription>{orderKind==='group'?'调整全部分组的展示顺序，不改成员。':orderGroup===null?'按完整节点列表排序，不受搜索或分组筛选影响；影响订阅顺序。':'参与排序的是本组全部节点，不受搜索影响；其他节点位置不变。多组共用节点采用同一全局顺序。'} 可拖动或使用上移、下移；保存前不会变更。</SheetDescription></SheetHeader>
          <SheetBody className="space-y-1">
            {draftOrder.map((id, index) => {
              const name = (orderKind==='group'?groups:nodes).find(n => n.id === id)?.name || '#' + id
              return <div key={id} draggable={!orderBusy} onDragStart={e=>{setDragged(id);e.dataTransfer.setData('text/plain',String(id))}} onDragEnd={()=>setDragged(null)} onDragOver={e=>{if(dragged!==null&&!orderBusy)e.preventDefault()}} onDrop={e=>{e.preventDefault();if(dragged!==null&&!orderBusy)moveDraftById(dragged,id);setDragged(null)}} className="flex min-w-0 cursor-grab items-center gap-2 border-b py-1"><span className="tabular-nums text-xs text-muted-foreground">{index+1}</span><span className="min-w-0 grow break-words">{name}</span><Button size="icon" variant="ghost" aria-label={'上移 '+name} disabled={orderBusy || index===0} onClick={()=>moveNode(index,-1)}><ArrowUp size={14}/></Button><Button size="icon" variant="ghost" aria-label={'下移 '+name} disabled={orderBusy || index===draftOrder.length-1} onClick={()=>moveNode(index,1)}><ArrowDown size={14}/></Button></div>
            })}
          </SheetBody>
          <SheetFooter><Button variant="outline" disabled={orderBusy} onClick={()=>setOrderOpen(false)}>取消</Button><Button disabled={orderBusy || !draftOrder.length} onClick={saveOrder}>{orderKind==='group'?'保存分组顺序':orderGroup===null?'保存全局顺序':'保存组内顺序'}</Button></SheetFooter>
        </SheetContent>
      </Sheet>
      <ConfirmDialog open={!!ackTarget} onOpenChange={open=>{if(!open&&!ackBusy)setAckTarget(null)}} title="确认已知晓落地断开？" description="仅清除该入站的提示，不更改配置或连线。请另行确认是否需要重新选择落地。" confirmText="确认已知晓" loading={ackBusy} onConfirm={acknowledge} />
      <Sheet open={!!reuseGroup} onOpenChange={open=>{if(!open)setReuseGroup(null)}}>
        <SheetContent size="md">
          <SheetHeader><SheetTitle>复用入口：{reuseGroup?.name}</SheetTitle><SheetDescription>复用已使用的入口配置，不复制凭据，也不覆盖原节点。选择入口后可为新节点单独指定落地。</SheetDescription></SheetHeader>
          <SheetBody className="space-y-3">
            <label className="grid gap-1.5 text-sm">搜索入口<Input value={reuseQuery} onChange={e=>setReuseQuery(e.target.value)} placeholder="标签、服务器、协议或端口" /></label>
            {reuseMatches.length?<ul className="space-y-2">{reuseMatches.map(entry=><li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
              <span>{entry.tag} · {machinesByID.get(entry.server_id)?.name||(!entry.server_id?'本机':'服务器 #'+entry.server_id)} · {entry.type}{entry.listen_port?' :'+entry.listen_port:''}</span>
              <Button size="sm" variant="outline" aria-label={`使用入口 ${entry.tag}`} onClick={()=>{
                if(!reuseGroup)return
                show('node',{name:entry.tag+' · 新线路',type:'self_built',enabled:true,output_v4:true,output_v6:true,inbound_tag:entry.tag,route_upstream_inbound_id:0,group_ids:[reuseGroup.id]})
                setReuseGroup(null)
              }}>使用入口</Button>
            </li>)}</ul>:<EmptyState title="没有匹配的可复用入口" />}
          </SheetBody>
        </SheetContent>
      </Sheet>
      <Sheet open={!!editor} onOpenChange={open=>{if(!open&&!busy)setEditor(null)}}>
        <SheetContent size="md">
          <SheetHeader><SheetTitle>{editor==='import'?'批量导入节点':(form.id?'编辑':'添加')+({node:'节点',group:'分组',source:'订阅源'}[editor as 'node'|'group'|'source']||'')}</SheetTitle><SheetDescription>修改完成后保存，或返回当前列表。</SheetDescription></SheetHeader>
          <SheetBody className="space-y-3">
            {editor!=='import'&&<label className="grid gap-1.5 text-sm">名称<Input value={form.name||''} placeholder={editor==='node' && !form.id && form.type==='external' ? '留空从分享链接读取' : undefined} onChange={e=>set('name',e.target.value)}/></label>}
            {editor==='group'&&<><label className="grid gap-1.5 text-sm">描述<Textarea value={form.description||''} onChange={e=>set('description',e.target.value)}/></label><label className="grid gap-1.5 text-sm">排序<Input type="number" value={form.sort_order??0} onChange={e=>set('sort_order',e.target.value)}/></label>{form.is_ai&&<p className="text-sm text-muted-foreground">历史 AI 分组。保存不会变更原有路由。</p>}</>}
            {editor==='source'&&<label className="grid gap-1.5 text-sm">订阅 URL<Input type="url" autoComplete="off" value={form.url||''} onChange={e=>set('url',e.target.value)}/></label>}
            {editor==='node'&&<>
              <label className="grid gap-1.5 text-sm">节点类型<Select disabled={!!form.id} value={form.type||'self_built'} onChange={e=>set('type',e.target.value)}><option value="self_built">自建节点</option><option value="external">外部节点</option></Select></label>
              <label className="grid gap-1.5 text-sm">备注<Input value={form.remark||''} onChange={e=>set('remark',e.target.value)}/></label>
              {form.type==='self_built'&&<><label className="grid gap-1.5 text-sm">入口入站<Select value={form.inbound_tag||''} onChange={e=>setForm(f=>({...f,inbound_tag:e.target.value,route_upstream_inbound_id:0}))}><option value="">请选择</option>{form.inbound_tag && !inbounds.some(i=>i.tag===form.inbound_tag) && <option value={form.inbound_tag}>原入口：{form.inbound_tag}（不可用）</option>}{inbounds.map(i=><option key={i.id} value={i.tag}>{i.tag} · {String(i.type||'').toUpperCase()}</option>)}</Select></label>
                <label className="grid gap-1.5 text-sm">落地入站<Select value={String(form.route_upstream_inbound_id||0)} onChange={e=>set('route_upstream_inbound_id',Number(e.target.value))}><option value="0">继承入口</option>{!!form.route_upstream_inbound_id && !inbounds.some(i=>i.id===form.route_upstream_inbound_id&&i.tag!==form.inbound_tag&&i.enabled&&i.type!=='mixed') && <option value={form.route_upstream_inbound_id}>原落地 #{form.route_upstream_inbound_id}（不可用）</option>}{inbounds.filter(i=>i.tag!==form.inbound_tag&&i.enabled&&i.type!=='mixed').map(i=><option key={i.id} value={i.id}>{i.tag}</option>)}</Select></label>
                {['v4','v6'].map(k=><div key={k} className="flex items-center justify-between text-sm">发布 IP{k}<Switch aria-label={'发布 IP'+k} checked={form['output_'+k]!==false} onCheckedChange={v=>set('output_'+k,v)}/></div>)}
              </>}
            </>}
            {(editor==='node'&&form.type==='external'||editor==='import')&&<label className="grid gap-1.5 text-sm">分享链接<Textarea rows={editor==='import'?6:3} value={form.share_link||''} onChange={e=>set('share_link',e.target.value)} autoComplete="off"/></label>}
            {(editor==='node'||editor==='source')&&<div className="flex items-center justify-between text-sm">启用<Switch aria-label="启用" checked={form.enabled!==false} onCheckedChange={v=>set('enabled',v)}/></div>}
            {editor!=='group'&&<fieldset className="flex flex-wrap gap-2"><legend className="mb-1 text-sm">关联节点分组</legend>{groups.map(g=><label key={g.id} className="flex items-center gap-1 rounded border px-2 py-1 text-sm"><input type="checkbox" checked={(form.group_ids||[]).includes(g.id)} onChange={e=>set('group_ids',e.target.checked?[...(form.group_ids||[]),g.id]:(form.group_ids||[]).filter((id:number)=>id!==g.id))}/>{g.name}</label>)}</fieldset>}
          </SheetBody>
          <SheetFooter><Button variant="outline" disabled={busy} onClick={()=>setEditor(null)}>返回列表</Button><Button disabled={busy} onClick={save}>{editor==='import'?'确认导入':'保存'}</Button></SheetFooter>
        </SheetContent>
      </Sheet>
      <ConfirmDialog open={!!deleteTarget} onOpenChange={o=>{if(!o&&!busy)setDeleteTarget(null)}} title={`确认删除「${deleteTarget?.name||''}」？`} description="此操作会删除这条记录，请核对所选内容。" loading={busy} destructive onConfirm={async()=>{
        if(!deleteTarget||busy)return
        setBusy(true)
        try{await apiDelete(deleteTarget.path+'/'+deleteTarget.id);if(deleteTarget.path.endsWith('node-groups')&&selectedGroup===deleteTarget.id)setSelectedGroup('all');setDeleteTarget(null);toast.success('已删除');await load()}
        catch(e:any){toast.error(e?.message||'删除失败')}finally{setBusy(false)}
      }}/>

    </div>
  )
}
