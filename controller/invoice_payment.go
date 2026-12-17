package controller

import (
	"fmt"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

type RequestInvoicePayRequest struct {
	AppId    int    `json:"app_id"`
	Provider string `json:"provider"`
}

// RequestInvoicePay starts a standalone payment for the handling fee. The
// amount comes from the application's stored fee snapshot and is never
// recomputed here. No balance is debited and no TopUp record is created.
func RequestInvoicePay(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}
	var req RequestInvoicePayRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.AppId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if provider := strings.TrimSpace(req.Provider); provider != "" && provider != model.PaymentProviderWaffoPancake {
		common.ApiErrorT(c, "Unsupported payment provider")
		return
	}

	userId := c.GetInt("id")
	app, err := model.GetApplicationById(req.AppId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if app.UserId != userId {
		common.ApiError(c, model.ErrInvoiceApplicationNotFound)
		return
	}
	if app.Status != model.InvoiceStatusPendingPayment {
		common.ApiErrorT(c, "Invoice application is not payable")
		return
	}

	order, err := model.HasPendingOrder(app.Id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if order == nil {
		tradeNo := fmt.Sprintf("INVUSR%dNO%s%d", userId, common.GetRandomString(6), time.Now().Unix())
		order = &model.InvoicePaymentOrder{
			TradeNo:         tradeNo,
			ApplicationId:   app.Id,
			UserId:          userId,
			FeeCents:        app.FeeCents, // server-side snapshot, never from the client
			PaymentMethod:   model.PaymentMethodWaffoPancake,
			PaymentProvider: model.PaymentProviderWaffoPancake,
			Status:          common.TopUpStatusPending,
			CreateTime:      time.Now().Unix(),
		}
		if err := model.CreatePaymentOrder(order); err != nil {
			logger.LogError(c.Request.Context(), common.LogText("invoice failed to create payment order app_id=%d trade_no=%s error=%q", app.Id, tradeNo, err.Error()))
			common.ApiErrorT(c, "Failed to create order")
			return
		}
	}
	if app.TradeNo != order.TradeNo {
		if err := model.BindApplicationTradeNo(app.Id, order.TradeNo); err != nil {
			common.ApiError(c, err)
			return
		}
	}

	session, err := requestInvoiceWaffoPancake(c, app, order)
	if err != nil {
		logger.LogError(c.Request.Context(), common.LogText("invoice Waffo Pancake checkout failed app_id=%d trade_no=%s error=%q", app.Id, order.TradeNo, err.Error()))
		// The order stays pending so a later retry can reuse the same INV
		// trade_no; a late gateway callback can still settle it normally.
		common.ApiError(c, err)
		return
	}
	logger.LogInfo(c.Request.Context(), common.LogText("invoice Waffo Pancake order created app_id=%d trade_no=%s session_id=%s fee_cents=%d", app.Id, order.TradeNo, session.SessionID, order.FeeCents))

	common.ApiSuccess(c, gin.H{
		"checkout_url": session.CheckoutURL,
		"trade_no":     order.TradeNo,
		"session_id":   session.SessionID,
		"expires_at":   session.ExpiresAt,
		"order_id":     order.TradeNo,
	})
}
