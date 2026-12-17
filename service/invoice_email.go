package service

import (
	"context"
	"errors"
	"fmt"
	"html"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
)

// SendInvoiceEmail delivers the issued invoice PDF as an attachment when the
// configured transport supports it. Otherwise it falls back to an authenticated
// in-app download link. Delivery failure is returned to the caller but never
// rolls back the invoiced state: email_sent_at stays zero so the admin can
// retry via the resend endpoint.
func SendInvoiceEmail(app *model.InvoiceApplication, downloadURL string) error {
	if app == nil {
		return errors.New("invoice application is nil")
	}
	if strings.TrimSpace(app.Email) == "" {
		return errors.New("invoice recipient email is empty")
	}
	subject := fmt.Sprintf("Invoice for %s", app.BuyerName)
	body := buildInvoiceEmailBody(app, downloadURL, false)

	if app.InvoiceFilePath != "" {
		pdf, err := ReadInvoiceFile(app.InvoiceFilePath)
		if err != nil {
			logger.LogError(context.Background(), common.LogText("invoice email attachment read failed app_id=%d path=%q error=%q", app.Id, app.InvoiceFilePath, err.Error()))
		} else {
			attachment := common.EmailAttachment{
				Filename:    fmt.Sprintf("invoice_%d.pdf", app.Id),
				ContentType: "application/pdf",
				Data:        pdf,
			}
			if err := common.SendEmailWithAttachments(subject, app.Email, body, []common.EmailAttachment{attachment}); err == nil {
				return nil
			} else {
				logger.LogError(context.Background(), common.LogText("invoice email with attachment failed app_id=%d error=%q; falling back to download link", app.Id, err.Error()))
			}
		}
	}

	linkBody := buildInvoiceEmailBody(app, downloadURL, true)
	return common.SendEmail(subject, app.Email, linkBody)
}

// SendInvoiceCorrectionEmail notifies the applicant that an admin returned the
// application for correction. The in-app list remains the primary channel
// because the submitted email itself may be the field that needs fixing.
func SendInvoiceCorrectionEmail(app *model.InvoiceApplication, invoiceListURL string) error {
	if app == nil {
		return errors.New("invoice application is nil")
	}
	if strings.TrimSpace(app.Email) == "" {
		return errors.New("invoice recipient email is empty")
	}
	subject := fmt.Sprintf("Action required: invoice application #%d needs correction", app.Id)
	var builder strings.Builder
	builder.WriteString("<p>Dear ")
	builder.WriteString(html.EscapeString(app.BuyerName))
	builder.WriteString(",</p><p>Your invoice application has been returned for correction.</p>")
	builder.WriteString("<p><strong>Reason:</strong> ")
	builder.WriteString(html.EscapeString(app.CorrectionReason))
	builder.WriteString("</p><p>Please update the information and resubmit it in My Invoices. You do not need to pay the handling fee again. The invoice amount and invoice type cannot be changed after payment.</p>")
	if strings.TrimSpace(invoiceListURL) != "" {
		fmt.Fprintf(&builder, "<p><a href=\"%s\">Update your invoice application</a></p>", html.EscapeString(invoiceListURL))
	}
	builder.WriteString("<p>If you have questions, please contact support.</p>")
	return common.SendEmail(subject, app.Email, builder.String())
}

func buildInvoiceEmailBody(app *model.InvoiceApplication, downloadURL string, includeLink bool) string {
	var builder strings.Builder
	builder.WriteString("<p>Dear ")
	builder.WriteString(html.EscapeString(app.BuyerName))
	builder.WriteString(",</p><p>Your invoice has been issued.</p><ul>")
	fmt.Fprintf(&builder, "<li>Amount: ¥%.2f CNY</li>", float64(app.AmountCents)/100)
	fmt.Fprintf(&builder, "<li>Handling fee paid: $%.2f USD</li>", float64(app.FeeCents)/100)
	builder.WriteString("<li>Invoice type: ")
	builder.WriteString(html.EscapeString(app.InvoiceType))
	builder.WriteString("</li><li>Category: ")
	builder.WriteString(html.EscapeString(app.InvoiceCategory))
	builder.WriteString("</li></ul>")
	if includeLink && strings.TrimSpace(downloadURL) != "" {
		fmt.Fprintf(&builder, "<p><a href=\"%s\">Download your invoice PDF</a></p>", html.EscapeString(downloadURL))
	}
	builder.WriteString("<p>If you have questions, please contact support.</p>")
	return builder.String()
}
