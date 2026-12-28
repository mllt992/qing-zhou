package sshctl

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"strconv"
	"time"
)

// A ManagedListener is selected by the controller from a registered inbound
// that also exists in the final generated config. There is no HTTP input here.
type ManagedListener struct {
	ID     int64
	Port   int
	Listen string
	Kind   string
	TLS    bool
	Name   string
	Leaf   *x509.Certificate
}

var ErrRejectedBusiness = errors.New("候选配置业务验收失败")

type loopbackDial func(context.Context, string, string) (net.Conn, error)

func loopbackAddr(listen string, port int) string {
	if port < 1 || port > 65535 {
		return ""
	}
	switch listen {
	case "", "localhost", "0.0.0.0":
		listen = "127.0.0.1"
	case "::", "::0":
		listen = "::1"
	}
	ip, err := netip.ParseAddr(listen)
	if err != nil || ip.Zone() != "" || !ip.Unmap().IsLoopback() {
		return ""
	}
	return net.JoinHostPort(ip.Unmap().String(), strconv.Itoa(port))
}

func (target ManagedListener) check(ctx context.Context, dial loopbackDial) error {
	addr := loopbackAddr(target.Listen, target.Port)
	if addr == "" || target.ID <= 0 {
		return errors.New("仅允许核验登记入站的回环监听")
	}
	conn, err := dial(ctx, "tcp", addr)
	if err != nil {
		return errors.New("SSH 回环连接失败，请检查监听状态和转发权限")
	}
	defer conn.Close()
	// SSH TCP channels do not support SetDeadline. Closing this channel (not
	// the pooled connection) also cancels protocol reads on timeout.
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	var stream io.ReadWriter = conn
	if target.TLS {
		if target.Name == "" {
			return errors.New("缺少 TLS 验证名称")
		}
		config := &tls.Config{MinVersion: tls.VersionTLS12, ServerName: target.Name}
		if target.Leaf != nil {
			config.RootCAs = x509.NewCertPool()
			config.RootCAs.AddCert(target.Leaf)
			config.VerifyConnection = func(cs tls.ConnectionState) error {
				if len(cs.PeerCertificates) == 0 || !target.Leaf.Equal(cs.PeerCertificates[0]) {
					return errors.New("部署证书不匹配")
				}
				return nil
			}
		}
		secure := tls.Client(conn, config)
		if err := secure.HandshakeContext(ctx); err != nil {
			return errors.New("TLS 握手或证书校验失败")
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

// A short startup grace period covers listeners binding just after systemd
// announces active. This retries only the check, never a write or restart.
func verifyListeners(parent context.Context, listeners []ManagedListener, dial loopbackDial) error {
	if len(listeners) == 0 {
		return nil
	}
	ctx, cancel := context.WithTimeout(parent, 12*time.Second)
	defer cancel()
	for _, target := range listeners {
		var err error
		for attempt := 0; attempt < 3; attempt++ {
			if ctx.Err() != nil {
				return fmt.Errorf("入站 %d 验收超时或取消: %w", target.ID, ctx.Err())
			}
			if attempt > 0 {
				select {
				case <-ctx.Done():
					return fmt.Errorf("入站 %d 验收超时或取消: %w", target.ID, ctx.Err())
				case <-time.After(time.Duration(attempt) * 150 * time.Millisecond):
				}
			}
			checkCtx, stop := context.WithTimeout(ctx, 2*time.Second)
			err = target.check(checkCtx, dial)
			if checkCtx.Err() != nil {
				err = checkCtx.Err()
			}
			stop()
			if err == nil {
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
	return loopbackAddr(target.Listen, target.Port) != ""
}
