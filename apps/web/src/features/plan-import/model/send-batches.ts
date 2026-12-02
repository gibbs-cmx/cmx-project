/**
 * 묶음으로 보내고, 서버가 거절하면 실패한 것만 빼고 나머지를 다시 보낸다. 순수 함수 (전송은 받은 send 로).
 * 서버는 묶음 하나를 통째로 적용하거나 통째로 거절한다 — 거절 응답의 commandIndex 가 묶음 안 번호면
 * 그것만 실패로 두고 나머지를 다시, 번호가 없거나 믿을 수 없으면 반으로 나눠 다시 보낸다(하나만 남으면 실패).
 * shouldStop 이 참인 오류(연결 실패 · 401 · 409 · 5xx 처럼 묶음 내용과 상관없는 것)는 나누지 않고 바로 멈춘다 —
 * 요청을 늘려도 소용없고, 남은 것(그 묶음 + 뒤 묶음)은 stopped.remaining 으로 돌려줘 나중에 그것만 다시 보낸다.
 */

export interface SendOptions<T> {
  /** 한 요청 상한 안의 묶음들로 나누기 */
  split: (items: readonly T[]) => T[][];
  /** 오류 → 묶음 안에서 실패한 번호(0부터). 모르면 null */
  failedIndex: (error: unknown) => number | null;
  message: (error: unknown) => string;
  /** 참이면 바로 멈춘다 (없으면 멈추지 않는다) */
  shouldStop?: (error: unknown) => boolean;
  /** done = 처리한 수(성공 + 실패) */
  onProgress?: (done: number, total: number) => void;
}

export interface SendOutcome<T> {
  sent: T[];
  failed: { item: T; message: string }[];
  /** 보낸 요청 수 */
  requests: number;
  /** 멈췄으면 그 오류 문장과 보내지 못한 것 (보낸 순서대로), 끝까지 갔으면 null */
  stopped: { message: string; remaining: T[] } | null;
}

export async function sendInBatches<T>(
  items: readonly T[],
  send: (batch: T[]) => Promise<void>,
  options: SendOptions<T>,
): Promise<SendOutcome<T>> {
  const out: SendOutcome<T> = { sent: [], failed: [], requests: 0, stopped: null };
  const progress = () => options.onProgress?.(out.sent.length + out.failed.length, items.length);
  const queue: T[][] = options.split(items);
  progress();
  while (queue.length > 0) {
    const batch = queue.shift()!;
    if (batch.length === 0) continue;
    out.requests++;
    try {
      await send(batch);
      out.sent.push(...batch);
      progress();
      continue;
    } catch (e) {
      if (options.shouldStop?.(e)) {
        out.stopped = { message: options.message(e), remaining: [batch, ...queue].flat() };
        return out;
      }
      const i = options.failedIndex(e);
      if (batch.length === 1 || (i !== null && Number.isInteger(i) && i >= 0 && i < batch.length)) {
        const at = batch.length === 1 ? 0 : i!;
        out.failed.push({ item: batch[at]!, message: options.message(e) });
        // 실패한 것 앞뒤는 통째로 되돌려졌으니 나머지를 다시
        queue.unshift([...batch.slice(0, at), ...batch.slice(at + 1)]);
      } else {
        const half = Math.ceil(batch.length / 2);
        queue.unshift(batch.slice(0, half), batch.slice(half));
      }
      progress();
    }
  }
  return out;
}
