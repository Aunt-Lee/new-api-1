package service

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
)

func TestCalcInvoiceFeeCents(t *testing.T) {
	cases := []struct {
		name    string
		amount  int64
		typ     string
		rate    float64
		want    int64
		wantErr bool
	}{
		// ¥100 × 5% ÷ 7.3 ≈ $0.68 → floor $0 → $1 minimum.
		{name: "100 cny normal minimum", amount: 10000, typ: model.InvoiceTypeNormal, rate: 7.3, want: 100},
		// ¥100 × 10% ÷ 7.3 ≈ $1.37 → floor $1.
		{name: "100 cny special", amount: 10000, typ: model.InvoiceTypeSpecial, rate: 7.3, want: 100},
		// ¥146 × 5% ÷ 7.3 = $1 exactly.
		{name: "146 cny normal", amount: 14600, typ: model.InvoiceTypeNormal, rate: 7.3, want: 100},
		{name: "1000 cny normal", amount: 100000, typ: model.InvoiceTypeNormal, rate: 7.3, want: 600},
		{name: "1000 cny special", amount: 100000, typ: model.InvoiceTypeSpecial, rate: 7.3, want: 1300},
		{name: "rate one", amount: 10000, typ: model.InvoiceTypeNormal, rate: 1, want: 500},
		{name: "zero rate", amount: 10000, typ: model.InvoiceTypeNormal, rate: 0, wantErr: true},
		{name: "negative rate", amount: 10000, typ: model.InvoiceTypeNormal, rate: -1, wantErr: true},
		{name: "invalid invoice type", amount: 10000, typ: "unknown", rate: 7.3, wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := CalcInvoiceFeeCents(tc.amount, tc.typ, tc.rate)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %d", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("got %d cents, want %d", got, tc.want)
			}
		})
	}
}
