// 三层布局壳：顶部白条 + 左侧窄图标一级导航 + 二级左栏子导航 + 内容区（Outlet）。
// 视觉沿用 UI 参考「共享视觉语言」；结构映射思维导图 V2.0 功能模块 M1–M11（编号即 MENU 数组顺序）。
import {
  BarChartOutlined,
  BookOutlined,
  ControlOutlined,
  DashboardOutlined,
  FunnelPlotOutlined,
  InboxOutlined,
  LockOutlined,
  LogoutOutlined,
  RightOutlined,
  SendOutlined,
  SettingOutlined,
  TeamOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import { Badge, Input } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { Navigate, Outlet, useNavigate, useParams } from 'react-router-dom';
import { MENU, findModule, type MenuLeaf, type MenuModule } from '../nav/menu.js';
import { canSeeItem } from '../nav/permMatrix.js';
import { homeRouteFor } from '../pages/LoginPage.js';
import { apiLogout, useSession } from '../session.js';
import './layout.css';

const ICONS: Record<string, ReactNode> = {
  dashboard: <DashboardOutlined />,
  inbox: <InboxOutlined />,
  funnel: <FunnelPlotOutlined />,
  chart: <BarChartOutlined />,
  team: <TeamOutlined />,
  control: <ControlOutlined />,
  book: <BookOutlined />,
  setting: <SettingOutlined />,
  lock: <LockOutlined />,
  send: <SendOutlined />,
  toolbox: <ToolOutlined />,
};

export function AppLayout() {
  const { moduleKey, itemKey } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, permMenu, isLoading } = useSession();
  const module = findModule(moduleKey) ?? MENU[0]!;

  // 无模块参数时按角色落地首页（M9-08）。
  useEffect(() => {
    if (!moduleKey && user) navigate(homeRouteFor(user), { replace: true });
  }, [moduleKey, navigate, user]);

  // 浏览器标签页标题只放「页面名 · 模块名」，不带编号（V2.0b 编号收敛）。
  // 必须放在任何提前 return 之前（React Hooks 规则）。
  useEffect(() => {
    const leaf = module.items.find((i) => i.key === itemKey) ?? module.items[0];
    document.title = leaf ? `${leaf.title} · ${module.title} · ICAP` : 'ICAP · 外贸询盘转化智能平台';
  }, [module, itemKey]);

  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;

  // 二级/一级导航按「生效权限矩阵」实时判定（M9-03 可在线编辑）：
  //  · 覆盖来自 /auth/me.permMenu（icap_setting）；缺省回落 nav/permMatrix 的代码默认（含 system_admin/gm/owner 全开）。
  //  · 可见 = 任一本人角色该格 visible。
  const leafKey = (m: MenuModule, it: MenuLeaf) => `${m.key}.${it.key}`;
  const canSee = (it: MenuLeaf) => canSeeItem(permMenu ?? null, user.roles, leafKey(module, it));
  const canSeeModule = (m: MenuModule) => canSeeItem(permMenu ?? null, user.roles, m.key);
  const items = module.items.filter(canSee);
  const activeItem = items.find((i) => i.key === itemKey) ?? items[0];

  // 直接访问越权一级模块：回落到本人角色首页。
  if (moduleKey && !canSeeModule(module)) return <Navigate to={homeRouteFor(user)} replace />;

  // 直接访问同模块内不可见的二级页（URL 深链，如会签人打 /app/M5/customers）：
  // 回落到本模块首个可见叶子；整模块无可见叶子则回落本人首页。
  // 不加本层兜底时子导航虽已过滤，但内容区仍会渲染该页（仅靠后端 403 兜底，页面会闪空态）。
  if (itemKey && !items.some((i) => i.key === itemKey)) {
    const fallback = items[0];
    return (
      <Navigate to={fallback ? `/app/${module.key}/${fallback.key}` : homeRouteFor(user)} replace />
    );
  }

  return (
    <div className="icap-shell">
      <div className="icap-topbar">
        <div className="brand">
          <b>ICAP</b>
          <span>外贸询盘转化智能平台</span>
        </div>
        <div className="module-name">{module.title}</div>
        <Input.Search placeholder="全局搜索（询盘 / 客户 / 单据）" style={{ width: 360 }} disabled />
        <div className="spacer" />
        <div className="user">
          <span>{user.displayName}</span>
          <a
            onClick={async () => {
              await apiLogout();
              // 清掉 ['me'] 等缓存，否则 LoginPage 读到 30s staleTime 内的旧 user 会被立即弹回应用内。
              queryClient.clear();
              navigate('/login', { replace: true });
            }}
          >
            <LogoutOutlined /> 退出
          </a>
        </div>
      </div>

      <div className="icap-body">
        {/* 一级：窄图标主导航 */}
        <nav className="icap-rail">
          {MENU.filter(canSeeModule).map((m) => (
            <div
              key={m.key}
              className={`rail-item${m.key === module.key ? ' active' : ''}`}
              onClick={() => {
                const first = m.items.find((it) => canSeeItem(permMenu ?? null, user.roles, `${m.key}.${it.key}`)) ?? m.items[0]!;
                navigate(`/app/${m.key}/${first.key}`);
              }}
              title={m.navTitle ?? m.title}
            >
              {m.key === 'M1' ? <Badge className="rail-badge" count={0} size="small" /> : null}
              {ICONS[m.icon]}
              <span>{m.navTitle ?? m.title}</span>
            </div>
          ))}
        </nav>

        {/* 二级：左栏子导航 */}
        <aside className="icap-subnav">
          <div className="sub-title">{module.title}</div>
          {/* 一级模块编号只出现在本说明文字开头（全页面仅此处与三级页面说明文字两处带编号） */}
          <div className="sub-desc">
            <span className="desc-code">{module.key}</span>
            {module.desc}
          </div>
          {items.map((it) => (
            <div
              key={it.key}
              className={`sub-item${it.key === activeItem?.key ? ' active' : ''}`}
              onClick={() => navigate(`/app/${module.key}/${it.key}`)}
            >
              {it.title}
              <RightOutlined style={{ marginLeft: 'auto', fontSize: 11, color: '#c9cdd4' }} />
            </div>
          ))}
        </aside>

        {/* 内容区 */}
        <main className="icap-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
