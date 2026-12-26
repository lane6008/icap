// 会签人管理端点（M5-04，原「会签人登记」页整体迁入，路径与能力口径不变）。写操作仅 setting:edit（system_admin）。
// - GET    /system/signers              会签人列表（本页登记 + M6-09 授权/委托同步行；登录态可读）
// - GET    /system/signers/person-options  人员候选（person 有效人员 + 部门 + 飞书 open_id + 在池标记），表单人员下拉直选用
// - GET    /system/signers/item-options    系统中会签事项候选（approval_item kind=countersign）
// - GET    /system/signers/candidates      M6-09 会签人候选池（本页已启用登记人员去重，含 deptId 部门级联）
// - GET    /system/signers/user-options    启用系统账号下拉（含 deptId，供委托 / 上级 / 飞书等先选部门再选人员）
// - POST   /system/signers              新增会签人登记（setting:edit）
// - PATCH  /system/signers/:id          修改本页登记行（setting:edit）
// - DELETE /system/signers/:id          软删本页登记行（setting:edit）
import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../auth/permission.guard.js';
import { RequireCapability } from '../auth/capability.decorator.js';
import { QuotationSignerService, SIGNER_FUNCTION_LABELS, type SignerInput } from './quotation-signer.service.js';

@Controller('system/signers')
@UseGuards(PermissionGuard)
export class QuotationSignerController {
  constructor(private readonly svc: QuotationSignerService) {}

  @Get()
  list(): Promise<Record<string, unknown>[]> {
    return this.svc.listAll();
  }

  @Get('options')
  options(): { value: string; label: string }[] {
    return Object.entries(SIGNER_FUNCTION_LABELS).map(([value, label]) => ({ value, label }));
  }

  @Get('person-options')
  personOptions(): Promise<Record<string, unknown>[]> {
    return this.svc.personOptions();
  }

  @Get('item-options')
  itemOptions(): Promise<{ value: string; label: string }[]> {
    return this.svc.itemOptions();
  }

  @Get('candidates')
  candidates(): Promise<Record<string, unknown>[]> {
    return this.svc.candidates();
  }

  @Get('user-options')
  userOptions(): Promise<{ value: string; label: string; deptId: number; department: string; name: string; username: string }[]> {
    return this.svc.userOptions();
  }

  @Post()
  @RequireCapability('setting:edit')
  create(@Body() body: SignerInput): Promise<{ items: Record<string, unknown>[] }> {
    return this.svc.create(body);
  }

  @Patch(':id')
  @RequireCapability('setting:edit')
  update(@Param('id') id: string, @Body() body: SignerInput): Promise<Record<string, unknown>> {
    return this.svc.update(Number(id), body);
  }

  @Delete(':id')
  @RequireCapability('setting:edit')
  remove(@Param('id') id: string): Promise<{ ok: boolean }> {
    return this.svc.remove(Number(id));
  }
}
