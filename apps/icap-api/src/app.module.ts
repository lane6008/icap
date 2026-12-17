import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { SystemController } from './auth/system.controller.js';
import { PermissionAdminController } from './auth/permission-admin.controller.js';
import { CalendarController } from './sla/calendar.controller.js';
import { IngestController } from './ingest/ingest.controller.js';
import { TripgateController } from './triplegate/triplegate.controller.js';
import { AssignController } from './assign/assign.controller.js';
import { FunnelController } from './funnel/funnel.controller.js';
import { WorkbenchController } from './workbench/workbench.controller.js';
import { WorkbenchTaskController } from './workbench/workbench-task.controller.js';
import { IdentityController } from './identity/identity.controller.js';
import { CustomerController } from './customer/customer.controller.js';
import { FerryController } from './ferry/ferry.controller.js';
import { DbcheckController } from './dbcheck/dbcheck.controller.js';
import { DiligenceController } from './diligence/diligence.controller.js';
import { KnowledgeController } from './knowledge/knowledge.controller.js';
import { FollowupController } from './followup/followup.controller.js';
import { QuotationController } from './quotation/quotation.controller.js';
import { SampleController } from './sample/sample.controller.js';
import { GuardrailController } from './guardrail/guardrail.controller.js';
import { AnalyticsController } from './analytics/analytics.controller.js';
import { AdvisoryController } from './advisory/advisory.controller.js';
import { FeishuController } from './feishu/feishu.controller.js';
import { ComplianceController } from './compliance/compliance.controller.js';
import { SgIntakeController } from './sg-intake/sg-intake.controller.js';
import { ToolboxController } from './toolbox/toolbox.controller.js';
import { StageTimeoutController } from './rules/stage-timeout.controller.js';
import { DedupRuleController } from './rules/dedup.controller.js';
import { AssignRuleController } from './rules/assign.controller.js';
import { AuthService } from './auth/auth.service.js';
import { PermissionService } from './auth/permissions.js';
import { PermissionAdminService } from './auth/permission-admin.service.js';
import { PermissionGuard } from './auth/permission.guard.js';
import { CalendarService } from './sla/calendar.service.js';
import { IngestService } from './ingest/ingest.service.js';
import { IngestScheduler } from './ingest/ingest.scheduler.js';
import { TripgateService } from './triplegate/triplegate.service.js';
import { AssignService } from './assign/assign.service.js';
import { AssignScheduler } from './assign/assign.scheduler.js';
import { FunnelService } from './funnel/funnel.service.js';
import { WorkbenchService } from './workbench/workbench.service.js';
import { WorkbenchTaskService } from './workbench/workbench-task.service.js';
import { IdentityAdminService } from './identity/identity-admin.service.js';
import { CustomerService } from './customer/customer.service.js';
import { FerryService } from './ferry/ferry.service.js';
import { FerryScheduler } from './ferry/ferry.scheduler.js';
import { DbcheckService } from './dbcheck/dbcheck.service.js';
import { DiligenceService } from './diligence/diligence.service.js';
import { KnowledgeService } from './knowledge/knowledge.service.js';
import { FollowupService } from './followup/followup.service.js';
import { QuotationService } from './quotation/quotation.service.js';
import { SampleService } from './sample/sample.service.js';
import { GuardrailService } from './guardrail/guardrail.service.js';
import { AnalyticsService } from './analytics/analytics.service.js';
import { AdvisoryService } from './advisory/advisory.service.js';
import { FeishuService } from './feishu/feishu.service.js';
import { ComplianceService } from './compliance/compliance.service.js';
import { SgIntakeService } from './sg-intake/sg-intake.service.js';
import { ToolboxService } from './toolbox/toolbox.service.js';
import { StageTimeoutService } from './rules/stage-timeout.service.js';
import { DedupRuleService } from './rules/dedup.service.js';
import { AssignRuleService } from './rules/assign.service.js';
import { AuthGuardMiddleware } from './middleware/auth-guard.middleware.js';

// 模块化单体（PDP A1/A2）：diligence/followup/quotation/
// knowledge/workbench/analytics/identity-admin/setting/ferry/feishu/dbcheck 随各 WP 加入。
@Module({
  controllers: [HealthController, AuthController, SystemController, PermissionAdminController, CalendarController, IngestController, TripgateController, AssignController, FunnelController, WorkbenchController, WorkbenchTaskController, IdentityController, CustomerController, FerryController, DbcheckController, DiligenceController, KnowledgeController, FollowupController, QuotationController, SampleController, GuardrailController, AnalyticsController, AdvisoryController, FeishuController, ComplianceController, SgIntakeController, ToolboxController, StageTimeoutController, DedupRuleController, AssignRuleController],
  providers: [AuthService, PermissionService, PermissionAdminService, PermissionGuard, CalendarService, IngestService, IngestScheduler, TripgateService, AssignService, AssignScheduler, FunnelService, WorkbenchService, WorkbenchTaskService, IdentityAdminService, CustomerService, FerryService, FerryScheduler, DbcheckService, DiligenceService, KnowledgeService, FollowupService, QuotationService, SampleService, GuardrailService, AnalyticsService, AdvisoryService, FeishuService, ComplianceService, SgIntakeService, ToolboxService, StageTimeoutService, DedupRuleService, AssignRuleService],
  exports: [PermissionService, PermissionAdminService, CalendarService, IngestService, TripgateService, AssignService, FunnelService, WorkbenchService, WorkbenchTaskService, IdentityAdminService, CustomerService, FerryService, DbcheckService, DiligenceService, KnowledgeService, FollowupService, QuotationService, SampleService, GuardrailService, AnalyticsService, AdvisoryService, FeishuService, ComplianceService, SgIntakeService, ToolboxService, StageTimeoutService, DedupRuleService, AssignRuleService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // 前置链：会话 → 能力 → 范围 → 业务（越范围 403 入审计）。业务接口默认纳入。
    consumer.apply(AuthGuardMiddleware).forRoutes('*');
  }
}
