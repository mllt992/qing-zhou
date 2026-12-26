package privatefile

import (
	"testing"

	"golang.org/x/sys/windows"
)

func TestPrivateACLRequiresEffectivePanelAccessOnly(t *testing.T) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	account := user.User.Sid
	grant := "(A;;FA;;;" + account.String() + ")"
	for _, tc := range []struct {
		name, acl string
		valid     bool
	}{
		{"current user", "D:P" + grant, true},
		{"other readers", "D:P" + grant + "(A;;FR;;;WD)", false},
		{"everyone", "D:P(A;;FA;;;WD)", false},
		{"read only", "D:P(A;;FR;;;" + account.String() + ")", false},
		{"inherit only", "D:P(A;OICIIO;FA;;;" + account.String() + ")", false},
		{"empty", "D:P", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sd, err := windows.SecurityDescriptorFromString(tc.acl)
			if err != nil {
				t.Fatal(err)
			}
			if err := checkACL(sd, account); (err == nil) != tc.valid {
				t.Fatalf("valid=%t, check error=%v", tc.valid, err)
			}
		})
	}
}
