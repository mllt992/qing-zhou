package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"log"
	"net/http"
	"strings"

	"qingzhou/internal/auth"
	"qingzhou/internal/themes"
)

// GET /_qz/recovery — Go-embedded emergency theme recovery page.
// Works on a real HTTP path with zero external frontend dependencies so an admin
// can exit a broken trial or restore built-in Vue even when the active SPA crashes.
func (a *API) handleThemeRecoveryPage(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, must-revalidate")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
	w.Header().Set("Referrer-Policy", "no-referrer")

	trialLabel := "未开启"
	if sel := themes.ParseTrialCookie(a.secret, r); sel != nil {
		trialLabel = "已开启（仅当前浏览器）"
	}

	w.WriteHeader(http.StatusOK)
	fmt.Fprintf(
		w,
		themeRecoveryHTML,
		template.HTMLEscapeString(trialLabel),
	)
}

// POST /_qz/recovery/action — authenticates an admin directly with username + password
// (rate-limited via authRL) and performs exit_trial, rollback, or restore_builtin.
func (a *API) handleThemeRecoveryAction(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store, must-revalidate")
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
		Action   string `json:"action"` // "exit_trial" | "rollback" | "restore_builtin"
	}
	result := "bad_request"
	defer func() {
		log.Printf("audit: theme_recovery user=%q ip=%s action=%s result=%s", req.Username, a.clientIP(r), req.Action, result)
	}()

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		fail(w, http.StatusBadRequest, "请求格式错误")
		return
	}

	req.Username = strings.TrimSpace(req.Username)
	req.Action = strings.TrimSpace(req.Action)
	if req.Username == "" || req.Password == "" {
		fail(w, http.StatusBadRequest, "请输入管理员用户名和密码")
		return
	}

	u, err := a.st.UserByUsername(req.Username)
	if err != nil {
		result = "error"
		fail(w, http.StatusInternalServerError, "服务器错误")
		return
	}
	if u == nil {
		result = "unauthorized"
		auth.DummyCompare(req.Password)
		fail(w, http.StatusUnauthorized, "管理员用户名或密码错误")
		return
	}
	if u.PasswordHash == "!oauth2" {
		// Same response as a wrong password. The recovery page already explains
		// that OIDC-only admins must use QZ_THEME=builtin or qingzhou theme reset.
		result = "oidc_no_local_password"
		fail(w, http.StatusUnauthorized, "管理员用户名或密码错误")
		return
	}
	if !auth.CheckPassword(u.PasswordHash, req.Password) {
		result = "unauthorized"
		fail(w, http.StatusUnauthorized, "管理员用户名或密码错误")
		return
	}
	if u.Status == "banned" || u.Role != "admin" {
		result = "forbidden"
		fail(w, http.StatusForbidden, "仅管理员账号可执行主题恢复操作")
		return
	}

	switch req.Action {
	case "exit_trial":
		result = "ok"
		themes.ClearTrialCookie(w, a.isHTTPS(r))
		ok(w, J{"message": "已退出当前浏览器主题试用，即将返回站点默认前端。"})
	case "rollback":
		if a.themeState == nil {
			result = "unavailable"
			fail(w, http.StatusServiceUnavailable, "主题状态未初始化")
			return
		}
		next, err := a.themeState.Rollback(a.themes)
		if errors.Is(err, themes.ErrThemeNotFound) {
			result = "conflict"
			fail(w, http.StatusConflict, "上一版本文件已缺失，请选择「恢复内置默认 Vue」。")
			return
		}
		if err != nil {
			result = "error"
			fail(w, http.StatusInternalServerError, "回滚失败")
			return
		}
		result = "ok"
		themes.ClearTrialCookie(w, a.isHTTPS(r))
		ok(w, J{"message": "已回滚至上一版本主题。", "active": next.Active, "previous": next.Previous})
	case "restore_builtin":
		if a.themeState == nil {
			result = "unavailable"
			fail(w, http.StatusServiceUnavailable, "主题状态未初始化")
			return
		}
		next, err := a.themeState.RestoreBuiltin()
		if err != nil {
			result = "error"
			fail(w, http.StatusInternalServerError, "恢复内置前端失败")
			return
		}
		result = "ok"
		themes.ClearTrialCookie(w, a.isHTTPS(r))
		ok(w, J{"message": "已恢复全站默认前端为内置 Vue，并清除浏览器试用状态。", "active": next.Active, "previous": next.Previous})
	default:
		fail(w, http.StatusBadRequest, "不支持的恢复操作")
	}
}

const themeRecoveryHTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>主题紧急恢复 - 轻舟</title>
<style>body{font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;background:#f5f6f8;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:16px}
.card{background:#fff;padding:28px 26px;border-radius:16px;box-shadow:0 8px 28px rgba(0,0,0,.08);width:100%%;max-width:440px;box-sizing:border-box}
h1{font-size:20px;margin:0 0 6px;color:#111827}
.sub{color:#6b7280;font-size:13px;line-height:1.6;margin:0 0 16px}
.meta{background:#f9fafb;border:1px solid #e5e7eb;border-radius:10px;padding:12px 14px;font-size:12.5px;color:#374151;line-height:1.75;margin-bottom:16px}
.meta b{color:#111827}
label{display:block;font-size:13px;color:#4b5563;margin:12px 0 6px}
input{width:100%%;box-sizing:border-box;padding:10px 12px;border:1px solid #d1d5db;border-radius:8px;font-size:14px}
input:focus{outline:none;border-color:#2563eb}
.actions{display:flex;flex-direction:column;gap:8px;margin-top:18px}
button{width:100%%;padding:10px 12px;border:0;border-radius:8px;font-size:14px;font-weight:600;cursor:pointer}
.btn-primary{background:#2563eb;color:#fff}
.btn-secondary{background:#eef2ff;color:#1d4ed8}
.btn-danger{background:#dc2626;color:#fff}
button:disabled{opacity:.55;cursor:not-allowed}
.msg{margin-top:14px;font-size:13px;line-height:1.6;min-height:20px}
.err{color:#dc2626}.ok{color:#059669}
.foot{margin-top:14px;font-size:12px;color:#6b7280;text-align:center}
a{color:#2563eb;text-decoration:none}</style></head>
<body><div class="card">
<h1>主题紧急恢复</h1>
<p class="sub">此页面由轻舟后端独立内嵌，不依赖当前主题脚本。若主题异常或白屏，可验证管理员身份后直接回退。仅使用 OIDC、没有本地密码的管理员无法在此输入密码，请在服务器上设置 <b>QZ_THEME=builtin</b> 后重启，或执行 <b>qingzhou theme reset</b> 清除全站主题（对正在运行的面板立即生效，并清掉回滚目标）。</p>
<div class="meta">
<div>当前浏览器试用状态：<b>%s</b></div>
<div>提示：验证管理员身份后可执行退出试用、回滚或恢复内置默认前端。</div>
</div>
<form id="f" autocomplete="off">
<label for="u">管理员用户名</label>
<input id="u" type="text" autocomplete="username" required>
<label for="p">管理员密码</label>
<input id="p" type="password" autocomplete="current-password" required>
<div class="actions">
<button type="button" class="btn-secondary" data-act="exit_trial">退出当前浏览器试用</button>
<button type="button" class="btn-primary" data-act="rollback">回滚到上一版本主题</button>
<button type="button" class="btn-danger" data-act="restore_builtin">恢复全站为内置默认（Vue 3）</button>
</div>
</form>
<p class="msg" id="m"></p>
<div class="foot"><a href="/">返回面板首页</a></div>
</div>
<script>
var m=document.getElementById('m'),btns=document.querySelectorAll('button[data-act]');
btns.forEach(function(btn){
  btn.addEventListener('click',function(){
    var u=document.getElementById('u').value.trim(),p=document.getElementById('p').value;
    if(!u||!p){m.className='msg err';m.textContent='请先填写管理员用户名和密码';return;}
    btns.forEach(function(b){b.disabled=true;});
    m.className='msg';m.textContent='正在执行恢复操作…';
    fetch('/_qz/recovery/action',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username:u,password:p,action:btn.getAttribute('data-act')})})
     .then(function(r){return r.json();})
     .then(function(j){
       if(j.code===0){
         m.className='msg ok';
         m.textContent=(j.data&&j.data.message?j.data.message:'操作已完成')+' ';
         var link=document.createElement('a');
         link.href='/';
         link.textContent='立即打开首页';
         m.appendChild(link);
         setTimeout(function(){window.location.href='/';},1200);
       }else{
         btns.forEach(function(b){b.disabled=false;});
         m.className='msg err';m.textContent=j.msg||'操作失败，请检查账号密码';
       }
     })
     .catch(function(){btns.forEach(function(b){b.disabled=false;});m.className='msg err';m.textContent='网络错误，请重试';});
  });
});
</script></body></html>`
