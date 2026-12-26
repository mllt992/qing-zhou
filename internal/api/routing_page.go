package api

import (
	"net/http"
)

func (a *API) handleUserRoutingPage(w http.ResponseWriter, r *http.Request) {
	writeRoutingPage(w, false)
}

func (a *API) handleAdminRoutingPage(w http.ResponseWriter, r *http.Request) {
	writeRoutingPage(w, true)
}

func writeRoutingPage(w http.ResponseWriter, admin bool) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, must-revalidate")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'")
	w.Header().Set("Referrer-Policy", "no-referrer")
	mode := "user"
	title := "分流规则"
	if admin {
		mode = "admin"
		title = "分流规则（管理）"
	}
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(routingPageHTML(mode, title)))
}

func routingPageHTML(mode, title string) string {
	return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>` + title + `</title>
<style>
body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#f4f5f7;color:#1c1c1c}
main{max-width:880px;margin:0 auto;padding:20px 16px 48px}
a{color:#1d4e89} button,input,select,textarea{font:inherit}
.card{background:#fff;border:1px solid #d7dbe2;border-radius:12px;padding:14px 16px;margin:12px 0}
.row{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:8px 0;border-top:1px solid #eee}
.row b{display:block} .muted{color:#5c6570;font-size:13px}
button{min-height:40px;border:1px solid #c5cad3;background:#fff;border-radius:8px;padding:0 12px}
button.primary{background:#1d4e89;color:#fff;border-color:#1d4e89}
textarea,input,select{width:100%;box-sizing:border-box;border:1px solid #c5cad3;border-radius:8px;padding:8px}
pre{white-space:pre-wrap;word-break:break-word;background:#f7f8fa;padding:10px;border-radius:8px}
.warn{background:#fff6e8;border:1px solid #ead7b0;padding:10px;border-radius:8px}
</style></head><body><main>
<p class="muted"><a href="/#/sub">返回订阅管理</a> · <a id="other" href="/_qz/admin/routing">管理规则</a></p>
<h1>` + title + `</h1>
<p class="muted">只在智能分流和旧链接里生效。全部代理不应用任何规则。保存后请在客户端更新订阅。</p>
<div id="app" class="card">正在加载…</div>
</main><script>
const mode = ` + "`" + mode + "`" + `;
const app = document.getElementById('app');
const other = document.getElementById('other');
if (mode === 'admin') other.href = '/_qz/routing', other.textContent = '用户规则';
function token(){ try { return localStorage.getItem('qz_token') || '' } catch(e){ return '' } }
function el(tag, text, cls){ const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n }
function clear(n){ while (n.firstChild) n.removeChild(n.firstChild) }
async function api(path, opt){
  const res = await fetch(path, Object.assign({ headers: { 'Content-Type':'application/json', 'Authorization': 'Bearer ' + token() } }, opt || {}));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body && body.msg) || ('请求失败 ' + res.status));
  return body.data;
}
function actionName(v){ return {proxy:'代理', direct:'直连', block:'拦截', ai:'AI'}[v] || v }
const matchTypes = [
  ['domain_suffix','域名后缀','DOMAIN-SUFFIX','例如 openai.com'],
  ['domain','完整域名','DOMAIN','例如 www.openai.com'],
  ['domain_keyword','域名关键字','DOMAIN-KEYWORD','例如 openai'],
  ['ip_cidr','IP / 网段','IP-CIDR','例如 1.2.3.4 或 91.108.4.0/22'],
  ['geosite','GeoSite','GEOSITE','例如 openai'],
  ['geoip','GeoIP','GEOIP','例如 cn']
];
function matchSpec(value){ for (let i = 0; i < matchTypes.length; i++) if (matchTypes[i][0] === value) return matchTypes[i]; return matchTypes[0]; }
function isIPv4(value){
  const parts = value.split('.');
  if (parts.length !== 4) return false;
  return parts.every(function(part){ return /^\d{1,3}$/.test(part) && Number(part) <= 255; });
}
function isIPv6(value){
  if (value.indexOf(':') < 0 || !/^[0-9a-fA-F:]+$/.test(value)) return false;
  const colons = value.split(':').length - 1;
  return value.indexOf('::') >= 0 || colons >= 2;
}
function isCIDR(value){
  const slash = value.lastIndexOf('/');
  if (slash <= 0) return false;
  const addr = value.slice(0, slash);
  const bits = value.slice(slash + 1);
  if (!/^\d{1,3}$/.test(bits)) return false;
  const n = Number(bits);
  if (isIPv4(addr)) return n <= 32;
  if (isIPv6(addr)) return n <= 128;
  return false;
}
function isIPLine(value){ return isIPv4(value) || isIPv6(value) || isCIDR(value); }
function composedText(kind, raw){
  const lines = String(raw || '').split(/\r?\n/).map(function(s){ return s.trim(); }).filter(Boolean);
  if (!lines.length) return '';
  const structured = lines.some(function(line){ return line.indexOf(',') >= 0 || line.charAt(0) === '#' || line.slice(0, 2) === '//' || line.charAt(0) === ';' || line.charAt(0) === '{' || line.charAt(0) === '[' || line.indexOf(' ') >= 0; });
  if (structured) return raw;
  const ipCount = lines.filter(isIPLine).length;
  if (ipCount > 0 && ipCount < lines.length) return raw;
  let spec = matchSpec(kind);
  if (ipCount === lines.length && spec[0] === 'domain_suffix') spec = matchSpec('ip_cidr');
  return lines.map(function(line){
    let value = line;
    if (spec[0] === 'domain_suffix') {
      if (value.slice(0, 2) === '+.' || value.slice(0, 2) === '*.') value = value.slice(2);
      else if (value.charAt(0) === '.') value = value.slice(1);
    }
    return value ? spec[2] + ',' + value : '';
  }).filter(Boolean).join('\n');
}
function audienceLabel(a){
 if (!a || a.kind === 'all') return '全体用户';
 return (a.kind === 'user_group' ? '用户组 · ' : '套餐 · ') + (a.name || '已删除 #' + a.id);
}
function renderUser(data){
  clear(app);
  if (!data.enabled) app.appendChild(el('p','管理员已停用叠加规则。','warn'));
  if (!data.permissions.user_rules) app.appendChild(el('p','管理员已关闭自建规则，你已有的规则暂停生效。','warn'));
  const adminCard = el('div','');
  adminCard.appendChild(el('h2','管理员规则'));
  adminCard.appendChild(el('p','按适用范围筛选，再按管理员强制、个人规则、系统可选的顺序匹配。','muted'));
  (data.admin_rules || []).forEach(item => {
    const row = el('div','','row');
    const text = el('div','');
    text.appendChild(el('b', (item.control === 'locked' ? '锁定 · ' : '') + item.name));
    text.appendChild(el('span', actionName(item.action) + ' · ' + audienceLabel(item.audience) + ' · ' + item.entry_count + ' 条', 'muted'));
    row.appendChild(text);
    if (item.control === 'optional') {
      const btn = el('button', item.enabled ? '已开启' : '已关闭');
      btn.setAttribute('aria-label', item.name + '：开启或关闭');
      btn.onclick = async () => { try { await api('/api/user/routing/policies/' + item.id + '/pref', { method:'PUT', body: JSON.stringify({ enabled: !item.enabled, version: data.version }) }); load(); } catch(e){ alert(e.message) } };
      row.appendChild(btn);
    } else row.appendChild(el('span', item.enabled ? '管理员设定 · 始终生效' : '管理员设定 · 不生效', 'muted'));
    adminCard.appendChild(row);
  });
  app.appendChild(adminCard);
  const mine = el('div','');
  mine.appendChild(el('h2','我的规则'));
  if (data.permissions.user_rules) {
    const name = el('input'); name.placeholder = '名称'; name.setAttribute('aria-label','规则名称');
    const typeLab = el('label','匹配类型'); typeLab.htmlFor = 'qz-match-type';
    const type = el('select'); type.id = 'qz-match-type'; type.setAttribute('aria-label','匹配类型');
    matchTypes.forEach(function(row){ const o = el('option', row[1]); o.value = row[0]; type.appendChild(o); });
    const areaLab = el('label','匹配内容'); areaLab.htmlFor = 'qz-match-text';
    const area = el('textarea'); area.id = 'qz-match-text'; area.placeholder = '每行一条，例如 openai.com'; area.setAttribute('aria-label','匹配内容');
    let chosen = 'domain_suffix';
    function syncMatchType(){
      const lines = String(area.value || '').split(/\r?\n/).map(function(s){ return s.trim(); }).filter(Boolean);
      const allIP = lines.length > 0 && lines.every(isIPLine);
      const shown = (chosen === 'domain_suffix' && allIP) ? 'ip_cidr' : chosen;
      if (type.value !== shown) {
        type.value = shown;
        area.placeholder = '每行一条，' + matchSpec(shown)[3];
      }
    }
    type.onchange = function(){ chosen = type.value; syncMatchType(); };
    area.oninput = syncMatchType;
    const action = el('select'); action.setAttribute('aria-label','动作'); ['proxy','direct','block','ai'].forEach(v => { const o = el('option', actionName(v)); o.value = v; action.appendChild(o) });
    const save = el('button','添加','primary');
    save.onclick = async () => { try { syncMatchType(); await api('/api/user/routing/rules', { method:'POST', body: JSON.stringify({ version: data.version, name: name.value, action: action.value, text: composedText(chosen, area.value), enabled: true }) }); load(); } catch(e){ alert(e.message) } };
    mine.appendChild(name); mine.appendChild(typeLab); mine.appendChild(type); mine.appendChild(areaLab); mine.appendChild(area); mine.appendChild(action); mine.appendChild(save);
  }
  (data.my_rules || []).forEach((item, index, all) => {
    const row = el('div','','row');
    const text = el('div',''); text.appendChild(el('b', item.name)); text.appendChild(el('span', actionName(item.action) + ' · ' + item.entry_count + ' 条', 'muted'));
    row.appendChild(text);
    const up = el('button','上移'); up.disabled = index === 0; up.setAttribute('aria-label', item.name + ' 上移');
    const down = el('button','下移'); down.disabled = index === all.length - 1; down.setAttribute('aria-label', item.name + ' 下移');
    const move = async (dir) => { const ids = all.map(x => x.id); const to = index + dir; const [m] = ids.splice(index, 1); ids.splice(to, 0, m); await api('/api/user/routing/rules/reorder', { method:'POST', body: JSON.stringify({ version: data.version, ids }) }); load(); };
    up.onclick = () => move(-1).catch(e => alert(e.message));
    down.onclick = () => move(1).catch(e => alert(e.message));
    const del = el('button','删除'); del.onclick = async () => { if (!confirm('删除「' + item.name + '」？')) return; try { await api('/api/user/routing/rules/' + item.id + '?version=' + data.version, { method:'DELETE' }); load(); } catch(e){ alert(e.message) } };
    if (data.permissions.user_rules) { row.appendChild(up); row.appendChild(down); row.appendChild(del); }
    mine.appendChild(row);
  });
  app.appendChild(mine);
  const eff = el('div','');
  eff.appendChild(el('h2','生效清单'));
  const profile = el('select');
  [['cn-direct','智能分流'],['legacy','旧链接'],['proxy-all','全部代理']].forEach(pair => { const o = el('option', pair[1]); o.value = pair[0]; profile.appendChild(o) });
  const box = el('div','');
  async function showEff(){ clear(box); const list = await api('/api/user/routing/effective?profile=' + encodeURIComponent(profile.value)); if (list.note) box.appendChild(el('p', list.note, 'warn')); (list.items || []).forEach(item => box.appendChild(el('p', item.name + ' · ' + (item.tier === 'user' ? '个人规则' : audienceLabel(item.audience)) + ' · ' + actionName(item.action) + ' · ' + (item.status === 'applied' ? '已生效' : '已跳过 ' + (item.reason || ''))))); }
  profile.onchange = () => showEff().catch(e => alert(e.message));
  eff.appendChild(profile); eff.appendChild(box); app.appendChild(eff); showEff().catch(e => alert(e.message));
}
function renderAdmin(policies, settings){
  clear(app);
  const sw = el('button', settings.overlay_enabled ? '叠加规则：开' : '叠加规则：关');
  sw.onclick = async () => { try { await api('/api/admin/routing/settings', { method:'PUT', body: JSON.stringify({ version: settings.version, overlay_enabled: !settings.overlay_enabled }) }); load(); } catch(e){ alert(e.message) } };
  app.appendChild(sw);
  (policies.items || []).forEach(item => {
    const row = el('div','','row');
    const text = el('div',''); text.appendChild(el('b', item.name)); text.appendChild(el('span', actionName(item.action) + ' · ' + audienceLabel(item.audience) + ' · ' + item.user_control + ' · ' + item.entry_count + ' 条', 'muted'));
    row.appendChild(text); app.appendChild(row);
  });
  const preview = el('div','');
  preview.appendChild(el('h2','预览'));
  const uid = el('input'); uid.placeholder = '用户编号'; uid.setAttribute('aria-label','用户编号');
  const profile = el('select'); [['cn-direct','智能分流'],['proxy-all','全部代理'],['legacy','旧链接']].forEach(pair => { const o = el('option', pair[1]); o.value = pair[0]; profile.appendChild(o) });
  const format = el('select'); ['clash','singbox','surge'].forEach(v => { const o = el('option', v); o.value = v; format.appendChild(o) });
  const go = el('button','生成预览','primary');
  const out = el('pre','');
  go.onclick = async () => { try { const data = await api('/api/admin/routing/preview', { method:'POST', body: JSON.stringify({ user_id: Number(uid.value), profile: profile.value, format: format.value }) }); out.textContent = (data.note ? data.note + '\n' : '') + (data.effective || []).map(item => item.name + ' ' + item.status + ' ' + (item.reason || '')).join('\n') + '\n\n' + (data.snippet || ''); } catch(e){ out.textContent = e.message } };
  preview.appendChild(uid); preview.appendChild(profile); preview.appendChild(format); preview.appendChild(go); preview.appendChild(out);
  app.appendChild(preview);
}
async function load(){
  if (!token()) { clear(app); app.appendChild(el('p','请先在首页登录。登录状态与主题共用。')); return }
  try {
    if (mode === 'admin') {
      const me = await api('/api/auth/me');
      if (!me.is_admin) { clear(app); app.appendChild(el('p','需要管理员权限')); return }
      const [policies, settings] = await Promise.all([api('/api/admin/routing/policies'), api('/api/admin/routing/settings')]);
      renderAdmin(policies, settings);
    } else renderUser(await api('/api/user/routing'));
  } catch(e) { clear(app); app.appendChild(el('p', e.message)); }
}
load();
</script></body></html>`
}
