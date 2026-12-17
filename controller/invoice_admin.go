package controller

import (
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

func AdminListApplications(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	keyword := c.Query("keyword")
	status := c.Query("status")
	var (
		apps  []*model.InvoiceApplication
		total int64
		err   error
	)
	if status == model.InvoicePaymentStatusOrphanPaid {
		// Anomaly state lives on the payment order, not the application.
		apps, total, err = model.GetOrphanInvoiceApplications(pageInfo)
	} else if strings.TrimSpace(keyword) != "" || strings.TrimSpace(status) != "" {
		apps, total, err = model.SearchApplications(keyword, status, pageInfo)
	} else {
		apps, total, err = model.GetAllApplications(pageInfo)
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(apps)
	common.ApiSuccess(c, pageInfo)
}

func AdminGetApplication(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	app, err := model.GetApplicationById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	order, err := model.GetOrphanInvoiceOrderByApplicationId(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if order != nil {
		app.OrphanPaid = true
		app.OrphanTradeNo = order.TradeNo
		app.OrphanFeeCents = order.FeeCents
		app.OrphanPaidAt = order.PaidAt
	}
	common.ApiSuccess(c, app)
}

type AdminRequestInvoiceCorrectionRequest struct {
	Reason string `json:"reason"`
}

// AdminRequestCorrection returns a pending_invoice application to the user for
// correction and notifies them by email (best effort; in-app status is primary).
func AdminRequestCorrection(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	var req AdminRequestInvoiceCorrectionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.RequestCorrection(id, req.Reason); err != nil {
		if errors.Is(err, model.ErrInvoiceReasonInvalid) {
			common.ApiErrorT(c, "Correction reason is required and must be 500 characters or less")
			return
		}
		common.ApiError(c, err)
		return
	}
	app, err := model.GetApplicationById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	emailSent := false
	invoiceListURL := strings.TrimRight(system_setting.ServerAddress, "/") + "/invoice"
	if err := service.SendInvoiceCorrectionEmail(app, invoiceListURL); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("invoice correction email failed app_id=%d error=%q", app.Id, err.Error()))
	} else {
		emailSent = true
	}
	common.ApiSuccess(c, gin.H{
		"id":         id,
		"status":     model.InvoiceStatusNeedsCorrection,
		"email_sent": emailSent,
	})
}

// AdminUploadInvoice stores the PDF, marks the application invoiced and sends
// the email. An email failure never rolls back the invoiced state; the admin
// can retry with AdminResendInvoiceEmail.
func AdminUploadInvoice(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	app, err := model.GetApplicationById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if app.Status != model.InvoiceStatusPendingInvoice {
		common.ApiErrorT(c, "Invoice application is not pending invoice")
		return
	}
	fileHeader, err := c.FormFile("file")
	if err != nil {
		common.ApiErrorT(c, "Invoice PDF file is required")
		return
	}
	file, err := fileHeader.Open()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, service.MaxInvoiceFileSize+1))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := service.ValidatePdf(data); err != nil {
		common.ApiError(c, err)
		return
	}
	displayName := strings.NewReplacer("\r", "", "\n", "").Replace(filepath.Base(fileHeader.Filename))
	relativePath, err := service.SaveInvoiceFile(app.Id, displayName, data)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("invoice upload save failed app_id=%d error=%q", app.Id, err.Error()))
		common.ApiError(c, err)
		return
	}
	if err := model.MarkInvoiced(app.Id, displayName, relativePath); err != nil {
		common.ApiError(c, err)
		return
	}
	app.Status = model.InvoiceStatusInvoiced
	app.InvoiceFileName = displayName
	app.InvoiceFilePath = relativePath

	downloadURL := strings.TrimRight(system_setting.ServerAddress, "/") + fmt.Sprintf("/api/user/invoice/%d/download", app.Id)
	emailSent := false
	if err := service.SendInvoiceEmail(app, downloadURL); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("invoice email after upload failed app_id=%d error=%q; state remains invoiced", app.Id, err.Error()))
	} else {
		emailSent = true
		if err := model.MarkEmailSent(app.Id); err != nil {
			logger.LogError(c.Request.Context(), common.LogText("invoice mark email sent failed app_id=%d error=%q", app.Id, err.Error()))
		}
	}
	common.ApiSuccess(c, gin.H{
		"id":                app.Id,
		"status":            app.Status,
		"invoice_file_name": app.InvoiceFileName,
		"email_sent":        emailSent,
	})
}

func AdminResendInvoiceEmail(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	app, err := model.GetApplicationById(id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if app.Status != model.InvoiceStatusInvoiced {
		common.ApiErrorT(c, "Invoice application is not invoiced")
		return
	}
	if strings.TrimSpace(app.InvoiceFilePath) == "" {
		common.ApiErrorT(c, "Invoice file is not uploaded")
		return
	}
	downloadURL := strings.TrimRight(system_setting.ServerAddress, "/") + fmt.Sprintf("/api/user/invoice/%d/download", app.Id)
	if err := service.SendInvoiceEmail(app, downloadURL); err != nil {
		logger.LogError(c.Request.Context(), common.LogText("invoice resend failed app_id=%d error=%q", app.Id, err.Error()))
		common.ApiError(c, err)
		return
	}
	if err := model.MarkEmailSent(app.Id); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": app.Id, "email_sent": true})
}

func AdminCancelApplication(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	if err := model.CancelApplication(id, 0); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id, "status": model.InvoiceStatusCancelled})
}

func AdminMarkRefunded(c *gin.Context) {
	id, ok := parseInvoiceApplicationId(c)
	if !ok {
		return
	}
	if err := model.MarkRefunded(id); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"id": id, "status": model.InvoiceStatusRefunded})
}

// GetAdminInvoiceUnreadCount reports how many applications across all users
// are awaiting an invoice. The scope is fixed to "global".
func GetAdminInvoiceUnreadCount(c *gin.Context) {
	count, err := model.CountAdminInvoiceUnread()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, &model.InvoiceUnreadView{Count: count, Scope: "global"})
}
