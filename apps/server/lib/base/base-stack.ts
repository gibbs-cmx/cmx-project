import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";

import { addTags } from "./tag";

export interface ProjectConfig {
  /** 비워 두면 실행하는 AWS 프로필의 계정 (CDK_DEFAULT_ACCOUNT) */
  account?: string;
  profile: string;
  region: string;
  team: string;
  service: string;
  owner: string;
}

export interface BaseStackProps extends cdk.StackProps {
  stage: string;
  project: ProjectConfig;
}

/**
 * 모든 스택의 기본 클래스 — lab-system lib/base/base-stack.ts 와 같다
 * - 환경 설정 (stage, account, region)
 * - 리소스 이름 prefix (cmx-project-dev)
 * - 공통 태그
 */
export class BaseStack extends cdk.Stack {
  public readonly stage: string;
  public readonly project: ProjectConfig;
  public readonly resourcePrefix: string;

  constructor(scope: Construct, id: string, props: BaseStackProps) {
    super(scope, id, props);

    this.stage = props.stage;
    this.project = props.project;
    this.resourcePrefix = `${props.project.service}-${props.stage}`;

    addTags(this, {
      environment: props.stage,
      team: props.project.team,
      service: props.project.service,
      owner: props.project.owner,
    });
  }
}
