#!/usr/bin/env node
// PreToolUse(Bash) 훅 — 이 저장소에서 에이전트가 돌리면 안 되는 명령을 막는다.
// 표준입력으로 {tool_name, tool_input:{command}} JSON 을 받고, 막을 때는 종료 코드 2 와 이유(stderr)로 끝낸다.
// 근거: .claude/rules/safety.md. 우회 변수는 없다 — 막히면 사람이 직접 돌린다.
// 명령 문자열만 보므로 스크립트 파일 안에서 도는 것은 못 잡는다. 그 틈은 규칙 문서가 메운다.

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let input = null;
try {
  input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
} catch {
  process.exit(0);
}
if (input?.tool_name !== "Bash") process.exit(0);
const raw = String(input.tool_input?.command ?? "");

// 실행되지 않는 글자(heredoc 본문 · 커밋 메시지)는 지우고 본다 — 문서에 "cdk destroy 금지" 라고만 써도 막히지 않게
const cmd = raw
  .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g, "<<HEREDOC")
  .replace(
    /(\bgit\s+commit\b[^;&|]*?\s(?:-m|--message)(?:\s+|=))("(?:[^"\\]|\\.)*"|'[^']*')/g,
    "$1MSG",
  );

const rules = [
  // 1. 상태가 있는 스택(VPC · RDS · Bastion) · 스택 삭제 · 전체 배포 — 사람이 직접
  [/\bdeploy:\w+:(vpc|rds|bastion)\b/, "상태가 있는 스택(VPC · RDS · Bastion) 배포"],
  [/\bcdk\s+deploy\b[^|;&]*-(vpc|rds|bastion)\b/, "상태가 있는 스택(VPC · RDS · Bastion) 배포"],
  [/\bcdk\s+deploy\b[^|;&]*\s--all\b/, "전체 스택 배포(--all)"],
  [/\bcdk\s+destroy\b/, "스택 삭제"],
  // cmx-project 는 lab-system 의 VPC · RDS · Bastion · 인증서를 참조만 한다 — lab-system 스택을 이 레포에서 배포하지 않는다
  [/\bcdk\s+(deploy|destroy)\b[^|;&]*\blab-system-/, "lab-system 스택 배포 · 삭제"],
  [/\bcdk\s+bootstrap\b/, "CDK bootstrap (계정 · 리전 공용 자원)"],
  // 2. 운영(prd) — 지금은 dev 만 있다. 생겨도 에이전트는 하지 않는다
  [/\bstage\s*=\s*(prd|prod|production)\b/i, "운영(prd) 스테이지"],
  [/(--profile[\s=]+|\bAWS_PROFILE\s*=\s*)\S*(prd|prod)/i, "운영(prd) 프로필"],
  [/\bdeploy:(prd|prod)\b/, "운영(prd) 배포"],
  // 3. DB 데이터 삭제 · 초기화
  [/\bprisma\b[^|;&]*(--force-reset|--accept-data-loss)\b/, "DB 초기화 · 데이터 손실 허용"],
  [/\bprisma\s+migrate\s+reset\b/, "DB 초기화"],
  [/\s(--force-reset|--accept-data-loss)\b/, "DB 초기화 · 데이터 손실 허용"],
  [/\bpsql\b[^|;&]*\b(drop\s+(database|table|schema|role|user)|truncate)\b/i, "DB 삭제 · 비우기"],
  // 4. 되돌릴 수 없는 git 조작
  [/\bgit\s+push\b[^|;&]*\s(--force|-f|--force-with-lease)\b/, "force push"],
  [/\bgit\s+push\b[^|;&]*(\s--delete\b|\s-d\s|\s:\S)/, "원격 브랜치 삭제"],
  [/\bgit\s+push\b[^|;&]*\s(\S+:)?main(\s|$)/, "main 직접 push"],
  [/\bgit\s+filter-repo\b/, "이력 수정"],
  // 5. 개인정보 · 비밀값 파일을 git 에 올리기
  [
    /\bgit\s+add\b[^|;&]*(users\.local\.json|\.env(\.(?!example\b)\w+)?(\s|$))/,
    "개인정보 · 비밀값 파일 git add",
  ],
];

for (const [re, what] of rules) {
  if (re.test(cmd)) {
    process.stderr.write(
      `[하네스] ${what} — 에이전트가 하지 않는다(.claude/rules/safety.md). ` +
        `사람이 돌릴 명령과 확인할 것을 정리해 넘긴다. 걸린 패턴: ${re}\n`,
    );
    process.exit(2);
  }
}
process.exit(0);
