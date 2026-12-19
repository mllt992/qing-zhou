import { FilterChoices } from '@/components/shared/FilterChoices'
import { useState } from 'react'
import { apiPost } from '@/api'
import { useToast } from '@/contexts/ToastContext'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'

type Preview = { preview_id: string; rejected?: boolean; reject_reason?: string; stats?: unknown; sample?: unknown; issues?: unknown }
export function UserRoutingImport56({ version, allowText, allowURL, onSaved }: { version: number; allowText: boolean; allowURL: boolean; onSaved:()=>Promise<void> }) {
  const toast = useToast()
  const [open,setOpen]=useState(false)
  const [source,setSource]=useState<'text'|'file'|'url'>('text')
  const [text,setText]=useState('')
  const [file,setFile]=useState<File|null>(null)
  const [url,setURL]=useState('')
  const [name,setName]=useState('')
  const [action,setAction]=useState('proxy')
  const [preview,setPreview]=useState<Preview|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const permitted=source==='url'?allowURL:allowText
  const canParse=permitted && (source==='url'?!!url.trim():source==='file'?!!file:!!text.trim())
  const dismiss=()=>{if(!busy)setOpen(false)}
  const begin=()=>{
    setSource(allowText?'text':'url');setText('');setFile(null);setURL('');setName('');setAction('proxy');setPreview(null);setError('');setOpen(true)
  }
  const submit=async()=>{
    if(busy || !canParse || (preview && (!name.trim() || preview.rejected))) return
    const path=source==='url'?'/api/user/routing/rules/import-url':'/api/user/routing/rules/import'
    setBusy(true);setError('')
    try {
      if(preview){
        await apiPost(path,{preview_id:preview.preview_id,name:name.trim(),action,version})
        toast.success('规则已导入')
        setOpen(false)
        await onSaved()
      }else{
        let value:Preview
        if(source==='file'&&file){
          const form=new FormData();form.append('file',file);form.append('dry_run','1')
          value=await apiPost<Preview>(path,form)
        }else{
          value=await apiPost<Preview>(path,{...(source==='url'?{url:url.trim()}:{text}),dry_run:true})
        }
        if(!value?.preview_id) throw new Error(value?.reject_reason || '没有取得可确认的解析预览')
        setPreview(value)
      }
    } catch(e:any) {
      setError(e?.message || '导入失败')
      if(e?.status===409){setPreview(null);await onSaved()}
    } finally{setBusy(false)}
  }
  if(!allowText && !allowURL)return null
  return <>
    <Button variant="outline" size="sm" onClick={begin}>导入规则</Button>
    <Sheet open={open} onOpenChange={next=>{if(!next)dismiss()}}>
      <SheetContent size="md">
        <SheetHeader><SheetTitle>导入自定义规则</SheetTitle><SheetDescription>先解析预览，确认后才保存到自己的规则。</SheetDescription></SheetHeader>
        <SheetBody className="space-y-3">
          {!preview && <>
            <FilterChoices showLabel label="导入来源" value={source} onChange={value=>setSource(value as typeof source)} disabled={busy}
              options={[...(allowText ? [['text','粘贴文本'],['file','本地文件']] as const : []), ...(allowURL ? [['url','规则网址']] as const : [])]} />
            {source==='text'&&<label className="grid gap-1 text-sm">规则文本<Textarea rows={6} value={text} onChange={e=>setText(e.target.value)} disabled={busy}/></label>}
            {source==='file'&&<label className="grid gap-1 text-sm">规则文件<Input type="file" onChange={e=>setFile(e.target.files?.[0]??null)} disabled={busy}/></label>}
            {source==='url'&&<label className="grid gap-1 text-sm">规则网址<Input type="url" value={url} onChange={e=>setURL(e.target.value)} disabled={busy}/></label>}
          </>}
          {preview && <>
            <pre className="net87-pre">{JSON.stringify({统计:preview.stats,样例:preview.sample,提示:preview.issues},null,2)}</pre>
            {preview.rejected&&<p role="alert">{preview.reject_reason||'规则解析未通过'}</p>}
            <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="grid gap-1 text-sm">规则名称<Input value={name} onChange={e=>setName(e.target.value)} disabled={busy}/></label>
            <label className="grid gap-1 text-sm">执行动作<Select value={action} onChange={e=>setAction(e.target.value)} disabled={busy}><option value="proxy">走代理</option><option value="direct">直连</option><option value="block">屏蔽</option></Select></label>
            </div>
          </>}
          {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
        </SheetBody>
        <SheetFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>取消</Button>
          {preview&&<Button variant="ghost" disabled={busy} onClick={()=>setPreview(null)}>返回编辑</Button>}
          <Button disabled={busy || !canParse || (!!preview && (!name.trim() || !!preview.rejected))} onClick={submit}>{preview?'确认导入':'解析并预览'}</Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  </>
}
