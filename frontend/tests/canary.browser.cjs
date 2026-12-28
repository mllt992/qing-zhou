// Run after npm run build:bundle, with Playwright available on NODE_PATH.
// Local assets and synthetic responses only. No requests leave the browser.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const base = path.resolve(__dirname, '../dist')
const inbound = { id: 12, tag: '落地监听', type:'mixed', listen:'::', listen_port:1080, enabled:true, server_id:2, options:'{}' }

async function check(browser,width) {
  const page=await browser.newPage({viewport:{width,height:844}})
  page.setDefaultTimeout(30000)
  const errors=[], checks=[], canaries=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.addInitScript(()=>localStorage.setItem('qz_token','test'))
  await page.route('**/*', async route=>{
    const req=route.request()
    const {pathname,origin}=new URL(req.url())
    if(origin!=='http://127.0.0.1') return route.abort()
    if(pathname==='/') return route.fulfill({path:path.join(base,'index.html')})
    if(/^\/assets\/[\w.-]+$/.test(pathname))return route.fulfill({path:path.join(base,pathname)})
    if(!pathname.startsWith('/api/'))return route.fulfill({status:404,body:''})
    let data=[]
    if(pathname==='/api/config') data={site_name:'轻舟'}
    if(pathname==='/api/auth/me')data={id:1,role:'admin',is_admin:true,username:'fixture',email_verified:true,status:'active'}
    if(pathname==='/api/admin/servers')data=[{id:2,name:'测试落地机',enabled:true}]
    if(pathname==='/api/admin/sb/inbounds')data=[inbound]
    if(pathname==='/api/admin/nodes/singbox')data={local_managed:false,nodes:[]}
    if(pathname==='/api/admin/sb/sync-status')data=canaries.length?{'-1':{state:'pending'}}:{}
    if(pathname==='/api/admin/sb/listener-check'){
      checks.push(req.postDataJSON())
      data={server_id:2,checks:[{inbound_id:12,status:'handshake',message:'SOCKS5 协商通过'}]}
    }
    if(pathname==='/api/admin/sb/canary'){
      canaries.push(req.postDataJSON())
      data={canary_id:2,queued:'all',revision:1}
    }
    return route.fulfill({json:{code:0,data}})
  })
  try {
    await page.goto('http://127.0.0.1/#/admin/singbox')
    await page.getByRole('tab',{name:/出口链路拓扑/}).click()
    const button=name=>page.getByRole('button',{name,exact:true})
    const single=button('自检入站 落地监听')
    const server=button('自检机器 测试落地机')
    const canary=button('以 测试落地机 灰度下发')
    await single.waitFor()
    const rects=await Promise.all([single,server,canary].map(b=>b.boundingBox()))
    assert.ok(rects.every(r=>r.x>=0&&r.x+r.width<=width+1),JSON.stringify(rects))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1))
    await single.click()
    await page.getByText('SOCKS5 协商通过').waitFor()
    await server.click()
    await page.getByText('SOCKS5 协商通过').waitFor()
    await canary.click()
    await button('取消').click()
    assert.deepEqual(canaries,[])
    await canary.focus()
    await canary.press('Enter')
    await button('确认灰度并全量下发').click()
    await page.getByText(/全量任务.*排队中/).waitFor()
    assert.deepEqual(canaries,[{server_id:2}])
    assert.deepEqual(checks,[{server_id:2,inbound_id:12},{server_id:2}])
    assert.ok(await canary.isDisabled())
    assert.deepEqual(errors,[])
    console.log('PASS',width,'registered machine and inbound checks, confirmation, cancel, keyboard and pending state')
  } catch(err) {
    console.error(width,errors,(await page.locator('body').innerText()).slice(-500))
    throw err
  } finally {await page.close()}
}

;(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium'})
  try{ for (const width of [320,390,1440]) await check(browser,width) }
  finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
