import { amount, cards, choose, compareRuns, rewind, startRun } from "/game.mjs";

const main = document.querySelector("#game");
const originalTitle = main.querySelector("h1").textContent;
let current;
let original;
let attempt;

function element(tag, content, cls) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (cls) node.className = cls;
  return node;
}

function button(text, onClick) {
  const node = element("button", text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function heading(text) {
  const node = element("h1", text);
  node.tabIndex = -1;
  return node;
}

function routeButtons(dest) {
  for (const { id, title, audience } of cards) {
    const option = button(title, () => {
      current = startRun(id);
      original = null;
      attempt = 1;
      render();
    });
    option.append(element("small", audience));
    dest.append(option);
  }
}

function attach(panel, title) {
  main.replaceChildren(panel);
  title.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function renderRoutes() {
  const panel = element("section", "", "panel");
  const title = heading(originalTitle);
  const routes = element("div", "", "routes");
  routeButtons(routes);
  panel.append(title, element("p", "换一个决定，看看月底会剩下多少。"), routes);
  attach(panel, title);
}

function timeline(run, label) {
  const list = element("ol", "", "history");
  for (const { day, label, choiceLabel, deltaMinor, balanceMinor, outcome } of run.timeline) {
    const item = element("li");
    const description = element("span", choiceLabel ?? label);
    description.append(element("small", day));
    const value = element("span", outcome === "shortfall"
      ? "到期未付，未扣款"
      : (deltaMinor > 0 ? "+" : "") + amount(deltaMinor));
    value.append(element("small", "可用余额 " + amount(balanceMinor)));
    item.append(description, value);
    list.append(item);
  }
  const details = element("details", "", "details");
  details.append(element("summary", label), list);
  return details;
}

function comparison(base, run) {
  const result = compareRuns(base, run);
  const area = element("section");
  const list = element("ul", "", "history");
  for (const { label, differenceMinor, before, after } of result.changes) {
    const row = element("li");
    const value = element("span", (differenceMinor > 0 ? "+" : "") + amount(differenceMinor));
    if (before === "shortfall" && after === "posted") value.append(element("small", "这次按时付清"));
    row.append(element("span", label), value);
    list.append(row);
  }
  const original = timeline(base, "回看第 1 局");
  area.append(element("h2", "和第 1 局相比"),
    element("p", "可用余额变化 " + (result.differenceMinor > 0 ? "+" : "") + amount(result.differenceMinor)),
    list, original);
  return area;
}

function render() {
  const panel = element("section", "", "panel");
  const { nextChoice, shortfall } = current;
  const stage = nextChoice?.day ?? shortfall?.day ?? (current.cardId === "Y01" ? "第 30 日" : "周六");
  panel.append(element("p", "第 " + attempt + " 局 · 模拟日期 " + stage, "meta"));
  const settledTitle = current.cardId === "F01" ? "周六的账付清了" : "这个月还有结余";
  const title = heading(nextChoice?.label ?? (shortfall ? "到期还有一笔没付" : current.balanceMinor ? settledTitle : "月光结局"));
  panel.append(title, element("strong", "可用余额 " + amount(current.balanceMinor), "balance"));
  const actions = element("div", "", "actions");
  if (nextChoice) {
    if (current.cardId === "F01") {
      panel.append(element("p", "整包 960 元，单次 100 元。你还要在周五付房租，周六留出基本生活费。"));
    }
    for (const { id, label } of nextChoice.options) {
      actions.append(button(label, () => {
        current = choose(current, nextChoice.id, id);
        render();
      }));
    }
    panel.append(actions, timeline(current, "回看已经发生的事"));
  } else {
    if (shortfall) {
      panel.append(element("p", "这笔已到期。应付 " + amount(shortfall.dueMinor) +
        "，还缺 " + amount(shortfall.missingMinor) + "。这笔钱尚未扣款。", "warning"));
    }
    panel.append(timeline(current, "回看本局"));
    if (original) panel.append(comparison(original, current));
    original ??= current;
    panel.append(element("h2", "回到哪次决定之前"));
    for (const { id, day, choiceId } of current.timeline) {
      if (choiceId) actions.append(button("回到" + day, () => {
        current = rewind(current, id);
        attempt += 1;
        render();
      }));
    }
    actions.append(button("选择其他关卡", renderRoutes));
    panel.append(actions);
  }
  attach(panel, title);
}

routeButtons(document.querySelector("#routes"));
