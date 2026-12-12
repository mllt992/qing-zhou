package themes

// RoutingEntryScript is injected into a theme that has not declared the
// routing UI. The panel page keeps the feature reachable; the theme's own
// styling is unchanged apart from this one link.
func RoutingEntryScript(capabilities map[string]int) string {
	if capabilities["routing_rules"] >= 1 {
		return ""
	}
	return `<script id="qz-routing-entry-boot">(function(){if(document.getElementById("qz-routing-entry"))return;function add(){if(!document.body||document.getElementById("qz-routing-entry"))return;var a=document.createElement("a");a.id="qz-routing-entry";a.href="/_qz/routing";a.textContent="分流规则";a.setAttribute("style","position:fixed;right:16px;bottom:16px;z-index:2147483000;padding:10px 14px;border-radius:999px;background:#1d4e89;color:#fff;text-decoration:none;font:14px/1.2 system-ui,sans-serif");document.body.appendChild(a);}if(document.body)add();else document.addEventListener("DOMContentLoaded",add);})();</script>`
}

// InjectRoutingEntry inserts the fallback link into an HTML document that has
// a head element. Documents without one are returned unchanged.
func InjectRoutingEntry(raw []byte, capabilities map[string]int) []byte {
	script := RoutingEntryScript(capabilities)
	if script == "" || len(raw) == 0 {
		return raw
	}
	rewritten, sawHead := rewriteHTMLHead(raw, []byte(script), false)
	if !sawHead || rewritten == nil {
		return raw
	}
	return rewritten
}
