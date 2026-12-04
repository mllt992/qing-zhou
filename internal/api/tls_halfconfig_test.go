package api

import "testing"

func TestValidateHalfConfiguredTLS(t *testing.T) {
	cases := []struct {
		name    string
		raw     string
		wantErr bool
	}{
		{"empty", "", false},
		{"both paths", `{"enabled":true,"certificate_path":"/a.crt","key_path":"/a.key"}`, false},
		{"both inline", `{"enabled":true,"certificate":"pem","key":"key"}`, false},
		{"cert path only", `{"enabled":true,"certificate_path":"/a.crt"}`, true},
		{"key path only", `{"enabled":true,"key_path":"/a.key"}`, true},
		{"inline cert only", `{"enabled":true,"certificate":"pem"}`, true},
		{"inline key only", `{"enabled":true,"key":"key"}`, true},
		{"reality without cert", `{"enabled":true,"reality":{"enabled":true}}`, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			msg := validateHalfConfiguredTLSJSON(tc.raw)
			if tc.wantErr && msg == "" {
				t.Fatalf("expected error for %s, got empty", tc.raw)
			}
			if !tc.wantErr && msg != "" {
				t.Fatalf("unexpected error for %s: %s", tc.raw, msg)
			}
		})
	}
}
