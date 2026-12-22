import { proxyFetch } from "@/lib/proxy-fetch";

const BASE = "https://api.meshy.ai/openapi";
const USER_AGENT = "doremy-float-phone/0.1.0";

export function readApiKey(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function meshyRequest<T>(path: string, apiKey: string, payload?: object): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "User-Agent": USER_AGENT,
  };
  if (payload) headers["Content-Type"] = "application/json";
  const res = await proxyFetch(`${BASE}${path}`, {
    method: payload ? "POST" : "GET",
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw new Error(typeof data?.message === "string" ? data.message : `Meshy API 请求失败（HTTP ${res.status}）`);
  }
  return data as T;
}

type GenerationInput = { prompt: string } | { imageUrls: string[] };

export function buildGenerationRequest(input: GenerationInput, faceLimit: unknown) {
  const count = typeof faceLimit === "string" || typeof faceLimit === "number" ? Number(faceLimit) : 0;
  const options = {
    ai_model: "latest",
    should_texture: true,
    texture_model: "meshy-7",
    target_formats: ["glb"],
    ...(Number.isInteger(count) && count >= 100 && count <= 300000
      ? { should_remesh: true, target_polycount: count }
      : {}),
  };

  if ("prompt" in input) return { path: "/v2/text-to-3d", payload: { ...options, prompt: input.prompt } };
  if (input.imageUrls.length === 1) {
    return { path: "/v2/image-to-3d", payload: { ...options, image_url: input.imageUrls[0] } };
  }
  return { path: "/v2/multi-image-to-3d", payload: { ...options, image_urls: input.imageUrls } };
}

export interface MeshyTask {
  status?: string;
  progress?: number;
  output?: { model_urls?: { glb?: string } } | null;
  task_error?: { message?: string } | null;
}

export function normalizeTaskStatus(task: MeshyTask) {
  const progress = task.progress ?? 0;
  switch (task.status) {
    case "PENDING":
      return { status: "pending", progress };
    case "IN_PROGRESS":
      return { status: "running", progress };
    case "SUCCEEDED": {
      const modelUrl = task.output?.model_urls?.glb;
      return modelUrl ? { status: "success", progress, modelUrl } : { status: "failed", progress, error: "任务未返回 GLB 模型" };
    }
    case "FAILED":
      return { status: "failed", progress, error: task.task_error?.message || "生成失败" };
    case "CANCELED":
    case "EXPIRED":
      return { status: "cancelled", progress, error: task.task_error?.message || "任务已取消或过期" };
    default:
      throw new Error("Meshy 返回了未知的任务状态");
  }
}
