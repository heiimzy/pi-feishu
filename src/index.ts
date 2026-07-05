/**
 * pi-feishu — Feishu/Lark adapter for pi coding agent.
 *
 * Bridges Feishu messages into pi sessions via WebSocket.
 * - Incoming Feishu messages → injected as pi user messages
 * - pi responses → sent back to Feishu chat
 * - Card actions → routed to permission handlers
 *
 * Config: ~/.pi/pi-feishu/config.toml
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Client as LarkClient } from "@larksuiteoapi/node-sdk";
import { Logger } from "./logger.js";
import { loadConfig, ConfigError, getConfigFilePath } from "./config.js";
import type { PiFeishuConfig, FeishuIncomingMessage, FeishuCardV2 } from "./types.js";
import { FeishuClient } from "./feishu-client.js";
import { FeishuGateway } from "./gateway.js";
import { AccessControl } from "./access.js";

type CardColor = "green" | "red" | "yellow" | "blue" | "grey" | "purple";

export default async function (pi: ExtensionAPI) {
  const log = new Logger("pi-feishu", "info");
  let config: PiFeishuConfig | undefined;
  let larkClient: LarkClient | undefined;
  let feishuClient: FeishuClient | undefined;
  let gateway: FeishuGateway | undefined;
  let started = false;

  /** Active chat sessions: chatId → pending reply message ID */
  const chatSessions = new Map<string, { pendingReplyMessageId?: string }>();

  // =========================================================================
  // Helper: build a status card
  // =========================================================================
  function buildStatusCard(title: string, body: string, color: CardColor = "blue"): FeishuCardV2 {
    return {
      schema: "2.0",
      config: { update_multi: true },
      header: { title: { content: title, tag: "plain_text" }, template: color },
      body: { elements: [{ tag: "markdown", content: body }] },
    };
  }

  // =========================================================================
  // session_start — initialize Feishu gateway
  // =========================================================================
  pi.on("session_start", async (_event, ctx) => {
    if (started) return; // already running

    // Load config
    try {
      config = await loadConfig();
      log.info("Config loaded successfully");
    } catch (err) {
      if (err instanceof ConfigError) {
        ctx.ui.notify(err.message, "error");
        log.error(err.message);
      }
      return;
    }

    // Init Feishu SDK
    larkClient = new LarkClient({
      appId: config.feishu.appId,
      appSecret: config.feishu.appSecret,
    });

    feishuClient = new FeishuClient(larkClient);
    const access = new AccessControl(
      config.access.allowedOpenIds,
      config.access.unauthorizedBehavior,
    );

    // ===================================================================
    // onMessage: Feishu message → pi
    // ===================================================================
    const onMessage = async (msg: FeishuIncomingMessage) => {
      log.info(`Feishu message: ${msg.text.slice(0, 80)}`, { chatId: msg.chatId, from: msg.senderOpenId });

      let sender = "";
      if (config!.bot.showSenderInfo && feishuClient) {
        try { sender = await feishuClient.getUserName(msg.senderOpenId); }
        catch { sender = msg.senderOpenId; }
      }

      let piText = msg.text;
      if (sender && msg.chatType === "group") {
        piText = `[${sender}]: ${msg.text}`;
      }

      const content: ({ type: "text"; text: string } | { type: "image"; source: { type: "base64"; mediaType: string; data: string } })[] = [
        { type: "text", text: piText },
      ];

      if (msg.imageDataUris) {
        for (const uri of msg.imageDataUris) {
          const m = uri.match(/^data:(image\/\w+);base64,(.+)$/);
          if (m) {
            content.push({ type: "image", source: { type: "base64", mediaType: m[1], data: m[2] } });
          }
        }
      }

      chatSessions.set(msg.chatId, { pendingReplyMessageId: msg.messageId });
      pi.sendUserMessage(content, { deliverAs: "followUp" });
    };

    // ===================================================================
    // onCardAction: button clicks from Feishu cards
    // ===================================================================
    const onCardAction = async (action: {
      senderOpenId: string;
      value: Record<string, unknown>;
    }): Promise<{ card?: FeishuCardV2 } | void> => {
      log.info("Card action triggered", { value: action.value });

      const { action: cardAction, ...rest } = action.value as Record<string, string>;

      switch (cardAction) {
        case "permit_confirm":
          pi.sendUserMessage(`[Feishu Permission] Approved: ${JSON.stringify(rest)}`, { deliverAs: "steer" });
          return { card: buildStatusCard("✅ Approved", "Permission granted.", "green") };
        case "permit_deny":
          pi.sendUserMessage(`[Feishu Permission] Denied: ${JSON.stringify(rest)}`, { deliverAs: "steer" });
          return { card: buildStatusCard("⛔ Denied", "Permission denied.", "red") };
        default:
          log.info("Unknown card action", { cardAction: String(cardAction) });
      }
    };

    // ===================================================================
    // Start gateway
    // ===================================================================
    gateway = new FeishuGateway({
      appId: config.feishu.appId,
      appSecret: config.feishu.appSecret,
      logger: log,
      lark: larkClient,
      feishuClient,
      access,
      onMessage,
      onCardAction,
    });

    try {
      await gateway.start();
      started = true;
      ctx.ui.notify("✅ pi-feishu connected! Waiting for Feishu messages...", "info");
      log.info("Feishu gateway started successfully");
    } catch (err) {
      ctx.ui.notify("❌ pi-feishu: Failed to connect WebSocket. Check config.", "error");
      log.error("Failed to start Feishu gateway", { err: String(err) });
    }
  });

  // =========================================================================
  // session_shutdown — stop gateway
  // =========================================================================
  pi.on("session_shutdown", async () => {
    if (gateway && started) {
      await gateway.stop().catch(() => {});
      started = false;
      log.info("Feishu gateway stopped");
    }
  });

  // =========================================================================
  // agent_end — forward pi responses to Feishu
  // =========================================================================
  pi.on("agent_end", async (event) => {
    if (!started || !feishuClient) return;

    const messages = event.messages as Array<{ role: string; content?: unknown[] }>;
    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
    if (!lastAssistant?.content) return;

    const textParts: string[] = [];
    for (const block of lastAssistant.content as Array<{ type: string; text?: string; name?: string; content?: Array<{ type: string; text?: string }> }>) {
      if (block.type === "text" && block.text) {
        textParts.push(block.text);
      } else if (block.type === "tool_result" && block.content) {
        for (const sub of block.content as Array<{ type: string; text?: string }>) {
          if (sub.type === "text" && sub.text) {
            textParts.push(`\`\`\`\n${sub.text.slice(0, 500)}\n\`\`\``);
          }
        }
      }
    }

    const responseText = textParts.join("\n").trim();
    if (!responseText) return;

    for (const [chatId, session] of chatSessions.entries()) {
      try {
        if (session.pendingReplyMessageId) {
          await feishuClient.replyText(session.pendingReplyMessageId, responseText);
        } else {
          await feishuClient.sendText(chatId, responseText);
        }
        log.debug("Response sent to Feishu", { chatId });
      } catch (err) {
        log.warn("Failed to send response to Feishu", { err: String(err), chatId });
      }
    }
  });

  // =========================================================================
  // Register custom tools
  // =========================================================================

  pi.registerTool({
    name: "feishu_send_message",
    label: "Send Feishu Message",
    description: "Send a text message to a Feishu chat (by chat_id). Requires pi-feishu extension to be active.",
    promptSnippet: "Send a text message to a Feishu/Lark chat",
    promptGuidelines: [
      'Use feishu_send_message when you need to proactively send a message to a Feishu chat (e.g., notify user of task completion).',
    ],
    parameters: { type: "object", properties: {
      chatId: { type: "string", description: "Feishu chat_id to send to" },
      text: { type: "string", description: "Message text content" },
    }, required: ["chatId", "text"] },
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      if (!started || !feishuClient) {
        return { content: [{ type: "text", text: "pi-feishu is not connected." }] };
      }
      try {
        const result = await feishuClient.sendText(params.chatId, params.text);
        return { content: [{ type: "text", text: `Message sent. message_id=${result.messageId}` }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Failed: ${err}` }], isError: true };
      }
    },
  });

  pi.registerTool({
    name: "feishu_send_card",
    label: "Send Feishu Card",
    description: "Send an interactive card to a Feishu chat.",
    promptSnippet: "Send an interactive card to a Feishu/Lark chat",
    parameters: { type: "object", properties: {
      chatId: { type: "string", description: "Feishu chat_id" },
      title: { type: "string", description: "Card header title" },
      body: { type: "string", description: "Card body markdown content" },
      color: { type: "string", description: "green/red/yellow/blue/grey/purple", enum: ["green", "red", "yellow", "blue", "grey", "purple"] },
    }, required: ["chatId", "title", "body"] },
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      if (!started || !feishuClient) {
        return { content: [{ type: "text", text: "pi-feishu is not connected." }] };
      }
      try {
        const card: FeishuCardV2 = {
          schema: "2.0",
          config: { update_multi: true },
          header: { title: { content: params.title, tag: "plain_text" }, template: (params.color as CardColor) ?? "blue" },
          body: { elements: [{ tag: "markdown", content: params.body }] },
        };
        const result = await feishuClient.sendCard(params.chatId, card);
        return { content: [{ type: "text", text: `Card sent. message_id=${result.messageId}` }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Failed: ${err}` }], isError: true };
      }
    },
  });

  pi.registerTool({
    name: "feishu_get_user_name",
    label: "Get Feishu User Name",
    description: "Get a Feishu user's display name from their open_id.",
    parameters: { type: "object", properties: {
      openId: { type: "string", description: "Feishu open_id" },
    }, required: ["openId"] },
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      if (!started || !feishuClient) {
        return { content: [{ type: "text", text: "pi-feishu is not connected." }] };
      }
      try {
        const name = await feishuClient.getUserName(params.openId);
        return { content: [{ type: "text", text: `User name: ${name}` }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Failed: ${err}` }], isError: true };
      }
    },
  });

  pi.registerTool({
    name: "feishu_status",
    label: "Feishu Bot Status",
    description: "Check whether the pi-feishu bot is connected and running.",
    parameters: { type: "object", properties: {} },
    async execute() {
      return { content: [{ type: "text", text: started
        ? "✅ pi-feishu is connected. Listening for Feishu messages..."
        : `❌ pi-feishu is not connected. Check config at ${getConfigFilePath()}` }] };
    },
  });

  // =========================================================================
  // Register commands
  // =========================================================================
  pi.registerCommand("feishu:status", {
    description: "Show pi-feishu connection status",
    handler: async (_args, ctx) => {
      if (started) ctx.ui.notify("✅ pi-feishu connected", "info");
      else ctx.ui.notify(`❌ pi-feishu not connected. Config: ${getConfigFilePath()}`, "error");
    },
  });

  pi.registerCommand("feishu:reconnect", {
    description: "Restart the Feishu WebSocket connection",
    handler: async (_args, ctx) => {
      if (gateway) {
        await gateway.stop().catch(() => {});
        started = false;
      }
      ctx.ui.notify("pi-feishu stopped. Run /reload or restart pi to reconnect.", "info");
    },
  });

  log.info("pi-feishu extension loaded. To activate: create config then start pi.");
}
