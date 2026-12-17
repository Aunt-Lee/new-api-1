# 洛杉矶站 rc51-oldui · 申请发票功能 — 系统设计与任务分解【最终版】

> 架构师：高见远（Bob）　|　阶段：仅设计，不改代码、不碰 git/构建/服务器
> 工作区：`/Users/xiaozuanfeng/Desktop/newapi-1-rc51sync`　|　前端目录：`legacy-web/default`
> **红线：严禁触碰香港 main 线 `/Users/xiaozuanfeng/Desktop/newapi-1`。本设计全部针对 rc51sync。**
>
> **版本说明（本版为 FINAL，覆盖前一版）**：
> 1. 首期收款渠道**收敛为 Waffo 单一渠道**（用户拍板：不做易支付 / Stripe / Creem）。
> 2. 经代码核实，推荐接入 **Waffo Pancake**（详见 §1.2 判断），并给出精确 webhook 改动点（§11）。
> 3. 采纳 team-lead 代定项：发票文件存 `/data/invoices`（单实例，宿主机 `./data` 挂载 `/data`）；邮件优先带 PDF 附件、不支持则退化下载链接、失败不回滚；管理后台本期做完整 UI。

---

## Part A：系统设计

### 1. 实现方案概述

#### 1.1 核心难点

1. **支付隔离（最高风险）**：手续费必须独立支付，绝不能进余额、不能扣余额。现有四个 topup 回调（`RechargeEpay`/`Recharge`/`RechargeCreem`/`RechargeWaffo*`）都会 `creditTopUpQuota` 给用户加额度——因此发票支付**不能复用 topup 订单和回调**。
2. **回调分流**：Waffo 是全局 webhook（topup + subscription 已共存）。新增发票支付必须可靠区分"发票 / 充值 / 订阅"，且对现有流程零影响。
3. **幂等与防重复扣款**：网络重试、多实例下同一订单可能多次回调；必须 DB 行锁 + 状态机保证一次且仅一次回写，且实付金额与订单一致。
4. **三库兼容**：SQLite / MySQL / PostgreSQL 的类型、保留字、布尔默认值差异。
5. **发票文件与邮件**：PDF 上传（≤10MB）、归属校验下载、优先带附件的邮件投递。

#### 1.2 Waffo 变体判断与推荐（本版重点）

系统中 Waffo 有两个变体，均已逐行核实：

| 维度 | Waffo (Global Payment)<br>`controller/topup_waffo.go` | Waffo Pancake<br>`controller/topup_waffo_pancake.go` + `service/waffo_pancake.go` |
|---|---|---|
| SDK / 模式 | `waffo-go` SDK，`Order().Create()` 直连收单 | Hosted checkout session（Store + Product + PriceSnapshot 每单覆盖价格） |
| 配置 | `WaffoEnabled` 开关 + ApiKey/PrivateKey/PublicCert/Sandbox | OptionMap：MerchantID + PrivateKey + ProductID（凭证存在即启用，无独立开关） |
| 回调路由 | `POST /api/waffo/webhook`（单一，无环境隔离） | `POST /api/waffo-pancake/webhook/:env`（**URL 段区分 test/prod**） |
| trade_no 回传 | `result.MerchantOrderID` | `event.Data.OrderMerchantExternalID`（**原样回传我方 trade_no**） |
| **回调分流现状** | `handleWaffoPayment` 单体，对 PAY_SUCCESS **无条件 `RechargeWaffo`**，无前缀分流 | **已有按 trade_no 前缀分流**：`WAFFO_PANCAKE_SUB-` → 订阅，其余 → topup |
| 验签 | SDK `wh.VerifySignature`，响应签名 JSON | `service.VerifyConfiguredWaffoPancakeWebhook`，响应 `200 OK` |
| 金额信息 | `PaymentNotificationResult`（字段需按 SDK 核对） | `event.Data.Amount` + `event.Data.Currency`（**可直接校验手续费金额**） |
| 任意金额 | `formatWaffoAmount` 支持，含零小数位币种 | PriceSnapshot 每单覆盖（代码注释明确 "overridden at checkout via PriceSnapshot"） |

**推荐：首期接入 Waffo Pancake。** 理由：

1. **回调最独立（team-lead 首要判据）**：其 webhook **已经**是按 trade_no 前缀分流的架构（`WAFFO_PANCAKE_SUB-`）。发票只需新增一个 `INV` 前缀分支，是既有模式的自然延伸，可用最小改动**证明性地**保证现有 topup/订阅分支不受影响——这正是"绝不加余额、不影响现有支付"的最强保障。
2. **环境隔离**：`:env` 段在路由层分离 test/prod，新发票回调可先在 test 环境验证，不会污染生产订单；env 不匹配时直接 `200 OK` 无副作用。
3. **金额可校验**：`event.Data.Amount`/`Currency` 可与订单 `fee_cents` 比对，防金额篡改。
4. **trade_no 原样回传**：`OrderMerchantExternalID` 即我方 `INV...`，前缀路由干净，无需改动 `service.ResolveWaffoPancakeTradeNo`（该函数会查 TopUp 表并做 buyer-identity 校验，发票流程**不得调用**）。

**唯一需确认项（不阻塞设计）**：代码 / `.env` 中不含线上凭证（配置在 DB OptionMap）。开工前请运维确认 LA 站 Pancake 凭证（MerchantID/PrivateKey/ProductID）与 Store/Product 已配置可用。若实测只有 Global Waffo 可用，按 §11.2 备选插入点把 `INV` 分支加到 `handleWaffoPayment` 即可——数据模型 / API / 前端全部不变，仅切换 webhook 插入点。

#### 1.3 总体架构决策

镜像 subscription 支付范式（独立订单 + 独立回调 + 只改业务状态，不加余额）：

- **数据层**：`invoice_applications`（申请主表 / 状态机载体）+ `invoice_payment_orders`（支付订单，`trade_no` 唯一，`INV` 前缀）。
- **金额**：整数分（int64）。`amount_cents` 是人民币分，`amount_cents = round(amount_cny × 100)`，最低 ¥100；`fee_cents` 是美分，按后台可配置汇率 `operation_setting.USDExchangeRate`（人民币/美元）把人民币手续费换算为美元，**向下取整到整美元**：`fee_cents = max(1, floor(amount_cents × ratePercent / (10000 × exchangeRate))) × 100`（5/10，`shopspring/decimal`；向下取整到整美元，算得 $0 时按 $1 保底）。服务端计算，不信前端。网关金额 = `fee_cents/100` 保留 2 位（`formatWaffoPancakeAmount`）。不引入 `QuotaPerUnit`（发票是法币收单）。
- **支付链路**：建申请（`pending_payment`）→ `/api/user/invoice/pay`（Waffo Pancake 下单，`OrderMerchantExternalID=INV...`）→ 跳 hosted checkout → Pancake webhook → `INV` 前缀分支 → `CompleteInvoicePayment`：**只改支付订单与申请状态，绝不写 `User.quota`、绝不建 `TopUp`**。
- **幂等**：`CompleteInvoicePayment(tradeNo, payload, expectedProvider, actualMethod)` 事务内 `lockForUpdate` 锁支付订单行 + provider 校验 + status 幂等；进程锁 `LockOrder` 仅优化。

---

### 2. 文件清单（File List）

#### 2.1 后端（Go）

| 文件 | 类型 | 职责 | 本期 |
|---|---|---|---|
| `model/invoice.go` | 新增 | 两表结构体、状态 / 枚举常量、CRUD、`CompleteInvoicePayment`/`ValidateInvoicePayAmount`/`ExpireInvoicePayment`/`MarkInvoiced`/`MarkEmailSent`/`MarkRefunded`/`CancelApplication` | ✅ |
| `model/invoice_test.go` | 新增 | 三库建表/升级幂等 + 幂等回调测试（重复回调 / provider 不符 / 非 pending / 不加余额 / 金额校验） | ✅ |
| `model/main.go` | 修改 | `migrateDB()` 的 `AutoMigrate` 追加两表 | ✅ |
| `controller/invoice.go` | 新增 | 用户端：建申请 / 列表 / 详情 / 取消 / 下载 | ✅ |
| `controller/invoice_payment.go` | 新增 | 统一支付入口 `RequestInvoicePay`：手续费快照 + 建 `INV` 订单 + 分发（本期仅 Waffo Pancake） | ✅ |
| `controller/invoice_payment_waffo_pancake.go` | 新增 | Waffo Pancake 发票下单（复用 `service.CreateWaffoPancakeCheckoutSession`，金额用 PriceSnapshot） | ✅ |
| `controller/topup_waffo_pancake.go` | 修改 | `WaffoPancakeWebhook` 加 `INV` 前缀前置分支（见 §11.1），**本期唯一 webhook 改动** | ✅ |
| `controller/invoice_admin.go` | 新增 | 管理端：列表 / 详情 / 上传 PDF / 标记已开票 / 补发邮件 / 取消 / 退款 | ✅ |
| `service/invoice_file.go` | 新增 | PDF 魔数 + ≤10MB 校验、安全落盘 `/data/invoices`、归属校验读取 | ✅ |
| `service/invoice_email.go` | 新增 | 优先带 PDF 附件；不支持则发站内下载链接；失败记录可补发 | ✅ |
| `common/email.go` | 修改 | 扩展带附件发送（SMTP 标准库 multipart；Resend 按实现，不支持则上层退化链接） | ✅ |
| `router/api-router.go` | 修改 | 用户端 / 管理端路由（回调复用现有 `/api/waffo-pancake/webhook/:env`，**不新增匿名路由**） | ✅ |
| `router/access_token_scope_test.go` | 核对 | 无新增匿名回调，无需加白名单；确认新增均为 UserAuth/AdminAuth | ⚠️ 核对 |
| ~~`controller/invoice_payment_epay.go`~~ | 移除 | 易支付下单 + 专用 notify/return | ❌ 二期 |
| ~~`controller/invoice_payment_stripe.go`~~ | 移除 | Stripe 发票下单 | ❌ 二期 |
| ~~`controller/invoice_payment_creem.go`~~ | 移除 | Creem 发票下单 | ❌ 二期 |
| ~~`controller/topup_stripe.go` / `topup_creem.go` / `topup_waffo.go` 修改~~ | 移除 | 各全局 webhook 的 `INV` 分流（`topup_waffo.go` 为备选插入点，本期不动） | ❌ 二期 |
| ~~路由 `/api/invoice/epay/{notify,return}`~~ | 移除 | 易支付专用回调 | ❌ 二期 |

#### 2.2 前端（`legacy-web/default`）

| 文件 | 类型 | 职责 | 本期 |
|---|---|---|---|
| `src/features/invoice/types.ts` | 新增 | 请求 / 响应类型、状态 / 类型 / 项目枚举、常量 | ✅ |
| `src/features/invoice/api.ts` | 新增 | 发票 API 封装 | ✅ |
| `src/features/invoice/lib/fee.ts` | 新增 | 手续费展示计算（仅预览，以服务端为准） | ✅ |
| `src/features/invoice/hooks/use-invoice.ts` | 新增 | 列表 / 详情 / 下载 | ✅ |
| `src/features/invoice/hooks/use-invoice-payment.ts` | 新增 | 调 `/api/user/invoice/pay` 后跳 `checkout_url` | ✅ |
| `src/features/invoice/hooks/index.ts` | 新增 | 导出 | ✅ |
| `src/features/invoice/components/invoice-apply-dialog.tsx` | 新增 | 申请弹窗（全字段 + 费用汇总卡，无"当前可用余额"） | ✅ |
| `src/features/invoice/components/invoice-confirm.tsx` | 新增 | 确认页（全信息 + 手续费 + 前往支付） | ✅ |
| `src/features/invoice/components/invoice-list.tsx` | 新增 | "我的发票"列表（状态 + 下载） | ✅ |
| `src/features/invoice/components/invoice-fee-summary.tsx` | 新增 | 费用汇总卡 | ✅ |
| `src/features/invoice/index.tsx` | 新增 | feature 入口 | ✅ |
| `src/routes/_authenticated/invoice/index.tsx` | 新增 | 用户路由页 | ✅ |
| **管理后台 UI（本期完整实现）** | | | |
| `src/features/invoice-admin/types.ts` / `api.ts` | 新增 | 管理端类型与 API | ✅ |
| `src/features/invoice-admin/hooks/use-invoice-admin.ts` | 新增 | 管理端列表 / 上传 / 状态操作 | ✅ |
| `src/features/invoice-admin/components/invoice-admin-list.tsx` | 新增 | 管理列表（筛选、状态、详情） | ✅ |
| `src/features/invoice-admin/components/invoice-upload-dialog.tsx` | 新增 | PDF 上传（≤10MB）→ 标记已开票 | ✅ |
| `src/features/invoice-admin/components/invoice-admin-detail.tsx` | 新增 | 详情 + 补发邮件 / 取消 / 退款 | ✅ |
| `src/features/invoice-admin/index.tsx` | 新增 | 管理 feature 入口 | ✅ |
| `src/routes/_authenticated/invoice-admin/index.tsx` | 新增 | 管理路由页（AdminAuth） | ✅ |
| 钱包 / 个人中心入口、`profile/sidebar-modules-card.tsx` | 修改 | 增加"申请发票 / 我的发票"入口；管理员增加"发票管理" | ✅ |
| `src/i18n/locales/en.json` / `zh.json` | 修改 | 新增发票文案（英文源字符串作 key） | ✅ |

> 管理后台 UI 放在 `legacy-web/default`，与现有 `users` / `ticket-management` 等管理 feature 同处 `_authenticated` 路由 + `AdminAuth` API 模式。

---

### 3. 数据结构与接口（Data Structures and Interfaces）

类图完整版见 `docs/class-diagram.mermaid`。

#### 3.1 `invoice_applications`（发票申请表）

| 字段 | Go 类型 | 含义 | 约束 / 索引 |
|---|---|---|---|
| `id` | int | 主键 | PK |
| `user_id` | int | 申请人 | `idx_inv_app_user_status p1` |
| `buyer_name` | string | 购方名称* | varchar(255) |
| `taxpayer_id` | string | 纳税人识别号* | varchar(64) |
| `amount_cents` | int64 | 开票金额（人民币分），≥10000（¥100） | bigint |
| `invoice_type` | string | `normal`(普票 5%) / `special`(专票 10%) | varchar(16) |
| `invoice_category` | string | 固定 `生产生活服务`（服务端写死） | varchar(32) |
| `invoice_item` | string | `tech_service` / `ai_subscription` | varchar(32) |
| `email` | string | 发票接收邮箱* | varchar(128) |
| `details` | string | 开票明细（选填） | text |
| `fee_rate_percent` | int | 费率快照 5 / 10 | int |
| `fee_cents` | int64 | 手续费（美分），服务端按汇率计算并向下取整到整美元 | bigint |
| `status` | string | 状态机字段 | varchar(16) `idx_inv_app_user_status p2` |
| `trade_no` | string | 当前关联支付订单号 | varchar(255) `index` |
| `invoice_file_name` / `invoice_file_path` | string | 文件名 / 相对路径（基于 `/data/invoices`） | varchar(255) / varchar(512) |
| `invoiced_at` / `email_sent_at` | int64 | 开票 / 邮件时间戳 | bigint |
| `created_at` / `updated_at` | int64 | 创建 / 更新时间戳 | `idx_inv_app_user_status p3` / bigint |

- `user_id + status + created_at` 复合索引 `idx_inv_app_user_status`（"我的发票"分页排序）。
- 时间 `int64` Unix 秒显式赋值，`autoCreateTime:false`/`autoUpdateTime:false`（同 `model/ticket.go`）。
- 无 bool 字段 → 规避 `gorm:"default:true"` 三库差异；无 `key`/`group` 保留字列。

#### 3.2 `invoice_payment_orders`（发票支付订单表）

| 字段 | Go 类型 | 含义 | 约束 / 索引 |
|---|---|---|---|
| `id` | int | 主键 | PK |
| `trade_no` | string | `INVUSR{id}NO{rand}{unix}`，全局唯一 | `unique;varchar(255);index` |
| `application_id` | int | 关联申请单 | `index` |
| `user_id` | int | 支付用户 | `index` |
| `fee_cents` | int64 | 应付手续费（美分），申请单快照 | bigint |
| `payment_method` | string | 支付方式 | varchar(50) |
| `payment_provider` | string | 本期固定 `waffo_pancake` | varchar(50) |
| `status` | string | `pending`/`success`/`expired`/`failed`/`refunded` | varchar(16) `index` |
| `provider_payload` | string | 回调原始报文（审计 / 排障） | text |
| `create_time` / `paid_at` | int64 | 创建 / 完成时间戳 | bigint |

- 一申请单可对应多笔支付订单（失败 / 过期重试新建），`trade_no` 唯一保证幂等粒度。
- 支付订单状态复用 `common.TopUpStatusPending/Success/Expired/Failed` 的值 + `"refunded"` 字符串，不新造常量；申请单状态用独立常量（§8）。

---

### 4. 程序调用流程（Program Call Flow）

完整时序图见 `docs/sequence-diagram.mermaid`（已按 Pancake 更新：下单返回 `checkout_url`，webhook 走 `INV` 前缀分流）。覆盖：建申请 → 支付下单 → 回调幂等 → 管理员上传开票 + 邮件 → 用户下载。

### 5. 状态机（State Machine）

```mermaid
stateDiagram-v2
    [*] --> pending_payment : 用户提交申请 CreateApplication
    pending_payment --> pending_invoice : 支付成功回调 CompleteInvoicePayment
    pending_payment --> pending_payment : 支付失败/未支付(保留, 可重试)
    pending_payment --> cancelled : 用户/管理员取消 或 订单永久过期
    pending_invoice --> needs_correction : 管理员退回修改 RequestCorrection(填写原因, 发邮件)
    needs_correction --> pending_invoice : 用户修改并重新提交 ResubmitApplication(免费, 仅改非费用字段)
    pending_invoice --> invoiced : 管理员上传发票 MarkInvoiced
    pending_invoice --> refunded : 管理员标记退款(人工)
    needs_correction --> refunded : 管理员标记退款(人工)
    invoiced --> refunded : 管理员标记退款(人工)
    cancelled --> [*]
    refunded --> [*]
    invoiced --> [*]
```

| 状态 | 含义 | 动作 |
|---|---|---|
| `pending_payment` 待支付 | 申请已建，手续费未到账 | 支付、重试、取消 |
| `pending_invoice` 待开票 | 手续费到账，待管理员开票 | 上传发票、退回修改、退款 |
| `needs_correction` 需修改 | 管理员退回，原因展示在“我的发票”并邮件通知 | 用户修改重提（无需再付费，金额/类型锁定）、管理员退款 |
| `invoiced` 已开票 | 文件已上传、邮件已触发 | 用户下载、退款 |
| `cancelled` 已取消 | 异常终态 | 无 |
| `refunded` 已退款 | 异常终态（人工，不回退余额） | 无 |

- 支付失败 / 未支付不新建状态，保留 `pending_payment` 可重试（需求 6）。
- 管理员"退款 / 取消"仅改状态，不回退任何余额（本功能从未加余额）。

---

### 6. 待明确事项（Anything UNCLEAR）

- **需确认（开工前）**：LA 站 Waffo Pancake 凭证（MerchantID / PrivateKey / ProductID）与 Store / Product 是否已配置可用。推荐 Pancake；若只有 Global Waffo 可用，按 §11.2 备选插入点切换。
- `common.SendEmail` 的 Resend 通道是否支持附件需工程师读实现确认；不支持则由 `service/invoice_email.go` 退化为带站内下载链接的邮件（下载链接含归属校验，签名 token 按默认安全要求处理）。
- 其余需求已定稿，无阻塞。

---

## Part B：任务分解

### 7. 依赖包（Required Packages）

无新增第三方依赖，全部复用现有技术栈：
- 后端：`gin` / `gorm` / `shopspring/decimal`（金额舍入）/ 现有 Waffo Pancake SDK（`service/waffo_pancake.go` 已封装）/ `samber/lo`。
- 前端：`react` / `react-i18next` / `@tanstack/react-router` / `lucide-react` / Tailwind（均已在用）。
- 邮件：扩展 `common/email.go`（SMTP 标准库 multipart / Resend 按实现）。

### 8. 共享知识 / 约定（Shared Knowledge）

1. **金额整数分**：`amount_cents >= 10000`（¥100 起开）；`fee_cents = max(1, floor(amountCents × ratePercent / (10000 × exchangeRate))) × 100`（exchangeRate 取后台可配置的人民币/美元汇率，向下取整到整美元，算得 $0 时按 $1 保底）；**不校验累计消费**。网关金额 `formatWaffoPancakeAmount(float64(feeCents)/100)`，`TaxCategory:"saas"`。
2. **申请单状态常量**（`model/invoice.go`）：`InvoiceStatusPendingPayment="pending_payment"`、`InvoiceStatusPendingInvoice="pending_invoice"`、`InvoiceStatusNeedsCorrection="needs_correction"`、`InvoiceStatusInvoiced="invoiced"`、`InvoiceStatusCancelled="cancelled"`、`InvoiceStatusRefunded="refunded"`。支付订单状态复用 `common.TopUpStatus*` + `"refunded"`。退回修改字段：`correction_reason`(≤500) / `correction_at`。
3. **业务枚举**：`InvoiceTypeNormal="normal"`(5%)、`InvoiceTypeSpecial="special"`(10%)、`InvoiceItemTechService="tech_service"`、`InvoiceItemAISubscription="ai_subscription"`、`InvoiceCategoryFixed="生产生活服务"`（服务端写死，忽略前端传值）。
4. **tradeNo 规则**：`fmt.Sprintf("INVUSR%dNO%s%d", userId, common.GetRandomString(6), time.Now().Unix())`。**`INV` 前缀是回调分流唯一判据，不可改，且不得与 `WAFFO_PANCAKE[-_]` 前缀冲突。**
5. **回调幂等三要素**：DB `lockForUpdate` + `expectedProvider` 校验 + status 幂等；`LockOrder/UnlockOrder` 仅优化。
6. **绝不污染余额**：发票链路禁止 `creditTopUpQuota` / `Update("quota",...)` / `TopUp.Insert()`。代码评审重点。
7. **回调分流铁律**：`INV` 分支必须放在 `WaffoPancakeWebhook` 中订阅 / topup 分支**之前**；发票分支直接用 `event.Data.OrderMerchantExternalID`，**不得调用** `service.ResolveWaffoPancakeTradeNo` / `ResolveWaffoPancakeSubscriptionTradeNo`（它们查 TopUp 表并做 buyer-identity 校验）。
8. **金额校验**：`event.Data.Amount`（字符串）转分后与订单 `fee_cents` 比对（容差 ≤0.01）；不符记安全日志并拒绝完成。
9. **三库兼容**：无保留字列 / 无 bool 默认 tag；金额 `bigint`；`AutoMigrate` 幂等（升级跑两遍）。
10. **JSON**：用 `common/json.go`（`GetJsonString` / `Unmarshal` / `Marshal`），业务代码禁止直接 `encoding/json`。
11. **API 响应**：`gin.H{"message":...,"data":...}` / `common.ApiError(T)`；前端以 `success===true || message==='success'` 判定（`wallet/api.ts` 的 `isApiSuccess`）。
12. **权限**：用户端 `UserAuth`（selfRoute）；管理端 `AdminAuth`（adminRoute）；回调复用现有匿名 webhook（无需新白名单）；下载校验归属。
13. **文件存储**：`/data/invoices`（宿主 `./data` → 容器 `/data`，单实例）。DB 只存相对路径；下载走鉴权 API 流式返回 `application/pdf`，不暴露静态目录。
14. **邮件**：优先带 PDF 附件；不支持则发站内下载链接；发送失败**不回滚** `invoiced`，`email_sent_at` 保持 0 且可补发；成功写时间戳。
15. **i18n**：文案走 `t()`，英文源字符串作 key，`en.json` + `zh.json` 同步。

### 9. 任务列表（有序，含依赖，共 5 个）

#### T01 — 数据层：两表模型 + 迁移 + 幂等事务【P0，依赖：无】
- 新建 `model/invoice.go`：
  - `InvoiceApplication` / `InvoicePaymentOrder` 结构体（字段见 §3.1/3.2，`TableName()`）。
  - 状态 / 枚举常量（§8）；错误变量 `ErrInvoiceApplicationNotFound` / `ErrInvoicePaymentOrderNotFound` / `ErrInvoiceStatusInvalid` / `ErrInvoiceAmountMismatch`，复用 `ErrPaymentMethodMismatch`。
  - CRUD：`CreateApplication`、`GetApplicationById`、`GetUserApplications`、`GetAllApplications`、`SearchApplications`、`GetApplicationByTradeNo`、`CreatePaymentOrder`、`GetPaymentOrderByTradeNo`、`HasPendingOrder`。
  - 事务方法（参照 `CompleteSubscriptionOrder`）：`CompleteInvoicePayment`（行锁 + provider 校验 + 幂等 + `pending→success` 且申请单 `pending_payment→pending_invoice`；**不碰 quota、不建 TopUp**）、`ValidateInvoicePayAmount(tradeNo, amountStr, currency)`、`ExpireInvoicePayment`、`MarkInvoiced`、`MarkEmailSent`、`MarkRefunded`、`CancelApplication`、`RequestCorrection`（pending_invoice→needs_correction，写原因与时间，支付订单保持成功）、`ResubmitApplication`（仅本人、needs_correction→pending_invoice，金额/类型/手续费快照不变）、`GetOrphanInvoiceApplications` / `GetOrphanInvoiceOrderByApplicationId`（异常收款标记）。
- 修改 `model/main.go`：`migrateDB()` 的 `AutoMigrate` 追加 `&InvoiceApplication{}`、`&InvoicePaymentOrder{}`。
- 新建 `model/invoice_test.go`：三库建表 / 升级幂等，覆盖"重复回调幂等""provider 不符拒绝""非 pending 拒绝""金额不符拒绝""不加余额"。
- 验收：三库 `AutoMigrate` 跑两遍无错；幂等与金额测试通过。

#### T02 — 用户端后端 + 文件 + 邮件【P0，依赖：T01】
- 新建 `controller/invoice.go`：`CreateApplication`（必填校验、`amount_cny ≥ 100`、服务端按汇率算 `fee_cents`、强制 category）、`ListMyApplications`、`GetApplication`、`CancelApplication`（仅 pending_payment）、`DownloadInvoice`（归属 + `invoiced` 校验，流式返回 PDF）。
- 新建 `service/invoice_file.go`：`ValidatePdf`（魔数 `%PDF` + ≤10MB）、`SaveInvoiceFile`（随机名，落 `/data/invoices`，DB 存相对路径）、`ReadInvoiceFile`。
- 新建 `service/invoice_email.go` + 修改 `common/email.go`：优先带附件邮件；Resend / provider 不支持附件则发带站内下载链接邮件；失败不回滚可补发。
- 验收：金额 / 枚举 / category 强制 / 下载归属；附件与链接两路径均可发。

#### T03 — Waffo Pancake 支付下单 + `INV` 回调分流【P0，依赖：T01, T02】
- 新建 `controller/invoice_payment.go`：`RequestInvoicePay`（入参 `{app_id}`；校验归属 + 状态可支付；`HasPendingOrder` 复用未完成订单，否则建 `INV` 订单；金额以申请单 `fee_cents` 快照为准，不重算不信前端；本期无 provider 参数，固定 Waffo Pancake）；返回 `{checkout_url, order_id}`。
- 新建 `controller/invoice_payment_waffo_pancake.go`：复用 `service.CreateWaffoPancakeCheckoutSession`，`PriceSnapshot.Amount = formatWaffoPancakeAmount(float64(feeCents)/100)`，`TaxCategory:"saas"`，`OrderMerchantExternalID = tradeNo(INV...)`，`BuyerEmail = app.Email`，校验 `isWaffoPancakeTopUpEnabled()`。
- 修改 `controller/topup_waffo_pancake.go`：**按 §11.1 在 `WaffoPancakeWebhook` 加 `INV` 前置分支（本期唯一 webhook 改动）**。
- 验收：重复回调幂等 / 金额不符拒绝 / provider 不符拒绝 / 现有 Waffo Pancake topup+subscription 回归通过；全程不写 quota、不建 TopUp。

#### T04 — 管理端后端 + 路由【P0，依赖：T01, T02, T03】
- 新建 `controller/invoice_admin.go`：`AdminListApplications`（分页 + 状态 / 关键字筛选）、`AdminGetApplication`、`AdminUploadInvoice`（multipart PDF ≤10MB → `SaveInvoiceFile` → `MarkInvoiced(invoiced)` → 触发邮件 → 成功则 `MarkEmailSent`，失败不回滚）、`AdminResendInvoiceEmail`、`AdminCancelApplication`、`AdminMarkRefunded`。
- 修改 `router/api-router.go`：
  - 用户（selfRoute, UserAuth）：`GET /user/invoice/self`、`GET /user/invoice/:id`、`POST /user/invoice/apply`、`POST /user/invoice/pay`、`POST /user/invoice/:id/cancel`、`GET /user/invoice/:id/download`。
  - 管理（adminRoute, AdminAuth）：`GET /user/invoice/admin/list`、`GET /user/invoice/admin/:id`、`POST /user/invoice/admin/:id/upload`、`POST /user/invoice/admin/:id/resend-email`、`POST /user/invoice/admin/:id/cancel`、`POST /user/invoice/admin/:id/refund`。
  - **不新增匿名 webhook 路由**（复用 `/api/waffo-pancake/webhook/:env`）。
- `router/access_token_scope_test.go`（核对）：确认无需新增白名单。
- 验收：全链路 E2E（建单 → 支付 → 回调 → 上传 → 邮件 → 下载）；管理接口越权被拒；现有支付回归。

#### T05 — 前端：用户前台 + 管理后台 UI + i18n【P1，依赖：T02, T03, T04】
- `src/features/invoice/*`（用户前台全套：types / api / lib / hooks / components / index）。
- `src/features/invoice-admin/*`（管理后台全套：types / api / hooks / components / index）。
- `src/routes/_authenticated/invoice/index.tsx`、`src/routes/_authenticated/invoice-admin/index.tsx`。
- 入口修改（钱包 / 个人中心 + 管理员侧栏）、`i18n/locales/en.json` + `zh.json`。
- 申请弹窗字段严格按截图 + 定稿：购方名称*、纳税人识别号*、开票金额(元)*、发票类型*（普票 5% / 专票 10%）、发票类目（只读"生产生活服务"）、开票项目*（技术服务费 / AI订阅服务费）、发票接收邮箱*、开票明细（选填可折叠）、费用汇总卡、底部"取消 / 核对申请信息"。
- 费用汇总卡只显示"本次需支付手续费（美元）$XXX"，**不得出现"当前可用余额"**；核对后进确认页 → "确认并前往支付"跳 `checkout_url`（Waffo Pancake hosted checkout）。
- 我的发票列表（状态 + 下载）；管理 UI（列表 / 上传 / 详情 / 补发 / 取消 / 退款）。
- 验收：中英切换无遗漏；金额 ≥¥100 前端拦截；只读类目不可编辑；管理端越权不可见。

### 10. 任务依赖图

```mermaid
graph TD
    T01[T01 数据层: 两表+迁移+幂等事务] --> T02[T02 用户端后端+文件+邮件]
    T01 --> T03[T03 Waffo Pancake 支付+INV回调分流]
    T02 --> T03
    T01 --> T04[T04 管理端后端+路由]
    T02 --> T04
    T03 --> T04
    T04 --> T05[T05 前端:用户前台+管理UI+i18n]
    T02 --> T05
    T03 --> T05
```

### 11. 精确改动点（webhook 分流）

#### 11.1 首选：Waffo Pancake `WaffoPancakeWebhook`

文件 `controller/topup_waffo_pancake.go`，函数 `WaffoPancakeWebhook`（现 L431–534）。现有固定流程：L461 验签 → L468 env 匹配 → L478 `order.completed` 检查 → **L485 `rawTradeNo := strings.TrimSpace(event.Data.OrderMerchantExternalID)`** → L486 `isSubscription := strings.HasPrefix(rawTradeNo, "WAFFO_PANCAKE_SUB-")` → L488 订阅分支 → L510 topup 分支。

**插入位置：紧接 L485 `rawTradeNo` 之后、L486 `isSubscription` 之前**，加前置分支（伪码）：

```go
rawTradeNo := strings.TrimSpace(event.Data.OrderMerchantExternalID)

// ===== 新增：发票手续费支付（INV 前缀），必须早于订阅/topup 分支 =====
if strings.HasPrefix(rawTradeNo, "INV") {
    if err := model.ValidateInvoicePayAmount(rawTradeNo, event.Data.Amount, event.Data.Currency); err != nil {
        logger.LogError(...)              // 金额不符/订单异常：安全日志
        c.String(http.StatusOK, "OK")     // 终态拒绝，避免无限重试
        return
    }
    LockOrder(rawTradeNo)
    defer UnlockOrder(rawTradeNo)
    if err := model.CompleteInvoicePayment(rawTradeNo, string(bodyBytes), model.PaymentProviderWaffoPancake, ""); err != nil {
        logger.LogError(...)
        c.String(http.StatusInternalServerError, "retry") // 可重试错误让网关重投
        return
    }
    c.String(http.StatusOK, "OK")
    return
}
// ===== 新增结束 =====

isSubscription := strings.HasPrefix(rawTradeNo, "WAFFO_PANCAKE_SUB-")
... 现有订阅/topup 分支完全不动 ...
```

- `ValidateInvoicePayAmount` 在 `model/invoice.go`：按 `trade_no` 查 `invoice_payment_orders.fee_cents`，把 `event.Data.Amount` 按币种转分比对（容差 ≤0.01），并校验订单 `status=pending`、`payment_provider=waffo_pancake`。
- **不得调用** `service.ResolveWaffoPancakeTradeNo`（查 TopUp + buyer-identity 校验，发票会失败）。
- 现有 `WAFFO_PANCAKE-` / `WAFFO_PANCAKE_SUB-` 前缀不匹配 `INV`，分支天然隔离；env 不匹配仍先被 L468 拦截。
- 幂等：重复回调命中 `status=success` 直接返回 nil → 回 `200 OK`。

#### 11.2 备选（仅当线上只有 Global Waffo 可用）

文件 `controller/topup_waffo.go`，函数 `handleWaffoPayment`（现 L394–422）。在 L409 `merchantOrderId := result.MerchantOrderID` 之后、`LockOrder` 之前加：

```go
if strings.HasPrefix(merchantOrderId, "INV") {
    LockOrder(merchantOrderId); defer UnlockOrder(merchantOrderId)
    if err := model.CompleteInvoicePayment(merchantOrderId, common.GetJsonString(result), model.PaymentProviderWaffo, ""); err != nil { ... }
    sendWaffoWebhookResponse(c, wh, true, ""); return
}
```

并将 L395–406 失败分支对 `INV` 订单跳过 `UpdatePendingTopUpStatus`（避免误碰 TopUp）。其余数据模型 / API / 前端不变。推荐仍以 Pancake 为准。

#### 11.3 回调幂等保证（不变）

`CompleteInvoicePayment`：事务内 `lockForUpdate` 锁 `invoice_payment_orders` 行 → 校验 provider → `status==success` 幂等返回 → 非 `pending` 报错 → `pending` 则置 `success` + `paid_at` 且关联申请单 `pending_payment→pending_invoice` → 提交。**全程不写 `User.quota`、不建 `TopUp`、不调 `creditTopUpQuota`。**

---

> 本版已收敛所有已定稿决定：Waffo 单一渠道（推荐 Pancake）、`/data/invoices` 单实例存储、邮件优先附件 + 退化链接 + 失败不回滚 + 补发接口、管理后台完整 UI。严格遵守"不加余额、不加额度、不建 TopUp 记录"红线。
