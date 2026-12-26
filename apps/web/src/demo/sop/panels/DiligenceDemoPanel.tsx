import { useState } from 'react';
import { Button, Card, Checkbox, Col, Row, Select, Space, Statistic, Table, Tag, Typography, message } from 'antd';
import { ARCHETYPE_FOCUS, ARCHETYPE_LABELS, labelOf } from '../labels.js';
import { useSopDemoStore } from '../store.js';
import { ARCHETYPE_LABELS as ARCH_LABELS } from '../labels.js';
import { OpenApprovalCenterButton } from '../components/ApprovalCenter.js';
import { CasePicker } from '../components/CasePicker.js';
import { DemoModal, DemoShell } from '../components/Common.js';
import type { Archetype, CaseId } from '../types.js';

const QUESTION_ZH: Record<string, string> = {
  'Q-A1': '更换现有玻璃瓶供应商的核心原因是什么（漏液率还是旺季交期）？',
  'Q-A2': '是否需要滴管与内塞由我方成套配套供应？',
  'Q-A3': '目标上市时间与各市场年度铺货计划是怎样的？',
  'Q-B1': '贵司当地线下门店最畅销的容量规格是哪几款？',
  'Q-B2': '是否接受多规格混装拼柜以摊薄运费？',
  'Q-C1': '现有膏霜瓶供应商能否满足您的高温和低温灌装公差？',
};

export function DiligenceDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const [caseId, setCaseId] = useState<CaseId>('CASE-A');
  const diligenceMap = useSopDemoStore((s) => s.diligence);
  const cases = useSopDemoStore((s) => s.cases);
  const setArchetype = useSopDemoStore((s) => s.setArchetype);
  const toggleQuestion = useSopDemoStore((s) => s.toggleQuestion);
  const applyRestrictedRelease = useSopDemoStore((s) => s.applyRestrictedRelease);
  const toggleRestrictedFlag = useSopDemoStore((s) => s.toggleRestrictedFlag);
  const [redlineOpen, setRedlineOpen] = useState(false);

  const dil = diligenceMap[caseId];
  const c = cases[caseId];
  const inFirstCount = dil.openQuestions.filter((q) => q.inFirstReply).length;

  return (
    <DemoShell title="SOP 演示：四类客户背调、存疑清单与采购情报" subtitle="对应表2 第3项（WP-03）与受限放行机制演示" readOnly={readOnly}>
      <CasePicker value={caseId} onChange={setCaseId} />
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={10}>
          <Card size="small" title="客户分型与背调关注点">
            <Space direction="vertical" style={{ width: '100%' }} size={8}>
              <Space wrap>
                <span>客户分型：</span>
                <Select
                  style={{ width: 160 }}
                  value={dil.archetype}
                  disabled={readOnly}
                  options={Object.keys(ARCHETYPE_LABELS).map((k) => ({ value: k, label: labelOf(ARCHETYPE_LABELS, k) }))}
                  onChange={(v) => setArchetype(caseId, v as Archetype)}
                />
                <Tag color={dil.releasedNonRedline ? 'blue' : dil.restrictedNonRedline ? 'orange' : 'green'}>{dil.lampLabel}</Tag>
              </Space>
              <div>
                {(ARCHETYPE_FOCUS[dil.archetype] ?? []).map((f) => (
                  <Tag key={f} style={{ marginBottom: 6 }}>{f}</Tag>
                ))}
              </div>
              <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
                当前分型：{labelOf(ARCH_LABELS, dil.archetype)}；客户：{c.customerName}（{c.country}）。分型结果会自动影响首回工坊中的提问方向。
              </Typography.Paragraph>
            </Space>
          </Card>
        </Col>
        <Col xs={24} lg={14}>
          <Card size="small" title="海关与贸易情报（演示数据，未接外部付费接口）">
            <Row gutter={12}>
              <Col span={6}><Statistic title="近 12 月进口批次" value={dil.customs.shipments12m} /></Col>
              <Col span={6}><Statistic title="现有供应商数" value={dil.customs.supplierCount} /></Col>
              <Col span={6}><Statistic title="平均单批数量(件)" value={dil.customs.avgQtyPieces} /></Col>
              <Col span={6}><Statistic title="主要起运口岸" value={dil.customs.topOrigin} valueStyle={{ fontSize: 14 }} /></Col>
            </Row>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>{dil.customs.note}</Typography.Paragraph>
          </Card>
        </Col>
      </Row>

      <Card size="small" title="存疑待查清单（可勾选问清状态与是否带入首回）" style={{ marginTop: 12 }}>
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={dil.openQuestions}
          columns={[
            { title: '针对性待查问题', render: (_: unknown, q) => QUESTION_ZH[q.id] ?? '补充背调待确认问题' },
            {
              title: '已问清',
              width: 90,
              render: (_: unknown, q) => <Checkbox checked={q.resolved} disabled={readOnly} onChange={() => toggleQuestion(caseId, q.id, 'resolved')}>已确认</Checkbox>,
            },
            {
              title: '带入首回',
              width: 120,
              render: (_: unknown, q) => <Checkbox checked={q.inFirstReply} disabled={readOnly} onChange={() => toggleQuestion(caseId, q.id, 'inFirstReply')}>首回提问</Checkbox>,
            },
          ]}
        />
        <div style={{ marginTop: 10 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12, marginRight: 16 }}>
            已有 {inFirstCount} 个待查问题勾选带入首回（前往「跟单 → SOP 演示专区 → 首回公式与回执」即可看到生成的问题）。
          </Typography.Text>
          {!readOnly ? (
            <>
              <Button size="small" style={{ marginRight: 8 }} onClick={() => toggleRestrictedFlag(caseId)}>
                {dil.restrictedNonRedline ? '取消非红线受限模拟' : '模拟进入非红线受限状态'}
              </Button>
              <Button size="small" disabled={!dil.restrictedNonRedline} onClick={() => {
                const res = applyRestrictedRelease(caseId);
                if (res.ok) message.success(res.message);
                else message.warning(res.message);
              }}>
                申请受限例外放行（仅非红线）
              </Button>
              <Button size="small" danger style={{ marginLeft: 8 }} onClick={() => setRedlineOpen(true)}>测试制裁红线硬拦</Button>
            </>
          ) : null}
        </div>
      </Card>

      <div style={{ marginTop: 12 }}>
        <OpenApprovalCenterButton readOnly={readOnly} />
      </div>

      <DemoModal title="合规红线演示：制裁/禁运对象不可例外放行" open={redlineOpen} onClose={() => setRedlineOpen(false)} width={640}>
        <Typography.Paragraph>
          模拟场景：背调命中制裁名单或出口管制禁运红线后，即使业务人员在审批中申请「受限对象例外放行」，系统仍按<strong>红线硬拦</strong>处理。
        </Typography.Paragraph>
        <Typography.Paragraph type="danger">
          拦截结果：放行被拒绝（红线不可降级，不受审批行启停控制）。例外放行执行点只承接「非红线灰名单/合规复核冻结」。
        </Typography.Paragraph>
      </DemoModal>
    </DemoShell>
  );
}
