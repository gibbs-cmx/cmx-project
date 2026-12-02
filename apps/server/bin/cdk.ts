#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";

import { ApiGatewayStack, LabSystemRef } from "../lib/apigateway-stack";
import { ProjectConfig } from "../lib/base";
import { WebStack } from "../lib/web-stack";

interface StageConfig {
  project: ProjectConfig;
  /** CORS 허용 프론트 주소 */
  corsOrigins: string[];
  /** 도메인 (Route 53 호스팅 영역 — lab-system 과 같은 commax.biz) */
  domain: { zoneName: string; web: string; api: string };
  /** lab-system 의 *.commax.biz 와일드카드 인증서 (us-east-1) ARN — 사람이 채운다 */
  cloudfrontCertificateArn: string;
  labSystem: LabSystemRef;
  database: { name: string; secretName: string };
  labAuthUrl: string;
}

const app = new cdk.App();

const stage: string = app.node.tryGetContext("stage") || "dev";
if (stage !== "dev") throw new Error(`stage 는 dev 만 있습니다 (입력값: ${stage})`);
const stageConfig = (app.node.tryGetContext("env") as Record<string, StageConfig> | undefined)?.[
  stage
];
if (!stageConfig) {
  throw new Error(`cdk.json 의 context.env 에 '${stage}' 설정이 없습니다`);
}
const { project, domain } = stageConfig;

// account 가 비어 있으면 실행하는 AWS 프로필의 계정을 사용
const env: cdk.Environment = {
  account: project.account || process.env.CDK_DEFAULT_ACCOUNT,
  region: project.region,
};
const prefix = `${project.service}-${stage}`;
const base = { stage, project, env };

// 상태 없는 스택 2개만. VPC · RDS · Bastion · 인증서는 lab-system 의 것을 참조만 한다 (만들지 않는다)
new ApiGatewayStack(app, `${prefix}-api`, {
  ...base,
  corsOrigins: stageConfig.corsOrigins,
  domain: { zoneName: domain.zoneName, name: domain.api },
  labSystem: stageConfig.labSystem,
  database: stageConfig.database,
  labAuthUrl: stageConfig.labAuthUrl,
});

new WebStack(app, `${prefix}-web`, {
  ...base,
  zoneName: domain.zoneName,
  subdomain: domain.web,
  certificateArn: stageConfig.cloudfrontCertificateArn,
});
