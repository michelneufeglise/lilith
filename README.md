# Lilith

A personal assistant that lives on your Mac. Lilith thinks with Claude Opus 5.5, remembers you in a local vector database, keeps a growing picture of your life and of herself in a Neo4j knowledge graph, talks with you out loud, lives in a panel at the side of your screen as a living charcoal drawing, opens apps and plays Spotify for you, and uses MCP tools, asking you before anything that changes the outside world.

<p align="center"><img src="docs/screenshots/panel.jpg" alt="Lilith's panel: her charcoal drawing above the conversation" width="300"></p>

Her face is a hand-drawn expression sheet: 28 drawings of the same eyes, one for each mood, that smudge into each other as she listens, thinks and answers.

![Eight of her moods: curious, amused, surprised, thinking, sad, angry, sly and awestruck](docs/screenshots/moods.jpg)

The full conversation window, from the menu bar:

![The conversation window](docs/screenshots/window.jpg)

## What runs where

| Part | Where | Cost |
| --- | --- | --- |
| Thinking: Claude Opus 5.5 via the Claude Agent SDK | Anthropic API | Your Max plan's included API credits |
| Memory: LanceDB vector database with `facts` and `episodes` tables | `~/Library/Application Support/Lilith/memory` | Free |
| Embeddings: Ollama `nomic-embed-text` | Your Mac | Free |
| Her local mind (optional): any Ollama chat model you pick, e.g. `gemma4:12b` | Your Mac | Free |
| Knowledge graph and her character: Neo4j Community (Homebrew service, local only) | `bolt://127.0.0.1:7687` | Free |
| Reflection after each conversation (how she grows) | Anthropic API | About a cent or two per conversation |
| Her voice: Kokoro-82M (open source, Apache 2.0) via `kokoro-js`, in its own process | Your Mac | Free |
| Listening: Apple's on-device speech recognition (SpeechAnalyzer), via the small `lilith-stt` helper | Your Mac | Free |
| Her drawing and the VRM avatar: three.js, `@pixiv/three-vrm` | Your Mac | Free |
| MCP tools: your own servers plus the built-in memory tools | Your Mac | Free (web search is billed per search) |

## Set up

**Just want to try her?** Download the .dmg from the [latest release](https://github.com/michelneufeglise/lilith/releases/latest), drag Lilith to Applications, and see the release notes for opening an app that isn't notarized. You still need an API key (step 3), and Ollama and Neo4j for memory and the graph (steps 2 and 4). To build her yourself, follow all the steps.

### What you need

- A Mac with Apple silicon on **macOS 26** or later (her listening uses Apple's SpeechAnalyzer, new in macOS 26).
- **Node.js 22** or later, and **Xcode** with the macOS 26 SDK (to build the small speech helper).
- [Homebrew](https://brew.sh), for Ollama and Neo4j.
- An **Anthropic API key** in a Claude Console organization. On a Max plan you can use its included API credits (see step 3).

### 1. Get the code

```bash
git clone https://github.com/michelneufeglise/lilith.git
cd lilith
npm install
```

`npm install` also builds the speech helper with Swift. If that step is skipped (no Xcode yet), run `npm run build:stt` later.

### 2. Memory: Ollama

Her memory is searched with a small embedding model that runs on your Mac.

```bash
brew install ollama
brew services start ollama
ollama pull nomic-embed-text
```

Optionally pull a chat model too, for her local mind (see "Local model" below). Pick one that fits your Mac's memory, for example:

```bash
ollama pull gemma4:12b
```

### 3. Thinking: an API key

1. **Credits.** With a Max plan: on claude.ai, open Settings › Billing and link the plan's included API credits to a Claude Console organization. Don't add a payment method to that organization; then Lilith can never cost more than the included credits. Without a Max plan, buy credits in the Console.
2. **Key.** In that organization, create a key at https://platform.claude.com/keys/api-keys.
3. **Paste it into Lilith** when she asks on first launch. It is stored encrypted with your macOS Keychain and never written to a file in plain text.

### 4. Knowledge graph: Neo4j (optional)

She works without it, but this is where she keeps the people and places in your life and how her own character grows.

```bash
brew install neo4j
neo4j-admin dbms set-initial-password 'choose-a-password'
```

Keep it local and small by adding these lines to the end of `$(brew --prefix neo4j)/libexec/conf/neo4j.conf`:

```
server.default_listen_address=127.0.0.1
server.memory.heap.initial_size=256m
server.memory.heap.max_size=512m
server.memory.pagecache.size=256m
```

Start it, then tell Lilith how to connect:

```bash
brew services start neo4j
mkdir -p ~/Library/Application\ Support/Lilith
cat > ~/Library/Application\ Support/Lilith/neo4j.json <<'JSON'
{ "url": "bolt://127.0.0.1:7687", "user": "neo4j", "password": "choose-a-password" }
JSON
chmod 600 ~/Library/Application\ Support/Lilith/neo4j.json
```

Use the password you chose instead of `choose-a-password`, in both places. To look around in her mind, open http://localhost:7474 and log in as `neo4j` with that password. A `brew upgrade neo4j` may reset `neo4j.conf`; add the lines back if so.

### 5. Run her

From source:

```bash
npm run dev
```

Or install her as an app:

```bash
npm run dist
```

Open `dist/Lilith-<version>.dmg` and drag Lilith to Applications. She is ad-hoc signed (no Apple developer account), so macOS blocks her the first time: open her once, then click Open Anyway in System Settings › Privacy & Security.

### 6. First launch

- A short setup wizard walks you through everything: your name, your API key, how hard she thinks and her monthly budget, her local model, her voice and language, where she lives on screen, and projects with VS Code. Each choice is saved as you make it; skip it and the defaults apply. Settings › Run the setup wizard again brings it back.
- macOS asks once for the microphone and speech recognition, and the first time she plays Spotify or dims it while you talk, whether she may control Spotify.
- The first time she speaks, her voice model (about 90 MB) downloads from Hugging Face into `~/Library/Application Support/Lilith/models`. After that her voice works offline.
- Settings (the menu bar icon › Settings) sets her monthly budget, voice, language and which drawing she shows while busy.

## Using her

- **Where she lives.** Lilith lives in the menu bar (a lashed eye) and in a panel down the right of your screen, above other windows and on every Space: her drawing on top, your conversation on paper below, and a box to type or talk at the bottom. Drag the panel's left edge to make it wider. Click her drawing to talk, right-click it for the menu. The menu bar icon opens the full conversation window, Settings, her mind in Neo4j Browser, or hides her panel. Closing the conversation window keeps her running; quit from the menu.
- **Her face.** Nothing is redrawn: her face is the artist's expression sheet (`art/lilith-expressions.jpeg`), 28 drawings of the same face, lined up so one smudges into the next. She rests on her curious face, blinks slowly, stays curious while you talk, looks inward while she thinks and shows each mood with its own drawing (curious, amused, skeptical, tearful, awestruck and more). She breathes, leans towards your cursor, presses the charcoal darker with her voice and fades while she sleeps. While she is busy her drawing spreads large across your screen and pulls back when she is done (Settings › Her drawing while she's busy › Stay small turns that off).
- **Talking.** Click her drawing or the microphone, or press ⌃⌥ Space from any app, and speak. Your words appear as you talk; pause for a moment and she sends them. Click again to send right away, or press Esc to cancel. She answers out loud, sentence by sentence as she writes, and her drawing (or your character's mouth) follows her voice. Esc or Stop silences her. Spotify fades down while you talk and while she answers, and back up after. In Settings › Voice choose when she speaks (when you talk, always or never), her voice, her speed and the language you speak in.
- **Stop.** While she writes or talks, Send becomes Stop: she stops right there, keeps what she wrote so far (marked "You stopped her here"), and falls silent.
- **Files.** Click the paperclip or drop files anywhere on her (text, code, images, PDFs, up to 10 at a time and 50 MB each). She reads them with her Read tool before answering, and can read them again later in the same conversation without asking.
- **Projects.** The folder button in the top bar picks a project folder to work on together. She can look around in it freely (Read, Glob, Grep) and change files there (Write, Edit), asking you before every change. Each project keeps its own conversation; "Just us" is your everyday one. Removing a project from the list leaves the folder alone.
- **Following along in VS Code.** In a project, every change she makes brings Visual Studio Code forward with the project folder and every file git sees as changed or new open in a tab. The file she just changed comes to the front side by side with its last committed version (read-only, on the left), so her changes show in red and green; a brand-new file simply opens in front. Ask her to "show me the changes in garden-planner" to open any project's changes yourself. Turn it off in Settings › Projects.
- **Terminal.** She can run shell commands for you (`run_command`): checking a project, running its tests, git, looking something up. Every command asks first ("Lilith wants to run a command", with the command and the folder), and nothing a tools file says can change that. The terminal screen (the `>_` button in the top bar) opens by itself when she runs one and shows the output live; Stop ends her command, or press Stop next to it. Commands run in your login shell (zsh) in the project you're working on, or your home folder, get no keyboard input, and stop after two minutes unless she asks for longer (ten at most). They don't see Lilith's API key. You can type your own commands on the terminal screen too (↑ for earlier ones); she's told what you ran and can read the output (`read_terminal`).
- **Local model.** Pick an Ollama chat model in the wizard or Settings › Local model, and when it answers: *When Opus can't* (the default: if the credits run out, the budget is used up, the key is missing or Anthropic can't be reached, her local model answers instead), *Always* (everything stays on your Mac, free) or *Never*. Her local mind gets her persona, her character, your memories and the knowledge graph, and the last few turns of the conversation, so she is still herself. It is smaller than Opus and has no tools: no web, no saving memories, no projects, no Spotify. It can read text files you attach, and see images if the model has vision. Replies from it are marked "Answered locally by …". Conversations are never used to train it.
- **Memory.** Lilith saves durable facts herself (`remember`), and every exchange is stored as an episode. Before each message, the most relevant memories are looked up locally and handed to her, so she just knows. Ask "what do you remember about me?" or "forget that".
- **Knowledge graph.** She links the people, places, projects and interests in your life (`connect`, `explore`, `disconnect`), and the people and things you mention are looked up in the graph before each message. Facts go in memory, relationships in the graph.
- **Her character grows.** When a conversation ends (New conversation, or the idle reset), she reflects on it in one small, cheap call: her traits (warmth, curiosity, wit, directness, playfulness, patience, and new ones she discovers) shift by a few hundredths at most, she forms opinions, keeps moments that mattered, writes a diary line, and grows more familiar with you. This is stored in the graph and shapes how she talks from then on. Settings › Her mind shows how far she has come.
- **Your Mac.** She can open apps (`open_app`), open web and Spotify links, and control Spotify: play, pause, skip, volume, what's playing, or find and play something. The first time, macOS asks whether Lilith may control Spotify.
- **Moods.** Each reply carries a mood (happy, curious, concerned, …) that picks her drawing, or your character's expression.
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
npm run icons         # rebuild her face, paper and icons from the drawings in art/ (Python: numpy, opencv-python, Pillow)
npm run dist          # build dist/Lilith-<version>.dmg
npm run test:stt -- some-16khz-mono.wav en-US   # speech helper on a recording
npm run build
```

- **Design preview without Electron:** `npm run build`, then serve `out/renderer` and open it in a browser. A mock bridge fills in sample data; add `?setup=1` to see first-run setup, or `?wizard=1` to see the setup wizard.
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
src/renderer/    React UI, her drawing (stage/) and VRM stages, voice.ts (playback and mic capture)
src/shared/      types shared by both sides, speech.ts (Markdown to speakable sentences)
native/lilith-stt/  Swift helper: Apple SpeechAnalyzer over JSON lines
```

## Voice notes

- She speaks English (Kokoro has American and British voices). Listening follows the language you choose in Settings.
- Apple's newest recognizer covers about 30 languages; the helper falls back to Apple's dictation engine for others (Dutch, Swedish, Polish, …). On this Mac the Dutch model would not download ("Not Installing"), so English is the tested path.
- Starting to talk (microphone or ⌃⌥ Space) while she is speaking silences her first, so she never hears herself.

## Licence

The code is MIT licensed. The drawings of Lilith (the `art/` folder) and the face and icons made from them are © Michel Neufeglise, all rights reserved: they are here so the app builds as it is, not for reuse. See [LICENSE](LICENSE).
