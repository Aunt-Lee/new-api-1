package service

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

const (
	// Invoice PDFs live outside the database. The host mounts ./data at /data,
	// so a container rebuild keeps previously issued invoices.
	InvoiceFileDir = "/data/invoices"
	// MaxInvoiceFileSize is 10 MiB, enforced both on upload and on read.
	MaxInvoiceFileSize = 10 << 20
)

var (
	ErrInvalidInvoicePdf = errors.New("invoice file must be a PDF of at most 10 MB")
	ErrUnsafeInvoicePath = errors.New("unsafe invoice file path")
)

// ValidatePdf checks the %PDF magic bytes and the 10 MB limit.
func ValidatePdf(data []byte) error {
	if len(data) == 0 || len(data) > MaxInvoiceFileSize || !bytes.HasPrefix(data, []byte("%PDF")) {
		return ErrInvalidInvoicePdf
	}
	return nil
}

// SaveInvoiceFile writes a validated PDF under /data/invoices using a random
// flat filename. It returns a relative path; only that relative path is stored
// in the database. Directory traversal via the uploaded name is impossible.
func SaveInvoiceFile(appId int, filename string, data []byte) (string, error) {
	if err := ValidatePdf(data); err != nil {
		return "", err
	}
	if appId <= 0 {
		return "", errors.New("invalid invoice application id")
	}
	if err := os.MkdirAll(InvoiceFileDir, 0o750); err != nil {
		return "", err
	}
	relativePath := fmt.Sprintf("inv_%d_%s.pdf", appId, common.GetRandomString(16))
	if err := os.WriteFile(filepath.Join(InvoiceFileDir, relativePath), data, 0o600); err != nil {
		return "", err
	}
	// The uploaded name is intentionally not used for storage; it is passed in
	// only so callers can keep a human-friendly name in the application row.
	_ = filename
	return relativePath, nil
}

// ReadInvoiceFile reads a previously stored relative path. Absolute paths,
// parent traversal and nested paths are rejected before touching the disk.
func ReadInvoiceFile(relativePath string) ([]byte, error) {
	relativePath = strings.TrimSpace(relativePath)
	if relativePath == "" || filepath.IsAbs(relativePath) ||
		strings.Contains(relativePath, "..") || filepath.Base(relativePath) != relativePath {
		return nil, ErrUnsafeInvoicePath
	}
	data, err := os.ReadFile(filepath.Join(InvoiceFileDir, relativePath))
	if err != nil {
		return nil, err
	}
	if err := ValidatePdf(data); err != nil {
		return nil, err
	}
	return data, nil
}
