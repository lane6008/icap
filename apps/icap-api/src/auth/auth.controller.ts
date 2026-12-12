import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService, AuthError } from './auth.service.js';
import { PermissionAdminService } from './permission-admin.service.js';
import { loginDto, changePwdDto } from './dto.js';

const SESSION_COOKIE = 'icap_session';

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly permAdmin: PermissionAdminService,
  ) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res() res: Response): Promise<void> {
    const parsed = loginDto.safeParse(body);
    if (!parsed.success) throw new AuthError('VALIDATION', '参数不合法');
    try {
      const { token, user, csrfToken } = await this.auth.login(
        parsed.data.username,
        parsed.data.password,
        req.ip,
        req.headers['user-agent'],
      );
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/`);
      res.json({ user, csrfToken });
    } catch (e) {
      if (e instanceof AuthError) {
        res.status(e.code === 'ACCOUNT_LOCKED' ? 423 : 401).json({ code: e.code, message: e.message });
        return;
      }
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res() res: Response): Promise<void> {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) await this.auth.logout(token);
    res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0`);
    res.status(204).end();
  }

  @Get('me')
  async me(@Req() req: Request & { user?: unknown }) {
    // permMenu：菜单可见性在线覆盖（null=未自定义，前端回落代码默认）。改即随下次 /auth/me 生效。
    const permMenu = req.user ? await this.permAdmin.getMenuOverride() : null;
    return { user: req.user ?? null, permMenu };
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(
    @Body() body: unknown,
    @Req() req: Request & { user?: { userId: number } },
    @Res() res: Response,
  ): Promise<void> {
    if (!req.user) {
      res.status(401).json({ code: 'UNAUTHENTICATED' });
      return;
    }
    const parsed = changePwdDto.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ code: 'VALIDATION', message: '参数不合法' });
      return;
    }
    try {
      await this.auth.changePassword(req.user.userId, parsed.data.currentPassword, parsed.data.newPassword);
      res.status(204).end();
    } catch (e) {
      if (e instanceof AuthError) {
        res.status(400).json({ code: e.code, message: e.message });
        return;
      }
      throw e;
    }
  }
}
