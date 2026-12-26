import { useState } from 'react';
import { Button, Card, Checkbox, Col, Form, InputNumber, Radio, Row, Select, Space, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import {
  APPROVAL_KIND_LABELS,
  ERP_PRODUCTION_LABELS,
  ERP_SHIPMENT_LABELS,
  LOST_SCENE_LABELS,
  MAIN_REASON_LABELS,
  PI_STATUS_LABELS,
  WAKE_TIER_LABELS,
  labelOf,
} from '../labels.js';
import { LOST_SUBCODE_TREE, composeGoodbyeDraft, composeReviveDraft, composeUrgeDraft, piRemainingDays, piUrgency, resolveLostSubcode } from '../rules.js';
import { useSopDemoStore } from '../store.js';
import type { CaseId } from '../types.js';
import { CasePicker } from '../components/CasePicker.js';
import { DemoModal, DemoShell, DeptPersonSelect, DraftBodyBox } from '../components/Common.js';
import { OpenApprovalCenterButton } from '../components/ApprovalCenter.js';

const PI_CHECK_LABELS: { key: string; label: string }[] = [
  { key: 'spec', label: '品名、规格与数量一致' },
  { key: 'price', label: '单价、币种与贸易条款一致' },
  { key: 'incoterm', label: '贸易术语与交货地点明确' },
  { key: 'payment', label: '定金/尾款比例与付款方式无冲突' },
  { key: 'leadtime', label: '交期与排产确认一致' },
  { key: 'validity', label: 'PI 有效期天数明确' },
  { key: 'bank', label: '收款账户与抬头一致' },
  { key: 'customer', label: '客户抬头、税号与收货信息准确' },
];

export function WonDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const [caseId, setCaseId] = useState<CaseId>('CASE-A');
  const [actorKey, setActorKey] = useState('mgr_sales');
  const [creditAmount, setCreditAmount] = useState(50000);
  const [urgeDraft, setUrgeDraft] = useState<{ body: string; tier: 'info' | 'commit'; evidenceNote: string } | null>(null);
  const [lostOpen, setLostOpen] = useState(false);
  const [lostScene, setLostScene] = useState('post_quote');
  const [lostSub, setLostSub] = useState('POST_QUOTE_GAP');
  const [wakeTier, setWakeTier] = useState<'revive' | 'passive'>('revive');
  const [reviveOpen, setReviveOpen] = useState(false);

  const cases = useSopDemoStore((s) => s.cases);
  const piMap = useSopDemoStore((s) => s.pi);
  const quotations = useSopDemoStore((s) => s.quotations);
  const samples = useSopDemoStore((s) => s.samples);
  const lostMap = useSopDemoStore((s) => s.lost);
  const tasks = useSopDemoStore((s) => s.tasks);
  const factSheet = useSopDemoStore((s) => s.factSheet);
  const templates = useSopDemoStore((s) => s.templates);
  const demoDayOffset = useSopDemoStore((s) => s.demoDayOffset);
  const params = useSopDemoStore((s) => s.approvalParams);

  const togglePiChecklist = useSopDemoStore((s) => s.togglePiChecklist);
  const autoFillPiChecklist = useSopDemoStore((s) => s.autoFillPiChecklist);
  const submitPiCountersign = useSopDemoStore((s) => s.submitPiCountersign);
  const markPiSent = useSopDemoStore((s) => s.markPiSent);
  const fastForwardDays = useSopDemoStore((s) => s.fastForwardDays);
  const recordPiRemind = useSopDemoStore((s) => s.recordPiRemind);
  const setSignedDoc = useSopDemoStore((s) => s.setSignedDoc);
  const confirmWonDemo = useSopDemoStore((s) => s.confirmWonDemo);
  const requestCreditGrant = useSopDemoStore((s) => s.requestCreditGrant);
  const setErpState = useSopDemoStore((s) => s.setErpState);
  const createRepeatInquiryDemo = useSopDemoStore((s) => s.createRepeatInquiryDemo);
  const markLostDemo = useSopDemoStore((s) => s.markLostDemo);
  const reviveLostDemo = useSopDemoStore((s) => s.reviveLostDemo);
  const dispatchWarningTask = useSopDemoStore((s) => s.dispatchWarningTask);

  const c = cases[caseId];
  const pi = piMap[caseId];
  const l = lostMap[caseId];
  const remaining = piRemainingDays(pi.sentDayOffset, pi.validityDays, demoDayOffset);
  const urgency = piUrgency(remaining);

  const subOptions = LOST_SUBCODE_TREE.filter((x) => x.scene === lostScene).map((x) => ({ value: x.code, label: x.subLabel }));
  const safeSub = subOptions.some((o) => o.value === lostSub) ? lostSub : (subOptions[0]?.value ?? '');
  const subLabel = resolveLostSubcode(safeSub)?.subLabel ?? '';
  const goodbyeText = composeGoodbyeDraft(labelOf(LOST_SCENE_LABELS, lostScene), subLabel, c, factSheet);

  const showRes = (res: { ok: boolean; message: string }): void => {
    if (res.ok) message.success(res.message);
    else message.warning(res.message);
  };

  const stagnationRows: { key: string; caseId: CaseId; bucket: string; title: string; detail: string }[] = [];
  (Object.keys(cases) as CaseId[]).forEach((cid) => {
    const item = cases[cid];
    const idle = demoDayOffset - item.lastActiveDayOffset;
    if (!item.linkEstablished && !item.firstResponseSent) {
      stagnationRows.push({ key: `${cid}-link`, caseId: cid, bucket: '未建链接停滞', title: `${item.customerName}：首响后未建立双向链接`, detail: `客户尚未回复，已超常规首回跟进窗口，请补充价值触点而非纯催问。` });
    }
    if (idle >= 3) {
      stagnationRows.push({ key: `${cid}-idle`, caseId: cid, bucket: '超期未跟进', title: `${item.customerName}：已 ${idle} 个演示日未活跃`, detail: `距最近互动已过去 ${idle} 个演示日，请完成本轮跟进核销或评估止损。` });
    }
    const quote = quotations[cid];
    if (quote.status === 'pending') {
      stagnationRows.push({ key: `${cid}-quote`, caseId: cid, bucket: '报价环节停滞', title: `${item.customerName}：报价仍在演示审批中`, detail: '请到演示审批中心推进财务/主管/总经理节点签核，避免客户久等。' });
    }
    samples.filter((s) => s.caseId === cid && s.status === 'signed' && s.feedbackResult === 'none').forEach((s) => {
      stagnationRows.push({ key: `${cid}-sm-${s.id}`, caseId: cid, bucket: '样品反馈未闭环', title: `${item.customerName}：样品 ${s.id} 签收后尚无测试反馈`, detail: '样品已签收但反馈为空，请优先跟进 3/7/20 反馈任务。' });
    });
  });

  const afterSaleTasks = tasks.filter((t) => t.caseId === caseId && t.type === 'after_sale');
  const totalCases = Object.keys(cases).length;
  const wonCount = (Object.keys(piMap) as CaseId[]).filter((k) => piMap[k].wonConfirmed).length;
  const lostCount = (Object.keys(lostMap) as CaseId[]).filter((k) => lostMap[k].lost).length;

  return (
    <DemoShell
      title="SOP 演示：PI 自检催办授信、赢单边界、输单唤醒与停滞预警"
      subtitle="对应表2 第14、15、16、17、18、19项及 M3-07-05（WP-14~19）。与上方正式赢单/漏斗操作隔离，绝不调用 /won/confirm"
      readOnly={readOnly}
      extra={<OpenApprovalCenterButton readOnly={readOnly} />}
    >
      <CasePicker value={caseId} onChange={setCaseId} />

      <Tabs
        items={[
          {
            key: 'pi',
            label: 'PI 自检、催款与授信',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Row gutter={[12, 12]}>
                  <Col xs={24} lg={14}>
                    <Card
                      size="small"
                      title="PI 八项发出前自检（不勾全禁止提交会签）"
                      extra={<Tag color={pi.status === 'approved' ? 'green' : pi.status === 'pending' ? 'orange' : pi.status === 'rejected' ? 'red' : 'default'}>{labelOf(PI_STATUS_LABELS, pi.status)}</Tag>}
                    >
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        {PI_CHECK_LABELS.map((it) => (
                          <Checkbox key={it.key} checked={Boolean(pi.checklist[it.key])} disabled={readOnly} onChange={(e) => togglePiChecklist(caseId, it.key, e.target.checked)}>
                            {it.label}
                          </Checkbox>
                        ))}
                      </div>
                      {!readOnly ? (
                        <Space wrap style={{ marginTop: 14 }}>
                          <Button onClick={() => { autoFillPiChecklist(caseId); message.success('已完成 8 项智能自检勾选（演示）'); }}>一键智能自检</Button>
                          <Button type="primary" onClick={() => showRes(submitPiCountersign(caseId))}>提交 PI 四方并行会签</Button>
                          <Button disabled={pi.status !== 'approved' || pi.sentDayOffset !== null} onClick={() => showRes(markPiSent(caseId))}>标记已发客户（演示）</Button>
                        </Space>
                      ) : null}
                      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
                        PI 单号：{pi.number} · 四方会签节点：财务、法务、产品、总经理全部放行才生效（任一否决整单驳回）。
                      </Typography.Paragraph>
                    </Card>
                  </Col>
                  <Col xs={24} lg={10}>
                    <Card size="small" title="PI 有效期跟踪与客观催款" extra={<Tag color={urgency.color}>{urgency.label}</Tag>}>
                      <Space direction="vertical" style={{ width: '100%' }} size={8}>
                        <Typography.Text>已登记客观提醒次数：{pi.remindCount} 次</Typography.Text>
                        <Space wrap>
                          {!readOnly ? (
                            <>
                              <Button size="small" onClick={() => { fastForwardDays(5); message.success('演示时钟已快进 5 天，临期 PI 会自动派生提醒任务到销售工作台'); }}>快进 5 个演示日</Button>
                              <Button size="small" onClick={() => setUrgeDraft(composeUrgeDraft({ caseItem: c, facts: factSheet, piNumber: pi.number, remainingDays: remaining ?? 0, templates }))}>生成客观催款草稿</Button>
                              <Button size="small" onClick={() => { recordPiRemind(caseId); message.success('已登记一次客观催款提醒（未真实外发，相关提醒任务已核销）'); }}>登记一次提醒</Button>
                            </>
                          ) : null}
                        </Space>
                        {urgeDraft ? (
                          <DraftBodyBox draft={{ subject: `PI ${pi.number} 客观确认函（预览）`, body: urgeDraft.body, tier: urgeDraft.tier, evidenceNote: urgeDraft.evidenceNote }} />
                        ) : (
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>点「生成客观催款草稿」预览不带压迫感的 PI 确认文案；点「快进 5 个演示日」可测试临期/超期分桶。</Typography.Text>
                        )}
                      </Space>
                    </Card>
                  </Col>
                </Row>

                <Card size="small" title="客户授信审批联动（O/A 赊销场景）" extra={<Tag color={pi.paymentTerm === 'oa30' ? 'orange' : 'default'}>当前演示授信额度：{pi.creditLimitUsd.toLocaleString('zh-CN')} 美元</Tag>}>
                  <Space wrap>
                    {!readOnly ? (
                      <>
                        <span>申请追加授信额度（美元）：</span>
                        <InputNumber min={5000} max={500000} step={10000} value={creditAmount} onChange={(v) => setCreditAmount(v ?? 50000)} />
                        <Button type="primary" onClick={() => showRes(requestCreditGrant(caseId, creditAmount))}>发起客户授信审批（演示）</Button>
                      </>
                    ) : null}
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      免审信用账期参考参数：{params.creditFreeDays} 天。审批节点为财务 + 总经理，审批通过后自动累加当前案例的演示授信额度。
                    </Typography.Text>
                  </Space>
                </Card>
              </Space>
            ),
          },
          {
            key: 'won',
            label: '赢单边界与复购（ICAP vs ERP）',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Row gutter={[12, 12]}>
                  <Col xs={24} lg={12}>
                    <Card size="small" title="ICAP 赢单凭证门与严格上级确认" extra={<Tag color={pi.wonConfirmed ? 'green' : 'default'}>{pi.wonConfirmed ? 'S8 已确认赢单（演示）' : '尚未确认赢单'}</Tag>}>
                      <Space direction="vertical" style={{ width: '100%' }} size={12}>
                        <div>凭证状态：{labelOf(APPROVAL_KIND_LABELS, 'pi')} {labelOf(PI_STATUS_LABELS, pi.status)}</div>
                        <Checkbox checked={pi.signedDocUploaded} disabled={readOnly} onChange={(e) => setSignedDoc(caseId, e.target.checked)}>
                          已上传归档客户回签的 PI / 合同签署件（演示）
                        </Checkbox>
                        <div>
                          <div style={{ marginBottom: 6 }}>当前操作人身份（禁自审测试）：</div>
                          <DeptPersonSelect value={actorKey} onChange={setActorKey} disabled={readOnly} />
                        </div>
                        {!readOnly ? (
                          <Button type="primary" onClick={() => showRes(confirmWonDemo(caseId, actorKey))}>确认赢单（演示）</Button>
                        ) : null}
                        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                          默认「王强（销售部经理）」满足严格上级条件；若把上方身份切到「林晓（销售专员）」再点确认，会被禁自审铁律拦截。
                        </Typography.Paragraph>
                      </Space>
                    </Card>
                  </Col>
                  <Col xs={24} lg={12}>
                    <Card size="small" title="ERP 只读回传模拟（与赢单事实解耦）">
                      <Space direction="vertical" style={{ width: '100%' }} size={10}>
                        <Space><span>定金到账：</span><Switch checked={pi.erp.depositReceived} disabled={readOnly} checkedChildren="已到账" unCheckedChildren="未到账" onChange={(v) => setErpState(caseId, { depositReceived: v })} /></Space>
                        <Space><span>尾款到账：</span><Switch checked={pi.erp.balanceReceived} disabled={readOnly} checkedChildren="已到账" unCheckedChildren="未到账" onChange={(v) => setErpState(caseId, { balanceReceived: v })} /></Space>
                        <Space wrap>
                          <span>生产状态：</span>
                          <Select style={{ width: 160 }} value={pi.erp.production} disabled={readOnly} options={Object.keys(ERP_PRODUCTION_LABELS).map((k) => ({ value: k, label: labelOf(ERP_PRODUCTION_LABELS, k) }))} onChange={(v) => setErpState(caseId, { production: v })} />
                          <span>出货状态：</span>
                          <Select style={{ width: 150 }} value={pi.erp.shipment} disabled={readOnly} options={Object.keys(ERP_SHIPMENT_LABELS).map((k) => ({ value: k, label: labelOf(ERP_SHIPMENT_LABELS, k) }))} onChange={(v) => setErpState(caseId, { shipment: v })} />
                        </Space>
                        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                          即使 ERP 显示已收款/已出货，也不会自动把 ICAP 改为赢单（需满足左侧凭证与严格上级确认）；反之切换 ERP 出货会自动派发售后与复购任务到工作台。
                        </Typography.Paragraph>
                      </Space>
                    </Card>
                  </Col>
                </Row>
                <Card
                  size="small"
                  title={`客户 360 售后与复购（关联原客户的新漏斗卡）· 当前任务 ${afterSaleTasks.length} 条`}
                  extra={!readOnly ? <Button size="small" type="primary" onClick={() => { createRepeatInquiryDemo(caseId); message.success('复购新询盘卡已生成并进入工作台售后与复购任务池（不改写历史赢单记录）'); }}>复购开新询盘（演示）</Button> : undefined}
                >
                  {afterSaleTasks.length > 0 ? (
                    afterSaleTasks.map((t) => <div key={t.id} style={{ padding: '4px 0' }}><Tag color={t.status === 'done' ? 'green' : 'blue'}>{t.status === 'done' ? '已完成' : '待处理'}</Tag>{t.title}（截止 {t.dueIso}）</div>)
                  ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>暂无售后任务。把上方 ERP 出货状态切为「部分出货」或「已出货」即可自动派单，或点右上角开复购询盘。</Typography.Text>
                  )}
                </Card>
              </Space>
            ),
          },
          {
            key: 'lost',
            label: '输单与唤醒',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Card size="small" title={`输单状态：${l.lost ? '已输单（演示终态）' : '未输单'}`} extra={!readOnly ? <Button size="small" danger onClick={() => setLostOpen(true)}>标记输单（演示）</Button> : undefined}>
                  {l.lost ? (
                    <Space direction="vertical" style={{ width: '100%' }}>
                      <Space wrap>
                        <Tag>{labelOf(LOST_SCENE_LABELS, l.scene)}</Tag>
                        <Tag color="red">主原因码中文：{labelOf(MAIN_REASON_LABELS, l.mainReason)}</Tag>
                        <Tag color="blue">{l.wakeTier ? labelOf(WAKE_TIER_LABELS, l.wakeTier) : '—'}</Tag>
                        {l.revived ? <Tag color="green">已完成演示唤醒</Tag> : null}
                      </Space>
                      <Typography.Text>二级子原因：{resolveLostSubcode(l.subcode)?.subLabel ?? '—'}</Typography.Text>
                      {l.newFunnelCardLabel ? <Typography.Text type="success">{l.newFunnelCardLabel}</Typography.Text> : null}
                      {!readOnly ? (
                        <Space wrap>
                          <Button type="primary" disabled={l.wakeTier !== 'revive' || l.revived} onClick={() => showRes(reviveLostDemo(caseId))}>模拟定期唤醒（生成新漏斗卡）</Button>
                          <Button onClick={() => setReviveOpen(true)}>查看唤醒话术</Button>
                        </Space>
                      ) : null}
                    </Space>
                  ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>点击右上角「标记输单（演示）」体验四场景 × 二级原因码 × 主原因自动映射、输单即取消未结跟进任务、体面告别话术与唤醒分层。</Typography.Text>
                  )}
                </Card>
              </Space>
            ),
          },
          {
            key: 'stagnation',
            label: '停滞预警与转化概览',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Row gutter={[12, 12]}>
                  <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">演示线索总数</Typography.Text><div style={{ fontSize: 26, fontWeight: 700 }}>{totalCases}</div></Card></Col>
                  <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">报价审批中</Typography.Text><div style={{ fontSize: 26, fontWeight: 700 }}>{(Object.keys(quotations) as CaseId[]).filter((k) => quotations[k].status === 'pending').length}</div></Card></Col>
                  <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">已确认赢单（演示）</Typography.Text><div style={{ fontSize: 26, fontWeight: 700, color: '#237804' }}>{wonCount}</div></Card></Col>
                  <Col xs={12} md={6}><Card size="small"><Typography.Text type="secondary">演示输单数</Typography.Text><div style={{ fontSize: 26, fontWeight: 700, color: '#cf1322' }}>{lostCount}</div></Card></Col>
                </Row>
                <Card size="small" title={`停滞分桶与一键派整改任务（M3-07-05 演示，当前 ${stagnationRows.length} 条预警）`}>
                  <Table
                    rowKey="key"
                    size="small"
                    dataSource={stagnationRows}
                    columns={[
                      { title: '停滞分桶', dataIndex: 'bucket', width: 160, render: (v: string) => <Tag color="orange">{v}</Tag> },
                      { title: '预警事项', dataIndex: 'title' },
                      { title: '建议动作', dataIndex: 'detail' },
                      {
                        title: '操作',
                        width: 190,
                        render: (_, r) => !readOnly ? (
                          <Button type="link" size="small" onClick={() => { dispatchWarningTask(r.caseId, `【停滞整改】${r.title}`, r.detail); message.success('已派发整改任务到销售工作台（M1-02）演示任务驾驶舱'); }}>派整改任务到 M1-02</Button>
                        ) : null,
                      },
                    ]}
                  />
                </Card>
              </Space>
            ),
          },
        ]}
      />

      <DemoModal
        title="输单登记：四场景 × 二级原因码 × 体面告别（演示）"
        open={lostOpen}
        onClose={() => setLostOpen(false)}
        width={860}
        footer={
          <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button onClick={() => setLostOpen(false)}>取消</Button>
            <Button type="primary" danger onClick={() => {
              markLostDemo(caseId, lostScene, safeSub, wakeTier);
              message.success('已标记输单（演示终态）：未结跟进与催款任务已自动取消');
              setLostOpen(false);
            }}>确认标记输单</Button>
          </Space>
        }
      >
        <Form layout="vertical">
          <Form.Item label="输单场景">
            <Select
              value={lostScene}
              options={Object.keys(LOST_SCENE_LABELS).map((k) => ({ value: k, label: labelOf(LOST_SCENE_LABELS, k) }))}
              onChange={(v) => {
                setLostScene(v);
                const first = LOST_SUBCODE_TREE.find((x) => x.scene === v);
                if (first) setLostSub(first.code);
              }}
            />
          </Form.Item>
          <Form.Item label="二级子原因（自动映射 ICAP 主原因码）">
            <Select value={safeSub} options={subOptions} onChange={setLostSub} />
          </Form.Item>
          <div style={{ marginBottom: 16 }}>
            映射主原因：<Tag color="red">{resolveLostSubcode(safeSub)?.mainReasonLabel ?? '其他原因'}</Tag>
          </div>
          <Form.Item label="客户唤醒分层">
            <Radio.Group value={wakeTier} onChange={(e) => setWakeTier(e.target.value)}>
              <Radio value="revive">{labelOf(WAKE_TIER_LABELS, 'revive')}</Radio>
              <Radio value="passive">{labelOf(WAKE_TIER_LABELS, 'passive')}</Radio>
            </Radio.Group>
          </Form.Item>
          <Card size="small" title="体面告别话术预览（不自动外发）">
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{goodbyeText}</div>
          </Card>
        </Form>
      </DemoModal>

      <DemoModal title="客户唤醒话术（演示）" open={reviveOpen} onClose={() => setReviveOpen(false)} width={760}>
        <div style={{ whiteSpace: 'pre-wrap' }}>{composeReviveDraft(c, factSheet)}</div>
      </DemoModal>
    </DemoShell>
  );
}
