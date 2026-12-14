package routing

// IsSRS reports a sing-box binary rule set. The panel stores these bytes
// unchanged and only sing-box subscriptions can use them.
func IsSRS(b []byte) bool {
	return len(b) >= 3 && b[0] == 'S' && b[1] == 'R' && b[2] == 'S'
}
