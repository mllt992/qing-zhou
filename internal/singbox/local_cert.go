package singbox

import (
	"crypto/x509"
	"errors"
	"io"
	"os"
	"time"
)

// ReadLocalCertificate reads only a bounded, regular public certificate file.
// Never read the private key or echo paths and PEM data in diagnostics.
func ReadLocalCertificate(path string) (*x509.Certificate, error) {
	const limit = 1 << 20
	st, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || st.Size() == 0 || st.Size() > limit {
		return nil, errors.New("invalid certificate file")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, err
	}
	cert := ParseLeafCert(string(data))
	if len(data) > limit || cert == nil {
		return nil, errors.New("unrecognized certificate")
	}
	return cert, nil
}

func CertificateTimeProblem(cert *x509.Certificate, now time.Time) string {
	switch {
	case cert == nil:
		return "无法解析证书，请核对证书内容"
	case !now.Before(cert.NotAfter):
		return "证书已过期，请续签并重新下发"
	case now.Before(cert.NotBefore):
		return "证书尚未生效，请核对系统时间或替换证书"
	default:
		return ""
	}
}
