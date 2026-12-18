import { useEffect, useState } from 'react'
import { DownloadCloud, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { apiDelete, apiList, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/EmptyState'

export function AdminNodes() {
  const toast = useToast()
  const [nodes, setNodes] = useState<any[]>([])
  const [groups, setGroups] = useState<any[]>([])
  const [sources, setSources] = useState<any[]>([])
  const [selectedGroup, setSelectedGroup] = useState<number | 'all'>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [newGroupName, setNewGroupName] = useState('')
  const [newSourceName, setNewSourceName] = useState('')
  const [newSourceUrl, setNewSourceUrl] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [nRes, gRes, sRes] = await Promise.allSettled([
        apiList<any>('/api/admin/nodes'),
        apiList<any>('/api/admin/node-groups'),
        apiList<any>('/api/admin/node-sources'),
      ])
      if (nRes.status === 'fulfilled') setNodes(nRes.value)
      else throw nRes.reason
      if (gRes.status === 'fulfilled') setGroups(gRes.value)
      if (sRes.status === 'fulfilled') setSources(sRes.value)
    } catch (e: any) {
      setError(e?.message || '加载节点与分组失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const visibleNodes =
    selectedGroup === 'all'
      ? nodes
      : nodes.filter((n) => n.group_id === selectedGroup || (n.group_ids || []).includes(selectedGroup))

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

      <Tabs defaultValue="nodes">
        <TabsList>
          <TabsTrigger value="nodes">节点与分组 ({nodes.length})</TabsTrigger>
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
                    >
                      {g.name}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={`删除分组 ${g.name}`}
                      onClick={async () => {
                        try {
                          await apiDelete(`/api/admin/node-groups/${g.id}`)
                          toast.success('已删除分组')
                          if (selectedGroup === g.id) setSelectedGroup('all')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '删除失败')
                        }
                      }}
                    >
                      <Trash2 className="h-3 w-3 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                ))}
              </div>
              <div className="flex gap-1.5 border-t border-border pt-3">
                <Input
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="新建分组名称"
                  className="h-8 text-xs"
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!newGroupName.trim()) return
                    try {
                      await apiPost('/api/admin/node-groups', { name: newGroupName.trim() })
                      setNewGroupName('')
                      toast.success('分组已创建')
                      load()
                    } catch (e: any) {
                      toast.error(e?.message || '创建失败')
                    }
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>

            {/* 右侧节点列表 */}
            <Card className="p-4 lg:col-span-8">
              {visibleNodes.length === 0 ? (
                <EmptyState title="当前分组下暂无节点" />
              ) : (
                <div className="divide-y divide-border text-xs">
                  {visibleNodes.map((n) => (
                    <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium">{n.name}</span>
                          {n.protocol && <Badge variant="outline">{n.protocol}</Badge>}
                          <Badge variant={n.enabled !== false ? 'ok' : 'default'}>
                            {n.enabled !== false ? '启用' : '停用'}
                          </Badge>
                        </div>
                        {n.server && (
                          <div className="mt-0.5 font-mono text-muted-foreground">
                            {n.server}:{n.port}
                          </div>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除节点 ${n.name}`}
                        onClick={async () => {
                          try {
                            await apiDelete(`/api/admin/nodes/${n.id}`)
                            toast.success('已删除节点')
                            load()
                          } catch (e: any) {
                            toast.error(e?.message || '删除失败')
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="sources" className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid w-44 gap-1 text-xs">
                <Label htmlFor="ns-name">订阅源名称</Label>
                <Input
                  id="ns-name"
                  value={newSourceName}
                  onChange={(e) => setNewSourceName(e.target.value)}
                />
              </div>
              <div className="grid min-w-[200px] flex-1 gap-1 text-xs">
                <Label htmlFor="ns-url">订阅 URL</Label>
                <Input
                  id="ns-url"
                  value={newSourceUrl}
                  onChange={(e) => setNewSourceUrl(e.target.value)}
                  placeholder="https://…"
                />
              </div>
              <Button
                onClick={async () => {
                  if (!newSourceName.trim() || !newSourceUrl.trim()) return
                  try {
                    await apiPost('/api/admin/node-sources', {
                      name: newSourceName.trim(),
                      url: newSourceUrl.trim(),
                    })
                    setNewSourceName('')
                    setNewSourceUrl('')
                    toast.success('订阅源已添加')
                    load()
                  } catch (e: any) {
                    toast.error(e?.message || '添加失败')
                  }
                }}
              >
                <Plus className="h-4 w-4" /> 添加订阅源
              </Button>
            </div>
          </Card>

          {sources.length === 0 ? (
            <EmptyState title="暂无外部订阅源" />
          ) : (
            <Card className="divide-y divide-border">
              {sources.map((s) => (
                <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{s.name}</div>
                    <div className="truncate font-mono text-muted-foreground">{s.url}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          await apiPost(`/api/admin/node-sources/${s.id}/fetch`)
                          toast.success(`已同步「${s.name}」`)
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '同步失败')
                        }
                      }}
                    >
                      <DownloadCloud className="h-3.5 w-3.5" /> 立即同步
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`删除订阅源 ${s.name}`}
                      onClick={async () => {
                        try {
                          await apiDelete(`/api/admin/node-sources/${s.id}`)
                          toast.success('已删除订阅源')
                          load()
                        } catch (e: any) {
                          toast.error(e?.message || '删除失败')
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--status-danger)]" />
                    </Button>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
