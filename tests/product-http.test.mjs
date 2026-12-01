import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createProduct } from "../src/product-server.mjs";
import { newSave } from "../src/game-save.mjs";

const point = () => new Date("2026-12-01T02:00:00.000Z");
async function system(options = {}) {
  const product = createProduct({ clock: point, allowRegistration: true, ...options });
  product.server.listen(0, "127.0.0.1");
  await once(product.server, "listening");
  return { ...product, url: `http://127.0.0.1:${product.server.address().port}`,
    async close() { product.server.close(); await once(product.server, "close"); } };
}

function browser(url) {
  let cookie;
  return async (path, body, method = body === undefined ? "GET" : "POST", key = randomUUID(), extraHeaders = {}) => {
    const response = await fetch(url + path, {
      method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} :
        { "Content-Type": "application/json", "Idempotency-Key": key }), ...extraHeaders },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
    const result = response.headers.get("Content-Type")?.includes("application/json") ? await response.json() : await response.text();
    return { status: response.status, result };
  };
}

async function account(request, email, cents = 420000) {
  assert.equal((await request("/v1/auth/register", { name: "合成测试员", email, password: "demo password 2026", adult: true })).status, 201);
  assert.equal((await request("/v1/households", { householdName: "演练家庭" })).status, 201);
  const result = await request("/v1/accounts", { name: "日用账户", openingMinor: cents, asOf: "2026-12-01" });
  assert.equal(result.status, 201, JSON.stringify(result));
  return result.result;
}

test("T19: 登录真账，F01 预览到待办及核实付款各只发生一次", async (t) => {
  const app = await system();
  t.after(() => app.close());
  const request = browser(app.url);
  assert.equal((await request("/v1/home")).status, 401);
  const item = await account(request, "planner@example.test");
  const preview = await request("/v1/bridge-previews", {
    sourceKey: "game:scen-a:branch-a:course", title: "先上一节", amountMinor: 10000,
    dueDate: "2026-12-03", accountId: item.id,
  });
  assert.equal(preview.status, 201, JSON.stringify(preview));
  assert.equal((await request("/v1/plans")).result.plans.length, 0);
  const confirm = { version: preview.result.version, realSnapshotVersion: preview.result.realSnapshotVersion,
    confirmDigest: preview.result.confirmDigest };
  const route = `/v1/bridge-previews/${preview.result.id}/confirm`;
  const saved = await request(route, confirm, "POST", "plan-repeat-id");
  assert.equal(saved.status, 201, JSON.stringify(saved));
  const again = await request(route, confirm, "POST", "plan-repeat-id");
  assert.equal(again.result.planId, saved.result.planId);
  assert.equal((await request("/v1/balances")).result.totalAvailableMinor, 420000);
  assert.equal((await request("/v1/transactions")).result.transactions.length, 0);
  assert.equal((await request("/v1/plans")).result.plans.length, 1);
  const draft = await request("/v1/drafts", { accountId: item.id, amountMinor: 10000, kind: "expense",
    date: "2026-12-01", description: "先上一节", sourceKey: "fixture-course", planId: saved.result.planId });
  assert.equal(draft.status, 201, JSON.stringify(draft));
  const payment = `/v1/drafts/${draft.result.id}/confirm`;
  const verified = { version: draft.result.version, confirmDigest: draft.result.confirmDigest };
  const ids = await Promise.all([request(payment, verified, "POST", "receipt-repeat-key"), request(payment, verified, "POST", "receipt-repeat-key")]);
  assert.ok(ids.every(({ status, result }) => status === 200 && result.receiptId === ids[0].result.receiptId), JSON.stringify(ids));
  assert.equal((await request("/v1/balances")).result.totalAvailableMinor, 410000);
  assert.equal((await request("/v1/transactions")).result.transactions.length, 1);
});

test("边界、错误与隐私: 跨站请求、成人条件、导入行和读取权限", async (t) => {
  const app = await system();
  t.after(() => app.close());
  const request = browser(app.url);
  const registration = { name: "测试", email: "owner@test.example", password: "test password 2026", adult: true };
  assert.equal((await request("/v1/auth/register", registration, "POST", "irrelevant", { Origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await request("/v1/auth/register", { ...registration, adult: false })).status, 422);
  const owner = await account(request, registration.email);
  const other = browser(app.url);
  await account(other, "stranger@example.test");
  const preview = await request("/v1/intakes", { type: "statement", format: "chicken-egg-csv-v1", accountId: owner.id,
    text: 'date,amount,kind,description,source_id\n2026-12-01,86.50,expense,"超市,A",source-a\n2026-12-01,86.50,expense,"超市,A",source-a\n2026-02-30,1,expense,日期无效,source-b\n2026-12-01,86.50,expense,"超市,A",source-c' });
  assert.equal(preview.status, 201, JSON.stringify(preview));
  assert.deepEqual(preview.result.totals, { ready: 2, duplicate: 1, conflict: 0, invalid: 1, incomeMinor: 0, expenseMinor: 17300 });
  const path = `/v1/intakes/${preview.result.id}/drafts`;
  assert.equal((await other(path, { ids: ["line-2"] })).status, 404);
  assert.equal((await request(path, { ids: ["line-3"] })).status, 422);
  assert.equal((await request(path, { ids: ["line-2", "line-5"] })).result.drafts.filter((row) => row.draft).length, 2);
  assert.equal((await request("/v1/transactions")).result.transactions.length, 0);
  const crossAccount = await other("/v1/drafts", {
    accountId: owner.id, amountMinor: 100, date: "2026-12-01", kind: "expense", description: "不应看得见",
  });
  assert.equal(crossAccount.status, 404);
});

test("T07/T22: 值班只在有效委托下投递，重跑去重，暂停后旧提醒不公开", async (t) => {
  const app = await system();
  t.after(() => app.close());
  const request = browser(app.url);
  const owner = await account(request, "reports@example.test");
  assert.equal((await request("/v1/plans", { accountId: owner.id, description: "今天房租", amountMinor: 1000,
    date: "2026-12-01", kind: "expense", mandatory: true })).status, 201);
  const mandate = await request("/v1/mandates", { accountIds: [owner.id], purposes: ["due", "daily"], expiresOn: "2026-12-02", schedule: "09:00" });
  assert.equal(mandate.status, 201, JSON.stringify(mandate));
  assert.deepEqual(app.worker.tick(), { emitted: 2, failures: [] });
  assert.deepEqual(app.worker.tick(), { emitted: 0, failures: [] });
  const inbox = await request("/v1/inbox");
  assert.equal(inbox.result.items.length, 2);
  assert.equal((await request("/v1/mandates/" + mandate.result.id, { version: mandate.result.version, status: "paused" }, "PATCH")).status, 200);
  assert.equal((await request("/v1/inbox")).result.items.length, 0);
  assert.equal((await request("/v1/notifications/" + inbox.result.items[0].id)).status, 404);
});

test("T24: 真实工作台、公开试玩、私有存档和退出", async (t) => {
  const app = await system();
  t.after(() => app.close());
  const request = browser(app.url);
  assert.match((await request("/")).result, /平行世界/);
  assert.match((await request("/finance")).result, /真实世界/);
  assert.equal((await request("/finance.mjs")).status, 200);
  assert.equal((await request("/v1/simulation-saves/main")).status, 401);
  const cash = await account(request, "local-mirror@example.test");
  assert.equal((await request("/v1/simulation-saves/main")).result.version, 0);
  assert.equal((await request("/v1/simulation-saves/main", { expectedVersion: 0, save: { world: "real", accountId: "bank" } }, "PUT")).status, 422);
  const firstSave = { expectedVersion: 0, save: newSave() };
  assert.equal((await request("/v1/simulation-saves/main", firstSave, "PUT")).status, 200);
  const snapshot = { account_ids: [cash.id], allowed_fields: ["opening_balance_minor"] };
  const newSnapshot = await request("/v1/game/snapshots", snapshot, "POST", "snapshot-before-erase");
  assert.equal(newSnapshot.status, 201, JSON.stringify(newSnapshot));
  assert.equal((await request("/v1/privacy/erasure-requests", { scope: "simulation" })).status, 201);
  assert.equal((await request("/v1/simulation-saves/main", firstSave, "PUT")).status, 410);
  assert.equal((await request("/v1/game/snapshots", snapshot, "POST", "snapshot-before-erase")).status, 410);
  assert.equal((await request("/v1/simulation-saves/fresh", firstSave, "PUT")).status, 200);
  assert.equal((await request("/v1/auth/logout", {})).status, 200);
  assert.equal((await request("/v1/home")).status, 401);
});

test("product routes preserve the paid receipt when importing another format, calibrating and erasing personal data", async (t) => {
  const app = await system();
  t.after(() => app.close());
  const owner = browser(app.url);
  const other = browser(app.url);
  const cash = await account(owner, "integration-owner@example.test");
  await account(other, "integration-other@example.test", 200);
  const path = "/v1/intakes";
  const record = { schema: "chicken-egg-booked-json-v1", transactions: [{
    currency: "CNY", status: "settled", posted_on: "2026-12-01", posted_at: "2026-12-01T09:30:00+08:00",
    direction: "debit", amount_minor: 10000, description: "合成已付", receipt_id: "source-integration",
  }] };
  const payload = { type: "statement", format: "auto", accountId: cash.id,
    content: Buffer.from(JSON.stringify(record)).toString("base64") };
  assert.equal((await other(path, payload)).status, 404);
  const { result: statement } = await owner(path, payload);
  assert.equal(statement.rows[0].state, "ready");
  const { result: { drafts: [{ draft }] } } = await owner(`/v1/intakes/${statement.id}/drafts`, { ids: [statement.rows[0].id] });
  assert.equal((await owner("/v1/balances")).result.totalAvailableMinor, 420000);
  const { result: paid } = await owner(`/v1/drafts/${draft.id}/confirm`, { version: draft.version, confirmDigest: draft.confirmDigest });
  assert.equal((await owner("/v1/balances")).result.totalAvailableMinor, 410000);
  const duplicate = await owner(path, { type: "statement", accountId: cash.id, format: "auto",
    text: "date,amount,kind,description,source_id\n2026-12-01,100,expense,合成已付,source-integration" });
  assert.equal(duplicate.result.rows[0].state, "matched");
  assert.equal(duplicate.result.rows[0].receiptId, paid.receiptId);
  assert.equal((await owner(`/v1/intakes/${duplicate.result.id}/drafts`, { ids: [duplicate.result.rows[0].id] })).status, 422);

  const original = (await owner("/v1/balances")).result.accounts[0];
  const calibrate = `/v1/accounts/${cash.id}/balance-calibrations`;
  const update = { balanceMinor: 415000, version: original.version, asOf: "2026-12-01", coveredReceiptIds: [paid.receiptId] };
  assert.equal((await owner(calibrate, { ...update, source: "sure" })).status, 422);
  assert.equal((await owner(calibrate, update)).status, 201);
  assert.equal((await owner("/v1/balances")).result.totalAvailableMinor, 415000);
  assert.equal((await other(calibrate)).status, 404);
  const { result: report } = await owner("/v1/reports", { accountIds: [cash.id], from: "2026-12-01", to: "2026-12-01" });
  assert.equal(report.outgoing, 10000);
  assert.equal((await owner("/v1/reports/" + report.id)).result.outgoing, 10000);
  assert.equal((await other("/v1/reports/" + report.id)).status, 404);

  const remember = { name: "试点偏好", value: "合成旧值" };
  const { result: memory } = await owner("/v1/memories", remember, "POST", "remember-request");
  const changed = await owner("/v1/memories/" + memory.id, { ...remember, value: "修正后的合成值", version: memory.version }, "PATCH");
  assert.equal(changed.result.version, 2);
  assert.equal((await owner("/v1/memories", remember, "POST", "remember-request")).result.value, "修正后的合成值");
  const { result: task } = await owner("/v1/exports", {});
  assert.equal((await owner(task.downloadUrl)).result.personal.memories[0].value, "修正后的合成值");
  assert.equal((await other(task.downloadUrl)).status, 404);
  await owner("/v1/privacy/erasure-requests", { scope: "memories" });
  assert.equal((await owner("/v1/memories", remember, "POST", "remember-request")).status, 404);
  const { result: clean } = await owner(task.downloadUrl);
  assert.deepEqual(clean.personal.memories, []);
  assert.equal(clean.financial.transactions[0].id, paid.receiptId);
});

test("T22: overlapping mandates keep one due card and late acknowledgements cannot undo resolution", async (t) => {
  const app = await system();
  t.after(() => app.close());
  const request = browser(app.url);
  const cash = await account(request, "double-mandate@example.test");
  const scope = { accountIds: [cash.id], purposes: ["due"], expiresOn: "2026-12-02", schedule: "09:00" };
  const first = (await request("/v1/mandates", scope)).result;
  await request("/v1/mandates", scope);
  await request("/v1/plans", { accountId: cash.id, description: "单一账单", amountMinor: 20000,
    date: "2026-12-01", kind: "expense", mandatory: true });
  assert.deepEqual(app.worker.tick(), { emitted: 1, failures: [] });
  const { result: { items: [item] } } = await request("/v1/inbox");
  await request("/v1/mandates/" + first.id, { version: first.version }, "DELETE");
  const action = `/v1/notifications/${item.id}/actions`;
  assert.equal((await request(action, { action: "resolved" })).result.state, "resolved");
  assert.equal((await request(action, { action: "read" })).result.state, "resolved");
  assert.equal((await request(action, { action: "dismissed" })).result.state, "dismissed");
  assert.equal((await request(action, { action: "read" })).result.state, "dismissed");
  assert.deepEqual(app.worker.tick(), { emitted: 0, failures: [] });
  assert.deepEqual((await request("/v1/inbox")).result.items, []);
});
