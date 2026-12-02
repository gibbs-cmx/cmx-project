import * as cdk from "aws-cdk-lib";
import * as apigateway from "aws-cdk-lib/aws-apigateway";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

import { BaseStack, BaseStackProps, LAB_SSM_KEYS, labParameter } from "./base";

/** lab-system 의 상태 있는 자원을 찾는 데 필요한 값 (cdk.json context.env.<stage>.labSystem) */
export interface LabSystemRef {
  /** lab-system 스택이 값을 남긴 SSM 경로 (예: /lab-system/dev) */
  ssmPrefix: string;
  /** lab-system VPC 의 AZ — lab-system lib/stateful/vpc-stack.ts 의 VPC_AZS 와 같아야 한다 (앱 서브넷 1 · 2 순서) */
  availabilityZones: string[];
}

export interface ApiGatewayStackProps extends BaseStackProps {
  /** 브라우저에서 API 를 호출할 프론트 주소 (CORS 허용 목록) */
  corsOrigins: string[];
  /** API 도메인 (예: project-api.commax.biz). 없으면 execute-api 기본 주소만 */
  domain?: { zoneName: string; name: string };
  labSystem: LabSystemRef;
  /** lab-system RDS 인스턴스 안의 cmx-project 전용 DB 와 그 계정 비밀 (둘 다 사람이 처음 한 번 만든다 — docs/3.impl/deploy.md) */
  database: { name: string; secretName: string };
  /** lab-system 로그인 API (…/api/v1) — 모든 로그인을 여기서 확인한다 (adr/0003) */
  labAuthUrl: string;
}

/**
 * API 스택 (stateless) — API Gateway → Lambda(NestJS) 하나. lab-system lib/apigateway-stack.ts 와 같은 구조.
 *
 * - VPC · RDS 는 lab-system 의 것을 **참조만** 한다 (SSM 값, lib/base/lab-system.ts). lab-system 자원은 바꾸지 않는다
 * - Lambda 는 lab-system VPC 의 앱 서브넷에 둔다. lab-system RDS 보안 그룹이 앱 서브넷 CIDR 의 5432 를 이미 허용하므로
 *   (lab-system lib/stateful/rds-stack.ts) 보안 그룹 규칙을 더하지 않아도 닿는다. 밖(Secrets Manager · lab-system 로그인 API)은 NAT 로
 * - DB 접속은 cmx-project 전용 계정(사람이 만든 비밀)으로 cmx_project DB 에만. lab-system 마스터 비밀은 읽지 않는다
 * - DB 비밀과 JWT 서명 키는 환경변수에 평문으로 넣지 않고, 실행 시 Secrets Manager 에서 읽는다 (resolve-runtime-secrets.ts)
 */
export class ApiGatewayStack extends BaseStack {
  constructor(scope: Construct, id: string, props: ApiGatewayStackProps) {
    super(scope, id, props);

    if (!props.labAuthUrl.startsWith("https://")) {
      throw new Error(`labAuthUrl 은 https 주소여야 합니다 (입력값: ${props.labAuthUrl})`);
    }

    // ── lab-system VPC (SSM 값으로 참조) ───────────────────────────────
    const { ssmPrefix, availabilityZones } = props.labSystem;
    const vpc = ec2.Vpc.fromVpcAttributes(this, "LabSystemVpc", {
      vpcId: labParameter(this, ssmPrefix, LAB_SSM_KEYS.VPC_ID),
      availabilityZones,
      privateSubnetIds: [
        labParameter(this, ssmPrefix, LAB_SSM_KEYS.APP_SUBNET_ID_1),
        labParameter(this, ssmPrefix, LAB_SSM_KEYS.APP_SUBNET_ID_2),
      ],
    });

    // cmx-project 전용 DB 계정 비밀 — 사람이 만든다 (JSON {"username","password"}). 이름으로 참조
    const dbSecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      "DbSecret",
      props.database.secretName,
    );

    // JWT 서명 키 — 자동 생성 (lab-system 과 같은 방식). 스택을 지웠다 다시 만들면 기존 로그인 토큰은 무효가 된다
    const jwtSecret = new secretsmanager.Secret(this, "JwtSecret", {
      secretName: `${this.project.service}/${this.stage}/jwt-secret`,
      description: "cmx-project JWT signing secret",
      generateSecretString: { passwordLength: 64, excludePunctuation: true },
    });

    // 나가기만 하는 보안 그룹 — lab-system VPC 안에 cmx-project 것으로 새로 만든다 (lab-system 보안 그룹은 건드리지 않는다)
    const lambdaSg = new ec2.SecurityGroup(this, "LambdaSecurityGroup", {
      vpc,
      securityGroupName: `${this.resourcePrefix}-lambda-sg`,
      description: "cmx-project API Lambda security group",
      allowAllOutbound: true,
    });

    const apiFunction = new lambda.Function(this, "ApiFunction", {
      functionName: `${this.resourcePrefix}-api`,
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.X86_64, // Prisma 엔진 binaryTargets(rhel-openssl-3.0.x)와 일치
      handler: "bundle.handler",
      code: lambda.Code.fromAsset("./dist"), // pnpm build:bundle 결과 (deploy:dev:api 가 먼저 만든다)
      memorySize: 1024,
      // HTTP 요청은 API Gateway 가 29초에서 끊는다. cmx-project 에는 비동기 작업이 없어 그보다 조금 길게만
      timeout: cdk.Duration.seconds(30),
      vpc,
      vpcSubnets: { subnets: vpc.privateSubnets },
      securityGroups: [lambdaSg],
      logGroup: new logs.LogGroup(this, "ApiLogGroup", {
        logGroupName: `/aws/lambda/${this.resourcePrefix}-api`,
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
      environment: {
        NODE_ENV: "production",
        STAGE_NAME: this.stage,
        RDS_SECRET_ARN: props.database.secretName, // GetSecretValue 는 이름도 받는다
        RDS_ENDPOINT: labParameter(this, ssmPrefix, LAB_SSM_KEYS.RDS_ENDPOINT),
        RDS_DB_NAME: props.database.name,
        JWT_SECRET_ARN: jwtSecret.secretArn,
        CORS_ORIGINS: props.corsOrigins.join(","),
        // 배포에서는 항상 실제 lab-system 로그인 API (mock 은 Lambda 에서 앱이 시작하지 않는다 — lab-auth.client.ts)
        LAB_AUTH_MODE: "http",
        LAB_AUTH_URL: props.labAuthUrl,
      },
    });
    dbSecret.grantRead(apiFunction);
    jwtSecret.grantRead(apiFunction);

    // ── API Gateway: 모든 요청을 Lambda 로 프록시 ──────────────────────
    const api = new apigateway.LambdaRestApi(this, "RestApi", {
      restApiName: `${this.resourcePrefix}-api`,
      description: "cmx-project 일정(Gantt) 관리 API",
      handler: apiFunction,
      proxy: true,
      deployOptions: { stageName: this.stage },
      // API Gateway 의 CloudWatch 역할은 계정 · 리전에 하나뿐인 설정이다 (AWS::ApiGateway::Account).
      // lab-system API 스택이 이미 잡아 두었으므로 여기서 만들어 덮어쓰지 않는다
      cloudWatchRole: false,
      endpointTypes: [apigateway.EndpointType.REGIONAL],
    });

    // ── API 도메인: https://project-api.commax.biz/api/v1 (스테이지 이름 없이) ──
    // REGIONAL API 는 같은 리전(ap-northeast-2) 인증서가 필요하다 — us-east-1 와일드카드는 못 쓴다. lab-system 처럼 이 주소 하나짜리를 새로 만든다
    if (props.domain) {
      const zone = route53.HostedZone.fromLookup(this, "Zone", {
        domainName: props.domain.zoneName,
      });
      const fqdn = `${props.domain.name}.${props.domain.zoneName}`;
      const certificate = new acm.Certificate(this, "ApiCert", {
        domainName: fqdn,
        validation: acm.CertificateValidation.fromDns(zone),
      });
      const domainName = new apigateway.DomainName(this, "ApiDomain", {
        domainName: fqdn,
        certificate,
        endpointType: apigateway.EndpointType.REGIONAL,
        securityPolicy: apigateway.SecurityPolicy.TLS_1_2,
      });
      domainName.addBasePathMapping(api, { stage: api.deploymentStage });
      new route53.ARecord(this, "ApiAlias", {
        zone,
        recordName: fqdn,
        target: route53.RecordTarget.fromAlias(new targets.ApiGatewayDomain(domainName)),
      });
      new cdk.CfnOutput(this, "ApiDomainUrl", {
        value: `https://${fqdn}`,
        description: "프론트의 NEXT_PUBLIC_API_URL (오리진 — /api/v1 은 화면이 붙인다)",
      });
    }

    new cdk.CfnOutput(this, "ApiUrl", {
      value: `${api.url}api/v1`,
      description: "execute-api 기본 주소",
    });
    new cdk.CfnOutput(this, "SwaggerUrl", { value: `${api.url}api/docs`, description: "API 문서" });
    new cdk.CfnOutput(this, "FunctionName", {
      value: apiFunction.functionName,
      description: "Lambda 이름",
    });
  }
}
