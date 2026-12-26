import { useState } from 'react';
import { Button, Card, Col, Form, Input, InputNumber, Row, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import { EVIDENCE_LABELS, TEMPLATE_CATEGORY_LABELS, labelOf } from '../labels.js';
import { fillTemplate } from '../rules.js';
import { useSopDemoStore } from '../store.js';
import type { FactSheet, TemplateItem } from '../types.js';
import { DemoModal, DemoShell, ModalFormFooter } from '../components/Common.js';

export function KnowledgeDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const factSheet = useSopDemoStore((s) => s.factSheet);
  const templates = useSopDemoStore((s) => s.templates);
  const cases = useSopDemoStore((s) => s.cases);
  const updateFactSheet = useSopDemoStore((s) => s.updateFactSheet);
  const setTemplateEvidence = useSopDemoStore((s) => s.setTemplateEvidence);

  const [catFilter, setCatFilter] = useState<string>('all');
  const [factOpen, setFactOpen] = useState(false);
  const [previewTpl, setPreviewTpl] = useState<TemplateItem | null>(null);
  const [factForm] = Form.useForm<FactSheet>();

  const caseA = cases['CASE-A'];
  const previewVars = { customerName: caseA.customerName, product: caseA.product, qty: caseA.qty, moq: caseA.moq };

  return (
    <DemoShell
      title="SOP 演示：公司事实母本与 SOP 话术知识库"
      subtitle="对应表2 第20项（WP-20）。本库独立于正式 M7 知识条目：在此驳回模板后，首回工坊与十连环生成器会自动降级为普通信息类草稿"
      readOnly={readOnly}
    >
      <Tabs
        items={[
          {
            key: 'facts',
            label: '公司事实母本（一套核准数）',
            children: (
              <Card
                size="small"
                title="全公司统一对外口径参数"
                extra={!readOnly ? (
                  <Button size="small" type="primary" onClick={() => setFactOpen(true)}>修改演示参数</Button>
                ) : undefined}
              >
                <Row gutter={[16, 12]}>
                  {([
                    ['公司名称', factSheet.companyName],
                    ['成立年份', `${factSheet.foundedYear} 年`],
                    ['工厂面积', `${factSheet.factoryAreaSqm.toLocaleString('zh-CN')} 平方米`],
                    ['月产能', `${factSheet.monthlyCapacityPieces.toLocaleString('zh-CN')} 件`],
                    ['标准定制 MOQ', `${factSheet.standardMoqPieces.toLocaleString('zh-CN')} 件`],
                    ['现货起订 MOQ', `${factSheet.stockMoqPieces.toLocaleString('zh-CN')} 件`],
                    ['打样周期', `${factSheet.sampleLeadDays} 个工作日`],
                    ['大货交期', `${factSheet.bulkLeadDays} 天`],
                    ['体系认证', factSheet.certs],
                    ['业务联系人', `${factSheet.contactPerson} · ${factSheet.contactEmail} · ${factSheet.contactPhone}`],
                  ] as [string, string][]).map(([k, v]) => (
                    <Col xs={24} md={12} lg={8} key={k}>
                      <Typography.Text type="secondary">{k}：</Typography.Text>
                      <Typography.Text strong>{v}</Typography.Text>
                    </Col>
                  ))}
                </Row>
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
                  所有话术中的产能、MOQ、交期与认证字段只从本母本取值；若客户问题超出母本范围，模板将标注「待确认」并拒绝编造数字。
                </Typography.Paragraph>
              </Card>
            ),
          },
          {
            key: 'templates',
            label: `SOP 话术模板（${templates.length} 条演示模板）`,
            children: (
              <Card
                size="small"
                title="话术模板证据分级与启停演示"
                extra={
                  <Select
                    style={{ width: 200 }}
                    value={catFilter}
                    onChange={setCatFilter}
                    options={[{ value: 'all', label: '全部模板分类' }, ...Object.keys(TEMPLATE_CATEGORY_LABELS).map((k) => ({ value: k, label: labelOf(TEMPLATE_CATEGORY_LABELS, k) }))]}
                  />
                }
              >
                <Table<TemplateItem>
                  rowKey="id"
                  size="small"
                  dataSource={templates.filter((t) => catFilter === 'all' || t.category === catFilter)}
                  columns={[
                    { title: '模板标题', dataIndex: 'title', render: (v: string, t) => <div><div>{v}</div><Typography.Text type="secondary" style={{ fontSize: 12 }}>{t.sceneLabel}</Typography.Text></div> },
                    { title: '所属分类', dataIndex: 'category', width: 150, render: (v: string) => <Tag>{labelOf(TEMPLATE_CATEGORY_LABELS, v)}</Tag> },
                    {
                      title: '证据等级',
                      dataIndex: 'evidence',
                      width: 150,
                      render: (v: string) => <Tag color={v === 'verified' ? 'green' : v === 'pending' ? 'orange' : 'red'}>{labelOf(EVIDENCE_LABELS, v)}</Tag>,
                    },
                    { title: '验证角色', dataIndex: 'verifierRoleLabel', width: 130 },
                    {
                      title: '操作',
                      key: 'ops',
                      width: 240,
                      render: (_, t) => (
                        <Space wrap>
                          <Button type="link" size="small" onClick={() => setPreviewTpl(t)}>查看与试插值</Button>
                          {!readOnly && t.evidence !== 'verified' ? (
                            <Button type="link" size="small" onClick={() => { setTemplateEvidence(t.id, 'verified'); message.success('演示模板已标记为已验证，工坊生成器即时可用'); }}>验证通过</Button>
                          ) : null}
                          {!readOnly && t.evidence === 'verified' ? (
                            <Button type="link" size="small" danger onClick={() => { setTemplateEvidence(t.id, 'pending'); message.success('已转为待验证：相关生成器将自动降级为普通信息类'); }}>驳回为待验证</Button>
                          ) : null}
                        </Space>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />

      <DemoModal
        title="修改公司事实母本演示参数"
        open={factOpen}
        onClose={() => setFactOpen(false)}
        width={720}
        footer={<ModalFormFooter formId="sop-fact-form" okText="保存母本" onCancel={() => setFactOpen(false)} />}
      >
        <Form<FactSheet>
          id="sop-fact-form"
          form={factForm}
          layout="vertical"
          initialValues={factSheet}
          onFinish={(vals) => {
            updateFactSheet(vals);
            message.success('公司事实母本已更新（仅本地演示）');
            setFactOpen(false);
          }}
        >
          <Form.Item name="companyName" label="公司名称（英文对外抬头）" rules={[{ required: true }]}><Input /></Form.Item>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="foundedYear" label="成立年份" rules={[{ required: true }]}><InputNumber min={1900} max={2030} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="factoryAreaSqm" label="工厂面积（平方米）" rules={[{ required: true }]}><InputNumber min={100} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="monthlyCapacityPieces" label="月产能（件）" rules={[{ required: true }]}><InputNumber min={5000} step={10000} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="standardMoqPieces" label="标准定制 MOQ（件）" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="stockMoqPieces" label="现货起订 MOQ（件）" rules={[{ required: true }]}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="sampleLeadDays" label="打样周期（工作日）" rules={[{ required: true }]}><InputNumber min={1} max={30} style={{ width: '100%' }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="bulkLeadDays" label="大货交期（天）" rules={[{ required: true }]}><InputNumber min={1} max={120} style={{ width: '100%' }} /></Form.Item></Col>
          </Row>
          <Form.Item name="certs" label="体系与材质认证"><Input /></Form.Item>
          <Form.Item name="contactPerson" label="业务联系人署名" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="contactEmail" label="业务邮箱" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="contactPhone" label="业务电话" rules={[{ required: true }]}><Input /></Form.Item>
        </Form>
      </DemoModal>

      <DemoModal title={previewTpl ? `模板详情：${previewTpl.title}` : '模板详情'} open={Boolean(previewTpl)} onClose={() => setPreviewTpl(null)} width={860}>
        {previewTpl ? (
          <Space direction="vertical" style={{ width: '100%' }} size={12}>
            <div>
              <Space wrap>
                <Tag>{labelOf(TEMPLATE_CATEGORY_LABELS, previewTpl.category)}</Tag>
                <Tag color={previewTpl.evidence === 'verified' ? 'green' : 'orange'}>{labelOf(EVIDENCE_LABELS, previewTpl.evidence)}</Tag>
              </Space>
            </div>
            <Card size="small" title="原始模板（含变量插值位）">
              <div style={{ whiteSpace: 'pre-wrap' }}>{previewTpl.bodyTemplate}</div>
            </Card>
            <Card size="small" title={`代入当前母本与案例 A 变量后的效果（缺失变量标 [To be confirmed]）`}>
              {(() => {
                const filled = fillTemplate(previewTpl.bodyTemplate, factSheet, previewVars);
                return (
                  <>
                    <div style={{ whiteSpace: 'pre-wrap' }}>{filled.text}</div>
                    <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
                      {filled.missing.length > 0 ? `未填变量：${filled.missing.join('、')}` : '所有变量均已命中母本或案例参数，无编造数字。'}
                    </Typography.Paragraph>
                  </>
                );
              })()}
            </Card>
          </Space>
        ) : null}
      </DemoModal>
    </DemoShell>
  );
}
