import { execFile } from "child_process";
import { nextCooling, parseGpuTemps, type ThermalStatus } from "@/lib/comfy/thermal";
import { readThermal } from "./store";

/** 送り出し(1.5秒ごと)とキュー画面(2秒ごと)の両方から読むので、nvidia-smi はこの間隔より頻繁には起動しない */
const MAX_AGE_MS = 2_000;

interface State {
  temp: number | null;
  at: number;
  inflight?: Promise<number | null>;
  cooling: boolean;
  since: number | null;
}

const g = globalThis as unknown as { __cpThermal?: State };
const state = (): State => (g.__cpThermal ??= { temp: null, at: 0, cooling: false, since: null });

/** GPU の温度(°C)。複数あればいちばん高いもの。nvidia-smi が無い・失敗したら null */
export function readGpuTemp(): Promise<number | null> {
  const s = state();
  if (Date.now() - s.at < MAX_AGE_MS) return Promise.resolve(s.temp);
  s.inflight ??= new Promise<number | null>((resolve) => {
    execFile("nvidia-smi", ["--query-gpu=temperature.gpu", "--format=csv,noheader,nounits"], { timeout: 5_000, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : parseGpuTemps(stdout)),
    );
  }).then((temp) => {
    s.temp = temp;
    s.at = Date.now();
    s.inflight = undefined;
    return temp;
  });
  return s.inflight;
}

/** 温度を読んで休憩中かどうかを更新する。送り出しは、休憩中なら次の1枚を送らない */
export async function checkThermal(): Promise<ThermalStatus> {
  const settings = readThermal();
  const temp = await readGpuTemp();
  const s = state();
  const cooling = nextCooling(s.cooling, temp, settings);
  if (cooling && !s.cooling) s.since = Date.now();
  if (!cooling) s.since = null;
  s.cooling = cooling;
  return { ...settings, temp, cooling, coolingSince: s.since };
}
