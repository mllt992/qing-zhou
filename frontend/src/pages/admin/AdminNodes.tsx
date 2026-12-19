import { DisclosureSummary } from '@/components/shared/DisclosureSummary'
import { useEffect, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, DownloadCloud, Edit3, Plus, RefreshCw, Trash2 } from 'lucide-react'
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
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'nodes'|'topology'|'sources'>('nodes')
  const [editor, setEditor] = useState<'group'|'node'|'source'|'import'|null>(null)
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
    setForm(data ? {...data, group_ids:data.group_ids||[]} : {name:'', enabled:true, group_ids, type:'self_built',output_v4:true,output_v6:true,sort_order:0})
  }
  const openOrder = (kind: 'node'|'group' = 'node', groupId: number | null = null) => {
    const list = kind === 'group' ? groups : groupId === null ? nodes : nodes.filter(n => (n.group_ids || []).includes(groupId))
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
        const body = editor==='group' ? {name,description:form.description||'',sort_order:Number(form.sort_order||0)}
          : editor==='source' ? {name,url:String(form.url||'').trim(),enabled:form.enabled!==false,group_ids:form.group_ids||[]}
          : {name,type:form.type,remark:form.remark||'',enabled:form.enabled!==false,group_ids:form.group_ids||[],source_id:form.source_id||0,
            ...(form.type==='self_built'?{protocol:inbounds.find(i=>i.tag===form.inbound_tag)?.type||form.protocol,inbound_tag:form.inbound_tag,route_upstream_inbound_id:form.route_upstream_inbound_id||0,output_v4:form.output_v4!==false,output_v6:form.output_v6!==false}
            :{protocol:form.protocol||'',share_link:form.share_link||''})}
        if (form.id) await apiPut(path+'/'+form.id,body);else await apiPost(path,body)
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
      const [nRes, gRes, sRes, inRes] = await Promise.allSettled([
        apiList<any>('/api/admin/nodes'),
        apiList<any>('/api/admin/node-groups'),
        apiList<any>('/api/admin/node-sources'),
        apiList<any>('/api/admin/inbounds'),
      ])
      if (nRes.status === 'fulfilled') setNodes(nRes.value)
      else throw nRes.reason
      if (gRes.status === 'fulfilled') setGroups(gRes.value)
      if (sRes.status === 'fulfilled') setSources(sRes.value)
      setInbounds(inRes.status==='fulfilled'?inRes.value:[])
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

  const trace = (n:any) => {
    if (n.type==='external') return ['外部来源','实际链路不可见']
    if (n.enabled===false) return ['节点已停用']
    if (n.route_upstream_broken) return ['引用的落地不可用']
    const path:string[] = [], seen = new Set<number>()
    let cur=inbounds.find(i=>i.tag===n.inbound_tag)
    if (!cur) return ['入口配置不可用']
    while (cur) {
      if (seen.has(cur.id)) return [...path,'检测到循环']
      seen.add(cur.id); path.push(cur.tag)
      if (!cur.enabled) return [...path,'入站已停用']
      if (cur.upstream_broken) return [...path,'引用的落地不可用']
      const next=(path.length===1&&n.route_upstream_inbound_id)||cur.upstream_inbound_id
      if (!next) return [...path,cur.egress_id?'代理出口':'直连出网']
      cur=inbounds.find(i=>i.id===next)
    }
    return [...path,'落地配置不可用']
  }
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
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* 左侧分组列表（始终展开不折叠） */}
            <Card className="space-y-3 p-3.5 lg:col-span-4">
              <div className="text-xs font-semibold">节点分组</div>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => setSelectedGroup('all')}
                  aria-pressed={selectedGroup === 'all'}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs ${
                    selectedGroup === 'all' ? 'bg-accent font-semibold' : 'hover:bg-muted'
                  }`}
                >
                  <span>全部节点</span>
                  <span className="tabular-nums text-muted-foreground">{nodes.length}</span>
                </button>
                {groups.map((g) => (
                  <div
                    key={g.id}
                    className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-xs ${
                      selectedGroup === g.id ? 'bg-accent font-semibold' : 'hover:bg-muted'
                    }`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left"
                      onClick={() => setSelectedGroup(g.id)}
                      aria-pressed={selectedGroup === g.id}
                    >
                      {g.name}
                    </button>
                    <Button variant="ghost" size="sm" aria-label={`分组 ${g.name} 的可用用户`} onClick={()=>openAudience('group',g.id,g.name)}>可用用户</Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`编辑分组 ${g.name}`} onClick={()=>show('group',g)}><Edit3 className="h-3 w-3"/></Button>
                    <Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`删除分组 ${g.name}`} onClick={()=>setDeleteTarget({name:g.name,path:'/api/admin/node-groups',id:g.id})}><Trash2 className="h-3 w-3 text-[var(--status-danger)]"/></Button>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={()=>show('group')}><Plus size={14}/>添加分组</Button>
                <Button variant="outline" size="sm" disabled={groups.length<2} onClick={()=>openOrder('group')}>分组排序</Button></div>
            </Card>

            {/* 右侧节点列表 */}
            <Card className="p-4 lg:col-span-8">
              <div className="mb-2 flex flex-wrap items-center gap-2"><Input aria-label="搜索节点" placeholder="名称、协议或入口" className="min-w-0 flex-1 sm:max-w-52" value={query} onChange={e=>setQuery(e.target.value)}/><Button size="sm" onClick={()=>show('node')}><Plus size={14}/>添加节点</Button><Button variant="outline" size="sm" onClick={()=>show('import')}>批量导入</Button><Button variant="outline" size="sm" disabled={nodes.length < 2} onClick={()=>openOrder()}>全局排序</Button>{selectedGroup!=='all'&&<Button size="sm" variant="outline" disabled={nodes.filter(n=>(n.group_ids||[]).includes(selectedGroup)).length<2} onClick={()=>openOrder('node',selectedGroup)}>组内节点排序</Button>}</div>
              <p className="mb-3 text-xs text-muted-foreground">{selectedGroup === 'all' ? '全部节点' : selectedGroupName} · {visibleNodes.length} 个{selectedGroup === 'all' && displayGroups.length > 1 ? ' · 按分组展示' : ''}</p>
              {visibleNodes.length === 0 ? (
                <EmptyState title={query.trim() ? '没有符合条件的节点' : '当前分组下暂无节点'} />
              ) : (
                <div className="space-y-3">
                  {displayGroups.map(group => (
                    <details key={group.key} open className="group rounded-md border border-border">
                      <DisclosureSummary className="rounded-md bg-muted/50 px-3 py-2 text-sm font-medium">
                        <span className="min-w-0 break-words">{group.name}</span>
                        <Badge variant="outline" className="ml-auto shrink-0 tabular-nums">{group.items.length} 个</Badge>
                      </DisclosureSummary>
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))] gap-2 p-2">
                        {group.items.map(n => (
                          <article key={n.id} aria-label={n.name} className="flex min-w-0 flex-col justify-between gap-2 rounded-md border border-border bg-card p-2.5 text-xs">
                            <div className="space-y-1">
                              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                                <h3 className="min-w-0 grow break-all text-sm font-semibold">{n.name}</h3>
                                {n.protocol && <Badge variant="outline">{n.protocol}</Badge>}
                                <Badge variant={n.enabled !== false ? 'ok' : 'default'}>{n.enabled !== false ? '启用' : '停用'}</Badge>
                              </div>
                              {n.server && <p className="break-all font-mono text-muted-foreground">{n.server}{n.port ? ':' + n.port : ''}</p>}
                            </div>
                            <div className="flex items-center justify-end gap-1 border-t border-border pt-1.5">
                              <Button size="sm" variant="ghost" aria-label={`节点 ${n.name} 的可用用户`} onClick={()=>openAudience('node',n.id,n.name)}>可用用户</Button><Button size="sm" variant="outline" onClick={()=>show('node',n)}>编辑</Button>
                              <Button variant="ghost" size="icon" aria-label={`删除节点 ${n.name}`} onClick={()=>setDeleteTarget({name:n.name,path:'/api/admin/nodes',id:n.id})}><Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]"/></Button>
                            </div>
                          </article>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="topology" className="space-y-3">
          <Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">当前节点组<Select containerClassName="max-w-56" value={String(selectedGroup)} onChange={e=>setSelectedGroup(e.target.value==='all'?'all':Number(e.target.value))}><option value="all">全部节点</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</Select></label><Button variant="ghost" onClick={()=>setMode('nodes')}>返回节点列表</Button></div>
            <div className="divide-y divide-border">{visibleNodes.map(n=><article key={n.id} className="space-y-1.5 py-2.5"><strong className="text-sm">{n.name}</strong><ol aria-label={n.name+' 链路方向'} className="flex flex-wrap items-center gap-1.5">{trace(n).map((hop,i)=><li key={i} className="flex items-center gap-1.5 break-all text-xs">{i>0&&<ArrowRight size={13} aria-hidden="true"/>}<span className="rounded-md bg-muted px-2 py-1">{hop}</span></li>)}</ol></article>)}</div>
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
