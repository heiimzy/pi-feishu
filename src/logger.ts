/**
 * Minimal structured logger for pi-feishu.
 * No external dependencies — uses console.error with JSON formatting.
 */

export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

const LEVEL_NUM: Record<LogLevel, number> = {
  trace: 0, debug: 1, info: 2, warn: 3, error: 4,
};

const LEVEL_LABELS: Record<LogLevel, string> = {
  trace: "TRC", debug: "DBG", info: "INF", warn: "WRN", error: "ERR",
};

export class Logger {
  private readonly name: string;
  private readonly minLevel: number;

  constructor(name: string, level: LogLevel = "info") {
    this.name = name;
    this.minLevel = LEVEL_NUM[level] ?? 2;
  }

  private log(level: LogLevel, msg: string, extras?: Record<string, unknown>): void {
    if (LEVEL_NUM[level] < this.minLevel) return;
    const timestamp = new Date().toISOString();
    const label = LEVEL_LABELS[level];
    const extra = extras ? ` ${JSON.stringify(extras)}` : "";
    console.error(`[${timestamp}] [${label}] [${this.name}] ${msg}${extra}`);
  }

  trace(msg: string, extras?: Record<string, unknown>): void { this.log("trace", msg, extras); }
  debug(msg: string, extras?: Record<string, unknown>): void { this.log("debug", msg, extras); }
  info(msg: string, extras?: Record<string, unknown>): void { this.log("info", msg, extras); }
  warn(msg: string, extras?: Record<string, unknown>): void { this.log("warn", msg, extras); }
  error(msg: string, extras?: Record<string, unknown>): void { this.log("error", msg, extras); }

  /** Create a child logger with a sub-component name (or any label) */
  child(extras: { component: string } | Record<string, string>): Logger {
    const label = 'component' in extras ? extras.component : JSON.stringify(extras);
    return new Logger(`${this.name}:${label}`, this.getLevel());
  }

  private getLevel(): LogLevel {
    for (const [k, v] of Object.entries(LEVEL_NUM)) {
      if (v === this.minLevel) return k as LogLevel;
    }
    return "info";
  }
}
