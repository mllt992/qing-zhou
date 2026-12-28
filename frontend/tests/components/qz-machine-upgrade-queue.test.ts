import { describe, expect, it, vi } from 'vitest'
import { compareCoreRelease, coreNeedsUpgrade, runMachineUpgrades, type UpgradeJob } from '@/pages/admin/machineUpgradeQueue'

describe('scoped machine upgrades',()=>{
  it('compares known release numbers separately from compatibility and does not order build metadata',()=>{
    expect(compareCoreRelease('1.14.9','1.14.10+qz-trojan.hash')).toBe(-1)
    expect(compareCoreRelease('1.14.10','1.14.10+qz-trojan.hash')).toBe(0)
    expect(compareCoreRelease('1.14.10-rc.1','1.14.10')).toBeNull()
    expect(compareCoreRelease(undefined,'1.14.10')).toBeNull()
    expect(coreNeedsUpgrade('1.14.11+qz-trojan.b85be9da','1.14.11+qz-trojan.b85be9da-bw.8ed0c18a')).toBe(true)
    expect(coreNeedsUpgrade('1.14.11+qz-trojan.b85be9da-bw.8ed0c18a','1.14.11+qz-trojan.b85be9da-bw.8ed0c18a')).toBe(false)
    expect(coreNeedsUpgrade('1.15.0+qz-custom','1.14.11+qz-trojan.b85be9da-bw.8ed0c18a')).toBe(false)
  })
  it('waits for changed completion timestamp before it starts another selected server',async()=>{
    const events:string[]=[]
    const snapshots=[new Map([[1,{running:false,eligible:true,finishedAt:8}]]),new Map([[1,{running:true}]]),
      new Map([[1,{running:false,finishedAt:9}]]),new Map([[2,{running:false,eligible:true}]]),new Map([[2,{running:false,finishedAt:10,failed:true}]])]
    await runMachineUpgrades({rows:[{id:1,name:'A'},{id:2,name:'B'}],signal:new AbortController().signal,read:async()=>snapshots.shift() as Map<number,UpgradeJob>,wait:async()=>{},start:async r=>{events.push('start '+r.id);return true},report:(id,s)=>events.push(id+' '+s)})
    expect(events).toEqual(['1 running','start 1','1 completed','2 running','start 2','2 failed'])
  })
  it('stops on a known failed upload and leaves remaining machines untouched',async()=>{
    const start=vi.fn(async()=>true), report=vi.fn()
    const snapshots=[new Map([[1,{eligible:true,running:false,finishedAt:8}]]),new Map([[1,{running:false,finishedAt:9,failed:true}]])]
    await runMachineUpgrades({rows:[{id:1,name:'A'},{id:2,name:'B'}],signal:new AbortController().signal,read:async()=>snapshots.shift() as Map<number,UpgradeJob>,wait:async()=>{},start,report})
    expect(start).toHaveBeenCalledExactlyOnceWith({id:1,name:'A'})
    expect(report.mock.calls).toEqual([[1,'running'],[1,'failed'],[2,'skipped']])
  })
  it('skips now-ineligible rows and stops on unconfirmed completion without submitting another',async()=>{
    const start=vi.fn(async()=>true), report=vi.fn()
    await runMachineUpgrades({rows:[{id:1,name:'A'},{id:2,name:'B'},{id:3,name:'C'}],signal:new AbortController().signal,read:async()=>new Map([[1,{eligible:false,running:false}],[2,{eligible:true,running:false,finishedAt:8}]]),wait:async()=>{},start,report,attempts:1})
    expect(start).toHaveBeenCalledExactlyOnceWith({id:2,name:'B'})
    expect(report.mock.calls).toEqual([[1,'skipped'],[2,'running'],[2,'unknown'],[3,'skipped']])
  })
})
