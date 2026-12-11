package routing

// BuiltinDirectNote tells administrators that CN direct is the cn-direct
// profile itself, not a second preset that would duplicate it.
const BuiltinDirectNote = "大陆直连是智能分流的基础模式，由订阅链接决定，不在这里重复添加。广告拦截和局域网直连已经写在订阅模板里；只有从模板里删掉之后，才需要再用预设加回来。"

// Preset is a definition embedded in the panel binary. Enabling one creates
// a rule set plus a policy; nothing is enabled by migration.
type Preset struct {
	Key            string
	Name           string
	Description    string
	Revision       int
	DefaultAction  string
	DefaultControl string
	Document       Document
}

// Presets is the embedded library. Codes were checked against
// SagerNet/sing-geosite rule-set (and sing-geoip for names we do not use).
// Telegram addresses are explicit CIDRs because sing-geoip publishes that
// list as geoip-tg, which Clash GEOIP does not know under the same code.
func Presets() []Preset {
	return []Preset{
		{
			Key: "ads", Name: "广告拦截", Revision: 1,
			DefaultAction: "block", DefaultControl: "optional_off",
			Description: "geosite category-ads-all。订阅模板里通常已经有同样的拦截；重复添加不会替代模板里的那一条。",
			Document:    doc(Rule{Geosite: []string{"category-ads-all"}}),
		},
		{
			Key: "streaming", Name: "流媒体", Revision: 1,
			DefaultAction: "proxy", DefaultControl: "optional_off",
			Description: "Netflix、Disney+、YouTube、Bahamut、HBO、Prime Video。",
			Document:    doc(Rule{Geosite: []string{"netflix", "disney", "youtube", "bahamut", "hbo", "primevideo"}}),
		},
		{
			Key: "telegram", Name: "Telegram", Revision: 1,
			DefaultAction: "proxy", DefaultControl: "optional_off",
			Description: "Telegram 域名，以及 Telegram 公布的 IP 段。",
			Document: doc(
				Rule{Geosite: []string{"telegram"}},
				Rule{IPCIDR: []string{
					"91.108.4.0/22", "91.108.8.0/22", "91.108.12.0/22", "91.108.16.0/22",
					"91.108.20.0/22", "91.108.56.0/22", "91.105.192.0/23", "149.154.160.0/20",
					"185.76.151.0/24", "2001:b28:f23d::/48", "2001:b28:f23f::/48",
					"2001:67c:4e8::/48", "2a0a:f280::/32",
				}},
			),
		},
		{
			Key: "google", Name: "Google", Revision: 1,
			DefaultAction: "proxy", DefaultControl: "optional_off",
			Description: "Google 服务域名。", Document: doc(Rule{Geosite: []string{"google"}}),
		},
		{
			Key: "microsoft", Name: "Microsoft", Revision: 1,
			DefaultAction: "proxy", DefaultControl: "optional_off",
			Description: "Microsoft 服务域名。", Document: doc(Rule{Geosite: []string{"microsoft"}}),
		},
		{
			Key: "apple", Name: "Apple", Revision: 1,
			DefaultAction: "proxy", DefaultControl: "optional_off",
			Description: "Apple 服务域名。", Document: doc(Rule{Geosite: []string{"apple"}}),
		},
		{
			Key: "games", Name: "游戏平台", Revision: 1,
			DefaultAction: "direct", DefaultControl: "optional_off",
			Description: "Steam、Epic、游戏分类。默认直连，可改成代理。",
			Document:    doc(Rule{Geosite: []string{"steam", "epicgames", "category-games"}}),
		},
		{
			Key: "bittorrent", Name: "下载 / BT", Revision: 1,
			DefaultAction: "direct", DefaultControl: "optional_off",
			Description: "常见 BT 与 PT 域名，默认直连。", Document: doc(Rule{Geosite: []string{"category-pt"}}),
		},
	}
}

// PresetByKey returns a preset definition. The bool is false for unknown keys,
// including anything that would duplicate the built-in CN direct profile.
func PresetByKey(key string) (Preset, bool) {
	for _, preset := range Presets() {
		if preset.Key == key {
			return preset, true
		}
	}
	return Preset{}, false
}

func doc(rules ...Rule) Document {
	return Document{Version: 1, Rules: rules}
}
