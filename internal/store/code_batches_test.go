package store

import "testing"

func TestCodeBatchMigrationNeverGuessesFromNoteOrTime(t *testing.T) {
	st := newRefundStore(t)
	if _, err := st.db.Exec(`DELETE FROM schema_migrations WHERE version='000035_code_batches';
        DROP INDEX idx_reg_codes_batch;
        ALTER TABLE reg_codes DROP COLUMN batch_id;
        INSERT INTO reg_codes(code,created_at,note) VALUES('A',1,'same'),('B',1,'same');`); err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(); err != nil {
		t.Fatal(err)
	}
	rows, err := st.ListRegCodes()
	if err != nil || len(rows) != 2 || rows[0].BatchID != rows[0].ID || rows[1].BatchID != rows[1].ID {
		t.Fatalf("legacy batches: %v %v", rows, err)
	}
	if n, err := st.DisableCodeBatch("reg", rows[0].BatchID); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if _, ok := st.RegCodeRedeemable(rows[1].Code); !ok {
		t.Fatal("unrelated code was disabled")
	}
	if _, err := st.DisableCodeBatch("point", 0); err == nil {
		t.Fatal("empty batch accepted")
	}
}

func TestCodeBatchRegGroupsRollbackAndDeletion(t *testing.T) {
	st := newRefundStore(t)
	if _, err := st.db.Exec(`CREATE TRIGGER abort_first_batch BEFORE INSERT ON reg_codes
        WHEN (SELECT count(*) FROM reg_codes)=1 BEGIN SELECT RAISE(ABORT,'second row'); END;`); err != nil {
		t.Fatal(err)
	}
	if codes, err := st.GenerateRegCodes(2, 0, "same", nil); err == nil || len(codes) != 0 {
		t.Fatal("failure returned a partial batch")
	}
	if rows, err := st.ListRegCodes(); err != nil || len(rows) != 0 {
		t.Fatalf("partial batch persisted: %v %v", rows, err)
	}
	if _, err := st.db.Exec("DROP TRIGGER abort_first_batch"); err != nil {
		t.Fatal(err)
	}
	group, err := st.CreateUserGroup(UserGroup{Name: "code-batch"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = st.GenerateRegCodes(3, 0, "same", []int64{group}); err != nil {
		t.Fatal(err)
	}
	rows, err := st.ListRegCodes()
	if err != nil || len(rows) != 3 {
		t.Fatal(rows, err)
	}
	id := rows[2].ID
	for _, row := range rows {
		if len(row.GroupIDs) != 1 || row.GroupIDs[0] != group || row.BatchID != id {
			t.Fatal("group or batch lost")
		}
	}
	if err = st.DeleteRegCode(id); err != nil {
		t.Fatal(err)
	}
	if _, err = st.GenerateRegCodes(1, 0, "same", nil); err != nil {
		t.Fatal(err)
	}
	if n, err := st.DisableCodeBatch("reg", id); err != nil || n != 2 {
		t.Fatal(n, err)
	}
}
