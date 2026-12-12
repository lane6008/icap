// ICAP 前端路由：/login、/change-password、/app 三层布局壳（一级/二级/内容区）。
import { ConfigProvider, App as AntApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { setUnauthorizedHandler } from './api.js';
import { AppLayout } from './layout/AppLayout.js';
import { findModule } from './nav/menu.js';
import { ChangePasswordPage } from './pages/ChangePasswordPage.js';
import { FeaturePage } from './pages/FeaturePage.js';
import { LoginPage } from './pages/LoginPage.js';

/** 全局 401 兜底：会话失效时（缓存已由 api.ts 清空）软跳登录页。 */
function AuthBoundary() {
  const navigate = useNavigate();
  useEffect(() => {
    setUnauthorizedHandler(() => navigate('/login', { replace: true }));
    return () => setUnauthorizedHandler(null);
  }, [navigate]);
  return null;
}

/** 仅一级模块、无二级项时，重定向到该模块首个子页。 */
function ModuleRedirect() {
  const { moduleKey } = useParams();
  const m = findModule(moduleKey);
  if (!m) return <Navigate to="/app/M1/today-marketing" replace />;
  return <Navigate to={`/app/${m.key}/${m.items[0]!.key}`} replace />;
}

export function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <AntApp>
        <AuthBoundary />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route path="/app" element={<AppLayout />}>
            <Route index element={<Navigate to="/app/M1/today-marketing" replace />} />
            <Route path=":moduleKey" element={<ModuleRedirect />} />
            <Route path=":moduleKey/:itemKey" element={<FeaturePage />} />
          </Route>
          <Route path="/" element={<Navigate to="/app/M1/today-marketing" replace />} />
          <Route path="*" element={<Navigate to="/app/M1/today-marketing" replace />} />
        </Routes>
      </AntApp>
    </ConfigProvider>
  );
}
