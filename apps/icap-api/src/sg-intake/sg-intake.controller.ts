// 新加坡前置区回传入站端点（机器入站：HMAC 校验，不走会话；鉴权在 service.verifySignature）。
// - POST /sg-intake/inquiry    境外询盘 → inquiry_raw → 权威三道关（accepted 分派 / review 人工 / rejected 废单）
// - POST /sg-intake/diligence  境外背调取证 → 写入既有背调报告（报告落库保存），原始数据不落广州
import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import type { SgFerryDiligencePayload, SgFerryInquiryPayload } from '@icap/domain';
import { SgIntakeService } from './sg-intake.service.js';

type RawBodyReq = Request & { rawBody?: Buffer };

/** 签名原文：优先取 body-parser 保留的 rawBody；缺失时按 SG 侧同一序列化口径重建。 */
function rawOf(req: RawBodyReq, body: unknown): string {
  const raw = req.rawBody;
  if (raw && raw.length > 0) return raw.toString('utf8');
  return JSON.stringify(body ?? {});
}

@Controller('sg-intake')
export class SgIntakeController {
  constructor(private readonly intake: SgIntakeService) {}

  @Post('inquiry')
  async inquiry(@Body() body: SgFerryInquiryPayload, @Req() req: RawBodyReq): Promise<unknown> {
    this.intake.verifySignature({
      rawBody: rawOf(req, body),
      timestamp: req.header('x-sg-timestamp'),
      signature: req.header('x-sg-signature'),
    });
    return this.intake.intakeInquiry(body);
  }

  @Post('diligence')
  async diligence(@Body() body: SgFerryDiligencePayload, @Req() req: RawBodyReq): Promise<unknown> {
    this.intake.verifySignature({
      rawBody: rawOf(req, body),
      timestamp: req.header('x-sg-timestamp'),
      signature: req.header('x-sg-signature'),
    });
    return this.intake.intakeDiligence(body);
  }
}
