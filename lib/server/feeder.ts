import { getQueue } from "./comfy";
import { feed } from "./queue-ops";
import { reconcileSoon } from "./reconcile";
import { readJobs, readTodo } from "./store";
import { syncClockCap } from "./gpu-clock";

/**
 * 「これから送る分」を、ComfyUI のキューに1枚ずつ補充する定期処理。サーバーが動いている間は、
 * 端末(スマホ)を閉じていても続く。再起動しても、残りは todo.json から続きを送る。
 */
const g = globalThis as unknown as { __cpFeeder?: ReturnType<typeof setInterval> };

export function ensureFeeder(): void {
  if (g.__cpFeeder) return;
  g.__cpFeeder = setInterval(() => {
    const hasJobs = readJobs().length > 0;
    const hasTodo = readTodo().length > 0;
    // 終わったジョブの確定(PNG→JPG 変換など)も、端末を開いていなくても少しずつ進める。
    // GPU クロックの上限は、ComfyUI に何かある間(v1・テスト・再生成も含む)と、これから送る分がある間だけかける
    void getQueue()
      .then((queue) => {
        if (hasJobs) reconcileSoon(queue);
        return queue.running.length + queue.pending.length > 0;
      })
      .catch(() => false)
      .then((busy) => syncClockCap(busy || hasTodo));
    if (hasTodo) void feed();
  }, 1500);
  // プロセスの終了を妨げない
  g.__cpFeeder.unref?.();
}
