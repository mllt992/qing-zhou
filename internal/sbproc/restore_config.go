package sbproc

import (
	"bytes"
	"errors"
	"fmt"
	"os"
)

// ConfigApplyError preserves the rejected candidate's failure and carries the
// narrow verified rollback result for callers that suppress repeated applies.
type ConfigApplyError struct {
	Cause    error
	Restored bool
}

func (e *ConfigApplyError) Error() string {
	return e.Cause.Error() + "；已恢复原配置并确认服务可用"
}
func (e *ConfigApplyError) Unwrap() error { return e.Cause }

// ReadPreviousConfig returns whether the config exists without hiding a read
// failure. An unreadable live file cannot be replaced without a rollback copy.
func ReadPreviousConfig(path string) (previous []byte, exists bool, err error) {
	previous, err = os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	return previous, err == nil, err
}

// RestoreAfterConfigFailure retains the apply error as the cause. Recovery is
// only reported after both the old bytes were read back and the service check
// succeeded; it does not imply an absence of connection interruptions.
func RestoreAfterConfigFailure(path string, old []byte, existed bool, cause error, restart func() error) error {
	if !existed {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("%w；无原配置且未能撤回新文件：%v", cause, err)
		}
		return fmt.Errorf("%w；已撤回新文件；没有原配置，无法恢复服务", cause)
	}
	if err := WriteConfig(path, old); err != nil {
		return fmt.Errorf("%w；恢复原配置失败：%v", cause, err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || !bytes.Equal(actual, old) {
		return fmt.Errorf("%w；不能确认原配置已恢复", cause)
	}
	if restart == nil {
		return fmt.Errorf("%w；原配置已恢复，服务状态未验证", cause)
	}
	if err := restart(); err != nil {
		return fmt.Errorf("%w；原配置已恢复，但服务未确认恢复：%v", cause, err)
	}
	return &ConfigApplyError{Cause: cause, Restored: true}
}
