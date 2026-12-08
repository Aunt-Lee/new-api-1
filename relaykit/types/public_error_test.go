package types

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestPublicErrorPreservesInternalDiagnostics(t *testing.T) {
	upstream := OpenAIError{
		Message: "upstream rate limit",
		Type:    "rate_limit_error", Code: "rate_limit_exceeded", Param: "model",
		Metadata: []byte(`{"raw":"internal detail"}`),
	}
	err := WithOpenAIError(upstream, http.StatusTooManyRequests)
	original := err.Error()
	originalRelay := err.ToOpenAIError()
	public := err.ToPublicOpenAIError()
	// Real diagnostic text is now exposed to users.
	assert.Contains(t, public.Message, "upstream rate limit")
	assert.NotContains(t, public.Message, "internal detail")
	assert.Equal(t, "rate_limit_error", public.Type)
	assert.Equal(t, "rate_limit_exceeded", public.Code)
	assert.Equal(t, "model", public.Param)
	assert.Nil(t, public.Metadata)
	assert.Equal(t, http.StatusTooManyRequests, err.StatusCode)
	assert.Equal(t, original, err.Error())
	assert.Equal(t, originalRelay, err.ToOpenAIError())
	assert.Contains(t, err.ToPublicClaudeError().Message, "upstream rate limit")
}

func TestPublicErrorMessages(t *testing.T) {
	cases := []struct {
		name string
		err  *NewAPIError
		want string
	}{
		{"quota", NewError(errors.New("quota exhausted"), ErrorCodeInsufficientUserQuota), "quota exhausted"},
		{"body size", NewErrorWithStatusCode(errors.New("too large"), ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge), "too large"},
		{"local rate limit", NewErrorWithStatusCode(errors.New("slow down"), "", http.StatusTooManyRequests), "slow down"},
		{"authentication", NewErrorWithStatusCode(errors.New("bad token"), "", http.StatusUnauthorized), "bad token"},
		{"invalid request", NewError(errors.New("bad request"), ErrorCodeInvalidRequest), "bad request"},
		{"timeout", WithOpenAIError(OpenAIError{Message: "gateway timeout"}, http.StatusGatewayTimeout), "gateway timeout"},
		{"claude rate limit", WithClaudeError(ClaudeError{Type: "rate_limit_error", Message: "slow down"}, http.StatusInternalServerError), "slow down"},
		{"fallback", WithOpenAIError(OpenAIError{Message: "private diagnostic"}, http.StatusInternalServerError), "private diagnostic"},
		{"nil", nil, "Internal server error"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, tc.err.ToPublicOpenAIError().Message)
			assert.Equal(t, tc.want, tc.err.ToPublicClaudeError().Message)
		})
	}
}

func TestPublicErrorHidesProtectedKeywords(t *testing.T) {
	// Protected keywords are hidden regardless of case, in any exposed field.
	cases := []struct {
		name    string
		message string
		code    string
		typ     string
	}{
		{"message lower", "billing failed", "", ""},
		{"message upper", "BILLING FAILED", "", ""},
		{"message mixed", "BiLLiNg failed", "", ""},
		{"balance", "insufficient balance", "", ""},
		{"balance upper", "BALANCE too low", "", ""},
		{"influence", "influence limit", "", ""},
		{"influence mixed", "InFlUeNce limit", "", ""},
		{"code field", "real error", "billing_error", ""},
		{"type field", "real error", "", "balance_error"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := WithOpenAIError(OpenAIError{Message: tc.message, Code: tc.code, Type: tc.typ}, http.StatusInternalServerError)
			public := err.ToPublicOpenAIError()
			for _, field := range []string{public.Message, public.Type, public.Param, fmt.Sprint(public.Code)} {
				assert.NotContains(t, strings.ToLower(field), "billing")
				assert.NotContains(t, strings.ToLower(field), "balance")
				assert.NotContains(t, strings.ToLower(field), "influence")
			}
			claude := err.ToPublicClaudeError()
			assert.NotContains(t, strings.ToLower(claude.Message), "billing")
			assert.NotContains(t, strings.ToLower(claude.Message), "balance")
			assert.NotContains(t, strings.ToLower(claude.Message), "influence")
			// Internal error remains intact for retry/billing/admin use.
			assert.Contains(t, err.Error(), tc.message)
		})
	}
}

func TestPublicErrorRemovesNonIdentifierFields(t *testing.T) {
	err := WithOpenAIError(OpenAIError{Message: "private", Type: "internal detail", Code: map[string]any{"detail": "private"}, Param: "internal token"}, http.StatusInternalServerError)
	public := err.ToPublicOpenAIError()
	assert.Equal(t, "private", public.Message)
	assert.Equal(t, "upstream_error", public.Code)
	assert.Empty(t, public.Param)
}

// Chinese anywhere in the error (message, type, code or param) hides the
// entire error behind the generic message: upstream CJK diagnostics must not
// be surfaced, and a keyword deny-list can not enumerate them.
func TestPublicErrorHidesChineseErrors(t *testing.T) {
	err := WithOpenAIError(OpenAIError{Message: "private", Type: "上游", Code: map[string]any{"detail": "private"}, Param: "密钥"}, http.StatusInternalServerError)
	public := err.ToPublicOpenAIError()
	assert.Equal(t, "Upstream request failed", public.Message)
	assert.Equal(t, "upstream_error", public.Code)
	assert.Empty(t, public.Param)
	assert.Nil(t, public.Metadata)
	assert.Equal(t, "Upstream request failed", err.ToPublicClaudeError().Message)
}

func TestPublicErrorKeepsURLMasking(t *testing.T) {
	upstreamURL := "https://api.example.com/v1"
	err := WithOpenAIError(OpenAIError{Message: "request to " + upstreamURL + " failed", Type: "upstream_error"}, http.StatusBadGateway)
	public := err.ToPublicOpenAIError(upstreamURL)
	assert.NotContains(t, public.Message, "api.example.com")
	assert.Contains(t, public.Message, "failed")
}

func TestPublicErrorIgnoresGeneratedRequestIDSuffix(t *testing.T) {
	// rc51 callers append a request id before conversion. The suffix is a
	// machine identifier, so a protected substring inside it must not hide
	// an otherwise ordinary error.
	err := WithOpenAIError(OpenAIError{Message: "upstream failed (request id: req-billing-123)", Type: "upstream_error"}, http.StatusBadGateway)
	public := err.ToPublicOpenAIError()
	assert.Contains(t, public.Message, "upstream failed")
	assert.NotContains(t, public.Message, "Internal server error")

	// A protected keyword in the real diagnostic still hides the whole error.
	hidden := WithOpenAIError(OpenAIError{Message: "BILLING failed (request id: req-123)", Type: "upstream_error"}, http.StatusBadGateway)
	assert.Equal(t, "Upstream request failed", hidden.ToPublicOpenAIError().Message)
}

func TestContainsHiddenPublicKeyword(t *testing.T) {
	for _, text := range []string{"billing", "BILLING", "BiLLiNg", "a balance left", "INFLUENCE"} {
		assert.True(t, ContainsHiddenPublicKeyword(text), text)
	}
	for _, text := range []string{"", "bill", "postgres", "all fine"} {
		assert.False(t, ContainsHiddenPublicKeyword(text), text)
	}
}

// Chinese characters (and CJK punctuation) hide the whole error: upstream CJK
// diagnostics must never be surfaced, and they can not be enumerated in a
// keyword deny-list.
func TestContainsHiddenPublicKeywordChinese(t *testing.T) {
	for _, text := range []string{
		"余额不足",               // Chinese characters
		"内部错误",               // Chinese characters
		"upstream says 额度不足", // mixed English + Chinese
		"，。！？",               // CJK / full-width punctuation only
		"订单不存在（id: 123）",     // full-width parentheses
	} {
		assert.True(t, ContainsHiddenPublicKeyword(text), text)
	}
	// Non-CJK text must not be affected.
	for _, text := range []string{"payment required", "café résumé", "emoji 😊 ok", "503 from upstream"} {
		assert.False(t, ContainsHiddenPublicKeyword(text), text)
	}
}
