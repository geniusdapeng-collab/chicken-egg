import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, choose, compareRuns, rewind, startRun } from "../src/game.mjs";

function defaultY01() {
  let run = startRun("Y01");
  run = choose(run, "meals", "usual");
  run = choose(run, "shopping", "bundle");
  return choose(run, "coat", "buy");
}

test("Y01 首局 0、只改外套 900、改三项 1,360，演出不变", () => {
  const original = defaultY01();
  const coatOnly = choose(rewind(original, "coat"), "coat", "skip");
  let threeChoices = choose(rewind(original, "meals"), "meals", "six");
  threeChoices = choose(threeChoices, "shopping", "one");
  threeChoices = choose(threeChoices, "coat", "skip");

  assert.deepEqual([original.balanceMinor, coatOnly.balanceMinor, threeChoices.balanceMinor], [0, 90000, 136000]);
  assert.deepEqual(compareRuns(original, coatOnly).changes.map(({ id, differenceMinor }) => [id, differenceMinor]), [["coat", 90000]]);
  assert.deepEqual(compareRuns(original, threeChoices).changes.map(({ differenceMinor }) => differenceMinor), [18000, 28000, 90000]);
  for (const run of [original, coatOnly, threeChoices]) {
    assert.deepEqual(run.timeline.map(({ id }) => id), original.timeline.map(({ id }) => id));
    assert.equal(run.timeline.find(({ id }) => id === "concert").deltaMinor, -48000);
    assert.equal(run.world, "simulation");
  }
  assert.equal(original.selections.coat, "buy");
});

test("F01 整包遇到 160 元缺口且没有扣未付义务，另两路为 700 与 800", () => {
  const start = startRun("F01");
  const pack = choose(start, "class", "pack");
  const trial = choose(rewind(pack, "class"), "class", "trial");
  const wait = choose(rewind(pack, "class"), "class", "wait");
  assert.equal(start.balanceMinor, 420000);
  assert.deepEqual(pack.shortfall, { eventId: "essentials", day: "周六", dueMinor: 60000, missingMinor: 16000 });
  assert.deepEqual(pack.timeline.map(({ balanceMinor }) => balanceMinor), [324000, 44000, 44000]);
  assert.equal(pack.timeline.at(-1).deltaMinor, 0);
  assert.deepEqual([pack.status, trial.status, wait.status], ["shortfall", "settled", "settled"]);
  assert.deepEqual([trial.balanceMinor, wait.balanceMinor], [70000, 80000]);
  assert.equal(compareRuns(pack, trial).differenceMinor, 26000);
});

test("十次重生可复算，快照和各轮选择不互写", () => {
  const original = defaultY01();
  const saved = JSON.stringify(original);
  for (let count = 0; count < 10; count += 1) {
    const branch = rewind(original, "coat");
    assert.equal(branch.balanceMinor, 90000);
    assert.equal(choose(branch, "coat", "skip").balanceMinor, 90000);
    assert.equal(JSON.stringify(original), saved);
  }
  assert.throws(() => { original.timeline[0].balanceMinor = 1; }, TypeError);
  assert.throws(() => { original.selections.coat = "skip"; }, TypeError);
  assert.equal(startRun("F01").balanceMinor, 420000);
});

test("非法卡片、越时选择、未知选项与未到达节点明确拒绝", () => {
  assert.throws(() => startRun("toString"), RangeError);
  const run = startRun("Y01");
  assert.throws(() => choose(run, "coat", "skip"), /只能改变当前/);
  assert.throws(() => choose(run, "meals", "quiet"), /不属于当前事件/);
  assert.throws(() => rewind(run, "coat"), /还没有走到/);
  assert.throws(() => compareRuns(run, defaultY01()), /已结算路线/);
  assert.throws(() => amount(0.1), RangeError);
});
