package privatefile

import (
	"crypto/rand"
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

const PermissionLabel = "仅允许运行面板的账户访问"

// Windows Chmod only toggles the read-only attribute. Install a protected
// DACL at creation so the parent directory cannot grant other users access,
// even while the key or VACUUM snapshot is still being written.
func attributes(inheritance string) (*windows.SecurityAttributes, error) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return nil, err
	}
	sd, err := windows.SecurityDescriptorFromString("D:P(A;" + inheritance + ";FA;;;" + user.User.Sid.String() + ")")
	if err != nil {
		return nil, err
	}
	return &windows.SecurityAttributes{
		Length:             uint32(unsafe.Sizeof(windows.SecurityAttributes{})),
		SecurityDescriptor: sd,
	}, nil
}

func CreateTemp(dir, prefix string) (*os.File, error) {
	sa, err := attributes("")
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, prefix+rand.Text())
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := windows.CreateFile(name, windows.GENERIC_READ|windows.GENERIC_WRITE,
		windows.FILE_SHARE_READ, sa, windows.CREATE_NEW, windows.FILE_ATTRIBUTE_NORMAL, 0)
	if err != nil {
		return nil, &os.PathError{Op: "create", Path: path, Err: err}
	}
	f := os.NewFile(uintptr(h), path)
	if err := Check(path); err != nil {
		f.Close()
		os.Remove(path)
		return nil, err
	}
	return f, nil
}

func MkdirTemp(dir, prefix string) (string, error) {
	// SQLite creates the snapshot itself, so children must inherit this ACL.
	sa, err := attributes("OICI")
	if err != nil {
		return "", err
	}
	path := filepath.Join(dir, prefix+rand.Text())
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	if err := windows.CreateDirectory(name, sa); err != nil {
		return "", &os.PathError{Op: "mkdir", Path: path, Err: err}
	}
	if err := Check(path); err != nil {
		os.Remove(path)
		return "", err
	}
	return path, nil
}

// Check requires one effective access grant, to the panel account alone.
func Check(path string) error {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return err
	}
	sd, err := windows.GetNamedSecurityInfo(path, windows.SE_FILE_OBJECT, windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return err
	}
	if err := checkACL(sd, user.User.Sid); err != nil {
		return &os.PathError{Op: "check ACL", Path: path, Err: err}
	}
	return nil
}

func checkACL(sd *windows.SECURITY_DESCRIPTOR, account *windows.SID) error {
	acl, _, err := sd.DACL()
	if err != nil {
		return err
	}
	if acl == nil || acl.AceCount != 1 {
		return fmt.Errorf("expected a single access grant")
	}
	var ace *windows.ACCESS_ALLOWED_ACE
	if err := windows.GetAce(acl, 0, &ace); err != nil {
		return err
	}
	const rw = windows.FILE_GENERIC_READ | windows.FILE_GENERIC_WRITE
	if ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || ace.Header.AceFlags&windows.INHERIT_ONLY_ACE != 0 ||
		ace.Mask&rw != rw || !account.Equals((*windows.SID)(unsafe.Pointer(&ace.SidStart))) {
		return fmt.Errorf("expected private read and write access for the panel account")
	}
	return nil
}
