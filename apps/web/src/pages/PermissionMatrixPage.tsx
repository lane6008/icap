// 权限矩阵编辑器（M8-04）：角色视角 + 功能视角，双维度（菜单页面可见/可操作 + 后端能力可操作）。
// 默认=目前已实现的权限定义（菜单来自 nav/permMatrix 的 DEFAULT_MENU，能力来自 icap_role_permission_default 快照）。
// 保存即写库并实时生效（能力→接口鉴权；菜单→导航）；「恢复默认设置」整体回退并取消全部修改；「放弃修改」丢弃未保存编辑。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReactElement } from 'react';
import { Alert, Button, Card, Collapse, Popconfirm, Select, Space, Switch, Table, Tabs, Tag, Typography, message } from 'antd';
import { apiGet, apiPost, apiPut } from '../api.js';
import { useSession } from '../session.js';
import { queryClient } from '../queryClient.js';
import { DEFAULT_MENU, MENU_ITEMS, ROLE_CODES, canOperateItem } from '../nav/permMatrix.js';
import type { MenuMatrix, PermCell } from '../nav/permMatrix.js';
import { OpsPage } from './ops/OpsPage.js';
import { M8_SPECS } from '../nav/specs/system.js';

interface GrantCell {
  effect: 'allow' | 'deny';
  scope: string;
}
interface MatrixView {
  roles: { code: string; name: string }[];
  capabilities: string[];
  grants: Record<string, Record<string, GrantCell>>;
  defaults: Record<string, Record<string, GrantCell>>;
  menuOverride: MenuMatrix | null;
}
interface CapabilityEdit {
  roleCode: string;
  capability: string;
  operable: boolean;
}
type CapGrid = Record<string, Record<string, boolean>>;
type Tri = 'hidden' | 'view' | 'manage';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const toTri = (c: PermCell | undefined): Tri => (!c || !c.visible ? 'hidden' : !c.operable ? 'view' : 'manage');
const fromTri = (t: Tri): PermCell =>
  t === 'hidden' ? { visible: false, operable: false } : t === 'view' ? { visible: true, operable: false } : { visible: true, operable: true };

const TRI_OPTIONS = [
  { value: 'hidden', label: '不可见' },
  { value: 'view', label: '可见不可操作' },
  { value: 'manage', label: '可见可操作' },
];

// 能力域前缀 → 中文分组标签（缺省回落原前缀）。
const DOMAIN_LABELS: Record<string, string> = {
  inquiry: '询盘', draft: '草稿跟进', quotation: '报价', won: '赢单', funnel: '漏斗',
  customer: '客户', knowledge: '知识库', assign: '分派', ownership: '归属', publicsea: '公海',
  workbench: '工作台', dashboard: '经营看板', analytics: '统计分析', advisory: '预警建议', diligence: '背调',
  review: '复核', consent: '合规同意', compliance: '跨境合规', ferry: '数据摆渡', guardrail: '安全护栏',
  rule: '业务规则',
  risk_gate: '风险闸门', circuit_breaker: '熔断', snapshot: '快照回滚', audit: '审计', notify: '通知',
  feishu: '飞书集成', calendar: '工作日历', data: '数据导入', channel: '渠道', source: '数据源',
  collection: '采集', identity: '身份', user: '用户', role: '角色', duty_tag: '职能标签',
  setting: '系统设置', dbcheck: '数据库自检', background: '背调', message: '消息', countersign: '会签',
  password: '密码', agent_policy: 'Agent 策略', risk: '风控',
};
const domainOf = (cap: string): string => cap.split(':')[0] ?? cap;
const domainLabel = (cap: string): string => DOMAIN_LABELS[domainOf(cap)] ?? domainOf(cap);

// 用覆盖（若有）叠加默认，产出「完整生效矩阵」（每个角色 × 每个功能项都有格）。
function buildMenuWithOverride(override: MenuMatrix | null): MenuMatrix {
  const out: MenuMatrix = {};
  for (const role of ROLE_CODES) {
    const cells: Record<string, PermCell> = {};
    for (const item of MENU_ITEMS) {
      cells[item.itemKey] = clone(override?.[role]?.[item.itemKey] ?? DEFAULT_MENU[role]?.[item.itemKey] ?? { visible: false, operable: false });
    }
    out[role] = cells;
  }
  return out;
}

function buildCapGrid(mv: MatrixView): CapGrid {
  const out: CapGrid = {};
  for (const role of ROLE_CODES) {
    out[role] = {};
    for (const cap of mv.capabilities) out[role][cap] = mv.grants[role]?.[cap]?.effect === 'allow';
  }
  return out;
}

export function PermissionMatrixPage(): ReactElement {
  const { user, permMenu } = useSession();
  const [view, setView] = useState<MatrixView | null>(null);
  const [menu, setMenu] = useState<MenuMatrix>({});
  const [menuInit, setMenuInit] = useState<MenuMatrix>({});
  const [cap, setCap] = useState<CapGrid>({});
  const [capInit, setCapInit] = useState<CapGrid>({});
  const [roleCode, setRoleCode] = useState<string>('marketing_manager');
  const [fnModule, setFnModule] = useState<string>('all');
  const [fnDomain, setFnDomain] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const canEdit = Boolean(user) && canOperateItem(permMenu ?? null, user?.roles ?? [], 'M8.permission');

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const mv = await apiGet<MatrixView>('/system/permission');
      const m = buildMenuWithOverride(mv.menuOverride);
      const c = buildCapGrid(mv);
      setView(mv);
      setMenu(m);
      setMenuInit(clone(m));
      setCap(c);
      setCapInit(clone(c));
    } catch (e) {
      message.error((e as Error).message ?? '加载权限矩阵失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const roleName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const r of view?.roles ?? []) map[r.code] = r.name;
    return map;
  }, [view]);

  const menuDirty = useMemo(() => JSON.stringify(menu) !== JSON.stringify(menuInit), [menu, menuInit]);
  const capDirty = useMemo(() => JSON.stringify(cap) !== JSON.stringify(capInit), [cap, capInit]);
  const dirty = menuDirty || capDirty;

  const setTri = (role: string, itemKey: string, tri: Tri): void =>
    setMenu((prev) => ({ ...prev, [role]: { ...prev[role], [itemKey]: fromTri(tri) } }));
  const setCapOp = (role: string, capability: string, operable: boolean): void =>
    setCap((prev) => ({ ...prev, [role]: { ...prev[role], [capability]: operable } }));

  const handleSave = async (): Promise<void> => {
    setBusy(true);
    try {
      await apiPut('/system/permission/menu', menu);
      const edits: CapabilityEdit[] = [];
      for (const role of ROLE_CODES) {
        for (const cap0 of view?.capabilities ?? []) {
          if ((cap[role]?.[cap0] ?? false) !== (capInit[role]?.[cap0] ?? false)) {
            edits.push({ roleCode: role, capability: cap0, operable: cap[role]?.[cap0] ?? false });
          }
        }
      }
      if (edits.length > 0) await apiPut('/system/permission/capabilities', { grants: edits });
      message.success(`已保存权限设置（能力改动 ${edits.length} 项）`);
      await load();
      // 刷新自身导航（新覆盖对本人角色即时生效）。
      queryClient.invalidateQueries({ queryKey: ['me'] });
      queryClient.invalidateQueries({ queryKey: ['ops'] });
    } catch (e) {
      message.error((e as Error).message ?? '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (): Promise<void> => {
    setBusy(true);
    try {
      await apiPost('/system/permission/reset', {});
      message.success('已恢复默认设置（取消全部修改）');
      await load();
      queryClient.invalidateQueries({ queryKey: ['me'] });
      queryClient.invalidateQueries({ queryKey: ['ops'] });
    } catch (e) {
      message.error((e as Error).message ?? '恢复默认失败');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !view) {
    return (
      <Card size="small">
        <Typography.Text type="secondary">加载权限矩阵…</Typography.Text>
      </Card>
    );
  }
  if (!view) return <Alert type="error" message="无法加载权限矩阵" description="请确认已登录且具备 setting:edit 能力。" />;

  const moduleFilter = MENU_ITEMS.filter((it) => fnModule === 'all' || it.moduleKey === fnModule);
  const capFilter = (view.capabilities ?? []).filter((c) => fnDomain === 'all' || domainOf(c) === fnDomain);

  // ── 角色视角：菜单 ──
  const roleMenuTable: ReactElement = (
    <Table
      size="small"
      pagination={false}
      rowKey="itemKey"
      dataSource={MENU_ITEMS}
      columns={[
        {
          title: '功能项',
          dataIndex: 'title',
          width: '40%',
          render: (_: unknown, r: (typeof MENU_ITEMS)[number]) =>
            r.type === 'module' ? (
              <b>
                {r.moduleKey} {r.title}
              </b>
            ) : (
              <span style={{ paddingLeft: 16, color: '#4e5969' }}>{r.title}</span>
            ),
        },
        {
          title: '可见 / 可操作',
          width: '20%',
          align: 'center',
          render: (_: unknown, r: (typeof MENU_ITEMS)[number]) => (
            <Select
              size="small"
              style={{ width: 150 }}
              disabled={!canEdit}
              value={toTri(menu[roleCode]?.[r.itemKey])}
              options={TRI_OPTIONS}
              onChange={(v: Tri) => setTri(roleCode, r.itemKey, v)}
            />
          ),
        },
        // 右侧留白列：与「功能项」列等宽，作为配重使「可见 / 可操作」列在卡片内水平居中。
        { title: '', width: '40%', render: (_: unknown, __: (typeof MENU_ITEMS)[number]) => null },
      ]}
    />
  );

  // ── 角色视角：能力 ──
  const roleCapTable: ReactElement = (
    <Table
      size="small"
      pagination={{ pageSize: 20, size: 'small' }}
      rowKey="cap"
      dataSource={(view.capabilities ?? []).map((c) => ({ cap: c }))}
      columns={[
        { title: '能力点（可操作）', dataIndex: 'cap', render: (c: string) => <span><Tag>{domainLabel(c)}</Tag>{c}</span> },
        {
          title: '允许',
          width: 90,
          render: (_: unknown, r: { cap: string }) => (
            <Switch size="small" disabled={!canEdit} checked={cap[roleCode]?.[r.cap] ?? false} onChange={(v) => setCapOp(roleCode, r.cap, v)} />
          ),
        },
      ]}
    />
  );

  // ── 功能视角：菜单（列=角色）──
  const fnMenuTable: ReactElement = (
    <Table
      size="small"
      pagination={false}
      scroll={{ x: 1100 }}
      rowKey="itemKey"
      dataSource={moduleFilter}
      columns={[
        {
          title: '功能项',
          fixed: 'left',
          width: 180,
          render: (_: unknown, r: (typeof MENU_ITEMS)[number]) =>
            r.type === 'module' ? (
              <b>{r.moduleKey} {r.title}</b>
            ) : (
              <span style={{ paddingLeft: 16, color: '#4e5969' }}>{r.title}</span>
            ),
        },
        ...ROLE_CODES.map((role) => ({
          title: (
            <span title={role}>
              {roleName[role] ?? role}
            </span>
          ),
          width: 120,
          render: (_: unknown, r: (typeof MENU_ITEMS)[number]) => (
            <Select
              size="small"
              style={{ width: 108 }}
              disabled={!canEdit}
              value={toTri(menu[role]?.[r.itemKey])}
              options={TRI_OPTIONS}
              onChange={(v: Tri) => setTri(role, r.itemKey, v)}
            />
          ),
        })),
      ]}
    />
  );

  // ── 功能视角：能力（列=角色）──
  const fnCapTable: ReactElement = (
    <Table
      size="small"
      pagination={{ pageSize: 30, size: 'small' }}
      scroll={{ x: 1100 }}
      rowKey="cap"
      dataSource={capFilter.map((c) => ({ cap: c }))}
      columns={[
        { title: '能力点', fixed: 'left', width: 220, render: (r: { cap: string }) => <span><Tag>{domainLabel(r.cap)}</Tag>{r.cap}</span> },
        ...ROLE_CODES.map((role) => ({
          title: roleName[role] ?? role,
          width: 96,
          render: (_: unknown, r: { cap: string }) => (
            <Switch size="small" disabled={!canEdit} checked={cap[role]?.[r.cap] ?? false} onChange={(v) => setCapOp(role, r.cap, v)} />
          ),
        })),
      ]}
    />
  );

  const roleView = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <div>
        <Typography.Text type="secondary">选择角色：</Typography.Text>{' '}
        <Select
          style={{ width: 220 }}
          value={roleCode}
          onChange={setRoleCode}
          options={ROLE_CODES.map((r) => ({ value: r, label: `${roleName[r] ?? r}（${r}）` }))}
        />
      </div>
      <Card size="small" title="菜单与页面（可见 / 可操作）">
        {roleMenuTable}
      </Card>
      <Card size="small" title="后端能力点（可操作）">
        {roleCapTable}
      </Card>
    </Space>
  );

  const functionView = (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Space>
        <Typography.Text type="secondary">模块：</Typography.Text>
        <Select
          style={{ width: 160 }}
          value={fnModule}
          onChange={setFnModule}
          options={[{ value: 'all', label: '全部模块' }, ...MENU_ITEMS.filter((i) => i.type === 'module').map((i) => ({ value: i.moduleKey, label: `${i.moduleKey} ${i.title}` }))]}
        />
        <Typography.Text type="secondary">能力域：</Typography.Text>
        <Select
          style={{ width: 160 }}
          value={fnDomain}
          onChange={setFnDomain}
          options={[
            { value: 'all', label: '全部能力域' },
            ...[...new Set((view.capabilities ?? []).map(domainOf))].map((d) => ({ value: d, label: DOMAIN_LABELS[d] ?? d })),
          ]}
        />
      </Space>
      <Card size="small" title="菜单与页面 × 角色（不可见 / 只读 / 可操作）">
        {fnMenuTable}
      </Card>
      <Card size="small" title="后端能力点 × 角色（允许操作）">
        {fnCapTable}
      </Card>
    </Space>
  );

  return (
    <div>
      <Card
        size="small"
        style={{ marginBottom: 16 }}
        title={
          <Space>
            <span>权限矩阵（角色 × 功能）</span>
            {dirty ? <Tag color="orange">有未保存修改</Tag> : <Tag color="green">已同步</Tag>}
          </Space>
        }
        extra={
          <Space>
            <Button size="small" disabled={!dirty || busy} onClick={() => { setMenu(clone(menuInit)); setCap(clone(capInit)); message.info('已放弃未保存修改'); }}>
              放弃修改
            </Button>
            <Popconfirm
              title="恢复默认设置？"
              description="将取消全部修改，把能力与菜单权限整体回退到系统当前实现的默认基线。"
              okText="确认恢复"
              cancelText="取消"
              onConfirm={() => void handleReset()}
              disabled={!canEdit || busy}
            >
              <Button size="small" danger disabled={!canEdit || busy}>
                恢复默认设置
              </Button>
            </Popconfirm>
            <Button size="small" type="primary" loading={busy} disabled={!canEdit || !dirty} onClick={() => void handleSave()}>
              保存
            </Button>
          </Space>
        }
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, margin: 0 }}>
          以「目前已实现的权限定义」为默认；从角色视角或功能视角逐项设置可见与可操作，保存后实时生效（菜单影响导航、能力影响接口鉴权）。
          system_admin 的「系统设置 / 权限设置」页与 setting:edit 能力被锁定，避免管理员自锁；如需彻底回退用「恢复默认设置」。
        </Typography.Paragraph>
      </Card>

      <Tabs
        defaultActiveKey="role"
        items={[
          { key: 'role', label: '角色视角', children: roleView },
          { key: 'function', label: '功能视角', children: functionView },
        ]}
      />

      <Collapse
        style={{ marginTop: 16 }}
        items={[
          {
            key: 'accounts',
            label: '账号开通与用户列表（沿用原权限设置页）',
            children: (
              <OpsPage
                spec={M8_SPECS['M8/permission']!}
                readOnly={!canEdit}
                userRoles={user?.roles ?? []}
                isFullAccess={Boolean(user?.roles?.some((r) => ['system_admin', 'gm', 'owner'].includes(r)))}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
