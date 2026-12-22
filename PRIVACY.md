# Privacy and permissions

Trails for Orca is a trusted worker and one HTML panel. It runs as your OS user. The grants below describe Orca APIs. They do not sandbox the Node worker or its subprocesses. Review the source and the installation fingerprint before enabling it.

| Grant | Purpose |
| --- | --- |
| `workspace:read` | Resolve projects, worktrees, branches, paths and changes of workspace. |
| `workspace:write` | Open a workspace or focus a terminal when requested. |
| `agent:read` | Refresh live status as agents work or wait. |
| `history:read` | Load recent session metadata and identify historical sessions. |
| `agent:launch` | Start a related chat or resume a supported agent on request. |
| `storage:own` | Save continuity information, filters, titles, UI preferences, model URL, model ID and a reference to the optional encrypted key. |
| `secrets:own` | Save, retrieve and remove the optional API key in Trails’ own encrypted secret store. |

## Session sources and actions

- Trails reads Orca’s host registrations and lists agents on the desktop, its remote workspaces and additional paired servers selected in Tools. It uses Orca’s existing connections. Remote session IDs, project and host names, titles, status and available reply excerpts enter the sidebar. Explicit model requests, including daily briefings, may include remote content. Remote sessions are excluded from automatic naming. Saved references and annotations remain in this installation’s plugin storage.
- The Orca CLI supplies open agent titles, IDs, statuses and recent replies. Trails also calls it for history searches, reading dialogue, focusing terminals and explicit chat actions. **Sync to Orca** renames a supported native chat and can appear on paired devices. Starting or resuming an agent can use that agent’s configured service.
- When you open a local native chat, Trails checks the workspace and can press its tab using macOS accessibility through Orca’s computer-use CLI or Linux AT-SPI through a short-lived system Python process. Accessibility snapshots can include text from the Orca window. Trails does not capture screenshots, move the pointer, or save accessibility trees or send them to the model. It checks the selected chat ID after the action.
- Under Orca’s user data directory, Trails reads `agent-session-domain.db` for identity, fork mapping and user-requested assistant reply reads, `profiles/<profile>/profile-state.db` for tab selection, and `ai-vault/session-search.sqlite` for archive lookup. It reads the active profile index and polls selected pane metadata every 2.5 seconds while the worker is active. These are internal Orca formats. Changes can prevent matching, activity tracking or archive search. On a native chat click, Trails reads pane layout, tab order and the matching chat label to show its position. Trails opens these databases read-only. Do not edit them to repair the plugin.
- Local Claude and Codex transcript files and workspace `.claude/insights` notes supply dialogue, titles, summaries and briefing evidence. Git status is requested on demand. Displayed content, filenames, paths, titles and replies may contain confidential information. Filters control visibility and model selection. They do not prevent the initial local enumeration or erase stored data.
- The plugin makes no telemetry calls. AI requests default to `127.0.0.1:1234`. **Tools → Model server** saves a URL in plugin storage for this installation. Testing sends a synthetic prompt. Saving an HTTPS server on another computer allows the following data to leave this machine, including through automatic naming if enabled. Use only a trusted server. The server or its proxy can log or forward requests. Trails refuses redirects and never switches to a different server on failure. Hosted services may charge for requests, including connection tests. Automatic naming sends excerpts when enabled. Briefings and summaries send selected dialogue, project information or notes from Insights. Search by meaning sends the query. Pattern-based credential filtering cannot identify every sensitive value. Private notes entered in Trails are not included in generated prompts.
- Tests and model calls send an optional API key as a Bearer token to the selected endpoint. Tests use the entered key or the key already saved for that endpoint. Saving a key requires Orca’s OS-backed encrypted storage. Trails does not write it to ordinary preferences or return saved keys to the sidebar. Change the URL and save to discard the old key, or choose **Remove saved key → Save settings**. Revoke a compromised key with the provider.
- Optional vector search starts the configured Python interpreter, reads the cached MiniLM model offline and passes search text and indexed excerpts over stdin. Source text stays out of the vector cache. Treat embeddings as sensitive. Installing software or downloading models may contact external hosts.

## Retention and removal

Response bookmark names, item IDs and save times, saved marks, note text, tags, visit history, read receipts, original and generated titles, local session identifiers, filters and stored references live in Orca's plugin storage. The sidebar renders Markdown locally. Embedded HTML, links and images are inert and do not make network requests. The response reader retrieves visible top-level assistant text on demand and holds the text in memory. It checks possible Find phrases against other local messages in the same chat without changing the clipboard. Bookmarking does not copy message bodies into storage or call a model. Summaries and search results are held in memory. Local titles may contain pieces of user prompts. Removing a filter or switching accounts is not a data deletion mechanism.

1. Note the exact installation key from `orca plugin list`. Disable or uninstall the plugin, or unload its development folder, then quit Orca.
2. In Orca’s user data folder, locate `plugins-data/<plugin-key>`. Typical roots are `~/.config/orca` on Linux and `~/Library/Application Support/Orca` on macOS. Confirm the actual profile and key before moving that one directory to the Trash. This removes the selected installation’s local marks and settings. Other installations have separate directories.
3. To clear the embedding index, remove `~/.cache/orca-trails`. This cache is shared by Trails installations under that OS account. Remove the optional dedicated environment at `~/.local/share/orca-trails/embeddings` only if you created it for Trails.
4. Empty the Trash when ready. Orca’s own history, agent transcripts, source notes, model caches, server logs, external backups and chat names already synced to Orca are managed separately.

Use synthetic examples for screenshots, support requests and test fixtures. See [SECURITY.md](SECURITY.md) to report an exposure.
