package model

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const invoiceTestFeeCents int64 = 100 // ¥100 × 5% ÷ 7.3 ≈ $0.68, floor to $0 → $1 minimum

func setupInvoiceTest(t *testing.T, userID int, tradeNo string) (*InvoiceApplication, *InvoicePaymentOrder) {
	t.Helper()
	// AutoMigrate must be safe to run on every startup (upgrade path).
	require.NoError(t, DB.AutoMigrate(&InvoiceApplication{}, &InvoicePaymentOrder{}))
	require.NoError(t, DB.AutoMigrate(&InvoiceApplication{}, &InvoicePaymentOrder{}))

	t.Cleanup(func() {
		DB.Where("user_id = ?", userID).Delete(&InvoiceApplication{})
		DB.Where("user_id = ?", userID).Delete(&InvoicePaymentOrder{})
		DB.Where("id = ?", userID).Delete(&User{})
	})

	user := &User{
		Id:       userID,
		Username: fmt.Sprintf("invoice_test_%d", userID),
		AffCode:  fmt.Sprintf("invtest%d", userID),
		Status:   common.UserStatusEnabled,
		Quota:    12345,
	}
	require.NoError(t, DB.Create(user).Error)

	app := &InvoiceApplication{
		UserId:          userID,
		BuyerName:       "Test Buyer",
		TaxpayerId:      "TEST-TAX-ID",
		AmountCents:     10000,
		InvoiceType:     InvoiceTypeNormal,
		InvoiceCategory: InvoiceCategoryFixed,
		InvoiceItem:     InvoiceItemTechService,
		Email:           "invoice@example.com",
		FeeRatePercent:  5,
		FeeCents:        invoiceTestFeeCents,
		Status:          InvoiceStatusPendingPayment,
		TradeNo:         tradeNo,
		CreatedAt:       time.Now().Unix(),
		UpdatedAt:       time.Now().Unix(),
	}
	require.NoError(t, CreateApplication(app))

	order := &InvoicePaymentOrder{
		TradeNo:         tradeNo,
		ApplicationId:   app.Id,
		UserId:          userID,
		FeeCents:        invoiceTestFeeCents,
		PaymentMethod:   PaymentMethodWaffoPancake,
		PaymentProvider: PaymentProviderWaffoPancake,
		Status:          common.TopUpStatusPending,
		CreateTime:      time.Now().Unix(),
	}
	require.NoError(t, CreatePaymentOrder(order))
	return app, order
}

func invoiceTestQuota(t *testing.T, userID int) int {
	t.Helper()
	var user User
	require.NoError(t, DB.Select("quota").Where("id = ?", userID).First(&user).Error)
	return user.Quota
}

func invoiceTestTopUpCount(t *testing.T, tradeNo string) int64 {
	t.Helper()
	var count int64
	require.NoError(t, DB.Model(&TopUp{}).Where("trade_no = ?", tradeNo).Count(&count).Error)
	return count
}

func TestInvoicePaymentCompletionIsIdempotentAndNeverCreditsBalance(t *testing.T) {
	app, order := setupInvoiceTest(t, 910001, "INV-TEST-IDEMPOTENT")

	require.NoError(t, CompleteInvoicePayment(order.TradeNo, `{"event":"order.completed"}`, PaymentProviderWaffoPancake, ""))
	// A repeated gateway callback must be a no-op, not a second settlement.
	require.NoError(t, CompleteInvoicePayment(order.TradeNo, `{"event":"order.completed"}`, PaymentProviderWaffoPancake, ""))

	settled, err := GetPaymentOrderByTradeNo(order.TradeNo)
	require.NoError(t, err)
	assert.Equal(t, common.TopUpStatusSuccess, settled.Status)
	assert.NotZero(t, settled.PaidAt)

	updated, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusPendingInvoice, updated.Status)

	assert.Equal(t, 12345, invoiceTestQuota(t, 910001))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestInvoicePaymentCompletionRejectsWrongProvider(t *testing.T) {
	app, order := setupInvoiceTest(t, 910002, "INV-TEST-PROVIDER")

	err := CompleteInvoicePayment(order.TradeNo, "", PaymentProviderStripe, "")
	require.ErrorIs(t, err, ErrPaymentMethodMismatch)

	pending, err := GetPaymentOrderByTradeNo(order.TradeNo)
	require.NoError(t, err)
	assert.Equal(t, common.TopUpStatusPending, pending.Status)
	unchanged, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusPendingPayment, unchanged.Status)
	assert.Equal(t, 12345, invoiceTestQuota(t, 910002))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestInvoicePaymentCompletionRejectsNonPendingOrder(t *testing.T) {
	app, order := setupInvoiceTest(t, 910003, "INV-TEST-NONPENDING")
	require.NoError(t, ExpireInvoicePayment(order.TradeNo, PaymentProviderWaffoPancake))

	err := CompleteInvoicePayment(order.TradeNo, "", PaymentProviderWaffoPancake, "")
	require.ErrorIs(t, err, ErrInvoiceStatusInvalid)

	unchanged, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusPendingPayment, unchanged.Status)
	assert.Equal(t, 12345, invoiceTestQuota(t, 910003))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestValidateInvoicePayAmount(t *testing.T) {
	_, order := setupInvoiceTest(t, 910004, "INV-TEST-AMOUNT")

	testCases := []struct {
		name     string
		amount   string
		currency string
		wantErr  error
	}{
		{name: "exact amount", amount: "1.00", currency: "USD"},
		{name: "one cent rounding", amount: "1.01", currency: "usd"},
		{name: "underpaid by two cents", amount: "0.98", currency: "USD", wantErr: ErrInvoicePayAmountMismatch},
		{name: "overpaid", amount: "2.00", currency: "USD", wantErr: ErrInvoicePayAmountMismatch},
		{name: "wrong currency", amount: "1.00", currency: "CNY", wantErr: ErrInvoicePayAmountMismatch},
		{name: "not a number", amount: "abc", currency: "USD", wantErr: ErrInvoicePayAmountMismatch},
	}
	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateInvoicePayAmount(order.TradeNo, tc.amount, tc.currency)
			if tc.wantErr != nil {
				require.ErrorIs(t, err, tc.wantErr)
				return
			}
			require.NoError(t, err)
		})
	}

	t.Run("unknown order", func(t *testing.T) {
		require.ErrorIs(t, ValidateInvoicePayAmount("INV-TEST-MISSING", "1.00", "USD"), ErrInvoicePaymentOrderNotFound)
	})
}

func TestInvoiceApplicationStateTransitions(t *testing.T) {
	app, order := setupInvoiceTest(t, 910005, "INV-TEST-STATES")
	require.NoError(t, CompleteInvoicePayment(order.TradeNo, "", PaymentProviderWaffoPancake, ""))

	require.NoError(t, MarkInvoiced(app.Id, "invoice.pdf", "910005_invoice.pdf"))
	invoiced, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusInvoiced, invoiced.Status)
	assert.Equal(t, "910005_invoice.pdf", invoiced.InvoiceFilePath)
	assert.NotZero(t, invoiced.InvoicedAt)
	assert.Zero(t, invoiced.EmailSentAt)

	// A failed email must leave the application invoiced and allow a later retry.
	require.NoError(t, MarkEmailSent(app.Id))
	emailed, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusInvoiced, emailed.Status)
	assert.NotZero(t, emailed.EmailSentAt)

	require.NoError(t, MarkRefunded(app.Id))
	refunded, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusRefunded, refunded.Status)
	assert.Equal(t, 12345, invoiceTestQuota(t, 910005))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestCancelApplicationRequiresOwnerAndPendingPayment(t *testing.T) {
	app, _ := setupInvoiceTest(t, 910006, "INV-TEST-CANCEL")

	require.ErrorIs(t, CancelApplication(app.Id, 999999), ErrInvoiceApplicationNotFound)
	require.NoError(t, CancelApplication(app.Id, 910006))
	require.ErrorIs(t, CancelApplication(app.Id, 910006), ErrInvoiceStatusInvalid)

	cancelled, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusCancelled, cancelled.Status)
}

func TestCancelApplicationExpiresPendingPaymentOrder(t *testing.T) {
	app, order := setupInvoiceTest(t, 910007, "INV-TEST-CANCEL-EXPIRE")

	require.NoError(t, CancelApplication(app.Id, 910007))

	cancelled, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusCancelled, cancelled.Status)

	expiredOrder, err := GetPaymentOrderByTradeNo(order.TradeNo)
	require.NoError(t, err)
	assert.Equal(t, common.TopUpStatusExpired, expiredOrder.Status)

	// A still-valid hosted checkout cannot revive an expired order.
	require.ErrorIs(t, ValidateInvoicePayAmount(order.TradeNo, "7.50", "USD"), ErrInvoiceStatusInvalid)
	require.ErrorIs(t, CompleteInvoicePayment(order.TradeNo, "", PaymentProviderWaffoPancake, ""), ErrInvoiceStatusInvalid)
	assert.Equal(t, 12345, invoiceTestQuota(t, 910007))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestValidateInvoicePayAmountRejectsEmptyCurrency(t *testing.T) {
	_, order := setupInvoiceTest(t, 910008, "INV-TEST-NO-CURRENCY")

	for _, currency := range []string{"", "   ", "CNY"} {
		require.ErrorIs(t, ValidateInvoicePayAmount(order.TradeNo, "7.50", currency), ErrInvoicePayAmountMismatch)
	}
	require.NoError(t, ValidateInvoicePayAmount(order.TradeNo, "7.50", "usd"))
	assert.Equal(t, 12345, invoiceTestQuota(t, 910008))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestCompleteInvoicePaymentMarksOrphanPaidInsteadOfSilentSuccess(t *testing.T) {
	app, order := setupInvoiceTest(t, 910009, "INV-TEST-ORPHAN")
	// Simulate the race where a callback wins over cancellation: the order is
	// still pending but the application has already left pending_payment.
	require.NoError(t, DB.Model(&InvoiceApplication{}).Where("id = ?", app.Id).
		Updates(map[string]any{"status": InvoiceStatusCancelled}).Error)

	require.ErrorIs(t, CompleteInvoicePayment(order.TradeNo, `{"event":"order.completed"}`, PaymentProviderWaffoPancake, ""), ErrInvoiceOrphanPaid)

	orphan, err := GetPaymentOrderByTradeNo(order.TradeNo)
	require.NoError(t, err)
	assert.Equal(t, InvoicePaymentStatusOrphanPaid, orphan.Status)
	assert.NotZero(t, orphan.PaidAt)
	assert.Contains(t, orphan.ProviderPayload, "order.completed")

	stillCancelled, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusCancelled, stillCancelled.Status)

	// Repeated callback must not 500-loop or flip the anomaly back to success.
	require.NoError(t, CompleteInvoicePayment(order.TradeNo, "", PaymentProviderWaffoPancake, ""))
	afterRetry, err := GetPaymentOrderByTradeNo(order.TradeNo)
	require.NoError(t, err)
	assert.Equal(t, InvoicePaymentStatusOrphanPaid, afterRetry.Status)

	pageInfo := &common.PageInfo{Page: 1, PageSize: 10}
	orphanApps, total, err := GetOrphanInvoiceApplications(pageInfo)
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, orphanApps, 1)
	assert.Equal(t, app.Id, orphanApps[0].Id)
	assert.True(t, orphanApps[0].OrphanPaid)
	assert.Equal(t, order.TradeNo, orphanApps[0].OrphanTradeNo)
	assert.Equal(t, order.FeeCents, orphanApps[0].OrphanFeeCents)
	assert.NotZero(t, orphanApps[0].OrphanPaidAt)

	assert.Equal(t, 12345, invoiceTestQuota(t, 910009))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}

func TestRequestCorrectionAndResubmitKeepFeeSnapshot(t *testing.T) {
	app, order := setupInvoiceTest(t, 910010, "INV-TEST-CORRECTION")

	require.ErrorIs(t, RequestCorrection(app.Id, "buyer name typo"), ErrInvoiceStatusInvalid)
	require.NoError(t, CompleteInvoicePayment(order.TradeNo, "", PaymentProviderWaffoPancake, ""))
	require.ErrorIs(t, RequestCorrection(999999, "missing app"), ErrInvoiceApplicationNotFound)
	require.ErrorIs(t, RequestCorrection(app.Id, "   "), ErrInvoiceReasonInvalid)
	require.ErrorIs(t, RequestCorrection(app.Id, strings.Repeat("a", MaxInvoiceCorrectionReasonLength+1)), ErrInvoiceReasonInvalid)

	require.NoError(t, RequestCorrection(app.Id, "  buyer name is wrong  "))
	returned, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusNeedsCorrection, returned.Status)
	assert.Equal(t, "buyer name is wrong", returned.CorrectionReason)
	assert.NotZero(t, returned.CorrectionAt)
	require.ErrorIs(t, RequestCorrection(app.Id, "again"), ErrInvoiceStatusInvalid)

	// Only the owner may resubmit, and only the non-fee fields may change.
	err = ResubmitApplication(app.Id, 999999, InvoiceCorrectionUpdate{BuyerName: "Intruder"})
	require.ErrorIs(t, err, ErrInvoiceApplicationNotFound)
	require.NoError(t, ResubmitApplication(app.Id, 910010, InvoiceCorrectionUpdate{
		BuyerName:   "Corrected Buyer",
		TaxpayerId:  "CORRECTED-TAX-ID",
		InvoiceItem: InvoiceItemAISubscription,
		Email:       "corrected@example.com",
		Details:     "updated details",
	}))

	updated, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusPendingInvoice, updated.Status)
	assert.Equal(t, "Corrected Buyer", updated.BuyerName)
	assert.Equal(t, "CORRECTED-TAX-ID", updated.TaxpayerId)
	assert.Equal(t, InvoiceItemAISubscription, updated.InvoiceItem)
	assert.Equal(t, "corrected@example.com", updated.Email)
	assert.Equal(t, "updated details", updated.Details)
	assert.Equal(t, app.AmountCents, updated.AmountCents)
	assert.Equal(t, app.InvoiceType, updated.InvoiceType)
	assert.Equal(t, app.FeeCents, updated.FeeCents)
	assert.Equal(t, app.FeeRatePercent, updated.FeeRatePercent)
	assert.Equal(t, "buyer name is wrong", updated.CorrectionReason)
	require.ErrorIs(t, ResubmitApplication(app.Id, 910010, InvoiceCorrectionUpdate{BuyerName: "Again"}), ErrInvoiceStatusInvalid)

	settled, err := GetPaymentOrderByTradeNo(order.TradeNo)
	require.NoError(t, err)
	assert.Equal(t, common.TopUpStatusSuccess, settled.Status)
	assert.Equal(t, invoiceTestFeeCents, settled.FeeCents)
	assert.Equal(t, 12345, invoiceTestQuota(t, 910010))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))

	// A returned application can still be cancelled/refunded manually by admin.
	require.NoError(t, RequestCorrection(app.Id, "another typo"))
	require.NoError(t, MarkRefunded(app.Id))
	refunded, err := GetApplicationById(app.Id)
	require.NoError(t, err)
	assert.Equal(t, InvoiceStatusRefunded, refunded.Status)
	assert.Equal(t, 12345, invoiceTestQuota(t, 910010))
	assert.Zero(t, invoiceTestTopUpCount(t, order.TradeNo))
}
