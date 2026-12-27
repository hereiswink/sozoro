# Pi Chat preview

This opt-in preview uses the existing authenticated Sozoro WebSocket. It starts
one temporary Pi RPC process per connected chat. Pi handles model selection
and conversation context. There is no additional agent or orchestration loop.

## Try it

Use Node 22, Pi CLI 1.10.0 (the version tested), and Flutter from .mise.toml.
Configure a working model in Pi first. Run from the repository root.

```sh
npm ci
npm run bridge:build
BRIDGE_PI_CHAT=1 BRIDGE_HOST=127.0.0.1 BRIDGE_ALLOWED_DIRS="$PWD" BRIDGE_DISABLE_TERMINAL=1 node packages/bridge/dist/index.js
```

Build the matching app from apps/mobile with Flutter. For a phone, replace
127.0.0.1 with the Mac's private VPN address and keep Bridge authentication
enabled. Pair using the Bridge QR code. Never expose the Bridge publicly.
The paired client retains access to the Bridge's other enabled features.

1. Open New Session → Pi Chat · Preview. Enter an absolute path allowed by
   the Bridge. Start the session and check the displayed model.
2. Ask Pi to remember a made-up word. Ask for the word in the next turn.
3. Request a long explanation, tap Stop while text is streaming, then send
   another short prompt. The composer should become usable again.
4. Leave the page and reopen. The old conversation should be gone.

Only text is supported. Pi tools, extensions, project context files, MCP,
skills, templates and session persistence are disabled. The directory selects
the working directory. It does not grant the model project knowledge.
An existing TUI process cannot be attached. Exiting, losing the socket (including
background suspension), or opening a replacement session ends the process.
No offline replay or push notification is provided.

## Protocol

The Bridge advertises pi_chat_v1 only when BRIDGE_PI_CHAT=1. Older clients
never request the feature. The Pi page is separate from the persistent agent
list so old apps never receive an unknown provider or see temporary sessions.
The pi_chat actions are open (projectPath), prompt (text), abort and close.
Each carries chatId. The owning socket receives pi_event with the same ID and
ready, delta, done, error or closed. Pi agent_settled ends a turn. A prompt
acknowledgment and agent_end can both precede further output.

## Checks

```sh
TEST_PI_RPC=1 npm run test:bridge -- pi-chats.test.ts
cd apps/mobile
flutter test test/pi_chat_test.dart test/new_session_defaults_test.dart
```

The opt-in test starts the installed Pi CLI against an isolated local SSE
fixture. It verifies context, abort, closure and the project allowlist.
