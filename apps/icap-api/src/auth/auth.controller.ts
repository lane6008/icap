import { Body, Controller, Get, HttpCode, Logger, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { AuthService, AuthError } from './auth.service.js';
import { PermissionAdminService } from './permission-admin.service.js';
import { IdentityAdminService } from '../identity/identity-admin.service.js';
import { FeishuService } from '../feishu/feishu.service.js';
import { loginDto, changePwdDto, changeUsernameDto, forgotPwdDto } from './dto.js';

const SESSION_COOKIE = 'icap_session';

// 登录页自助找回防刷：同一 IP 60 秒内最多 5 次（对所有请求一致，不泄露账号是否存在）；
// 同一账号 60 秒内只重置一次（冷却期内静默返回同一文案，不重复生成临时密码）。
const FORGOT_WINDOW_MS = 60_000;
const FORGOT_MAX_PER_IP = 5;
const RESET_COOLDOWN_MS = 60_000;
const forgotHits = new Map<string, number[]>();

function allowForgot(ip: string): boolean {
  const now = Date.now();
  const hits = (forgotHits.get(ip) ?? []).filter((t) => now - t < FORGOT_WINDOW_MS);
  if (hits.length >= FORGOT_MAX_PER_IP) {
    forgotHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  forgotHits.set(ip, hits);
  return true;
}

/** 自助找回统一文案：账号不存在 / 未绑定飞书 / 冷却中一律只回这一句，不泄露账号状态。 */
const FORGOT_GENERIC_MESSAGE =
  '若该账号存在且已绑定飞书，临时密码已通过飞书私聊发送给您本人，请查收后登录并立即修改密码（24 小时内有效）。若 5 分钟内未收到，请联系系统管理员重置。';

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
  private readonly logger = new Logger('auth');

  constructor(
    private readonly auth: AuthService,
    private readonly permAdmin: PermissionAdminService,
    private readonly feishu: FeishuService,
    private readonly identity: IdentityAdminService,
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
      // homeRoutes：角色 → 登录跳转首页（在线覆盖，缺省映射已由服务端补全），前端登录后据此落地
      const homeRoutes = await this.identity.homeRoutes();
      res.json({ user, csrfToken, homeRoutes });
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
    // homeRoutes：角色 → 登录跳转首页（含缺省补全），供已登录状态下重新落地时使用
    const homeRoutes = req.user ? await this.identity.homeRoutes() : null;
    return { user: req.user ?? null, permMenu, homeRoutes };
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
      await this.#notifyPasswordChanged(req.user.userId);
      res.status(204).end();
    } catch (e) {
      if (e instanceof AuthError) {
        res.status(400).json({ code: e.code, message: e.message });
        return;
      }
      throw e;
    }
  }

  /** 本人自助改登录名：校验当前口令 + 组织内唯一；不撤销会话，改后请用新登录名登录。 */
  @Post('change-username')
  @HttpCode(200)
  async changeUsername(
    @Body() body: unknown,
    @Req() req: Request & { user?: { userId: number } },
    @Res() res: Response,
  ): Promise<void> {
    if (!req.user) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: '未登录或会话失效' });
      return;
    }
    const parsed = changeUsernameDto.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ code: 'VALIDATION', message: parsed.error.issues[0]?.message ?? '参数不合法' });
      return;
    }
    try {
      const out = await this.auth.changeUsername(req.user.userId, parsed.data.currentPassword, parsed.data.newUsername);
      res.json(out);
    } catch (e) {
      if (e instanceof AuthError) {
        res.status(400).json({ code: e.code, message: e.message });
        return;
      }
      throw e;
    }
  }

  /**
   * 登录页自助密码找回（免登录，登记在 AuthGuardMiddleware 的 PUBLIC_PATHS）。
   * 硬口径：① 绝不回传任何明文（否则知道登录名就能直接拿到密码）；
   *        ② 未绑定飞书 / 飞书通道未启用时绝不重置（临时密码无处可达会把账号锁死）；
   *        ③ 统一文案，不泄露账号是否存在、是否已绑定；
   *        ④ IP 级限流 + 账号级冷却，防刷。
   */
  @Post('forgot-password')
  @HttpCode(200)
  async forgotPassword(@Body() body: unknown, @Req() req: Request, @Res() res: Response): Promise<void> {
    const parsed = forgotPwdDto.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ code: 'VALIDATION', message: '请输入登录账号' });
      return;
    }
    if (!allowForgot(req.ip ?? 'unknown')) {
      res.status(429).json({ code: 'TOO_MANY_REQUESTS', message: '操作过于频繁，请 1 分钟后再试' });
      return;
    }
    if (!this.feishu.enabled) {
      // 环境级提示（与具体账号无关，不泄露账号状态）：没有投递通道时不能重置，否则账号锁死。
      res.status(503).json({ code: 'FEISHU_DISABLED', message: '飞书通道未启用，无法自助找回；请联系系统管理员重置密码' });
      return;
    }
    const target = await this.auth.findRecoverableUser(parsed.data.username);
    if (!target) {
      res.json({ ok: true, message: FORGOT_GENERIC_MESSAGE });
      return;
    }
    const binding = await this.feishu.resolveBinding(target.userId).catch(() => null);
    if (!binding?.openId) {
      res.json({ ok: true, message: FORGOT_GENERIC_MESSAGE });
      return;
    }
    if (target.lastResetAt && Date.now() - target.lastResetAt.getTime() < RESET_COOLDOWN_MS) {
      res.json({ ok: true, message: FORGOT_GENERIC_MESSAGE });
      return;
    }
    const { tempPassword } = await this.auth.requestReset(target.userId);
    // 明文到此为止：无论投递结果都不回传前端；投递失败仅服务端留日志，由管理员另行重置。
    const delivered = await this.feishu.deliverTempPassword(target.userId, tempPassword, randomUUID());
    if (!delivered.delivered) {
      this.logger.error(JSON.stringify({ event: 'forgot_password_deliver_failed', userId: target.userId }));
    }
    res.json({ ok: true, message: FORGOT_GENERIC_MESSAGE });
  }

  /** 改密成功后经飞书私聊通知本人（只发「已修改」，不含任何口令明文）；失败不影响改密结果。 */
  async #notifyPasswordChanged(userId: number): Promise<void> {
    const at = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
    try {
      await this.feishu.notifyUser(userId, {
        title: '【ICAP】登录密码已修改',
        body: `您的账号登录密码已于 ${at} 修改成功，原有登录会话已全部退出。如非本人操作，请立即联系系统管理员。`,
      });
    } catch (e) {
      this.logger.warn(`password changed notify failed: userId=${userId} ${(e as Error).message}`);
    }
  }
}
