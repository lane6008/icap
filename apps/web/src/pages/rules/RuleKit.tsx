// M6 规则页统一排版件（编号小节卡 / 参数行 / 只读纪律行 / 保存条 / 统一口径脚注）。
// 目的：把「设置项 + 口径说明」收敛成一套对齐的行式布局——左列参数名、右列控件与一句浅色口径，
// 避免各规则页各自堆长段落、保存按钮与状态标签散落造成的版式散乱（样式见 layout.css `.rule-*`）。
// 纪律：说明一律浅色小字（不用蓝框 Alert 承载说明）；可改项与只读项分区；每页底部一句统一的权限/审计口径。
import { Alert, Button, Card, Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';

/** 规则类接口统一错误话术（403/401 翻译成人话，其余原样）。 */
export function ruleErrText(e: unknown): string {
  const err = e as { message?: string; status?: number };
  if (err?.status === 403) return `无权访问（当前角色缺少「业务规则查看/编辑」权限）：${err.message ?? '403'}`;
  if (err?.status === 401) return '会话失效，请重新登录。';
  return err?.message ?? '请求失败';
}

/**
 * 编号小节卡：三级功能点编号（`M6-0X-0Y`，与页头功能点编号条同源）+ 中文标题 + 可改/只读标记，右上角放本节动作（保存按钮等）。
 * `note` 只写一句浅色口径（长说明拆到各行，不在卡头堆段落）。
 */
export function RuleSection({
  no,
  title,
  mode = 'edit',
  note,
  extra,
  children,
}: {
  no: string;
  title: string;
  mode?: 'edit' | 'readonly';
  note?: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card
      size="small"
      className="rule-sec"
      style={{ marginBottom: 16 }}
      title={
        <span className="rule-sec-head">
          <span className="rule-sec-num">{no}</span>
          <span className="rule-sec-title">{title}</span>
          <Tag color={mode === 'edit' ? 'blue' : 'default'}>{mode === 'edit' ? '可修改' : '只读'}</Tag>
        </span>
      }
      extra={extra}
    >
      {note ? <div className="rule-sec-note">{note}</div> : null}
      <div className="rule-fields">{children}</div>
    </Card>
  );
}

/** 参数行：左列参数名，右列控件 + 一句浅色口径（控件横向撑满右列，多行天然对齐）。 */
export function RuleField({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="rule-field">
      <div className="rule-field-label">{label}</div>
      <div>
        <div className="rule-field-control">{children}</div>
        {hint ? <div className="rule-field-hint">{hint}</div> : null}
      </div>
    </div>
  );
}

/** 只读行：左列名称（可带状态标签），右列一句说明——用于「判定纪律 / 合规强制项」清单。 */
export function RuleNoteRow({ label, tag, text }: { label: ReactNode; tag?: ReactNode; text: ReactNode }) {
  return (
    <div className="rule-field rule-field-plain">
      <div className="rule-field-label">
        {label}
        {tag}
      </div>
      <div className="rule-field-hint">{text}</div>
    </div>
  );
}

/** 只读纪律清单（后端恒定执行，界面不给开关）。 */
export function RuleDiscipline({ items }: { items: { label: string; hint: string }[] }) {
  return (
    <>
      {items.map((it) => (
        <RuleNoteRow key={it.label} label={it.label} tag={<Tag color="green">强制</Tag>} text={it.hint} />
      ))}
    </>
  );
}

/** 版本/启用状态标签组（各页统一措辞，避免「已自定义 / 当前为系统默认 / 未启用」各写一套）。 */
export function RuleVersionTags({ isDefault, updatedAt, active }: { isDefault: boolean; updatedAt?: string | null; active?: boolean }) {
  return (
    <Space size={6} wrap>
      {isDefault ? (
        <Tag>当前为系统默认</Tag>
      ) : (
        <Tag color="blue">已自定义{updatedAt ? ` · ${new Date(updatedAt).toLocaleString('zh-CN')}` : ''}</Tag>
      )}
      {active === false ? <Tag color="orange">规则未启用</Tag> : null}
    </Space>
  );
}

/** 保存结果回显：有告警走黄条逐条列出（非法项已回落默认），否则绿条写明生效口径。 */
export function RuleSaveResult({ warnings, summary }: { warnings: string[]; summary: ReactNode }) {
  return (
    <Alert
      style={{ marginTop: 12 }}
      type={warnings.length ? 'warning' : 'success'}
      showIcon
      message="已保存并生效"
      description={
        warnings.length ? (
          <ul className="rule-warn-list">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : (
          summary
        )
      }
    />
  );
}

/** 整页保存条：左状态标签、右保存按钮（多项共用一次保存时用；单项保存放小节右上角）。 */
export function RuleSaveBar({
  saveText,
  onSave,
  pending = false,
  disabled = false,
  disabledHint,
  tags,
  error,
  saved,
  showSave = true,
}: {
  saveText: string;
  onSave: () => void;
  pending?: boolean;
  disabled?: boolean;
  disabledHint?: ReactNode;
  tags?: ReactNode;
  error?: string | null;
  saved?: ReactNode;
  showSave?: boolean;
}) {
  return (
    <>
      <div className="rule-savebar">
        <div>{tags}</div>
        <Space size={12} wrap>
          {disabled && disabledHint ? (
            <Typography.Text type="warning" style={{ fontSize: 12 }}>
              {disabledHint}
            </Typography.Text>
          ) : null}
          {showSave ? (
            <Button type="primary" loading={pending} disabled={disabled} onClick={onSave}>
              {saveText}
            </Button>
          ) : null}
        </Space>
      </div>
      {error ? <Alert style={{ marginBottom: 16 }} type="error" showIcon message={error} /> : null}
      {saved ? <div style={{ marginTop: -4, marginBottom: 16 }}>{saved}</div> : null}
    </>
  );
}

/** 小节内保存按钮（放卡片右上角，与本节内容同处视线）。 */
export function RuleSectionSave({ text, onSave, pending = false, disabled = false, show = true }: { text: string; onSave: () => void; pending?: boolean; disabled?: boolean; show?: boolean }) {
  if (!show) return null;
  return (
    <Button size="small" type="primary" loading={pending} disabled={disabled} onClick={onSave}>
      {text}
    </Button>
  );
}

/** 页脚一句统一口径：权限、生效时机、审计留痕（各页不再重复写在每张卡里）。 */
export function RuleFooterNote({ children }: { children: ReactNode }) {
  return <div className="rule-footer-note">{children}</div>;
}
