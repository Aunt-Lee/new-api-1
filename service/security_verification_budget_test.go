package service

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
)

// The in-memory failure budget must lock the user out only after the
// configured number of FAILED attempts, and successful verifications (which
// never call RecordVerificationFailure) must never consume the budget.
func TestVerificationFailureBudgetLocksAfterLimit(t *testing.T) {
	if common.RedisEnabled {
		t.Skip("memory-path test only")
	}
	identity := AuthIdentity{UserID: 999901, SessionID: "budget-test", UserAuthVersion: 1, SessionVersion: 1}

	for i := 0; i < common.CriticalRateLimitNum; i++ {
		if retryAfter, limited := VerificationAttemptLimited(identity); limited {
			t.Fatalf("attempt %d unexpectedly limited (retryAfter=%d)", i+1, retryAfter)
		}
		RecordVerificationFailure(identity)
	}
	retryAfter, limited := VerificationAttemptLimited(identity)
	if !limited {
		t.Fatalf("expected limit after %d failures", common.CriticalRateLimitNum)
	}
	if retryAfter <= 0 {
		t.Fatalf("expected positive retryAfter, got %d", retryAfter)
	}

	// A different user shares nothing.
	other := AuthIdentity{UserID: 999902, SessionID: "budget-test-other", UserAuthVersion: 1, SessionVersion: 1}
	if _, limited := VerificationAttemptLimited(other); limited {
		t.Fatalf("other user unexpectedly limited")
	}
}

func TestVerificationFailureBudgetAllowsRepeatedSuccess(t *testing.T) {
	if common.RedisEnabled {
		t.Skip("memory-path test only")
	}
	identity := AuthIdentity{UserID: 999903, SessionID: "budget-test-success", UserAuthVersion: 1, SessionVersion: 1}

	// Far more attempts than the limit, none failing: never limited.
	for i := 0; i < common.CriticalRateLimitNum*3; i++ {
		if retryAfter, limited := VerificationAttemptLimited(identity); limited {
			t.Fatalf("successful attempt %d unexpectedly limited (retryAfter=%d)", i+1, retryAfter)
		}
	}
}
