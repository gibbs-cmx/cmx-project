#!/bin/bash
# lab-system dev RDS 로 터널 열기 (lab-system Bastion 경유, AWS Systems Manager Session Manager 포트 포워딩)
# 사용법: ./scripts/tunnel-rds.sh dev [local_port]     (기본 15466 — lab-system 터널 15444 와 겹치지 않게)
#
# cmx-project 은 RDS · Bastion 을 따로 두지 않고 lab-system dev 의 것을 같이 쓴다 (DB 만 cmx_project 로 따로).
# lab-system scripts/tunnel-rds.sh 와 같은 내용이고 기본 포트만 다르다. Bastion · RDS 주소는 lab-system 이
# SSM Parameter Store(/lab-system/dev/*)에 남긴 값을 읽기만 한다 — lab-system 쪽 자원을 바꾸지 않는다.
#
# 사전 준비 (최초 1회)
#   1. Session Manager 플러그인 설치:  brew install --cask session-manager-plugin
#   2. AWS CLI 프로필 aws-cmx-dev

set -euo pipefail

STAGE="${1:-}"
if [ "$STAGE" != "dev" ]; then
  echo "사용법: $0 dev [local_port]"
  exit 1
fi

PROFILE="aws-cmx-dev"
REGION="ap-northeast-2"
LOCAL_PORT="${2:-15466}"

if ! command -v session-manager-plugin >/dev/null 2>&1; then
  echo "ERROR: Session Manager 플러그인이 없습니다. brew install --cask session-manager-plugin"
  exit 1
fi

param() {
  aws ssm get-parameter --name "/lab-system/${STAGE}/$1" --query Parameter.Value --output text \
    --profile "$PROFILE" --region "$REGION"
}

INSTANCE_ID="$(param BASTION_INSTANCE_ID)"
RDS_HOST="$(param RDS_ENDPOINT)"

echo "=== lab-system RDS 터널 [${STAGE}] (Session Manager) — cmx-project 는 cmx_project DB 만 쓴다 ==="
echo "  로컬:  localhost:${LOCAL_PORT}"
echo "  대상:  ${RDS_HOST}:5432"
echo "  경유:  ${INSTANCE_ID}"
echo "  종료:  Ctrl+C"
echo ""

aws ssm start-session \
  --target "$INSTANCE_ID" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=${RDS_HOST},portNumber=5432,localPortNumber=${LOCAL_PORT}" \
  --profile "$PROFILE" --region "$REGION"
