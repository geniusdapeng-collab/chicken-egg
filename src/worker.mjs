import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FinanceService } from "./finance-core/index.mjs";
import { createMandates } from "./service/mandates.mjs";
import { createReminderPreferences } from "./service/reminder-preferences.mjs";
import { Store } from "./service/store.mjs";

export function runMandatePolling(worker, logger = console) {
  function tick() {
    try {
      const { failures } = worker.tick();
      if (failures.length) logger.error({ event: "reminder_worker", failures });
    } catch (error) {
      logger.error({ event: "reminder_tick_failed", code: error.code ?? error.name });
    }
  }
  tick();
  const timer = setInterval(tick, 30_000);
  return () => clearInterval(timer);
}

export function createReminderWorker(directory, clock = () => new Date()) {
  const store = new Store(resolve(directory, "product.sqlite"));
  try {
    const finance = new FinanceService({ filename: resolve(directory, "finance.sqlite"), clock });
    const preferences = createReminderPreferences({ store, finance, clock });
    return {
      worker: createMandates(store, finance, { clock, preferences }),
      close() { finance.close(); store.close(); },
    };
  } catch (error) {
    store.close();
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const instance = createReminderWorker(process.env.DATA_DIR || ".local");
  const stop = runMandatePolling(instance.worker);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => { stop(); instance.close(); });
  }
  console.log("站内提醒 Worker 已启动");
}
