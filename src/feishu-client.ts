/**
 * Feishu API client — send messages, cards, images to Feishu chats.
 */
import type { Client as LarkClient } from "@larksuiteoapi/node-sdk";
import type { FeishuCardV2 } from "./types.js";

const API_TIMEOUT_MS = 15_000;

/** Result from sending a message */
export interface SendResult {
  messageId: string;
}

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label}: timeout after ${API_TIMEOUT_MS}ms`)), API_TIMEOUT_MS)
    ),
  ]);
}

export class FeishuClient {
  constructor(private readonly lark: LarkClient) {}

  /** Send plain text to a chat */
  async sendText(chatId: string, text: string): Promise<SendResult> {
    const response = await withTimeout(
      this.lark.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: {
          receive_id: chatId,
          msg_type: "text",
          content: JSON.stringify({ text }),
        },
      }),
      "Feishu sendText"
    );

    if (response.code !== 0) {
      throw new Error(`Feishu sendText failed: code=${response.code} msg=${response.msg ?? ""}`);
    }
    const messageId = response.data?.message_id;
    if (!messageId) throw new Error(`Feishu sendText: no message_id (chatId=${chatId})`);
    return { messageId };
  }

  /** Send interactive card to a chat */
  async sendCard(chatId: string, card: FeishuCardV2): Promise<SendResult> {
    const response = await withTimeout(
      this.lark.im.v1.message.create({
        params: { receive_id_type: "chat_id" },
        data: {
          receive_id: chatId,
          msg_type: "interactive",
          content: JSON.stringify(card),
        },
      }),
      "Feishu sendCard"
    );

    if (response.code !== 0) {
      throw new Error(`Feishu sendCard failed: code=${response.code} msg=${response.msg ?? ""}`);
    }
    const messageId = response.data?.message_id;
    if (!messageId) throw new Error(`Feishu sendCard: no message_id (chatId=${chatId})`);
    return { messageId };
  }

  /** Reply with plain text to a specific message (threaded reply) */
  async replyText(parentMessageId: string, text: string): Promise<SendResult> {
    const response = await withTimeout(
      this.lark.im.v1.message.reply({
        path: { message_id: parentMessageId },
        data: {
          msg_type: "text",
          content: JSON.stringify({ text }),
        },
      }),
      "Feishu replyText"
    );

    if (response.code !== 0) {
      throw new Error(
        `Feishu replyText failed: code=${response.code} msg=${response.msg ?? ""} (parent=${parentMessageId})`
      );
    }
    const messageId = response.data?.message_id;
    if (!messageId) throw new Error(`Feishu replyText: no message_id`);
    return { messageId };
  }

  /** Reply with interactive card */
  async replyCard(parentMessageId: string, card: FeishuCardV2): Promise<SendResult> {
    const response = await withTimeout(
      this.lark.im.v1.message.reply({
        path: { message_id: parentMessageId },
        data: {
          msg_type: "interactive",
          content: JSON.stringify(card),
        },
      }),
      "Feishu replyCard"
    );

    if (response.code !== 0) {
      throw new Error(
        `Feishu replyCard failed: code=${response.code} msg=${response.msg ?? ""} (parent=${parentMessageId})`
      );
    }
    const messageId = response.data?.message_id;
    if (!messageId) throw new Error(`Feishu replyCard: no message_id`);
    return { messageId };
  }

  /** Update a previously-sent card (must have update_multi: true) */
  async updateCard(messageId: string, card: FeishuCardV2): Promise<void> {
    const response = await withTimeout(
      this.lark.im.v1.message.patch({
        path: { message_id: messageId },
        data: {
          content: JSON.stringify(card),
        },
      }),
      "Feishu updateCard"
    );

    if (response.code !== 0) {
      throw new Error(`Feishu updateCard failed: code=${response.code} msg=${response.msg ?? ""}`);
    }
  }

  /** Get sender info (user name) by open_id */
  async getUserName(openId: string): Promise<string> {
    try {
      const response = await withTimeout(
        this.lark.contact.v3.user.get({ path: { user_id: openId } }),
        "Feishu getUserName"
      );
      if (response.code === 0 && response.data?.user?.name) {
        return response.data.user.name;
      }
      return openId;
    } catch {
      return openId;
    }
  }
}
