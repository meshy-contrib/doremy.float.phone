import { NextRequest, NextResponse } from "next/server";
import { buildGenerationRequest, meshyRequest, readApiKey } from "../client";

export async function POST(req: NextRequest) {
  let apiKey: string;
  let request: ReturnType<typeof buildGenerationRequest>;
  try {
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      const files = form.getAll("files");
      apiKey = readApiKey(form.get("apiKey"));
      if (!apiKey) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });
      if (!files.length) return NextResponse.json({ error: "缺少图片文件" }, { status: 400 });
      if (files.length > 4) return NextResponse.json({ error: "Meshy 最多支持 4 张图片" }, { status: 400 });
      const imageUrls = await Promise.all(files.map(async (file) => {
        if (typeof file === "string" || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          throw new Error("请选择 JPG、PNG 或 WebP 图片");
        }
        return `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
      }));
      request = buildGenerationRequest({ imageUrls }, form.get("faceLimit"));
    } else {
      const body = await req.json();
      apiKey = readApiKey(body?.apiKey);
      const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
      if (!apiKey) return NextResponse.json({ error: "缺少 API Key" }, { status: 400 });
      if (!prompt || prompt.length > 800) return NextResponse.json({ error: "请输入 1 至 800 字符的描述" }, { status: 400 });
      request = buildGenerationRequest({ prompt }, body?.faceLimit);
    }
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "无效的请求" }, { status: 400 });
  }

  try {
    const task = await meshyRequest<{ id?: string }>(request.path, apiKey, request.payload);
    if (!task.id) return NextResponse.json({ error: "Meshy 未返回任务 ID" }, { status: 502 });
    return NextResponse.json({ taskId: task.id });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "创建任务失败" }, { status: 502 });
  }
}
