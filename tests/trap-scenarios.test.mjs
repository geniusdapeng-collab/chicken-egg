import assert from "node:assert/strict";
import test from "node:test";
import { cards, choose, compareRuns, packRun, restoreRun, rewind, simulationBridge, startRun } from "../src/game.mjs";

test("Y03 advances a free trial to a disclosed choice, with exactly one later charge only when kept", () => {
  const initial = startRun("Y03");
  assert.deepEqual(initial.nextChoice.options.map(({ id }) => id), ["trial", "buy-once", "skip"]);
  assert.match(initial.nextChoice.help, /7 天试用期内付 0 元.*第 8 天起按月续费.*39 元.*29 元/u);
  const trial = choose(initial, "trial-offer", "trial");
  assert.equal(trial.nextChoice.id, "renewal");
  assert.equal(trial.balanceMinor, 30000);
  assert.deepEqual(trial.timeline.map(({ id, day, deltaMinor }) => [id, day, deltaMinor]), [
    ["trial-offer", "第 1 日", 0],
    ["renewal-notice", "第 3 日", 0],
  ]);
  const keep = choose(trial, "renewal", "keep");
  const cancel = choose(rewind(keep, "renewal"), "renewal", "cancel");
  const purchase = choose(rewind(keep, "renewal"), "renewal", "switch-once");
  const straightPurchase = choose(rewind(keep, "trial-offer"), "trial-offer", "buy-once");
  const skip = choose(initial, "trial-offer", "skip");
  assert.deepEqual([keep, cancel, purchase, straightPurchase, skip].map(({ status, balanceMinor }) => [status, balanceMinor]), [
    ["settled", 26100], ["settled", 30000], ["settled", 27100], ["settled", 27100], ["settled", 30000],
  ]);
  assert.deepEqual(keep.timeline.filter(({ deltaMinor }) => deltaMinor < 0).map(({ id, day, deltaMinor }) => [id, day, deltaMinor]),
    [["first-renewal", "第 8 日", -3900]]);
  assert.deepEqual(keep.metrics, { renewalPaidMinor: 3900 });
  assert.deepEqual(purchase.metrics, { oneTimePaidMinor: 2900 });
  assert.equal(compareRuns(keep, cancel).differenceMinor, 3900);
  assert.equal(compareRuns(keep, purchase).differenceMinor, 1000);
  assert.throws(() => rewind(straightPurchase, "renewal"), RangeError);
  for (const run of [keep, cancel, purchase, straightPurchase, skip]) {
    assert.deepEqual(restoreRun(packRun(run)), run);
    assert.deepEqual(run.actions, []);
    assert.throws(() => simulationBridge(run, "trial-offer", "game:demo:run:trial-offer"), RangeError);
  }
});

test("Y04 records twelve actual simulation deductions and exposes the 108 yuan full-price difference", () => {
  const initial = startRun("Y04");
  assert.equal(initial.nextChoice.id, "payment-method");
  assert.match(initial.nextChoice.help, /首期今日付 99 元.*每隔 30 天.*共 1188 元.*多 108 元/u);
  const installments = choose(initial, "payment-method", "installments");
  const cash = choose(rewind(installments, "payment-method"), "payment-method", "cash");
  const skip = choose(initial, "payment-method", "skip");
  assert.deepEqual(installments.timeline.map(({ day, deltaMinor }) => [day, deltaMinor]),
    Array.from({ length: 12 }, (_, index) => [`第 ${1 + index * 30} 日`, -9900]));
  assert.deepEqual(installments.metrics, { paidMinor: 118800, payments: 12 });
  assert.deepEqual(cash.metrics, { paidMinor: 108000, payments: 1 });
  assert.deepEqual([installments, cash, skip].map(({ status, balanceMinor }) => [status, balanceMinor]),
    [["settled", 41200], ["settled", 52000], ["settled", 160000]]);
  assert.equal(compareRuns(installments, cash).differenceMinor, 10800);
  assert.deepEqual(restoreRun(packRun(installments)), installments);
  assert.throws(() => choose(installments, "payment-method", "installments"), RangeError);
  assert.throws(() => simulationBridge(installments, "payment-method", "game:demo:run:payment-method"), RangeError);
});

test("new scenario versions are independent from persisted historical saves and private account fields", () => {
  assert.deepEqual(cards.filter(({ id }) => ["Y03", "Y04"].includes(id)).map(({ id, version, custom }) => [id, version, custom]),
    [["Y03", 1, false], ["Y04", 1, false]]);
  for (const id of ["Y03", "Y04"]) {
    assert.throws(() => startRun(id, {}, 2), RangeError);
    assert.throws(() => startRun(id, { openingMinor: 1 }), TypeError);
    assert.throws(() => startRun(id, { accountId: "real-balance" }), TypeError);
  }
  for (const version of [1, 2, 3]) {
    const historical = { cardId: "Y01", packVersion: version, input: { incomeMinor: 600000, payday: 1 },
      selections: { meals: "usual", shopping: "bundle", coat: "skip" } };
    const restored = restoreRun(historical);
    assert.equal(restored.balanceMinor, 90000);
    assert.equal(restored.packVersion, version);
    assert.deepEqual(restored.selections, historical.selections);
  }
});
