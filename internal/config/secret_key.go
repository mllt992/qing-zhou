package config

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"qingzhou/internal/privatefile"
)

// ResolvedSecretKey is the at-rest key for this process.
// An explicitly configured QZ_SECRET_KEY (other than the retired example)
// always wins over secret.key. An empty value reads secret.key, or creates it.
type ResolvedSecretKey struct {
	Value string
	// GeneratedFile is set when this process created secret.key. The caller
	// deletes it if the key cannot decrypt an existing database.
	GeneratedFile string
	// Warning is a Chinese message for the retired public example key.
	Warning string
	// Info is logged once, when a key file is created because none was configured.
	Info string
}

// DataDir is the directory that holds the database file. Docker uses /data.
func DataDir(dbPath string) string {
	dir := filepath.Dir(dbPath)
	if dir == "" {
		return "."
	}
	return dir
}

// SecretKeyFingerprint is HMAC-SHA256 of a fixed label keyed by the raw secret.
// The key itself is never stored.
func SecretKeyFingerprint(raw string) string {
	mac := hmac.New(sha256.New, []byte(raw))
	mac.Write([]byte("qingzhou-secret-key-fingerprint-v1"))
	return hex.EncodeToString(mac.Sum(nil))
}

// ResolveSecretKey picks the encryption key for a database that lives in dataDir.
func ResolveSecretKey(dataDir string) (ResolvedSecretKey, error) {
	envKey := strings.TrimSpace(os.Getenv("QZ_SECRET_KEY"))
	path := filepath.Join(dataDir, SecretKeyFileName)
	if envKey != "" && envKey != LegacyComposeKey {
		return ResolvedSecretKey{Value: envKey}, nil
	}

	fileKey, err := readSecretKeyFile(path)
	if err != nil && !os.IsNotExist(err) {
		return ResolvedSecretKey{}, fmt.Errorf("读取加密密钥文件 %s 失败: %w", path, err)
	}
	if fileKey != "" && fileKey != LegacyComposeKey {
		out := ResolvedSecretKey{Value: fileKey}
		if envKey == LegacyComposeKey {
			out.Warning = "环境变量 QZ_SECRET_KEY 仍是已公开的示例密钥，已忽略并改用数据目录中的 secret.key。请从环境变量或 .env 中删除该示例值，以免以后误用。"
		}
		return out, nil
	}

	generated, err := generateSecretKey()
	if err != nil {
		return ResolvedSecretKey{}, err
	}
	if err := writeSecretKeyFile(path, generated); err != nil {
		return ResolvedSecretKey{}, err
	}
	out := ResolvedSecretKey{Value: generated, GeneratedFile: path}
	if envKey == LegacyComposeKey {
		out.Warning = "检测到仍在使用已公开的示例密钥，已自动生成新密钥并写入数据目录的 secret.key，将在事务中用新密钥重新加密库内敏感字段（失败会整段回滚）。请立刻备份数据库和 secret.key。环境变量里另行设置的独立 QZ_SECRET_KEY 始终优先于该文件。"
	} else {
		out.Info = "未设置 QZ_SECRET_KEY，已自动生成加密密钥并写入数据目录的 secret.key（" + privatefile.PermissionLabel + "）。请备份该文件与数据库，丢失后将无法解密已保存的敏感配置。"
	}
	return out, nil
}

func readSecretKeyFile(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(b)), nil
}

func generateSecretKey() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("生成加密密钥失败: %w", err)
	}
	return hex.EncodeToString(buf), nil
}

func writeSecretKeyFile(path, key string) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("创建密钥目录失败: %w", err)
	}
	tmp, err := privatefile.CreateTemp(dir, ".secret.key-")
	if err != nil {
		return fmt.Errorf("写入加密密钥失败: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("设置密钥文件权限失败: %w", err)
	}
	if _, err := tmp.WriteString(key); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("写入加密密钥失败: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("写入加密密钥失败: %w", err)
	}
	if err := os.Chmod(tmpName, 0o600); err != nil {
		return fmt.Errorf("设置密钥文件权限失败: %w", err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		return fmt.Errorf("保存加密密钥失败: %w", err)
	}
	cleanup = false
	return os.Chmod(path, 0o600)
}
