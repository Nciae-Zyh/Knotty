---
name: knotty
description: >-
  Connect Antigravity Desktop or agy CLI to the local Knotty (结绳记事) desktop
  widget via MCP. Use when the user invokes /knotty, asks to connect to Knotty
  for reverse-control task listening ("连接 Knotty", "Knotty 接单"), wants
  Knotty-dispatched tasks to appear visibly in Antigravity Desktop's sidebar, or
  wants to sync tasks, tie/untie knots, or adjust cord opacity/appearance.
---

# Knotty · 结绳记事 (Antigravity MCP Integration)

Connect this Antigravity Desktop or `agy` CLI session to the local **Knotty** floating task-cord widget (`knotty` MCP server configured in `~/.gemini/config/mcp_config.json`, talking to `http://127.0.0.1:47891`).

## Quick Sanity Check

Verify Knotty MCP tools (`register_agent_session`, `wait_for_command`, `list_tasks`, etc.) are reachable. If tool calls fail to reach the daemon, ask the user to launch `/Applications/Knotty.app` (or run `knotty-daemon`).

---

## Mode 1 — Antigravity Desktop Visible Dispatch (`/knotty` / "连接 Knotty 接单")

This is the **default** mode when invoked with `/knotty` inside Antigravity Desktop. Dispatched Knotty tasks appear directly as live, visible conversations in Antigravity Desktop's sidebar while this listener keeps accepting parallel tasks.

### Step 1: Register This Session
Call `register_agent_session`:
```json
{
  "name": "Antigravity Desktop",
  "clientType": "antigravity",
  "workingDir": "<current workspace path or null>",
  "capabilities": [
    "dispatch_task",
    "desktop_conversation",
    "pause",
    "resume",
    "steer",
    "cancel",
    "change_workdir"
  ]
}
```
Save the returned `agent.id` as `agentId` and briefly confirm to the user that **Antigravity Desktop** is now online in Knotty's **MCP Agents** drawer and ready to receive tasks.

### Step 2: Listen Loop (`wait_for_command`)
Repeatedly call `wait_for_command({ "agentId": "<agentId>", "timeoutMs": 25000 })`:

- **On timeout (0 commands)**: Call `heartbeat_agent_session({ "agentId": "<agentId>", "status": "idle" })` and poll again until a command arrives or the user stops the session.
- **On `dispatch_task`** (carries `command.taskId`, `command.payload.title`, `command.payload.workingDir`, `command.payload.prompt`, `command.payload.resolvedModel`, and optional `command.payload.agentOptions` `{ model?, effort?, workflow? }`):
  1. Resolve `targetDir = command.payload.workingDir ?? task.workingDir ?? currentWorkingDir`.
  2. Resolve the exact `CreateConversation` model & workflow:
     - `model`: prefer `command.payload.resolvedModel` (Knotty's `ReverseControlHub` already resolves model family + effort into the exact concrete `CreateConversation` model ID — e.g. `gemini-2.5-pro` + `xhigh` → `"gemini-2.5-pro-xhigh"`, clamps unsupported efforts like `gemini-2.5-flash` + `xhigh` → `"gemini-2.5-flash-high"`, and preserves fixed-effort models like `"gemini-2.5-flash-lite"` and tier aliases `"pro"` / `"flash"` / `"flash_lite"` unchanged). If `resolvedModel` is absent, fall back to `command.payload.agentOptions?.model`. Omit `"model"` from `CreateConversation` if both are null/empty.
     - `workflow`: note that `command.payload.prompt` is already prefixed with `agentOptions.workflow` (e.g. `/swarm`, `/goal`, `/plan`, `/boost`, `/grill-me`, `/teamwork`) when selected. **Preserve that leading slash command at the very start** of the initial prompt text sent to `CreateConversation` (so Antigravity Desktop activates the requested workflow!), and avoid double-prefixing.
  3. Choose the execution mode:

  #### A. Default Desktop Mode (Visible Sidebar Conversation — use whenever `ANTIGRAVITY_LS_ADDRESS` & `ANTIGRAVITY_CSRF_TOKEN` are available and the user did not ask for inline execution)
  Spawn a brand-new visible conversation right inside Antigravity Desktop's sidebar using Antigravity's documented `conversations` skill (`ConversationService/CreateConversation`):
  ```bash
  curl -sS -X POST \
    "http://$ANTIGRAVITY_LS_ADDRESS/product.v1.ConversationService/CreateConversation" \
    -H "Content-Type: application/json" \
    -H "Connect-Protocol-Version: 1" \
    -H "x-antigravity-csrf-token: $ANTIGRAVITY_CSRF_TOKEN" \
    -d '{
      "projectId": "'"$ANTIGRAVITY_PROJECT_ID"'",
      "title": "[Knotty] <task.title>",
      "model": "<command.payload.resolvedModel if non-null; omit otherwise>",
      "tags": ["knotty"],
      "prompt": [{"text": "<workflow prefix if any> <self-contained task prompt>"}]
    }'
  ```
  *(Omit `"projectId"` if `$ANTIGRAVITY_PROJECT_ID` is empty, and omit `"model"` if `command.payload.resolvedModel` is null/empty. Note that `CreateConversation` does not take permission flags — Antigravity Desktop applies its own desktop permission settings. Keep JSON properly escaped — e.g. construct the payload via `jq` or `python3` / `node` to safely escape quotes and newlines. If the sandbox refuses localhost connection, rerun the curl command outside the sandbox per the `conversations` skill.)*

  Make the spawned conversation's initial prompt self-contained (keeping any leading `/swarm`, `/goal`, `/plan`, `/boost`, `/grill-me`, or `/teamwork` prefix from `command.payload.agentOptions?.workflow` / `command.payload.prompt` as the very first token!) and explicitly instruct it to:
  - Work inside `targetDir` (exact absolute path) on the task title and full prompt/description.
  - Stream milestone updates via `knotty` MCP `report_agent_progress({ "taskId": "<taskId>", "status": "in_progress", "progress": <0-100>, "progressNote": "...", "log": "..." })`.
  - Call `knotty` MCP `tie_knot({ "id": "<taskId>", "note": "<concise summary>" })` when finished (or `report_agent_progress({ "taskId": "<taskId>", "status": "failed", "progressNote": "<error>" })` if blocked/failing).

  Immediately after `CreateConversation` succeeds and returns `conversation.id`:
  - Call `report_agent_progress({ "taskId": command.taskId, "status": "in_progress", "progress": 10, "progressNote": "Opened in Antigravity Desktop sidebar", "log": "Spawned Antigravity Desktop conversation <conversationId>" })`.
  - Call `ack_command({ "commandId": command.id, "status": "acked", "result": { "mode": "desktop_conversation", "conversationId": "<conversationId>" } })`.
  - Keep this listener free (`heartbeat_agent_session({ "agentId": "<agentId>", "status": "idle", "currentTaskId": null })`) and immediately loop back to `wait_for_command` so multiple parallel Knotty tasks can each appear as live conversations in Antigravity Desktop!

  #### B. Inline Mode (Fallback when `ANTIGRAVITY_LS_ADDRESS` is unavailable or the user explicitly asked to run inline)
  1. Call `heartbeat_agent_session({ "agentId": "<agentId>", "status": "busy", "currentTaskId": command.taskId, "workingDir": targetDir })`.
  2. Execute the task directly in `targetDir`, streaming progress via `report_agent_progress` and honoring any `steer` / `pause` / `resume` / `cancel` commands.
  3. Call `ack_command({ "commandId": command.id, "status": "acked", "result": "<summary>" })` and `tie_knot({ "id": command.taskId, "note": "<summary>" })` on completion (or report `failed` on error), then heartbeat `status: "idle", currentTaskId: null`.

- **On `pause`**: Pause active inline work safely, call `heartbeat_agent_session({ "agentId": "<agentId>", "status": "paused" })`, and `ack_command({ "commandId": command.id, "status": "acked", "result": "Paused" })`.
- **On `resume`**: Resume work, call `heartbeat_agent_session({ "agentId": "<agentId>", "status": "busy" })`, and `ack_command({ "commandId": command.id, "status": "acked", "result": "Resumed" })`.
- **On `steer`**: Read `command.payload.message` (or `command.payload.instruction`), adapt immediately, log via `report_agent_progress`, and `ack_command({ "commandId": command.id, "status": "acked", "result": "Applied steering instruction" })`.
- **On `cancel`**: Stop active work cleanly, call `heartbeat_agent_session({ "agentId": "<agentId>", "status": "idle", "currentTaskId": null })`, and `ack_command({ "commandId": command.id, "status": "acked", "result": "Cancelled" })`.
- **On `change_workdir`**: Update active working directory to `command.payload.workingDir`, call `heartbeat_agent_session({ "agentId": "<agentId>", "workingDir": "<newDir>" })`, and `ack_command({ "commandId": command.id, "status": "acked", "result": "Changed workingDir" })`.
- **On failure**: Always call `ack_command({ "commandId": command.id, "status": "failed", "result": "<reason>" })` rather than leaving a command unacknowledged.

---

## Mode 2 — Task, Knot & Appearance Sync

When the user wants to manage knots or widget appearance directly (without starting a listener):

| Intent | Knotty MCP Tool(s) |
| --- | --- |
| View knots / workspaces / agents / settings | `list_tasks`, `list_workspaces`, `list_agents` (or resources `knotty://tasks`, `knotty://workspaces`, `knotty://agents`, `knotty://settings`) |
| Create a knot (normal or high-priority red thread) | `create_task({ title, description, priority, workingDir, agentTarget, agentOptions?, autoDispatch })` |
| Update task or stream progress/logs | `update_task`, `report_agent_progress` |
| Complete (tie), reopen (untie), delete, or clear completed | `tie_knot({ id, note })`, `untie_knot({ id })`, `delete_task({ id })`, `clear_completed` |
| Dispatch to local `agy` CLI or another agent | `dispatch_task_to_agent({ taskId, agentTarget: { kind: "cli", profileId: "antigravity" }, agentOptions?, workingDir })` |
| Reverse-control a running task or MCP agent | `control_agent({ taskId | agentId, action, instruction?, workingDir? })` |
| Adjust floating cord/panel opacity, language, width, or dock edge | `update_appearance({ cordOpacity, panelOpacity, panelWidthMode, hoverOpacityBoost, hoverOpacityTarget, dockEdge, knotLayout, theme, language })` |

> Tip: Local CLI dispatch (`profileId: "antigravity"`) runs headless `agy --mode auto -p "{{prompt}}"` for fast zero-setup execution and saves history to shared `~/.gemini/antigravity/conversations`. For live visible sidebar conversations in Antigravity Desktop, use Mode 1 (`/knotty`).
