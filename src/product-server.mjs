import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FinanceService } from "./finance-core/index.mjs";
import { commerceRoutes } from "./service/commerce.mjs";
import { createAssistant } from "./service/assistant.mjs";
import { productHttp } from "./service/http.mjs";
import { createHarness } from "./service/harness.mjs";
import { createIdentity } from "./service/identity.mjs";
import { createDecisions } from "./service/decisions.mjs";
import { createMandates } from "./service/mandates.mjs";
import { createPilotMetrics } from "./service/pilot-metrics.mjs";
import { createPrivacyLifecycle } from "./service/privacy.mjs";
import { createReminderPreferences } from "./service/reminder-preferences.mjs";
import { buildRoutes } from "./service/routes.mjs";
import { Store } from "./service/store.mjs";
import { createSure } from "./service/sure.mjs";
import { runMandatePolling } from "./worker.mjs";

export function createProduct({ database = {}, publicOrigin, allowRegistration = false, logger = console,
  clock = () => new Date(), sureConfig = {}, assistantConfig = {}, pilotConfig, commerceFactory = commerceRoutes } = {}) {
  if (publicOrigin && (new URL(publicOrigin).origin !== publicOrigin || !publicOrigin.startsWith("https://"))) {
    throw new Error("PUBLIC_ORIGIN 必须是 HTTPS origin");
  }
  const store = new Store(database.product ?? ":memory:");
  const finance = new FinanceService({ filename: database.finance ?? ":memory:", clock });
  const identity = createIdentity(store, { secure: !!publicOrigin, allowRegistration, clock: () => clock().valueOf() });
  const assistant = createAssistant(store, { ...assistantConfig, clock });
  const preferences = createReminderPreferences({ store, finance, clock });
  const mandates = createMandates(store, finance, { clock, preferences });
  const harness = createHarness({ store, finance, assistant, mandates, clock });
  const pilot = pilotConfig && createPilotMetrics({ ...pilotConfig, store, finance, clock });
  const privacy = createPrivacyLifecycle({ store, finance, clock });
  const decisions = createDecisions(store, finance, assistant, { clock });
  const sure = createSure(store, { ...sureConfig, clock: () => clock().valueOf() });
  const householdOf = (actor) => {
    const { household, member } = finance.dashboard(actor, {});
    return { id: household.id, canManage: member.role === "owner" && !member.removedAt };
  };
  const commerce = commerceFactory({ store, clock, householdOf });
  const apiRoutes = buildRoutes({ identity, store, finance, assistant, mandates, decisions, harness, pilot, privacy, preferences, sure, clock, commerce, logger });
  const server = productHttp({ identity, apiRoutes, origin: publicOrigin, logger });
  server.once("close", () => {
    store.close();
    finance.close();
  });
  return { server, worker: mandates, finance };
}

async function launch(env) {
  const port = Number(env.PORT || 4180);
  const host = env.HOST || "127.0.0.1";
  const publicOrigin = env.PUBLIC_ORIGIN || undefined;
  if (!Number.isInteger(port) || port < 1 || port > 65535 ||
      (!publicOrigin && !["127.0.0.1", "::1", "localhost"].includes(host))) {
    throw new Error("开发方式只接收本机连接。公开主机请先配置 HTTPS PUBLIC_ORIGIN");
  }
  if (env.CHICKEN_EGG_PILOT_ENABLED === "1" && publicOrigin && !env.CHICKEN_EGG_PILOT_KEY) {
    throw new Error("公开试点需要设置独立的 CHICKEN_EGG_PILOT_KEY");
  }
  const dir = resolve(env.DATA_DIR || ".local");
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const { server, worker } = createProduct({
    database: { product: resolve(dir, "product.sqlite"), finance: resolve(dir, "finance.sqlite") },
    publicOrigin, allowRegistration: env.CHICKEN_EGG_ALLOW_REGISTRATION === "1" || !publicOrigin,
    sureConfig: { origin: env.SURE_BASE_URL, encryptionKey: env.SURE_CREDENTIAL_KEY_BASE64,
      writeEnabled: env.SURE_WRITE_ENABLED === "1" },
    assistantConfig: { apiKey: env.DEEPSEEK_MEDIA_APPROVED === "1" ? env.DEEPSEEK_API_KEY : undefined },
    pilotConfig: env.CHICKEN_EGG_PILOT_ENABLED === "1" ? {
      analystActors: (env.CHICKEN_EGG_PILOT_ANALYSTS ?? "").split(",").map((item) => item.trim()).filter(Boolean),
      pseudonymKey: env.CHICKEN_EGG_PILOT_KEY,
    } : undefined,
    commerceFactory: (ports) => commerceRoutes({
      ...ports, fixtureMode: !publicOrigin && env.COMMERCE_FIXTURE_ENABLED === "1",
      fixtureSecret: env.COMMERCE_FIXTURE_SECRET, seatSecret: env.COMMERCE_SEAT_SECRET,
      exposureSecret: env.COMMERCE_EXPOSURE_SECRET,
    }),
  });
  if (env.CHICKEN_EGG_INLINE_WORKER !== "0") {
    const stop = runMandatePolling(worker);
    server.once("close", stop);
  }
  server.listen(port, host, () => console.log(`小鸡下蛋工作台 http://${host}:${port}`));
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await launch(process.env);
