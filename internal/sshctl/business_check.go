package sshctl

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/netip"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/crypto/ssh"
)

// A ManagedListener is selected by the controller from a registered inbound
// that also exists in the final generated config. There is no HTTP input here.
type ManagedListener struct {
	ID       int64
	Port     int
	Listen   string
	Kind     string
	TLS      bool
	Name     string
	Insecure bool
	Leaf     *x509.Certificate
}

var ErrRejectedBusiness = errors.New("候选配置业务验收失败")

type permanentCheckError struct{ err error }

func (e permanentCheckError) Error() string { return e.err.Error() }
func (e permanentCheckError) Unwrap() error { return e.err }

func permanent(msg string) error { return permanentCheckError{errors.New(msg)} }

type loopbackDial func(context.Context, string, string) (net.Conn, error)

// loopbackAddrs returns the ordered loopback addresses allowed for checking a
// registered listener. Wildcard "::" tries IPv6 loopback first and falls back
// to IPv4 loopback so hosts with sshd AddressFamily inet or IPv6-disabled lo
// do not falsely fail healthy dual-stack listeners.
func loopbackAddrs(listen string, port int) []string {
	if port < 1 || port > 65535 {
		return nil
	}
	p := strconv.Itoa(port)
	switch listen {
	case "", "localhost", "0.0.0.0":
		return []string{net.JoinHostPort("127.0.0.1", p)}
	case "::", "::0":
		return []string{net.JoinHostPort("::1", p), net.JoinHostPort("127.0.0.1", p)}
	}
	ip, err := netip.ParseAddr(listen)
	if err != nil || ip.Zone() != "" || !ip.Unmap().IsLoopback() {
		return nil
	}
	return []string{net.JoinHostPort(ip.Unmap().String(), p)}
}

func loopbackAddr(listen string, port int) string {
	addrs := loopbackAddrs(listen, port)
	if len(addrs) == 0 {
		return ""
	}
	return addrs[0]
}

func isSSHForwardProhibited(err error) bool {
	var chErr *ssh.OpenChannelError
	return errors.As(err, &chErr) && chErr.Reason == ssh.Prohibited
}

func classifyDialError(err error) error {
	if isSSHForwardProhibited(err) {
		return permanent("SSH 端口转发被禁止（请检查 sshd AllowTcpForwarding），无法执行回环验收")
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, syscall.ETIMEDOUT) {
		return errors.New("回环连接超时")
	}
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		return errors.New("回环连接超时")
	}
	if errors.Is(err, syscall.ECONNREFUSED) || strings.Contains(strings.ToLower(err.Error()), "connection refused") {
		return errors.New("监听端口未就绪或拒绝连接")
	}
	return errors.New("SSH 回环连接失败")
}

var errPinnedCertMismatch = errors.New("部署证书不匹配")

func classifyTLSError(err error) error {
	if errors.Is(err, errPinnedCertMismatch) {
		return permanent("部署证书不匹配")
	}
	var hostErr x509.HostnameError
	if errors.As(err, &hostErr) {
		return permanent("TLS 证书域名（SNI）不匹配")
	}
	var invalidErr x509.CertificateInvalidError
	if errors.As(err, &invalidErr) {
		if invalidErr.Reason == x509.Expired {
			return permanent("TLS 证书已过期或尚未生效")
		}
		return permanent("TLS 证书无效")
	}
	var unknownCA x509.UnknownAuthorityError
	if errors.As(err, &unknownCA) {
		return permanent("TLS 证书链不受信任")
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return errors.New("TLS 握手超时")
	}
	var ne net.Error
	if errors.As(err, &ne) && ne.Timeout() {
		return errors.New("TLS 握手超时")
	}
	return errors.New("TLS 握手或证书校验失败")
}

func (target ManagedListener) check(ctx context.Context, dial loopbackDial) error {
	addrs := loopbackAddrs(target.Listen, target.Port)
	if len(addrs) == 0 || target.ID <= 0 {
		return permanent("仅允许核验登记入站的回环监听")
	}
	var conn net.Conn
	var dialErr error
	var dialedAddr string
	for _, addr := range addrs {
		conn, dialErr = dial(ctx, "tcp", addr)
		if dialErr == nil {
			dialedAddr = addr
			break
		}
		log.Printf("sshctl: listener check inbound=%d kind=%s addr=%s err=%v", target.ID, target.Kind, addr, dialErr)
		if isSSHForwardProhibited(dialErr) {
			break
		}
	}
	if dialErr != nil {
		return classifyDialError(dialErr)
	}
	defer conn.Close()
	// SSH TCP channels do not support SetDeadline. Closing this channel (not
	// the pooled connection) also cancels protocol reads on timeout.
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	var stream io.ReadWriter = conn
	if target.TLS {
		if target.Name == "" {
			return permanent("缺少 TLS 验证名称")
		}
		name := strings.TrimPrefix(strings.TrimSuffix(strings.TrimSpace(target.Name), "]"), "[")
		config := &tls.Config{MinVersion: tls.VersionTLS12, ServerName: name}
		if target.Leaf != nil {
			config.RootCAs = x509.NewCertPool()
			config.RootCAs.AddCert(target.Leaf)
			// Self-signed certs with custom SNI may not satisfy VerifyHostname;
			// when client profile explicitly marks insecure, pin the exact leaf
			// bytes instead of failing on hostname check.
			if target.Insecure && target.Leaf.VerifyHostname(name) != nil {
				config.InsecureSkipVerify = true
			}
			config.VerifyConnection = func(cs tls.ConnectionState) error {
				if len(cs.PeerCertificates) == 0 || !target.Leaf.Equal(cs.PeerCertificates[0]) {
					return errPinnedCertMismatch
				}
				return nil
			}
		} else if target.Insecure {
			// File-based (certificate_path) self-signed cert marked insecure in client profile.
			config.InsecureSkipVerify = true
		}
		secure := tls.Client(conn, config)
		if err := secure.HandshakeContext(ctx); err != nil {
			log.Printf("sshctl: listener check inbound=%d kind=%s addr=%s tls_err=%v", target.ID, target.Kind, dialedAddr, err)
			return classifyTLSError(err)
		}
		stream = secure
	}
	switch target.Kind {
	case "mixed", "socks":
		// Negotiate supported authentication modes. No user credentials and
		// no CONNECT request or external destination are ever sent.
		if _, err := stream.Write([]byte{5, 2, 0, 2}); err != nil {
			return errors.New("SOCKS5 协商写入失败")
		}
		var reply [2]byte
		if _, err := io.ReadFull(stream, reply[:]); err != nil || reply[0] != 5 || (reply[1] != 0 && reply[1] != 2) {
			return errors.New("SOCKS5 协商未收到有效响应")
		}
	case "http":
		if _, err := io.WriteString(stream, "OPTIONS * HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"); err != nil {
			return errors.New("HTTP 协商写入失败")
		}
		var status [12]byte
		if _, err := io.ReadFull(stream, status[:]); err != nil || (string(status[:9]) != "HTTP/1.1 " && string(status[:9]) != "HTTP/1.0 ") {
			return errors.New("HTTP 协商未收到有效响应")
		}
		code, err := strconv.Atoi(string(status[9:]))
		if err != nil || code < 200 || code >= 500 {
			return errors.New("HTTP 服务状态异常")
		}
	}
	return nil
}

var listenerCheckBackoff = []time.Duration{
	0,
	250 * time.Millisecond,
	500 * time.Millisecond,
	1 * time.Second,
	1500 * time.Millisecond,
	2 * time.Second,
}

// A startup grace period covers listeners binding after systemd announces
// active on loaded VPS nodes. This retries only the check, never a write or restart.
func verifyListeners(parent context.Context, listeners []ManagedListener, dial loopbackDial) error {
	if len(listeners) == 0 {
		return nil
	}
	totalTimeout := min(60*time.Second, max(20*time.Second, time.Duration(len(listeners))*8*time.Second))
	ctx, cancel := context.WithTimeout(parent, totalTimeout)
	defer cancel()
	for _, target := range listeners {
		var err error
		for attempt, delay := range listenerCheckBackoff {
			if ctx.Err() != nil {
				return fmt.Errorf("入站 %d 验收超时或取消: %w", target.ID, ctx.Err())
			}
			if attempt > 0 {
				select {
				case <-ctx.Done():
					return fmt.Errorf("入站 %d 验收超时或取消: %w", target.ID, ctx.Err())
				case <-time.After(delay):
				}
			}
			checkCtx, stop := context.WithTimeout(ctx, 5*time.Second)
			err = target.check(checkCtx, dial)
			if checkCtx.Err() != nil && err != nil {
				var perm permanentCheckError
				if !errors.As(err, &perm) {
					err = checkCtx.Err()
				}
			}
			stop()
			if err == nil {
				break
			}
			var perm permanentCheckError
			if errors.As(err, &perm) {
				break
			}
		}
		if err != nil {
			return fmt.Errorf("入站 %d: %w", target.ID, err)
		}
	}
	return nil
}

func (target ManagedListener) LoopbackReachable() bool {
	return len(loopbackAddrs(target.Listen, target.Port)) > 0
}
