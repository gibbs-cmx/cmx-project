import * as ssm from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";

/**
 * lab-system 의 상태 있는 자원(VPC · RDS · Bastion) 참조 — **읽기만 한다.**
 *
 * cmx-project 는 VPC · RDS · Bastion 을 따로 두지 않고 lab-system dev 의 것을 같이 쓴다 (DB 만 cmx_project 로 따로).
 * lab-system 의 VPC · RDS · Bastion 스택이 SSM Parameter Store 에 남긴 값(/lab-system/{stage}/*)을
 * 배포 시점에 CloudFormation 이 읽는다 → synth 에 AWS 자격 증명이 필요 없고, lab-system 스택과 CloudFormation 의존이 생기지 않는다.
 * 키 이름은 lab-system apps/server/lib/base/ssm.ts 의 SSM_KEYS 와 같아야 한다.
 */
export const LAB_SSM_KEYS = {
  VPC_ID: "VPC_ID",
  /** 앱 서브넷 (PRIVATE_WITH_EGRESS — lab-system Lambda · Bastion 과 같은 곳). RDS 보안 그룹이 이 서브넷 CIDR 의 5432 를 허용한다 */
  APP_SUBNET_ID_1: "APP_SUBNET_ID_1",
  APP_SUBNET_ID_2: "APP_SUBNET_ID_2",
  RDS_ENDPOINT: "RDS_ENDPOINT",
} as const;

export type LabSsmKey = (typeof LAB_SSM_KEYS)[keyof typeof LAB_SSM_KEYS];

/** lab-system SSM 파라미터 값 — 배포 시점에 해석되는 토큰 */
export function labParameter(scope: Construct, ssmPrefix: string, key: LabSsmKey): string {
  return ssm.StringParameter.valueForStringParameter(scope, `${ssmPrefix}/${key}`);
}
