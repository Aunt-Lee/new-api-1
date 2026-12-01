package service

import (
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSanitizePublicErrorEventsHidesProtectedKeywords(t *testing.T) {
	cases := []string{
		`{"error":{"message":"upstream billing failure","type":"rate_limit_error","code":"rate_limit_exceeded","metadata":{"raw":"private"}},"reason":"private","msg":"private"}`,
		`{"type":"error","error":{"type":"overloaded_error","message":"BALANCE too low","detail":"private"},"body":"private"}`,
		`{"type":"error","message":"InFlUeNce limit","code":"invalid_request_error","sequence_number":3,"detail":"private"}`,
		`{"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"message":"billing rejected","code":"rate_limit_exceeded"},"metadata":{"raw":"private"},"reason":"private","usage":{"output_tokens":2}},"metadata":"private"}`,
		`{"type":"error","event_id":"evt_1","error":{"message":"balance error","code":"invalid_request_error","param":"model"},"diagnostics":"private"}`,
	}
	for _, input := range cases {
		public, err := SanitizePublicErrorEvent([]byte(input), http.StatusInternalServerError)
		require.NoError(t, err)
		lower := strings.ToLower(string(public))
		assert.NotContains(t, lower, "billing")
		assert.NotContains(t, lower, "balance")
		assert.NotContains(t, lower, "influence")
		assert.NotContains(t, lower, "private")
		assert.NotContains(t, string(public), `detail`)
		assert.NotContains(t, string(public), `reason`)
		assert.NotContains(t, string(public), `diagnostics`)
		var envelope map[string]any
		require.NoError(t, common.Unmarshal(public, &envelope))
	}
}

func TestSanitizePublicErrorEventKeepsProtocolFields(t *testing.T) {
	input := []byte(`{"type":"response.failed","response":{"id":"resp_1","status":"failed","error":{"message":"BILLING rejected","code":"rate_limit_exceeded"},"usage":{"output_tokens":2}},"metadata":"private"}`)
	public, err := SanitizePublicErrorEvent(input, http.StatusInternalServerError)
	require.NoError(t, err)
	var envelope map[string]any
	require.NoError(t, common.Unmarshal(public, &envelope))
	assert.Equal(t, "response.failed", envelope["type"])
	response := envelope["response"].(map[string]any)
	assert.Equal(t, "resp_1", response["id"])
	assert.Equal(t, "failed", response["status"])
	assert.NotContains(t, strings.ToLower(string(public)), "billing")
}

func TestSanitizePublicErrorEventHidesProtectedKeywords(t *testing.T) {
	input := []byte(`{"error":{"message":"Your BILLING quota exceeded","code":"balance_error","detail":"private"}}`)
	public, err := SanitizePublicErrorEvent(input, http.StatusPaymentRequired)
	require.NoError(t, err)
	lower := strings.ToLower(string(public))
	assert.NotContains(t, lower, "billing")
	assert.NotContains(t, lower, "balance")
	assert.NotContains(t, lower, "private")
}

func TestSanitizePublicErrorEventKeepsChineseText(t *testing.T) {
	input := []byte(`{"error":{"message":"你好，请求超时"}}`)
	public, err := SanitizePublicErrorEvent(input, http.StatusGatewayTimeout)
	require.NoError(t, err)
	assert.Contains(t, string(public), "你好")
}

func TestSanitizePublicErrorEventLeavesOrdinaryErrorUntouched(t *testing.T) {
	for _, input := range []string{
		`{"error":{"message":"upstream error","type":"rate_limit_error","code":"rate_limit_exceeded","detail":"private"}}`,
		`{"type":"error","error":{"type":"overloaded_error","message":"upstream error","detail":"private"}}`,
	} {
		public, err := SanitizePublicErrorEvent([]byte(input), http.StatusInternalServerError)
		require.NoError(t, err)
		assert.Equal(t, input, string(public))
	}
}

func TestSanitizePublicErrorLeavesSuccessfulOutputUntouched(t *testing.T) {
	for _, input := range []string{
		`{"choices":[{"delta":{"content":"你好"}}]}`,
		`{"type":"response.output_text.delta","delta":"error: 错误"}`,
		`{"type":"response.function_call_arguments.delta","delta":"{\"error\":\"错误\"}"}`,
		`{"type":"response.completed","response":{"error":null,"metadata":{"title":"你好"}}}`,
		`{"error":null,"choices":[]}`,
		`[DONE]`,
	} {
		public, err := SanitizePublicErrorEvent([]byte(input), http.StatusOK)
		require.NoError(t, err)
		assert.Equal(t, input, string(public))
	}
}
