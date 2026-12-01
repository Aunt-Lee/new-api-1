package service

import (
	"bytes"
	"encoding/json"
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/tidwall/gjson"
)

// SanitizePublicErrorResponse keeps upstream diagnostics in server logs, not
// in client-facing error events. It is a no-op for successful streaming chunks.
func SanitizePublicErrorResponse(c *gin.Context, data []byte, statusCode int) ([]byte, error) {
	public, err := SanitizePublicErrorEvent(data, statusCode)
	if err != nil || !bytes.Equal(public, data) {
		logger.LogWarn(c, "upstream error event: "+common.LocalLogPreview(common.MaskSensitiveInfo(string(data))))
	}
	return public, err
}

// IsPublicErrorEvent inspects only protocol-level fields, never model text or
// tool arguments. Normal streaming chunks do not need full JSON decoding.
func IsPublicErrorEvent(data []byte) bool {
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' {
		return false
	}
	values := gjson.GetManyBytes(data, "type", "error", "response.error")
	switch values[0].String() {
	case "error", "upstream_error", "response.error", "response.failed":
		return true
	}
	return values[1].Exists() && values[1].Type != gjson.Null || values[2].Exists() && values[2].Type != gjson.Null
}

// SanitizePublicErrorEvent allows only protocol fields on error envelopes.
// Successful model output, including Chinese text, remains byte-for-byte intact.
func SanitizePublicErrorEvent(data []byte, statusCode int) ([]byte, error) {
	if !IsPublicErrorEvent(data) {
		return data, nil
	}
	// rc51 already exposes real diagnostics. Only rewrite an error envelope
	// when a protected keyword is present, so the wire format of ordinary
	// error events stays byte-for-byte compatible with existing clients.
	if !types.ContainsHiddenPublicKeyword(string(data)) {
		return data, nil
	}
	var envelope map[string]json.RawMessage
	if err := common.Unmarshal(data, &envelope); err != nil {
		return nil, err
	}
	var eventType string
	_ = common.Unmarshal(envelope["type"], &eventType)
	public := make(map[string]any)
	for _, key := range []string{"type", "event_id", "sequence_number", "id", "object", "created_at", "status", "model", "output", "usage"} {
		if value, ok := envelope[key]; ok {
			public[key] = value
		}
	}
	if eventType != "" {
		public["type"] = types.PublicErrorIdentifier(eventType)
	}
	if nested := gjson.GetBytes(data, "response.error"); nested.Exists() && nested.Type != gjson.Null || eventType == "response.failed" {
		var response map[string]json.RawMessage
		_ = common.Unmarshal(envelope["response"], &response)
		publicResponse := make(map[string]any)
		for _, key := range []string{"id", "object", "created_at", "status", "model", "output", "usage"} {
			if value, ok := response[key]; ok {
				publicResponse[key] = value
			}
		}
		publicResponse["error"] = publicErrorValue(response["error"], statusCode)
		public["response"] = publicResponse
	}
	if upstream := gjson.GetBytes(data, "error"); upstream.Exists() && upstream.Type != gjson.Null {
		publicError := publicErrorValue(envelope["error"], statusCode)
		public["error"] = publicError
		// Claude's error contract contains only type and message.
		if eventType == "error" && !upstream.Get("code").Exists() && !upstream.Get("param").Exists() {
			public["error"] = types.ClaudeError{Type: publicError.Type, Message: publicError.Message}
		}
	} else if public["response"] == nil {
		// Responses API also uses flattened error events (message/code/param).
		publicError := publicErrorValue(data, statusCode)
		public["message"] = publicError.Message
		public["code"] = publicError.Code
		public["param"] = publicError.Param
	}
	return common.Marshal(public)
}

func publicErrorValue(encoded []byte, statusCode int) types.OpenAIError {
	var upstream types.OpenAIError
	if err := common.Unmarshal(encoded, &upstream); err != nil {
		upstream.Message = ""
	}
	if statusCode < 400 {
		statusCode = http.StatusInternalServerError
	}
	return types.WithOpenAIError(upstream, statusCode).ToPublicOpenAIError()
}
