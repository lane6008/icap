import { useState } from 'react';
import type { ReactNode } from 'react';
import { Button, Card, Modal, Popconfirm, Select, Space, Tag, Typography } from 'antd';
import { DEMO_PERSON_ROSTER, DRAFT_TIER_LABELS, labelOf } from '../labels.js';
import { useSopDemoStore } from '../store.js';
import type { DraftDemo } from '../types.js';

export function DemoShell(props: {
  title: string;
  subtitle: string;
  readOnly?: boolean;
  extra?: ReactNode;
  children: ReactNode;
}) {
  const resetDemo = useSopDemoStore((s) => s.resetDemo);
  return (
    <Card
      size="small"
      style={{ marginBottom: 18, borderColor: '#91caff' }}
      title={
        <Space wrap>
          <span>{props.title}</span>
          <Tag color="blue">交互演示</Tag>
        </Space>
      }
      extra={
        <Space wrap>
          {props.extra}
          <Popconfirm title="恢复初始演示数据？" description="仅清空本机浏览器中的 SOP 演示修改，不影响正式业务数据。" onConfirm={resetDemo}>
            <Button size="small">重置演示数据</Button>
          </Popconfirm>
        </Space>
      }
    >
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 10 }}>
        {props.subtitle} · 当前为演示数据模式：所有操作只保存在本机浏览器演示池，不写入正式业务、审批、知识库，也不触发真实邮件或即时通讯发送。
      </Typography.Paragraph>
      {props.readOnly ? (
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          只读视图：当前角色对本页仅具备查看权限，演示操作按钮已收起或禁用。
        </Typography.Paragraph>
      ) : null}
      {props.children}
    </Card>
  );
}

export function DemoModal(props: {
  title: string;
  open: boolean;
  onClose: () => void;
  width?: number;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Modal
      title={props.title}
      open={props.open}
      onCancel={props.onClose}
      footer={props.footer ?? null}
      width={props.width ?? 960}
      centered
      destroyOnHidden
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto', overflowX: 'hidden', paddingRight: 8 } }}
    >
      {props.children}
    </Modal>
  );
}

export function DraftBodyBox(props: { draft: Pick<DraftDemo, 'subject' | 'body' | 'tier' | 'evidenceNote'>; extraTags?: ReactNode }) {
  return (
    <div style={{ border: '1px solid #f0f0f0', borderRadius: 6, padding: 12, background: '#fafafa' }}>
      <Space wrap style={{ marginBottom: 8 }}>
        <Tag color={props.draft.tier === 'commit' ? 'orange' : 'default'}>{labelOf(DRAFT_TIER_LABELS, props.draft.tier)}</Tag>
        {props.extraTags}
      </Space>
      <Typography.Text strong style={{ display: 'block', marginBottom: 6 }}>{props.draft.subject}</Typography.Text>
      <div style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, lineHeight: 1.7 }}>{props.draft.body}</div>
      <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
        {props.draft.evidenceNote}
      </Typography.Paragraph>
    </div>
  );
}

/** 先选部门再选人（演示人员池）。 */
export function DeptPersonSelect(props: {
  value?: string;
  onChange?: (personKey: string) => void;
  disabled?: boolean;
}) {
  const [dept, setDept] = useState<string>(DEMO_PERSON_ROSTER[0]!.dept);
  const depts = Array.from(new Set(DEMO_PERSON_ROSTER.map((p) => p.dept)));
  const people = DEMO_PERSON_ROSTER.filter((p) => p.dept === dept);
  const currentPerson = DEMO_PERSON_ROSTER.find((p) => p.key === props.value);
  return (
    <Space>
      <Select
        style={{ width: 140 }}
        value={currentPerson ? currentPerson.dept : dept}
        disabled={props.disabled}
        options={depts.map((d) => ({ value: d, label: d }))}
        onChange={(d) => {
          setDept(d);
          const first = DEMO_PERSON_ROSTER.find((p) => p.dept === d);
          if (first) props.onChange?.(first.key);
        }}
      />
      <Select
        style={{ width: 200 }}
        value={props.value}
        disabled={props.disabled}
        options={people.map((p) => ({ value: p.key, label: `${p.name}` }))}
        onChange={(v) => props.onChange?.(v)}
      />
    </Space>
  );
}

export function PersonRoleTag({ personKey }: { personKey: string }) {
  const p = DEMO_PERSON_ROSTER.find((x) => x.key === personKey);
  return <Tag>{p ? p.roleLabel : '演示角色'}</Tag>;
}

export function ModalFormFooter(props: { formId: string; okText?: string; onCancel: () => void }) {
  return (
    <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
      <Button onClick={props.onCancel}>取消</Button>
      <Button type="primary" htmlType="submit" form={props.formId}>{props.okText ?? '保存'}</Button>
    </Space>
  );
}

