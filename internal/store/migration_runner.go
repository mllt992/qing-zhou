package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"strings"
	"time"
)

// The pre-versioned release already wrote these historical markers. They stay
// intact so adoption never repeats security-sensitive classification or extends
// an existing credential grace period.
const legacyBaselineVersion = "000001_legacy_baseline"

type migration struct {
	id    int
	name  string
	apply func(*sql.Tx) error
}

func (m migration) version() string { return fmt.Sprintf("%06d_%s", m.id, m.name) }

// Append only. A version owns its DDL, data backfill and indexes together.
// The baseline adopts all previously released schemas without reinterpreting
// their historical one-shot flags. Future changes each get a new ID/function.
func (s *Store) migrations() []migration {
	return []migration{
		{1, "legacy_baseline", s.migrateLegacyBaseline},
		{2, "business_email_preferences", func(tx *sql.Tx) error { _, err := tx.Exec(emailNotificationSchema); return err }},
		{3, "point_redemption_codes", func(tx *sql.Tx) error { _, err := tx.Exec(PointCodeSchema); return err }},
		{4, "traffic_observation_ledger", func(tx *sql.Tx) error { _, err := tx.Exec(trafficLedgerSchema); return err }},
		{5, "relay_user_observation", func(tx *sql.Tx) error { _, err := tx.Exec(relayUserMeteringSchema); return err }},
		{6, "legacy_relay_statistics_namespace", func(tx *sql.Tx) error { _, err := tx.Exec(legacyRelayIdentitySchema); return err }},
		{7, "vision_runtime_capability", func(tx *sql.Tx) error { _, err := tx.Exec(visionRuntimeCapabilitySchema); return err }},
		{8, "relay_protocol_auth_verification", s.migrateRelayProtocolAuthVerification},
		{9, "relay_user_retirement", func(tx *sql.Tx) error { _, err := tx.Exec(relayUserRetirementSchema); return err }},
		{10, "source_node_key_aliases", func(tx *sql.Tx) error { _, err := tx.Exec(sourceNodeKeyAliasSchema); return err }},
		{11, "monthly_reset", s.migrateMonthlyReset},
		{12, "server_host_v6", func(tx *sql.Tx) error {
			return execLegacyStatement(tx, `ALTER TABLE servers ADD COLUMN host_v6 TEXT NOT NULL DEFAULT ''`)
		}},
		{13, "node_output_families", func(tx *sql.Tx) error {
			if err := execLegacyStatement(tx, `ALTER TABLE nodes ADD COLUMN output_v4 INTEGER NOT NULL DEFAULT 1`); err != nil {
				return err
			}
			return execLegacyStatement(tx, `ALTER TABLE nodes ADD COLUMN output_v6 INTEGER NOT NULL DEFAULT 1`)
		}},
		{14, "server_egress_ip_strategy", func(tx *sql.Tx) error {
			return execLegacyStatement(tx, `ALTER TABLE servers ADD COLUMN egress_ip_strategy TEXT NOT NULL DEFAULT ''`)
		}},
		{15, "server_client_domains", func(tx *sql.Tx) error {
			if err := execLegacyStatement(tx, `ALTER TABLE servers ADD COLUMN domain TEXT NOT NULL DEFAULT ''`); err != nil {
				return err
			}
			return execLegacyStatement(tx, `ALTER TABLE servers ADD COLUMN domain_v6 TEXT NOT NULL DEFAULT ''`)
		}},
		{16, "mcp_audit_logs", func(tx *sql.Tx) error {
			_, err := tx.Exec(mcpAuditSchema)
			return err
		}},
		{17, "replace_public_compose_key", s.replacePublicComposeKey},
		{18, "email_token_destination", func(tx *sql.Tx) error {
			// Old links have no provable delivery address. Require a fresh link.
			for _, statement := range []string{
				"ALTER TABLE email_tokens ADD COLUMN address TEXT NOT NULL DEFAULT ''",
				"ALTER TABLE oauth_states ADD COLUMN email_change TEXT NOT NULL DEFAULT ''",
			} {
				if err := execLegacyStatement(tx, statement); err != nil {
					return err
				}
			}
			_, err := tx.Exec("DELETE FROM email_tokens WHERE address=''")
			return err
		}},
		{19, "verify_legacy_recovery_email", s.migrateVerifyLegacyRecoveryEmail},
		{20, "email_rebind_session", func(tx *sql.Tx) error {
			return execLegacyStatement(tx, `ALTER TABLE email_tokens ADD COLUMN session_jti TEXT NOT NULL DEFAULT ''`)
		}},
		{21, "routing_rules", func(tx *sql.Tx) error {
			_, err := tx.Exec(routingSchema)
			return err
		}},
		{22, "inbound_cert_repair", func(tx *sql.Tx) error {
			_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS inbound_repairs (
  inbound_id INTEGER PRIMARY KEY,
  note TEXT NOT NULL,
  updated_at INTEGER NOT NULL
)`)
			return err
		}},
		{23, "tickets", func(tx *sql.Tx) error {
			_, err := tx.Exec(ticketsSchema)
			return err
		}},
		{24, "refund_requests", func(tx *sql.Tx) error {
			_, err := tx.Exec(refundRequestsSchema)
			return err
		}},
		{25, "in_app_notifications_and_prefs", func(tx *sql.Tx) error {
			_, err := tx.Exec(inAppNotificationsSchema)
			return err
		}},
		{26, "help_chapters_and_revisions", func(tx *sql.Tx) error {
			if err := execLegacyStatement(tx, `ALTER TABLE help_docs ADD COLUMN category TEXT NOT NULL DEFAULT ''`); err != nil {
				return err
			}
			_, err := tx.Exec(helpRevisionSchema)
			return err
		}},
		{27, "manual_entitlement_audit", func(tx *sql.Tx) error {
			_, err := tx.Exec(manualEntitlementSchema)
			return err
		}},
		{28, "manual_notification_schedule", func(tx *sql.Tx) error {
			if err := execLegacyStatement(tx, `ALTER TABLE manual_notifications ADD COLUMN scheduled_at INTEGER NOT NULL DEFAULT 0`); err != nil {
				return err
			}
			_, err := tx.Exec(manualNotificationScheduleIndex)
			return err
		}},
		{29, "sb_inbound_revision", func(tx *sql.Tx) error {
			if err := execLegacyStatement(tx, `ALTER TABLE sb_inbounds ADD COLUMN revision INTEGER NOT NULL DEFAULT 1`); err != nil {
				return err
			}
			_, err := tx.Exec(`
CREATE TRIGGER IF NOT EXISTS sb_inbound_revision_after_update
AFTER UPDATE ON sb_inbounds FOR EACH ROW
WHEN NEW.revision = OLD.revision
BEGIN
  UPDATE sb_inbounds SET revision = OLD.revision + 1 WHERE id = OLD.id;
END;`)
			return err
		}},
		{30, "private_user_profile", func(tx *sql.Tx) error {
			for _, col := range []string{"nickname", "contact_qq", "contact_wechat", "contact_telegram"} {
				if err := execLegacyStatement(tx, "ALTER TABLE users ADD COLUMN "+col+" TEXT NOT NULL DEFAULT ''"); err != nil {
					return err
				}
			}
			return nil
		}},
		{31, "oauth_binding_revision", func(tx *sql.Tx) error {
			for _, statement := range []string{
				"ALTER TABLE users ADD COLUMN oauth_bind_revision INTEGER NOT NULL DEFAULT 0",
				"ALTER TABLE oauth_states ADD COLUMN bind_revision INTEGER NOT NULL DEFAULT 0",
			} {
				if err := execLegacyStatement(tx, statement); err != nil {
					return err
				}
			}
			return nil
		}},
		{32, "routing_policy_creator", func(tx *sql.Tx) error {
			return execLegacyStatement(tx, `ALTER TABLE routing_policies ADD COLUMN creator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`)
		}},
		{33, "shared_user_routing_library", migrateSharedRoutingLibrary},
		{34, "local_singbox_management", func(tx *sql.Tx) error {
			_, err := tx.Exec(`INSERT OR IGNORE INTO settings(key,value)
                SELECT 'manage_local_singbox', CASE WHEN EXISTS (
                    SELECT 1 FROM sb_inbounds WHERE server_id=0 AND enabled=1
                ) THEN '1' ELSE '0' END`)
			return err
		}},
		{35, "code_batches", migrateCodeBatches},
		{36, "refund_order_consistency", migrateRefundOrders},
		{37, "plan_subscriptions_and_bandwidth", migratePlanBandwidth},
		{38, "plan_changes", migratePlanChanges},
		{39, "routing_audience", migrateRoutingAudience},
		{40, "admin_access_and_write_audit", migrateAdminAccess},
		{41, "server_alert_archive", migrateServerAlertArchive},
	}
}

// Migrate must complete before any request/background worker is started.
// Each version runs in its own BEGIN IMMEDIATE (configured by Open), with the
// applied marker committed in the very same transaction. A crash/failure rolls
// back both DDL and data; the next startup retries only unfinished versions.
func (s *Store) Migrate() error {
	chain := s.migrations()
	s.backupBeforeMigrate(chain)
	if err := s.runMigrations(chain); err != nil {
		return err
	}
	// Expiry housekeeping is deliberately separate from one-shot migrations.
	// Deleting expired aliases never renews or invents compatibility credentials.
	if _, err := s.db.Exec(`DELETE FROM user_credential_aliases WHERE valid_until<=?`, time.Now().Unix()); err != nil {
		return fmt.Errorf("credential alias maintenance: %w", err)
	}
	return nil
}

var migrationName = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

func (s *Store) runMigrations(chain []migration) error {
	known := map[string]bool{stableProtocolCredentialMigration: true, finiteTrafficAggregateMigration: true}
	previous := 0
	for _, m := range chain {
		if m.id <= previous || m.id > 999999 || !migrationName.MatchString(m.name) || m.apply == nil {
			return fmt.Errorf("invalid migration %s: IDs must be positive, unique and increasing", m.version())
		}
		previous = m.id
		known[m.version()] = true
	}
	for _, m := range chain {
		err := s.migrationTransaction(func(tx *sql.Tx) error {
			if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`); err != nil {
				return err
			}
			rows, err := tx.Query(`SELECT version FROM schema_migrations`)
			if err != nil {
				return err
			}
			applied := false
			for rows.Next() {
				var version string
				if err := rows.Scan(&version); err != nil {
					rows.Close()
					return err
				}
				if !known[version] {
					rows.Close()
					return fmt.Errorf("unknown schema version %q; use a compatible binary or restore its pre-update snapshot", version)
				}
				if version == m.version() {
					applied = true
				}
			}
			if err := rows.Close(); err != nil {
				return err
			}
			if err := rows.Err(); err != nil {
				return err
			}
			if applied {
				return nil
			}
			if err := m.apply(tx); err != nil {
				return err
			}
			if _, err := tx.Exec(`INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)`, m.version(), time.Now().Unix()); err != nil {
				return fmt.Errorf("record version: %w", err)
			}
			return nil
		})
		if err != nil {
			return fmt.Errorf("migration %s: %w", m.version(), err)
		}
	}
	return nil
}

func (s *Store) migrationTransaction(apply func(*sql.Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := apply(tx); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.invalidateSettingsCache()
	return nil
}

// Only this compatibility baseline needs conditional DDL. Inspect SQLite's
// catalog rather than matching error messages: unknown SQL/IO errors must stop
// startup, not be mistaken for an already-applied statement.
func execLegacyStatement(tx *sql.Tx, stmt string) error {
	words := strings.Fields(stmt)
	if len(words) >= 6 && words[0] == "ALTER" && words[1] == "TABLE" {
		table, column := words[2], words[5]
		var tableExists int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM sqlite_schema WHERE type='table' AND name=?`, table).Scan(&tableExists); err != nil {
			return err
		}
		if tableExists != 1 {
			return fmt.Errorf("missing legacy table %q", table)
		}
		var exists int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name=?`, table, column).Scan(&exists); err != nil {
			return err
		}
		switch words[3] {
		case "ADD":
			if exists > 0 {
				return nil
			}
		case "RENAME":
			if len(words) != 8 || words[6] != "TO" {
				return fmt.Errorf("invalid legacy rename: %s", stmt)
			}
			var target int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM pragma_table_info(?) WHERE name=?`, table, words[7]).Scan(&target); err != nil {
				return err
			}
			if exists == 0 && target == 1 {
				return nil
			}
			if exists == 0 || target > 0 {
				return fmt.Errorf("ambiguous legacy rename %s: source=%d target=%d", stmt, exists, target)
			}
		default:
			return fmt.Errorf("unsupported legacy ALTER: %s", stmt)
		}
	}
	_, err := tx.Exec(stmt)
	return err
}
