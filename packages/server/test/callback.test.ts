import assert from "node:assert/strict";
import { test } from "node:test";
import { deliverCallback } from "../src/review/callback.js";

test("deliverCallback: POSTs JSON with merged headers", async () => {
  const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const send = async (url: string, headers: Record<string, string>, body: string) => {
    sent.push({ url, headers, body });
  };

  const res = await deliverCallback(
    { url: "https://hook.example/cb", headers: { Authorization: "Bearer t" } },
    { taskId: "task_1", status: "completed", conclusion: "neutral", findings: [] },
    send,
  );

  assert.equal(res.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.url, "https://hook.example/cb");
  assert.equal(sent[0]!.headers["Content-Type"], "application/json");
  assert.equal(sent[0]!.headers["Authorization"], "Bearer t");
  const body = JSON.parse(sent[0]!.body);
  assert.equal(body.taskId, "task_1");
  assert.equal(body.status, "completed");
});

test("deliverCallback: never throws on a failing endpoint", async () => {
  const send = async () => {
    throw new Error("connection refused");
  };
  const res = await deliverCallback(
    { url: "https://down.example" },
    { taskId: "task_2", status: "failed", error: "boom" },
    send,
  );
  assert.equal(res.ok, false);
  assert.match(res.error ?? "", /connection refused/);
});

/**
 * 本轮的收口命题,函数层的那一半。
 *
 * 这条同时是**结构性**守护:它直接调 deliverCallback,所以把脱敏挪到
 * trigger-service 的调用点去(r_c765f2c2 要避免的那种形态 —— 安全性质挂在
 * 「每个新调用点都记得包一层」上)会让它变红,而端到端那条(trigger-service
 * .test.ts 的同名命题)照样全绿。两条各守一半,缺一不可。
 */
test("deliverCallback: redacts inline credentials in payload.error", async () => {
  const sent: string[] = [];
  const send = async (_u: string, _h: Record<string, string>, body: string) => {
    sent.push(body);
  };
  const raw =
    "git clone -- https://bot:ghs_SECRET123@github.com/o/r.git /tmp/x failed: Authentication failed";

  const res = await deliverCallback(
    { url: "https://hook.example/cb" },
    { taskId: "task_3", status: "failed", error: raw },
    send,
  );

  assert.equal(res.ok, true);
  assert.equal(sent.length, 1);
  // 期望值写字面量,不写 redactCreds(raw):同源断言在 redactCreds 自己被改坏
  // 时会跟着一起坏,等于没断言(r_a145da0e)。
  const payload = JSON.parse(sent[0]!);
  assert.equal(
    payload.error,
    "git clone -- https://***@github.com/o/r.git /tmp/x failed: Authentication failed",
  );
  assert.ok(!sent[0]!.includes("ghs_SECRET123"), `凭证串出站了:${sent[0]}`);
  // 契约没被改坏:字段还在、没改名、还是字符串(README 的 Result callback 小节)。
  assert.equal(payload.taskId, "task_3");
  assert.equal(payload.status, "failed");
  assert.equal(typeof payload.error, "string");
});

/**
 * 脱敏不得误伤普通文本。语料里特意放了一个**不含凭证的 https URL** —— 那是
 * 最像凭证、最容易被过宽的正则吃掉的一种;只放一句没有 // 的中文,这条就
 * 什么都没证明。
 *
 * ⚠️ 这条在基线(改动之前)上也是绿的,属现状锁定,不是本轮改动的判别证据
 * (r_4f282970)。它不验证脱敏有没有发生 —— 那是上一条的事。
 */
test("deliverCallback: an error without inline credentials goes out byte-identical", async () => {
  const sent: string[] = [];
  const send = async (_u: string, _h: Record<string, string>, body: string) => {
    sent.push(body);
  };
  // branch-review.ts 里 engine 未启用时的真实文案,外加一个不带凭证的 clone URL。
  const raw =
    "Engine 'x' is not enabled. Enabled: mock. see https://github.com/acme/demo.git";

  await deliverCallback(
    { url: "https://hook.example/cb" },
    { taskId: "task_4", status: "failed", error: raw },
    send,
  );

  // 期望值就是测试自己写下的那个原始输入,不是被测函数算出来的 —— 命题
  // 本身就是「逐字不变」,所以这不是 r_a145da0e 禁的同源断言。
  assert.equal(JSON.parse(sent[0]!).error, raw);
});

/**
 * 两个形状一起守:
 *  (a) 成功回调(没有 error 键)整串 JSON 逐字节不变;
 *  (b) 上游抛的不是 Error 时,`(err as Error).message` 是 undefined,键本来
 *      就该缺席。无条件 redactCreds 会把它变成字符串 "undefined" 发出去,
 *      那是凭空多给外部消费方一个字段值(实测:redactCreds(undefined) ===
 *      "undefined")。生产代码里的 `typeof` 守卫守的就是这一条。
 *
 * ⚠️ (a) 在基线上也绿,属现状锁定(r_4f282970)。(b) 在基线上同样绿 —— 它守
 * 的是本轮**新引入**的那个守卫别被后人「简化」掉,不是本轮改动的判别证据。
 */
test("deliverCallback: a payload with no string error passes through untouched", async () => {
  const sent: string[] = [];
  const send = async (_u: string, _h: Record<string, string>, body: string) => {
    sent.push(body);
  };

  await deliverCallback(
    { url: "https://hook.example/cb" },
    { taskId: "task_5", status: "completed", conclusion: "neutral", findings: [] },
    send,
  );
  assert.equal(
    sent[0],
    '{"taskId":"task_5","status":"completed","conclusion":"neutral","findings":[]}',
  );

  await deliverCallback(
    { url: "https://hook.example/cb" },
    { taskId: "task_6", status: "failed", error: undefined },
    send,
  );
  assert.equal(sent[1], '{"taskId":"task_6","status":"failed"}');
});
