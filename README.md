# Trails for Orca

[![Trails for Orca. A glowing turquoise mountain path forks toward two summit flags.](marketplace/cover.webp)](https://orca.dev/plugins/mamertofabian/orca-trails)

A sidebar for following work across Orca projects and keeping the connections between independent conversations. Built for Orca 1.4.314 on Linux. The sidebar bundle is included, so installation needs no build step. Summaries, automatic titles and semantic search use an optional model on this machine or a trusted HTTPS server.

[Install](#install-on-macos-or-linux) · [Screenshots](#screenshots) · [Privacy and permissions](PRIVACY.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT license](LICENSE)

## Install on macOS or Linux

Install Orca IDE 1.4.314 or newer and Git. Open Orca, enable plugins in **Settings → Plugins**, and check that your shell and the desktop app can both find the Orca IDE CLI. On Linux, another program named Orca is a screen reader. The IDE command understands `plugin`.

```sh
orca --version
orca plugin install --help
```

### Install from the Orca Marketplace

1. Open [Trails for Orca on the marketplace](https://orca.dev/plugins/mamertofabian/orca-trails) and choose **Open in Orca**.
2. Check that the plugin ID is `mamertofabian.session-trails` and choose **Install**.
3. Review the [permissions](PRIVACY.md). Trails is a community plugin with **Full access** and runs code with your user account’s privileges. If you accept, approve and enable it.
4. Open **Trails for Orca** in the sidebar. Start with **Now** for active sessions or **Map** for linked conversations.

You can also install the same listing from Terminal with this command.

```sh
orca plugin install mamertofabian.session-trails --catalog community
```

Orca pauses for approval. Review the requested access and, if you accept, run the exact command Orca prints with its `--approve` fingerprint.

### Install directly from GitHub

To install from GitHub instead, choose one of the following methods. Both use the newest version tag available at install time and work without a GitHub login or access token.

**In Orca**

1. Open **Settings → Plugins → Add plugin → From a Git URL**.
2. Paste `https://github.com/mamertofabian/orca-trails` and choose **Install**.
3. Review the requested permissions. If you accept them, approve and enable the plugin.

**In Terminal**

```sh
orca plugin install mamertofabian/orca-trails
```

Review the repository, version and requested permissions. If you accept them, run the exact command Orca prints with its `--approve` fingerprint.

Both methods run a trusted Node worker with your user account’s access. Open **Trails for Orca** in the sidebar, check **Now**, then switch to **Map** and back. Enable **Agent Session History** if history is missing.

Orca assigns the key from the repository owner and the plugin ID `session-trails`. Use `orca plugin list` to find the exact key. To update a Git installation, run `orca plugin update` followed by that key. To remove it, use `orca plugin uninstall` followed by the same key. A pinned commit stays pinned. Use one installation to keep your bookmarks and notes together.

### Install from a ZIP or local checkout

Extract the source archive or clone the repository, then change into the directory containing `orca-plugin.json`. This works without a GitHub account when the source is already on the machine.

```sh
orca plugin inspect .
orca plugin install .
```

Approve the exact fingerprint if you trust the source. The folder installation uses `local.session-trails`. To update, replace the source in the same folder and run `orca plugin update local.session-trails`. For live development, use the [development workflow](#development) instead.

The sidebar, graph, notes, stars and ordinary filtering work without a model. Each machine has its own session history and plugin data. An installation under a new plugin key starts with separate storage.

## Screenshots

### Now

See which sessions need your attention across projects.

![The Now tab shows saved responses, two sessions awaiting input and two active agents across the sample Atlas and Beacon projects.](marketplace/now.webp)

### Map

Zoom and pan through linked sessions and open a bookmarked fork point.

![The Atlas session map branches from an offline map plan into tile caching and storage limits. Both branches connect to an offline test.](marketplace/map.webp)

### Bookmarks

Revisit a saved reply and browse the conversation around it.

![The Cache policy bookmark opens a Markdown reply about offline maps with previous and next reply buttons and a Find in chat phrase.](marketplace/bookmark.webp)

## Optional AI settings

### Choose a model server

Open **Tools → Model server**. Each installation has its own settings. Trails uses the OpenAI-compatible Chat Completions API.

| Setting | What to enter |
| --- | --- |
| Model URL | A server such as `http://127.0.0.1:1234`, an API base such as `https://desktop.example.ts.net:9443/v1` or `https://gateway.example/api/v1`, or the full chat completions URL. A bare server uses `/v1/chat/completions`. Other bases get `/chat/completions` appended. |
| Model ID | The provider's exact model identifier. Leave blank if your server selects the model. |
| API key | An optional token without the `Bearer` prefix. Leave blank for a keyless server. Trails uses the Authorization header. |

Choose **Test connection** to send a sample prompt without session content. The test uses the entered settings without saving them. Choose **Save settings** to apply them. **Use localhost** followed by **Save settings** restores the default and removes the previous key. To remove only the key, choose **Remove saved key** and save. To replace it, type the new key and save. A saved key applies only to its exact endpoint. Changing the URL clears a typed key.

**Cloud providers may charge for requests, including tests.** The selected server receives semantic search queries, briefing and summary inputs, and title requests. Pause automatic titles before switching if you want to avoid background requests. An enabled backfill can process visible history. Trails refuses redirects, requires HTTPS outside localhost, 127.0.0.1 and [::1], and never switches servers on failure. Credentials in URLs, query strings and fragments are unsupported. Vector search remains offline.

Orca may ask for approval to add encrypted secret storage when updating Trails. Saving a key requires a working OS keyring. Only the plugin's own secrets are accessible. The server must support JSON object responses and strict JSON Schema for daily briefings. Providers that require a different API or authentication scheme need a compatible gateway.

### Set up a local LLM on a MacBook

These macOS instructions assume [Homebrew](https://brew.sh/).

By default Trails uses `http://127.0.0.1:1234/v1/chat/completions` on the Mac itself. This example uses a server that selects the model and accepts requests without an API key. If a compatible server is already listening on port 1234, skip to the verification step.

```sh
lsof -nP -iTCP:1234 -sTCP:LISTEN
```

If the command prints no listener, install [llama.cpp](https://github.com/ggml-org/llama.cpp) and start a single-model server. This example uses the [Qwen3 4B Q4_K_M](https://huggingface.co/Qwen/Qwen3-4B-GGUF) quantization as a compact starting point. The first run downloads the model from Hugging Face and caches it locally.

```sh
brew install llama.cpp
llama-server -hf Qwen/Qwen3-4B-GGUF:Q4_K_M \
  --host 127.0.0.1 --port 1234 --ctx-size 16384 --parallel 1 --jinja
```

Keep that Terminal window open while using AI features. Stop the server with **Ctrl+C** and run the same `llama-server` command to restart it. If port 1234 is occupied by another service, identify it before changing anything. To use another port, set the URL in **Tools → Model server**.

### Verify structured output

Wait for the server to finish loading, then run this in a second Terminal window. The request uses synthetic text and the same response format as the daily briefing.

```sh
curl -fsS http://127.0.0.1:1234/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "messages": [{"role": "user", "content": "Return a JSON object with status set to ready."}],
    "temperature": 0,
    "max_tokens": 80,
    "chat_template_kwargs": {"enable_thinking": false},
    "response_format": {
      "type": "json_schema",
      "json_schema": {
        "name": "trails_check",
        "strict": true,
        "schema": {
          "type": "object",
          "properties": {"status": {"type": "string", "enum": ["ready"]}},
          "required": ["status"],
          "additionalProperties": false
        }
      }
    }
  }'
```

Look for `finish_reason` equal to `stop` and a JSON object containing `"status": "ready"` inside `choices[0].message.content`. A connection error usually means the server is still loading or stopped. If the server rejects `json_schema`, update llama.cpp with `brew upgrade llama.cpp` and restart the server.

In Trails, try **Details → Summarize locally** on a session with dialogue, then **Now → Daily briefing → Generate local briefing** with filters cleared. Enable **Tools → Automatic local titles** if you want to backfill titles. Trails reports local model failures and has no cloud fallback. [Vector search](#search-beyond-recent-sessions) uses a separate offline model.

## Choose which tools and projects appear

Open **Tools** in the header and uncheck a provider to hide its sessions from the dashboard, search, session visits, graph and outline. Trails applies this preference before computing suggestions. Under **Visible projects**, uncheck a project name to hide all its workspaces. Re-enable a provider or project to restore its sessions and saved connections. The preference is local and does not stop scheduled runs or delete sessions. Workspace activity records workspace switches independently of which tool was active.

### Group sessions by tag

Open **Tools → Tag groups** and check saved tags or presets. **Now** shows a collapsible section for each selected tag after **Pinned**, in the order you checked them. A session tagged both `#review` and `#urgent` appears in both groups and keeps its usual place in the list. Matching ignores capitalization and respects search and project filters.

Groups update as you edit tags. Empty groups stay hidden until a matching session appears. Trails remembers your selections and which groups you collapsed. Unchecking a group leaves the tags on your sessions.

### Remote sessions and Apple Container

Connect the container in Orca, open its workspace and choose **Refresh** in Trails. Open sessions from remote workspaces appear alongside local ones with a **Remote** label. For an Orca server paired separately from your desktop workspaces, enable it under **Tools → Paired servers**. This section appears only when additional paired servers are available. Unchecking a server hides its sessions and saved references until you enable it again. You can filter Now or Find by host name.

Selecting a remote row opens its workspace when Orca provides a matching desktop workspace. Otherwise the row opens Details. You can star, pin, tag and annotate remote sessions. Remote discovery covers live agents, not remote transcript archives. Exact pane focus, tab guidance, Git inspection, related chat creation, resume and automatic title generation remain local. If the connection fails, check the warning in Trails and refresh after reconnecting.

## Switching tabs

The single sidebar icon opens Now, Find, Map, Visits and Outline. All five tabs share one session list. Switching tabs preserves the map’s zoom, position and filters. When you reopen the sidebar, Trails reuses the worker’s in-memory discovery results and applies current filters, links and titles. After 30 seconds it shows the cached list first and refreshes it in the background. The refresh button and agent status events in the visible sidebar request live data. A worker restart clears this cache.

## Reading active sessions

**Now → Working** keeps its order for five minutes. New sessions join at the bottom and sessions that stop working leave the list immediately. The first refresh after five minutes sorts by most recent activity. **Hold order** suspends sorting until you turn it off, which immediately sorts the list again. Filters and status changes still apply.

Both **Outline** pickers show the local date and time of the last update before the title. A group shows its latest run unless you select a different run. Entries under four hours old also include relative time.

## Keep your place across projects

1. In **Details**, choose **Resume here** on the session you intend to return to. You can keep one return point per named project. **Continue** in **Now → Resume by project** opens its brief with your note and links to the last branch you visited. With a project selected and no return point, Now shows its last visited session if available.
2. Choose **Add tags & note**. Type comma-separated tags. Saved tags from visible sessions appear first, followed by matching presets such as `blocked`, `review` and `follow-up`. Click a suggestion or use ↑ and ↓ followed by Enter or Tab. Esc closes the suggestions. Enter without a selected suggestion saves the edit. Write the next step, such as “Review the narration after the audio branch finishes.” Press **Save**. Clear both fields and save to remove them. Each session supports 16 tags of up to 40 characters each and a 4,000-character note. Drafts stay separate while the panel remains loaded.
3. Start a **New related chat** or use **Link continuation**. The parent stays marked even as you switch branches or projects. In Details, **From** and **Continued in** navigate the saved links and verified forks. Separate subagent work appears only when exposed as sessions and linked.
4. Use **☆** to star as many sessions as you like. Stars are independent of pins and return points. **Find → Starred only** includes starred return points. Filter by note text or `#tag` in Find or Map. Stars and flags also appear in Outline.

Saved marks stay in local plugin storage. They follow verified session identities, survive history rollover and respect exclusions. Trails does not append notes or tags to AI prompts or copy them to child sessions. The explicit AI search actions still send the search phrase you type to their local models.

## Save a particular reply

Open **Details → Browse responses** on a verified local Orca chat. Select an assistant reply, give it a short name, then choose **Save bookmark**. Use **Older responses** to move past the most recent page. Open the saved response again to rename it or remove the bookmark.

**Now → Saved responses** keeps multiple independent points in a project or even in a single conversation. Search the names in Find or Map. Opening an older reply in Trails leaves the current Orca chat, latest message and project return point alone. The reader displays up to 120,000 characters and reports truncation.

Trails displays the bookmarked reply in Markdown. Use **Previous reply**, **Next reply**, and **Back to bookmark** to browse nearby replies. Orca’s plugin interface cannot scroll the native chat tab to a message. When **Find in chat** appears, copy the suggested passage, choose **Open workspace** if needed, select the original chat and paste into Ctrl+F (⌘F on Mac). Trails checks the passage against other stored messages in this chat. Orca may need older messages loaded before search can find them.

On a verified native fork, select **Read fork point** in the child’s Details or click the label on the violet Map edge. The label uses your bookmark name when available. The reader links back to the forked session. A session-level link can still exist without an exact response if Orca lacks that metadata.

These controls use Orca's local chat journal. Terminal transcripts and history entries without a verified chat mapping still support session stars, notes and return points. A bookmark stores only a reference and its label. Removing the underlying chat history can make it unavailable.

### Automatic chat tab switching

Click an open local chat in Trails. Trails waits for its workspace, matches the native tab title and verifies the selected chat ID after the press. If a title is ambiguous, the tab is inaccessible or the switch cannot be verified, use the tab guide. Remote chats and history entries do not use accessibility.

- **macOS** uses Orca’s built-in computer-use CLI in the background. If access is unavailable, run `orca computer permissions` and check Accessibility in **System Settings → Privacy & Security**.
- **Linux** uses the desktop AT-SPI service with `/usr/bin/python3` and PyGObject. On Ubuntu and Zorin, the bindings are provided by `python3-gi` and `gir1.2-atspi-2.0`.

## Follow a thread

1. Open **Now** to see sessions grouped by attention, work in progress and completion. Select the **Starred**, **Pinned** or **Finished** heading to collapse or expand that section. Counts stay visible and Trails remembers each choice. The project badge and branch appear above each session. Details shows a distinct workspace name when available. The **Active** label and tinted row identify the local chat or terminal pane Orca has selected. Trails checks every 2.5 seconds. A tinted group header means the active run is inside. Expand the group to see which run is active. Select a row or its folder button to open the workspace. This also works in Pinned, Find and recent session visits. **Details** opens the brief with the latest reply, pins and chat actions. Rows without a known workspace open Details. In the continuation picker, selecting a row creates a link. Orca terminal status events trigger refreshes while visible. Use **Refresh** after changing native chats or returning to the panel.
2. Use **Find** to filter open sessions, the 200 most recent history entries and saved references by project, workspace, Git branch, provider, title or available reply excerpt. Trails reads the local Orca session database in read-only mode to match open native chats against history by provider and session ID. Ambiguous matches stay separate. Sessions with the same original title, branch, workspace, provider and project are grouped. Expand a group to inspect individual runs. Choose **Resume** beside a closed Claude or Codex session to continue it in a terminal. In Details, Map and Outline, choose **Resume in terminal**. These controls require a history entry with a provider session ID and an available workspace. On an open terminal, **Open workspace** targets its exact local pane. For an open local native chat on macOS or Linux, Trails opens the workspace and tries to select the tab through accessibility. If it cannot confirm the switch, Trails shows a temporary guide at the top of the sidebar when it can verify the layout. Follow the pane directions and count tabs from the left, including editors and terminals. The highlighted segment marks the chat. The guide closes when Trails detects the target or after 10 seconds. Choose **Read conversation** to inspect the selected chat inside Trails (up to 100 recent entries and 48,000 characters, newest first).
3. Open a brief and choose **New related chat** to start a blank conversation in the same local workspace with Claude or Codex. Trails links it to the original without sending a prompt or copying context. If Orca reports an uncertain launch, check the workspace before trying again. For existing chats, choose **Link continuation** and select the new conversation in any project. Repeat this for each parent to record a convergence. Trails refuses cycles. **Detach** removes the chosen edge and preserves the other parents and descendants.
4. **Map** opens the interactive graph. Drag to pan, scroll over a point to zoom, or use the arrow and plus/minus keys. **Fit** shows the whole graph. Select a node for actions, double-click to center it, or search by title, workspace, project or agent and press Enter to cycle through matches. The project selector filters the map. **Linked only** hides isolated sessions. Solid teal edges represent confirmed links, violet edges show native forks and dashed amber edges are suggestions. Confirmed cross-project links have a shared region. Select the child to accept or dismiss a suggestion. **Outline** retains the branch tree and project directory.
5. Inspect **Suggestions** to recover links between independently created chats. Trails requires a common non-generic file or issue reference within one named project. It compares the earlier original title and reply excerpt with the later original title and skips tied candidates. Shared topic words alone never qualify. The worker reads Orca’s stored fork relationships when both endpoints can be verified and are loaded in the same project. **Hide fork** dismisses that edge locally. It estimates direction from creation time when known and last activity otherwise. **Accept** saves a link. **Dismiss** hides that pair. The most recent 500 dismissals are retained.
6. **Visits** shows up to 200 session visits and 100 workspace changes. While the worker is running it checks Orca’s saved local selection every 2.5 seconds, using read-only profile metadata. It records changes only for a uniquely matched pane. This can miss fast switches, newly opened sessions until refresh and periods when Orca has stopped the worker. Consecutive repeats collapse. Workspace changes are separate from chat visits. Across Trails, relative times switch to the local date and time at four hours. Briefs also show the exact local timestamp.

## Daily review

Open **Now → Daily briefing** with filters cleared. The queue prioritizes waiting agents, recent replies with possible follow-up language and unread completions. Opening a session records a read timestamp. The latest 1,000 are retained. These signals cannot determine whether every task is complete. **Generate local briefing** summarizes up to 16 visible sessions across projects with recent activity or outstanding work. The local model must support strict JSON Schema output. Trails validates up to ten items, groups them under Decisions, Blockers, Next steps and Progress, and omits empty sections. Use the document icon on a card to open its source session. Trails supplies the project, branch and source from the selected session. Sessions missing reply text appear separately and are excluded from generation. The report stays visible as the queue updates during the current panel run, with a timestamp and coverage count.

**Recent worktrees → Check Git changes** and the same control in Details run read-only local Git status on demand. The report counts staged, unstaged, untracked and conflicted files and shows up to eight paths. Worktrees with configured external clean filters are skipped.

## Search beyond recent sessions

Enter a phrase in **Find**. **Full history** searches Orca’s local conversation index. **Vector search** uses offline MiniLM to rank titles and latest reply excerpts from up to 20,000 indexed sessions. Both modes honor the active project and exclusions. **Next page** advances through matches. Index coverage depends on Orca's Session History. The vector cache under `~/.cache/orca-trails` stores hashes and embeddings. Exclusions filter searches and do not erase previously created cache entries.

For **Vector search** on an Apple silicon Mac, install `uv` with `brew install uv` if needed. Run these commands once while online to create the environment and download MiniLM. The final command verifies the model loads offline using the same isolated Python mode as Trails.

```sh
env_dir="$HOME/.local/share/orca-trails/embeddings"
uv venv --python 3.13 "$env_dir"
uv pip install --python "$env_dir/bin/python" sentence-transformers==5.3.0
"$env_dir/bin/python" -I -c 'from sentence_transformers import SentenceTransformer; SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2", device="cpu")'
HF_HUB_OFFLINE=1 "$env_dir/bin/python" -I -c 'from sentence_transformers import SentenceTransformer; print(SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2", device="cpu", local_files_only=True).encode(["ready"]).shape)'
```

Expect `(1, 384)`. If you use a different Python environment, make `ORCA_TRAILS_PYTHON` point to its interpreter in Orca’s environment. The first vector search can take longer while Trails builds its local index.

## Session titles

- **Tools → Automatic local titles** enables or pauses naming on this installation. While a panel is loaded, Trails works through visible history and sessions with replies, one at a time. It checks for changes on session refresh. It resumes from its cache when reopened. **Resume backfill** retries skipped items. The backfill covers the loaded history window.
- **Details → Rename** assigns a protected local title. **Generate title** requests a fresh suggestion for sessions without a manual override. **Sync to Orca** applies the displayed saved title to a supported native chat through the Orca CLI. Sync is an explicit per-chat action. Original titles remain searchable and serve as input to lineage suggestions.
- **Map** collapses recurring runs while preserving selected, pinned and connected nodes. Use the run selector or expand the group. **Outline** offers a second picker for individual runs.
- Naming sends bounded dialogue excerpts to the configured model. It uses the latest reply when available, or reads the first and last 192 KiB of matching local Claude or Codex transcript files for user and assistant text. If dialogue is unavailable it can use the original title alone. The cache records original and displayed titles, manual status and a reply fingerprint or activity timestamp. Raw dialogue is not cached.

## Local AI

**Summarize locally** reviews user and assistant dialogue, the latest reply and up to five matching Insights. It processes long transcripts in segments, combines the findings and reports goals, decisions, progress and open actions. It labels partial coverage, including skipped records over 2 MiB, sensitive lines removed and transcripts over 64 MiB (first and last 32 MiB). If a local transcript is missing it can use the bounded Orca conversation reader. **Stop review** prevents further segments. Summaries are temporary and cleared on refresh.

**Find → Search by meaning** sends only the search phrase to the model. Trails ranks the loaded titles, reply excerpts, workspace and project names using the original terms and related terms generated by the model. Select **Exact filter** to return to substring matches. The configured server must accept JSON responses. The worker refuses redirects and reports failures without switching to a cloud model.

## Local data and access

All tab navigation stays inside a single HTML panel. The trusted Node worker reads Orca workspace and session metadata and runs the local Orca CLI to list open agents including native chats. The panel displays recent reply excerpts. For history sessions with a provider ID and mapped local workspace it reads Markdown headers and excerpts under that workspace's .claude/insights directory on demand. It matches the exact session ID and shows up to eight recent notes. It skips symbolic links, reads up to 16 KiB per note and stops with a visible error above 10,000 directory entries.

The plugin saves links, dismissal pairs, pins, visits, observed workspace names and branches, and referenced session metadata including titles in its own Orca storage. Titles can contain user prompt text. It does not save reply or Insights excerpts. Saved history entries are checked against Orca’s local archive by exact provider ID before resumption. Unverified references remain visible without resume controls. There is no telemetry. The worker uses workspace-write for navigation and terminal focus, and agent-launch for explicit chat creation and resume requests.

## Development

Run from the repository root with the Orca IDE CLI on PATH. On Linux, confirm that the command belongs to the IDE since a screen reader shares the same name.

```sh
orca plugin types . --json
npm ci --prefix ui --no-bin-links --ignore-scripts
npm run build --prefix ui
npm test --prefix ui
npm install --prefix .orca/tools --ignore-scripts --no-bin-links --no-audit --no-fund @types/node@22
npx --yes --package typescript@5 tsc -p .
orca plugin test . --json
orca plugin validate . --json
orca plugin check . --json
orca plugin inspect . --json
```

The browser test uses synthetic sessions and a local Chrome executable. Set `CHROME_PATH` if Chrome is outside its default Linux location. Use `--no-bin-links` because Orca refuses symlinks in plugin folders. Keep dependencies in ignored directories.

After editing sidebar TypeScript or TSX, run `npm run build --prefix ui` and include the regenerated `ui/sidebar.js` with the source changes. The build maps the shared Orca view components to Preact in the HTML panel. The Orca test kit exercises the same view logic with a mock host. The browser test exercises the installed bundle, including tab navigation, the graph and Markdown. Inspect output for local paths before sharing it.

For a development folder, load with `orca plugin dev load . --json`. Review the grants and use the approval command Orca returns if you accept them. Development mode runs subsequent edits automatically. Open with `orca plugin open local.session-trails --panel orca-trails --json`. After updating a checkout, run `orca plugin dev reload .`. Remove the development registration with `orca plugin dev unload . --json`.
