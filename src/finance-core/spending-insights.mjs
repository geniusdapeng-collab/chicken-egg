import { add, advance, amount, businessDate, fail } from "./common.mjs";
import { latestCalibration } from "./balances.mjs";
import { receiptView, scopedAccounts } from "./ledger.mjs";
import { currencyCode } from "./portfolio.mjs";

const purpose = "report";
const recentLimit = 8;
const buckets = new Map([
  ["income", "incomeMinor"], ["yield", "incomeMinor"], ["interest", "incomeMinor"], ["dividend", "incomeMinor"],
  ["expense", "expenseMinor"], ["fee", "expenseMinor"], ["refund", "refundMinor"],
]);
const emptyAmounts = () => ({ incomeMinor: 0, expenseMinor: 0, refundMinor: 0 });
const earlier = (left, right) => left < right ? left : right;

function periodRange(period, date) {
  const start = date.slice(0, 7) + "-01";
  if (period === "month") return { from: start, to: date };
  if (period === "previous-month") {
    const to = advance(start, -1);
    return { from: to.slice(0, 7) + "-01", to };
  }
  if (period === "days-90") return { from: advance(date, -89), to: date };
  fail("invalid_insight_period", "请选择本月、上月或最近 90 天");
}

function monthEnd(date) {
  const last = new Date(date + "T00:00:00Z");
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  return last.toISOString().slice(0, 10);
}

function timeBuckets(period, { from, to }) {
  const output = [];
  const byMonth = period === "days-90";
  let start = from;
  while (start <= to) {
    const end = earlier(byMonth ? monthEnd(start) : advance(start, 6), to);
    const label = byMonth ? start.slice(0, 7) : `${start.slice(5)}–${end.slice(5)}`;
    output.push({ label, from: start, to: end, ...emptyAmounts() });
    if (end === to) break;
    start = advance(end, 1);
  }
  return output;
}

function effectOf(record, records, accounts) {
  let original = record;
  const corrected = record.kind === "reversal";
  const accountCurrency = accounts.get(record.accountId).currency;
  if (corrected) {
    original = records.get(record.originalReceiptId);
    if (!original || original.accountId !== record.accountId || (original.currency ?? accountCurrency) !== (record.currency ?? accountCurrency)) {
      fail("unverifiable_insight_correction", "原冲正凭证需要核对后才能生成分析", 409);
    }
  }
  const bucket = buckets.get(original.kind);
  if (!bucket) return null;
  const currency = currencyCode(record.currency ?? accountCurrency);
  const magnitude = amount(record.amountMinor, { nonzero: true });
  return { currency, bucket, value: corrected ? -magnitude : magnitude,
    categoryId: original.categoryId || null, correctionOfKind: corrected ? original.kind : null };
}

function addCategory(categories, bucket, categoryId, value) {
  const entry = categories.get(categoryId) ?? { id: categoryId, label: categoryId ?? "未分类", [bucket]: 0, count: 0 };
  entry[bucket] = add(entry[bucket], value);
  entry.count += 1;
  categories.set(categoryId, entry);
}

function rankedCategories(categories, metric) {
  return [...categories.values()].sort((left, right) => right[metric] - left[metric] || left.label.localeCompare(right.label, "zh-CN"));
}

function updateRecent(group, { record, effect }) {
  const recent = group.recent;
  recent.push({ record, effect });
  recent.sort((left, right) => right.record.date.localeCompare(left.record.date) ||
    right.record.recordedAt.localeCompare(left.record.recordedAt) || left.record.id.localeCompare(right.record.id));
  if (recent.length > recentLimit) recent.pop();
}

export function spendingInsights(state, actor, { period = "month", ...scopeInput }, now, businessDay) {
  const range = periodRange(period, businessDate(businessDay));
  const accounts = scopedAccounts(state, actor, scopeInput, now, "transactions", purpose).filter(({ analysisOnly }) => !analysisOnly);
  const accountById = new Map(accounts.map((record) => [record.id, record]));
  const visible = new Set(accountById.keys());
  // The snapshot already holds all confirmed receipts. One authorized pass avoids sorting or reloading it per ledger page.
  const records = new Map(state.transactions.filter(({ accountId }) => visible.has(accountId)).map((record) => [record.id, record]));
  const groups = new Map();
  for (const record of records.values()) {
    if (record.date < range.from || record.date > range.to) continue;
    const effect = effectOf(record, records, accountById);
    if (!effect) continue;
    const { currency, bucket, value, categoryId } = effect;
    if (!groups.has(currency)) groups.set(currency, { currency, ...emptyAmounts(), count: 0, trend: timeBuckets(period, range),
      expenseCategories: new Map(), incomeCategories: new Map(), recent: [] });
    const group = groups.get(currency);
    group[bucket] = add(group[bucket], value);
    group.count += 1;
    const time = group.trend.find(({ from, to }) => record.date >= from && record.date <= to);
    time[bucket] = add(time[bucket], value);
    if (bucket === "expenseMinor") addCategory(group.expenseCategories, bucket, categoryId, value);
    if (bucket === "incomeMinor") addCategory(group.incomeCategories, bucket, categoryId, value);
    updateRecent(group, { record, effect });
  }
  function publicRecent({ record, effect }) {
    const { id, date, description, kind, amountMinor, accountId } = receiptView(state, actor, record, now, visible, purpose);
    return { id, date, description, kind, amountMinor, accountId, categoryId: effect.categoryId,
      ...(effect.correctionOfKind && { correctionOfKind: effect.correctionOfKind }) };
  }
  return {
    period, ...range, asOf: now, dataVersion: state.version,
    availableAccounts: scopedAccounts(state, actor, {}, now, "transactions", purpose)
      .filter(({ analysisOnly }) => !analysisOnly)
      .map(({ id, name }) => ({ id, name })),
    accounts: accounts.map((account) => {
      const { id, name, currency } = account;
      const anchor = latestCalibration(account, businessDay);
      return { id, name, currency, balanceSource: anchor?.source ?? account.source, balanceAsOf: anchor?.asOf ?? account.asOf };
    }),
    groups: [...groups.values()].sort((left, right) => left.currency.localeCompare(right.currency))
      .map(({ expenseCategories, incomeCategories, recent, ...group }) => ({ ...group,
        netMinor: add(group.incomeMinor, group.refundMinor, -group.expenseMinor),
        categories: rankedCategories(expenseCategories, "expenseMinor"),
        incomeCategories: rankedCategories(incomeCategories, "incomeMinor"),
        recent: recent.map(publicRecent),
      })),
  };
}
