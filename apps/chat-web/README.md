# Chat client

The chat in the browser: a Vite single-page app that joins the Socket.IO server, loads the history and sends messages. Messages render as text, never as HTML.

| Package              | Nx project | Tags                     | `pnpm dev`                   | `pnpm dev:ports` |
| -------------------- | ---------- | ------------------------ | ---------------------------- | ---------------- |
| `@realtime/chat-web` | `web-chat` | `type:app`, `scope:chat` | <http://chat.localhost:1355> | `:5173`          |

Uses [`@realtime/protocol`](../../packages/protocol).

## Run

```bash
pnpm nx run web-chat:dev       # starts ws-chat first and waits for it
```

## Test

```bash
pnpm nx run web-chat:test       # 7 tests: rendering, the XSS regression, the socket hook
pnpm nx run web-chat:coverage   # the same with v8 coverage and this project's thresholds
pnpm nx run web-chat:lint
pnpm nx run web-chat:typecheck
```

## How it is built

- `Chat` (logic) · [`ChatView`](src/Chat/ChatView.tsx) (UI, props only) · [`useChat`](src/Chat/useChat.ts) (the socket).
- Socket.IO handles reconnection and buffering; message shapes come from `@realtime/protocol`.

## Configuration

- `VITE_CHAT_URL`: the chat server (default `http://localhost:8080`). Under `pnpm dev` it is `http://chat-api.localhost:1355`. See [`.env.example`](.env.example).

Back to the [project list](../../README.md#projects).
