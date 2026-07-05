/**
 * Configuration loader for pi-feishu.
 * Reads config from ~/.pi/pi-feishu/config.toml.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import type { PiFeishuConfig } from "./types.js";
import { DEFAULT_CONFIG } from "./types.js";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Default config directory: ~/.pi/pi-feishu/ */
function getConfigDir(): string {
  return join(homedir(), ".pi", "pi-feishu");
}

/** Config file path */
function getConfigPath(): string {
  return join(getConfigDir(), "config.toml");
}

function getConfigDirPath(): string {
  return getConfigDir();
}

/**
 * Load config from the default location.
 * Creates a template if the file doesn't exist.
 */
export async function loadConfig(): Promise<PiFeishuConfig> {
  const configPath = getConfigPath();

  if (!existsSync(configPath)) {
    await createDefaultConfig();
    throw new ConfigError(
      `Config file not found at ${configPath}. A template has been created. ` +
      "Please edit it with your Feishu app credentials and restart pi."
    );
  }

  const raw = await readFile(configPath, "utf-8");
  const parsed = parseToml(raw) as Record<string, unknown>;

  // Merge with defaults
  const config: PiFeishuConfig = structuredClone(DEFAULT_CONFIG);

  if (parsed.feishu && typeof parsed.feishu === "object") {
    const f = parsed.feishu as Record<string, unknown>;
    config.feishu.appId = typeof f.appId === "string" && f.appId ? f.appId : config.feishu.appId;
    config.feishu.appSecret = typeof f.appSecret === "string" && f.appSecret ? f.appSecret : config.feishu.appSecret;
    config.feishu.encryptKey = typeof f.encryptKey === "string" ? f.encryptKey : "";
    config.feishu.verificationToken = typeof f.verificationToken === "string" ? f.verificationToken : "";
  }

  if (parsed.access && typeof parsed.access === "object") {
    const a = parsed.access as Record<string, unknown>;
    if (Array.isArray(a.allowedOpenIds)) {
      config.access.allowedOpenIds = a.allowedOpenIds.filter((x): x is string => typeof x === "string");
    }
    if (a.unauthorizedBehavior === "ignore" || a.unauthorizedBehavior === "reject") {
      config.access.unauthorizedBehavior = a.unauthorizedBehavior;
    }
  }

  if (parsed.bot && typeof parsed.bot === "object") {
    const b = parsed.bot as Record<string, unknown>;
    if (b.mode === "forward") config.bot.mode = b.mode;
    if (typeof b.showSenderInfo === "boolean") config.bot.showSenderInfo = b.showSenderInfo;
  }

  // Validate required fields
  if (!config.feishu.appId) {
    throw new ConfigError("feishu.appId is required in config.toml");
  }
  if (!config.feishu.appSecret) {
    throw new ConfigError("feishu.appSecret is required in config.toml");
  }

  return config;
}

/** Create default config.toml template */
async function createDefaultConfig(): Promise<void> {
  const configDir = getConfigDirPath();
  if (!existsSync(configDir)) {
    await mkdir(configDir, { recursive: true });
  }

  const template = stringifyToml({
    feishu: {
      appId: "YOUR_APP_ID",
      appSecret: "YOUR_APP_SECRET",
      encryptKey: "",
      verificationToken: "",
    },
    access: {
      allowedOpenIds: [],
      unauthorizedBehavior: "ignore",
    },
    bot: {
      mode: "forward",
      showSenderInfo: true,
    },
  } as unknown as Record<string, unknown>);

  const header = `# pi-feishu configuration
# Create a Feishu bot app at https://open.feishu.cn/app
# Copy your App ID and App Secret below.
# Then add your own open_id to allowedOpenIds (or leave empty for open access).
# To find your open_id: temporarily set allowedOpenIds = [] then message the bot
# (it will reply with your open_id).

`;

  await writeFile(getConfigPath(), header + template, "utf-8");
}

/** Get config template path for display */
export function getConfigFilePath(): string {
  return getConfigPath();
}
