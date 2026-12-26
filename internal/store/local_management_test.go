package store

import (
	"path/filepath"
	"testing"
)

func TestLocalManagementMigration(t *testing.T) {
	for _, tc := range []struct {
		name        string
		id, enabled int
		want        bool
	}{{"enabled local", 0, 1, true}, {"disabled local", 0, 0, false}, {"remote only", 1, 1, false}} {
		t.Run(tc.name, func(t *testing.T) {
			st, err := Open(filepath.Join(t.TempDir(), "panel.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer st.Close()
			if err = st.Migrate(); err != nil {
				t.Fatal(err)
			}
			if st.LocalSingboxManaged() {
				t.Fatal("new install enabled")
			}
			if _, err = st.db.Exec("DELETE FROM schema_migrations WHERE version='000034_local_singbox_management'; DELETE FROM settings WHERE key='manage_local_singbox'"); err != nil {
				t.Fatal(err)
			}
			if _, err = st.db.Exec("INSERT INTO sb_inbounds(type,tag,listen_port,created_at,updated_at,server_id,enabled) VALUES('mixed','test',1234,1,1,?,?)", tc.id, tc.enabled); err != nil {
				t.Fatal(err)
			}
			st.invalidateSettingsCache()
			if err = st.Migrate(); err != nil {
				t.Fatal(err)
			}
			if st.LocalSingboxManaged() != tc.want {
				t.Fatal("wrong upgrade default")
			}
			if err = st.SetSettingBool(ManageLocalSingbox, !tc.want); err != nil {
				t.Fatal(err)
			}
			if err = st.Migrate(); err != nil {
				t.Fatal(err)
			}
			if st.LocalSingboxManaged() == tc.want {
				t.Fatal("overrode manual choice")
			}
		})
	}
}
