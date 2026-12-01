import { amount, cards, compareRuns, parseAmount, restoreRun, simulationBridge } from "/game.mjs";
import {
  SAVE_KEY, STAMPS, addRun, allocateSimulation, allocationAvailable, branchRun, chooseInSave,
  mergeSaves, newSave, openEvidence, selectBranch, selectRun, selectedRun, setRoles, validateSave,
} from "/game-save.mjs";

const main = document.querySelector("#game");
const saveStatus = document.querySelector("#save-status");
const pilotPanel = document.querySelector("#pilot-observation");
const pilotToggle = document.querySelector("#pilot-toggle");
const pilotLink = document.querySelector("#pilot-link");
const pilotStatus = document.querySelector("#pilot-status");
const bridgeKey = "chicken-egg.bridge.v1";
const cloudResumeKey = "chicken-egg.simulation-reference.v1";
const pilotDeviceKey = "chicken-egg.pilot-device.v1";
let cloud = null;
let cloudId = null;
let compareCloud = null;
let diskVersion = null;
let syncVersion = 0;
let storageAvailable = true;
let storageWarning = "";
let save = newSave();
let screen = "home";
let pilotAvailable = false;
let pilotAccountConsent = false;
let pilotBusy = false;
let pilotEvents = Promise.resolve();

function readLocal() {
  const raw = localStorage.getItem(SAVE_KEY);
  return { raw, value: raw ? validateSave(JSON.parse(raw)) : newSave() };
}

function initialize() {
  try {
    const result = readLocal();
    diskVersion = result.raw;
    save = result.value;
    saveStatus.textContent = "演练资料存于此设备";
  } catch (error) {
    // A malformed save remains in storage until the player explicitly chooses to start over.
    try {
      diskVersion = localStorage.getItem(SAVE_KEY);
      storageWarning = "本机旧存档暂时无法读回，可以开始新演练。";
    } catch {
      storageAvailable = false;
      storageWarning = "当前浏览器不允许保存，关闭页面后进度会清除。";
    }
  }
}

function element(tag, content = "", className = "") {
  const item = document.createElement(tag);
  item.textContent = content;
  item.className = className;
  return item;
}

function button(text, callback, className = "") {
  const item = element("button", text, className);
  item.type = "button";
  item.addEventListener("click", callback);
  return item;
}

function heading(text) {
  const item = element("h1", text);
  item.tabIndex = -1;
  return item;
}

function reveal(caption, content, onOpen) {
  const details = element("details", "", "details");
  details.append(element("summary", caption), content);
  if (onOpen) details.addEventListener("toggle", () => { if (details.open) onOpen(); });
  return details;
}

function link(label, path, className = "") {
  const item = element("a", label, className);
  item.href = path;
  return item;
}

function formField(title, name, props = {}) {
  const label = element("label", title, "field");
  const control = element("input");
  control.name = name;
  Object.assign(control, props);
  label.append(control);
  return label;
}

function attach(panel, title) {
  main.setAttribute("aria-busy", "false");
  main.replaceChildren(panel);
  title.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function notification(message, isError = false) {
  saveStatus.textContent = message;
  saveStatus.classList.toggle("warning-text", isError);
}

function commit(next) {
  if (next === save) return;
  if (storageAvailable) {
    try {
      const actual = localStorage.getItem(SAVE_KEY);
      if (actual !== diskVersion) {
        const current = readLocal();
        diskVersion = current.raw;
        save = current.value;
        notification("另一个页面刚保存了新进度。已读回，请重新选择。", true);
        render();
        return;
      }
      const data = JSON.stringify(next);
      localStorage.setItem(SAVE_KEY, data);
      diskVersion = data;
      notification("已保存于此设备");
    } catch (error) {
      storageAvailable = false;
      notification("本机空间不足或存储受限。本页仍可继续，关闭页面前可尝试账户同步。", true);
    }
  }
  save = next;
}

function perform(make, target = screen) {
  try {
    const previous = save;
    const next = make();
    commit(next);
    screen = target;
    render();
    if (next === save && previous !== next) observeLocalTransition(previous, next);
  } catch (error) {
    notification(error.message, true);
  }
}

function show(view) {
  if (view !== "cloud") {
    cloud = null;
    compareCloud = null;
  }
  screen = view;
  render();
}

const cardById = (cardId) => cards.find((card) => card.id === cardId);

function libraryList(panel) {
  const groups = [
    ["年轻路线", ["Y01", "Y02"]],
    ["带娃路线", ["F01", "F02", "F04"]],
    ["两条路线都能练", ["F03", "L01", "L02", "L03"]],
  ];
  for (const [label, ids] of groups) {
    const routes = element("div", "", "routes");
    for (const id of ids) {
      const card = cardById(id);
      const current = button(card.title, () => perform(() => addRun(save, card.id), "play"));
      current.append(element("small", card.audience));
      routes.append(current);
    }
    panel.append(element("h2", label), routes);
  }
}

function selfSetup() {
  const form = element("form", "", "custom-setup");
  const label = element("label", "想练哪条路线？", "field");
  const route = element("select");
  route.name = "route";
  for (const [value, text] of [["Y01", "年轻路线 · 一整月"], ["F01", "带娃路线 · 到下次发薪前"]]) {
    const item = element("option", text);
    item.value = value;
    route.append(item);
  }
  label.append(route);
  const opening = formField("起步可用现金（元）", "opening", { value: "0", inputMode: "decimal", required: true });
  const income = formField("本月到手工资（元）", "salary", { value: "6000", inputMode: "decimal", required: true });
  const payday = formField("发薪日（1–31）", "day", { type: "number", value: "1", min: "1", max: "31", required: true });
  const sameDayLabel = element("label", "若发薪和支出在同一天，按哪种顺序演练？", "field");
  const sameDayOrder = element("select");
  sameDayOrder.name = "sameDayOrder";
  for (const [value, text] of [["credit-first", "先工资到账，再扣款"], ["debit-first", "先扣款，工资稍后到账"]]) {
    const item = element("option", text);
    item.value = value;
    sameDayOrder.append(item);
  }
  sameDayLabel.append(sameDayOrder);
  const unknown = element("label", "", "inline-field");
  const toggle = element("input");
  toggle.type = "checkbox";
  toggle.addEventListener("change", () => { income.querySelector("input").disabled = toggle.checked; });
  unknown.append(toggle, document.createTextNode("工资金额还不知道"));
  const wish = formField("愿望（可选）", "wish", { placeholder: "例如和家人去看海" });
  const target = formField("想攒的金额（元，可选）", "goal", { inputMode: "decimal" });
  const error = element("p", "", "warning");
  error.setAttribute("role", "alert");
  const submit = element("button", "用我的数字开一局", "primary");
  submit.type = "submit";
  route.addEventListener("change", () => {
    const f01 = route.value === "F01";
    for (const item of [unknown, income, payday, sameDayLabel]) item.hidden = f01;
    opening.querySelector("input").value = f01 ? "4200" : "0";
  });
  form.append(label, opening, income, unknown, payday, sameDayLabel, wish, target, submit, error);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = new FormData(form);
    try {
      const setup = { openingMinor: parseAmount(values.get("opening")), wish: values.get("wish"),
        goalMinor: values.get("goal") ? parseAmount(values.get("goal")) : null };
      if (route.value === "Y01") {
        setup.payday = Number(values.get("day"));
        setup.sameDayOrder = values.get("sameDayOrder");
        setup.incomeMinor = toggle.checked ? null : parseAmount(values.get("salary"));
      }
      perform(() => addRun(save, route.value, setup), "play");
    } catch (problem) {
      error.textContent = problem.message;
    }
  });
  return reveal("用我的数字开局", form);
}

async function jsonApi(path, init) {
  const resp = await fetch(path, { credentials: "same-origin", ...init });
  if (resp.status === 401) throw new Error("请先在真实工作台登录，再自己选择是否关联演练存档。");
  if (resp.status === 409) throw new Error("账户里的存档刚有更新。请再同步一次，两个选择会保留。");
  if (!resp.ok) throw new Error("账户存档现在读不到，本机演练可以继续。");
  return resp.json();
}

function pilotDevice() {
  try {
    const record = JSON.parse(localStorage.getItem(pilotDeviceKey));
    if (record && typeof record.token === "string" && /^[A-Za-z0-9_-]{43}$/.test(record.token) &&
        typeof record.enabled === "boolean" && typeof record.linked === "boolean") return record;
  } catch {
    return null;
  }
  return null;
}

function pilotRequest(path, { body, method = "POST", authenticated = false } = {}) {
  return fetch("/v1/pilot/" + path, { method, cache: "no-store", credentials: authenticated ? "same-origin" : "omit",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
}

function showPilotControls() {
  const device = pilotDevice();
  pilotPanel.hidden = !pilotAvailable && !(device && !navigator.onLine);
  pilotToggle.disabled = pilotBusy || (!device?.enabled && !navigator.onLine);
  pilotToggle.textContent = device?.enabled ? "关闭并清除本机观察记录" : device ? "重试清除观察记录" : "开启匿名观察";
  pilotLink.hidden = !device?.enabled || device.linked || !pilotAccountConsent || !navigator.onLine;
  if (device && !device.enabled) pilotStatus.textContent = navigator.onLine
    ? "本机已停止观察。可以重试清除先前的记录。" : "本机已停止观察。联网后会清除先前的记录。";
}

async function clearPilotDevice(device) {
  if (!navigator.onLine) return false;
  const result = await pilotRequest("anonymous/consent", { method: "DELETE", body: { token: device.token } });
  if (!result.ok && result.status !== 401) return false;
  if (pilotDevice()?.token === device.token) localStorage.removeItem(pilotDeviceKey);
  pilotStatus.textContent = "匿名观察记录已清除。";
  return true;
}

async function refreshPilot() {
  if (navigator.onLine) {
    try {
      const result = await pilotRequest("consent", { method: "GET", authenticated: true });
      pilotAvailable = result.ok || result.status === 401;
      pilotAccountConsent = result.ok && (await result.json()).metricsConsent === true;
      const device = pilotDevice();
      if (pilotAvailable && device && !device.enabled) await clearPilotDevice(device);
    } catch {
      pilotStatus.textContent = "暂时无法连接观察服务。本机仍可试玩。";
    }
  }
  showPilotControls();
}

function observeLocalTransition(previous, next) {
  if (!pilotAvailable || !navigator.onLine) return;
  const device = pilotDevice();
  if (!device?.enabled) return;
  const context = selectedRun(next);
  if (!context) return;
  const { group, active, run } = context;
  const oldGroup = previous.runs.find(({ id }) => id === group.id);
  if (oldGroup === group) return;
  const oldBranch = oldGroup?.branches.find(({ id }) => id === active.id);
  if (oldBranch === active) return;
  const names = [];
  if (!oldGroup) names.push("sim_started");
  const ended = (value) => ["settled", "shortfall"].includes(value.status);
  if (ended(run) && (!oldBranch || !ended(restoreRun(oldBranch.run)))) names.push(active.parentId ? "sim_replayed" : "sim_settled");
  const route = run.cardId.startsWith("Y") ? "young" : run.cardId.startsWith("F") ? "family" : "mixed";
  for (const name of names) {
    const body = { token: device.token, name, eventId: name + ":" + active.id, objectId: group.id,
      route, rulesVersion: String(run.packVersion) };
    pilotEvents = pilotEvents.then(async () => {
      const current = pilotDevice();
      if (!navigator.onLine || !current?.enabled || current.token !== device.token) return;
      const response = await pilotRequest("anonymous/events", { body });
      if (!response.ok) pilotStatus.textContent = "有一项观察未送达，试玩进度已照常保留。";
    }).catch(() => {
      pilotStatus.textContent = "有一项观察未送达，试玩进度已照常保留。";
    });
  }
}

async function accountSync(control) {
  const previous = save;
  control.disabled = true;
  control.textContent = "正在读取账户存档";
  try {
    await jsonApi("/v1/auth/session");
    const remote = await jsonApi("/v1/simulation-saves/main");
    syncVersion = remote.version;
    const data = remote.save ? mergeSaves(validateSave(remote.save), previous) : previous;
    if (save !== previous) throw new Error("同步时本机进度有更新，请再点一次同步。");
    if (remote.save) {
      commit(data);
      screen = "home";
      render();
      notification("已先读到该账户上次带回的演练。继续同步可将此设备的分支也保存到账户。");
      return;
    }
    await upload(data);
    render();
    notification("已关联演练存档，换设备登录后也可读回。");
  } catch (error) {
    notification(error.message, true);
  } finally {
    control.disabled = false;
    control.textContent = "从账户读回或关联本机演练";
  }
}

async function upload(current) {
  const result = await jsonApi("/v1/simulation-saves/main", {
    method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedVersion: syncVersion, save: validateSave(current) }),
  });
  syncVersion = result.version;
}

function stampCards() {
  const list = element("ol", "", "stamps");
  for (const [label, caption] of [
    ["one", "看第一次的逐笔回放"], ["two", "只换一个选择重生并打开差异"], ["three", "喂模拟小鸡并查看来源"],
    ["four", "对比一枚留在篮中、一枚孵回本金的练习"],
  ]) {
    const done = save.stamps.includes(label);
    const item = element("li", (done ? "✓ " + STAMPS[label] : caption), done ? "earned" : "");
    list.append(item);
  }
  if (save.stamps.includes("family")) list.append(element("li", "✓ " + STAMPS.family, "earned"));
  return list;
}

function renderHome() {
  const panel = element("section", "", "panel");
  const top = element("div", "", "hero");
  const detail = heading("同一个发薪日，再过一次");
  top.append(element("span", "从你在意的一件事开始", "kicker"), detail,
    element("p", "愿望、必付和临时的心动放在同一张地图上。换一个决定，看看月底会怎样。"));
  const actions = element("div", "", "actions");
  actions.append(button("拿 6,000 元试玩", () => perform(() => addRun(save, "Y01"), "play"), "primary"));
  if (selectedRun(save)) actions.append(button("继续上一次演练", () => show("play")));
  actions.append(link("管我家的钱", "/finance", "quiet-link"));
  top.append(actions);
  panel.append(top);
  if (storageWarning) panel.append(element("p", storageWarning, "warning"));
  panel.append(selfSetup());
  const linked = element("div", "", "actions");
  linked.append(button("选择已授权的账户开局", (event) => openAccountSetup(event.currentTarget)));
  if (cloudId) linked.append(button("续上一次已授权演练", () => reloadCloud(cloudId)));
  panel.append(linked);
  libraryList(panel);
  const tools = element("section", "", "toolbox");
  tools.append(element("h2", "故事印章"), stampCards());
  const actions2 = element("div", "", "actions");
  actions2.append(button("看看模拟鸡舍", () => show("coop")),
    button(save.preferences.roles ? "关掉角色对白" : "打开角色对白", () => perform(() => setRoles(save, !save.preferences.roles))));
  tools.append(actions2);
  if (save.runs.length) {
    const runs = element("div", "", "actions");
    for (const group of save.runs.slice().reverse()) {
      const active = group.branches.find((branch) => branch.id === group.active);
      const card = cardById(active.run.cardId);
      runs.append(button(card.title + " · " + group.branches.length + " 局", () => perform(() => selectRun(save, group.id), "play")));
    }
    tools.append(reveal("打开旧局", runs));
  }
  const sync = element("div", "", "toolbox");
  sync.append(element("p", "登录后可自行关联演练记录。同一选择的不同结果可以合并成分支。", "muted"));
  sync.append(button("从账户读回或关联本机演练", (event) => accountSync(event.currentTarget)));
  if (syncVersion) {
    sync.append(button("把本机进度保存到账户", async (event) => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        await upload(save);
        notification("已保存到账户");
      } catch (error) {
        notification(error.message, true);
      } finally {
        control.disabled = false;
      }
    }));
  }
  tools.append(reveal("跨设备保存", sync));
  panel.append(tools);
  attach(panel, detail);
}

function timeline(run, title, onOpen) {
  const list = element("ol", "", "history");
  for (const event of run.timeline) {
    const item = element("li");
    const description = element("span", event.choiceLabel ?? event.label);
    description.append(element("small", event.day), element("small", event.note ?? ""));
    let caption = displayAmount(event.deltaMinor, true);
    if (event.outcome === "shortfall") caption = "到期未付，未扣款";
    if (event.outcome === "skipped") caption = "可用资金不足 " + amount(event.optionalShortfallMinor) + "，未扣款";
    if (event.outcome === "unverified") caption = "现金信息待补，未扣款";
    const value = element("span", caption);
    value.append(element("small", "可用余额 " + displayAmount(event.balanceMinor)));
    item.append(description, value);
    list.append(item);
  }
  if (!run.timeline.length) list.append(element("li", "这一天还没有可回放的事件。"));
  return reveal(title, list, onOpen);
}

function displayAmount(minor, signed = false) {
  if (minor === null) return "待补资料";
  return (signed && minor > 0 ? "+" : "") + amount(minor);
}

function compareBlock(group, active, run) {
  const options = group.branches.filter((branch) => branch.id !== active.id && restoreRun(branch.run).status !== "playing");
  if (!options.length) return null;
  const wrap = element("div", "", "comparison");
  const label = element("label", "挑一条旧路线来比较", "field");
  const select = element("select");
  for (const branch of options) {
    const number = group.branches.indexOf(branch) + 1;
    const option = element("option", "第 " + number + " 局");
    option.value = branch.id;
    select.append(option);
  }
  label.append(select);
  const content = element("div");
  function fill() {
    const base = restoreRun(options.find((branch) => branch.id === select.value).run);
    const result = compareRuns(base, run);
    const changes = element("ul", "", "history");
    for (const [index, change] of result.changes.entries()) {
      const row = element("li", "", index === 0 ? "first-change" : "");
      const name = element("span", change.label);
      if (change.previousChoice || change.nextChoice) name.append(element("small", (change.previousChoice ?? "未到这一步") + " → " + (change.nextChoice ?? "未到这一步")));
      if (change.previousDay !== change.nextDay) name.append(element("small", (change.previousDay ?? "未到这一天") + " → " + (change.nextDay ?? "未到这一天")));
      const value = element("span", displayAmount(change.differenceMinor, true));
      if (change.before === "shortfall" && change.after === "posted") value.append(element("small", "这次按时付清"));
      row.append(name, value);
      changes.append(row);
    }
    if (!result.changes.length) changes.append(element("li", "同样的起点和选择，得到了同样的结局。"));
    const evidence = reveal("打开两局差异和来源", changes, () => commit(openEvidence(save, "comparison", select.value)));
    content.replaceChildren(element("p", (result.sameConditions ? "可用余额变化 " : "起点或外部条件改变，余额变化 ") +
      displayAmount(result.differenceMinor, true)), evidence, timeline(base, "回看对比局的时间线"));
  }
  select.addEventListener("change", fill);
  fill();
  wrap.append(label, content);
  return wrap;
}

function stageMap(run) {
  const map = element("ol", "", "mini-map");
  for (const event of run.timeline) {
    const item = element("li", event.day + " · " + event.label);
    if (event.outcome === "shortfall") item.className = "warning-text";
    map.append(item);
  }
  if (run.nextChoice) {
    const next = element("li", run.nextChoice.day + " · 当前决定", "map-current");
    next.setAttribute("aria-current", "step");
    map.append(next);
  }
  return reveal("打开发薪地图", map);
}

function showChoices(panel, current, run, onChoice) {
  if (current.help) panel.append(element("p", current.help, "muted"));
  if (current.urgent) panel.append(link("现在就去照护，演练替我留在这里", "/finance#care", "care-link"));
  if (current.agenda) {
    const schedule = element("form", "", "custom-setup");
    const list = element("ol", "", "agenda");
    for (const [i, { label, available }] of current.agenda.entries()) {
      const row = element("li");
      const field = element("label", "", "inline-field");
      const control = element("input");
      control.type = "checkbox";
      control.name = "lessons";
      control.value = String(i + 1);
      control.checked = available;
      field.append(control, document.createTextNode(label));
      row.append(field);
      list.append(row);
    }
    const recalculate = element("button", "按这些日期另开情景");
    recalculate.type = "submit";
    schedule.append(list, recalculate);
    schedule.addEventListener("submit", (event) => {
      event.preventDefault();
      const lessonDays = new FormData(schedule).getAll("lessons").map(Number);
      if (onChoice) cloudMutation("branches", { mode: "new_scenario", conditions: { variant: "custom-attendance", lessonDays } }, recalculate);
      else perform(() => branchRun(save, "condition", { variant: "custom-attendance", lessonDays }), "play");
    });
    panel.append(reveal("遮住接龙名单，展开自己的课程日历", schedule));
  }
  if (save.preferences.roles && current.battle) {
    const caseNote = element("div", "", "role-card");
    const prompt = element("p", current.battle.prompt);
    const evidence = element("p", current.battle.evidence);
    caseNote.append(element("small", "演练角色 · 预置对白"), prompt, evidence);
    panel.append(reveal(current.battle.optionalForParent ? "帮我挡一挡催促" : "和节俭老丈人说说理由", caseNote));
  }
  if (save.preferences.roles && current.temptation) panel.append(element("span", "黄鼠狼来了 · 一笔可选消费", "kicker"));
  const actions = element("div", "", "actions");
  for (const { id, label } of current.options) {
    actions.append(button(label, (event) => {
      if (onChoice) onChoice(id, event.currentTarget);
      else perform(() => chooseInSave(save, run.nextChoice.id, id), "play");
    }));
  }
  panel.append(actions);
}

function settleDetails(run) {
  const note = element("div", "", "summary-note");
  const { metrics, cardId } = run;
  if (cardId === "Y01" && run.input.openingMinor === 0 && run.input.incomeMinor === 600000 &&
      run.timeline.some((event) => event.id === "concert" && event.outcome === "posted")) {
    note.append(element("p", "这场演出还在。它和其他已付支出都能从时间线里找到。"));
  }
  if (cardId === "Y02") {
    const missing = run.timeline.find((event) => event.optionalShortfallMinor);
    if (missing) note.append(element("p", missing.day + "买咖啡机预计现金缺口 " + amount(missing.optionalShortfallMinor) + "。演练里这笔可选支出放回了。"));
    if (save.preferences.roles && run.timeline.some(({ id, choiceId, outcome }) =>
      id === "machine-after-pay" && choiceId === "buy" && outcome === "posted")) {
      note.append(element("p", "节俭老丈人：这题你赢，日期安排清楚了。", "role-card"));
    }
  }
  if (cardId === "F02" && metrics.spentMinor) {
    note.append(element("p", "三天花费 " + amount(metrics.spentMinor) + "，接送共 " + metrics.minutes + " 分钟。和全选远点相比，多花 " +
      amount(metrics.spentMinor - 15000) + "，少走 " + (180 - metrics.minutes) + " 分钟。"));
    note.append(element("p", "想保住的是" + metrics.dinner + "的晚饭。接送时间单独展示。"));
  }
  if (cardId === "F03" && metrics.spentMinor) {
    note.append(element("p", "模拟实付 " + amount(metrics.spentMinor) + "，已到账报销 " +
      amount(metrics.reimbursedMinor ?? 0) + "，净自付 " + amount(metrics.spentMinor - (metrics.reimbursedMinor ?? 0)) + "。"));
  }
  if (cardId === "F04" && metrics.stock) {
    note.append(element("p", "本周末余 " + metrics.stock + " 片，演练共支付 " + amount(metrics.spentMinor) + "。三箱方案比一箱多占用 ¥84.00，当期实际节省待核。"));
    if (save.preferences.roles && run.selections["stock-check"] === "checked") {
      note.append(element("p", "下次核对：用完了吗，还是后来换了码？", "role-card"));
    }
  }
  if (cardId === "L01") {
    note.append(element("p", "模拟练习本金 " + amount(metrics.investedMinor) + "，第二轮价值变化 " +
      displayAmount(metrics.secondChangeMinor, true) + "，截至第二轮合计 " + amount(run.balanceMinor) + "。"));
  }
  if (cardId === "L02") {
    note.append(element("p", "第 30 日买票前可用 " + amount(metrics.ticketAvailableMinor) +
      "，当日购票缺口 " + amount(metrics.ticketMissingMinor) + "。锁定的 " + amount(metrics.lockedMinor) + " 到第 90 日才变为可用。"));
  }
  if (cardId === "L03") {
    if (run.selections["fee-review"] === "detail" && run.input.variant !== "missing-fees") {
      note.append(element("p", "费用记录：甲在第 26 日扣 5 元，乙在第 29 日扣 15 元。"));
    }
    note.append(element("p", "两份账单期末分别 1,035 元和 1,025 元，本期净收益相差 10 元。" +
      (run.input.variant === "missing-fees" ? "明细缺失，两份账单的费用归因待核。" : "甲净收益 35，乙净收益 25。期末余额已扣过费用，不会重复扣减。")));
  }
  return note;
}

function bridge(run, active, group, eventId) {
  try {
    const preview = simulationBridge(run, eventId,
      `game:${group.id}:${active.id}:${eventId}`);
    sessionStorage.setItem(bridgeKey, JSON.stringify(preview));
    window.location.assign("/finance#bridge");
  } catch (error) {
    notification("暂时无法保存预览。仍可从真实工作台手工写计划。 " + error.message, true);
  }
}

function ending(panel, context) {
  const { group, active, run } = context;
  if (run.shortfall) {
    panel.append(element("p", "这笔已到期。应付 " + amount(run.shortfall.dueMinor) + "，还缺 " +
      amount(run.shortfall.missingMinor) + "。这笔钱尚未扣款。", "warning"));
  } else if (run.missing) {
    panel.append(element("p", run.missing.reason + "。结果处于待补资料，可以另开使用演示数字的情景。", "warning"));
  } else {
    panel.append(settleDetails(run));
  }
  panel.append(timeline(run, "回看本局", () => commit(openEvidence(save, "replay"))));
  const comparison = compareBlock(group, active, run);
  if (comparison) panel.append(comparison);
  if (run.actions.length && run.status === "settled") {
    const actions = element("div", "", "actions");
    panel.append(element("h2", "带一个决定回现实"),
      element("p", "打开的只是计划预览，账户、日期和是否确认在真实工作台决定。", "muted"));
    for (const action of run.actions) {
      actions.append(button(action.button ?? action.title, () => bridge(run, active, group, action.eventId), "primary"));
    }
    panel.append(actions);
  }
  panel.append(element("h2", "回到哪次决定之前"));
  const actions = element("div", "", "actions");
  for (const { id, day, choiceId } of run.timeline) {
    if (choiceId) actions.append(button("回到" + day, () => perform(() => branchRun(save, id), "play")));
  }
  actions.append(button("从本局开头重生", () => perform(() => branchRun(save, "payday"), "play")));
  panel.append(actions);
}

function renderPlay() {
  const context = selectedRun(save);
  if (!context) return show("home");
  const { group, active, run } = context;
  const card = cardById(run.cardId);
  const panel = element("section", "", "panel");
  const attempt = group.branches.findIndex((branch) => branch.id === active.id) + 1;
  panel.append(element("p", "第 " + attempt + " 局 · 模拟日期 " + run.day + " · " + card.title, "meta"));
  if (run.input.variant) panel.append(element("p", card.variants[run.input.variant], "kicker"));
  const settledTitle = run.cardId === "F01" ? "周六的账付清了" : run.balanceMinor ? "这个月还有结余" : "月光结局";
  const title = heading(run.nextChoice?.label ?? (run.shortfall ? "到期还有一笔没付" : run.missing ? "等补资料" : settledTitle));
  panel.append(title, element("strong", "可用余额 " + displayAmount(run.balanceMinor), "balance"));
  if (run.input.wish) panel.append(element("p", "这个月想保住：" + run.input.wish, "muted"));
  panel.append(stageMap(run));
  if (run.nextChoice) {
    showChoices(panel, run.nextChoice, run);
    panel.append(timeline(run, "回看已经发生的事"));
  } else {
    ending(panel, context);
  }
  const changes = element("div", "", "actions utility");
  for (const [key, value] of Object.entries(card.variants)) {
    if (run.input.variant !== key && key !== "custom-attendance") {
      changes.append(button(value, () => perform(() => branchRun(save, "condition", { variant: key, ...(run.input.lessonDays && { lessonDays: undefined }) }), "play")));
    }
  }
  if (run.input.variant) changes.append(button("另一个情景：原演练条件", () =>
    perform(() => branchRun(save, "condition", { variant: undefined, lessonDays: undefined }), "play")));
  if (card.id === "Y01" && run.input.sameDayOrder) {
    const nextOrder = run.input.sameDayOrder === "credit-first" ? "debit-first" : "credit-first";
    changes.append(button("另一个情景：换同日收支顺序", () =>
      perform(() => branchRun(save, "condition", { sameDayOrder: nextOrder }), "play")));
  }
  for (const [index, branch] of group.branches.entries()) {
    if (branch.id !== active.id) changes.append(button("打开第 " + (index + 1) + " 局", () => perform(() => selectBranch(save, branch.id), "play")));
  }
  changes.append(button("模拟鸡舍", () => show("coop")), button("暂停，回到演练首页", () => show("home")));
  panel.append(changes);
  attach(panel, title);
}

function renderCoop() {
  const panel = element("section", "", "panel");
  const title = heading("愿望小鸡");
  const simulation = selectedRun(save);
  panel.append(element("p", "平行世界 · 模拟鸡舍", "meta"), title);
  if (simulation?.run.input.wish) panel.append(element("p", simulation.run.input.wish, "kicker"));
  const currentMinor = save.allocations
    .filter(({ branchId }) => branchId === null || branchId === simulation?.active.id)
    .reduce((sum, { minor }) => sum + minor, 0);
  const target = simulation?.run.input.goalMinor;
  panel.append(element("strong", "模拟小鸡已留存 " + amount(currentMinor) + (target ? " / " + amount(target) : ""), "balance"));
  if (target) {
    const bar = element("progress");
    bar.setAttribute("aria-label", "模拟小鸡的愿望进度");
    bar.max = target;
    bar.value = Math.min(currentMinor, target);
    panel.append(bar);
  }
  panel.append(element("p", "演练留存只算在这只模拟小鸡身上。要核对真实进度，可以去真实工作台。", "muted"));
  const form = element("form", "", "custom-setup");
  const error = element("p", "", "warning");
  error.setAttribute("role", "alert");
  const usable = allocationAvailable(save);
  const practice = usable === 0;
  const limit = practice ? allocationAvailable(save, true) : usable;
  if (limit) {
    form.append(element("p", practice ? "本局没有能留的钱。你可以另用 60 元模拟练习金。" :
      "本局可分配 " + amount(limit)));
    form.append(formField("这次留给小鸡（元）", "minor", { inputMode: "decimal", required: true }));
    const submit = element("button", "喂给模拟小鸡", "primary");
    submit.type = "submit";
    form.append(submit, error);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        const value = parseAmount(new FormData(form).get("minor"));
        commit(allocateSimulation(save, value, practice));
        render();
      } catch (problem) {
        error.textContent = problem.message;
      }
    });
    panel.append(form);
  }
  if (save.allocations.length) {
    const allocations = element("ul", "", "history");
    for (const record of save.allocations) {
      const trial = save.runs.find((item) => item.id === record.runId);
      const from = trial?.branches.find((item) => item.id === record.branchId);
      const label = from ? cardById(from.run.cardId).title + " · 第 " + (trial.branches.indexOf(from) + 1) + " 局" : "独立练习金";
      const item = element("li");
      item.append(element("span", label), element("strong", amount(record.minor)));
      allocations.append(item);
    }
    panel.append(reveal("查看模拟留存来源", allocations, () => commit(openEvidence(save, "allocation"))));
  }
  panel.append(element("h2", "四章进度"), stampCards());
  const actions = element("div", "", "actions");
  actions.append(button("去做留蛋和孵回本金的练习", () => perform(() => addRun(save, "L01"), "play")),
    button("返回演练首页", () => show("home")));
  panel.append(actions);
  attach(panel, title);
}

function postGame(path, body, operation = crypto.randomUUID()) {
  return jsonApi(path, { method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": operation }, body: JSON.stringify(body) });
}

function rememberCloud(id) {
  cloudId = id;
  try {
    sessionStorage.setItem(cloudResumeKey, id);
  } catch {
    notification("本页可演练，但浏览器无法保存上次引用。", true);
  }
}

function showCloud(value) {
  if (!navigator.onLine) {
    cloud = null;
    compareCloud = null;
    return show("home");
  }
  cloud = value;
  screen = "cloud";
  render();
}

async function openAccountSetup(control) {
  control.disabled = true;
  try {
    const data = await jsonApi("/v1/game/snapshot-options");
    if (screen !== "home" || !navigator.onLine) return;
    renderAccountSetup(data.accounts);
  } catch (error) {
    notification(error.message, true);
  } finally {
    control.disabled = false;
  }
}

function renderAccountSetup(accounts) {
  screen = "account-setup";
  const panel = element("section", "", "panel");
  const title = heading("选可以带进演练的账户");
  panel.append(element("p", "真实世界 → 平行世界", "meta"), title,
    element("p", "只复制所选账户在此刻可用余额。账户名称、交易和凭证都留在工作台。以后撤回分享，旧演练会隐藏这次起点。"));
  if (accounts.length === 0) {
    panel.append(element("p", "当前没有获准为模拟提供可用余额的账户。"), link("去真实工作台", "/finance", "quiet-link"));
  } else {
    const form = element("form", "", "custom-setup");
    for (const account of accounts) {
      const entry = element("label", "", "inline-field");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.name = "account";
      checkbox.value = account.id;
      entry.append(checkbox, document.createTextNode(account.name + (account.known ? "" : " · 金额待补")));
      form.append(entry);
    }
    const submit = element("button", "仅用这些余额开始接龙课包演练", "primary");
    submit.type = "submit";
    form.append(submit);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const selected = new FormData(form).getAll("account");
      if (selected.length === 0) return notification("请至少选一个获准的账户。", true);
      submit.disabled = true;
      try {
        const allowed = ["opening_balance_minor"];
        const snapshot = await postGame("/v1/game/snapshots", { account_ids: selected, allowed_fields: allowed });
        const result = await postGame("/v1/game/runs", { script_id: "F01", snapshot_id: snapshot.id, allowed_fields: allowed });
        if (screen === "account-setup") {
          rememberCloud(result.id);
          showCloud(result);
        }
      } catch (error) {
        notification(error.message, true);
      } finally {
        submit.disabled = false;
      }
    });
    panel.append(form);
  }
  panel.append(button("用演示数字，回到首页", () => show("home")));
  attach(panel, title);
}

async function reloadCloud(id, branchId) {
  try {
    const active = await jsonApi("/v1/game/runs/" + id + (branchId ? "?branch_id=" + branchId : ""));
    compareCloud = null;
    showCloud(active);
  } catch (error) {
    cloud = null;
    compareCloud = null;
    show("home");
    notification(error.message, true);
  }
}

async function cloudMutation(suffix, params, control) {
  const current = cloud;
  if (!current?.id) return;
  control.disabled = true;
  try {
    const next = await postGame("/v1/game/runs/" + current.id + "/" + suffix,
      { branch_id: current.activeBranchId, expected_version: current.version, ...params });
    if (cloud === current) {
      compareCloud = null;
      showCloud(next);
    }
  } catch (error) {
    if (cloud === current) await reloadCloud(current.id, current.activeBranchId);
    notification(error.message, true);
  } finally {
    control.disabled = false;
  }
}

async function showCloudCompare(branchId) {
  const current = cloud;
  try {
    const revalidated = await jsonApi("/v1/game/runs/" + current.id + "?branch_id=" + current.activeBranchId);
    const previous = await jsonApi("/v1/game/runs/" + current.id + "?branch_id=" + branchId);
    if (cloud !== current || !navigator.onLine) return;
    if (!revalidated.run || !previous.run) {
      compareCloud = null;
      return showCloud({ ...revalidated, run: null, status: "snapshot_revoked" });
    }
    compareCloud = { result: compareRuns(previous.run, revalidated.run), previousRun: previous.run };
    showCloud(revalidated);
  } catch (error) {
    await reloadCloud(current.id, current.activeBranchId);
    notification(error.message, true);
  }
}

async function cloudBridge(action, control) {
  const current = cloud;
  control.disabled = true;
  try {
    const preview = await postGame("/v1/game/runs/" + current.id + "/bridge-intents",
      { branch_id: current.activeBranchId, event_id: action.eventId });
    if (cloud === current && navigator.onLine) {
      sessionStorage.setItem(bridgeKey, JSON.stringify(preview));
      window.location.assign("/finance#bridge");
    }
  } catch (error) {
    if (cloud === current) await reloadCloud(current.id, current.activeBranchId);
    notification(error.message, true);
  } finally {
    control.disabled = false;
  }
}

function renderCloud() {
  const panel = element("section", "", "panel");
  if (!cloud?.run) {
    const title = heading("暂时无法显示演练明细");
    panel.append(element("p", "平行世界 · 先核验授权", "meta"), title,
      element("p", cloud?.message ?? "请求最新的账户权限后，再显示余额与差额。"),
      button("回到纯演示", () => show("home")));
    attach(panel, title);
    return;
  }
  const current = cloud;
  const { run } = current;
  const card = cardById(run.cardId);
  const title = heading(run.nextChoice?.label ?? (run.shortfall ? "到期还有一笔没付" : run.missing ? "等补资料" : "演练已结算"));
  panel.append(element("p", "平行世界 · 模拟日期 " + run.day, "meta"), title,
    element("strong", "演练可用余额 " + displayAmount(run.balanceMinor), "balance"),
    element("p", "来源核对时间 " + new Date(current.authorizedAsOf).toLocaleString("zh-CN"), "muted"),
    stageMap(run));
  if (run.nextChoice) {
    showChoices(panel, run.nextChoice, run, (optionId, button) =>
      cloudMutation("choices", { node_id: run.nextChoice.id, option_id: optionId }, button));
  }
  if (run.shortfall) panel.append(element("p", "应付 " + amount(run.shortfall.dueMinor) + "，仍缺 " + amount(run.shortfall.missingMinor) + "，未扣款。", "warning"));
  if (run.missing) panel.append(element("p", run.missing.reason, "warning"));
  if (run.status === "settled") panel.append(settleDetails(run));
  panel.append(timeline(run, "回看这局的演练事件"));
  if (compareCloud) {
    const { result, previousRun } = compareCloud;
    const changes = element("ul", "", "history");
    for (const change of result.changes) {
      changes.append(element("li", change.label + " · " + displayAmount(change.differenceMinor, true)));
    }
    const label = result.sameConditions ? "变更的选择与差额" : "另一个情景的差额";
    panel.append(element("h2", label), element("p", displayAmount(result.differenceMinor, true)),
      changes, timeline(previousRun, "回看对比局"));
  }
  const actions = element("div", "", "actions");
  for (const event of run.timeline) {
    if (event.choiceId) actions.append(button("回到" + event.day, (click) =>
      cloudMutation("branches", { mode: "from_choice", savepoint_id: event.id }, click.currentTarget)));
  }
  actions.append(button("从开头重生", (event) => cloudMutation("branches", { mode: "from_payday" }, event.currentTarget)));
  if (run.status === "settled") {
    for (const action of run.actions) actions.append(button(action.button ?? action.title, (event) => cloudBridge(action, event.currentTarget), "primary"));
  }
  for (const [position, branch] of current.branches.entries()) {
    if (branch.id === current.activeBranchId) continue;
    actions.append(button("打开第 " + (position + 1) + " 局", () => reloadCloud(current.id, branch.id)));
    if (branch.status !== "playing" && run.status !== "playing") {
      actions.append(button("与第 " + (position + 1) + " 局比差额", () => showCloudCompare(branch.id)));
    }
  }
  actions.append(button("暂停已授权演练", () => show("home")));
  panel.append(element("p", card.title, "kicker"), actions);
  attach(panel, title);
}

function render() {
  if (screen === "cloud") renderCloud();
  else if (screen === "play") renderPlay();
  else if (screen === "coop") renderCoop();
  else renderHome();
}
window.addEventListener("storage", (event) => {
  if (event.key === pilotDeviceKey) showPilotControls();
  if (storageAvailable && event.key === SAVE_KEY && event.newValue !== diskVersion) {
    try {
      const local = readLocal();
      diskVersion = local.raw;
      save = local.value;
      render();
      notification("已读回此设备另一个页面保存的进度");
    } catch {
      notification("另一个页面的新存档无法读回，本页演练仍可继续", true);
    }
  }
});
pilotToggle.addEventListener("click", async () => {
  pilotBusy = true;
  showPilotControls();
  try {
    const device = pilotDevice();
    if (device) {
      if (device.enabled) localStorage.setItem(pilotDeviceKey, JSON.stringify({ ...device, enabled: false }));
      await clearPilotDevice(device);
    } else {
      const response = await pilotRequest("anonymous/consent", { body: { enabled: true } });
      if (!response.ok) throw new Error("匿名观察暂时无法开启。");
      const { token } = await response.json();
      localStorage.setItem(pilotDeviceKey, JSON.stringify({ token, enabled: true, linked: false }));
      pilotStatus.textContent = "匿名观察已开启。";
    }
  } catch {
    if (pilotDevice()?.enabled !== false) pilotStatus.textContent = "没有保存变更，请稍后重试。";
  } finally {
    pilotBusy = false;
    showPilotControls();
  }
});
pilotLink.addEventListener("click", async () => {
  const device = pilotDevice();
  if (!device?.enabled) return;
  pilotLink.disabled = true;
  try {
    const response = await pilotRequest("link", { authenticated: true, body: { token: device.token, confirmed: true } });
    if (!response.ok) throw new Error("关联暂时无法完成。");
    const current = pilotDevice();
    if (current?.enabled && current.token === device.token) {
      localStorage.setItem(pilotDeviceKey, JSON.stringify({ ...current, linked: true }));
      pilotStatus.textContent = "已关联本机已有的观察记录。后续试玩继续按匿名设备统计。";
    }
  } catch {
    pilotStatus.textContent = "没有关联。请核对真实工作台的试点同意后再试。";
  } finally {
    pilotLink.disabled = false;
    showPilotControls();
  }
});
initialize();
try {
  cloudId = sessionStorage.getItem(cloudResumeKey);
} catch {
  cloudId = null;
}
render();
void refreshPilot();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/simulation-worker.mjs", { type: "module" }).catch(() => {
    if (navigator.onLine && !navigator.serviceWorker.controller) notification("本机可保存选择。离线重开需先成功加载演练页面。", true);
  });
}
window.addEventListener("offline", () => {
  if (screen === "cloud" || screen === "account-setup") show("home");
  notification("离线演练 · 选择继续保存在此设备");
  showPilotControls();
});
let hiddenCloud = null;
document.addEventListener("visibilitychange", () => {
  if (document.hidden && screen === "cloud") {
    hiddenCloud = cloud && { id: cloud.id, branchId: cloud.activeBranchId };
    cloud = null;
    compareCloud = null;
    renderCloud();
  } else if (!document.hidden && hiddenCloud) {
    const resume = hiddenCloud;
    hiddenCloud = null;
    if (navigator.onLine && screen === "cloud") reloadCloud(resume.id, resume.branchId);
  }
});
window.addEventListener("online", () => {
  notification("网络已恢复 · 仍可自选是否同步账户");
  void refreshPilot();
});
