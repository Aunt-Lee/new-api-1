package model

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

// Invoice application status machine:
// pending_payment -> pending_invoice -> invoiced, where pending_invoice can be
// returned to needs_correction and resubmitted without paying again, with
// cancelled/refunded as terminal exception states. A failed or unpaid payment
// keeps the application in pending_payment so the user can retry (see
// system_design.md §5).
const (
	InvoiceStatusPendingPayment  = "pending_payment"
	InvoiceStatusPendingInvoice  = "pending_invoice"
	InvoiceStatusNeedsCorrection = "needs_correction"
	InvoiceStatusInvoiced        = "invoiced"
	InvoiceStatusCancelled       = "cancelled"
	InvoiceStatusRefunded        = "refunded"
)

// MaxInvoiceCorrectionReasonLength bounds the admin-authored reason that is
// shown to the user in the invoice list and sent by email.
const MaxInvoiceCorrectionReasonLength = 500

// Invoice business enums. The category is fixed by the server and never taken
// from a client request.
// InvoicePaymentStatusOrphanPaid records a fee that was received while its
// application was no longer payable (for example cancelled between checkout
// and callback). It is an anomaly state for manual refund, never a valid
// invoice, and is intentionally excluded from the payable/success statuses.
const InvoicePaymentStatusOrphanPaid = "orphan_paid"

const (
	InvoiceTypeNormal  = "normal"
	InvoiceTypeSpecial = "special"

	InvoiceItemTechService    = "tech_service"
	InvoiceItemAISubscription = "ai_subscription"

	InvoiceCategoryFixed = "生产生活服务"
)

var (
	ErrInvoiceApplicationNotFound  = errors.New("invoice application not found")
	ErrInvoicePaymentOrderNotFound = errors.New("invoice payment order not found")
	ErrInvoiceStatusInvalid        = errors.New("invoice status invalid")
	ErrInvoicePayAmountMismatch    = errors.New("invoice payment amount mismatch")
	// ErrInvoiceOrphanPaid signals that the fee was collected for an
	// application that can no longer be invoiced; the order row is persisted
	// as orphan_paid and a critical log entry is emitted before returning it.
	ErrInvoiceOrphanPaid = errors.New("invoice payment received for a non-payable application")
	// ErrInvoiceAmountMismatch is the shorter name used by the design document;
	// it is an alias so both callers compare against the same error value.
	ErrInvoiceAmountMismatch = ErrInvoicePayAmountMismatch
	ErrInvoiceReasonInvalid  = errors.New("invoice correction reason is invalid")
)

// InvoiceApplication is the aggregate root of an invoice request. All times
// are int64 Unix seconds assigned explicitly by the caller; auto timestamps
// are disabled so Updates(map) cannot bump them implicitly (same as Ticket).
type InvoiceApplication struct {
	Id               int    `json:"id" gorm:"primaryKey"`
	UserId           int    `json:"user_id" gorm:"index:idx_inv_app_user_status,priority:1"`
	BuyerName        string `json:"buyer_name" gorm:"type:varchar(255)"`
	TaxpayerId       string `json:"taxpayer_id" gorm:"type:varchar(64)"`
	AmountCents      int64  `json:"amount_cents" gorm:"type:bigint"`
	InvoiceType      string `json:"invoice_type" gorm:"type:varchar(16)"`
	InvoiceCategory  string `json:"invoice_category" gorm:"type:varchar(32)"`
	InvoiceItem      string `json:"invoice_item" gorm:"type:varchar(32)"`
	Email            string `json:"email" gorm:"type:varchar(128)"`
	Details          string `json:"details" gorm:"type:text"`
	FeeRatePercent   int    `json:"fee_rate_percent"`
	FeeCents         int64  `json:"fee_cents" gorm:"type:bigint"`
	Status           string `json:"status" gorm:"type:varchar(16);index:idx_inv_app_user_status,priority:2"`
	CorrectionReason string `json:"correction_reason" gorm:"type:varchar(500)"`
	CorrectionAt     int64  `json:"correction_at" gorm:"type:bigint"`
	TradeNo          string `json:"trade_no" gorm:"type:varchar(255);index"`
	InvoiceFileName  string `json:"invoice_file_name" gorm:"type:varchar(255)"`
	InvoiceFilePath  string `json:"invoice_file_path" gorm:"type:varchar(512)"`
	InvoicedAt       int64  `json:"invoiced_at" gorm:"type:bigint"`
	EmailSentAt      int64  `json:"email_sent_at" gorm:"type:bigint"`
	CreatedAt        int64  `json:"created_at" gorm:"type:bigint;autoCreateTime:false;index:idx_inv_app_user_status,priority:3"`
	UpdatedAt        int64  `json:"updated_at" gorm:"type:bigint;autoUpdateTime:false"`

	// Admin-only anomaly fields derived from the payment order. They are never
	// persisted on invoice_applications.
	OrphanPaid     bool   `json:"orphan_paid,omitempty" gorm:"-"`
	OrphanTradeNo  string `json:"orphan_trade_no,omitempty" gorm:"-"`
	OrphanFeeCents int64  `json:"orphan_fee_cents,omitempty" gorm:"-"`
	OrphanPaidAt   int64  `json:"orphan_paid_at,omitempty" gorm:"-"`
}

func (InvoiceApplication) TableName() string {
	return "invoice_applications"
}

// InvoiceUnreadView is the response payload of the invoice unread-count
// endpoints. Scope is "self" for the user endpoint and "global" for admin.
type InvoiceUnreadView struct {
	Count int    `json:"count"`
	Scope string `json:"scope"`
}

// CountSelfInvoiceUnread returns how many of the given user's applications were
// returned for correction and are still awaiting resubmission.
func CountSelfInvoiceUnread(userId int) (int, error) {
	var count int64
	err := DB.Model(&InvoiceApplication{}).
		Where("user_id = ? AND status = ?", userId, InvoiceStatusNeedsCorrection).
		Count(&count).Error
	if err != nil {
		return 0, err
	}
	return int(count), nil
}

// CountAdminInvoiceUnread returns how many applications across all users are
// awaiting an invoice.
func CountAdminInvoiceUnread() (int, error) {
	var count int64
	err := DB.Model(&InvoiceApplication{}).
		Where("status = ?", InvoiceStatusPendingInvoice).
		Count(&count).Error
	if err != nil {
		return 0, err
	}
	return int(count), nil
}

func (app *InvoiceApplication) Insert() error {
	return DB.Create(app).Error
}

func (app *InvoiceApplication) Update() error {
	return DB.Save(app).Error
}

// InvoicePaymentOrder records one attempt to pay the handling fee. Status
// values reuse common.TopUpStatus* plus the literal "refunded"; no quota and
// no TopUp row is ever created for this order type.
type InvoicePaymentOrder struct {
	Id              int    `json:"id" gorm:"primaryKey"`
	TradeNo         string `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	ApplicationId   int    `json:"application_id" gorm:"index"`
	UserId          int    `json:"user_id" gorm:"index"`
	FeeCents        int64  `json:"fee_cents" gorm:"type:bigint"`
	PaymentMethod   string `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider string `json:"payment_provider" gorm:"type:varchar(50)"`
	Status          string `json:"status" gorm:"type:varchar(16)"`
	ProviderPayload string `json:"provider_payload" gorm:"type:text"`
	CreateTime      int64  `json:"create_time" gorm:"type:bigint"`
	PaidAt          int64  `json:"paid_at" gorm:"type:bigint"`
}

func (InvoicePaymentOrder) TableName() string {
	return "invoice_payment_orders"
}

func (order *InvoicePaymentOrder) Insert() error {
	return DB.Create(order).Error
}

func (order *InvoicePaymentOrder) Update() error {
	return DB.Save(order).Error
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

func CreateApplication(app *InvoiceApplication) error {
	if app == nil {
		return errors.New("invoice application is nil")
	}
	now := common.GetTimestamp()
	if app.CreatedAt == 0 {
		app.CreatedAt = now
	}
	if app.UpdatedAt == 0 {
		app.UpdatedAt = now
	}
	return app.Insert()
}

func GetApplicationById(id int) (*InvoiceApplication, error) {
	var app InvoiceApplication
	if err := DB.Where("id = ?", id).First(&app).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInvoiceApplicationNotFound
		}
		return nil, err
	}
	return &app, nil
}

func GetApplicationByTradeNo(tradeNo string) (*InvoiceApplication, error) {
	var app InvoiceApplication
	if err := DB.Where("trade_no = ?", tradeNo).First(&app).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInvoiceApplicationNotFound
		}
		return nil, err
	}
	return &app, nil
}

func GetUserApplications(userId int, pageInfo *common.PageInfo) ([]*InvoiceApplication, int64, error) {
	var apps []*InvoiceApplication
	var total int64
	base := DB.Model(&InvoiceApplication{}).Where("user_id = ?", userId)
	if err := base.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := DB.Where("user_id = ?", userId).
		Order("id desc").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Find(&apps).Error; err != nil {
		return nil, 0, err
	}
	return apps, total, nil
}

func GetAllApplications(pageInfo *common.PageInfo) ([]*InvoiceApplication, int64, error) {
	var apps []*InvoiceApplication
	var total int64
	if err := DB.Model(&InvoiceApplication{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	if err := DB.Order("id desc").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Find(&apps).Error; err != nil {
		return nil, 0, err
	}
	return apps, total, nil
}

// SearchApplications applies an optional keyword (buyer name, taxpayer id,
// email or trade_no) and an optional exact status filter. A blank status means
// "all statuses".
func SearchApplications(keyword string, status string, pageInfo *common.PageInfo) ([]*InvoiceApplication, int64, error) {
	keyword = strings.TrimSpace(keyword)
	status = strings.TrimSpace(status)
	buildQuery := func() *gorm.DB {
		query := DB.Model(&InvoiceApplication{})
		if keyword != "" {
			like := "%" + keyword + "%"
			query = query.Where("buyer_name LIKE ? OR taxpayer_id LIKE ? OR email LIKE ? OR trade_no LIKE ?", like, like, like, like)
		}
		if status != "" {
			query = query.Where("status = ?", status)
		}
		return query
	}
	var total int64
	if err := buildQuery().Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var apps []*InvoiceApplication
	if err := buildQuery().Order("id desc").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Find(&apps).Error; err != nil {
		return nil, 0, err
	}
	return apps, total, nil
}

func CreatePaymentOrder(order *InvoicePaymentOrder) error {
	if order == nil {
		return errors.New("invoice payment order is nil")
	}
	if order.CreateTime == 0 {
		order.CreateTime = common.GetTimestamp()
	}
	if order.Status == "" {
		order.Status = common.TopUpStatusPending
	}
	return order.Insert()
}

func GetPaymentOrderByTradeNo(tradeNo string) (*InvoicePaymentOrder, error) {
	var order InvoicePaymentOrder
	if err := DB.Where("trade_no = ?", tradeNo).First(&order).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrInvoicePaymentOrderNotFound
		}
		return nil, err
	}
	return &order, nil
}

// HasPendingOrder returns the latest still-payable order for an application,
// or (nil, nil) when none exists. Completed orders are intentionally excluded
// so a retry creates a fresh INV trade_no instead of reusing a settled one.
func HasPendingOrder(applicationId int) (*InvoicePaymentOrder, error) {
	var order InvoicePaymentOrder
	err := DB.Where("application_id = ? AND status = ?", applicationId, common.TopUpStatusPending).
		Order("id desc").
		First(&order).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &order, nil
}

// BindApplicationTradeNo records the trade_no currently used for payment.
func BindApplicationTradeNo(id int, tradeNo string) error {
	result := DB.Model(&InvoiceApplication{}).Where("id = ?", id).Updates(map[string]any{
		"trade_no":   tradeNo,
		"updated_at": common.GetTimestamp(),
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return ErrInvoiceApplicationNotFound
	}
	return nil
}

// ---------------------------------------------------------------------------
// Settlement and state transitions
// ---------------------------------------------------------------------------

// CompleteInvoicePayment settles an invoice fee payment idempotently.
// It only touches invoice_payment_orders and invoice_applications: it never
// updates User.quota, never credits a balance and never inserts a TopUp row.
// expectedPaymentProvider guards against cross-gateway callbacks (empty skips
// the check); actualPaymentMethod updates the stored method when non-empty.
func CompleteInvoicePayment(tradeNo string, providerPayload string, expectedPaymentProvider string, actualPaymentMethod string) error {
	tradeNo = strings.TrimSpace(tradeNo)
	if tradeNo == "" {
		return errors.New("invoice payment trade_no is empty")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	var orphanPaid bool
	var orphanApplicationId int
	var orphanApplicationStatus string
	err := DB.Transaction(func(tx *gorm.DB) error {
		var order InvoicePaymentOrder
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(&order).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrInvoicePaymentOrderNotFound
			}
			return err
		}
		if expectedPaymentProvider != "" && order.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		// Duplicate callback: the row is already settled (or already recorded
		// as an anomaly), so do nothing and let the gateway finish.
		if order.Status == common.TopUpStatusSuccess || order.Status == InvoicePaymentStatusOrphanPaid {
			return nil
		}
		if order.Status != common.TopUpStatusPending {
			return ErrInvoiceStatusInvalid
		}

		now := common.GetTimestamp()
		order.PaidAt = now
		if providerPayload != "" {
			order.ProviderPayload = providerPayload
		}
		if actualPaymentMethod != "" {
			order.PaymentMethod = actualPaymentMethod
		}

		var app InvoiceApplication
		if err := tx.Where("id = ? AND trade_no = ?", order.ApplicationId, tradeNo).First(&app).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrInvoiceApplicationNotFound
			}
			return err
		}
		if app.Status == InvoiceStatusPendingPayment {
			result := tx.Model(&InvoiceApplication{}).
				Where("id = ? AND trade_no = ? AND status = ?", app.Id, tradeNo, InvoiceStatusPendingPayment).
				Updates(map[string]any{"status": InvoiceStatusPendingInvoice, "updated_at": now})
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return ErrInvoiceStatusInvalid
			}
			order.Status = common.TopUpStatusSuccess
		} else {
			// Critical: the gateway collected a fee but the application can no
			// longer be invoiced. Persist an anomaly state for manual refund
			// instead of silently dropping the payment.
			order.Status = InvoicePaymentStatusOrphanPaid
			orphanPaid = true
			orphanApplicationId = app.Id
			orphanApplicationStatus = app.Status
		}
		if err := tx.Save(&order).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return err
	}
	if orphanPaid {
		logger.LogError(context.Background(), common.LogText(
			"CRITICAL: invoice fee settled for a non-payable application trade_no=%s application_id=%d application_status=%s; order marked %s for manual refund",
			tradeNo, orphanApplicationId, orphanApplicationStatus, InvoicePaymentStatusOrphanPaid,
		))
		return ErrInvoiceOrphanPaid
	}
	return nil
}

// ValidateInvoicePayAmount compares the gateway-reported amount with the
// fee snapshot stored on the order. Waffo Pancake reports a major-unit string
// (for example "7.50"); 1 cent of tolerance absorbs currency rounding.
// A settled (success) order still passes so a repeated webhook stays
// idempotent; expired / failed / orphan_paid orders are rejected and cannot be
// revived. CompleteInvoicePayment performs the actual state transition.
func ValidateInvoicePayAmount(tradeNo string, amount string, currency string) error {
	order, err := GetPaymentOrderByTradeNo(strings.TrimSpace(tradeNo))
	if err != nil {
		return err
	}
	if order.PaymentProvider != PaymentProviderWaffoPancake {
		return ErrPaymentMethodMismatch
	}
	if order.Status != common.TopUpStatusPending && order.Status != common.TopUpStatusSuccess {
		return ErrInvoiceStatusInvalid
	}
	// Waffo Pancake checkout is USD-only. A missing currency must never be
	// treated as a match: fail closed instead of accepting an unverified amount.
	normalizedCurrency := strings.ToUpper(strings.TrimSpace(currency))
	if normalizedCurrency != "USD" {
		return ErrInvoicePayAmountMismatch
	}
	cleanAmount := strings.TrimSpace(strings.ReplaceAll(amount, ",", ""))
	if cleanAmount == "" {
		return ErrInvoicePayAmountMismatch
	}
	paid, err := decimal.NewFromString(cleanAmount)
	if err != nil || paid.IsNegative() {
		return ErrInvoicePayAmountMismatch
	}
	paidCents := paid.Mul(decimal.NewFromInt(100)).Round(0).IntPart()
	diff := paidCents - order.FeeCents
	if diff < 0 {
		diff = -diff
	}
	if diff > 1 {
		return ErrInvoicePayAmountMismatch
	}
	return nil
}

func ExpireInvoicePayment(tradeNo string, expectedProvider string) error {
	tradeNo = strings.TrimSpace(tradeNo)
	if tradeNo == "" {
		return errors.New("invoice payment trade_no is empty")
	}
	query := DB.Model(&InvoicePaymentOrder{}).Where("trade_no = ? AND status = ?", tradeNo, common.TopUpStatusPending)
	if expectedProvider != "" {
		query = query.Where("payment_provider = ?", expectedProvider)
	}
	result := query.Updates(map[string]any{"status": common.TopUpStatusExpired})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected > 0 {
		return nil
	}
	order, err := GetPaymentOrderByTradeNo(tradeNo)
	if err != nil {
		return err
	}
	if order.Status == common.TopUpStatusExpired {
		return nil
	}
	return ErrInvoiceStatusInvalid
}

func MarkInvoiced(id int, fileName string, filePath string) error {
	app, err := GetApplicationById(id)
	if err != nil {
		return err
	}
	if app.Status != InvoiceStatusPendingInvoice {
		return ErrInvoiceStatusInvalid
	}
	now := common.GetTimestamp()
	result := DB.Model(&InvoiceApplication{}).
		Where("id = ? AND status = ?", id, InvoiceStatusPendingInvoice).
		Updates(map[string]any{
			"status":            InvoiceStatusInvoiced,
			"invoice_file_name": fileName,
			"invoice_file_path": filePath,
			"invoiced_at":       now,
			"updated_at":        now,
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return ErrInvoiceStatusInvalid
	}
	return nil
}

func MarkEmailSent(id int) error {
	now := common.GetTimestamp()
	result := DB.Model(&InvoiceApplication{}).Where("id = ?", id).Updates(map[string]any{
		"email_sent_at": now,
		"updated_at":    now,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return ErrInvoiceApplicationNotFound
	}
	return nil
}

// MarkRefunded is a manual admin action. It only changes statuses; it never
// returns quota or balance because the invoice fee never entered a wallet.
func MarkRefunded(id int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		var app InvoiceApplication
		if err := tx.Where("id = ?", id).First(&app).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrInvoiceApplicationNotFound
			}
			return err
		}
		if app.Status != InvoiceStatusPendingInvoice && app.Status != InvoiceStatusNeedsCorrection && app.Status != InvoiceStatusInvoiced {
			return ErrInvoiceStatusInvalid
		}
		now := common.GetTimestamp()
		result := tx.Model(&InvoiceApplication{}).
			Where("id = ? AND status = ?", id, app.Status).
			Updates(map[string]any{"status": InvoiceStatusRefunded, "updated_at": now})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return ErrInvoiceStatusInvalid
		}
		if app.TradeNo != "" {
			if err := tx.Model(&InvoicePaymentOrder{}).
				Where("trade_no = ?", app.TradeNo).
				Updates(map[string]any{"status": "refunded"}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

// CancelApplication allows a user (userId > 0) to cancel only their own
// pending-payment application. Admin calls pass userId = 0.
func CancelApplication(id int, userId int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		query := tx.Model(&InvoiceApplication{}).Where("id = ? AND status = ?", id, InvoiceStatusPendingPayment)
		if userId > 0 {
			query = query.Where("user_id = ?", userId)
		}
		result := query.Updates(map[string]any{
			"status":     InvoiceStatusCancelled,
			"updated_at": common.GetTimestamp(),
		})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			var app InvoiceApplication
			if err := tx.Where("id = ?", id).First(&app).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return ErrInvoiceApplicationNotFound
				}
				return err
			}
			if userId > 0 && app.UserId != userId {
				return ErrInvoiceApplicationNotFound
			}
			return ErrInvoiceStatusInvalid
		}
		// A hosted checkout session can stay payable for up to 45 minutes.
		// Expire every pending invoice order in the same transaction so a
		// later gateway callback cannot settle a cancelled application.
		if err := tx.Model(&InvoicePaymentOrder{}).
			Where("application_id = ? AND status = ?", id, common.TopUpStatusPending).
			Updates(map[string]any{"status": common.TopUpStatusExpired}).Error; err != nil {
			return err
		}
		return nil
	})
}

// RequestCorrection returns a paid application to the user for fixes. Only
// pending_invoice applications can be returned, the payment order is left
// settled, and the resubmission does not charge the handling fee again.
func RequestCorrection(id int, reason string) error {
	reason = strings.TrimSpace(reason)
	if reason == "" || utf8.RuneCountInString(reason) > MaxInvoiceCorrectionReasonLength {
		return ErrInvoiceReasonInvalid
	}
	now := common.GetTimestamp()
	result := DB.Model(&InvoiceApplication{}).
		Where("id = ? AND status = ?", id, InvoiceStatusPendingInvoice).
		Updates(map[string]any{
			"status":            InvoiceStatusNeedsCorrection,
			"correction_reason": reason,
			"correction_at":     now,
			"updated_at":        now,
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		if _, err := GetApplicationById(id); err != nil {
			return err
		}
		return ErrInvoiceStatusInvalid
	}
	return nil
}

// InvoiceCorrectionUpdate carries the user-editable fields on resubmission.
// Amount and invoice type are intentionally absent: they determine the
// handling fee snapshot and cannot change after payment.
type InvoiceCorrectionUpdate struct {
	BuyerName   string
	TaxpayerId  string
	InvoiceItem string
	Email       string
	Details     string
}

// ResubmitApplication moves an application from needs_correction back to
// pending_invoice. It is owner-scoped and never touches payment orders, quota
// or fee snapshots.
func ResubmitApplication(id int, userId int, update InvoiceCorrectionUpdate) error {
	result := DB.Model(&InvoiceApplication{}).
		Where("id = ? AND user_id = ? AND status = ?", id, userId, InvoiceStatusNeedsCorrection).
		Updates(map[string]any{
			"buyer_name":   strings.TrimSpace(update.BuyerName),
			"taxpayer_id":  strings.TrimSpace(update.TaxpayerId),
			"invoice_item": update.InvoiceItem,
			"email":        strings.TrimSpace(update.Email),
			"details":      strings.TrimSpace(update.Details),
			"status":       InvoiceStatusPendingInvoice,
			"updated_at":   common.GetTimestamp(),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		app, err := GetApplicationById(id)
		if err != nil {
			return err
		}
		if app.UserId != userId {
			return ErrInvoiceApplicationNotFound
		}
		return ErrInvoiceStatusInvalid
	}
	return nil
}

// GetOrphanInvoiceOrderByApplicationId returns the latest orphan_paid payment
// order for an application, or (nil, nil) when none exists.
func GetOrphanInvoiceOrderByApplicationId(applicationId int) (*InvoicePaymentOrder, error) {
	var order InvoicePaymentOrder
	err := DB.Where("application_id = ? AND status = ?", applicationId, InvoicePaymentStatusOrphanPaid).
		Order("id desc").
		First(&order).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &order, nil
}

// GetOrphanInvoiceApplications lists applications whose fee was received
// while they were not payable. It backs the admin `status=orphan_paid` filter
// so anomalous payments are discoverable for manual refund.
func GetOrphanInvoiceApplications(pageInfo *common.PageInfo) ([]*InvoiceApplication, int64, error) {
	buildQuery := func() *gorm.DB {
		orphanIds := DB.Model(&InvoicePaymentOrder{}).
			Select("application_id").
			Where("status = ?", InvoicePaymentStatusOrphanPaid)
		return DB.Model(&InvoiceApplication{}).Where("id IN (?)", orphanIds)
	}
	var total int64
	if err := buildQuery().Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var apps []*InvoiceApplication
	if err := buildQuery().Order("id desc").
		Limit(pageInfo.GetPageSize()).
		Offset(pageInfo.GetStartIdx()).
		Find(&apps).Error; err != nil {
		return nil, 0, err
	}
	if len(apps) == 0 {
		return apps, total, nil
	}
	ids := make([]int, 0, len(apps))
	for _, app := range apps {
		ids = append(ids, app.Id)
	}
	var orders []InvoicePaymentOrder
	if err := DB.Where("application_id IN ? AND status = ?", ids, InvoicePaymentStatusOrphanPaid).
		Order("id asc").
		Find(&orders).Error; err != nil {
		return nil, 0, err
	}
	latestByApp := make(map[int]*InvoicePaymentOrder, len(orders))
	for i := range orders {
		latestByApp[orders[i].ApplicationId] = &orders[i]
	}
	for _, app := range apps {
		order, ok := latestByApp[app.Id]
		if !ok {
			continue
		}
		app.OrphanPaid = true
		app.OrphanTradeNo = order.TradeNo
		app.OrphanFeeCents = order.FeeCents
		app.OrphanPaidAt = order.PaidAt
	}
	return apps, total, nil
}
