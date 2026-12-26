// 登录页（M10 账户与安全的入口页，不占二级菜单号）：账号密码登录 + 登录页自助密码找回（临时密码经飞书私聊直发本人，见 M11-03）；
// 首登强制改密、角色化跳转首页（已归 M9-08）。
import { Alert, Button, Form, Input, Modal, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { apiForgotPassword, apiLogin, useSession, type SessionUser } from '../session.js';

// 登录落地页只由本系统的 10 个角色（icap_user_role.code）决定：owner / gm / system_admin / marketing_manager /
// sales_manager / sales_supervisor / sales_rep / ops_supervisor / ops_specialist / signer。
// 与公司 HR 的 person 表无关：person 仅在初始化种子时用来推导初始角色，运行时的身份/权限一律取 icap_user / icap_user_role。
// 口径（2026-12-12 改版）：一线岗与主管/经理落到**本部门工作台**（市场线→市场工作台、销售线→销售工作台），
// 经理/主管的待审批待办就在本部门工作台的「下属升级 / 待我处理」区，不再统一进管理工作台；
// system_admin → admin工作台（仅它可见）；owner / gm → BI 看板（M4 一级模块）。
const ROLE_HOME: Record<string, string> = {
  owner: '/app/M4/overview',
  gm: '/app/M4/overview',
  system_admin: '/app/M1/today-admin',
  marketing_manager: '/app/M1/today-marketing',
  ops_supervisor: '/app/M1/today-marketing',
  ops_specialist: '/app/M1/today-marketing',
  sales_manager: '/app/M1/today-sales',
  sales_supervisor: '/app/M1/today-sales',
  sales_rep: '/app/M1/today-sales',
  signer: '/app/M1/signer-workbench',
};

// 多角色（含兼任）时的优先级（取靠前的角色决定首页）：老板/总经理 > admin > 销售线 > 市场线 > 会签人。
const ROLE_PRIORITY = ['owner', 'gm', 'system_admin', 'sales_manager', 'sales_supervisor', 'sales_rep', 'marketing_manager', 'ops_supervisor', 'ops_specialist', 'signer'];

/**
 * 角色化跳转首页（M9-08）：owner/gm→BI 看板；system_admin→admin工作台；市场线→市场工作台；销售线→销售工作台。
 * routes 为服务端下发的在线覆盖（M9「角色化跳转首页」页维护，含缺省补全）；未拿到时回落本文件内置默认。
 */
export function homeRouteFor(user: SessionUser, routes?: Record<string, string> | null): string {
  const roles = user.roles ?? [];
  for (const r of ROLE_PRIORITY) {
    if (roles.includes(r)) return routes?.[r] ?? ROLE_HOME[r]!;
  }
  return '/app/M1/today-marketing';
}

export function LoginPage() {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // 密码找回弹窗（免登录）：只提交登录名，临时密码由后端经飞书私聊直发本人
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotDone, setForgotDone] = useState<string | null>(null);
  const [forgotForm] = Form.useForm<{ username: string }>();
  const navigate = useNavigate();
  const { user, homeRoutes, isLoading } = useSession();

  if (isLoading) return null;
  if (user) return <Navigate to={user.mustChangePassword ? '/change-password' : homeRouteFor(user, homeRoutes)} replace />;

  const onFinish = async (values: { username: string; password: string }) => {
    setError(null);
    setLoading(true);
    try {
      const { user: u, homeRoutes: routes } = await apiLogin(values.username, values.password);
      navigate(u.mustChangePassword ? '/change-password' : homeRouteFor(u, routes), { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const openForgot = () => {
    setForgotError(null);
    setForgotDone(null);
    forgotForm.resetFields();
    setForgotOpen(true);
  };

  const submitForgot = async (values: { username: string }) => {
    setForgotError(null);
    setForgotDone(null);
    setForgotLoading(true);
    try {
      setForgotDone(await apiForgotPassword(values.username));
    } catch (e) {
      setForgotError((e as Error).message);
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <div className="icap-login-wrap">
      <div className="icap-login-card">
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 12, letterSpacing: '0.1em', color: '#1677ff', fontWeight: 700 }}>ICAP</div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#1f2329' }}>外贸询盘转化智能平台</div>
          <div style={{ fontSize: 12, color: '#8a9099' }}>请使用管理员下发的账号与临时密码登录；忘记密码可自助找回</div>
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
          <div style={{ marginTop: 10, textAlign: 'center' }}>
            <Button type="link" size="small" onClick={openForgot}>
              忘记密码？自助找回（飞书私聊直发临时密码）
            </Button>
          </div>
        </Form>
      </div>
      <Modal
        open={forgotOpen}
        onCancel={() => setForgotOpen(false)}
        onOk={() => forgotForm.submit()}
        okText="发送临时密码"
        cancelText="关闭"
        confirmLoading={forgotLoading}
        destroyOnHidden
        centered
        title="密码找回"
      >
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          输入登录账号，系统将生成一次性临时密码并通过飞书私聊发送给您本人；收到后请立即登录并修改密码（24 小时内有效）。
        </Typography.Paragraph>
        {forgotError ? <Alert type="error" showIcon message={forgotError} style={{ marginBottom: 12 }} /> : null}
        {forgotDone ? <Alert type="success" showIcon message={forgotDone} style={{ marginBottom: 12 }} /> : null}
        <Form form={forgotForm} layout="vertical" size="small" onFinish={(v) => void submitForgot(v)} preserve={false}>
          <Form.Item name="username" label="登录账号" rules={[{ required: true, message: '请输入登录账号' }]}>
            <Input autoComplete="username" placeholder="登录账号" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
