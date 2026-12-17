package service

import (
	"errors"
	"math"

	"github.com/QuantumNous/new-api/model"
	"github.com/shopspring/decimal"
)

// ResolveInvoiceFeeRate returns the server-side fee rate snapshot for an
// invoice type. Never trust a rate supplied by the client.
func ResolveInvoiceFeeRate(invoiceType string) (int, error) {
	switch invoiceType {
	case model.InvoiceTypeNormal:
		return 5, nil
	case model.InvoiceTypeSpecial:
		return 10, nil
	default:
		return 0, errors.New("invalid invoice type")
	}
}

// CalcInvoiceFeeCents converts a CNY invoice amount into the USD fee charged
// through Waffo. exchangeRate is CNY per USD; the USD fee is rounded down to a
// whole dollar and returned as integer US cents (int64). A computed fee of
// $0 is raised to the $1 minimum so a valid invoice is never charged nothing.
func CalcInvoiceFeeCents(amountCents int64, invoiceType string, exchangeRate float64) (int64, error) {
	if amountCents <= 0 {
		return 0, errors.New("invalid invoice amount")
	}
	if math.IsNaN(exchangeRate) || math.IsInf(exchangeRate, 0) || exchangeRate <= 0 {
		return 0, errors.New("invalid USD exchange rate")
	}
	rate, err := ResolveInvoiceFeeRate(invoiceType)
	if err != nil {
		return 0, err
	}
	feeUsd := decimal.NewFromInt(amountCents).
		Mul(decimal.NewFromInt(int64(rate))).
		Div(decimal.NewFromInt(10000)).
		Div(decimal.NewFromFloat(exchangeRate)).
		Floor()
	if feeUsd.LessThan(decimal.NewFromInt(1)) {
		feeUsd = decimal.NewFromInt(1)
	}
	return feeUsd.Mul(decimal.NewFromInt(100)).IntPart(), nil
}
