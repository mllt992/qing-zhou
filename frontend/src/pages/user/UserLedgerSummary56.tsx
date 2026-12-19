import { Card } from '@/components/ui/card'

type LedgerItem = { date: number; label: string; value: number }

export function UserLedgerSummary56({ entries, ledger }: { entries: LedgerItem[]; ledger: '订单' | '积分' }) {
  const counts = new Map<string,number>()
  const today = new Date()
  today.setHours(0,0,0,0)
  const start = new Date(today)
  start.setDate(today.getDate()-29)
  const dayKey=(date:Date)=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
  const days=Array.from({length:30},(_,i)=>{
    const d=new Date(start);d.setDate(start.getDate()+i)
    return {label:dayKey(d),net:0,count:0}
  })
  const index=new Map(days.map(d=>[d.label,d]))
  for (const e of entries) {
    if (!Number.isFinite(e.value) || !Number.isFinite(e.date) || e.date<=0) continue
    counts.set(e.label,(counts.get(e.label)||0)+Math.abs(e.value))
    const d=index.get(dayKey(new Date(e.date*1000)))
    if(d){d.net+=e.value;d.count++}
  }
  const category=[...counts.entries()].sort((a,b)=>b[1]-a[1])
  const total=category.reduce((n,[,v])=>n+v,0)
  const max=Math.max(1,...days.map(d=>Math.abs(d.net)))
  return <div className="grid min-w-0 gap-2 lg:grid-cols-2">
    <Card className="min-w-0 space-y-3 p-3">
      <h3 className="text-sm font-semibold">{ledger==='积分'?'收支构成':'消费构成'}</h3>
      {!total?<p className="text-xs text-muted-foreground">当前范围暂无金额。</p>:<ul className="space-y-2">
        {category.map(([label,value])=><li key={label} className="grid gap-1 text-xs">
          <div className="flex flex-wrap justify-between gap-1"><span>{label}</span><b>{value} 积分</b></div>
          <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted"><i className="block h-full bg-primary" style={{width:`${100*value/total}%`}} /></div>
        </li>)}
      </ul>}
    </Card>
    <Card className="min-w-0 space-y-3 p-3">
      <h3 className="text-sm font-semibold">近 30 天趋势</h3>
      {!days.some(d=>d.count)?<p className="text-xs text-muted-foreground">已读取的记录中，近 30 天暂无交易。</p>:<>
        <svg role="img" aria-label={`近 30 天${ledger==='订单'?'消费':'积分净变动'}趋势`} viewBox="0 0 600 100" className="h-24 w-full">
          <line x1="0" x2="600" y1="50" y2="50" stroke="var(--border)" vectorEffect="non-scaling-stroke"/>
          {days.map((d,i)=>d.count>0&&<rect key={d.label} x={i*20+3} y={d.net>=0?50-45*Math.abs(d.net)/max:50} width={14} height={Math.max(2,45*Math.abs(d.net)/max)} rx={2} fill={d.net<0?'var(--status-warn)':'var(--primary)'}><title>{d.label}：{d.net} 积分（{d.count} 笔）</title></rect>)}
        </svg>
        <div className="flex justify-between text-xs text-muted-foreground"><span>{days[0].label}</span><span>{days[29].label}</span></div>
      </>}
    </Card>
  </div>
}
