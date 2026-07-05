/**
 * Core types for the pi-feishu extension.
 */

/** Configuration loaded from config.toml */
export interface PiFeishuConfig {
  feishu: {
    /** Feishu app id (from open.feishu.cn) */
    appId: string;
    /** Feishu app secret */
    appSecret: string;
    /** Encrypt key (optional, for event decryption) */
    encryptKey?: string;
    /** Verification token (optional) */
    verificationToken?: string;
  };
  access: {
    /** List of allowed user open_ids. Empty = all allowed (careful!) */
    allowedOpenIds: string[];
    /** Behavior for unauthorized users: "ignore" or "reject" */
    unauthorizedBehavior: "ignore" | "reject";
  };
  bot: {
    /** Chat mode: "forward" = forward messages to pi and responses back.
     *  Future: "agent" = full agent-in-Feishu with cards */
    mode: "forward";
    /** When true, includes sender info (name) in forwarded messages */
    showSenderInfo: boolean;
  };
}

export const DEFAULT_CONFIG: PiFeishuConfig = {
  feishu: { appId: "", appSecret: "", encryptKey: "", verificationToken: "" },
  access: { allowedOpenIds: [], unauthorizedBehavior: "ignore" },
  bot: { mode: "forward", showSenderInfo: true },
};

/** Incoming message from Feishu after translation */
export interface FeishuIncomingMessage {
  messageId: string;
  chatId: string;
  chatType: "p2p" | "group";
  senderOpenId: string;
  senderName?: string;
  text: string;
  imageDataUris?: string[];
  receivedAt: number;
}

/** Feishu Card v2 JSON interface (subset used by this extension) */
export interface FeishuCardV2 {
  schema: "2.0";
  config?: {
    update_multi?: true;
    streaming_mode?: boolean;
    streaming_config?: Record<string, unknown>;
  };
  header?: {
    title: { content: string; tag: "plain_text" };
    subtitle?: { content: string; tag: "plain_text" };
    template?: "green" | "red" | "yellow" | "blue" | "grey" | "purple";
  };
  body?: {
    elements: FeishuCardElement[];
  };
  link?: {
    url: string;
  };
}

export type FeishuCardElement =
  | { tag: "markdown"; content: string }
  | { tag: "divider" }
  | { tag: "column_set"; flex_mode?: string; background_style?: string; columns: FeishuCardColumn[] }
  | { tag: "button"; text: { content: string; tag: "plain_text" }; value?: Record<string, string>; type?: "primary" | "default" | "danger"; confirm?: FeishuConfirm; width?: "default" | "fill" }
  | { tag: "note"; elements: ({ tag: "plain_text"; content: string } | { tag: "markdown"; content: string })[] }
  | { tag: "hr" }
  | { tag: "action"; actions: FeishuCardElement[] };

export interface FeishuCardColumn {
  tag: "column";
  width?: string;
  weight?: number;
  vertical_align?: "top" | "center" | "bottom";
  elements: FeishuCardElement[];
}

export interface FeishuConfirm {
  title: { content: string; tag: "plain_text" };
  text: { content: string; tag: "plain_text" };
}

/** Raw Feishu event types consumed by the gateway */
export interface ReceiveV1Event {
  sender: { sender_id: { open_id: string } };
  message: {
    message_id: string;
    chat_id: string;
    chat_type?: string;
    message_type: string;
    content: string;
    create_time: string;
  };
}

export interface CardActionEvent {
  operator: { open_id: string };
  action: { value: Record<string, unknown> };
}
