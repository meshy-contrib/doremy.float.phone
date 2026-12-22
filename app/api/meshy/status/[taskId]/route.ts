import { NextRequest, NextResponse } from "next/server";
import { meshyRequest, normalizeTaskStatus, readApiKey, type MeshyTask } from "../../client";

export async function POST(req: NextRequest, { params }: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await params;
  const body = await req.json().catch(() => null);
  const apiKey = readApiKey(body?.apiKey) || readApiKey(process.env.MESHY_API_KEY);
  if (!apiKey) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });

  try {
    const task = await meshyRequest<MeshyTask>(`/v2/tasks/${encodeURIComponent(taskId)}`, apiKey);
    return NextResponse.json(normalizeTaskStatus(task));
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "状态查询失败" }, { status: 502 });
  }
}
