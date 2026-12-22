import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { NextResponse } from "next/server.js";
import ts from "typescript";

async function loadTs(path, imports) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("module", "exports", "require", compiled)(module, module.exports, (name) => {
    assert.ok(name in imports, `Unexpected import: ${name}`);
    return imports[name];
  });
  return module.exports;
}

const base = "https://api.meshy.ai/openapi";
const calls = [];
let reply;
const client = await loadTs("../app/api/meshy/client.ts", {
  "@/lib/proxy-fetch": {
    proxyFetch(url, init) {
      calls.push({ url, ...init });
      return Promise.resolve(reply);
    },
  },
});

const route = (path, relativeClient = "../client") => loadTs(`../app/api/meshy/${path}/route.ts`, {
  "next/server": { NextResponse },
  [relativeClient]: client,
});
const { POST: generate } = await route("generate");
const { POST: status } = await route("status/[taskId]", "../../client");
const { POST: verify } = await route("verify");
const jsonRequest = (body) => new Request("http://localhost", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
const imageRequest = (count) => {
  const form = new FormData();
  form.append("apiKey", "example-key");
  form.append("faceLimit", "4000");
  for (let i = 0; i < count; i++) {
    form.append("files", new File([`image-${i}`], `img-${i}.png`, { type: "image/png" }));
  }
  return new Request("http://localhost", { method: "POST", body: form });
};
const params = { params: Promise.resolve({ taskId: "task/id?test" }) };
const options = { ai_model: "latest", should_texture: true, texture_model: "meshy-7", target_formats: ["glb"] };
const glb = "https://example.com/model.glb";

function expectRequest(path, method, apiKey = "example-key") {
  const call = calls.shift();
  assert.ok(call, "Expected HTTP request");
  assert.equal(call.url, `${base}${path}`);
  assert.equal(call.method, method);
  assert.equal(call.headers.Authorization, `Bearer ${apiKey}`);
  assert.equal(call.headers["User-Agent"], "doremy-float-phone/0.1.0");
  assert.equal(call.headers["Content-Type"], method === "POST" ? "application/json" : undefined);
  assert.equal(calls.length, 0);
  return call.body ? JSON.parse(call.body) : undefined;
}

test("text generation uses one textured v2 call and returns the task ID", async () => {
  reply = Response.json({ id: "text-task", status: "PENDING", output: null }, { status: 202 });
  const res = await generate(jsonRequest({ apiKey: " example-key ", prompt: " cube ", faceLimit: 0 }));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { taskId: "text-task" });
  assert.deepEqual(expectRequest("/v2/text-to-3d", "POST"), { ...options, prompt: "cube" });
});

test("image generation sends ordered data URIs and enables remeshing for a face target", async () => {
  for (const count of [1, 2, 4]) {
    reply = Response.json({ id: "image-task" });
    const res = await generate(imageRequest(count));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { taskId: "image-task" });
    const images = Array.from({ length: count }, (_, i) => `data:image/png;base64,${Buffer.from(`image-${i}`).toString("base64")}`);
    const payload = count === 1 ? { image_url: images[0] } : { image_urls: images };
    assert.deepEqual(expectRequest(count === 1 ? "/v2/image-to-3d" : "/v2/multi-image-to-3d", "POST"), {
      ...options, should_remesh: true, target_polycount: 4000, ...payload,
    });
  }
});

test("generate rejects missing keys, empty prompts, and invalid image counts before calling Meshy", async () => {
  for (const request of [jsonRequest({ prompt: "cube" }), jsonRequest({ apiKey: "example-key", prompt: " " }), imageRequest(0), imageRequest(5)]) {
    const response = await generate(request);
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
  assert.equal(calls.length, 0);
});

test("generate handles upstream rejection and missing task IDs", async () => {
  for (const [response, error] of [
    [Response.json({ message: "Out of credits" }, { status: 402 }), "Out of credits"],
    [Response.json({ status: "PENDING" }), "Meshy 未返回任务 ID"],
  ]) {
    reply = response;
    const res = await generate(jsonRequest({ apiKey: "example-key", prompt: "cube" }));
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), { error });
    expectRequest("/v2/text-to-3d", "POST");
  }
});

test("normalizes v2 pending, running, succeeded, failed and cancelled task states", () => {
  assert.deepEqual(client.normalizeTaskStatus({ status: "PENDING" }), { status: "pending", progress: 0 });
  assert.deepEqual(client.normalizeTaskStatus({ status: "IN_PROGRESS", progress: 42 }), { status: "running", progress: 42 });
  assert.deepEqual(client.normalizeTaskStatus({ status: "SUCCEEDED", progress: 100, output: { model_urls: { glb } } }), {
    status: "success", progress: 100, modelUrl: glb,
  });
  assert.equal(client.normalizeTaskStatus({ status: "SUCCEEDED", output: null }).status, "failed");
  assert.deepEqual(client.normalizeTaskStatus({ status: "FAILED", task_error: { message: "Rejected" } }), {
    status: "failed", progress: 0, error: "Rejected",
  });
  for (const state of ["CANCELED", "EXPIRED"]) {
    assert.equal(client.normalizeTaskStatus({ status: state }).status, "cancelled");
  }
  assert.throws(() => client.normalizeTaskStatus({}), /未知/);
});

test("status uses the unified v2 route, encodes the task ID, and uses the documented output envelope", async () => {
  reply = Response.json({ status: "SUCCEEDED", progress: 100, output: { model_urls: { glb } } });
  const res = await status(jsonRequest({ apiKey: "example-key" }), params);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: "success", progress: 100, modelUrl: glb });
  expectRequest("/v2/tasks/task%2Fid%3Ftest", "GET");
});

test("only status falls back to the server key and returns upstream errors promptly", async () => {
  const originalKey = process.env.MESHY_API_KEY;
  try {
    delete process.env.MESHY_API_KEY;
    assert.equal((await status(jsonRequest({}), params)).status, 400);
    assert.equal(calls.length, 0);
    process.env.MESHY_API_KEY = "example-fallback";
    assert.equal((await generate(jsonRequest({ prompt: "cube" }))).status, 400);
    assert.equal((await (await verify(jsonRequest({}))).json()).ok, false);
    assert.equal(calls.length, 0);
    reply = new Response("bad gateway", { status: 502 });
    const res = await status(jsonRequest({ apiKey: " " }), params);
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /HTTP 502/);
    expectRequest("/v2/tasks/task%2Fid%3Ftest", "GET", "example-fallback");
  } finally {
    if (originalKey === undefined) delete process.env.MESHY_API_KEY;
    else process.env.MESHY_API_KEY = originalKey;
  }
});

test("verify reads the v1 balance and reports rejected keys or missing balances", async () => {
  for (const [response, expected] of [
    [Response.json({ balance: 0 }), { ok: true, balance: 0 }],
    [Response.json({ message: "Invalid key" }, { status: 401 }), { ok: false, error: "Invalid key" }],
    [Response.json({}), { ok: false, error: "Meshy 未返回余额" }],
  ]) {
    reply = response;
    assert.deepEqual(await (await verify(jsonRequest({ apiKey: "example-key" }))).json(), expected);
    expectRequest("/v1/balance", "GET");
  }
});
