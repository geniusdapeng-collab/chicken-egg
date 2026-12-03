import {
  MARKET_FIRST_ITEMS, chooseQuickMarket, finishQuickMarket, packQuickMarket, restoreQuickMarket, startQuickMarket,
} from "/market-first.mjs";

const key = "chicken-egg.quick-market.v1";
const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const price = (minor) => currency.format(minor / 100);
const artPath = (item) => "/art/market-stall-" + item.art + ".webp";

function element(tag, label = "", style = "") {
  const node = document.createElement(tag);
  node.textContent = label;
  node.className = style;
  return node;
}

function button(label, style, onClick) {
  const node = element("button", label, style);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function stats(label, value, name) {
  const group = element("div", "", "quick-stat");
  const output = element("dd", value);
  output.dataset[name] = "";
  group.append(element("dt", label), output);
  return group;
}

function illustration(item, current = false) {
  const image = element("img");
  image.src = artPath(item);
  image.alt = "";
  image.width = 512;
  image.height = 512;
  image.decoding = "async";
  if (current) image.fetchPriority = "high";
  return image;
}

function readStorage() {
  try { return { ok: true, raw: localStorage.getItem(key) }; }
  catch { return { ok: false, raw: null }; }
}

function readRound(raw) {
  return raw === null ? startQuickMarket() : restoreQuickMarket(JSON.parse(raw));
}

export function createQuickMarketView({ onBuy = () => {} } = {}) {
  const panel = element("section", "", "quick-market");
  panel.dataset.marketRoot = "";
  const header = element("header", "", "quick-heading");
  const title = element("h1", "小鸡赶集");
  title.tabIndex = -1;
  header.append(title, element("p", "喜欢就买，犹豫就换。随时收摊看账单。"));
  const body = element("div", "", "quick-body");
  const live = element("p", "", "quick-feedback");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  const navigation = element("nav", "", "quick-navigation");
  navigation.setAttribute("aria-label", "其他游戏模式");
  const story = element("a", "故事模式 · 存档与消费练习 →");
  story.href = "/?mode=story";
  navigation.append(story);
  panel.append(header, live, body, navigation);

  const initial = readStorage();
  let lastSaved = initial.raw;
  let persistence = initial.ok;
  let round;
  let lockUntil = 0;
  let announcement = "";
  try { round = readRound(lastSaved); }
  catch {
    round = startQuickMarket();
    announcement = "上一次赶集的记录读不出来，已打开新一轮。";
  }
  if (!persistence) announcement = "浏览器暂时无法保存。这一轮仍然可以继续。";

  function writeRound(next, focusTarget) {
    round = next;
    if (persistence) {
      try {
        const raw = JSON.stringify(packQuickMarket(round));
        localStorage.setItem(key, raw);
        lastSaved = raw;
      } catch {
        persistence = false;
        announcement += " 浏览器暂时无法保存，这一轮仍可继续。";
      }
    }
    draw(focusTarget);
  }

  function sync() {
    if (!persistence) return true;
    const disk = readStorage();
    if (!disk.ok) {
      persistence = false;
      return true;
    }
    if (disk.raw === lastSaved) return true;
    lastSaved = disk.raw;
    try {
      round = readRound(lastSaved);
      announcement = "已读回另一页的进度。请看一下现在这件商品。";
    } catch {
      announcement = "另一页的记录暂时读不出来。当前页面的进度仍可继续。";
    }
    draw("stage");
    return false;
  }

  function choose(id, action, inputEvent) {
    if (performance.now() < lockUntil || !sync()) return;
    const item = round.nextItem;
    if (item?.id !== id || (action === "buy" && item.priceMinor > round.balanceMinor)) return;
    const next = chooseQuickMarket(round, id, action);
    if (next === round) return;
    const spent = action === "buy";
    announcement = spent ? "买到 " + item.name + " · 花了 " + price(item.priceMinor) + " · 还剩 " + price(next.balanceMinor)
      : "放回 " + item.name + " · 还剩 " + price(next.balanceMinor);
    lockUntil = performance.now() + (spent ? 250 : 130);
    writeRound(next, next.status === "finished" ? "receipt" : inputEvent.detail === 0 ? "stage" : null);
    if (spent) onBuy();
  }

  function stop() {
    if (!sync()) return;
    const next = finishQuickMarket(round);
    if (next === round) return;
    announcement = "";
    writeRound(next, "receipt");
  }

  function restart() {
    if (!sync()) return;
    announcement = "新一轮开始。";
    lockUntil = 0;
    writeRound(startQuickMarket(), "stage");
  }

  function running() {
    const { nextItem: item } = round;
    const section = element("article", "", "quick-stall");
    section.dataset.itemId = item.id;
    const stall = element("div", "", "quick-art");
    stall.append(illustration(item, true));
    const card = element("div", "", "quick-card");
    const label = element("div", "", "quick-item-label");
    label.append(element("span", item.stall), element("span", "第 " + (round.position + 1) + " / " + MARKET_FIRST_ITEMS.length + " 件"));
    const itemTitle = element("h2", item.name);
    itemTitle.tabIndex = -1;
    itemTitle.dataset.stageTitle = "";
    const cost = element("p", price(item.priceMinor), "quick-price");
    cost.dataset.itemPrice = "";
    card.append(label, itemTitle, element("p", item.description, "quick-description"), cost);
    const controls = element("div", "", "quick-actions");
    const fits = round.balanceMinor >= item.priceMinor;
    const buy = button(fits ? "买下 · " + price(item.priceMinor) : "钱不够 · 差 " + price(item.priceMinor - round.balanceMinor), "quick-buy", (event) => choose(item.id, "buy", event));
    buy.dataset.buy = "";
    buy.disabled = !fits;
    const skip = button("换一件", fits ? "quick-skip" : "quick-skip quick-skip-primary", (event) => choose(item.id, "skip", event));
    skip.dataset.skip = "";
    controls.append(buy, skip);
    card.append(controls);
    if (item.detail) {
      const detail = element("details", "", "quick-details");
      detail.append(element("summary", "看看商品细节"), element("p", item.detail));
      card.append(detail);
    }
    section.append(stall, card);
    const tracker = element("ol", "", "quick-track");
    tracker.setAttribute("aria-label", "本轮逛集进度");
    for (const [index, deliverable] of MARKET_FIRST_ITEMS.entries()) {
      const state = index < round.position ? round.decisions[index].action : index === round.position ? "current" : "later";
      const dot = element("li");
      dot.dataset.state = state;
      if (state === "current") dot.setAttribute("aria-current", "step");
      const labels = { buy: "已买", skip: "已放回", current: "正在看", later: "还没逛到" };
      dot.append(element("span", deliverable.name + "，" + labels[state], "quick-sr"));
      tracker.append(dot);
    }
    section.append(tracker);
    return section;
  }

  function receipt() {
    const section = element("section", "", "quick-ticket");
    section.dataset.receipt = "";
    section.dataset.finished = "";
    const heading = element("h2", "赶集小票");
    heading.tabIndex = -1;
    heading.dataset.receiptTitle = "";
    const purchased = round.decisions.filter(({ action }) => action === "buy");
    const metrics = element("dl", "", "quick-receipt-money");
    metrics.append(stats("共花了", price(round.spentMinor), "totalSpent"), stats("还剩", price(round.balanceMinor), "totalRemaining"));
    section.append(heading, metrics);
    if (!purchased.length) section.append(element("p", "这趟没买东西，游戏币都还在。", "quick-empty"));
    const list = element("ul", "", "quick-ticket-lines");
    for (const { item, action, amountMinor } of round.decisions) {
      const row = element("li");
      row.dataset.line = action;
      row.append(illustration(item), element("span", item.name),
        element("strong", action === "buy" ? price(amountMinor) : "放回"));
      list.append(row);
    }
    if (list.childElementCount) section.append(list);
    const again = button("再逛一轮", "quick-buy quick-again", restart);
    again.dataset.restart = "";
    section.append(again);
    return section;
  }

  function draw(focusTarget) {
    const buying = round.status === "shopping";
    const top = element("div", "", "quick-pocket");
    const wallet = element("dl", "", "quick-pocket-money");
    wallet.append(stats("手上还有 · 游戏币", price(round.balanceMinor), "balance"), stats("已买", round.boughtCount + " 件", "purchased"));
    top.append(wallet);
    if (buying) {
      const checkout = button("收摊看小票", "quick-checkout", stop);
      checkout.dataset.receipt = "";
      checkout.dataset.checkout = "";
      top.append(checkout);
    }
    panel.dataset.phase = round.status;
    body.replaceChildren(top, buying ? running() : receipt());
    live.textContent = announcement;
    if (focusTarget) {
      const focus = panel.querySelector(focusTarget === "receipt" ? "[data-receipt-title]" : "[data-stage-title], [data-receipt-title]");
      focus?.focus({ preventScroll: true });
      if (focus && (focusTarget === "receipt" || focus.getBoundingClientRect().bottom < 0)) {
        panel.scrollIntoView({ block: "start", behavior: "instant" });
      }
    }
  }

  panel.addEventListener("keydown", (event) => {
    if (event.repeat && (event.key === "Enter" || event.key === " ") && event.target.matches("[data-buy], [data-skip]")) {
      event.preventDefault();
    }
  });
  draw();
  return { panel, title };
}
