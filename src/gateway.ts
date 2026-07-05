/**
 * Feishu WebSocket gateway — connects to Feishu via WSClient,
 * dispatches message events and card action events.
 */
import {
  Client as LarkClient,
  WSClient,
  EventDispatcher,
} from "@larksuiteoapi/node-sdk";
import type { Logger } from "./logger.js";
import type { AccessControl } from "./access.js";
import type {
  FeishuIncomingMessage,
  ReceiveV1Event,
  CardActionEvent,
  FeishuCardV2,
} from "./types.js";
import { FeishuClient } from "./feishu-client.js";

/** Handler for incoming Feishu messages */
export type MessageHandler = (msg: FeishuIncomingMessage) => Promise<void>;

/** Handler for card action events (button clicks) */
export type CardActionHandler = (action: {
  senderOpenId: string;
  value: Record<string, unknown>;
}) => Promise<{ card?: FeishuCardV2 } | void>;

/** Simple LRU dedup for message IDs */
class LruDedup {
  private readonly max: number;
  private readonly set = new Set<string>();
  private readonly order: string[] = [];

  constructor(max: number) { this.max = max; }

  check(id: string): boolean {
    if (this.set.has(id)) return true;
    this.set.add(id);
    this.order.push(id);
    if (this.order.length > this.max) {
      const evicted = this.order.shift()!;
      this.set.delete(evicted);
    }
    return false;
  }
}

export interface FeishuGatewayOptions {
  appId: string;
  appSecret: string;
  logger: Logger;
  lark: LarkClient;
  feishuClient: FeishuClient;
  access: AccessControl;
  onMessage: MessageHandler;
  onCardAction: CardActionHandler;
}

export class FeishuGateway {
  private readonly wsClient: WSClient;
  private readonly dedup = new LruDedup(1000);
  private readonly logger: Logger;
  private readonly access: AccessControl;
  private readonly feishuClient: FeishuClient;
  private readonly lark: LarkClient;
  private readonly onMessage: MessageHandler;
  private readonly onCardAction: CardActionHandler;
  private started = false;

  constructor(opts: FeishuGatewayOptions) {
    this.lark = opts.lark;
    this.logger = opts.logger.child({ component: "feishu-gateway" });
    this.access = opts.access;
    this.feishuClient = opts.feishuClient;
    this.onMessage = opts.onMessage;
    this.onCardAction = opts.onCardAction;

    this.wsClient = new WSClient({
      appId: opts.appId,
      appSecret: opts.appSecret,
      loggerLevel: 2, // lark sdk's "warn" level
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    const dispatcher = new EventDispatcher({}).register({
      "im.message.receive_v1": async (data: unknown) => {
        const event = data as ReceiveV1Event;
        await this.handleReceiveV1(event);
      },
      "card.action.trigger": async (data: unknown) => {
        const result = await this.handleCardAction(data as CardActionEvent);
        if (result && result.card) {
          return { card: { type: "raw", data: result.card } };
        }
        return {};
      },
    });

    this.logger.info("Connecting to Feishu WebSocket...");
    try {
      await this.wsClient.start({ eventDispatcher: dispatcher });
      this.logger.info("Feishu WebSocket connected successfully");
    } catch (err) {
      this.logger.error("Failed to connect Feishu WebSocket", { err: String(err) });
      throw err;
    }
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.logger.info("Stopping Feishu WebSocket...");
    try {
      this.wsClient.close();
    } catch (err) {
      this.logger.warn("Error stopping Feishu WebSocket", { err: String(err) });
    }
    this.started = false;
  }

  private async handleReceiveV1(event: ReceiveV1Event): Promise<void> {
    const log = this.logger.child({
      messageId: event.message.message_id,
      chatId: event.message.chat_id,
    });

    // Dedup
    if (this.dedup.check(event.message.message_id)) {
      log.debug("Duplicate message, skipping");
      return;
    }

    // Access control
    const decision = this.access.check(event.sender.sender_id.open_id);
    if (!decision.allowed) {
      log.warn("Unauthorized sender", { openId: event.sender.sender_id.open_id, action: decision.action });
      if (decision.action === "reject") {
        const helpText = [
          "⛔ Unauthorized sender.",
          `Your open_id: \`${event.sender.sender_id.open_id}\``,
          "Ask the bot owner to add it to [access].allowedOpenIds in config.toml.",
        ].join("\n");
        await this.feishuClient.replyText(event.message.message_id, helpText).catch(() => {});
      }
      return;
    }

    // Translate the event
    const incoming = await this.translateEvent(event, log);
    if (!incoming) return;

    try {
      await this.onMessage(incoming);
    } catch (err) {
      log.error("Message handler threw", { err: String(err) });
    }
  }

  private async translateEvent(
    event: ReceiveV1Event,
    log: Logger,
  ): Promise<FeishuIncomingMessage | null> {
    const msgType = event.message.message_type;
    let text = "";
    let imageDataUris: string[] | undefined;

    if (msgType === "text") {
      try {
        const parsed = JSON.parse(event.message.content) as { text?: string };
        text = parsed.text ?? "";
      } catch (err) {
        log.error("Failed to parse text content", { err: String(err) });
        return null;
      }
    } else if (msgType === "image") {
      try {
        const parsed = JSON.parse(event.message.content) as { image_key?: string };
        const imageKey = parsed.image_key;
        if (!imageKey) return null;
        // For images, send a placeholder
        // Full image download support can be added via the Feishu resource API
        text = "[Image]";
      } catch (err) {
        log.warn("Failed to process image", { err: String(err) });
        text = "[Image]";
      }
    } else if (msgType === "post") {
      // Rich text - flatten to plain text
      try {
        const parsed = JSON.parse(event.message.content);
        // Try to extract text from post content
        const postContent = parsed?.content?.zh?.paragraphs || parsed?.content?.en?.paragraphs || [];
        const parts: string[] = [];
        for (const p of postContent) {
          for (const e of p?.elements || []) {
            if (e.textRun?.content) parts.push(e.textRun.content);
          }
        }
        text = parts.join(" ").trim();
      } catch {
        text = "[Rich text]";
      }
    } else {
      log.info("Unsupported message type, dropping", { messageType: msgType });
      return null;
    }

    if (!text && !imageDataUris) return null;

    return {
      messageId: event.message.message_id,
      chatId: event.message.chat_id,
      chatType: event.message.chat_type === "group" ? "group" : "p2p",
      senderOpenId: event.sender.sender_id.open_id,
      text: text.trim(),
      ...(imageDataUris ? { imageDataUris } : {}),
      receivedAt: Number(event.message.create_time),
    };
  }

  private async handleCardAction(event: CardActionEvent): Promise<{ card?: FeishuCardV2 } | void> {
    this.logger.info("Card action received", { value: event.action.value, openId: event.operator.open_id });
    const decision = this.access.check(event.operator.open_id);
    if (!decision.allowed) {
      this.logger.warn("Unauthorized card action, ignoring", { openId: event.operator.open_id });
      return;
    }
    try {
      return await this.onCardAction({
        senderOpenId: event.operator.open_id,
        value: event.action.value,
      });
    } catch (err) {
      this.logger.error("Card action handler threw", { err: String(err) });
      return;
    }
  }
}
