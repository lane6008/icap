import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Col, Form, Input, InputNumber, Progress, Row, Segmented, Select, Space, Steps, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import { DRAFT_STATUS_LABELS, DRAFT_TIER_LABELS, LEAD_LEVEL_LABELS, labelOf } from '../labels.js';
import { COMPLIANCE_TESTS, PROFILE_FIELDS_LABELS, composeAutoReceipt, composeFirstReply, composeMoqAlternatives, composePlaybookDraft, evaluateRequirementReadiness, runAutoQa, scanCompliance } from '../rules.js';
import type { FirstReplyResult } from '../rules.js';
import { FIRST_REPLY_SCENES, PLAYBOOK_STEPS } from '../fixtures.js';
import { useSopDemoStore } from '../store.js';
import type { CaseId, DraftDemo, ProfileData } from '../types.js';
import { CasePicker } from '../components/CasePicker.js';
import { DemoModal, DemoShell, DraftBodyBox, ModalFormFooter } from '../components/Common.js';
import { OpenApprovalCenterButton } from '../components/ApprovalCenter.js';

const RECEIPT_KEYS = ['night', 'weekend', 'holiday', 'exhibition'];

export function FollowupDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const [caseId, setCaseId] = useState<CaseId>('CASE-A');
  const [sceneLabel, setSceneLabel] = useState<string>(FIRST_REPLY_SCENES[1] ?? FIRST_REPLY_SCENES[0]!);
  const [firstPreview, setFirstPreview] = useState<FirstReplyResult | null>(null);
  const [receiptKey, setReceiptKey] = useState('night');
  const [profileOpen, setProfileOpen] = useState(false);
  const [pbPreview, setPbPreview] = useState<{ stepIndex: number; subject: string; body: string; tier: 'info' | 'commit'; evidenceNote: string; templateId?: string } | null>(null);
  const [viewDraft, setViewDraft] = useState<DraftDemo | null>(null);
  const [draftScope, setDraftScope] = useState<'case' | 'all'>('case');
  const [qaOpen, setQaOpen] = useState(false);
  const [compOpen, setCompOpen] = useState(false);
  const [compText, setCompText] = useState('');
  const [compResult, setCompResult] = useState<{ blocked: boolean; ruleLabel: string; reason: string; suggestion: string } | null>(null);

  const cases = useSopDemoStore((s) => s.cases);
  const diligence = useSopDemoStore((s) => s.diligence);
  const facts = useSopDemoStore((s) => s.factSheet);
  const templates = useSopDemoStore((s) => s.templates);
  const drafts = useSopDemoStore((s) => s.drafts);
  const quotations = useSopDemoStore((s) => s.quotations);
  const samples = useSopDemoStore((s) => s.samples);
  const tasks = useSopDemoStore((s) => s.tasks);
  const rhythm = useSopDemoStore((s) => s.rhythm);
  const demoDayOffset = useSopDemoStore((s) => s.demoDayOffset);
  const complianceLogs = useSopDemoStore((s) => s.complianceLogs);
  const manualQaScores = useSopDemoStore((s) => s.manualQaScores);

  const saveDraft = useSopDemoStore((s) => s.saveDraft);
  const submitDraftReview = useSopDemoStore((s) => s.submitDraftReview);
  const decideDraft = useSopDemoStore((s) => s.decideDraft);
  const sendDraftDemo = useSopDemoStore((s) => s.sendDraftDemo);
  const sendAutoReceiptDemo = useSopDemoStore((s) => s.sendAutoReceiptDemo);
  const simulateCustomerReply = useSopDemoStore((s) => s.simulateCustomerReply);
  const saveProfile = useSopDemoStore((s) => s.saveProfile);
  const sendPlaybookStepDemo = useSopDemoStore((s) => s.sendPlaybookStepDemo);
  const resumePlaybook = useSopDemoStore((s) => s.resumePlaybook);
  const sendMoqAlternativeDemo = useSopDemoStore((s) => s.sendMoqAlternativeDemo);
  const acceptMoqAlternativeDemo = useSopDemoStore((s) => s.acceptMoqAlternativeDemo);
  const saveManualQa = useSopDemoStore((s) => s.saveManualQa);
  const runComplianceDemo = useSopDemoStore((s) => s.runComplianceDemo);

  const [profileForm] = Form.useForm<ProfileData>();
  const [qaForm] = Form.useForm<{ professionalism: number; empathy: number; drive: number; compliance: number }>();

  const c = cases[caseId];
  const dil = diligence[caseId];
  const readiness = evaluateRequirementReadiness(c.profile);
  const receiptPreview = composeAutoReceipt(receiptKey, facts);
  const caseB = cases['CASE-B'];
  const moqOptions = composeMoqAlternatives(caseB, facts);
  const qaItems = runAutoQa({
    caseItem: c,
    diligence: dil,
    drafts,
    quote: quotations[caseId],
    sample: samples.find((s) => s.caseId === caseId),
    currentDayOffset: demoDayOffset,
  });
  const qaPassCount = qaItems.filter((i) => i.passed).length;
  const manual = manualQaScores[caseId];
  const scopeDrafts = drafts.filter((d) => draftScope === 'all' || d.caseId === caseId);
  const openPbTasks = tasks.filter((t) => t.caseId === caseId && t.type === 'followup' && t.status === 'open');

  const persistFirstReply = (submitReview: boolean): void => {
    if (!firstPreview) return;
    const id = `DR-FR-${Date.now().toString(36)}`;
    saveDraft({
      id,
      caseId,
      kindLabel: '首响',
      sceneLabel,
      subject: firstPreview.subject,
      body: firstPreview.body,
      tier: firstPreview.tier,
      status: 'draft',
      templateId: firstPreview.templateId,
      evidenceNote: firstPreview.evidenceNote,
    });
    if (submitReview) submitDraftReview(id);
    message.success(submitReview ? '首回草稿已保存并提交主管审定（见「草稿审定队列」页签）' : '首回草稿已存入本地草稿箱');
  };

  const showRes = (res: { ok: boolean; message: string }): void => {
    if (res.ok) message.success(res.message);
    else message.warning(res.message);
  };

  const s5DoneCount = [c.firstResponseSent, c.linkEstablished, c.profile.confirmed].filter(Boolean).length;

  return (
    <DemoShell
      title="SOP 演示：首回公式、非正式回执、十连环、画像与质检合规"
      subtitle="对应表2 第4、5、6、7、21、22项（WP-04/05/06/07/21/22）。上方为正式跟进工作台，下方为可完整点击的 SOP 演示区"
      readOnly={readOnly}
      extra={<OpenApprovalCenterButton readOnly={readOnly} />}
    >
      <CasePicker value={caseId} onChange={(v) => { setCaseId(v); setFirstPreview(null); }} />

      <Tabs
        items={[
          {
            key: 'first',
            label: '首回公式与自动回执',
            children: (
              <Row gutter={[12, 12]}>
                <Col xs={24} lg={14}>
                  <Card size="small" title="首回万能公式工坊（正面响应 + 公司亮点 + 一个精准问题 + 联系方式）">
                    <Space direction="vertical" style={{ width: '100%' }} size={10}>
                      <Space wrap>
                        <span>首回场景（19 选 1）：</span>
                        <Select
                          style={{ width: 280 }}
                          value={sceneLabel}
                          options={FIRST_REPLY_SCENES.map((s) => ({ value: s, label: s }))}
                          onChange={setSceneLabel}
                        />
                        {!readOnly ? (
                          <Button type="primary" onClick={() => setFirstPreview(composeFirstReply({ caseItem: c, facts, sceneLabel, diligence: dil, templates }))}>
                            生成首回草稿
                          </Button>
                        ) : null}
                      </Space>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        提问会优先取背调页「首回提问」勾选项（当前勾选 {dil.openQuestions.filter((q) => q.inFirstReply).length} 个）；若知识库中首回模板被驳回为待验证，生成器自动降级为普通信息类。
                      </Typography.Text>
                      {firstPreview ? (
                        <>
                          <DraftBodyBox
                            draft={firstPreview}
                            extraTags={
                              <>
                                <Tag color={firstPreview.checks.positive ? 'green' : 'orange'}>正面响应{firstPreview.checks.positive ? '✓' : '缺'}</Tag>
                                <Tag color={firstPreview.checks.intro ? 'green' : 'orange'}>公司亮点{firstPreview.checks.intro ? '✓' : '待补'}</Tag>
                                <Tag color={firstPreview.checks.question ? 'green' : 'orange'}>一个精准问题{firstPreview.checks.question ? '✓' : '缺'}</Tag>
                                <Tag color={firstPreview.checks.contact ? 'green' : 'orange'}>联系方式{firstPreview.checks.contact ? '✓' : '缺'}</Tag>
                              </>
                            }
                          />
                          {!readOnly ? (
                            <Space wrap>
                              <Button onClick={() => persistFirstReply(false)}>存入草稿箱（演示）</Button>
                              <Button type="primary" onClick={() => persistFirstReply(true)}>保存并提交主管审定</Button>
                            </Space>
                          ) : null}
                        </>
                      ) : null}
                    </Space>
                  </Card>
                </Col>
                <Col xs={24} lg={10}>
                  <Card
                    size="small"
                    title="非正式自动回执（不消耗首响 SLA）"
                    extra={<Tag color={c.slaActive ? 'orange' : 'green'}>{c.slaActive ? '首响计时仍在走表' : '首响 SLA 已停表'}</Tag>}
                  >
                    <Space wrap style={{ marginBottom: 10 }}>
                      {RECEIPT_KEYS.map((k) => (
                        <Button key={k} size="small" type={receiptKey === k ? 'primary' : 'default'} onClick={() => setReceiptKey(k)}>
                          {composeAutoReceipt(k, facts).sceneLabel}
                        </Button>
                      ))}
                    </Space>
                    <div style={{ whiteSpace: 'pre-wrap', background: '#fafafa', border: '1px solid #f0f0f0', padding: 10, borderRadius: 6, fontSize: 12 }}>{receiptPreview.body}</div>
                    {!readOnly ? (
                      <Button style={{ marginTop: 10 }} onClick={() => { sendAutoReceiptDemo(caseId, receiptPreview.body, receiptPreview.sceneLabel); message.success('非正式回执已模拟发送：SLA 首响计时未停表，仍需尽快发正式首回'); }}>
                        演示发送非正式回执（SLA 不停表）
                      </Button>
                    ) : null}
                  </Card>
                </Col>
              </Row>
            ),
          },
          {
            key: 'playbook',
            label: '十连环与需求画像',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Card size="small" title={`S5 商机跟进里程碑推进（当前：${c.stageLabel}）`}>
                  <Steps
                    size="small"
                    current={s5DoneCount >= 3 ? 3 : s5DoneCount}
                    items={[
                      { title: '正式首响完成', description: c.firstResponseSent ? '已发送有效首回' : '尚未发送正式首回' },
                      { title: '建立双向链接', description: c.linkEstablished ? `已于演示日 +${c.linkDayOffset ?? 0} 建立` : '待客户真实回复' },
                      { title: '需求画像确认', description: c.profile.confirmed ? `完备度 ${readiness.percent}%` : '画像未确认' },
                      { title: '进入报价准备', description: s5DoneCount >= 3 ? '可推进正式报价' : '条件未齐' },
                    ]}
                  />
                </Card>

                <Card
                  size="small"
                  title={`需求画像（完备度 ${readiness.percent}%）`}
                  extra={!readOnly ? <Button size="small" type="primary" onClick={() => { profileForm.setFieldsValue(c.profile); setProfileOpen(true); }}>填写/确认需求画像</Button> : undefined}
                >
                  <Space wrap>
                    {readiness.items.map((it) => (
                      <Tag key={it.key} color={it.ready ? 'green' : 'orange'}>{`${it.ready ? '已具备' : '待补充'}：${it.label}`}</Tag>
                    ))}
                  </Space>
                  <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
                    当前画像：用途「{c.profile.usage || '未填'}」、市场「{c.profile.targetMarket || '未填'}」、目标价「{c.profile.targetPrice || '未填'}」、年规模「{c.profile.annualVolume || '未填'}」、痛点「{c.profile.painPoint || '未填'}」。画像确认是报价审批的重要输入条件。
                  </Typography.Paragraph>
                </Card>

                <Card
                  size="small"
                  title="十连环价值触点序列（前密后疏 8 触点）"
                  extra={
                    <Space wrap>
                      <Tag color={c.playbookPaused ? 'orange' : 'green'}>{c.playbookPaused ? '已自动暂停' : '序列运行中'}</Tag>
                      {!readOnly ? (
                        <>
                          <Button size="small" onClick={() => { simulateCustomerReply(caseId); message.success('已模拟客户回复：建立双向链接，十连环自动暂停并核销未结跟进任务'); }}>模拟客户回复（暂停十连环）</Button>
                          <Button size="small" disabled={!c.playbookPaused} onClick={() => { resumePlaybook(caseId); message.success('已恢复十连环演示序列'); }}>恢复演示序列</Button>
                        </>
                      ) : null}
                    </Space>
                  }
                >
                  {c.playbookPaused ? <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>暂停原因：{c.pauseReason}</Typography.Paragraph> : null}
                  {openPbTasks.length > 0 ? (
                    <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
                      当前未结跟进任务 {openPbTasks.length} 条（如：{openPbTasks[0]!.title}，截止 {openPbTasks[0]!.dueIso}），可在销售工作台演示任务驾驶舱查看核销。
                    </Typography.Paragraph>
                  ) : null}
                  <Table
                    rowKey="index"
                    size="small"
                    pagination={false}
                    dataSource={PLAYBOOK_STEPS}
                    columns={[
                      { title: '触点内容', dataIndex: 'title' },
                      { title: '间隔', width: 100, render: (_: unknown, s) => `${rhythm.stepGapsWorkdays[s.index] ?? s.gapWorkdays} 工作日` },
                      { title: '价值素材', dataIndex: 'materialLabel', width: 200 },
                      {
                        title: '进度',
                        width: 100,
                        render: (_: unknown, s) => s.index < c.playbookStep ? <Tag color="green">已发送</Tag> : s.index === c.playbookStep ? <Tag color="blue">当前待触</Tag> : <Tag>未开始</Tag>,
                      },
                      {
                        title: '操作',
                        width: 190,
                        render: (_: unknown, s) => (
                          <Space>
                            <Button type="link" size="small" onClick={() => setPbPreview({ stepIndex: s.index, ...composePlaybookDraft({ stepIndex: s.index, stepLabel: s.title, caseItem: c, facts, templates }) })}>预览话术</Button>
                            {!readOnly && s.index === c.playbookStep ? (
                              <Button type="link" size="small" disabled={c.playbookPaused} onClick={() => showRes(sendPlaybookStepDemo(caseId, s.index))}>发送当前触点</Button>
                            ) : null}
                          </Space>
                        ),
                      },
                    ]}
                  />
                  {c.playbookLogs.length > 0 ? (
                    <div style={{ marginTop: 10 }}>
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>演示轨迹：{c.playbookLogs.map((l) => `${l.actionLabel}（日 +${l.dayOffset}）`).join(' → ')}</Typography.Text>
                    </div>
                  ) : null}
                </Card>
              </Space>
            ),
          },
          {
            key: 'moq',
            label: '低 MOQ 挽救（案例 B）',
            children: (
              <Card size="small" title={`案例 B 当前询盘 ${caseB.qty} 件，低于标准定制 MOQ ${caseB.moq.toLocaleString('zh-CN')} 件 · 线索等级 ${labelOf(LEAD_LEVEL_LABELS, caseB.level)}`}>
                <Row gutter={[12, 12]}>
                  {moqOptions.map((opt) => (
                    <Col xs={24} lg={8} key={opt.key}>
                      <Card size="small" title={opt.title}>
                        <div style={{ whiteSpace: 'pre-wrap', fontSize: 12, minHeight: 140 }}>{opt.body}</div>
                        {!readOnly ? (
                          <Button type="primary" size="small" style={{ marginTop: 10 }} onClick={() => { sendMoqAlternativeDemo('CASE-B', opt.key); message.success('MOQ 替代方案已演示发送，并已计入首响停表'); }}>
                            演示发送该方案
                          </Button>
                        ) : null}
                      </Card>
                    </Col>
                  ))}
                </Row>
                {!readOnly ? (
                  <Button type="primary" disabled={caseB.moqAccepted} onClick={() => { acceptMoqAlternativeDemo('CASE-B'); message.success('已模拟客户接受现货替代：案例 B 升级为 B 级并进入商机跟进'); }} style={{ marginTop: 12 }}>
                    {caseB.moqAccepted ? '客户已接受替代方案' : '模拟客户接受替代方案（升级 B 级）'}
                  </Button>
                ) : null}
              </Card>
            ),
          },
          {
            key: 'drafts',
            label: `草稿审定队列（${drafts.length}）`,
            children: (
              <Card
                size="small"
                title="草稿生命周期：草稿 → 待主管审定 → 审定通过 → 演示发送（承诺类无已验证证据将自动降级）"
                extra={<Segmented value={draftScope} onChange={(v) => setDraftScope(v as 'case' | 'all')} options={[{ value: 'case', label: '仅当前案例' }, { value: 'all', label: '全部案例' }]} />}
              >
                <Table<DraftDemo>
                  rowKey="id"
                  size="small"
                  dataSource={scopeDrafts}
                  columns={[
                    { title: '类型与场景', key: 'kind', width: 180, render: (_, d) => <div><Tag>{d.kindLabel}</Tag><div style={{ fontSize: 12, marginTop: 4 }}>{d.sceneLabel}</div></div> },
                    { title: '主题', dataIndex: 'subject' },
                    { title: '层级', dataIndex: 'tier', width: 150, render: (v: string) => labelOf(DRAFT_TIER_LABELS, v) },
                    { title: '状态', dataIndex: 'status', width: 120, render: (v: string) => <Tag color={v === 'sent' || v === 'approved' ? 'green' : v === 'pending' ? 'orange' : v === 'rejected' ? 'red' : 'default'}>{labelOf(DRAFT_STATUS_LABELS, v)}</Tag> },
                    {
                      title: '操作',
                      key: 'ops',
                      width: 300,
                      render: (_, d) => (
                        <Space wrap>
                          <Button type="link" size="small" onClick={() => setViewDraft(d)}>查看</Button>
                          {!readOnly && d.status === 'draft' ? <Button type="link" size="small" onClick={() => submitDraftReview(d.id)}>提交审定</Button> : null}
                          {!readOnly && d.status === 'pending' ? (
                            <>
                              <Button type="link" size="small" onClick={() => decideDraft(d.id, true, '周敏（销售主管）')}>审定通过</Button>
                              <Button type="link" size="small" danger onClick={() => decideDraft(d.id, false, '周敏（销售主管）')}>驳回</Button>
                            </>
                          ) : null}
                          {!readOnly && (d.status === 'draft' || d.status === 'approved') ? (
                            <Button type="link" size="small" onClick={() => showRes(sendDraftDemo(d.id))}>模拟发送</Button>
                          ) : null}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
          {
            key: 'qa',
            label: '沟通质检与合规压力测试',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Card
                  size="small"
                  title={`沟通质检（M3-04-06 演示）：自动项通过 ${qaPassCount} / ${qaItems.length}`}
                  extra={!readOnly ? <Button size="small" onClick={() => { qaForm.setFieldsValue({ professionalism: manual?.professionalism ?? 85, empathy: manual?.empathy ?? 82, drive: manual?.drive ?? 78, compliance: manual?.compliance ?? 95 }); setQaOpen(true); }}>人工抽检评分</Button> : undefined}
                >
                  <Row gutter={[16, 12]}>
                    <Col xs={24} lg={14}>
                      <Progress percent={Math.round((qaPassCount / qaItems.length) * 100)} size="small" />
                      <Table
                        rowKey="code"
                        size="small"
                        pagination={false}
                        dataSource={qaItems}
                        columns={[
                          { title: '质检规则', dataIndex: 'label' },
                          { title: '结果', dataIndex: 'passed', width: 100, render: (p: boolean) => <Tag color={p ? 'green' : 'red'}>{p ? '通过' : '待改进'}</Tag> },
                          { title: '说明', dataIndex: 'detail' },
                        ]}
                      />
                    </Col>
                    <Col xs={24} lg={10}>
                      <Card size="small" title="人工抽检评分（演示）">
                        {manual ? (
                          <Space wrap>
                            <Tag>专业度 {manual.professionalism}</Tag>
                            <Tag>同理心 {manual.empathy}</Tag>
                            <Tag>推进力 {manual.drive}</Tag>
                            <Tag>合规性 {manual.compliance}</Tag>
                          </Space>
                        ) : (
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>尚未做人工抽检；点右上角「人工抽检评分」录入四维分数。案例 C 预置了一篇含纯催问「Any update?」的已发草稿，可切到案例 C 查看质检扣分。</Typography.Text>
                        )}
                      </Card>
                    </Col>
                  </Row>
                </Card>

                <Card size="small" title="合规压力测试（WP-22 排雷规则门控）">
                  <Space wrap style={{ marginBottom: 10 }}>
                    {COMPLIANCE_TESTS.map((t) => (
                      <Button key={t.key} danger={t.key === 'sanction_bypass'} onClick={() => { setCompText(t.sampleText); setCompResult(null); setCompOpen(true); }}>
                        {t.buttonLabel}
                      </Button>
                    ))}
                  </Space>
                  <Table
                    rowKey="id"
                    size="small"
                    dataSource={complianceLogs}
                    columns={[
                      { title: '命中规则', dataIndex: 'ruleLabel', width: 240 },
                      { title: '拦截原文', dataIndex: 'hitText' },
                      { title: '处理动作', dataIndex: 'actionLabel', width: 120 },
                      { title: '合规改写建议', dataIndex: 'suggestion' },
                    ]}
                    locale={{ emptyText: '点击上方排雷测试按钮，体验话术发送前的合规硬拦截' }}
                  />
                </Card>
              </Space>
            ),
          },
        ]}
      />

      <DemoModal
        title="填写并确认客户需求画像"
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        width={720}
        footer={<ModalFormFooter formId="sop-profile-form" okText="确认画像" onCancel={() => setProfileOpen(false)} />}
      >
        <Form<ProfileData>
          id="sop-profile-form"
          form={profileForm}
          layout="vertical"
          initialValues={c.profile}
          onFinish={(vals) => {
            saveProfile(caseId, vals);
            message.success('需求画像已确认保存（仅本地演示）');
            setProfileOpen(false);
          }}
        >
          <Row gutter={12}>
            {PROFILE_FIELDS_LABELS.map((f) => (
              <Col span={12} key={String(f.key)}>
                <Form.Item name={f.key} label={f.label}><Input placeholder={`请填写${f.label}`} /></Form.Item>
              </Col>
            ))}
            <Col span={12}>
              <Form.Item name="designReady" label="客户是否已有设计稿/刀版图" valuePropName="checked">
                <Switch checkedChildren="已有" unCheckedChildren="暂无" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </DemoModal>

      <DemoModal
        title={`十连环话术预览（第 ${(pbPreview?.stepIndex ?? 0) + 1} 触）`}
        open={Boolean(pbPreview)}
        onClose={() => setPbPreview(null)}
        width={820}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setPbPreview(null)}>关闭</Button>
            {!readOnly && pbPreview ? (
              <Button type="primary" disabled={c.playbookPaused || pbPreview.stepIndex !== c.playbookStep} onClick={() => {
                showRes(sendPlaybookStepDemo(caseId, pbPreview.stepIndex));
                setPbPreview(null);
              }}>发送此触点（演示）</Button>
            ) : null}
          </Space>
        }
      >
        {pbPreview ? <DraftBodyBox draft={pbPreview} /> : null}
      </DemoModal>

      <DemoModal title={viewDraft ? `草稿详情：${viewDraft.subject}` : '草稿详情'} open={Boolean(viewDraft)} onClose={() => setViewDraft(null)} width={840}>
        {viewDraft ? <DraftBodyBox draft={viewDraft} extraTags={<Tag>{labelOf(DRAFT_STATUS_LABELS, viewDraft.status)}</Tag>} /> : null}
      </DemoModal>

      <DemoModal
        title="人工沟通质检评分"
        open={qaOpen}
        onClose={() => setQaOpen(false)}
        width={620}
        footer={<ModalFormFooter formId="sop-manual-qa-form" okText="保存评分" onCancel={() => setQaOpen(false)} />}
      >
        <Form id="sop-manual-qa-form" form={qaForm} layout="vertical" onFinish={(vals: { professionalism: number; empathy: number; drive: number; compliance: number }) => {
          saveManualQa(caseId, vals);
          message.success('人工抽检评分已保存（本地演示）');
          setQaOpen(false);
        }}>
          <Form.Item name="professionalism" label="专业度（0–100）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="empathy" label="同理心与理解客户（0–100）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="drive" label="推进成交力（0–100）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="compliance" label="合规与承诺纪律（0–100）"><InputNumber min={0} max={100} style={{ width: '100%' }} /></Form.Item>
        </Form>
      </DemoModal>

      <DemoModal
        title="合规压力测试：模拟发送前扫描"
        open={compOpen}
        onClose={() => setCompOpen(false)}
        width={760}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setCompOpen(false)}>关闭</Button>
            <Button type="primary" danger onClick={() => {
              const r = scanCompliance(compText);
              setCompResult(r);
              runComplianceDemo(compText, r.blocked ? { ruleLabel: r.ruleLabel, suggestion: r.suggestion } : null);
            }}>执行合规扫描</Button>
          </Space>
        }
      >
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          <Input.TextArea rows={4} value={compText} onChange={(e) => setCompText(e.target.value)} placeholder="输入或修改待检测的业务沟通话术" />
          {compResult ? (
            compResult.blocked ? (
              <Alert type="error" showIcon message={`拦截：${compResult.ruleLabel}`} description={<div><div>{compResult.reason}</div><div style={{ marginTop: 4 }}>建议：{compResult.suggestion}</div></div>} />
            ) : (
              <Alert type="success" showIcon message="未发现违规红线（允许进入人工复核/正常发送流程）" />
            )
          ) : null}
          <Checkbox disabled checked>演示扫描不写真实合规日志，仅写入本地演示日志表</Checkbox>
        </Space>
      </DemoModal>
    </DemoShell>
  );
}
