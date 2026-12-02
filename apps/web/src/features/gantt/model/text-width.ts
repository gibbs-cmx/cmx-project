/**
 * 글자 폭 어림 (px) — SVG 라벨 배치용 순수 함수 (DOM 으로 재지 않는다 — 1,000행을 그릴 때도 가볍게).
 * Inter + Noto Sans KR 기준의 대략값: 한글 · 한자 1em, 영문 대문자 0.68em, 소문자 0.55em, 숫자 0.62em(tnum), 공백 0.28em, 그 밖 0.36em.
 * 지시서 3장의 "이름 길이 × 6.6"(11px 영문 기준)을 한글 이름에도 맞게 넓힌 것 — 영문 소문자 11px 는 6.05px 로 조금 좁게 본다
 */
export function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  let em = 0;
  for (const ch of text) {
    if (/[ᄀ-ᇿ㄰-㆏가-힣　-〿一-鿿＀-￯]/.test(ch)) em += 1;
    else if (/[A-Z]/.test(ch)) em += 0.68;
    else if (/[a-z]/.test(ch)) em += 0.55;
    else if (/[0-9]/.test(ch)) em += 0.62;
    else if (ch === " ") em += 0.28;
    else em += 0.36;
  }
  return Math.round(em * fontSize * (bold ? 1.05 : 1) * 100) / 100;
}
