import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { WebSocket } from "ws";
import type { ClientMessage, ServerMessage } from "./parser.js";
import type { BridgeWebSocketServer } from "./websocket.js";
import { resolveTerminalCwd } from "./websocket/handlers/terminal.js";

type Chat = {
  id: string;
  child?: ChildProcessWithoutNullStreams;
  state: "opening" | "ready" | "busy";
  timer?: NodeJS.Timeout;
};
type Event = Extract<ServerMessage, { type: "pi_event" }>["event"];

// A chat belongs to one authenticated socket. Never broadcast prompts or output.
export class PiChats {
  readonly enabled = process.env.BRIDGE_PI_CHAT === "1";
  private chats = new Map<WebSocket, Chat>();

  close(ws: WebSocket) {
    const chat = this.chats.get(ws);
    if (!chat) return;
    this.chats.delete(ws);
    clearTimeout(chat.timer);
    const child = chat.child;
    if (child && child.exitCode === null && child.pid) {
      child.kill();
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      timer.unref();
      child.once("exit", () => clearTimeout(timer));
    }
  }

  destroy() {
    for (const ws of this.chats.keys()) this.close(ws);
  }

  async handle(
    server: BridgeWebSocketServer,
    ws: WebSocket,
    msg: Extract<ClientMessage, { type: "pi_chat" }>,
  ) {
    const { chatId, action } = msg;
    const send = (event: Event, text?: string) => {
      if (ws.readyState === WebSocket.OPEN)
        server.send(ws, { type: "pi_event", chatId, event, text });
    };
    if (!this.enabled) return send("closed", "Pi Chat is disabled.");
    const current = this.chats.get(ws);
    if (action !== "open") {
      if (!current || current.id !== chatId)
        return send("closed", "Pi session expired.");
      if (action === "close") return this.close(ws);
      if (action === "abort") {
        if (current.state === "busy") {
          current.child?.stdin.write('{"type":"abort","id":"abort"}\n');
          clearTimeout(current.timer);
          current.timer = setTimeout(() => {
            this.close(ws);
            send("closed", "Pi did not stop in time.");
          }, 10000);
        }
        return;
      }
      if (current.state !== "ready") return send("error", "Pi is busy.");
      current.state = "busy";
      current.child!.stdin.write(
        JSON.stringify({ type: "prompt", id: "prompt", message: msg.text }) +
          "\n",
      );
      return;
    }

    this.close(ws);
    const chat: Chat = { id: chatId, state: "opening" };
    this.chats.set(ws, chat);
    const active = () => this.chats.get(ws) === chat;
    const fail = (reason: string) => {
      if (!active()) return;
      this.close(ws);
      send("closed", reason);
    };
    try {
      const cwd = await resolveTerminalCwd(server, msg.projectPath);
      if (!active()) return;
      const child = (chat.child = spawn(
        "pi",
        [
          "--mode",
          "rpc",
          "--no-session",
          "--no-approve",
          "--no-tools",
          "--no-extensions",
          "--no-mcp",
          "--no-skills",
          "--no-prompt-templates",
          "--no-context-files",
          "--offline",
        ],
        { cwd, stdio: "pipe" },
      ));
      child.stderr.resume();
      child.on("error", () => fail("Cannot start pi. Check the Bridge PATH."));
      child.stdin.on("error", () => fail("Pi input closed."));
      child.once("close", () => fail("Pi exited."));
      chat.timer = setTimeout(() => fail("Pi startup timed out."), 20000);
      const lines = createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
      });
      lines.on("line", (line) => {
        if (!active()) return;
        try {
          const e = JSON.parse(line);
          if (e.type === "response" && e.success === false) {
            if (e.id !== "prompt") return fail(e.error || "Pi RPC failed.");
            clearTimeout(chat.timer);
            chat.state = "ready";
            send("error", e.error || "Prompt rejected.");
          } else if (e.type === "response" && e.id === "init") {
            clearTimeout(chat.timer);
            chat.state = "ready";
            send("ready", e.data?.model?.id);
          } else if (
            e.type === "message_update" &&
            e.assistantMessageEvent?.type === "text_delta"
          ) {
            send("delta", e.assistantMessageEvent.delta);
          } else if (
            e.type === "message_end" &&
            e.message?.stopReason === "error"
          ) {
            send("delta", e.message.errorMessage || "Model error.");
          } else if (e.type === "agent_settled") {
            clearTimeout(chat.timer);
            chat.state = "ready";
            send("done");
          } else if (e.type === "extension_ui_request") {
            child.stdin.write(
              JSON.stringify({
                type: "extension_ui_response",
                id: e.id,
                cancelled: true,
              }) + "\n",
            );
          }
        } catch {
          fail("Invalid Pi RPC output.");
        }
      });
      child.stdin.write('{"type":"get_state","id":"init"}\n');
    } catch (err) {
      fail(err instanceof Error ? err.message : "Cannot open Pi.");
    }
  }
}
