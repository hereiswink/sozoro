import { createServer, type Server } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import WebSocket from "ws";
import { BridgeWebSocketServer } from "./websocket.js";
import { parseClientMessage } from "./parser.js";
import { PiChats } from "./pi-chats.js";

const base = { type: "pi_chat", chatId: "test" };
it("rejects arbitrary RPC commands and malformed prompts", () => {
  for (const extra of [
    { action: "bash" },
    { action: "open" },
    { action: "prompt", text: "" },
    { action: "prompt", text: "x".repeat(65537) },
  ]) {
    expect(
      parseClientMessage(JSON.stringify({ ...base, ...extra })),
    ).toBeNull();
  }
  expect(
    parseClientMessage(JSON.stringify({ ...base, action: "abort" })),
  ).toBeTruthy();
});

it("requires explicit opt-in", () => {
  vi.stubEnv("BRIDGE_PI_CHAT", undefined);
  try {
    expect(new PiChats().enabled).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

async function listen(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("no port");
  return "127.0.0.1:" + addr.port;
}

it.runIf(process.env.TEST_PI_RPC === "1")(
  "streams two turns and aborts via real Pi and loopback SSE",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "sozoro-pi-"));
    let turns = 0;
    const model = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      turns++;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const content = turns === 2 && body.includes("first") ? "context" : "ok";
      res.write(
        "data: " +
          JSON.stringify({
            id: "demo",
            object: "chat.completion.chunk",
            model: "probe",
            created: 12345,
            choices: [
              {
                index: 0,
                delta: { role: "assistant", content },
                finish_reason: null,
              },
            ],
          }) +
          "\n\n",
      );
      if (turns !== 3)
        res.end(
          'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        );
    });
    const url = await listen(model);
    await writeFile(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          localprobe: {
            baseUrl: "http://" + url + "/v1",
            api: "openai-completions",
            apiKey: "dummy",
            models: [
              {
                id: "probe",
                name: "probe",
                contextWindow: 32000,
                maxTokens: 2048,
              },
            ],
          },
        },
      }),
    );
    await writeFile(
      join(dir, "settings.json"),
      JSON.stringify({ defaultProvider: "localprobe", defaultModel: "probe" }),
    );
    vi.stubEnv("PI_CODING_AGENT_DIR", dir);
    vi.stubEnv("BRIDGE_PI_CHAT", "1");
    const http = createServer();
    const bridge = new BridgeWebSocketServer({
      server: http,
      allowedDirs: [dir],
    });
    const ws = new WebSocket("ws://" + (await listen(http)));
    const events: Record<string, unknown>[] = [];
    ws.on("message", (raw) => events.push(JSON.parse(raw.toString())));
    const send = (action: string, text?: string, projectPath?: string) =>
      ws.send(JSON.stringify({ ...base, action, text, projectPath }));
    const wait = async (event: string) => {
      await vi.waitFor(
        () => expect(events.map((e) => e.event ?? e.type)).toContain(event),
        { timeout: 4000 },
      );
      const result = events.find((e) => e.event === event || e.type === event)!;
      events.splice(0, events.indexOf(result) + 1);
      return result;
    };
    try {
      expect((await wait("session_list")).protocolCapabilities).toContain(
        "pi_chat_v1",
      );
      send("open", undefined, "/");
      expect((await wait("closed")).text).toContain("outside");
      send("open", undefined, dir);
      expect((await wait("ready")).text).toBe("probe");
      for (const text of ["first", "second", "third"]) {
        send("prompt", text);
        expect((await wait("delta")).text).toBe(
          text === "second" ? "context" : "ok",
        );
        if (text === "third") send("abort");
        await wait("done");
      }
      send("close");
      send("prompt", "late");
      await wait("closed");
    } finally {
      ws.close();
      bridge.close();
      http.close();
      model.closeAllConnections();
      model.close();
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  },
  20000,
);
