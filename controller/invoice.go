package controller

import (
	"fmt"
	"net/http"
	"net/mail"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

const minInvoiceAmountCents int64 = 10000 // ¥100 minimum invoice amount

type CreateInvoiceApplicationRequest struct {
	BuyerName       string  `json:"buyer_name"`
	TaxpayerId      string  `json:"taxpayer_id"`
	AmountCny       float64 `json:"amount_cny"`
	InvoiceType     string  `json:"invoice_type"`
	InvoiceCategory string  `json:"invoice_category"` // accepted but ignored: server fixes it
	InvoiceItem     string  `json:"invoice_item"`
	Email           string  `json:"email"`
	Details         string  `json:"details"`
}

func parseInvoiceApplicationId(c *gin.Context) (int, bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return 0, false
	}
	return id, true
}

type ResubmitInvoiceApplicationRequest struct {
	BuyerName   string `json:"buyer_name"`
	TaxpayerId  string `json:"taxpayer_id"`
	InvoiceItem string `json:"invoice_item"`
	Email       string `json:"email"`
	Details     string `json:"details"`
}

type invoiceEditableFields struct {
	BuyerName   string
	TaxpayerId  string
	InvoiceItem string
	Email       string
	Details     string
}

func normalizeInvoiceEditableFields(fields *invoiceEditableFields) error {
	fields.BuyerName = strings.TrimSpace(fields.BuyerName)
	fields.TaxpayerId = strings.TrimSpace(fields.TaxpayerId)
	fields.Email = strings.TrimSpace(fields.Email)
	fields.Details = strings.TrimSpace(fields.Details)
	if fields.BuyerName == "" || len(fields.BuyerName) > 255 {
		return common.NewMessage("Buyer name is required")
	}
	if fields.TaxpayerId == "" || len(fields.TaxpayerId) > 64 {
		return common.NewMessage("Taxpayer ID is required")
	}
	if fields.InvoiceItem != model.InvoiceItemTechService && fields.InvoiceItem != model.InvoiceItemAISubscription {
		return common.NewMessage("Invalid invoice item")
	}
	address, err := mail.ParseAddress(fields.Email)
	if err != nil || len(fields.Email) > 128 {
		return common.NewMessage("Invalid email address")
	}
	fields.Email = address.Address
	if len(fields.Details) > 2000 {
		return common.NewMessage("Invoice details are too long")
	}
	return nil
}

func validateInvoiceApplicationRequest(req *CreateInvoiceApplicationRequest) error {
	if req.InvoiceType != model.InvoiceTypeNormal && req.InvoiceType != model.InvoiceTypeSpecial {
		return common.NewMessage("Invalid invoice type")
	}
	fields := invoiceEditableFields{
		BuyerName:   req.BuyerName,
		TaxpayerId:  req.TaxpayerId,
		InvoiceItem: req.InvoiceItem,
		Email:       req.Email,
		Details:     req.Details,
	}
	if err := normalizeInvoiceEditableFields(&fields); err != nil {
		return err
	}
	req.BuyerName = fields.BuyerName
	req.TaxpayerId = fields.TaxpayerId
	req.InvoiceItem = fields.InvoiceItem
	req.Email = fields.Email
	req.Details = fields.Details
	return nil
}

// CreateApplication creates an application in pending_payment. The handling
// fee is always recomputed on the server; the client never supplies it.
func CreateApplication(c *gin.Context) {
	var req CreateInvoiceApplicationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := validateInvoiceApplicationRequest(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	amountCents := decimal.NewFromFloat(req.AmountCny).
		Mul(decimal.NewFromInt(100)).
		Round(0).
		IntPart()
	if amountCents < minInvoiceAmountCents {
		common.ApiErrorT(c, "Invoice amount must be at least ¥100.00")
		return
	}
	feeRatePercent, err := service.ResolveInvoiceFeeRate(req.InvoiceType)
	if err != nil {
		common.ApiErrorT(c, "Invalid invoice type")
		return
	}
	feeCents, err := service.CalcInvoiceFeeCents(
		amountCents,
		req.InvoiceType,
		operation_setting.USDExchangeRate,
	)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if feeCents <= 0 {
		common.ApiErrorT(c, "Invoice amount is too small for the handling fee")
		return
	}

	now := common.GetTimestamp()
	app := &model.InvoiceApplication{
		UserId:          c.GetInt("id"),
		BuyerName:       strings.TrimSpace(req.BuyerName),
		TaxpayerId:      strings.TrimSpace(req.TaxpayerId),
		AmountCents:     amountCents,
		InvoiceType:     req.InvoiceType,
		InvoiceCategory: model.InvoiceCategoryFixed,
		InvoiceItem:     req.InvoiceItem,
		Email:           req.Email,
		Details:         strings.TrimSpace(req.Details),
		FeeRatePercent:  feeRatePercent,
		FeeCents:        feeCents,
		Status:          model.InvoiceStatusPendingPayment,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := model.CreateApplication(app); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("failed to create invoice application user_id=%d error=%q", app.UserId, err.Error()))
		common.ApiErrorT(c, "Failed to create invoice application")
		return
	}
	common.ApiSuccess(c, gin.H{
		"id":               app.Id,
		"amount_cents":     app.AmountCents,
		"fee_rate_percent": app.FeeRatePercent,
		"fee_cents":        app.FeeCents,
		"invoice_category": app.InvoiceCategory,
		"status":           app.Status,
	})
}

func ListMyApplications(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	apps, total, err := model.GetUserApplications(c.GetInt("id"), pageInfo)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(apps)
	common.ApiSuccess(c, pageInfo)
}

func GetApplication(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	app, err := model.GetApplicationById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if app.UserId != c.GetInt("id") {
		common.ApiErrorT(c, "Invoice application not found")
		return
	}
	common.ApiSuccess(c, app)
}

func CancelApplication(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	if err := model.CancelApplication(id, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id, "status": model.InvoiceStatusCancelled})
}

// ResubmitApplication lets the owner correct a returned application. Amount
// and invoice type stay locked; the paid handling fee is not charged again.
func ResubmitApplication(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	var req ResubmitInvoiceApplicationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	fields := invoiceEditableFields{
		BuyerName:   req.BuyerName,
		TaxpayerId:  req.TaxpayerId,
		InvoiceItem: req.InvoiceItem,
		Email:       req.Email,
		Details:     req.Details,
	}
	if err := normalizeInvoiceEditableFields(&fields); err != nil {
		common.ApiError(c, err)
		return
	}
	err := model.ResubmitApplication(id, c.GetInt("id"), model.InvoiceCorrectionUpdate{
		BuyerName:   fields.BuyerName,
		TaxpayerId:  fields.TaxpayerId,
		InvoiceItem: fields.InvoiceItem,
		Email:       fields.Email,
		Details:     fields.Details,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id, "status": model.InvoiceStatusPendingInvoice})
}

// DownloadInvoice streams the stored PDF only to its owner and only after the
// application reached invoiced status. No static directory is exposed.
func DownloadInvoice(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	app, err := model.GetApplicationById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if app.UserId != c.GetInt("id") {
		common.ApiErrorT(c, "Invoice application not found")
		return
	}
	if app.Status != model.InvoiceStatusInvoiced || app.InvoiceFilePath == "" {
		common.ApiErrorT(c, "Invoice is not available for download")
		return
	}
	data, err := service.ReadInvoiceFile(app.InvoiceFilePath)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("invoice file read failed application_id=%d path=%q error=%q", app.Id, app.InvoiceFilePath, err.Error()))
		common.ApiErrorT(c, "Invoice file is unavailable")
		return
	}
	fileName := app.InvoiceFileName
	if strings.TrimSpace(fileName) == "" {
		fileName = fmt.Sprintf("invoice-%d.pdf", app.Id)
	}
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filepath.Base(fileName)))
	c.Data(http.StatusOK, "application/pdf", data)
}

// GetInvoiceUnreadCount reports how many of the current user's applications
// were returned for correction and still await resubmission. The scope is
// fixed to "self" regardless of the caller's role.
func GetInvoiceUnreadCount(c *gin.Context) {
	count, err := model.CountSelfInvoiceUnread(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, &model.InvoiceUnreadView{Count: count, Scope: "self"})
}
