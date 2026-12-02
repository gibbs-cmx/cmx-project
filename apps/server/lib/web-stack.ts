import { existsSync } from "fs";
import * as path from "path";

import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import { Construct } from "constructs";

import { BaseStack, BaseStackProps } from "./base";

export interface WebStackProps extends BaseStackProps {
  zoneName: string;
  /** 하위 주소 (project → project.commax.biz) */
  subdomain: string;
  /**
   * CloudFront 용 us-east-1 인증서 ARN — lab-system cert 스택이 만든 *.commax.biz 와일드카드를 재사용한다.
   * lab-system cert 스택을 다시 배포하거나 바꾸지 않는다. 값은 사람이 cdk.json 에 채운다 (docs/3.impl/deploy.md)
   */
  certificateArn: string;
}

/**
 * /plans/ → /plans/index.html. Next 정적 내보내기(trailingSlash)는 폴더마다 index.html 을 만들지만,
 * S3(비공개 버킷 + OAC)는 폴더 주소에 index.html 을 붙여 주지 않아 CloudFront 에서 붙인다 (lab-system 과 같다)
 */
const INDEX_REWRITE = `
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri.endsWith("/")) {
    request.uri += "index.html";
  } else if (uri.split("/").pop().indexOf(".") === -1) {
    request.uri += "/index.html";
  }
  return request;
}`;

const CERT_ARN_PATTERN = /^arn:aws:acm:us-east-1:\d{12}:certificate\/[0-9a-f-]+$/;

/**
 * 프론트 스택 (stateless) — apps/web/.static 을 비공개 S3 + CloudFront(HTTPS) + Route 53 으로 배포.
 * lab-system lib/web-stack.ts 의 StaticSite 와 같은 구성이고, 사이트는 하나(project.commax.biz)뿐이다.
 * pnpm deploy:dev:web 이 먼저 정적 빌드(build:static)를 만든다.
 */
export class WebStack extends BaseStack {
  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);

    if (!CERT_ARN_PATTERN.test(props.certificateArn)) {
      // 다른 스택(api) 합성 · 배포는 막지 않고, 이 스택을 배포할 때만 멈춘다
      cdk.Annotations.of(this).addError(
        `cdk.json context.env.${props.stage}.cloudfrontCertificateArn 이 us-east-1 인증서 ARN 이 아닙니다 ` +
          `(입력값: ${props.certificateArn}) — lab-system cert 스택의 CertificateArn 출력값을 채우세요 (docs/3.impl/deploy.md)`,
      );
    }
    const certificate = acm.Certificate.fromCertificateArn(
      this,
      "WildcardCert",
      props.certificateArn,
    );
    const zone = route53.HostedZone.fromLookup(this, "Zone", { domainName: props.zoneName });
    const domainName = `${props.subdomain}.${props.zoneName}`;

    // 다시 만들 수 있는 빌드 결과물만 담는다 — 스택을 지우면 같이 지운다
    const bucket = new s3.Bucket(this, "Bucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const rewrite = new cloudfront.Function(this, "IndexRewrite", {
      code: cloudfront.FunctionCode.fromInline(INDEX_REWRITE),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: `${domainName} 폴더 주소 → index.html`,
    });

    const distribution = new cloudfront.Distribution(this, "Distribution", {
      comment: domainName,
      domainNames: [domainName],
      certificate,
      defaultRootObject: "index.html",
      // 한국·아시아 엣지 포함 (북미·유럽만 쓰는 100 보다 넓고, 전 세계 All 보다 저렴)
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
        functionAssociations: [
          { function: rewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      errorResponses: [
        { httpStatus: 403, responseHttpStatus: 404, responsePagePath: "/404.html" },
        { httpStatus: 404, responseHttpStatus: 404, responsePagePath: "/404.html" },
      ],
    });

    const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    new route53.ARecord(this, "A", { zone, recordName: domainName, target });
    new route53.AaaaRecord(this, "AAAA", { zone, recordName: domainName, target });

    // 업로드 + CloudFront 캐시 비우기. 브라우저는 매번 새 버전이 있는지 확인한다
    // 빌드 결과가 없으면 (예: API 만 배포할 때 앱 전체 합성) 업로드만 건너뛴다
    const sourceDir = path.join(__dirname, "..", "..", "web", ".static");
    if (!existsSync(sourceDir)) {
      cdk.Annotations.of(this).addWarningV2(
        "cmx:no-static-build",
        `${sourceDir} 가 없어 파일 업로드를 건너뜁니다 — pnpm deploy:dev:web 으로 배포하세요`,
      );
    } else {
      new s3deploy.BucketDeployment(this, "Deploy", {
        sources: [s3deploy.Source.asset(sourceDir)],
        destinationBucket: bucket,
        cacheControl: [s3deploy.CacheControl.fromString("public, max-age=0, must-revalidate")],
        distribution,
        distributionPaths: ["/*"],
        memoryLimit: 512,
      });
    }

    new cdk.CfnOutput(this, "Url", { value: `https://${domainName}` });
    new cdk.CfnOutput(this, "DistributionId", { value: distribution.distributionId });
  }
}
