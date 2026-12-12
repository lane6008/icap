// 登录页（M9-01）。POST /api/auth/login → 会话 cookie；首登强制改密、角色化跳转首页（M9-02）。
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { apiLogin, useSession, type SessionUser } from '../session.js';

// 登录落地页只由本系统的 9 个角色（icap_user_role.code）决定：owner / gm / system_admin / marketing_manager /
// sales_manager / sales_supervisor / sales_rep / ops_supervisor / ops_specialist。
// 与公司 HR 的 person 表无关：person 仅在初始化种子时用来推导初始角色，运行时的身份/权限一律取 icap_user / icap_user_role。
// 口径（2026-12-12 改版）：一线岗与主管/经理落到**本部门工作台**（市场线→市场工作台、销售线→销售工作台），
// 经理/主管的待审批待办就在本部门工作台的「下属升级 / 待我处理」区，不再统一进管理工作台；
// system_admin → admin工作台（仅它可见）；owner / gm → BI 看板（M4 一级模块）。
const ROLE_HOME: Record<string, string> = {
  owner: '/app/M4/funnel',
  gm: '/app/M4/funnel',
  system_admin: '/app/M1/today-admin',
  marketing_manager: '/app/M1/today-marketing',
  ops_supervisor: '/app/M1/today-marketing',
  ops_specialist: '/app/M1/today-marketing',
  sales_manager: '/app/M1/today-sales',
  sales_supervisor: '/app/M1/today-sales',
  sales_rep: '/app/M1/today-sales',
};

// 多角色（含兼任）时的优先级（取靠前的角色决定首页）：老板/总经理 > admin > 销售线 > 市场线。
const ROLE_PRIORITY = ['owner', 'gm', 'system_admin', 'sales_manager', 'sales_supervisor', 'sales_rep', 'marketing_manager', 'ops_supervisor', 'ops_specialist'];

/** 角色化跳转首页（M9-02）：owner/gm→BI 看板；system_admin→admin工作台；市场线→市场工作台；销售线→销售工作台。 */
export function homeRouteFor(user: SessionUser): string {
  const roles = user.roles ?? [];
  for (const r of ROLE_PRIORITY) {
    if (roles.includes(r)) return ROLE_HOME[r]!;
  }
  return '/app/M1/today-marketing';
}

export function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { user, isLoading } = useSession();

  if (isLoading) return null;
  if (user) return <Navigate to={user.mustChangePassword ? '/change-password' : homeRouteFor(user)} replace />;

  const onFinish = async (values: { username: string; password: string }) => {
    setError(null);
    setLoading(true);
    try {
      const { user: u } = await apiLogin(values.username, values.password);
      navigate(u.mustChangePassword ? '/change-password' : homeRouteFor(u), { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="icap-login-wrap">
      <div className="icap-login-card">
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 12, letterSpacing: '0.1em', color: '#1677ff', fontWeight: 700 }}>ICAP</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#1f2329' }}>外贸询盘转化智能平台</div>
          <div style={{ fontSize: 12, color: '#8a9099' }}>请使用管理员下发的账号与临时密码登录</div>
        </div>
        {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
        <Form layout="vertical" onFinish={onFinish}>
          <Form.Item name="username" label="账号" rules={[{ required: true, message: '请输入账号' }]}>
            <Input autoComplete="username" placeholder="登录账号" />
          </Form.Item>
          <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password autoComplete="current-password" placeholder="密码 / 临时密码" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            登录
          </Button>
        </Form>
      </div>
    </div>
  );
}
