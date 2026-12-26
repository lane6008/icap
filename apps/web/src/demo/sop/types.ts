// SOP 全量演示（Mock）数据结构：字段命名尽量贴近未来真实 DTO，便于后续替换数据源。

export type Archetype = 'retailer' | 'brand' | 'trader' | 'filler';
export type CaseId = 'CASE-A' | 'CASE-B' | 'CASE-C';

export interface FactSheet {
  companyName: string;
  foundedYear: number;
  factoryAreaSqm: number;
  monthlyCapacityPieces: number;
  standardMoqPieces: number;
  stockMoqPieces: number;
  sampleLeadDays: number;
  bulkLeadDays: number;
  certs: string;
  contactPerson: string;
  contactEmail: string;
  contactPhone: string;
}

export interface TemplateItem {
  id: string;
  category: keyof typeof import('./labels.js').TEMPLATE_CATEGORY_LABELS | string;
  sceneLabel: string;
  title: string;
  bodyTemplate: string;
  evidence: 'verified' | 'pending' | 'unverified';
  verifierRoleLabel: string;
  refKey?: string;
}

export interface OpenQuestion {
  id: string;
  text: string;
  resolved: boolean;
  inFirstReply: boolean;
}

export interface DiligenceState {
  archetype: Archetype;
  lampLabel: string;
  openQuestions: OpenQuestion[];
  customs: { shipments12m: number; supplierCount: number; avgQtyPieces: number; topOrigin: string; note: string };
  restrictedNonRedline: boolean;
  releasedNonRedline?: boolean;
}

export interface ProfileData {
  usage: string;
  targetMarket: string;
  annualVolume: string;
  painPoint: string;
  designReady: boolean;
  targetPrice: string;
  packagingReq: string;
  deliveryExpectation: string;
  confirmed: boolean;
}

export interface PlaybookLog {
  stepIndex: number;
  dayOffset: number;
  actionLabel: string;
}

export interface DemoCase {
  id: CaseId;
  title: string;
  customerName: string;
  country: string;
  channelLabel: string;
  product: string;
  qty: number;
  moq: number;
  level: 'A' | 'B' | 'C';
  levelScore: number;
  stageLabel: string;
  firstResponseSent: boolean;
  slaActive: boolean;
  linkEstablished: boolean;
  linkDayOffset: number | null;
  profile: ProfileData;
  playbookStep: number;
  playbookPaused: boolean;
  pauseReason: string;
  playbookLogs: PlaybookLog[];
  moqAccepted: boolean;
  lastActiveDayOffset: number;
}

export interface DraftDemo {
  id: string;
  caseId: CaseId;
  kindLabel: string;
  sceneLabel: string;
  subject: string;
  body: string;
  tier: 'info' | 'commit';
  status: 'draft' | 'pending' | 'approved' | 'sent' | 'rejected';
  templateId?: string;
  evidenceNote: string;
  reviewerLabel?: string;
}

export interface TierInput {
  qty: number;
  unitPrice: number;
}

export interface QuotationDemo {
  caseId: CaseId;
  nature: 'formal' | 'indicative';
  baseUnitCost: number;
  moldFeeUsd: number;
  freightTotalUsd: number;
  tiers: TierInput[];
  selectedTierIndex: number;
  discountRate: number; // 0~1 小数
  amountUsd: number;
  paymentRiskLabel: string;
  paymentTerm: string;
  incoterm: string;
  fxDeviationPct: number;
  validityDays: number;
  concessions: string[];
  concessionNote: string;
  negotiationRound: number;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  valueArgumentDraft: string;
  extraApplications: { kind: 'quote_extend' | 'price_term'; summary: string; statusLabel: string }[];
}

export interface SamplePolicyRule {
  kind: 'stock' | 'custom' | 'pre';
  feePolicy: string;
  defaultFeeUsd: number;
  freightDefault: 'customer' | 'supplier';
  offsetText: string;
}

export interface SampleDemo {
  id: string;
  caseId: CaseId;
  kind: 'stock' | 'custom' | 'pre';
  sampleValueUsd: number;
  feeChargedUsd: number;
  freightUsd: number;
  freightPayer: 'customer' | 'supplier';
  freightAccount: string;
  offsetText: string;
  status: 'draft' | 'pending_fee' | 'ready_to_ship' | 'shipped' | 'in_transit' | 'signed';
  carrier: string;
  trackingNo: string;
  timeline: { dayOffset: number; text: string }[];
  signedDayOffset: number | null;
  feedbackPlan: { label: string; dueIso: string; done: boolean }[];
  feedbackResult: 'none' | 'positive' | 'neutral' | 'failed';
  presampleConfirmed: boolean;
  failReturnApproved: boolean;
}

export interface PiDemo {
  caseId: CaseId;
  number: string;
  checklist: Record<string, boolean>;
  status: 'draft' | 'pending' | 'approved' | 'rejected';
  sentDayOffset: number | null;
  validityDays: number;
  remindCount: number;
  signedDocUploaded: boolean;
  wonConfirmed: boolean;
  wonDayOffset: number | null;
  paymentTerm: string;
  creditLimitUsd: number;
  erp: { depositReceived: boolean; balanceReceived: boolean; production: string; shipment: string };
}

export interface LostRecord {
  lost: boolean;
  scene: string;
  subcode: string;
  mainReason: string;
  wakeTier: 'revive' | 'passive' | null;
  revived: boolean;
  newFunnelCardLabel: string;
}

export interface DemoTask {
  id: string;
  type: string;
  title: string;
  caseId: CaseId;
  dueIso: string;
  status: 'open' | 'done';
  detail: string;
  refId?: string;
}

export interface ApprovalNode {
  key: string;
  roleKey: string;
  roleLabel: string;
  signerName: string;
  status: 'pending' | 'approved' | 'rejected';
  opinion: string;
}

export interface ApprovalItemDemo {
  id: string;
  kind: string;
  title: string;
  caseLabel: string;
  submitterKey: string;
  submitterName: string;
  summary: string;
  concessionSummary: string;
  status: 'pending' | 'approved' | 'rejected';
  dayOffset: number;
  nodes: ApprovalNode[];
  refId?: string;
  metaValue?: number;
}

export interface ApprovalParamsDemo {
  sampleFeeApproveOverUsd: number;
  customSampleApproveOverUsd: number;
  sampleFailReviewAll: boolean;
  creditFreeDays: number;
  quoteExtendFreeDays: number;
  fxDeviationThresholdPct: number;
  concessionHardBlock: boolean;
}

export interface RhythmParamsDemo {
  stepGapsWorkdays: number[];
  s5SecondWorkdays: number;
  s5ThirdWorkdays: number;
}

export interface ComplianceLog {
  id: string;
  ruleLabel: string;
  hitText: string;
  actionLabel: string;
  suggestion: string;
}

export interface SopDemoData {
  demoDayOffset: number;
  factSheet: FactSheet;
  templates: TemplateItem[];
  cases: Record<CaseId, DemoCase>;
  diligence: Record<CaseId, DiligenceState>;
  drafts: DraftDemo[];
  quotations: Record<CaseId, QuotationDemo>;
  samplePolicies: SamplePolicyRule[];
  samples: SampleDemo[];
  pi: Record<CaseId, PiDemo>;
  lost: Record<CaseId, LostRecord>;
  tasks: DemoTask[];
  approvals: ApprovalItemDemo[];
  approvalParams: ApprovalParamsDemo;
  rhythm: RhythmParamsDemo;
  complianceLogs: ComplianceLog[];
  manualQaScores: Record<string, { professionalism: number; empathy: number; drive: number; compliance: number }>;
  activeApproverKey: string;
}
