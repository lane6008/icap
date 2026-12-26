// PI（形式发票）制作与会签服务（M3-07「PI修改」/ M3-01「赢单」跳转 PI 制作表单 / M6-09「PI会签」执行点）。
// 业务链：Agent 初稿（buildPiDraft 纯函数，优先最近报价要素、绝不拿客户目标价当单价）
//   → 归属人审核修改（可保存草稿 / 提交会签；草稿态绝不写 won_pi_record，不提前点亮赢单「合同/PI 已归档」门禁）
//   → 提交会签时实时读 M6-09 `pi.countersign` 台账行：
//       · 停用（非强制行 enabled=false）或执行动作改为 self_decide / skip → 跳过会签直接生效 + 告警审计留痕；
//       · 触发条件 when.minAmountUsd 实时决定触发面（改 M6-09＝改行为）；会签职能固定为财务/法务/产品/总经理四方并行（0081）；
//       · 触发时一次生成四条待决节点：finance/legal/product 由 quotation_signer 台账指定（缺人升级 sales_manager→gm→owner），
//         gm 直接解析系统总经理角色账号（缺位回落 owner，再无则治理层兜底）；支持 M6-09 委托行受托代行决定；
//       · 四方全部放行 PI 才生效；任一否决须附理由并整单退回 rejected（其余待决节点自动取消，归属人可改后重新提交）；
//         会签通过仅说明 PI 单据生效，赢单确认仍走既有严格上级+签署件归档。
// 权限说明：不新增能力点；本组端点用登录态 + 服务端逐单硬校验（归属人按 icap_user.person_id 比对 inquiry.owner_person_id），
//   因归属人为销售专员而 PI 会签人常为财务/产品运营岗（ops_specialist），单一报价能力点会误拦合法会签人。
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { appPool } from '@icap/db';
import {
  PI_COUNTERSIGN_FUNCTION_LABELS,
  PI_COUNTERSIGN_FUNCTIONS,
  PI_STATUS_LABELS,
  amountInWords,
  buildBulkProSheet,
  buildPiProDraft,
  buildPiProSheet,
  checkBulkProExport,
  checkPiProSubmit,
  computePiProTotals,
  normalizePiCountersignWhen,
  normalizePiProFields,
  piCountersignTrigger,
  renderOfficeDoc,
  type PiCountersignFunction,
  type PiProFields,
  type PiStatus,
} from '@icap/domain';
import { randomUUID } from 'node:crypto';
import { CalendarService } from '../sla/calendar.service.js';
import { FeishuService } from '../feishu/feishu.service.js';
import { ApprovalRegistryService } from '../approval/approval-registry.service.js';

const ORG_ID = Number(process.env.ICAP_ORG_ID ?? '1');
const PI_ENFORCER_KEY = 'pi.countersign';
const APPROVAL_SLA_WORK_HOURS = 8;
const GOVERNANCE_ROLES = ['gm', 'owner', 'system_admin'];
const FN_LABEL: Record<PiCountersignFunction, string> = PI_COUNTERSIGN_FUNCTION_LABELS;
const SIGNER_FUNCTION_CN: Record<string, string> = PI_COUNTERSIGN_FUNCTION_LABELS;

interface Actor {
  userId: number;
  roles: string[];
}

interface InquiryRow {
  id: number;
  customer_id: number | null;
  owner_person_id: string | number | null;
  elements: Record<string, unknown> | null;
  company_name?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
  payment_terms?: string | null;
}

interface PiRow {
  id: string | number;
  inquiry_id: string | number;
  version: number;
  status: PiStatus;
  pi_no: string;
  pi_date: string | null;
  seller_name: string | null;
  buyer_name: string | null;
  buyer_address: string | null;
  product_name: string | null;
  model_spec: string | null;
  quantity: string | number | null;
  unit: string | null;
  unit_price: string | number | null;
  currency: string | null;
  total_amount: string | number | null;
  incoterm: string | null;
  port_loading: string | null;
  port_destination: string | null;
  payment_term: string | null;
  lead_time: string | null;
  validity_days: number | null;
  packing: string | null;
  remark: string | null;
  contract_no: string | null;
  quote_ref: string | null;
  payment_due_date: string | null;
  seller_address: string | null;
  seller_contact: string | null;
  seller_tel: string | null;
  seller_email: string | null;
  buyer_contact: string | null;
  buyer_tel: string | null;
  buyer_email: string | null;
  incoterm_place: string | null;
  transport_mode: string | null;
  partial_shipment: string | null;
  transshipment: string | null;
  insurance: string | null;
  freight_amount: string | number | null;
  insurance_amount: string | number | null;
  amount_in_words: string | null;
  shipping_mark: string | null;
  bank_beneficiary: string | null;
  bank_name: string | null;
  bank_account: string | null;
  bank_swift: string | null;
  bank_address: string | null;
  items: unknown;
  bulk_no: string | null;
  bulk_date: string | null;
  buyer_po_no: string | null;
  factory_name: string | null;
  production_days: number | null;
  delivery_date: string | null;
  sample_confirm_date: string | null;
  label_req: string | null;
  inspection_standard: string | null;
  quality_clause: string | null;
  inspection_clause: string | null;
  force_majeure_clause: string | null;
  dispute_clause: string | null;
  agent_notes: unknown;
  owner_user_id: string | number | null;
  submitted_by: string | number | null;
  reject_reason: string | null;
  cs_skipped_reason: string | null;
  updated_at: Date | string;
}

const PI_SELECT_COLS = `p.id, p.inquiry_id, p.version, p.status, p.pi_no, to_char(p.pi_date, 'YYYY-MM-DD') AS pi_date,
  p.seller_name, p.buyer_name, p.buyer_address, p.product_name, p.model_spec, p.quantity, p.unit, p.unit_price,
  p.currency, p.total_amount, p.incoterm, p.port_loading, p.port_destination, p.payment_term, p.lead_time,
  p.validity_days, p.packing, p.remark, p.agent_notes, p.owner_user_id, p.submitted_by, p.reject_reason, p.cs_skipped_reason, p.updated_at,
  p.contract_no, p.quote_ref, to_char(p.payment_due_date, 'YYYY-MM-DD') AS payment_due_date,
  p.seller_address, p.seller_contact, p.seller_tel, p.seller_email, p.buyer_contact, p.buyer_tel, p.buyer_email,
  p.incoterm_place, p.transport_mode, p.partial_shipment, p.transshipment, p.insurance, p.freight_amount, p.insurance_amount,
  p.amount_in_words, p.shipping_mark, p.bank_beneficiary, p.bank_name, p.bank_account, p.bank_swift, p.bank_address, p.items,
  p.bulk_no, to_char(p.bulk_date, 'YYYY-MM-DD') AS bulk_date, p.buyer_po_no, p.factory_name, p.production_days,
  to_char(p.delivery_date, 'YYYY-MM-DD') AS delivery_date, to_char(p.sample_confirm_date, 'YYYY-MM-DD') AS sample_confirm_date,
  p.label_req, p.inspection_standard, p.quality_clause, p.inspection_clause, p.force_majeure_clause, p.dispute_clause`;

function nOrNull(v: string | number | null | undefined): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function rowToFields(r: PiRow): PiProFields {
  return normalizePiProFields({
    piNo: r.pi_no ?? '',
    piDate: r.pi_date ?? '',
    sellerName: r.seller_name ?? '',
    buyerName: r.buyer_name ?? '',
    buyerAddress: r.buyer_address ?? '',
    productName: r.product_name ?? '',
    modelSpec: r.model_spec ?? '',
    quantity: nOrNull(r.quantity),
    unit: r.unit ?? 'pcs',
    unitPrice: nOrNull(r.unit_price),
    currency: r.currency ?? 'USD',
    totalAmount: nOrNull(r.total_amount),
    incoterm: r.incoterm ?? '',
    portLoading: r.port_loading ?? '',
    portDestination: r.port_destination ?? '',
    paymentTerm: r.payment_term ?? '',
    leadTime: r.lead_time ?? '',
    validityDays: r.validity_days ?? 30,
    packing: r.packing ?? '',
    remark: r.remark ?? '',
    contractNo: r.contract_no ?? '',
    quoteRef: r.quote_ref ?? '',
    paymentDueDate: r.payment_due_date ?? '',
    sellerAddress: r.seller_address ?? '',
    sellerContact: r.seller_contact ?? '',
    sellerTel: r.seller_tel ?? '',
    sellerEmail: r.seller_email ?? '',
    buyerContact: r.buyer_contact ?? '',
    buyerTel: r.buyer_tel ?? '',
    buyerEmail: r.buyer_email ?? '',
    incotermPlace: r.incoterm_place ?? '',
    transportMode: r.transport_mode ?? 'By Sea',
    partialShipment: r.partial_shipment ?? 'Allowed',
    transshipment: r.transshipment ?? 'Allowed',
    insurance: r.insurance ?? '',
    freightAmount: nOrNull(r.freight_amount) ?? 0,
    insuranceAmount: nOrNull(r.insurance_amount) ?? 0,
    shippingMark: r.shipping_mark ?? 'N/M',
    bankBeneficiary: r.bank_beneficiary ?? '',
    bankName: r.bank_name ?? '',
    bankAccount: r.bank_account ?? '',
    bankSwift: r.bank_swift ?? '',
    bankAddress: r.bank_address ?? '',
    items: Array.isArray(r.items) ? r.items : undefined,
    bulkNo: r.bulk_no ?? '',
    bulkDate: r.bulk_date ?? '',
    buyerPoNo: r.buyer_po_no ?? '',
    factoryName: r.factory_name ?? '',
    productionDays: r.production_days ?? null,
    deliveryDate: r.delivery_date ?? '',
    sampleConfirmDate: r.sample_confirm_date ?? '',
    labelReq: r.label_req ?? undefined,
    inspectionStandard: r.inspection_standard ?? undefined,
    qualityClause: r.quality_clause ?? undefined,
    inspectionClause: r.inspection_clause ?? undefined,
    forceMajeureClause: r.force_majeure_clause ?? undefined,
    disputeClause: r.dispute_clause ?? undefined,
  });
}

function todayLocal(): string {
  const d = new Date();
  const pad = (x: number): string => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtTime(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const pad = (x: number): string => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isGovernance(roles: string[]): boolean {
  return roles.some((r) => GOVERNANCE_ROLES.includes(r));
}

@Injectable()
export class PiFormService {
  private readonly logger = new Logger('pi-form');

  constructor(
    private readonly cal: CalendarService,
    @Optional() private readonly feishu?: FeishuService,
    @Optional() private readonly registry?: ApprovalRegistryService,
  ) {}

  /** 只读预填：有已存 PI 回显已存内容；无则 Agent 现场拼专业 PI + 大货单初稿（含 DocSheet 预览）。 */
  async preview(inquiryIdRaw: number): Promise<Record<string, unknown>> {
    const inquiryId = this.#assertId(inquiryIdRaw, '询盘编号');
    const inq = await this.#loadInquiry(inquiryId);
    const existing = await this.#loadPiByInquiry(inquiryId);
    if (existing) {
      const st = PI_STATUS_LABELS[existing.status] ?? existing.status;
      const fields = rowToFields(existing);
      const notes: string[] = [`回显该询盘已保存的 PI 与大货单要素（当前状态：${st}，版本 v${existing.version}）。修改后可直接「保存草稿」或「审核提交会签」。`];
      if (existing.status === 'pending_countersign') notes.push('注意：该 PI 正在会签中，提交修改会被拦截；请待会签结论出来或请会签人先否决。');
      if (existing.reject_reason) notes.push(`上次会签否决理由：${existing.reject_reason}`);
      if (existing.cs_skipped_reason) notes.push(`上次生效说明：${existing.cs_skipped_reason}`);
      return {
        inquiryId,
        ...fields,
        sheets: { pi: buildPiProSheet(fields), bulk: buildBulkProSheet(fields) },
        agentNote: notes.join('\n'),
        piStatus: existing.status,
        piStatusLabel: st,
        piVersion: existing.version,
        source: 'saved',
      };
    }
    const draft = await this.#agentDraft(inq);
    return {
      inquiryId,
      ...draft.fields,
      sheets: { pi: buildPiProSheet(draft.fields), bulk: buildBulkProSheet(draft.fields) },
      agentNote: draft.notes.concat(draft.missingLabels.length > 0 ? `提交会签前仍需补齐：${draft.missingLabels.join('、')}` : '必填要素已由 Agent 带齐，请核对后提交会签。').join('\n'),
      piStatus: 'draft',
      piStatusLabel: '草稿（未保存）',
      piVersion: 0,
      source: 'agent',
    };
  }

  /** 纯内存实时预览渲染：按当前表单字段（不查库、不写库）返回 PI / 大货单 DocSheet 与勾稽摘要、门禁缺项。 */
  renderPreview(body: Record<string, unknown>): Record<string, unknown> {
    const raw = body.fields && typeof body.fields === 'object' && !Array.isArray(body.fields) ? (body.fields as Record<string, unknown>) : body;
    const fields = normalizePiProFields(raw);
    const totals = computePiProTotals(fields.items, fields.freightAmount, fields.insuranceAmount);
    return {
      sheets: { pi: buildPiProSheet(fields), bulk: buildBulkProSheet(fields) },
      summary: { ...totals, amountInWords: fields.amountInWords, itemCount: fields.items.length },
      check: {
        pi: checkPiProSubmit(fields),
        bulk: checkBulkProExport(fields),
      },
    };
  }

  /**
   * 下载标准 PI / 大货单文档（.docx / .xlsx）：
   *  - 门禁：下载正式标准文档必须通过对应单据硬校验（必填齐 + 明细金额勾稽 + 大货要素），未过中文 400 且写 deny 审计；
   *  - 导出当前表单未保存内容时须归属人或治理层权限；仅传 inquiryId 则按已存 PI（无已存按 Agent 初稿）导出；
   *  - 全部导出写 agent_audit_event 留痕。
   */
  async exportDoc(body: Record<string, unknown>, actor: Actor): Promise<Record<string, unknown>> {
    const inquiryId = this.#assertId(Number(body.inquiryId), '询盘编号');
    if (body.docType !== 'pi' && body.docType !== 'bulk') throw new BadRequestException('导出单据类型仅支持 PI（pi）或大货单（bulk）');
    if (body.format !== 'docx' && body.format !== 'xlsx') throw new BadRequestException('导出文件格式仅支持 Word（docx）或 Excel（xlsx）');
    const docType = body.docType;
    const format = body.format;

    const inq = await this.#loadInquiry(inquiryId);
    const existing = await this.#loadPiByInquiry(inquiryId);
    const hasFormPayload = Object.keys(body).some((k) => !['inquiryId', 'docType', 'format'].includes(k));
    if (hasFormPayload) await this.#assertCanEdit(inq, actor, inquiryId, '导出当前表单单据');

    const base = existing ? rowToFields(existing) : (await this.#agentDraft(inq)).fields;
    const fields = hasFormPayload ? normalizePiProFields(body, base) : base;
    const docLabel = docType === 'bulk' ? '大货单' : 'PI';
    const check = docType === 'bulk' ? checkBulkProExport(fields) : checkPiProSubmit(fields);
    if (!check.ok) {
      await this.#audit(actor.userId, inquiryId, 'deny', 'pi_export_doc', `导出${docLabel}要素未齐被拒：${check.missing.join('、')}`, { docType, format });
      throw new BadRequestException({ code: 'DOC_EXPORT_INCOMPLETE', message: `导出${docLabel}标准文档前请补齐要素：${check.missing.join('、')}` });
    }

    const sheet = docType === 'bulk' ? buildBulkProSheet(fields) : buildPiProSheet(fields);
    const rendered = renderOfficeDoc(sheet, format);
    const rawNo = docType === 'bulk' ? fields.bulkNo : fields.piNo;
    const safeNo = rawNo.replace(/[^A-Za-z0-9_-]/g, '-') || `${inquiryId}`;
    const filename = `${docType === 'bulk' ? 'BulkOrder' : 'PI'}_${safeNo}.${rendered.ext}`;
    await this.#audit(actor.userId, inquiryId, 'allow', 'pi_export_doc', `下载标准${docLabel}文档（${format === 'xlsx' ? 'Excel' : 'Word'}）${filename}`, {
      docType,
      format,
      filename,
      piNo: fields.piNo,
      bulkNo: fields.bulkNo,
      totalAmount: fields.totalAmount,
      currency: fields.currency,
      fromUnsavedForm: hasFormPayload,
    });
    return {
      filename,
      mime: rendered.mime,
      dataBase64: Buffer.from(rendered.bytes).toString('base64'),
      docTitle: sheet.title,
      message: `已生成标准${docLabel}文档（${format === 'xlsx' ? 'Excel' : 'Word'}）`,
    };
  }

  /** 保存草稿（不强制要素齐全，不触发会签，不计入赢单归档门禁）。 */
  async saveDraft(body: Record<string, unknown>, actor: Actor): Promise<Record<string, unknown>> {
    const inquiryId = this.#assertId(Number(body.inquiryId), '询盘编号');
    const inq = await this.#loadInquiry(inquiryId);
    const existing = await this.#loadPiByInquiry(inquiryId);
    const via = await this.#assertCanEdit(inq, actor, inquiryId, '保存 PI 草稿');
    if (existing?.status === 'pending_countersign') {
      throw new ConflictException({ code: 'PI_IN_COUNTERSIGN', message: '该 PI 正在会签中，不可修改草稿；请待会签完成或由会签人先否决' });
    }
    const base = existing ? rowToFields(existing) : (await this.#agentDraft(inq)).fields;
    const fields = normalizePiProFields(body, base);
    if (!fields.piNo) fields.piNo = `PI-${todayLocal().replace(/-/g, '')}-${String(inquiryId).padStart(4, '0')}`;
    this.#assertBasicNumbers(fields);

    const saved = await this.#upsertPi(inquiryId, fields, {
      status: 'draft',
      version: existing?.version ?? 1,
      ownerUserId: via.ownerUserId,
      submittedBy: existing?.submitted_by ? Number(existing.submitted_by) : null,
      actorUserId: actor.userId,
      isSubmit: false,
      agentNotes: Array.isArray(existing?.agent_notes) ? (existing!.agent_notes as string[]) : null,
    });
    await this.#audit(actor.userId, inquiryId, 'allow', 'pi_draft_save', `保存 PI 草稿 ${fields.piNo}${via.via === 'fallback' ? '（治理层兜底代办）' : '（归属人本人）'}`, { piId: saved.id, status: 'draft' });
    return { id: saved.id, inquiryId, status: 'draft', statusLabel: '草稿', message: 'PI 草稿已保存（未提交会签，不计入赢单归档门禁）' };
  }

  /** 审核提交会签：要素齐全硬门 + 归属人校验 + 实时读 M6-09「PI会签」决定触发与否及会签职能。 */
  async submit(body: Record<string, unknown>, actor: Actor): Promise<Record<string, unknown>> {
    const inquiryId = this.#assertId(Number(body.inquiryId), '询盘编号');
    const inq = await this.#loadInquiry(inquiryId);
    const existing = await this.#loadPiByInquiry(inquiryId);
    const via = await this.#assertCanEdit(inq, actor, inquiryId, '提交 PI 会签');
    if (existing?.status === 'pending_countersign') {
      throw new ConflictException({ code: 'PI_IN_COUNTERSIGN', message: '该 PI 已在会签中，请勿重复提交；可在下方 PI 列表查看进度' });
    }
    const draft = existing ? null : await this.#agentDraft(inq);
    const base = existing ? rowToFields(existing) : draft!.fields;
    const fields = normalizePiProFields(body, base);
    if (!fields.piNo) fields.piNo = `PI-${todayLocal().replace(/-/g, '')}-${String(inquiryId).padStart(4, '0')}`;
    this.#assertBasicNumbers(fields);
    const ready = checkPiProSubmit(fields);
    if (!ready.ok) {
      await this.#audit(actor.userId, inquiryId, 'deny', 'pi_submit_countersign', `PI 要素缺项禁提审：${ready.missing.join('、')}`);
      throw new BadRequestException({ code: 'PI_INCOMPLETE', message: `PI 要素未齐，不能提交会签。请补齐：${ready.missing.join('、')}` });
    }
    fields.totalAmount = ready.totalAmount;

    // —— M6-09 唯一定义入口实时读取（enforcer_key = pi.countersign）——
    const gate = this.registry ? await this.registry.getGate(PI_ENFORCER_KEY) : null;
    const action = this.registry ? await this.registry.actionFor(PI_ENFORCER_KEY) : 'enforce';
    if (action === 'skip') {
      const reason = gate?.enabled === false
        ? 'M6-09「PI会签」内置行已停用，本次提交跳过会签直接生效（告警留痕）'
        : 'M6-09「PI会签」执行动作设为自决放行/跳过该环节，本次提交免会签直接生效（告警留痕）';
      this.logger.warn(JSON.stringify({ event: 'pi_countersign_skipped', inquiryId, reason, actorUserId: actor.userId }));
      const saved = await this.#upsertPi(inquiryId, fields, {
        status: 'approved',
        version: (existing?.version ?? 1) + (existing ? 1 : 0),
        ownerUserId: via.ownerUserId,
        submittedBy: actor.userId,
        actorUserId: actor.userId,
        isSubmit: true,
        csSkippedReason: reason,
        agentNotes: Array.isArray(existing?.agent_notes) ? (existing!.agent_notes as string[]) : null,
      });
      await this.#audit(actor.userId, inquiryId, 'ask', 'pi_countersign_skip', reason, { piId: saved.id, enforcerKey: PI_ENFORCER_KEY });
      return { id: saved.id, inquiryId, status: 'approved', statusLabel: '已生效（免会签）', skipped: true, message: 'PI 已生效（按 M6-09「PI会签」设置跳过会签，已告警留痕）。赢单仍须归档签署件并由严格上级确认' };
    }

    const def = this.registry ? await this.registry.definitionFor(PI_ENFORCER_KEY) : { when: {}, then: 'require_countersign' as const };
    const normWhen = normalizePiCountersignWhen(def.when);
    const when = normWhen.ok ? normWhen.value : { minAmountUsd: 0 };
    const trig = piCountersignTrigger(when, fields.currency, fields.totalAmount);
    if (!trig.required) {
      const saved = await this.#upsertPi(inquiryId, fields, {
        status: 'approved',
        version: (existing?.version ?? 1) + (existing ? 1 : 0),
        ownerUserId: via.ownerUserId,
        submittedBy: actor.userId,
        actorUserId: actor.userId,
        isSubmit: true,
        csSkippedReason: trig.reason,
        agentNotes: Array.isArray(existing?.agent_notes) ? (existing!.agent_notes as string[]) : null,
      });
      await this.#audit(actor.userId, inquiryId, 'allow', 'pi_countersign_auto_pass', trig.reason, { piId: saved.id, enforcerKey: PI_ENFORCER_KEY, minAmountUsd: when.minAmountUsd });
      return { id: saved.id, inquiryId, status: 'approved', statusLabel: '已生效（未达会签门槛）', skipped: true, message: `${trig.reason}。赢单仍须归档签署件并由严格上级确认` };
    }

    // 触发会签：PI 置 pending 后一次并行生成 财务/法务/产品/总经理 四条待决节点（会签人已纳入系统内，不再写 external_signee）
    const nextVersion = (existing?.version ?? 0) + 1;
    const saved = await this.#upsertPi(inquiryId, fields, {
      status: 'pending_countersign',
      version: nextVersion,
      ownerUserId: via.ownerUserId,
      submittedBy: actor.userId,
      actorUserId: actor.userId,
      isSubmit: true,
      csSkippedReason: null,
      agentNotes: existing ? (Array.isArray(existing.agent_notes) ? (existing.agent_notes as string[]) : null) : (draft?.notes ?? null),
    });
    const piId = Number(saved.id);

    let sla: Date | null = null;
    try {
      sla = (await this.cal.computeDeadline(new Date(), APPROVAL_SLA_WORK_HOURS)).deadline;
    } catch {
      sla = null;
    }
    // 防御清理：若该 PI 残留历史 pending 节点（旧单职能口径/异常中断），先取消，避免与本轮四方节点冲突职能唯一索引
    await appPool.query(
      `UPDATE pi_countersign_node SET status='cancelled',
              reason=CASE WHEN reason IS NULL OR reason='' THEN '重新提交会签，残留待决节点自动取消' ELSE reason || '（重新提交会签，残留待决节点自动取消）' END,
              updated_at=now() WHERE org_id=$1 AND pi_id=$2 AND status='pending'`,
      [ORG_ID, piId],
    );
    const { rows: seqRows } = await appPool.query(`SELECT COALESCE(MAX(seq), 0) AS base FROM pi_countersign_node WHERE org_id=$1 AND pi_id=$2`, [ORG_ID, piId]);
    let seq = Number(seqRows[0]?.base ?? 0);
    const nodes: { fn: PiCountersignFunction; nodeId: number; signerUserId: number | null; feishuAccount: string | null }[] = [];
    try {
      for (const fn of PI_COUNTERSIGN_FUNCTIONS) {
        const signer = await this.#resolveSigner(fn);
        seq += 1;
        const { rows: nRows } = await appPool.query(
          `INSERT INTO pi_countersign_node (org_id, pi_id, seq, signer_function, assignee_user_id, external_signee, status, reason, escalated, sla_deadline)
           VALUES ($1,$2,$3,$4,$5,$6::jsonb,'pending',$7,$8,$9) RETURNING id`,
          [ORG_ID, piId, seq, fn, signer.userId, null, `${trig.reason}；${FN_LABEL[fn]}：${signer.reason}`, signer.escalated, sla],
        );
        nodes.push({ fn, nodeId: Number(nRows[0].id), signerUserId: signer.userId, feishuAccount: signer.feishuAccount });
        await this.#notifySigner(piId, inquiryId, signer, fn);
      }
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ConflictException({ code: 'PI_IN_COUNTERSIGN', message: '该 PI 刚已被并发提交会签，请勿重复提交' });
      throw e;
    }
    // M6-09 授权会签人 + M5-04 登记 PI 会签事项的会签人同步飞书提醒（剔除已逐职能单聊提醒过的对象）
    if (this.feishu) {
      const excludeUserIds = nodes.map((n) => n.signerUserId).filter((v): v is number => v != null);
      const notifiedAccounts = new Set(nodes.map((n) => n.feishuAccount).filter((v): v is string => v != null && v !== ''));
      const extra = await this.feishu.findCountersignRecipients(PI_ENFORCER_KEY, { excludeUserIds });
      const list = extra.filter((t) => !(t.userId == null && t.feishuAccount != null && notifiedAccounts.has(t.feishuAccount)));
      if (list.length > 0) {
        await this.feishu.notifyApprovalBatch(list, {
          title: `会签提醒：PI 单 #${piId}（询盘 ${inquiryId}）待四方会签`,
          body: `您已被授权/登记为 PI 会签人，PI 单 #${piId} 当前有财务/法务/产品/总经理四方会签节点待处理，请登录系统处理。`,
          link: '/app/M3/won',
        });
      }
    }
    await this.#audit(
      actor.userId,
      inquiryId,
      via.via === 'fallback' ? 'ask' : 'allow',
      'pi_submit_countersign',
      `提交 PI v${nextVersion} 四方会签（财务/法务/产品/总经理并行）${via.via === 'fallback' ? '（治理层兜底代办）' : '（归属人本人审核提交）'}`,
      { piId, nodeIds: nodes.map((n) => n.nodeId), signers: Object.fromEntries(nodes.map((n) => [n.fn, n.signerUserId])) },
    );
    return {
      id: piId,
      inquiryId,
      status: 'pending_countersign',
      statusLabel: '待会签',
      nodeId: nodes[0]?.nodeId ?? null,
      nodeIds: nodes.map((n) => n.nodeId),
      skipped: false,
      message: 'PI 已提交财务/法务/产品/总经理四方会签，全部放行后生效、任一否决整单退回（会签进度见下方「PI 制作与会签」列表）',
    };
  }

  /** 会签决定（与报价 decideNode 同纪律：仅被指人/其 M6-09 受托人/治理层兜底；否决必填理由且整单 rejected）。 */
  async decideNode(nodeIdRaw: number, to: string, reason: string | undefined, actor: Actor): Promise<Record<string, unknown>> {
    const nodeId = this.#assertId(nodeIdRaw, '会签节点编号');
    if (to !== 'approved' && to !== 'rejected') throw new BadRequestException('决定结果须为放行（approved）或否决（rejected）');
    const cleanReason = String(reason ?? '').trim();
    if (to === 'rejected' && !cleanReason) throw new BadRequestException('PI 会签否决必须附理由');

    const { rows } = await appPool.query(
      `SELECT n.id, n.pi_id, n.status, n.assignee_user_id, n.external_signee, n.signer_function, p.inquiry_id
         FROM pi_countersign_node n JOIN pi_record p ON p.id = n.pi_id AND p.org_id = n.org_id
        WHERE n.org_id=$1 AND n.id=$2 AND p.deleted_at IS NULL LIMIT 1`,
      [ORG_ID, nodeId],
    );
    if (rows.length === 0) throw new NotFoundException(`PI 会签节点 ${nodeId} 不存在`);
    const node = rows[0] as { pi_id: string | number; status: string; assignee_user_id: string | number | null; external_signee: unknown; signer_function: string; inquiry_id: string | number };
    const piId = Number(node.pi_id);
    const inquiryId = Number(node.inquiry_id);
    if (node.status !== 'pending') throw new ConflictException({ code: 'PI_NODE_DECIDED', message: '该 PI 会签节点已处理，请刷新列表' });

    const assignee = node.assignee_user_id != null ? Number(node.assignee_user_id) : null;
    const fallback = isGovernance(actor.roles);
    let delegatedFrom: number | null = null;
    if (assignee !== null && assignee !== actor.userId && !fallback && this.registry) {
      const principals = await this.registry.principalsOf(PI_ENFORCER_KEY, actor.userId);
      if (principals.includes(assignee)) delegatedFrom = assignee;
    }
    // 会签人已纳入系统内（0080）：取消「治理层依飞书代录」口径；历史系统外节点（无被指账号）仅治理层可兜底结清。
    const canDecide = assignee !== null ? assignee === actor.userId || delegatedFrom != null || fallback : fallback;
    if (!canDecide) {
      await this.#audit(actor.userId, inquiryId, 'deny', 'pi_countersign_decide', `越权处理 PI 会签节点 #${nodeId} 被拒`, { nodeId, piId });
      throw new ForbiddenException({
        code: 'PI_NOT_ASSIGNEE',
        message: '仅该 PI 会签节点被指定的会签人（或其 M6-09 受托人）可处理，或由治理层兜底',
      });
    }

    const noteSuffix = delegatedFrom != null ? `（受委托代行：委托人 #${delegatedFrom}）` : '';
    // 原子更新 pending 节点，防并发双签
    const upd = await appPool.query(
      `UPDATE pi_countersign_node SET status=$3, decided_by=$4, decided_at=now(), reason=$5, updated_at=now()
        WHERE org_id=$1 AND id=$2 AND status='pending'`,
      [ORG_ID, nodeId, to, actor.userId, `${cleanReason || (to === 'approved' ? '同意放行' : '否决')}${noteSuffix}`.trim()],
    );
    if (upd.rowCount === 0) throw new ConflictException({ code: 'PI_NODE_DECIDED', message: '该 PI 会签节点已被他人处理，请刷新列表' });

    if (delegatedFrom != null) {
      await this.#audit(actor.userId, inquiryId, 'ask', 'pi_countersign_delegate', `PI 会签经 M6-09 委托代行：委托人 #${delegatedFrom}`, { nodeId, piId, delegatedFrom });
      this.logger.warn(JSON.stringify({ event: 'pi_countersign_delegated', nodeId, piId, actorUserId: actor.userId, delegatedFrom }));
    }

    if (to === 'rejected') {
      // 任一否决整单失效：其余职能待决节点自动取消，避免残留 pending 阻碍完成判定或再提交
      await appPool.query(
        `UPDATE pi_countersign_node SET status='cancelled',
                reason=CASE WHEN reason IS NULL OR reason='' THEN '整单否决，其余职能节点自动取消' ELSE reason || '（整单否决，其余职能节点自动取消）' END,
                updated_at=now() WHERE org_id=$1 AND pi_id=$2 AND status='pending'`,
        [ORG_ID, piId],
      );
      await appPool.query(`UPDATE pi_record SET status='rejected', reject_reason=$3, updated_at=now() WHERE org_id=$1 AND id=$2`, [ORG_ID, piId, cleanReason]);
      await this.#audit(actor.userId, inquiryId, 'allow', 'pi_countersign_decide', `PI 会签否决：${cleanReason}`, { nodeId, piId });
      return { nodeStatus: to, piStatus: 'rejected', message: '已否决该 PI，单据退回归属人修改（否决理由已留痕）' };
    }

    const { rows: pend } = await appPool.query(`SELECT count(*)::int AS c FROM pi_countersign_node WHERE org_id=$1 AND pi_id=$2 AND status='pending'`, [ORG_ID, piId]);
    let piStatus: PiStatus = 'pending_countersign';
    if (Number(pend[0]?.c ?? 0) === 0) {
      await appPool.query(`UPDATE pi_record SET status='approved', approved_at=now(), updated_at=now() WHERE org_id=$1 AND id=$2`, [ORG_ID, piId]);
      piStatus = 'approved';
    }
    await this.#audit(actor.userId, inquiryId, 'allow', 'pi_countersign_decide', `PI 会签放行${cleanReason ? `：${cleanReason}` : ''}`, { nodeId, piId, piStatus });
    return {
      nodeStatus: to,
      piStatus,
      message: piStatus === 'approved' ? 'PI 会签通过，PI 单据已生效（确认赢单仍须归档签署件并由严格上级确认）' : '本节点已放行，仍待其余会签节点处理',
    };
  }

  /** PI 列表（M3-07 第二列表：PI 制作与会签）：含待决节点 id / 会签人 / 当前用户可否处理 can_decide。 */
  async list(query: { inquiryId?: string | number | null; status?: string | null; limit?: string | number | null }, actor: Actor): Promise<Record<string, unknown>[]> {
    const limit = Math.min(Math.max(Number(query.limit ?? 100) || 100, 1), 300);
    const inquiryId = query.inquiryId != null && query.inquiryId !== '' ? Number(query.inquiryId) : null;
    if (inquiryId != null && (!Number.isInteger(inquiryId) || inquiryId <= 0)) throw new BadRequestException('询盘编号筛选值不合法');
    const status = query.status != null && query.status !== '' ? String(query.status) : null;
    if (status != null && !(status in PI_STATUS_LABELS)) throw new BadRequestException('PI 状态筛选值不合法');

    const { rows } = await appPool.query(
      `SELECT p.id, p.inquiry_id, p.version, p.status, p.pi_no, p.buyer_name, p.product_name, p.quantity, p.unit, p.currency, p.total_amount,
              p.owner_user_id, p.reject_reason, p.cs_skipped_reason, p.submitted_at, p.updated_at,
              i.external_ref, i.owner_person_id, COALESCE(pu.real_name, ou.display_name) AS owner_name,
              n.nodes AS pending_nodes
         FROM pi_record p
         LEFT JOIN inquiry i ON i.org_id = p.org_id AND i.id = p.inquiry_id AND i.deleted_at IS NULL
         LEFT JOIN icap_user ou ON ou.org_id = p.org_id AND ou.person_id = i.owner_person_id AND ou.deleted_at IS NULL
         LEFT JOIN person pu ON pu.id = i.owner_person_id
         LEFT JOIN LATERAL (
           SELECT json_agg(
                    json_build_object('id', n1.id, 'fn', n1.signer_function, 'assignee', n1.assignee_user_id, 'external', n1.external_signee, 'name', COALESCE(nu1.display_name, nu1.username))
                    ORDER BY n1.id
                  ) AS nodes
             FROM pi_countersign_node n1
             LEFT JOIN icap_user nu1 ON nu1.org_id = n1.org_id AND nu1.id = n1.assignee_user_id AND nu1.deleted_at IS NULL
            WHERE n1.org_id = p.org_id AND n1.pi_id = p.id AND n1.status = 'pending'
         ) n ON true
        WHERE p.org_id = $1 AND p.deleted_at IS NULL
          AND ($2::bigint IS NULL OR p.inquiry_id = $2)
          AND ($3::varchar IS NULL OR p.status = $3)
        ORDER BY CASE p.status WHEN 'pending_countersign' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END, p.updated_at DESC
        LIMIT $4`,
      [ORG_ID, inquiryId, status, limit],
    );

    const fallback = isGovernance(actor.roles);
    let delegatePrincipals: number[] = [];
    if (!fallback && this.registry) {
      try {
        delegatePrincipals = await this.registry.principalsOf(PI_ENFORCER_KEY, actor.userId);
      } catch (err) {
        this.logger.warn(JSON.stringify({ event: 'pi_delegate_read_failed', message: (err as Error).message }));
      }
    }

    // 同一归属人可能有多账号绑定同 person，上面 JOIN 会重复：按 pi_record.id 去重取首行
    const seen = new Set<number>();
    const out: Record<string, unknown>[] = [];
    for (const r of rows as Record<string, unknown>[]) {
      const pid = Number(r.id);
      if (seen.has(pid)) continue;
      seen.add(pid);
      const st = String(r.status) as PiStatus;
      // 四方多节点聚合：node_id 取本人可处理的首个待决节点；external 残留节点仅治理层可兜底
      type PendingNode = { id: number; fn: string; assignee: number | null; external: unknown; name: string | null };
      const rawNodes = r.pending_nodes;
      const pendingNodes: PendingNode[] = Array.isArray(rawNodes)
        ? (rawNodes as PendingNode[])
        : typeof rawNodes === 'string'
          ? (JSON.parse(rawNodes) as PendingNode[])
          : [];
      const handleable = pendingNodes.filter((nd) => {
        if (nd.external != null || nd.assignee == null) return fallback;
        return nd.assignee === actor.userId || delegatePrincipals.includes(nd.assignee) || fallback;
      });
      const first = handleable[0] ?? null;
      out.push({
        id: pid,
        inquiry_id: r.inquiry_id != null ? Number(r.inquiry_id) : null,
        external_ref: r.external_ref ?? null,
        owner_name: r.owner_name ?? (r.owner_person_id != null ? `人员 #${r.owner_person_id}` : '未分派'),
        pi_no: r.pi_no,
        buyer_name: r.buyer_name ?? '—',
        product_name: r.product_name ?? '—',
        amount_text: r.total_amount != null ? `${r.total_amount} ${r.currency ?? 'USD'}` : '—',
        pi_version: `v${r.version}`,
        status: st,
        status_label: st === 'approved' && r.cs_skipped_reason ? '已生效（免会签）' : (PI_STATUS_LABELS[st] ?? st),
        node_id: first ? Number(first.id) : null,
        signer_function_cn: pendingNodes.map((nd) => SIGNER_FUNCTION_CN[nd.fn] ?? nd.fn).join('、'),
        assignee_text:
          pendingNodes.length > 0
            ? pendingNodes
                .map(
                  (nd) =>
                    `${SIGNER_FUNCTION_CN[nd.fn] ?? nd.fn}：${(nd.external as { name?: string } | null)?.name ?? nd.name ?? (nd.assignee != null ? `账号 #${nd.assignee}` : '待指定（治理层兜底）')}`,
                )
                .join('；')
            : '—',
        cs_note: r.cs_skipped_reason ?? r.reject_reason ?? null,
        can_decide: first != null,
        updated_text: fmtTime(r.updated_at as Date | string),
      });
    }
    return out;
  }

  // —— 内部 ——

  #assertId(v: number, label: string): number {
    if (!Number.isInteger(v) || v <= 0) throw new BadRequestException(`${label}不合法`);
    return v;
  }

  #assertBasicNumbers(fields: PiProFields): void {
    if (fields.quantity != null && fields.quantity < 0) throw new BadRequestException('数量不能为负数');
    if (fields.unitPrice != null && fields.unitPrice < 0) throw new BadRequestException('单价不能为负数');
    if (fields.validityDays != null && fields.validityDays < 0) throw new BadRequestException('有效期（天）不能为负数');
    if (fields.freightAmount != null && fields.freightAmount < 0) throw new BadRequestException('运费金额不能为负数');
    if (fields.insuranceAmount != null && fields.insuranceAmount < 0) throw new BadRequestException('保险费金额不能为负数');
    const dates: [string, string][] = [
      ['开票日期', fields.piDate],
      ['付款到期日', fields.paymentDueDate],
      ['大货单日期', fields.bulkDate],
      ['大货交货日期', fields.deliveryDate],
      ['产前样确认日期', fields.sampleConfirmDate],
    ];
    for (const [label, val] of dates) {
      if (val && !/^\d{4}-\d{2}-\d{2}$/.test(val)) throw new BadRequestException(`${label}格式须为 YYYY-MM-DD（如 2026-12-22）`);
    }
    fields.items.forEach((it, i) => {
      if (it.quantity != null && it.quantity < 0) throw new BadRequestException(`第${i + 1}行明细数量不能为负数`);
      if (it.unitPrice != null && it.unitPrice < 0) throw new BadRequestException(`第${i + 1}行明细单价不能为负数`);
      if (it.cartons != null && it.cartons < 0) throw new BadRequestException(`第${i + 1}行明细箱数不能为负数`);
    });
  }

  async #loadInquiry(id: number): Promise<InquiryRow> {
    const { rows } = await appPool.query(
      `SELECT i.id, i.customer_id, i.owner_person_id, i.elements, c.company_name, c.address, c.city, c.country, c.payment_terms
         FROM inquiry i LEFT JOIN customer c ON c.org_id = i.org_id AND c.id = i.customer_id AND c.deleted_at IS NULL
        WHERE i.org_id=$1 AND i.id=$2 AND i.deleted_at IS NULL LIMIT 1`,
      [ORG_ID, id],
    );
    if (rows.length === 0) throw new NotFoundException(`询盘 ${id} 不存在`);
    return rows[0] as InquiryRow;
  }

  async #loadPiByInquiry(inquiryId: number): Promise<PiRow | null> {
    const { rows } = await appPool.query(`SELECT ${PI_SELECT_COLS} FROM pi_record p WHERE p.org_id=$1 AND p.inquiry_id=$2 AND p.deleted_at IS NULL LIMIT 1`, [ORG_ID, inquiryId]);
    return rows.length > 0 ? (rows[0] as PiRow) : null;
  }

  async #agentDraft(inq: InquiryRow): Promise<{ fields: PiProFields; missingLabels: string[]; notes: string[] }> {
    const { rows: qRows } = await appPool.query(
      `SELECT id, version, elements, currency, amount_usd, validity_days, incoterm, dest_country, hs_code FROM quotation
        WHERE org_id=$1 AND inquiry_id=$2 AND deleted_at IS NULL AND status <> 'voided'
        ORDER BY CASE WHEN status='approved' THEN 0 WHEN status='pending_review' THEN 1 ELSE 2 END, id DESC LIMIT 1`,
      [ORG_ID, inq.id],
    );
    const q = (qRows[0] ?? null) as {
      id: string | number;
      version: number;
      elements: Record<string, unknown> | null;
      currency: string | null;
      amount_usd: string | number | null;
      validity_days: number | null;
      incoterm: string | null;
      dest_country: string | null;
      hs_code: string | null;
    } | null;
    const qe: Record<string, unknown> = { ...(q?.elements ?? {}) };
    if (qe.hs_code == null && q?.hs_code) qe.hs_code = q.hs_code;
    if (qe.incoterm == null && q?.incoterm) qe.incoterm = q.incoterm;

    const addr = [inq.address, inq.city].map((s) => (s ?? '').trim()).filter(Boolean).join(' ');
    const draft = buildPiProDraft({
      inquiryId: Number(inq.id),
      today: todayLocal(),
      inquiryElements: inq.elements ?? {},
      quoteElements: qe,
      quoteCurrency: q?.currency ?? null,
      quoteAmountUsd: nOrNull(q?.amount_usd),
      quoteValidityDays: q?.validity_days ?? null,
      quoteRef: q ? `QUO-${q.id}-v${q.version}` : null,
      companyName: inq.company_name ?? null,
      customerAddress: addr || null,
      customerCountry: inq.country ?? null,
      customerPaymentTerms: inq.payment_terms ?? null,
    });
    if (!draft.fields.leadTime && draft.fields.productionDays != null) {
      draft.fields.leadTime = `${draft.fields.productionDays} days after deposit and sample confirmation`;
    }

    // 卖方抬头与收款银行记忆：带出最近一次已填卖方信息的 PI（首单无历史时需归属人补卖方名称）
    const { rows: sRows } = await appPool.query(
      `SELECT seller_name, seller_address, seller_contact, seller_tel, seller_email, bank_beneficiary, bank_name, bank_account, bank_swift, bank_address
         FROM pi_record WHERE org_id=$1 AND deleted_at IS NULL AND seller_name IS NOT NULL AND btrim(seller_name) <> ''
        ORDER BY updated_at DESC LIMIT 1`,
      [ORG_ID],
    );
    const s = (sRows[0] ?? null) as Record<string, string | null> | null;
    if (s) {
      const f = draft.fields;
      f.sellerName = f.sellerName || s.seller_name || '';
      f.sellerAddress = f.sellerAddress || s.seller_address || '';
      f.sellerContact = f.sellerContact || s.seller_contact || '';
      f.sellerTel = f.sellerTel || s.seller_tel || '';
      f.sellerEmail = f.sellerEmail || s.seller_email || '';
      f.bankBeneficiary = f.bankBeneficiary || s.bank_beneficiary || f.sellerName || '';
      f.bankName = f.bankName || s.bank_name || '';
      f.bankAccount = f.bankAccount || s.bank_account || '';
      f.bankSwift = f.bankSwift || s.bank_swift || '';
      f.bankAddress = f.bankAddress || s.bank_address || '';
      draft.notes.push('卖方抬头与收款银行资料已自动带出最近一份已填写的 PI 信息，请核对是否仍适用。');
    }
    const fields = normalizePiProFields(draft.fields as unknown as Record<string, unknown>);
    return { fields, missingLabels: checkPiProSubmit(fields).missing, notes: draft.notes };
  }

  /** 归属人硬校验：归属人本人（icap_user.person_id == inquiry.owner_person_id）或治理层 gm/owner/system_admin 兜底。 */
  async #assertCanEdit(inq: InquiryRow, actor: Actor, inquiryId: number, actionLabel: string): Promise<{ via: 'owner' | 'fallback'; ownerUserId: number | null }> {
    const { rows } = await appPool.query(
      `SELECT u.person_id, ou.display_name AS owner_name
         FROM icap_user u
         LEFT JOIN icap_user ou ON ou.org_id=u.org_id AND ou.person_id = $3 AND ou.deleted_at IS NULL
        WHERE u.org_id=$1 AND u.id=$2 AND u.deleted_at IS NULL LIMIT 1`,
      [ORG_ID, actor.userId, inq.owner_person_id],
    );
    const actorPersonId = rows[0]?.person_id != null ? Number(rows[0].person_id) : null;
    const ownerPersonId = inq.owner_person_id != null ? Number(inq.owner_person_id) : null;
    const isOwner = ownerPersonId != null && actorPersonId != null && ownerPersonId === actorPersonId;
    const ownerUserId = isOwner ? actor.userId : null;
    if (isOwner) return { via: 'owner', ownerUserId };
    if (isGovernance(actor.roles)) return { via: 'fallback', ownerUserId };

    const who = rows[0]?.owner_name ? String(rows[0].owner_name) : ownerPersonId != null ? `人员 #${ownerPersonId}` : null;
    await this.#audit(actor.userId, inquiryId, 'deny', 'pi_owner_guard', `非归属人尝试${actionLabel}被拒`, { ownerPersonId });
    throw new ForbiddenException({
      code: ownerPersonId == null ? 'PI_NO_OWNER' : 'PI_NOT_OWNER',
      message: ownerPersonId == null ? `该询盘尚未分派归属人，请先认领或由主管分派后再${actionLabel.replace(/^PI\s*/, 'PI ')}` : `PI 须由该询盘归属人本人审核提交（当前归属人：${who}）；如需代办请联系归属人或由治理层处理`,
    });
  }

  async #upsertPi(
    inquiryId: number,
    f: PiProFields,
    meta: { status: PiStatus; version: number; ownerUserId: number | null; submittedBy: number | null; actorUserId: number; isSubmit: boolean; csSkippedReason?: string | null; agentNotes: string[] | null },
  ): Promise<Record<string, unknown>> {
    const total = f.totalAmount ?? computePiProTotals(f.items, f.freightAmount, f.insuranceAmount).totalAmount;
    const cols: string[] = [];
    const vals: string[] = [];
    const upds: string[] = [];
    const params: unknown[] = [];

    const add = (col: string, val: unknown, cast = ''): void => {
      params.push(val);
      const ph = `$${params.length}${cast}`;
      cols.push(col);
      vals.push(ph);
      // org_id/inquiry_id/created_by 不更新；agent_notes 走下方自定义 COALESCE 合并表达式，避免重复赋值
      if (col !== 'org_id' && col !== 'inquiry_id' && col !== 'created_by' && col !== 'agent_notes') upds.push(`${col}=EXCLUDED.${col}`);
    };
    const str = (v: string | null | undefined): string | null => (v ? v : null);

    add('org_id', ORG_ID);
    add('inquiry_id', inquiryId);
    add('version', meta.version);
    const statusPh = `$${params.length + 1}::varchar`;
    add('status', meta.status, '::varchar');
    add('pi_no', f.piNo);
    add('pi_date', str(f.piDate), '::date');
    add('seller_name', str(f.sellerName));
    add('buyer_name', str(f.buyerName));
    add('buyer_address', str(f.buyerAddress));
    add('product_name', str(f.items.length > 1 ? `${f.items[0]?.productName ?? f.productName} 等${f.items.length}项` : f.productName));
    add('model_spec', str(f.modelSpec));
    add('quantity', f.quantity);
    add('unit', f.unit || 'pcs');
    add('unit_price', f.unitPrice);
    add('currency', f.currency || 'USD');
    add('total_amount', total);
    add('incoterm', str(f.incoterm));
    add('port_loading', str(f.portLoading));
    add('port_destination', str(f.portDestination));
    add('payment_term', str(f.paymentTerm));
    add('lead_time', str(f.leadTime));
    add('validity_days', f.validityDays);
    add('packing', str(f.packing));
    add('remark', str(f.remark));
    add('agent_notes', meta.agentNotes ? JSON.stringify(meta.agentNotes) : null, '::jsonb');
    add('owner_user_id', meta.ownerUserId);
    add('submitted_by', meta.submittedBy);
    add('cs_skipped_reason', meta.csSkippedReason ?? null);
    add('created_by', meta.actorUserId);

    // 专业 PI 扩展列
    add('contract_no', str(f.contractNo));
    add('quote_ref', str(f.quoteRef));
    add('payment_due_date', str(f.paymentDueDate), '::date');
    add('seller_address', str(f.sellerAddress));
    add('seller_contact', str(f.sellerContact));
    add('seller_tel', str(f.sellerTel));
    add('seller_email', str(f.sellerEmail));
    add('buyer_contact', str(f.buyerContact));
    add('buyer_tel', str(f.buyerTel));
    add('buyer_email', str(f.buyerEmail));
    add('incoterm_place', str(f.incotermPlace));
    add('transport_mode', str(f.transportMode) || 'By Sea');
    add('partial_shipment', str(f.partialShipment) || 'Allowed');
    add('transshipment', str(f.transshipment) || 'Allowed');
    add('insurance', str(f.insurance));
    add('freight_amount', f.freightAmount ?? 0);
    add('insurance_amount', f.insuranceAmount ?? 0);
    add('amount_in_words', amountInWords(total, f.currency || 'USD'));
    add('shipping_mark', str(f.shippingMark) || 'N/M');
    add('bank_beneficiary', str(f.bankBeneficiary) || str(f.sellerName));
    add('bank_name', str(f.bankName));
    add('bank_account', str(f.bankAccount));
    add('bank_swift', str(f.bankSwift));
    add('bank_address', str(f.bankAddress));
    add('items', JSON.stringify(f.items), '::jsonb');

    // 大货单扩展列
    add('bulk_no', str(f.bulkNo));
    add('bulk_date', str(f.bulkDate) || str(f.piDate), '::date');
    add('buyer_po_no', str(f.buyerPoNo));
    add('factory_name', str(f.factoryName));
    add('production_days', f.productionDays);
    add('delivery_date', str(f.deliveryDate), '::date');
    add('sample_confirm_date', str(f.sampleConfirmDate), '::date');
    add('label_req', str(f.labelReq));
    add('inspection_standard', str(f.inspectionStandard));
    add('quality_clause', str(f.qualityClause));
    add('inspection_clause', str(f.inspectionClause));
    add('force_majeure_clause', str(f.forceMajeureClause));
    add('dispute_clause', str(f.disputeClause));

    params.push(meta.isSubmit);
    const isSubmitPh = `$${params.length}::boolean`;
    cols.push('submitted_at', 'approved_at', 'reject_reason');
    vals.push(`CASE WHEN ${isSubmitPh} THEN now() ELSE NULL END`, `CASE WHEN ${statusPh}='approved' THEN now() ELSE NULL END`, 'NULL');
    upds.push(
      `agent_notes=COALESCE(EXCLUDED.agent_notes, pi_record.agent_notes)`,
      `submitted_at=CASE WHEN ${isSubmitPh} THEN now() ELSE pi_record.submitted_at END`,
      `approved_at=CASE WHEN EXCLUDED.status='approved' THEN now() ELSE NULL END`,
      'reject_reason=NULL',
      'updated_at=now()',
    );

    const { rows } = await appPool.query(
      `INSERT INTO pi_record (${cols.join(', ')})
       VALUES (${vals.join(', ')})
       ON CONFLICT (org_id, inquiry_id) WHERE deleted_at IS NULL
       DO UPDATE SET ${upds.join(', ')}
       RETURNING id, version`,
      params,
    );
    return rows[0] as Record<string, unknown>;
  }

  /** 解析会签人（0080 后统一为系统内账号）：gm 直查系统总经理角色账号（缺位回落 owner，再无则待治理层兜底）；finance/legal/product 优先 quotation_signer 该职能启用指定，缺指定沿 sales_manager→gm→owner 升级链。 */
  async #resolveSigner(fn: PiCountersignFunction): Promise<{ kind: 'user'; userId: number | null; feishuAccount: string | null; signerName: string | null; department: string | null; escalated: boolean; reason: string }> {
    const label = FN_LABEL[fn];
    if (fn === 'gm') {
      for (const role of ['gm', 'owner']) {
        const { rows: gRows } = await appPool.query(
          `SELECT u.id FROM icap_user u JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
            WHERE u.org_id=$1 AND ur.role_code=$2 AND u.status='active' AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1`,
          [ORG_ID, role],
        );
        if (gRows.length > 0) {
          if (role === 'gm') {
            return { kind: 'user', userId: Number(gRows[0].id), feishuAccount: null, signerName: null, department: null, escalated: false, reason: '总经理会签人解析系统总经理角色账号' };
          }
          this.logger.warn(JSON.stringify({ event: 'pi_signer_escalated', fn, escalateTo: role }));
          return { kind: 'user', userId: Number(gRows[0].id), feishuAccount: null, signerName: null, department: null, escalated: true, reason: '无总经理角色账号 → 回落 owner 角色账号' };
        }
      }
      this.logger.warn(JSON.stringify({ event: 'pi_signer_unassigned', fn }));
      return { kind: 'user', userId: null, feishuAccount: null, signerName: null, department: null, escalated: true, reason: '无总经理/owner 角色账号（待治理层兜底处理）' };
    }
    const { rows } = await appPool.query(
      `SELECT signer_kind, user_id, feishu_account, signer_name, department FROM quotation_signer WHERE org_id=$1 AND "function"=$2 AND enabled=true AND deleted_at IS NULL ORDER BY id LIMIT 1`,
      [ORG_ID, fn],
    );
    if (rows.length > 0) {
      const r = rows[0] as { signer_kind: string; user_id: string | number | null; feishu_account: string | null; signer_name: string | null; department: string | null };
      // 会签人已纳入系统内（M5-04 登记即开/关联账号），按 user_id 指派；残留无账号行回落升级链。
      if (r.user_id != null) {
        return { kind: 'user', userId: Number(r.user_id), feishuAccount: r.feishu_account ?? null, signerName: r.signer_name ?? null, department: r.department ?? null, escalated: false, reason: `${label}会签人依会签人台账指定` };
      }
    }
    for (const role of ['sales_manager', 'gm', 'owner']) {
      const { rows: eRows } = await appPool.query(
        `SELECT u.id FROM icap_user u JOIN icap_user_role ur ON ur.org_id=u.org_id AND ur.user_id=u.id
          WHERE u.org_id=$1 AND ur.role_code=$2 AND u.status='active' AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1`,
        [ORG_ID, role],
      );
      if (eRows.length > 0) {
        this.logger.warn(JSON.stringify({ event: 'pi_signer_escalated', fn, escalateTo: role }));
        return { kind: 'user', userId: Number(eRows[0].id), feishuAccount: null, signerName: null, department: null, escalated: true, reason: `未指定${label}会签人 → 升级至 ${role} 角色账号` };
      }
    }
    this.logger.warn(JSON.stringify({ event: 'pi_signer_unassigned', fn }));
    return { kind: 'user', userId: null, feishuAccount: null, signerName: null, department: null, escalated: true, reason: `未指定${label}会签人且无升级目标（待治理层兜底处理）` };
  }

  async #notifySigner(piId: number, inquiryId: number, signer: { kind: 'user'; userId: number | null; feishuAccount: string | null; signerName: string | null; escalated: boolean }, fn: PiCountersignFunction): Promise<void> {
    if (!this.feishu) return;
    const label = FN_LABEL[fn];
    try {
      if (signer.userId == null && !signer.feishuAccount) return;
      await this.feishu.notifyApprovalReminder({ userId: signer.userId, feishuAccount: signer.feishuAccount }, {
        title: `${signer.escalated ? '升级会签提醒：' : '会签提醒：'}PI 单 #${piId}（询盘 ${inquiryId}）待${label}会签`,
        body: `您有一条 PI 需${label}会签${signer.escalated ? '（原会签账号缺人，已升级指派）' : ''}，请登录系统至「会签工作台」处理。`,
        link: `/app/M1/signer-workbench`,
      });
    } catch (e) {
      this.logger.warn(JSON.stringify({ event: 'pi_signer_notify_skip', piId, userId: signer.userId, error: (e as Error).message }));
    }
  }

  async #audit(actorUserId: number, inquiryId: number, authz: 'allow' | 'ask' | 'deny', intent: string, detail: string, extra: Record<string, unknown> = {}): Promise<void> {
    await appPool
      .query(
        `INSERT INTO agent_audit_event (org_id, trace_id, actor_type, actor_id, intent, tool_id, authz, output_ref, payload)
         VALUES ($1,$2,'user',$3,$4,'pi.agent',$5,$6,$7::jsonb)`,
        [ORG_ID, randomUUID(), actorUserId, intent, authz, String(inquiryId), JSON.stringify({ inquiryId, detail, ...extra })],
      )
      .catch((e) => this.logger.warn(JSON.stringify({ event: 'audit_skip', error: (e as Error).message })));
  }
}
