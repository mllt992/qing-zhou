/** The prototype's v1 script contract. The only inputs are the source and viewport.
 * Never run imported code in the application origin, or send source to the server.
 */
const frameMarkup = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<script>
addEventListener('message',function(e){
 if(e.source!==parent || e.data?.kind!=='qz-layout:run')return;
 const {token,source,viewport}=e.data;
 if(typeof source!=='string'||source.length>16384 || !['wide','compact'].includes(viewport))return;
 let worker,url,finished=false;
 function finish(value){if(finished)return;finished=true;worker?.terminate();if(url)URL.revokeObjectURL(url);parent.postMessage({kind:'qz-layout:result',token,...value},'*')}
 try{
   const setup='globalThis.themeContext=Object.freeze({viewport:'+JSON.stringify(viewport)+'});globalThis.registerTheme=x=>postMessage({config:x});\\n';
   url=URL.createObjectURL(new Blob([setup,source],{type:'text/javascript'}));
   worker=new Worker(url);
   worker.onmessage=e=>finish({config:e.data?.config});
   worker.onerror=()=>finish({error:'主题脚本执行失败，请检查语法和 registerTheme 调用。'});
   setTimeout(()=>finish({error:'主题脚本未在限定时间内返回配置。'}),1100);
 }catch(e){finish({error:'当前页面安全策略或浏览器不允许隔离试用，请改用 JSON。'});}
},{once:true});
</script>`

export function runSiteLayoutScript(source: string): Promise<unknown> {
  if (!source || new TextEncoder().encode(source).length > 16 * 1024) return Promise.reject(new Error('主题脚本须在 16 KiB 以内'))
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    // No allow-same-origin, popups, navigation or permissions.
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('title', '隔离布局脚本环境')
    frame.hidden = true
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join(':')
    let timer: number
    const clean = () => { window.removeEventListener('message', receive); clearTimeout(timer); frame.remove() }
    const receive = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.origin !== 'null' || e.data?.kind !== 'qz-layout:result' || e.data.token !== token) return
      clean()
      if (e.data.error || !e.data.config || typeof e.data.config !== 'object') reject(new Error(e.data.error || '主题脚本必须调用 registerTheme 返回配置'))
      else resolve(e.data.config)
    }
    window.addEventListener('message', receive)
    timer = window.setTimeout(() => { clean(); reject(new Error('隔离试用未完成。若页面安全策略禁止 iframe，请改用 JSON。')) }, 2600)
    frame.onload = () => frame.contentWindow?.postMessage({
      kind: 'qz-layout:run', source, token, viewport: matchMedia('(min-width: 901px)').matches ? 'wide' : 'compact',
    }, '*')
    frame.srcdoc = frameMarkup
    document.body.append(frame)
  })
}
