// Package probeversion owns the remote Linux probe component's version.
// Bump it only when releasing changed probe behavior, never for a panel tag.
package probeversion

import (
	"regexp"
	"strconv"
	"strings"
)

// Current preserves the component identity shipped with panel v0.5.10.
const Current = "v0.5.10"

var releasePattern = regexp.MustCompile(`^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`)

// Outdated accepts only a complete, comparable release reported by a probe.
// Blank, dev, partial, and malformed reports do not imply an available update.
func Outdated(observed string) bool {
	a, valid := parse(observed)
	b, targetValid := parse(Current)
	if !valid || !targetValid {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

func parse(raw string) ([3]uint64, bool) {
	var value [3]uint64
	match := releasePattern.FindStringSubmatch(strings.TrimSpace(raw))
	if len(match) != 4 {
		return value, false
	}
	for i, part := range match[1:] {
		n, err := strconv.ParseUint(part, 10, 64)
		if err != nil {
			return value, false
		}
		value[i] = n
	}
	return value, true
}
