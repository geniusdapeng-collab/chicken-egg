import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { businessDate, check, minorAmount, requiredText, ServiceError } from "./error.mjs";
import { digest } from "./store.mjs";

const scope = "chicken_egg";
const maxPages = 100;
const identifier = /^[a-zA-Z0-9_-]{1,110}$/;

function trustedBase(value) {
  const url = new URL(value);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) {
    throw new Error("SURE_BASE_URL 必须是 HTTPS origin，或本机测试实例");
  }
  return url.origin;
}

function seal(key, user, value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(user));
  const ciphertext = Buffer.concat([cipher.update(value), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((bytes) => bytes.toString("base64url"));
}

function unseal(key, user, [iv, tag, ciphertext]) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(user));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString();
}

function txFields(transaction) {
  return { id: transaction.id, entryId: transaction.entry_id, accountId: transaction.account?.id,
    date: transaction.date, currency: transaction.currency, signedMinor: transaction.signed_amount_cents,
    source: transaction.source, externalId: transaction.external_id, name: transaction.name };
}

function decimalOf(amountMinor) {
  return `${Math.floor(amountMinor / 100)}.${(amountMinor % 100).toString().padStart(2, "0")}`;
}

function expectedReceipt(tx, spec) {
  const receipt = txFields(tx);
  check(typeof receipt.id === "string" && receipt.id && receipt.accountId === spec.account_id &&
    receipt.currency === "CNY" && receipt.date === spec.date && receipt.externalId === spec.external_id &&
    receipt.source === spec.source && receipt.name === spec.name &&
    receipt.signedMinor === (spec.nature === "expense" ? -1 : 1) * spec.minor,
  409, "sure_receipt_conflict", "原账同编号的输入或回执不一致，需人工核对");
  return receipt;
}

export function createSure(store, {
  origin, encryptionKey, request = fetch, clock = Date.now, writeEnabled = false,
} = {}) {
  if (!origin) return null;
  const base = trustedBase(origin);
  const key = Buffer.from(encryptionKey || "", "base64");
  if (key.length !== 32) throw new Error("SURE_CREDENTIAL_KEY_BASE64 需要 32 字节随机密钥");

  async function call(apiKey, route, query, body) {
    const url = new URL(`/api/v1/${route}`, base);
    if (query) url.search = new URLSearchParams(query).toString();
    let response;
    try {
      response = await request(url, {
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-Api-Key": apiKey },
        ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
        redirect: "error", signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceError(503, "sure_unavailable", "Sure 暂不可达，按原确认编号核对");
    }
    if (!response.ok) {
      if ([401, 403].includes(response.status)) {
        throw new ServiceError(403, "sure_permission", "Sure 身份或账户权限不足");
      }
      if (response.status === 429 || response.status >= 500) {
        throw new ServiceError(503, "sure_unavailable", "Sure 暂不可用，按原确认编号核对");
      }
      throw new ServiceError(response.status === 404 ? 404 : 422, "sure_rejected", "Sure 拒绝了当前账户或流水字段");
    }
    try {
      return await response.json();
    } catch {
      throw new ServiceError(503, "sure_unreadable", "Sure 回执无法读取，保留待核对");
    }
  }

  function connection(user) {
    const record = store.get("sure", user, "connection");
    check(record && record.base === base, 409, "sure_not_connected", "请先连接本人的 Sure 账本");
    try {
      return unseal(key, user, record.sealedKey);
    } catch {
      throw new ServiceError(503, "sure_key_unavailable", "无法读取已保存凭证，请重新连接");
    }
  }

  async function accounts(apiKey) {
    const output = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const result = await call(apiKey, "accounts", { page, per_page: 100 });
      check(Array.isArray(result.accounts), 503, "sure_account_shape", "Sure 账户列表格式不符");
      output.push(...result.accounts.filter(({ currency }) => currency === "CNY").map((item) => ({
        id: item.id, name: item.name, cashMinor: item.cash_balance_cents, balanceMinor: item.balance_cents,
        currency: item.currency, kind: item.account_type, asOf: item.updated_at,
      })));
      if (page >= (result.pagination?.total_pages ?? 1)) return output;
    }
    throw new ServiceError(503, "sure_page_limit", "Sure 账户分页超过核对范围");
  }

  async function prior(apiKey, spec) {
    for (let page = 1; page <= maxPages; page += 1) {
      const data = await call(apiKey, "transactions", {
        account_id: spec.account_id, start_date: spec.date, end_date: spec.date, page, per_page: 100,
      });
      check(Array.isArray(data.transactions), 503, "sure_list_shape", "Sure 流水列表格式不符合契约");
      const tx = data.transactions.find((item) => item.external_id === spec.external_id && item.source === spec.source);
      if (tx) return expectedReceipt(tx, spec);
      if (page >= (data.pagination?.total_pages ?? 1)) return null;
    }
    throw new ServiceError(503, "sure_page_limit", "无法完整核对 Sure 流水分页");
  }

  return {
    status(user) {
      const existing = store.get("sure", user, "connection");
      return { available: true, connected: existing?.base === base, writeEnabled, asOf: existing?.asOf ?? null };
    },
    async connect(user, { apiKey }) {
      const credential = requiredText(apiKey, "Sure 访问密钥", 512);
      const result = await accounts(credential);
      store.put("sure", user, "connection", { base, sealedKey: seal(key, user, credential), asOf: clock() });
      return { accounts: result, asOf: clock() };
    },
    disconnect(user) { store.remove("sure", user, "connection"); return { connected: false }; },
    accounts(user) { return accounts(connection(user)); },

    async bindAccount(user, { localAccountId, sureAccountId }) {
      check(identifier.test(localAccountId) && identifier.test(sureAccountId), 422, "invalid_account_id", "账户编号无效");
      const available = await accounts(connection(user));
      const account = available.find(({ id }) => id === sureAccountId);
      check(account, 404, "sure_account_unavailable", "该账户当前不可见");
      store.put("sure-bindings", user, localAccountId, { id: localAccountId, sureAccountId, base });
      return account;
    },

    async writeConfirmed(user, draft) {
      check(writeEnabled, 403, "sure_write_closed", "当前环境的 Sure 写入未开启");
      const binding = store.get("sure-bindings", user, draft.accountId);
      check(binding && binding.base === base, 422, "sure_account_unbound", "请先匹配个人的 Sure 账户");
      const apiKey = connection(user);
      const amountMinor = minorAmount(draft.amountMinor, "金额");
      const date = businessDate(draft.date);
      check(["expense", "income", "yield", "interest", "dividend", "refund"].includes(draft.kind),
        422, "sure_kind_unsupported", "此类流水应使用 Sure 的原账确认入口");
      const external_id = digest({ user, sourceKey: draft.sourceKey || draft.id, account: binding.sureAccountId });
      const spec = {
        account_id: binding.sureAccountId, date, amount: decimalOf(amountMinor), minor: amountMinor,
        name: requiredText(draft.description, "事项"), currency: "CNY", source: scope, external_id,
        nature: draft.kind === "expense" ? "expense" : "income",
      };
      const fingerprint = digest(spec);
      const reservation = store.transaction(() => {
        const found = store.get("sure-outbox", user, external_id);
        check(!found || found.fingerprint === fingerprint, 409, "sure_payload_changed", "相同流水来源的确认金额或描述已更改");
        if (found?.receipt) return found;
        if (found && found.leaseUntil > clock()) throw new ServiceError(409, "sure_pending", "原确认正在核对，请使用相同编号重试");
        const generation = (found?.generation || 0) + 1;
        return store.put("sure-outbox", user, external_id, { id: external_id, fingerprint, generation,
          leaseUntil: clock() + 45_000, state: "reconciling" });
      });
      if (reservation.receipt) return reservation.receipt;
      try {
        let receipt = await prior(apiKey, spec);
        if (!receipt) {
          const { minor, ...transaction } = spec;
          const result = await call(apiKey, "transactions", null, { transaction });
          receipt = expectedReceipt(result, spec);
        }
        store.transaction(() => {
          const current = store.get("sure-outbox", user, external_id);
          check(current.generation === reservation.generation, 409, "sure_attempt_replaced", "凭证正在由更新的任务核对");
          store.put("sure-outbox", user, external_id, { ...current, leaseUntil: 0, state: "verified", receipt });
        });
        return receipt;
      } catch (error) {
        store.transaction(() => {
          const current = store.get("sure-outbox", user, external_id);
          if (current?.generation === reservation.generation) {
            store.put("sure-outbox", user, external_id, { ...current, leaseUntil: 0, state: "reconciling" });
          }
        });
        throw error;
      }
    },
  };
}
