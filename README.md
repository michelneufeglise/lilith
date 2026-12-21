# Lilith

A personal assistant that lives on your Mac. Lilith thinks with Claude Opus 5.5, remembers you in a local vector database, keeps a growing picture of your life and of herself in a Neo4j knowledge graph, talks with you out loud, floats above your windows as a living charcoal drawing, opens apps and plays Spotify for you, and uses MCP tools, asking you before anything that changes the outside world.

## What runs where

| Part | Where | Cost |
| --- | --- | --- |
| Thinking: Claude Opus 5.5 via the Claude Agent SDK | Anthropic API | Your Max plan's included API credits |
| Memory: LanceDB vector database with `facts` and `episodes` tables | `~/Library/Application Support/Lilith/memory` | Free |
| Embeddings: Ollama `nomic-embed-text` | Your Mac | Free |
| Knowledge graph and her character: Neo4j Community (Homebrew service, local only) | `bolt://127.0.0.1:7687` | Free |
| Reflection after each conversation (how she grows) | Anthropic API | About a cent or two per conversation |
| Her voice: Kokoro-82M (open source, Apache 2.0) via `kokoro-js`, in its own process | Your Mac | Free |
| Listening: Apple's on-device speech recognition (SpeechAnalyzer), via the small `lilith-stt` helper | Your Mac | Free |
| Orb and VRM avatar: three.js, `@pixiv/three-vrm` | Your Mac | Free |
| MCP tools: your own servers plus the built-in memory tools | Your Mac | Free (web search is billed per search) |

## Set up

1. **Ollama** with the embedding model (already on this Mac):
   ```bash
   ollama pull nomic-embed-text
   ```
2. **API credits:** on claude.ai in a browser, open Settings › Billing and link your Max plan's API credits to a Claude Console organization. Don't add a payment method there; then Lilith can never cost more than the included credits.
3. **API key:** in that organization, create a key at https://platform.claude.com/keys/api-keys. Paste it into Lilith on first launch. It is stored encrypted with your macOS Keychain.
4. **Neo4j** (her knowledge graph; she works without it, just without growing):
   ```bash
   brew install neo4j
   brew services start neo4j
   ```
   Lilith reads the connection from `~/Library/Application Support/Lilith/neo4j.json` (`url`, `user`, `password`; keep it `chmod 600`). On this Mac it is already set up, listening on 127.0.0.1 only. To look around in her mind, open http://localhost:7474 and log in as `neo4j` with the password from that file. A `brew upgrade neo4j` may reset the Lilith lines at the end of `neo4j.conf` (local-only listening, small memory limits); add them back if so.
5. **Install her as an app:**
   ```bash
   npm run dist
   ```
   Open `dist/Lilith-0.1.0.dmg` and drag Lilith to Applications. She is ad-hoc signed for your own Mac, so the first time, right-click Lilith › Open (or allow her in System Settings › Privacy & Security).
6. **Or run from source:**
   ```bash
   npm install
   npm run dev
   ```
   `npm install` also builds the speech helper with Swift (needs Xcode with the macOS 26 SDK; rebuild with `npm run build:stt`). The first time she speaks, her voice model (about 90 MB) downloads from Hugging Face into `…/Lilith/models`; after that, it works offline. macOS asks once for microphone access.

## Using her

- **Where she lives.** Lilith lives in the menu bar (a lashed eye) and in a panel down the right of your screen, above other windows and on every Space: the artist's charcoal drawing of her on top, your conversation on its paper below, and a box to type or talk to her at the bottom (drag the panel's left edge to make it wider). Nothing is redrawn: her face is the artist's expression sheet (`art/lilith-expressions.jpeg`), 28 drawings of the same face, lined up. She rests on her curious, intrigued face and returns to it, blinks slowly (a soft close, a moment shut, a gentle open), stays curious while you talk, looks inward while she thinks, and shows each mood with the drawing made for it (28 moods, from curious and amused to skeptical, tearful or awestruck), one drawing smudging into the next; while she idles her gaze now and then drifts off. She breathes, leans in to listen, leans a little towards your cursor, presses the charcoal darker with her voice and fades while she sleeps (until her API key is added); a faint red bleeds into the smudges while she thinks, and a hint of her mood's colour while she talks. While she is busy, the drawing is laid large across most of your screen, spreading out from her, and pulls back when she is done (Settings › Charcoal while she's busy › Stay small turns that off). Speech bubbles drawn in charcoal below her show the conversation; type in the bottom bubble and press Enter. Fold the chat away with the little arrow. Click her eyes to talk, drag them anywhere, right-click for the menu. Empty space around her lets clicks through to whatever is underneath. The menu bar icon opens the full conversation, Settings, her mind in Neo4j Browser, or hides her. The Dock icon only shows while the conversation window is open; closing it keeps her running. Quit from the menu.
- **Talking.** Click her drawing or the microphone, or press ⌃⌥ Space from any app, and speak. Your words appear as you talk; pause for a moment and she sends them. Click again to send right away, or press Esc to cancel. She answers out loud, sentence by sentence as she writes, and her drawing (or your character's mouth) follows her voice. Esc or Stop silences her. In Settings › Voice choose when she speaks (when you talk, always or never), her voice, her speed and the language you speak in.
- **Memory.** Lilith saves durable facts herself (`remember`), and every exchange is stored as an episode. Before each message, the most relevant memories are looked up locally and handed to her, so she just knows. Ask "what do you remember about me?" or "forget that".
- **Knowledge graph.** She links the people, places, projects and interests in your life (`connect`, `explore`, `disconnect`), and the people and things you mention are looked up in the graph before each message. Facts go in memory, relationships in the graph.
- **Her character grows.** When a conversation ends (New conversation, or the idle reset), she reflects on it in one small, cheap call: her traits (warmth, curiosity, wit, directness, playfulness, patience, and new ones she discovers) shift by a few hundredths at most, she forms opinions, keeps moments that mattered, writes a diary line, and grows more familiar with you. This is stored in the graph and shapes how she talks from then on. Settings › Her mind shows how far she has come.
- **Your Mac.** She can open apps (`open_app`), open web and Spotify links, and control Spotify: play, pause, skip, volume, what's playing, or find and play something. The first time, macOS asks whether Lilith may control Spotify.
- **Moods.** Each reply carries a mood (happy, curious, concerned, …) that colours the orb or sets your character's expression.
- **Your own character.** Design one in VRoid Studio, export a `.vrm`, then go to Settings › Choose a VRM character.
- **Tools.** Settings › Edit tools file opens `mcp-servers.json`. Add MCP servers there, set `"enabled": true`, then press Reload tools. Tools listed in `autoApprove` run freely; everything else shows an Allow once / Don't allow prompt.
- **Spending.** The moon in the top bar wanes as the month's budget is used (an estimate from the SDK). Lilith refuses to start a turn past your monthly limit (default $90), and each session also carries a hard budget cap. Effort defaults to Light; long-idle conversations restart fresh to keep context small (memory carries over).

## Privacy and billing isolation

The Agent SDK runs Claude Code under the hood. Lilith starts it with only your Console key, an isolated config folder (`…/Lilith/claude`), no filesystem settings (`settingSources: []`), non-essential traffic disabled and only these built-in tools: WebSearch, WebFetch, ToolSearch. Your Claude Code login, hooks, plugins and CLAUDE.md files are never used. A smoke test with an invalid key fails with "key rejected", which confirms nothing falls back to your Max login.

## Development

```bash
npm run typecheck
npm run test:memory   # memory store against real Ollama embeddings
npm run test:graph    # knowledge graph against the local Neo4j (only runs on an empty graph, and wipes it after)
npm run icons         # rebuild her textures and icons from art/lilith-charcoal.jpeg (Python: numpy, opencv-python, Pillow)
npm run dist          # build dist/Lilith-<version>.dmg
npm run test:stt -- some-16khz-mono.wav en-US   # speech helper on a recording
npm run build
```

- **Design preview without Electron:** `npm run build`, then serve `out/renderer` and open it in a browser. A mock bridge fills in sample data; add `?setup=1` to see first-run setup.
- **Smoke test:** this sends one message and quits. A fake key costs nothing.
  ```bash
  LILITH_DATA_DIR=/tmp/lilith-test LILITH_ANTHROPIC_API_KEY=sk-ant-fake LILITH_SMOKE="hi" npx electron-vite preview
  ```
  Add `LILITH_SMOKE_VOICE="Hello there."` to synthesize that sentence instead of messaging Claude.

## Layout

```
src/main/        Electron main process
  brain.ts       Agent SDK session, streaming, approvals, spend tracking
  persona.ts     Lilith's system prompt, per-turn context, mood parsing
  memory/        LanceDB store, Ollama embeddings, memory MCP tools
  mcp-config.ts  your mcp-servers.json
  store.ts       settings, Keychain-encrypted key, spend ledger, history
  voice/         Kokoro worker (utility process) and the speech-helper bridge
src/preload/     the window.lilith bridge
src/renderer/    React UI, orb and VRM stages, voice.ts (playback and mic capture)
src/shared/      types shared by both sides, speech.ts (Markdown to speakable sentences)
native/lilith-stt/  Swift helper: Apple SpeechAnalyzer over JSON lines
```

## Voice notes

- She speaks English (Kokoro has American and British voices). Listening follows the language you choose in Settings.
- Apple's newest recognizer covers about 30 languages; the helper falls back to Apple's dictation engine for others (Dutch, Swedish, Polish, …). On this Mac the Dutch model would not download ("Not Installing"), so English is the tested path.
- Starting to talk (microphone or ⌥ Space) while she is speaking silences her first, so she never hears herself.

## Licence

The code is MIT licensed. The drawings of Lilith (the `art/` folder) and the face and icons made from them are © Michel Neufeglise, all rights reserved: they are here so the app builds as it is, not for reuse. See [LICENSE](LICENSE).
