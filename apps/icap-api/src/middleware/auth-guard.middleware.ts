// 认证前置链中间件（M10 / WP-02A）。
// 顺序：会话校验（本中间件）→ 能力 + 范围（PermissionGuard，见 permission.guard.ts）→ 业务。
// 未登录访问业务接口一律 401；越能力/越范围 403 由守卫处理并入审计。
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AuthService } from '../auth/auth.service.js';

// 机器入站（官网 Webhook / 新加坡前置区回传）走共享密钥校验（控制器内），完整 HMAC/IP 白名单护栏见 WP-14。
// /auth/forgot-password 为登录页自助密码找回（免登录）：控制器内自带 IP 限流 + 账号冷却，且绝不回传明文。
const PUBLIC_PATHS = ['/health', '/auth/login', '/auth/logout', '/auth/forgot-password', '/ingest/webhook', '/sg-intake'];

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

@Injectable()
export class AuthGuardMiddleware implements NestMiddleware {
  constructor(private readonly auth: AuthService) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const url = ((req.originalUrl || req.url || '').split('?')[0] ?? '') as string;
    if (PUBLIC_PATHS.some((p) => url.endsWith(p) || url.includes(p + '/'))) return next();

    const token = parseCookies(req.headers.cookie)['icap_session'];
    const user = token ? await this.auth.verifySession(token) : null;
    if (!user) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: '未登录或会话失效' });
      return;
    }
    // 能力 + 范围判定由 PermissionGuard 在路由层按 @RequireCapability 执行（会话已保证）。
    (req as Request & { user?: unknown }).user = user;
    next();
  }
}
