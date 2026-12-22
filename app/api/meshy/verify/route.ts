import { NextRequest, NextResponse } from "next/server";
import { meshyRequest, readApiKey } from "../client";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const apiKey = readApiKey(body?.apiKey);
  if (!apiKey) return NextResponse.json({ ok: false, error: "缺少 API Key" });

  try {
    const data = await meshyRequest<{ balance?: number }>("/v1/balance", apiKey);
    if (typeof data.balance !== "number") return NextResponse.json({ ok: false, error: "Meshy 未返回余额" });
    return NextResponse.json({ ok: true, balance: data.balance });
  } catch (error: unknown) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "验证失败" });
  }
}
