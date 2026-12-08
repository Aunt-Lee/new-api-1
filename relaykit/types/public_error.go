package types

import (
	"net/http"
	"strings"
	"unicode"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
)

// hiddenPublicErrorKeywords is a case-insensitive deny-list. If any of these
// substrings is present in an error, the whole error content is withheld from
// end users and replaced by a generic message. Internal diagnostics remain
// available for retry decisions, billing rules and administrator logs.
var hiddenPublicErrorKeywords = []string{"billing", "balance", "influence"}

// ContainsHiddenPublicKeyword reports whether text carries a protected keyword
// (billing/balance/influence, case-insensitive). Exported for other layers that
// surface error text to users, such as the user-facing log view.
func ContainsHiddenPublicKeyword(text string) bool {
	return containsHiddenPublicKeyword(text)
}

// containsHiddenPublicKeyword reports whether text carries a protected keyword
// (case-insensitive) or any Chinese character. Upstream errors containing
// Chinese text are withheld from end users entirely: the deny-list below can
// not enumerate every provider-internal phrase, while CJK messages almost
// always originate from upstream diagnostics that must not be surfaced.
func containsHiddenPublicKeyword(text string) bool {
	if text == "" {
		return false
	}
	if containsCJK(text) {
		return true
	}
	lower := strings.ToLower(text)
	for _, keyword := range hiddenPublicErrorKeywords {
		if strings.Contains(lower, keyword) {
			return true
		}
	}
	return false
}

// containsCJK reports whether text contains any Han (Chinese) character or
// CJK punctuation. Characters are Unicode code points once decoded, so each
// rune is checked against the corresponding character ranges:
//   - Han script (Chinese characters, shared with Japanese kanji)
//   - U+3000-U+303F: CJK symbols and punctuation (。、「」《》…)
//   - U+FF00-U+FFEF: full-width forms (，！？；：（）％)
func containsCJK(text string) bool {
	for _, ch := range text {
		if unicode.Is(unicode.Han, ch) ||
			(ch >= 0x3000 && ch <= 0x303F) ||
			(ch >= 0xFF00 && ch <= 0xFFEF) {
			return true
		}
	}
	return false
}

// publicRawMessage returns the diagnostic text safe to expose. WithOpenAIError
// appends the raw upstream metadata ("<msg> (<metadata json>)") to the relay
// message for admin diagnostics; that metadata is internal and is stripped
// here so it is never surfaced to end users.
func (e *NewAPIError) publicRawMessage() string {
	if e == nil {
		return ""
	}
	msg := e.ToOpenAIError().Message
	if len(e.Metadata) > 0 {
		suffix := " (" + string(e.Metadata) + ")"
		msg = strings.TrimSuffix(msg, suffix)
	}
	return msg
}

// PublicMessage returns the real diagnostic text to end users. It is withheld
// only when the message carries a protected keyword or is empty; internal
// errors remain available for retry decisions, billing rules and admin logs.
func (e *NewAPIError) PublicMessage() string {
	if e == nil {
		return "Internal server error"
	}
	raw := e.publicRawMessage()
	if containsHiddenPublicKeyword(withoutRequestIDSuffix(raw)) {
		return e.genericPublicMessage()
	}
	if raw == "" {
		return e.genericPublicMessage()
	}
	return raw
}

// genericPublicMessage is the safe fallback used when public error content is
// withheld.
func (e *NewAPIError) genericPublicMessage() string {
	if e == nil {
		return "Internal server error"
	}
	if e.StatusCode == http.StatusRequestEntityTooLarge {
		return "Request body too large"
	}
	switch e.GetErrorCode() {
	case ErrorCodeInsufficientUserQuota, ErrorCodePreConsumeTokenQuotaFailed, "insufficient_quota":
		return "Insufficient quota"
	case ErrorCodePromptBlocked, ErrorCodeSensitiveWordsDetected, ErrorCodeViolationFeeGrokCSAM, "content_policy_violation", "content_moderation_failed":
		return "Content policy violation"
	case ErrorCodeInvalidRequest, ErrorCodeBadRequestBody, ErrorCodeReadRequestBodyFailed, "invalid_request_error", "context_length_exceeded":
		return "Invalid request"
	case ErrorCodeModelNotFound, ErrorCodeGetChannelFailed, ErrorCodeChannelNoAvailableKey, "model_not_available", "overloaded_error":
		return "Model temporarily unavailable"
	case ErrorCodeAccessDenied:
		return "Access denied"
	case "rate_limit_exceeded", "rate_limit_error":
		return "Upstream rate limit exceeded"
	}
	switch e.ToOpenAIError().Type {
	case "rate_limit_error":
		return "Upstream rate limit exceeded"
	case "invalid_request_error":
		return "Invalid request"
	case "authentication_error", "permission_error":
		return "Upstream authentication failed"
	case "overloaded_error", "not_found_error":
		return "Model temporarily unavailable"
	}
	switch e.StatusCode {
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return "Invalid request"
	case http.StatusUnauthorized, http.StatusForbidden:
		if e.GetErrorType() == ErrorTypeNewAPIError {
			return "Authentication failed"
		}
		return "Upstream authentication failed"
	case http.StatusNotFound, http.StatusServiceUnavailable:
		return "Model temporarily unavailable"
	case http.StatusTooManyRequests:
		if e.GetErrorType() == ErrorTypeNewAPIError {
			return "Rate limit exceeded"
		}
		return "Upstream rate limit exceeded"
	case http.StatusRequestTimeout, http.StatusGatewayTimeout:
		return "Upstream request timed out"
	}
	if e.GetErrorType() == ErrorTypeNewAPIError {
		return "Internal server error"
	}
	return "Upstream request failed"
}

// PublicErrorIdentifier allows only machine identifiers to accompany the
// public message. In particular upstream metadata can contain the original
// response body and is not public.
func PublicErrorIdentifier(value string) string {
	if len(value) > 128 {
		return ""
	}
	for _, ch := range value {
		if ch >= 'a' && ch <= 'z' || ch >= 'A' && ch <= 'Z' || ch >= '0' && ch <= '9' || strings.ContainsRune("_.:-[]", ch) {
			continue
		}
		return ""
	}
	return value
}

// withoutRequestIDSuffix drops the generated " (request id: ...)" suffix that
// rc51 callers append before converting an error. It is a machine identifier,
// not diagnostics, so a protected substring inside it must not hide the error.
func withoutRequestIDSuffix(message string) string {
	const marker = " (request id: "
	if index := strings.LastIndex(message, marker); index >= 0 && strings.HasSuffix(message, ")") {
		return message[:index]
	}
	return message
}

// exposesProtectedKeyword checks every raw field that may be surfaced to a
// user, before identifier sanitization can strip suspicious characters.
func exposesProtectedKeyword(err OpenAIError) bool {
	if containsHiddenPublicKeyword(err.Message) {
		return true
	}
	if containsHiddenPublicKeyword(err.Type) || containsHiddenPublicKeyword(err.Param) {
		return true
	}
	switch code := err.Code.(type) {
	case string:
		return containsHiddenPublicKeyword(code)
	case ErrorCode:
		return containsHiddenPublicKeyword(string(code))
	}
	return false
}

// ToPublicOpenAIError returns the error shape clients receive. Real diagnostic
// text is public, except that a protected keyword anywhere hides the entire
// error. Upstream URL masking is preserved from ToOpenAIError.
func (e *NewAPIError) ToPublicOpenAIError(upstreamURLs ...string) OpenAIError {
	var result OpenAIError
	if e != nil {
		result = e.ToOpenAIError(upstreamURLs...)
		// Strip internal metadata from the message before it reaches users.
		if len(e.Metadata) > 0 {
			raw := e.publicRawMessage()
			if e.errorCode != ErrorCodeCountTokenFailed {
				raw = kitutil.MaskSensitiveInfo(raw, upstreamURLs...)
			}
			if raw == "" {
				raw = string(e.errorType)
			}
			result.Message = raw
		}
	}
	// Upstream metadata can carry the original response body; never public.
	result.Metadata = nil
	// Inspect every field that can reach the client before sanitizing. A
	// protected keyword anywhere hides the entire error. The generated request
	// id suffix is excluded: it is an identifier, not diagnostic text.
	check := result
	check.Message = withoutRequestIDSuffix(result.Message)
	hideAll := exposesProtectedKeyword(check)
	if e == nil || hideAll || result.Message == "" {
		result.Message = e.genericPublicMessage()
		result.Type = "upstream_error"
		result.Param = ""
		result.Code = "upstream_error"
		return result
	}
	result.Type = PublicErrorIdentifier(result.Type)
	if result.Type == "" {
		result.Type = "upstream_error"
	}
	result.Param = PublicErrorIdentifier(result.Param)
	switch code := result.Code.(type) {
	case string:
		result.Code = PublicErrorIdentifier(code)
	case ErrorCode:
		result.Code = PublicErrorIdentifier(string(code))
	case nil, int, int64, float64:
	default:
		result.Code = "upstream_error"
	}
	return result
}

// ToPublicClaudeError is the Claude-format counterpart of ToPublicOpenAIError.
func (e *NewAPIError) ToPublicClaudeError(upstreamURLs ...string) ClaudeError {
	var result ClaudeError
	if e != nil {
		result = e.ToClaudeError(upstreamURLs...)
	}
	result.Message = e.ToPublicOpenAIError(upstreamURLs...).Message
	result.Type = PublicErrorIdentifier(result.Type)
	if result.Type == "" || containsHiddenPublicKeyword(result.Type) {
		result.Type = "api_error"
	}
	return result
}
