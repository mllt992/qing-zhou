package cli

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"

	"qingzhou/internal/themes"
)

func runTheme(args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		printThemeUsage(stderr)
		return 2
	}
	switch args[0] {
	case "reset":
		return runThemeReset(args[1:], stdout, stderr)
	case "status":
		return runThemeStatus(args[1:], stdout, stderr)
	case "-h", "--help", "help":
		printThemeUsage(stdout)
		return 0
	default:
		fmt.Fprintf(stderr, "未知 theme 子命令: %s\n\n", args[0])
		printThemeUsage(stderr)
		return 2
	}
}

func printThemeUsage(w io.Writer) {
	fmt.Fprintln(w, `用法：
  qingzhou theme reset [--env-file /opt/qingzhou/qingzhou.env]
  qingzhou theme status [--env-file /opt/qingzhou/qingzhou.env] [--json]

不校验管理员密码。OIDC-only 管理员（没有本地密码，无法使用 /_qz/recovery）
可在服务器上执行 reset，或设置环境变量 QZ_THEME=builtin 后重启，强制使用内置 Vue。`)
}

func runThemeReset(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("theme reset", flag.ContinueOnError)
	fs.SetOutput(stderr)
	envFile := fs.String("env-file", "", "可选 qingzhou.env 路径")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	st, _, err := openLocalStore(*envFile)
	if err != nil {
		fmt.Fprintf(stderr, "错误：%v\n", err)
		return 1
	}
	defer st.Close()

	state := themes.NewStateStore(st)
	next, err := state.RestoreBuiltin()
	if err != nil {
		fmt.Fprintf(stderr, "错误：恢复内置前端失败：%v\n", err)
		return 1
	}
	fmt.Fprintln(stdout, "已恢复全站默认前端为内置 Vue。")
	fmt.Fprintf(stdout, "active=%s previous=%s\n", formatThemeRef(next.Active), formatThemeRef(next.Previous))
	fmt.Fprintln(stdout, "运行中的面板会在下一次请求读取这份记录，无需为这次恢复重启。")
	fmt.Fprintln(stdout, "回滚目标已清空，避免一键回滚再次启用刚才的主题。")
	fmt.Fprintln(stdout, "若仍设置了 QZ_THEME=builtin，确认面板正常后可以去掉该变量并重启。")
	fmt.Fprintln(stdout, "已打开的浏览器里若还有试用 Cookie，退出登录或清除 qz_theme_trial 后即失效。")
	return 0
}

func runThemeStatus(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("theme status", flag.ContinueOnError)
	fs.SetOutput(stderr)
	envFile := fs.String("env-file", "", "可选 qingzhou.env 路径")
	asJSON := fs.Bool("json", false, "以 JSON 输出")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	st, _, err := openLocalStore(*envFile)
	if err != nil {
		fmt.Fprintf(stderr, "错误：%v\n", err)
		return 1
	}
	defer st.Close()

	cur, err := themes.NewStateStore(st).Load()
	if err != nil {
		fmt.Fprintf(stderr, "错误：读取主题状态失败：%v\n", err)
		return 1
	}
	if *asJSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(cur)
		return 0
	}
	fmt.Fprintf(stdout, "active=%s\nprevious=%s\n", formatThemeRef(cur.Active), formatThemeRef(cur.Previous))
	return 0
}

func formatThemeRef(ref themes.ThemeRef) string {
	if ref.IsBuiltin() {
		return "builtin-vue"
	}
	return ref.ID + "@" + ref.Version
}
