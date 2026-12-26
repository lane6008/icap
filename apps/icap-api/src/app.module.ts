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
import { WonController } from './won/won.controller.js';
import { PiFormController } from './won/pi-form.controller.js';
import { StageTimeoutController } from './rules/stage-timeout.controller.js';
import { DedupRuleController } from './rules/dedup.controller.js';
import { LeadLevelRuleController } from './rules/lead-level.controller.js';
import { AssignRuleController } from './rules/assign.controller.js';
import { ModelConfigController } from './system/model-config.controller.js';
import { QuotationSignerController } from './system/quotation-signer.controller.js';
import { CountersignMineController } from './countersign/countersign-mine.controller.js';
import { DelegationController } from './delegation/delegation.controller.js';
import { ApprovalController } from './approval/approval.controller.js';
import { ExternalDataController } from './external-data/external-data.controller.js';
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
import { WonService } from './won/won.service.js';
import { PiFormService } from './won/pi-form.service.js';
import { StageTimeoutService } from './rules/stage-timeout.service.js';
import { DedupRuleService } from './rules/dedup.service.js';
import { LeadLevelRuleService } from './rules/lead-level.service.js';
import { AssignRuleService } from './rules/assign.service.js';
import { ModelConfigService } from './system/model-config.service.js';
import { QuotationSignerService } from './system/quotation-signer.service.js';
import { CountersignMineService } from './countersign/countersign-mine.service.js';
import { DelegationService } from './delegation/delegation.service.js';
import { ApprovalService } from './approval/approval.service.js';
import { ApprovalRegistryService } from './approval/approval-registry.service.js';
import { ExternalDataService } from './external-data/external-data.service.js';
import { AuthGuardMiddleware } from './middleware/auth-guard.middleware.js';

// 模块化单体（PDP A1/A2）：diligence/followup/quotation/
// knowledge/workbench/analytics/identity-admin/setting/ferry/feishu/dbcheck 随各 WP 加入。
@Module({
  controllers: [HealthController, AuthController, SystemController, PermissionAdminController, CalendarController, IngestController, TripgateController, AssignController, FunnelController, WorkbenchController, WorkbenchTaskController, IdentityController, CustomerController, FerryController, DbcheckController, DiligenceController, KnowledgeController, FollowupController, QuotationController, SampleController, GuardrailController, AnalyticsController, AdvisoryController, FeishuController, ComplianceController, SgIntakeController, ToolboxController, WonController, PiFormController, StageTimeoutController, DedupRuleController, LeadLevelRuleController, AssignRuleController, ModelConfigController, QuotationSignerController, CountersignMineController, DelegationController, ApprovalController, ExternalDataController],
  providers: [AuthService, PermissionService, PermissionAdminService, PermissionGuard, CalendarService, IngestService, IngestScheduler, TripgateService, AssignService, AssignScheduler, FunnelService, WorkbenchService, WorkbenchTaskService, IdentityAdminService, CustomerService, FerryService, FerryScheduler, DbcheckService, DiligenceService, KnowledgeService, FollowupService, QuotationService, SampleService, GuardrailService, AnalyticsService, AdvisoryService, FeishuService, ComplianceService, SgIntakeService, ToolboxService, WonService, PiFormService, StageTimeoutService, DedupRuleService, LeadLevelRuleService, AssignRuleService, ModelConfigService, QuotationSignerService, CountersignMineService, DelegationService, ApprovalService, ApprovalRegistryService, ExternalDataService],
  exports: [PermissionService, PermissionAdminService, CalendarService, IngestService, TripgateService, AssignService, FunnelService, WorkbenchService, WorkbenchTaskService, IdentityAdminService, CustomerService, FerryService, DbcheckService, DiligenceService, KnowledgeService, FollowupService, QuotationService, SampleService, GuardrailService, AnalyticsService, AdvisoryService, FeishuService, ComplianceService, SgIntakeService, ToolboxService, WonService, PiFormService, StageTimeoutService, DedupRuleService, LeadLevelRuleService, AssignRuleService, ModelConfigService, QuotationSignerService, CountersignMineService, DelegationService, ApprovalService, ApprovalRegistryService, ExternalDataService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // 前置链：会话 → 能力 → 范围 → 业务（越范围 403 入审计）。业务接口默认纳入。
    consumer.apply(AuthGuardMiddleware).forRoutes('*');
  }
}
