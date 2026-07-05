# pi-feishu

飞书（Feishu/Lark）适配器——把 pi 编码智能体接入飞书群聊或私聊。

## 功能

- **双向消息桥接**：飞书消息 → pi 用户输入，pi 回复 → 飞书
- **WebSocket 长连接**：使用 `@larksuiteoapi/node-sdk` 实时接收事件
- **权限控制**：按 open_id 白名单限制访问
- **交互卡片**：支持发送和更新飞书卡片（消息卡片 2.0）
- **自定义工具**：pi 侧可直接调用飞书 API（发消息、发卡片、查用户）
- **命令管理**：`/feishu:status` 查看状态，`/feishu:reconnect` 重连

## 安装

```bash
# 克隆/创建后安装依赖
cd ~/.pi/agent/extensions/pi-feishu
npm install
```

## 配置

1. 在 [飞书开放平台](https://open.feishu.cn/app) 创建一个**企业自建应用**
2. 启用 **机器人** 能力
3. 获取 `App ID` 和 `App Secret`
4. 添加事件订阅：`im.message.receive_v1`
5. 配置 `~/.pi/pi-feishu/config.toml`：

```toml
[feishu]
appId = "cli_xxxxxxxxxxxxxxx"
appSecret = "xxxxxxxxxxxxxxxxxxxxxxxxxxxx"
encryptKey = ""
verificationToken = ""

[access]
allowedOpenIds = []
unauthorizedBehavior = "ignore"

[bot]
mode = "forward"
showSenderInfo = true
```

> 首次启动时如果配置不存在，会自动生成模板。

### 获取你的 open_id

临时设置 `allowedOpenIds = []` 和 `unauthorizedBehavior = "reject"`，然后发一条消息给机器人，它会回复你的 `open_id`。

## 使用

启动 pi 后，扩展会自动连接飞书 WebSocket：

```
✅ pi-feishu connected! Waiting for Feishu messages...
```

### 命令

| 命令 | 说明 |
|------|------|
| `/feishu:status` | 查看连接状态 |
| `/feishu:reconnect` | 断开飞书连接（需 /reload 或重启） |

### 工具（LLM 可用）

| 工具 | 说明 |
|------|------|
| `feishu_send_message` | 发送文本消息到飞书聊天 |
| `feishu_send_card` | 发送交互卡片到飞书聊天 |
| `feishu_get_user_name` | 根据 open_id 查询用户名 |
| `feishu_status` | 检查连接状态 |

## 架构

```
飞书 WebSocket
     │
     ▼
FeishuGateway (事件分发、去重、权限控制)
     │
     ├─ im.message.receive_v1
     │   └─→ translate → pi.sendUserMessage()
     │
     ├─ card.action.trigger
     │   └─→ CardActionHandler (permit/deny)
     │
     └─ pi agent_end
         └─→ feishuClient.sendText() / replyText()
```

## 参考项目

- [agent-feishu-channel](https://github.com/Blackman99/agent-feishu-channel) — Claude/Codex → 飞书，全功能独立服务
- [claude-plugin-feishu](https://github.com/ASauler/claude-plugin-feishu) — Claude Code MCP 飞书插件
- [cortex-plugin-feishu](https://github.com/CortexPrism/cortex-plugin-feishu) — Cortex Agent 飞书适配器

## License

MIT
