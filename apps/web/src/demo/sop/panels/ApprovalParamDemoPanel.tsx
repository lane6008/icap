import { useState } from 'react';
import { Button, Card, Col, Form, InputNumber, Row, Space, Switch, Typography, message } from 'antd';
import { useSopDemoStore } from '../store.js';
import type { ApprovalParamsDemo } from '../types.js';
import { DemoShell } from '../components/Common.js';

export function ApprovalParamDemoPanel({ readOnly }: { readOnly?: boolean }) {
  const approvalParams = useSopDemoStore((s) => s.approvalParams);
  const updateApprovalParams = useSopDemoStore((s) => s.updateApprovalParams);
  const [form] = Form.useForm<ApprovalParamsDemo>();
  const [version, setVersion] = useState(0);

  const save = (values: ApprovalParamsDemo): void => {
    updateApprovalParams(values);
    setVersion((v) => v + 1);
    message.success('演示审批参数已保存，报价/寄样/PI 演示提审将即时按新参数判定');
  };

  return (
    <DemoShell
      title="SOP 演示：新增审批事项与门控参数预览"
      subtitle="对应表2 第10、12、14、15项涉及的审批参数（WP-09/12/14/15）。上方正式审批事项面板保持原样，此处仅维护本地演示参数"
      readOnly={readOnly}
      extra={!readOnly ? <Button type="primary" size="small" form="sop-approval-param-form" htmlType="submit">保存演示参数</Button> : undefined}
    >
      <Card size="small" title="参数表单（仅作用于本地演示审批触发条件）">
        <Form<ApprovalParamsDemo>
          key={`${version}-${JSON.stringify(approvalParams)}`}
          id="sop-approval-param-form"
          form={form}
          layout="vertical"
          initialValues={approvalParams}
          onFinish={save}
          disabled={readOnly}
        >
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <Form.Item name="sampleFeeApproveOverUsd" label="样品费用审批起算门槛（美元）" extra="样品费或我方承担运费超过该值时发起样品费审批">
                <InputNumber min={0} max={5000} step={50} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="customSampleApproveOverUsd" label="定制样费用免审上限（美元）" extra="定制样收费超过该额度需主管审批">
                <InputNumber min={0} max={5000} step={50} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="sampleFailReviewAll" label="样品测试失败回退是否一律复核" valuePropName="checked" extra="开启后任何样品失败均发起退回重报价确认">
                <Switch checkedChildren="开启" unCheckedChildren="关闭" />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="creditFreeDays" label="免审信用账期上限（天）" extra="仅作演示展示参数；超账期或高风险赊销走授信审批">
                <InputNumber min={0} max={90} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="quoteExtendFreeDays" label="报价延期免审天数上限（天）" extra="不超过该天数的延期自动生效，超出转主管特批">
                <InputNumber min={0} max={30} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="fxDeviationThresholdPct" label="汇率波动会签触发阈值（%）" extra="报价汇率偏差超过该百分比触发财务与产品会签">
                <InputNumber min={0} max={20} step={0.5} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <Form.Item name="concessionHardBlock" label="折扣超 5% 让步交换条件硬约束" valuePropName="checked" extra="开启时折扣超 5% 未填让步条件将禁止提交审批">
                <Switch checkedChildren="硬约束" unCheckedChildren="仅提醒" />
              </Form.Item>
            </Col>
          </Row>
          <Space wrap>
            <Button type="primary" htmlType="submit" disabled={readOnly}>保存表单</Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              当前免审延期 {approvalParams.quoteExtendFreeDays} 天 · 汇率偏差阈值 {approvalParams.fxDeviationThresholdPct}% · 让步硬约束 {approvalParams.concessionHardBlock ? '已开启' : '已关闭'}
            </Typography.Text>
          </Space>
        </Form>
      </Card>
    </DemoShell>
  );
}
