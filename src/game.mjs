const SCENARIOS = {
  Y01: {
    title: "黄鼠狼叼来的外套券",
    audience: "年轻路线",
    start: 0,
    choices: [
      { id: "meals", day: "第 7 日", label: "午餐要加点几次？", options: [
        ["usual", "保持习惯，升级 15 次", 30000],
        ["six", "只选最想吃的 6 次", 12000],
      ] },
      { id: "shopping", day: "第 23 日", label: "购物券就差一点，凑单吗？", options: [
        ["bundle", "凑三个小单", 42000],
        ["one", "只买需要的一件", 14000],
      ] },
      { id: "coat", day: "第 30 日", label: "最后一件外套，900 元。接下这张券吗？", options: [
        ["buy", "现在买", 90000],
        ["skip", "先把外套放回去", 0],
      ] },
    ],
    timeline: [
      ["payday", "第 1 日", "工资到账", 600000],
      ["rent", "第 5 日", "付本月房租", -240000],
      "meals",
      ["transport", "第 14 日", "为吃饭和通勤留好钱", -150000],
      ["concert", "第 20 日", "保住这场演出", -48000],
      "shopping",
      "coat",
    ],
  },
  F01: {
    title: "把接龙名单遮住",
    audience: "带娃路线",
    start: 420000,
    choices: [
      { id: "class", day: "周一", label: "十二节课只能去八节，怎么选？", options: [
        ["pack", "现在付 960 元报整包", 96000],
        ["trial", "先付 100 元体验一次", 10000],
        ["wait", "今天先不报", 0],
      ] },
    ],
    timeline: [
      "class",
      ["rent", "周五", "付房租", -280000],
      ["essentials", "周六", "付基本生活费", -60000],
    ],
  },
};

function getScenario(id) {
  if (!Object.hasOwn(SCENARIOS, id)) {
    throw new RangeError("未知的演练卡");
  }
  return SCENARIOS[id];
}

function getChoice(scenario, id) {
  return scenario.choices.find((choice) => choice.id === id);
}

function getOption(choice, id) {
  const option = choice?.options.find(([optionId]) => optionId === id);
  if (!option) {
    throw new RangeError("选择不属于当前事件");
  }
  return option;
}

function execute(cardId, selections) {
  const scenario = getScenario(cardId);
  let balanceMinor = scenario.start;
  let status = "settled";
  let nextChoice = null;
  let shortfall = null;
  const timeline = [];
  for (const source of scenario.timeline) {
    const choice = typeof source === "string" ? getChoice(scenario, source) : null;
    if (choice && !Object.hasOwn(selections, choice.id)) {
      nextChoice = Object.freeze({
        id: choice.id,
        day: choice.day,
        label: choice.label,
        options: Object.freeze(choice.options.map(([id, label, costMinor]) =>
          Object.freeze({ id, label, costMinor }))),
      });
      status = "playing";
      break;
    }
    const [id, day, label, expectedMinor] = choice
      ? [choice.id, choice.day, choice.label, -getOption(choice, selections[choice.id])[2]]
      : source;
    const beforeMinor = balanceMinor;
    let deltaMinor = expectedMinor || 0;
    let outcome = "posted";
    if (beforeMinor + deltaMinor < 0) {
      if (choice) {
        outcome = "skipped";
      } else {
        outcome = "shortfall";
        status = "shortfall";
        shortfall = Object.freeze({
          eventId: id, day, dueMinor: -expectedMinor, missingMinor: -(beforeMinor + expectedMinor),
        });
      }
      deltaMinor = 0;
    }
    balanceMinor += deltaMinor;
    timeline.push(Object.freeze({
      id,
      day,
      label,
      choiceId: choice ? selections[choice.id] : null,
      choiceLabel: choice ? getOption(choice, selections[choice.id])[1] : null,
      beforeMinor,
      deltaMinor,
      balanceMinor,
      outcome,
    }));
    if (shortfall) break;
  }
  return Object.freeze({
    world: "simulation",
    cardId, status, timeline: Object.freeze(timeline), nextChoice,
    openingMinor: scenario.start, balanceMinor, shortfall,
    selections: Object.freeze({ ...selections }),
  });
}

/** A run consumes only versioned, fixed mock inputs. Monetary amounts are integer yuan cents. */
export function startRun(cardId) {
  return execute(cardId, {});
}

export function choose(run, choiceId, optionId) {
  if (run.nextChoice?.id !== choiceId) {
    throw new RangeError("只能改变当前待选事件。已走过的事件可在重生时改变。");
  }
  getOption(getChoice(getScenario(run.cardId), choiceId), optionId);
  return execute(run.cardId, { ...run.selections, [choiceId]: optionId });
}

/** Fork just before any previously visited choice, keeping choices made before it. */
export function rewind(run, choiceId) {
  if (!Object.hasOwn(run.selections, choiceId)) {
    throw new RangeError("还没有走到这个决定");
  }
  const prefix = {};
  for (const choice of getScenario(run.cardId).choices) {
    if (choice.id === choiceId) break;
    prefix[choice.id] = run.selections[choice.id];
  }
  return execute(run.cardId, prefix);
}

export function compareRuns(first, second) {
  if (first.cardId !== second.cardId || first.nextChoice || second.nextChoice) {
    throw new RangeError("请选择同一张卡片的两条已结算路线");
  }
  const rows = new Map(first.timeline.map((event) => [event.id, [event, null]]));
  for (const event of second.timeline) {
    if (rows.has(event.id)) rows.get(event.id)[1] = event;
    else rows.set(event.id, [null, event]);
  }
  const changes = [];
  for (const [id, [before, after]] of rows) {
    const differenceMinor = (after?.deltaMinor ?? 0) - (before?.deltaMinor ?? 0);
    if (differenceMinor || before?.choiceId !== after?.choiceId || before?.outcome !== after?.outcome) {
      changes.push(Object.freeze({
        id, label: (after ?? before).label, differenceMinor,
        before: before?.outcome ?? "not-reached",
        after: after?.outcome ?? "not-reached",
      }));
    }
  }
  return Object.freeze({
    differenceMinor: second.balanceMinor - first.balanceMinor,
    changes: Object.freeze(changes),
  });
}

const cny = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });

export function amount(minor) {
  if (!Number.isSafeInteger(minor)) throw new RangeError("金额必须是安全整数分");
  return cny.format(minor / 100);
}

export const cards = Object.freeze(Object.entries(SCENARIOS).map(([id, { title, audience }]) =>
  Object.freeze({ id, title, audience })));
