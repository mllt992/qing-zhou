package sbproc

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestCheckFailureNeverEchoesDiagnostics(t *testing.T) {
	for out, want := range map[string]string{"unknown field": "字段", "permission denied": "权限", "decode config": "解析", "unrecognized": "运行环境"} {
		err := CheckFailure(context.Background(), out+" secret", errors.New("exit: secret"))
		if strings.Contains(err.Error(), "secret") || !strings.Contains(err.Error(), want) {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := CheckConfig(ctx, "unused", []byte("{}"))
	if !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestCheckOutputBounded(t *testing.T) {
	var buf checkOutput
	for range 3 {
		if n, err := buf.Write(make([]byte, 65536)); n != 65536 || err != nil {
			t.Fatal(n, err)
		}
	}
	if buf.Len() != 32768 {
		t.Fatal(buf.Len())
	}
}
