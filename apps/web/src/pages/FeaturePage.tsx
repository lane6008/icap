// 内容区通用页：eyebrow + 中文大标题 + 说明。
// 内容区按「操作优先」渲染：
//  - render 指定的叶子复用真实工作台 / 工具箱 / 采集过滤规则面板；
//  - 其余叶子若在 nav/pages.ts 注册了操作规格，则渲染操作型页面（需要做什么操作 + 弹窗 + 仅主要字段与状态的列表）；
//  - 未注册规格的叶子（后端尚未开放接口）沿用思维导图功能卡。
import { Card, Col, Row, Tag, Typography } from 'antd';
import { useParams } from 'react-router-dom';
import { findItem, findModule } from '../nav/menu.js';
import { canOperateItem } from '../nav/permMatrix.js';
import { specFor } from '../nav/pages.js';
import { useSession } from '../session.js';
import { OpsPage } from './ops/OpsPage.js';
import { DiligencePage } from './ops/DiligencePage.js';
import { FollowupPage } from './ops/FollowupPage.js';
import { FilterRulesPanel } from './FilterRulesPanel.js';
import { DedupRulesPanel } from './DedupRulesPanel.js';
import { DiligenceRulesPanel } from './DiligenceRulesPanel.js';
import { AssignRulesPanel } from './AssignRulesPanel.js';
import { PermissionMatrixPage } from './PermissionMatrixPage.js';
import { Workbench } from '../workbench/Workbench.js';
import { ToolboxTabs, ToolboxTool } from '../workbench/ToolboxDrawer.js';
import { BiOverviewPage } from './bi/BiOverviewPage.js';
import { BiFunnelPage } from './bi/BiFunnelPage.js';
import { BiOperationsPage } from './bi/BiOperationsPage.js';
import { BiSalesPage } from './bi/BiSalesPage.js';

export function FeaturePage() {
  const { moduleKey, itemKey } = useParams();
  const module = findModule(moduleKey);
  const item = findItem(moduleKey, itemKey);
  if (!module || !item) {
    return <Typography.Text type="secondary">未找到该页面。</Typography.Text>;
  }

  const spec = item.render ? undefined : specFor(moduleKey, itemKey);

  // 只读判定：按生效权限矩阵（M8-04 可在线编辑）——该页面对本人角色不可操作即只读。
  // 默认矩阵已内置 system_admin/gm/owner 全开旁路，无需额外判定。
  const { user, permMenu } = useSession();
  const FULL = ['system_admin', 'gm', 'owner'];
  const isFull = Boolean(user?.roles?.some((r) => FULL.includes(r)));
  const leafKey = `${moduleKey}.${itemKey}`;
  const readOnly = Boolean(user) && !canOperateItem(permMenu ?? null, user!.roles, leafKey);

  return (
    <div>
      <div className="page-head">
        <div className="eyebrow">{item.eyebrow}</div>
        <h1>{item.title}</h1>
        <div className="lead">{item.desc}</div>
      </div>

      {readOnly ? (
        // 只读提示同样不用蓝框：一行浅色文字即可（页面说明一律走浅色文字，不用蓝框+文字）
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 16 }}>
          只读视图：你有权查看本页面数据，但不具备该模块的操作权限。
        </Typography.Paragraph>
      ) : null}

      {item.render === 'workbench' ? <Workbench view={item.view ?? 'marketing'} /> : null}
      {item.render === 'toolbox' ? (item.tool ? <ToolboxTool tool={item.tool} /> : <ToolboxTabs />) : null}
      {item.render === 'filter-rules' ? <FilterRulesPanel /> : null}
      {item.render === 'dedup-rules' ? <DedupRulesPanel /> : null}
      {item.render === 'diligence-rules' ? <DiligenceRulesPanel readOnly={readOnly} /> : null}
      {item.render === 'assign-rules' ? <AssignRulesPanel readOnly={readOnly} /> : null}
      {item.render === 'permission' ? <PermissionMatrixPage /> : null}
      {item.render === 'diligence' ? <DiligencePage readOnly={readOnly} /> : null}
      {item.render === 'followup' ? <FollowupPage readOnly={readOnly} userRoles={user?.roles ?? []} /> : null}
      {item.render === 'bi-overview' ? <BiOverviewPage /> : null}
      {item.render === 'bi-funnel' ? <BiFunnelPage /> : null}
      {item.render === 'bi-operations' ? <BiOperationsPage /> : null}
      {item.render === 'bi-sales' ? <BiSalesPage /> : null}

      {spec ? <OpsPage spec={spec} readOnly={readOnly} userRoles={user?.roles ?? []} isFullAccess={isFull} /> : null}

      {!item.render && !spec ? (
        <>
          <div className="icap-section-label">功能点清单</div>
          <Row gutter={[16, 16]}>
            {item.features.map((f, idx) => (
              <Col key={f.code} xs={24} sm={12} lg={8}>
                <div className="icap-feature-card">
                  <div>
                    <span className="num">{String(idx + 1).padStart(2, '0')}</span>
                    <span className="code">{f.code}</span>
                    <Tag style={{ float: 'right' }} color={f.status === 'ready' ? 'green' : 'default'}>
                      {f.status === 'ready' ? '接口已就绪' : '规划中'}
                    </Tag>
                  </div>
                  <div className="ftitle">{f.title}</div>
                </div>
              </Col>
            ))}
          </Row>
          <Card size="small" style={{ marginTop: 20, background: '#fffbe6', borderColor: '#ffe58f' }}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              本页功能后端尚未开放对应接口，暂无可执行操作；接口开放后将在本页直接提供操作入口（弹窗提交）。
            </Typography.Text>
          </Card>
        </>
      ) : null}
    </div>
  );
}
