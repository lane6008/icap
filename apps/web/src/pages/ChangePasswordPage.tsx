// 首登强制改密页（对应 M10-02 密码修改：改密前会话仅放行改密页）。弱口令校验由后端裁决。
import { Alert, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { apiChangePassword, useSession } from '../session.js';
import { homeRouteFor } from './LoginPage.js';

export function ChangePasswordPage() {
  const { user, isLoading, refetch } = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (isLoading) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.mustChangePassword) return <Navigate to={homeRouteFor(user)} replace />;

  const onFinish = async (v: { currentPassword: string; newPassword: string; confirm: string }) => {
    setError(null);
    if (v.newPassword !== v.confirm) {
      setError('两次输入的新密码不一致');
      return;
    }
    setLoading(true);
    try {
      await apiChangePassword(v.currentPassword, v.newPassword);
      const r = await refetch();
      const u = r.data?.user;
      navigate(u && u.mustChangePassword ? '/change-password' : u ? homeRouteFor(u) : '/login', { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="icap-login-wrap">
      <div className="icap-login-card">
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, letterSpacing: '0.1em', color: '#1677ff', fontWeight: 700 }}>账户安全</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: '#1f2329' }}>首次登录，请修改密码</div>
          <div style={{ fontSize: 12, color: '#8a9099' }}>≥6 位、非字典词、不同于临时密码与最近 5 个历史密码</div>
        </div>
        {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}
        <Form layout="vertical" onFinish={onFinish}>
          <Form.Item name="currentPassword" label="当前密码" rules={[{ required: true, message: '请输入当前密码' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="newPassword" label="新密码" rules={[{ required: true, message: '请输入新密码' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item name="confirm" label="确认新密码" rules={[{ required: true, message: '请再次输入新密码' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            修改并进入
          </Button>
        </Form>
      </div>
    </div>
  );
}
