import { useEffect, useState } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import { apiGet, apiList, apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ErrorState, LoadingState } from '@/components/shared/EmptyState'
import { actionText, libraryStatus, RoutingLibraryEntries, type LibraryChanges, type LibrarySubmission } from '@/components/shared/RoutingLibraryEntries'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

type PersonalRule = { id: number; name: string; opaque?: boolean; action?: string }
type Page = 'browse' | 'own' | 'submit'
export function UserRoutingLibrary({ rules, editable, version, onSaved }: {
  rules: PersonalRule[]; editable: boolean; version: number; onSaved: () => void
}) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<Page>('browse')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [pageIndex, setPageIndex] = useState(0)
  const [list, setList] = useState<LibrarySubmission[] | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState<LibrarySubmission | null>(null)
  const [item, setItem] = useState<LibrarySubmission | null>(null)
  const [diff, setDiff] = useState<LibraryChanges | null>(null)
  const [diffBusy, setDiffBusy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')
  const [previous, setPrevious] = useState<LibrarySubmission | null>(null)
  const [ruleId, setRuleId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [confirmPublic, setConfirmPublic] = useState(false)
  const eligibleRules = rules.filter(r => !r.opaque && r.action !== 'ai')
  function changePage(next: Page) { setPage(next); setPageIndex(0); setSearch(''); setList(null); setError(''); setSelected(null); setItem(null); setDiff(null); setFormError('') }
  function openSubmit(prior: LibrarySubmission | null = null) {
    changePage('submit'); setPrevious(prior); setRuleId(''); setTitle(prior?.name || '')
    setDescription(prior?.description || ''); setConfirmPublic(false)
  }

  useEffect(() => {
    if (!open || page === 'submit') return
    const ctrl = new AbortController()
    const suffix = page === 'own' ? '/submissions' : ''
    const params = new URLSearchParams()
    if (pageIndex) params.set('page', String(pageIndex))
    if (page === 'browse' && search) params.set('q', search)
    void apiList<LibrarySubmission>('/api/user/routing/library' + suffix + (params.size ? '?' + params : ''), { signal: ctrl.signal })
      .then(rows => { if (!ctrl.signal.aborted) setList(rows) })
      .catch(e => { if (!ctrl.signal.aborted) setError(e?.message || '读取规则库失败') })
    return () => ctrl.abort()
  }, [open, page, pageIndex, search, reload])

  useEffect(() => {
    if (!open || !selected) return
    const ctrl = new AbortController()
    void apiGet<LibrarySubmission>(`/api/user/routing/library/${selected.id}`, { signal: ctrl.signal })
      .then(row => { if (!ctrl.signal.aborted) setItem(row) })
      .catch(e => { if (!ctrl.signal.aborted) setFormError(e?.message || '读取规则条目失败') })
    return () => ctrl.abort()
  }, [open, selected, reload])

  function show(row: LibrarySubmission) { setSelected(row); setItem(null); setDiff(null); setFormError('') }
  async function loadDiff() {
    if (!item || diffBusy) return
    setDiffBusy(true); setFormError('')
    try { setDiff(await apiGet<LibraryChanges>(`/api/user/routing/library/${item.id}/changes`)) }
    catch (e: any) { setFormError(e?.message || '无法读取版本差异') }
    finally { setDiffBusy(false) }
  }

  async function install(mode: 'add' | 'upgrade' | 'copy') {
    if (!item || busy || !editable) return
    setBusy(true); setFormError('')
    try {
      await apiPost(`/api/user/routing/library/${item.id}/install`, { version, ...(mode === 'upgrade' ? { upgrade: true } : mode === 'copy' ? { as_copy: true } : {}) })
      toast.success(mode === 'upgrade' ? '已升级规则版本' : '已添加到我的规则，默认停用')
      setSelected(null); setList(null); setDiff(null); setReload(n => n + 1); onSaved()
    } catch (e: any) { setFormError(e?.message || '未能添加规则') }
    finally { setBusy(false) }
  }

  async function submit() {
    if (!ruleId || !title.trim() || !confirmPublic || busy || !editable) return
    setBusy(true); setFormError('')
    try {
      await apiPost('/api/user/routing/library/submissions', { rule_id: Number(ruleId), name: title.trim(), description: description.trim(), ...(previous ? { previous_id: previous.id } : {}) })
      toast.success('已提交，等待管理员审核'); changePage('own')
    } catch (e: any) { setFormError(e?.message || '投稿失败') }
    finally { setBusy(false) }
  }

  const visible = list?.slice(0, 25) ?? []
  const installedVersion = selected?.installed_version ?? item?.installed_version ?? 0
  const newer = installedVersion > 0 && (item?.version ?? selected?.version ?? 1) > installedVersion
  return <>
    <Button variant="outline" size="sm" onClick={() => { changePage('browse'); setQuery(''); setOpen(true) }}><BookOpen aria-hidden="true" className="size-4" /> 规则库</Button>
    <Sheet open={open} onOpenChange={next => { if (!busy && !diffBusy) setOpen(next) }}>
      <SheetContent size="lg">
        <SheetHeader>
          <SheetTitle>{selected ? (item?.name || selected.name) : page === 'submit' ? (previous ? '投稿新版' : '投稿规则集') : '社区规则库'}</SheetTitle>
          <SheetDescription>只展示审核通过的版本。添加或更新均由你确认。</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-4">
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          {selected ? <>
            <Button variant="outline" size="sm" disabled={busy || diffBusy} onClick={() => { setSelected(null); setItem(null); setDiff(null); setFormError('') }}>返回列表</Button>
            {!item ? !formError && <LoadingState /> : <>
              <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">第 {item.version ?? 1} 版</Badge><Badge variant="outline">{libraryStatus[item.status]}</Badge>{item.action && <Badge variant="outline">默认：{actionText(item.action)}</Badge>}</div>
              {item.description && <p className="break-words text-sm">{item.description}</p>}
              {page === 'own' && item.review_note && <p className="text-sm">审核意见：{item.review_note}</p>}
              <RoutingLibraryEntries entries={item.entries ?? []} />
              {newer && page === 'browse' && <><p className="text-sm">正在使用第 {installedVersion} 版，旧版不会自动变更。</p>
                {!diff ? <Button size="sm" variant="outline" disabled={diffBusy} onClick={loadDiff}>查看版本差异</Button> : <>
                  <div className="space-y-3"><h3 className="font-medium">第 {diff.from_version} 版到第 {diff.to_version} 版</h3>
                    <section className="space-y-1"><h4 className="text-sm">新增</h4><RoutingLibraryEntries label="新增条目" entries={diff.added ?? []} /></section>
                    <section className="space-y-1"><h4 className="text-sm">删除</h4><RoutingLibraryEntries label="删除条目" entries={diff.removed ?? []} /></section>
                    <section className="space-y-1"><h4 className="text-sm">修改</h4>{diff.modified?.length ? diff.modified.map((row, i) => <RoutingLibraryEntries key={i} label="修改前后" entries={[row.before,row.after]} />) : <p className="text-sm text-muted-foreground">无条目</p>}</section>
                  </div>
                  {diff.local_modified && <p className="text-sm">你已修改过本地规则，新版只能另存，不会覆盖原规则。</p>}
                  <Button size="sm" disabled={busy || !editable} onClick={() => install(diff.local_modified ? 'copy' : 'upgrade')}>{diff.local_modified ? '另存为停用副本' : '确认升级'}</Button>
                </>}
              </>}
              {page === 'browse' && !installedVersion && <Button size="sm" disabled={busy || !editable} onClick={() => install('add')}>添加到我的规则</Button>}
              {page === 'own' && editable && item.status === 'approved' && item.is_latest_approved === true && <Button size="sm" onClick={() => openSubmit(item)}>投稿新版</Button>}
            </>}
          </> : page === 'submit' ? <form className="space-y-3" onSubmit={e => { e.preventDefault(); void submit() }}>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => changePage('own')}>返回我的投稿</Button>
            <div className="space-y-1"><Label htmlFor="library-rule">选择自己的规则集</Label><Select id="library-rule" required value={ruleId} onChange={e => { const rule = eligibleRules.find(r => r.id === Number(e.target.value)); setRuleId(e.target.value); if (!previous && !title.trim()) setTitle(rule?.name || '') }}>
              <option value="">请选择规则集</option>{eligibleRules.map(rule => <option key={rule.id} value={rule.id}>{rule.name}</option>)}
            </Select>{!eligibleRules.length && <p className="text-xs text-muted-foreground">你暂无可投稿的规则。先新建并保存一组规则。</p>}</div>
            <div className="space-y-1"><Label htmlFor="library-title">标题</Label><Input id="library-title" value={title} maxLength={40} required onChange={e => setTitle(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="library-desc">说明</Label><Textarea id="library-desc" value={description} maxLength={200} onChange={e => setDescription(e.target.value)} /></div>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmPublic} onChange={e => setConfirmPublic(e.target.checked)} />我确认审核通过后，其他用户可以查看这份规则和说明。</label>
            <Button type="submit" disabled={busy || !ruleId || !title.trim() || !confirmPublic}>提交审核</Button>
          </form> : <>
            <Tabs value={page} onValueChange={v => { setQuery(''); changePage(v as Page) }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TabsList><TabsTrigger value="browse">规则库</TabsTrigger><TabsTrigger value="own">我的投稿</TabsTrigger></TabsList>
                {editable && <Button size="sm" onClick={() => openSubmit()}><Plus aria-hidden="true" className="size-4" /> 投稿规则集</Button>}
              </div>
              <TabsContent value={page} className="space-y-3">
                {page === 'browse' && <form className="flex gap-2" onSubmit={e => {
                  e.preventDefault()
                  if (pageIndex || search !== query.trim()) { setError(''); setList(null); setPageIndex(0); setSearch(query.trim()) }
                }}><Input aria-label="搜索规则库" placeholder="搜索标题或说明" maxLength={80} value={query} onChange={e => setQuery(e.target.value)} /><Button type="submit" variant="outline">搜索</Button></form>}
                {error ? <ErrorState message={error} onRetry={() => { setError(''); setList(null); setReload(n => n + 1) }} /> : !list ? <LoadingState /> : !visible.length ? <p className="text-sm text-muted-foreground">{search ? '没有匹配的规则' : page === 'own' ? '还没有投稿' : '暂未有审核通过的规则'}</p> :
                  <ul className="space-y-2">{visible.map(row => <li className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-3" key={row.id}>
                    <div className="min-w-0"><p className="break-words text-sm font-medium">{row.name}</p>{row.description && <p className="break-words text-xs text-muted-foreground">{row.description}</p>}
                      <div className="mt-2 flex flex-wrap gap-2 text-xs"><Badge variant="outline">第 {row.version ?? 1} 版</Badge><Badge variant="outline">{row.entry_count} 条</Badge>{page === 'own' && <Badge variant="outline">{libraryStatus[row.status]}</Badge>}{!!row.installed_version && (row.version ?? 1) > row.installed_version && <Badge variant="warn">有新版本</Badge>}</div></div>
                    <Button size="sm" variant="outline" aria-label={`查看规则集：${row.name}`} onClick={() => show(row)}>查看规则</Button>
                  </li>)}</ul>}
                {list && (pageIndex > 0 || list.length > 25) && <div className="flex items-center justify-between gap-2">
                  <Button type="button" variant="outline" size="sm" disabled={pageIndex === 0} onClick={() => { setList(null); setPageIndex(n => n - 1) }}>上一页</Button>
                  <span className="text-xs text-muted-foreground">第 {pageIndex + 1} 页</span>
                  <Button type="button" variant="outline" size="sm" disabled={list.length <= 25} onClick={() => { setList(null); setPageIndex(n => n + 1) }}>下一页</Button>
                </div>}
              </TabsContent>
            </Tabs>
          </>}
        </SheetBody>
      </SheetContent>
    </Sheet>
  </>
}
