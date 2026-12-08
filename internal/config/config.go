package config

import (
	"os"
	"path/filepath"
	"strings"
)

// Config holds runtime configuration. Everything has a sensible default so the
// binary runs out of the box; override via QZ_* environment variables.
type Config struct {
	ListenAddr    string
	DBPath        string
	AdminUsername string
	AdminPassword string
	// SSHKeyDir is where server rows may keep SSH private keys as files instead
	// of pasting them into the panel. Derived from the database's directory so it
	// lands inside the volume an install already persists — /data/ssh-keys under
	// Docker, <install dir>/ssh-keys for the one-click script — rather than
	// needing its own mount before the feature works at all.
	SSHKeyDir string
	// ThemesDir holds downloaded/uploaded frontend theme bundles in the same
	// persistent volume beside the SQLite database (/data/themes under Docker).
	ThemesDir string
	// ThemeCatalogURL optionally overrides the official theme catalog JSON URL
	// (host-controlled only via QZ_THEME_CATALOG_URL).
	ThemeCatalogURL string
}

// LegacyComposeKey is the public example that older Compose files shipped.
// It is no longer a valid long-term key: startup rotates off it.
const LegacyComposeKey = "please-change-me-openssl-rand-hex-32"

// SecretKeyFileName is the auto-generated key, stored beside the database.
const SecretKeyFileName = "secret.key"

func Load() *Config {
	dbPath := env("QZ_DB", "qingzhou.db")
	return &Config{
		// Reachable by default. A loopback default reads as the safer choice, but
		// this is a panel whose whole job is to be opened from somewhere else: it
		// made "装好了却打不开" the standard first experience, and the fix for it
		// was always to change this value anyway. Deployments behind nginx set
		// QZ_LISTEN explicitly — the one-click installer writes it either way, and
		// on upgrade it pins the old behaviour rather than letting this default
		// widen the reach of an install that is already running.
		ListenAddr:    env("QZ_LISTEN", "0.0.0.0:8081"),
		DBPath:        dbPath,
		AdminUsername: env("QZ_ADMIN_USER", "mllt992"),
		// Empty means: generate a random password on first-run seed and log it.
		AdminPassword:   os.Getenv("QZ_ADMIN_PASS"),
		SSHKeyDir:       env("QZ_SSH_KEY_DIR", defaultSiblingDir(dbPath, "ssh-keys")),
		ThemesDir:       env("QZ_THEMES_DIR", defaultSiblingDir(dbPath, "themes")),
		ThemeCatalogURL: os.Getenv("QZ_THEME_CATALOG_URL"),
	}
}

func defaultSiblingDir(dbPath, name string) string {
	dir := filepath.Dir(dbPath)
	if dir == "" || dir == "." {
		return name
	}
	return filepath.Join(dir, name)
}

// BuiltinThemeForced reports whether QZ_THEME=builtin (also "vue" or
// "builtin-vue") is set. That forces the embedded Vue frontend and ignores
// both the active theme and QZ_WEB_DIR, so an OIDC-only admin can recover a
// broken theme without a local password.
func BuiltinThemeForced() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("QZ_THEME"))) {
	case "builtin", "builtin-vue", "vue":
		return true
	default:
		return false
	}
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
