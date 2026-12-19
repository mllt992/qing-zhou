import { CategoryBars, chartDay, TimeChart } from '@/components/shared/ChartAxes'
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
  return <div className="grid min-w-0 gap-2 lg:grid-cols-2">
    <Card className="min-w-0 space-y-3 p-3">
      <h3 className="text-sm font-semibold">{ledger==='积分'?'收支构成':'消费构成'}</h3>
      {!total ? <p className="text-xs text-muted-foreground">当前范围暂无金额。</p> :
        <CategoryBars label={ledger==='积分' ? '收支构成' : '消费构成'} category="类型" valueLabel="金额" unit="积分"
          rows={category.map(([name,value])=>({name,value,text:`${value} 积分`}))} />}
    </Card>
    <Card className="min-w-0 space-y-3 p-3">
      <h3 className="text-sm font-semibold">近 30 天趋势</h3>
      {!days.some(d=>d.count) ? <p className="text-xs text-muted-foreground">已读取的记录中，近 30 天暂无交易。</p> :
        <TimeChart label={`近 30 天${ledger==='订单'?'消费':'积分净变动'}趋势`} xLabel="日期（按日）"
          yLabel={ledger==='订单'?'消费':'净变动'} unit="积分" mode="bars"
          domain={[chartDay(days[0].label), chartDay(days[29].label)]}
          series={[{name:ledger,color:'var(--primary)',points:days.map(d=>({x:chartDay(d.label),value:d.count?d.net:null,title:`${d.label}：${d.net} 积分（${d.count} 笔）`}))}]}/>}
    </Card>
  </div>
}
