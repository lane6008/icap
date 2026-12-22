-- ============================================================================
-- Migration 0068 — 客户入册闸门（M5-03 只收「背调通过」的客户）
-- 口径（用户 2026-12-21 修正，替代 0067 里「三道关通过即入 M5-03」的说法）：
--   * 询盘过三道关只形成**查重锚点**（③查重关按 customer.dedup_key_hash 命中、
--     M6-02 同单判定按 inquiry.customer_id 找同单，两者都要求客户行先存在），
--     行照样建，但 admitted_at 为空 → 不显示在 M5-03 客户主数据台账；
--   * 背调报告人工改判为「确认可开发」（review_status=approved）或
--     「红线人工放行」（overridden）时才入册（写 admitted_at），即正式成为 M5-03 客户；
--   * 人工新增 / 批量导入本身就是主数据录入动作，落库即入册（admitted_source=manual/import）。
-- 只增列不改数据：历史行 admitted_at 为 NULL，由 demo_seed 与背调改判逐步补齐。
-- 运行身份：属主。幂等。
-- ============================================================================

-- 1) customer 入册列族 -------------------------------------------------------
ALTER TABLE customer ADD COLUMN IF NOT EXISTS admitted_at     timestamptz;  -- 进入 M5-03 台账的时刻；NULL=三道关线索，尚未背调通过
ALTER TABLE customer ADD COLUMN IF NOT EXISTS admitted_by     bigint;       -- 入册操作人（icap_user.id；NULL=系统自动/历史数据）
ALTER TABLE customer ADD COLUMN IF NOT EXISTS admitted_source varchar(16);  -- diligence/manual/import

ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_admitted_source;
ALTER TABLE customer ADD CONSTRAINT chk_cust_admitted_source CHECK (
  admitted_source IS NULL OR admitted_source IN ('diligence','manual','import')
);
-- 入册三列成组：没入册不得只留下来源或操作人（避免「有入册人却无入册时间」的脏留痕）
ALTER TABLE customer DROP CONSTRAINT IF EXISTS chk_cust_admitted_pair;
ALTER TABLE customer ADD CONSTRAINT chk_cust_admitted_pair CHECK (
  (admitted_at IS NULL AND admitted_source IS NULL AND admitted_by IS NULL)
  OR (admitted_at IS NOT NULL AND admitted_source IS NOT NULL)
);

-- M5-03 列表默认只列已入册行，本索引服务「待背调确认的线索」计数与筛选（未入册是少数态）
CREATE INDEX IF NOT EXISTS idx_customer_pending_admit ON customer (org_id, created_at)
  WHERE deleted_at IS NULL AND admitted_at IS NULL;

-- 2) 列注释（页面中文映射见 apps/web/src/pages/ops/labels.ts 与 nav/specs/master.ts）
COMMENT ON COLUMN customer.admitted_at IS
  '入册时刻（进入 M5-03 客户主数据台账）：NULL=三道关已识别的线索，未背调通过，列表默认不展示；背调改判为「确认可开发」或「红线人工放行」时写入';
COMMENT ON COLUMN customer.admitted_by IS '入册操作人（icap_user.id，即背调改判人 / 人工建档人）；NULL 表示系统自动或历史数据';
COMMENT ON COLUMN customer.admitted_source IS
  '入册触发口径：diligence 背调通过（approved / overridden）/ manual 人工单条新增 / import 批量导入；DB CHECK 限枚举';
