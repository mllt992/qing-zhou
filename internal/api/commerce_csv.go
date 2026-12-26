package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"
	"qingzhou/internal/store"
)

// Quoting a CSV field alone does not prevent spreadsheet formula execution.
func csvText(s string) string {
	trimmed := strings.TrimLeftFunc(s, func(r rune) bool {
		return unicode.IsSpace(r) || unicode.IsControl(r) || r == '\ufeff'
	})
	if len(trimmed) > 0 && strings.ContainsAny(trimmed[:1], "=+-@") {
		return "'" + s
	}
	return s
}

func csvTime(at int64) string {
	if at <= 0 {
		return ""
	}
	return time.Unix(at, 0).UTC().Format(time.RFC3339)
}

// Finish the query and release the SQLite connection before serving the
// download. A failed query must not return a partial statement as a success.
func writeCommerceCSV(w http.ResponseWriter, filename string, fill func(*csv.Writer) error) {
	var b bytes.Buffer
	b.WriteString("\ufeff")
	out := csv.NewWriter(&b)
	out.UseCRLF = true
	err := fill(out)
	out.Flush()
	if err != nil || out.Error() != nil {
		fail(w, 500, "导出失败，请重试")
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`.csv"`)
	w.Header().Set("Cache-Control", "private, no-store")
	_, _ = w.Write(b.Bytes())
}

func (a *API) handleUserOrdersCSV(w http.ResponseWriter, r *http.Request) {
	u := a.currentUser(r)
	if u == nil {
		fail(w, 401, "未登录")
		return
	}
	q := r.URL.Query()
	labels := map[string]string{"paid": "已完成", "completed": "已完成", "success": "已完成", "refunded": "已退款", "cancelled": "已取消", "pending": "待处理"}
	writeCommerceCSV(w, "orders", func(out *csv.Writer) error {
		if err := out.Write([]string{"订单号", "下单时间 (UTC)", "商品", "状态", "消费积分", "退款积分", "净支出积分", "退款时间 (UTC)"}); err != nil {
			return err
		}
		return a.st.VisitUserOrders(r.Context(), u.ID, q.Get("status"), q.Get("type"), q.Get("q"), func(o *store.Order) error {
			var spent int64
			switch o.Status {
			case "success", "completed", "paid", "refunded":
				spent = o.PricePoints
			}
			status := labels[o.Status]
			if status == "" {
				status = csvText(o.Status)
			}
			return out.Write([]string{itoa(o.ID), csvTime(o.CreatedAt), csvText(o.Name), status, itoa(spent), itoa(o.RefundedPoints), itoa(spent - o.RefundedPoints), csvTime(o.RefundedAt)})
		})
	})
}

func codeBatchParams(r *http.Request) (string, int64, bool) {
	kind := chi.URLParam(r, "kind")
	id, err := strconv.ParseInt(chi.URLParam(r, "batch"), 10, 64)
	return kind, id, err == nil && id > 0 && (kind == "reg" || kind == "point")
}

func (a *API) handleCodeBatchCSV(w http.ResponseWriter, r *http.Request) {
	kind, id, valid := codeBatchParams(r)
	if !valid {
		fail(w, 400, "批次无效")
		return
	}
	name := kind + "-codes-" + itoa(id)
	if kind == "point" {
		codes, err := a.st.PointCodeBatch(id)
		if err != nil {
			fail(w, 500, "读取兑换码失败")
			return
		}
		if len(codes) == 0 {
			fail(w, 404, "找不到该批次")
			return
		}
		labels := map[string]string{"unused": "未使用", "used": "已核销", "expired": "已过期", "disabled": "已停用"}
		writeCommerceCSV(w, name, func(out *csv.Writer) error {
			if err := out.Write([]string{"批次", "编号", "兑换码摘要", "积分", "状态", "到期时间 (UTC)", "核销时间 (UTC)", "备注"}); err != nil {
				return err
			}
			for _, c := range codes {
				if err := out.Write([]string{itoa(id), itoa(c.ID), csvText(c.Hint), itoa(c.Points), labels[c.Status], csvTime(c.ExpiresAt), csvTime(c.RedeemedAt), csvText(c.Note)}); err != nil {
					return err
				}
			}
			return nil
		})
		return
	}
	codes, err := a.st.RegCodeBatch(id)
	if err != nil {
		fail(w, 500, "读取注册码失败")
		return
	}
	if len(codes) == 0 {
		fail(w, 404, "找不到该批次")
		return
	}
	writeCommerceCSV(w, name, func(out *csv.Writer) error {
		if err := out.Write([]string{"批次", "编号", "注册码", "已用次数", "次数上限", "状态", "签发时间 (UTC)", "备注"}); err != nil {
			return err
		}
		for _, c := range codes {
			status := "可用"
			if !c.Enabled {
				status = "已停用"
			} else if c.MaxUses > 0 && c.Used >= c.MaxUses {
				status = "已用尽"
			}
			maxUses := itoa(c.MaxUses)
			if c.MaxUses <= 0 {
				maxUses = "不限"
			}
			if err := out.Write([]string{itoa(id), itoa(c.ID), csvText(c.Code), itoa(c.Used), maxUses, status, csvTime(c.CreatedAt), csvText(c.Note)}); err != nil {
				return err
			}
		}
		return nil
	})
}

func (a *API) handleDisableCodeBatch(w http.ResponseWriter, r *http.Request) {
	kind, id, valid := codeBatchParams(r)
	var req struct {
		Confirm bool `json:"confirm"`
	}
	if !valid || json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req) != nil || !req.Confirm {
		fail(w, 400, "请确认要停用的批次")
		return
	}
	count, err := a.st.DisableCodeBatch(kind, id)
	if err != nil {
		fail(w, 500, "批次停用失败")
		return
	}
	ok(w, J{"disabled": count})
}
