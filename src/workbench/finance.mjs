const get = (id) => document.getElementById(id);
const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const yuan = (minor) => minor == null ? "待补数据" : currency.format(minor / 100);
const today = () => new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
let dashboard;
let conversation;
let draftEditing;
let bridge;
let currentUser;
const keys = new WeakMap();

function notice(text = "", bad = false) {
  get("status").textContent = text;
  get("status").classList.toggle("problem", bad);
}

async function api(path, { method = "GET", body, key } = {}) {
  const response = await fetch(path, {
    method, cache: "no-store",
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = new Error(payload?.message ?? "服务暂不可用");
    error.status = response.status;
    error.code = payload?.code;
    throw error;
  }
  return payload;
}

const post = (path, body, key = crypto.randomUUID()) => api(path, { method: "POST", body, key });
const patch = (path, body, key = crypto.randomUUID()) => api(path, { method: "PATCH", body, key });

function cents(value, { allowZero = false, optional = false } = {}) {
  if (optional && !value) return null;
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(value)) throw new Error("请填写精确到分的金额");
  const [whole, fraction = ""] = value.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!allowZero && amount === 0) throw new Error("该金额需要大于 0");
  return amount;
}

function dom(tag, value, parent, className) {
  const item = document.createElement(tag);
  if (value !== undefined) item.textContent = value;
  if (className) item.className = className;
  if (parent) parent.append(item);
  return item;
}

function control(parent, label, callback) {
  const button = dom("button", label, parent);
  button.type = "button";
  button.addEventListener("click", () => complete(button, callback));
  return button;
}

async function complete(button, callback) {
  if (button.disabled) return;
  button.disabled = true;
  if (!keys.has(button)) keys.set(button, crypto.randomUUID());
  notice("正在办理…");
  try {
    const message = await callback(keys.get(button));
    if (message) notice(message);
    else if (get("status").textContent === "正在办理…") notice("");
    keys.delete(button);
  } catch (error) {
    notice(error instanceof TypeError ? "连接中断，请回到原操作重试。" : error.message, true);
    if (error.status && error.status < 500 && ![409, 429].includes(error.status)) keys.delete(button);
    if (error.status === 401 && currentUser) clearPrivateView();
  } finally {
    button.disabled = false;
  }
}

function bind(id, callback) {
  const form = get(id);
  form.addEventListener("input", () => keys.delete(form.querySelector("button")));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    const data = Object.fromEntries(new FormData(form));
    complete(button, (key) => callback(data, form, key));
  });
}

function list(id, rows, empty, build) {
  const target = get(id);
  target.replaceChildren();
  if (!rows.length) { dom("p", empty, target); return; }
  for (const value of rows) build(value, dom("div", undefined, target, "entry"));
}

function options(selector, items, label) {
  for (const select of document.querySelectorAll(selector)) {
    const previous = select.value;
    select.replaceChildren(dom("option", label));
    select.options[0].value = "";
    for (const item of items) {
      const option = dom("option", item.label, select);
      option.value = item.id;
    }
    if (items.some(({ id }) => id === previous)) select.value = previous;
    else if (items.length === 1 && select.required) select.value = items[0].id;
  }
}

function renderOpening() {
  get("desk-title").textContent = dashboard.household.name;
  get("home-status").textContent = `当前可见 ${dashboard.accounts.length} 个账户 · 上海业务日 ${today()}`;
  get("available").textContent = yuan(dashboard.totalAvailableMinor);
  get("care-balance").textContent = "当前可用 " + yuan(dashboard.totalAvailableMinor);
  const due = dashboard.plans.find((item) => item.mandatory && item.status === "scheduled" && item.remainingMinor > 0);
  get("next-due").textContent = due ? `下一笔必付 · ${due.date} ${due.description} ${yuan(due.remainingMinor)}` : "暂无已录入的到期义务";
  get("goal-summary").textContent = dashboard.goals.length ? `你正在养 ${dashboard.goals.length} 个愿望` : "可以先给想做的事起个名字。";
  options("select[data-accounts]", dashboard.accounts.map((item) => ({ id: item.id, label: `${item.name} · ${yuan(item.availableMinor)}` })), "选择一个账户");
  options("select[data-goals]", dashboard.goals.map((item) => ({ id: item.id, label: item.name })), "选择愿望");
  options("select[data-eggs]", (dashboard.eggs || []).filter((item) => item.availableMinor > 0).map((item) =>
    ({ id: item.id, label: `${item.date} · ${yuan(item.availableMinor)}` })), "选择收益蛋");
  options("#forecast-plans", dashboard.plans.filter(({ status }) => status === "scheduled")
    .map(({ id, description }) => ({ id, label: description })), "不延后");
}

function setHash(value) { if (location.hash === "#" + value) return panel(); location.hash = value; }

function showGate(signedIn) {
  get("auth").hidden = signedIn;
  get("setup").hidden = true;
  get("workspace").hidden = true;
  get("logout").hidden = !signedIn;
  if (!signedIn) {
    currentUser = null;
    dashboard = null;
    conversation = null;
  }
}

async function load() {
  const { user } = await api("/v1/auth/session");
  currentUser = user;
  showGate(true);
  dashboard = await api("/v1/home");
  get("setup").hidden = !dashboard.needsHousehold;
  get("workspace").hidden = !!dashboard.needsHousehold;
  if (dashboard.needsHousehold) return;
  renderOpening();
  await panel();
}

function seedBridge() {
  if (bridge) return;
  try { bridge = JSON.parse(sessionStorage.getItem("chicken-egg.bridge.v1") ?? "null"); }
  catch (error) {
    bridge = null;
    notice("找不到完整的演练选择，请回到演练结算重新带回。", true);
  }
  const form = get("bridge-form");
  if (bridge) {
    form.elements.title.value = bridge.title ?? "";
    form.elements.amount.value = bridge.amountMinor == null ? "" : (bridge.amountMinor / 100).toString();
    form.elements.dueDate.value = bridge.dueDate || today();
  } else notice("请先从一局演练带回一个决定。", true);
}

const panelReaders = {
  bridge: seedBridge, intake: renderDrafts, ledger: () => renderLedger(), calendar: () => runForecast({ startDate: today(), days: 14 }),
  plans: renderPlans, goals: renderGoals, reports: renderReports, settings: renderSettings, membership: renderCommerce,
};

async function panel() {
  if (!dashboard || dashboard.needsHousehold) return;
  const value = location.hash.slice(1);
  const selected = Array.from(document.querySelectorAll("[data-panel]")).some(({ id }) => id === value) ? value : "home";
  for (const item of document.querySelectorAll("[data-panel]")) item.hidden = item.id !== selected;
  for (const item of document.querySelectorAll(".tabs a")) {
    if (item.hash === "#" + selected) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  const heading = get(selected).querySelector("h2");
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  await panelReaders[selected]?.();
}

async function refresh() {
  dashboard = await api("/v1/home");
  renderOpening();
}

function fillCandidate(candidate) {
  const form = get("draft");
  form.elements.kind.value = candidate.kind;
  form.elements.amount.value = (candidate.amountMinor / 100).toString();
  form.elements.date.value = candidate.date || today();
  form.elements.description.value = candidate.description;
  form.elements.description.focus();
}

async function renderDrafts() {
  const { drafts } = await api("/v1/drafts");
  list("draft-list", drafts, "暂无草稿。", (item, area) => {
    const fields = item.fields;
    dom("strong", `${fields.description} · ${yuan(fields.amountMinor)}`, area);
    dom("p", `${fields.date} · ${item.status === "posted" ? "已核实入账" : item.status === "prepared" ? "等待原回执" : "待确认"}`, area);
    if (item.receiptId) {
      control(area, "查原账回执", async () => {
        const detail = await api("/v1/transactions/" + item.receiptId);
        return `回执 ${detail.id} · ${yuan(detail.amountMinor)}`;
      });
    } else {
      if (item.status !== "prepared") control(area, "修改草稿", () => {
        const form = get("draft");
        draftEditing = item;
        fillCandidate({ ...fields, kind: fields.kind === "yield" ? fields.yieldComponent : fields.kind });
        for (const field of ["accountId", "sourceKey", "planId", "originalReceiptId"]) form.elements[field].value = fields[field] ?? "";
        form.querySelector("button").textContent = "保存修改";
        form.scrollIntoView({ block: "start" });
      });
      control(area, "确认这笔真实流水", async (token) => {
        const receipt = await post(`/v1/drafts/${item.id}/confirm`, { version: item.version, confirmDigest: item.confirmDigest }, token);
        await refresh();
        await renderDrafts();
        return `已入账 · 回执 ${receipt.receiptId}`;
      });
    }
  });
}

async function renderLedger(filters = {}) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const payload = await api("/v1/transactions" + (query ? "?" + query : ""));
  list("ledger-list", payload.transactions, "当前日期范围没有已确认流水。", (item, area) => {
    dom("strong", `${item.description} · ${yuan(item.amountMinor)}`, area);
    dom("p", `${item.date} · 回执 ${item.id}`, area);
    if (item.reference) dom("p", item.reference, area);
    if (item.remoteReceipt) dom("p", `Sure 回执 ${item.remoteReceipt.id}`, area);
    control(area, "查看来源", async () => {
      const detail = await api("/v1/transactions/" + item.id);
      dom("p", detail.sourceKey ? `来源编号 ${detail.sourceKey}` : "来源为本人确认的手工记录", area);
      return "已读取当前授权下的来源";
    });
  });
  if (payload.nextCursor) control(get("ledger-list"), "下一页", () => renderLedger({ ...filters, cursor: payload.nextCursor }));
}

async function runForecast(fields) {
  const { baseline, scenario } = await post("/v1/scenarios", fields);
  const existing = (scenario || baseline).days;
  list("forecast-result", existing, "无可用的现金数据。", (row, area) => {
    dom("strong", `${row.date} · 日结 ${yuan(row.closingMinor)}`, area);
    const original = baseline.days.find((item) => item.date === row.date);
    if (original && original.closingMinor !== row.closingMinor) dom("p", "原计划日结 " + yuan(original.closingMinor), area);
    if (row.orderUnknown) dom("p", "到账、付款顺序未定。最紧时 " + yuan(row.minimumMinor) + "，较好时 " + yuan(row.bestOrderMinimumMinor), area);
    if (row.shortfallMinor > 0) dom("p", "预计现金缺口 " + yuan(row.shortfallMinor), area, "problem");
  });
  if (scenario?.minimumOn) get("forecast-result").prepend(dom("p", `最紧日期 ${scenario.minimumOn} · ${yuan(scenario.minimumMinor)}`));
}

async function renderPlans() {
  const { plans } = await api("/v1/plans");
  const progress = await api("/v1/progress");
  get("progress").textContent = `已有 ${progress.balancePoints} 分。今天 ${progress.todayPoints} 分；完成复盘 ${progress.reviewDayCount} 天。`;
  list("plan-list", plans, "暂无现实待办。", (item, area) => {
    dom("strong", `${item.description} · 预计 ${yuan(item.amountMinor)}`, area);
    dom("p", `${item.date} · 已核实 ${yuan(item.paidMinor)} · 待核对 ${yuan(item.remainingMinor)}`, area);
    if (item.review) dom("p", `已复盘（${item.review.basis === "receipt" ? "有回执" : "本人自报"}）`, area);
    if (item.shared || item.status !== "scheduled") return;
    control(area, "结算或补记付款", () => {
      get("draft").elements.planId.value = item.id;
      get("draft").elements.description.value = item.description;
      get("draft").elements.accountId.value = item.accountId;
      return setHash("intake");
    });
    control(area, "这次没买", async (token) => {
      await post(`/v1/plans/${item.id}/reviews`, { version: item.version, outcome: "not-purchased" }, token);
      await refresh(); await renderPlans(); return "已保存本人复盘";
    });
    control(area, "这次花得值", async (token) => {
      await post(`/v1/plans/${item.id}/reviews`, { version: item.version, outcome: "worthwhile" }, token);
      await refresh(); await renderPlans(); return "已保存复盘";
    });
    const change = dom("input", undefined, area);
    change.type = "date"; change.min = today(); change.setAttribute("aria-label", "新的计划日期");
    control(area, "改到这天", async (token) => {
      if (!change.value) throw new Error("先选择新的日期");
      await patch(`/v1/plans/${item.id}`, { version: item.version, action: "reschedule", changes: { date: change.value } }, token);
      await refresh(); await renderPlans(); return "已更新日期";
    });
  });
}

function renderGoals() {
  list("goal-list", dashboard.goals, "你还没有愿望。", (item, area) => {
    dom("strong", item.name, area);
    dom("p", `已核实原始本金 ${yuan(item.originalPrincipalMinor)} · 已孵化 ${yuan(item.reinvestedMinor)}`, area);
    if (item.targetMinor) dom("p", "愿望目标 " + yuan(item.targetMinor), area);
    control(area, "查看来源分配", async () => {
      const data = await api("/v1/goals/" + item.id);
      const all = data.allocations ?? data.goal?.allocations ?? [];
      for (const allocation of all) dom("p", `${allocation.id} · ${yuan(allocation.remainingMinor)}`, area);
      return all.length ? "已显示分配编号" : "尚无可见分配";
    });
  });
  list("egg-list", dashboard.eggs ?? [], "这个账期还没有已核实的收益。", (item, area) => {
    dom("strong", `${item.date} · 到账 ${yuan(item.netMinor)}`, area);
    dom("p", `待分配 ${yuan(item.availableMinor)} · 已孵化 ${yuan(item.reinvestedMinor)}`, area);
    if (item.receiptId) dom("p", "到账回执 " + item.receiptId, area);
  });
}

async function renderReports() {
  const [{ items }, { mandates }] = await Promise.all([api("/v1/inbox"), api("/v1/mandates")]);
  list("inbox-list", items, "暂时没有到期提示。", (item, area) => {
    dom("strong", `${item.day} · ${item.label}`, area);
    control(area, "查看", async () => {
      const result = await api("/v1/notifications/" + item.id);
      if (result.report) renderReport(result.report);
      else if (result.targetId) setHash("plans");
    });
    control(area, "已办", async () => { await post("/v1/notifications/" + item.id + "/actions", { action: "dismissed" }); await renderReports(); });
  });
  list("mandate-list", mandates, "暂无持续委托。", (item, area) => {
    dom("strong", `${item.schedule} · 到 ${item.expiresOn} · ${item.status}`, area);
    if (item.status === "revoked") return;
    control(area, item.status === "paused" ? "恢复" : "暂停", async () => {
      await patch("/v1/mandates/" + item.id, { version: item.version, status: item.status === "paused" ? "active" : "paused" });
      await renderReports();
    });
    control(area, "撤回委托", async () => {
      await api("/v1/mandates/" + item.id, { method: "DELETE", body: { version: item.version } });
      await renderReports();
    });
  });
}

function renderReport(value) {
  const output = get("report-result");
  output.replaceChildren(dom("p", `${value.first} 至 ${value.last} · ${value.coverage}`),
    dom("p", `已核入 ${yuan(value.incoming)} · 已核出 ${yuan(value.outgoing)} · ${value.records} 笔`));
}

async function renderSettings() {
  const [preferences, memory, sure, grants, members] = await Promise.all([
    api("/v1/assistant/preferences"), api("/v1/memories"), api("/v1/connections/sure"), api("/v1/account-grants"), api("/v1/members"),
  ]);
  get("prefs").elements.roleVoices.checked = preferences.roleVoices;
  get("prefs").elements.mediaConsent.checked = preferences.mediaConsent;
  list("memory-list", memory.items, "没有已保存的偏好。", (item, area) => {
    dom("strong", `${item.name} · ${item.value}`, area);
    control(area, "清除此项", async () => { await api("/v1/memories/" + item.id, { method: "DELETE" }); await renderSettings(); });
  });
  list("grant-list", grants.grants, "没有主动共享的账户。", (item, area) => {
    const user = members.members.find(({ id }) => id === item.userId);
    dom("p", `${user?.name ?? item.userId} · ${item.permissions.join("、")} · ${item.active ? "有效" : "已失效"}`, area);
  });
  get("sure-status").textContent = sure.connected ? "本人 Sure 已连接" : sure.available ? "待连接" : "本机尚未设置 Sure 来源";
  get("sure").hidden = !sure.available;
  if (sure.connected) await renderSureAccounts();
}

async function renderSureAccounts() {
  const accounts = await api("/v1/connections/sure/accounts");
  list("sure-accounts", accounts, "Sure 暂无人民币账户。", (item, area) => {
    dom("p", `${item.name} · ${yuan(item.cashMinor)}`, area);
    control(area, "关联这个账户", async (token) => {
      await post("/v1/connections/sure/accounts", { sureAccountId: item.id }, token);
      await refresh(); return "账户已加入";
    });
  });
}

async function renderCommerce() {
  try {
    const data = await api("/v1/offers");
    const items = data.offers ?? data.items ?? [];
    list("offers", items, "可继续使用免费功能。", (item, area) => {
      dom("strong", item.name ?? item.title ?? item.sku, area);
      dom("p", yuan(item.amount_minor ?? item.amountMinor ?? item.priceMinor), area);
      control(area, "查看此方案", async () => {
        const result = await post("/v1/orders", { offer_id: item.sku ?? item.id, offer_version: item.version });
        dom("p", `订单 ${result.id ?? result.orderId} · ${result.status ?? "待核"}`, get("commercial"));
        return "请按该订单的当前状态处理";
      });
    });
    const guide = await api("/v1/life-guide");
    list("guide", guide.cards ?? guide.items ?? [], "当前没有生活指南条目。", (item, area) => {
      dom("strong", item.title, area);
      if (item.advertiser) dom("p", "广告 · " + item.advertiser, area);
      control(area, "隐藏这一条", async () => {
        await post(`/v1/life-guide/cards/${item.id}/feedback`, { action: "hide" }); await renderCommerce();
      });
    });
  } catch (error) {
    if (error.status !== 404) throw error;
    get("offers").textContent = "当前可使用免费功能。";
    get("guide").textContent = "生活指南尚未启用。";
  }
}

bind("login", async (fields, form) => {
  await post("/v1/auth/login", fields);
  form.reset();
  await load();
  return "欢迎回来";
});
bind("register", async (fields, form) => {
  await post("/v1/auth/register", { ...fields, adult: fields.adult === "on" });
  form.reset();
  await load();
  return "个人空间已建立";
});
function clearPrivateView() {
  get("workspace").replaceChildren();
  get("workspace").hidden = true;
  sessionStorage.removeItem("chicken-egg.bridge.v1");
  location.replace("/finance");
}
get("logout").addEventListener("click", () => complete(get("logout"), async () => {
  await post("/v1/auth/logout", {});
  clearPrivateView();
}));
bind("household", async (fields) => { await post("/v1/households", fields); await load(); return "账本已建立"; });
bind("accept", async ({ code }, form, token) => {
  const preview = await post("/v1/invitations/inspect", { token: code }, token);
  if (form.dataset.inspected !== preview.id) {
    form.dataset.inspected = preview.id;
    form.querySelector("button").textContent = "确认加入 " + preview.householdName;
    return `${preview.inviterName} 邀请你加入 ${preview.householdName}。当前没有随邀请共享的账户。`;
  }
  await post("/v1/invitations/accept", { token: code }, token);
  await load();
  return "已加入家庭";
});
bind("start-account", async (fields, form, token) => {
  const openingMinor = cents(fields.opening, { allowZero: true });
  if (Boolean(fields.income) !== Boolean(fields.incomeDate)) throw new Error("预计收入需要同时填日期和金额");
  if ([fields.dueTitle, fields.due, fields.dueDate].some(Boolean) && ![fields.dueTitle, fields.due, fields.dueDate].every(Boolean)) {
    throw new Error("必付事项需要同时填写名称、金额和日期");
  }
  const future = [];
  if (fields.income) future.push({ description: "下笔预计收入", amountMinor: cents(fields.income, { allowZero: true }), date: fields.incomeDate, kind: "income" });
  if (fields.due) future.push({ description: fields.dueTitle, amountMinor: cents(fields.due), date: fields.dueDate, kind: "expense", mandatory: true });
  const account = await post("/v1/accounts", { name: fields.name, openingMinor, asOf: today(), kind: fields.accountKind || "cash" }, token);
  for (let index = 0; index < future.length; index += 1) {
    await post("/v1/plans", { ...future[index], accountId: account.id }, token + ":" + index);
  }
  form.reset(); await refresh(); await setHash("calendar");
  return "起始资料已保存";
});
bind("conversation", async ({ text }, form, token) => {
  if (!conversation) conversation = await post("/v1/conversations", {});
  const result = await post(`/v1/conversations/${conversation.id}/turns`, {
    text, world: "real", expectedVersion: conversation.version,
  }, token);
  conversation = result;
  const turn = result.turns.at(-1).result;
  if (turn.intent === "draft") { fillCandidate(turn.candidate); return "已填草稿建议，请核对实际账户与日期。"; }
  if (turn.intent === "read") return "所选范围可用 " + yuan(turn.facts.totalAvailableMinor);
  if (turn.intent === "scenario") { await setHash("calendar"); return "已打开现金日历。请填写你想比较的日期和钱。"; }
  if (turn.intent === "care") { await setHash("care"); return "已切到照护优先"; }
  return turn.question ?? "请补充这笔事";
});
bind("media", async (fields, form, token) => {
  const file = fields.file;
  if (!file?.size || file.size > 10_000_000) throw new Error("请选择一份有效文件，图片不超过 10 MB，录音不超过 4 MB。");
  const encoded = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("无法读取文件"));
    reader.readAsDataURL(file);
  });
  const mime = file.type === "audio/x-wav" ? "audio/wav" : file.type;
  const result = await post("/v1/intakes/media", { mime, kind: mime.startsWith("audio/") ? "audio" : "image",
    content: encoded, shareWithProvider: fields.consent === "on" }, token);
  if (!result.text) return "这份材料已识别过，请从此前的核对控件继续或手填。";
  get("conversation").elements.text.value = result.text.slice(0, 2000);
  form.reset();
  return "识别文字已填入输入框，请先核对";
});
bind("draft", async (fields, form, token) => {
  const draft = { accountId: fields.accountId, description: fields.description, date: fields.date,
    amountMinor: cents(fields.amount), kind: fields.kind, sourceKey: fields.sourceKey || null,
    planId: fields.planId || null, originalReceiptId: fields.originalReceiptId || null };
  if (draftEditing) {
    await patch("/v1/drafts/" + draftEditing.id, { version: draftEditing.version, changes: draft }, token);
  } else await post("/v1/drafts", draft, token);
  draftEditing = null; form.reset(); form.elements.date.value = today();
  form.querySelector("button").textContent = "保存草稿";
  await renderDrafts();
  return "草稿已保存，余额待你确认后才变化";
});
bind("statement", async (fields, form, token) => {
  if (!fields.file?.size || fields.file.size > 1_048_576) throw new Error("请选择小于 1 MiB 的账单文件");
  const item = await post("/v1/intakes", { type: "statement", text: await fields.file.text(),
    accountId: fields.accountId, format: fields.format }, token);
  list("statement-results", item.rows, "账单没有记录", (row, area) => {
    dom("p", `第 ${row.line} 行 · ${row.description ?? row.reason ?? row.state} · ${row.amountMinor == null ? "" : yuan(row.amountMinor)} · ${row.state}`, area);
    if (row.state === "ready") {
      const box = dom("input", undefined, area);
      box.type = "checkbox"; box.value = row.id; box.checked = true;
      box.setAttribute("aria-label", `选择第 ${row.line} 行`);
    }
  });
  control(get("statement-results"), "把所选行放入草稿箱", async (subKey) => {
    const ids = Array.from(get("statement-results").querySelectorAll("input:checked")).map(({ value }) => value);
    const answer = await post(`/v1/intakes/${item.id}/drafts`, { ids }, subKey);
    await renderDrafts();
    const ready = answer.drafts.filter((row) => row.draft).length;
    const errors = answer.drafts.filter((row) => row.error);
    for (const error of errors) dom("p", `第 ${error.line} 行 · ${error.message}`, get("statement-results"), "problem");
    return `${ready} 条待逐笔确认，${errors.length} 条待核对`;
  });
  return `可核对 ${item.totals.ready} 行 · 重复 ${item.totals.duplicate} 行 · 冲突或错误 ${item.totals.conflict + item.totals.invalid} 行`;
});
bind("ledger-filter", renderLedger);
bind("forecast", async (fields) => {
  const body = { startDate: fields.startDate, days: Number(fields.days), expenses: [], changes: [] };
  if (fields.amount || fields.purchaseDate) {
    if (!fields.amount || !fields.purchaseDate) throw new Error("假设购买需要金额和日期");
    body.expenses.push({ date: fields.purchaseDate, amountMinor: cents(fields.amount), description: "这一天买" });
  }
  if (fields.planId || fields.delayedDate) {
    if (!fields.planId || !fields.delayedDate) throw new Error("改期需要选中现有事项和新日子");
    body.changes.push({ action: "move", planId: fields.planId, date: fields.delayedDate });
  }
  await runForecast(body);
  return "试算已更新";
});
bind("decision", async (fields, form, token) => {
  const result = await post("/v1/decision-cards", { accountId: fields.accountId, date: fields.date,
    amountMinor: cents(fields.amount), description: fields.description, purpose: fields.purpose }, token);
  const area = get("decision-result");
  area.replaceChildren(dom("p", result.question ?? result.message));
  if (result.step === "direct") {
    const link = dom("a", "直接去照护页", area, "button");
    link.href = "#care";
  }
  if (!result.id) return;
  if (result.minimum != null) dom("p", "最低可用 " + yuan(result.minimum), area);
  const later = dom("input", undefined, area);
  later.type = "date"; later.setAttribute("aria-label", "把计划改到哪一天");
  for (const [action,label] of [["buy","按这个计划买"],["delay","改为所选日期"],["skip","先不买"],["cool","冷静 24 小时"]]) {
    control(area, label, async (requestKey) => {
      if (action === "delay" && !later.value) throw new Error("请先选择新的日期");
      const next = await post("/v1/decision-cards/" + result.id + "/choice",
        { action, version: result.version, ...(action === "delay" ? { date: later.value } : {}) }, requestKey);
      area.replaceChildren(dom("p", next.message));
      await refresh(); await renderPlans(); return next.message;
    });
  }
});
bind("plan", async (fields, form, token) => {
  await post("/v1/plans", { ...fields, amountMinor: cents(fields.amount), mandatory: fields.mandatory === "on",
    decisionId: token }, token);
  form.reset(); form.elements.date.value = today(); await refresh(); await renderPlans();
  return "已保存计划，余额暂无变化";
});
bind("bridge-form", async (fields, form, token) => {
  if (!bridge?.sourceKey) throw new Error("请回到演练结算，选择要带回的决定");
  const preview = await post("/v1/bridge-previews", { title: fields.title, amountMinor: cents(fields.amount, { optional: true }),
    dueDate: fields.dueDate, sourceKey: bridge.sourceKey, accountId: fields.accountId }, token);
  const area = get("bridge-result");
  area.replaceChildren(dom("p", `仅预览 · ${preview.plan.description} · ${yuan(preview.plan.amountMinor)}。当前账户可用 ${yuan(preview.facts.availableMinor)}。`));
  control(area, "确认只建现实计划", async (confirmKey) => {
    const result = await post(`/v1/bridge-previews/${preview.id}/confirm`, { version: preview.version, confirmDigest: preview.confirmDigest,
      realSnapshotVersion: preview.realSnapshotVersion }, confirmKey);
    sessionStorage.removeItem("chicken-egg.bridge.v1"); bridge = null;
    await refresh(); await setHash("plans"); return "已建一项待办 · " + result.planId;
  });
  return "已经预览。确认计划后也要等实付才能记账。";
});
bind("goal", async (fields, form, token) => {
  await post("/v1/goals", { name: fields.name, targetMinor: cents(fields.amount, { optional: true }) }, token);
  form.reset(); await refresh(); renderGoals(); return "愿望已建立";
});
bind("allocation", async (fields, form, token) => {
  await post(`/v1/goals/${fields.goalId}/allocations`, { accountId: fields.accountId, amountMinor: cents(fields.amount),
    direction: fields.direction, confirmed: true, ...(fields.direction === "out" ? { allocationId: fields.sourceRef } : { sourceRef: fields.sourceRef || null }),
  }, token);
  await refresh(); renderGoals(); return "已有资金的归属已更新";
});
bind("hatch", async (fields, form, token) => {
  await post(`/v1/eggs/${fields.eggId}/hatches`, { goalId: fields.goalId, amountMinor: cents(fields.amount),
    reinvestmentReceiptId: fields.reinvestmentReceiptId }, token);
  await refresh(); renderGoals(); return "已核对实际再投入";
});
bind("report", async (fields) => {
  renderReport(await post("/v1/reports", { accountIds: [fields.accountId], from: fields.from, to: fields.to }));
  return "报告按当前可见账户计算";
});
bind("mandate", async (fields, form, token) => {
  await post("/v1/mandates", { accountIds: [fields.accountId], purposes: [fields.purpose],
    schedule: fields.schedule, expiresOn: fields.expiresOn, floorMinor: fields.floor ? cents(fields.floor, { allowZero: true }) : 0 }, token);
  await renderReports(); return "已签发定期委托";
});
bind("invite", async (fields, form, token) => {
  const result = await post("/v1/invitations", fields, token);
  return "将口令交给该邮箱的本人 · " + result.token;
});
bind("grant", async (fields, form, token) => {
  const revoke = fields.permission === "revoke";
  await api("/v1/account-grants", {
    method: revoke ? "DELETE" : "PUT", key: token,
    body: { userId: fields.userId, accountId: fields.accountId,
      ...(!revoke ? { permissions: [fields.permission === "confirm" ? "write" : "read"], purposes: ["finance", ...["simulation", "report", "notification", "export"].filter((item) => fields[item] === "on")] } : {}) },
  });
  await renderSettings(); return revoke ? "已撤回" : "这项授权已更新";
});
bind("prefs", async (fields) => {
  await api("/v1/assistant/preferences", { method: "PUT", body: {
    roleVoices: fields.roleVoices === "on", mediaConsent: fields.mediaConsent === "on",
  } });
  return "偏好已更新";
});
bind("memory", async (fields, form, token) => {
  await post("/v1/memories", fields, token); form.reset(); await renderSettings(); return "已保存该偏好";
});
bind("sure", async (fields, form) => {
  await post("/v1/connections/sure", fields); form.reset(); await renderSettings(); return "已验证 Sure 凭证";
});
bind("data-controls", async ({ operation }, form, token) => {
  if (operation === "export") {
    const body = await post("/v1/exports", {});
    const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
    const link = dom("a"); link.href = url; link.download = "chicken-egg-export.json";
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "已生成当前可见资料的下载";
  }
  if (!window.confirm("确认清除选中的资料？")) return "已取消";
  const value = await post("/v1/privacy/erasure-requests", { scope: operation }, token);
  if (operation === "memories") await renderSettings();
  if (operation === "conversations") conversation = null;
  return `已清除 ${value.removed} 项`;
});
bind("redeem", async ({ code }, form, token) => {
  const answer = await post("/v1/benefits/redeem", { code }, token);
  dom("p", `兑换回执 ${answer.id ?? answer.entitlementId}`, get("commercial"));
  form.reset();
  return "已核对福利";
});

for (const input of document.querySelectorAll("[data-today]")) input.value = today();
window.addEventListener("pageshow", (event) => { if (event.persisted) location.reload(); });
window.addEventListener("hashchange", () => panel().catch((error) => notice(error.message, true)));
window.addEventListener("offline", () => {
  get("workspace").hidden = true;
  notice("已离线。重新连接并验证授权后才能查看真实账务。", true);
});
window.addEventListener("online", () => load().catch((error) => notice(error.message, true)));
try { await load(); } catch (error) { showGate(false); if (error.status !== 401) notice(error.message, true); }
