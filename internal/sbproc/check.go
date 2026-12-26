package sbproc

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
)

// CheckConfig uses the same scratch file and checker as local Apply.
func CheckConfig(ctx context.Context, bin string, config []byte) (string, error) {
	var msg string
	var checkErr error
	err := withScratchConfig(config, func(path string) error {
		msg, checkErr = checkPath(ctx, bin, path)
		return nil
	})
	if err != nil {
		return "", errors.New("无法写入预检临时文件，请检查临时目录权限及可用空间。")
	}
	return msg, checkErr
}

func checkPath(ctx context.Context, bin, path string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, bin, "check", "-c", path)
	cmd.WaitDelay = time.Second
	var out checkOutput
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Run(); err != nil {
		return "", CheckFailure(ctx, out.String(), err)
	}
	if strings.TrimSpace(out.String()) != "" {
		return "sing-box check 通过，核心有附加输出，原文已隐藏。", nil
	}
	return "sing-box check 通过，配置合法。", nil
}

// Drain both streams without retaining unbounded diagnostics.
type checkOutput struct{ strings.Builder }

func (o *checkOutput) Write(p []byte) (int, error) {
	n := len(p)
	if left := 32768 - o.Len(); left > 0 {
		o.Builder.Write(p[:min(n, left)])
	}
	return n, nil
}

// CheckFailure returns only fixed messages. Both output and SSH errors may
// contain secrets, including values of rejected configuration fields.
func CheckFailure(ctx context.Context, out string, err error) error {
	if ctx.Err() != nil {
		err = ctx.Err()
	}
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("sing-box check 超时：%w", context.DeadlineExceeded)
	case errors.Is(err, context.Canceled):
		return fmt.Errorf("sing-box check 已取消：%w", context.Canceled)
	case errors.Is(err, os.ErrNotExist), errors.Is(err, exec.ErrNotFound):
		return errors.New("找不到 sing-box，请检查核心路径。")
	case errors.Is(err, os.ErrPermission):
		return errors.New("无法执行 sing-box，请检查核心执行权限。")
	}
	lower := strings.ToLower(out)
	reason := "请在目标机器上使用相同版本的核心检查配置及运行环境"
	for _, rule := range []struct{ match, hint string }{
		{"permission denied", "请检查配置及证书文件的读取权限"},
		{"no such file or directory", "请检查核心、证书及规则集文件路径"},
		{"unknown field", "存在无法识别的字段，请核对核心版本与配置格式"},
		{"not included", "核心缺少所需的构建功能，请核对编译标签"},
		{"certificate", "请检查 TLS 证书及私钥配置"},
		{"rule-set", "请检查规则集来源与引用"},
		{"outbound not found", "请检查路由引用的出站是否存在"},
		{"decode config", "配置解析失败，请检查字段类型与格式"},
	} {
		if strings.Contains(lower, rule.match) {
			reason = rule.hint
			break
		}
	}
	return fmt.Errorf("sing-box check 失败，%s。", reason)
}
