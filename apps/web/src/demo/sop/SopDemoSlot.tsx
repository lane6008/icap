import { ApprovalDemoPanel } from './panels/ApprovalDemoPanel.js';
import { ApprovalParamDemoPanel } from './panels/ApprovalParamDemoPanel.js';
import { DiligenceDemoPanel } from './panels/DiligenceDemoPanel.js';
import { FollowupDemoPanel } from './panels/FollowupDemoPanel.js';
import { KnowledgeDemoPanel } from './panels/KnowledgeDemoPanel.js';
import { LeadRuleDemoPanel } from './panels/LeadRuleDemoPanel.js';
import { QuoteDemoPanel } from './panels/QuoteDemoPanel.js';
import { SampleDemoPanel } from './panels/SampleDemoPanel.js';
import { TimeoutDemoPanel } from './panels/TimeoutDemoPanel.js';
import { WonDemoPanel } from './panels/WonDemoPanel.js';
import { WorkbenchDemoPanel } from './panels/WorkbenchDemoPanel.js';

/**
 * SOP 表2 Mock 交互演示统一插槽。
 * 按页面编号挂载到 FeaturePage 底部，原业务组件照常挂载，演示数据全部保存在浏览器本地 Store。
 */
export function SopDemoSlot({ itemCode, readOnly }: { itemCode: string; readOnly?: boolean }) {
  switch (itemCode) {
    case 'M1-02':
      return <WorkbenchDemoPanel readOnly={readOnly} />;
    case 'M1-04':
      return <ApprovalDemoPanel readOnly={readOnly} />;
    case 'M3-03':
      return <DiligenceDemoPanel readOnly={readOnly} />;
    case 'M3-04':
      return <FollowupDemoPanel readOnly={readOnly} />;
    case 'M3-05':
      return <QuoteDemoPanel readOnly={readOnly} />;
    case 'M3-06':
      return <SampleDemoPanel readOnly={readOnly} />;
    case 'M3-07':
      return <WonDemoPanel readOnly={readOnly} />;
    case 'M6-03':
      return <LeadRuleDemoPanel readOnly={readOnly} />;
    case 'M6-06':
      return <TimeoutDemoPanel readOnly={readOnly} />;
    case 'M6-09':
      return <ApprovalParamDemoPanel readOnly={readOnly} />;
    case 'M7-01':
    case 'M7-02':
      return <KnowledgeDemoPanel readOnly={readOnly} />;
    default:
      return null;
  }
}
