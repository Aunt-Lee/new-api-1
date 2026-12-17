package controller

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
)

// requestInvoiceWaffoPancake creates a hosted checkout whose per-order price
// override equals the handling fee snapshot. INV-prefixed external IDs drive
// invoice dispatch in WaffoPancakeWebhook; no TopUp or quota is involved.
func requestInvoiceWaffoPancake(c *gin.Context, app *model.InvoiceApplication, order *model.InvoicePaymentOrder) (*service.WaffoPancakeCheckoutSession, error) {
	if !isWaffoPancakeTopUpEnabled() {
		return nil, common.NewMessage("Waffo Pancake is not configured or key is invalid")
	}
	if strings.TrimSpace(setting.WaffoPancakeProductID) == "" {
		return nil, common.NewMessage("Waffo Pancake product is not configured")
	}
	expiresInSeconds := 45 * 60
	return service.CreateWaffoPancakeCheckoutSession(c.Request.Context(), &service.WaffoPancakeCreateSessionParams{
		ProductID:     setting.WaffoPancakeProductID,
		BuyerIdentity: service.WaffoPancakeBuyerIdentityFromUserID(app.UserId),
		PriceSnapshot: &service.WaffoPancakePriceSnapshot{
			Amount:      formatWaffoPancakeAmount(float64(order.FeeCents) / 100),
			TaxCategory: "saas",
		},
		BuyerEmail:              app.Email,
		ExpiresInSeconds:        &expiresInSeconds,
		OrderMerchantExternalID: order.TradeNo,
	})
}
