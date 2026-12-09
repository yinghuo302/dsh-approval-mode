# DSH-Approval-Mode

An approval mode plugin for DSH. Adds an "approval mode" button next to the permission selector (Read Only / Workspace Write / Full Access) in the DSH window. Keep the permission at **Workspace Write** and pick "Tool auto-approval" — tool calls are auto-approved, while file operations stay sandboxed to the workspace, safer and more convenient than Full Access.

> [!IMPORTANT]
> Both bypass modes **auto-approve tool calls**; ordinary operations show no confirmation prompt.
> - **Bypass, escalations excepted**: ordinary tool calls pass through; **writing outside the workspace, or any command that needs a wider sandbox, still prompts** and the one-shot grant is yours to give.
> - **Bypass approval**: escalations are auto-approved too, so the sandbox boundary opens with everything else (high risk).
>
> Use them only when you fully trust the current task, and switch back to "default approval" when done.
> When the session permission is Full Access, DSH never issues approval requests, so these modes have no effect.

<img width="998" height="169" alt="image" src="https://github.com/user-attachments/assets/76763839-e8c1-4dcf-9a4f-00d94b5110b3" />

## Features

- The button sits in the composer toolbar next to the permission selector, styled like the permission control
- **Default approval**: identical to stock DSH — tool calls require a click to approve
- **AI approval**: the configured reviewer model (or current default when no override is configured) reviews the full call when DSH would otherwise ask or Bash requests wider sandbox access. Explicit AI approval passes; denial or failure goes to manual approval. Both legacy AI modes migrate to this behavior.
  When Bash uses a literal path to a script inside the effective workspace, the plugin reads the script and resolvable shell `source`/child-script references without executing them (up to 6 files, 8 KiB each, 16 KiB total), then sends redacted text to the selected model. Dynamic/out-of-workspace paths or incomplete inspection count as review unavailable. When size/count/depth limits are exceeded, the original session receives only neutral guidance to simplify or split the script and retry. Script text is not saved in history, but is sent to the configured model service; common credentials are redacted, not guaranteed exhaustive. Tool errors never disclose that AI participated; detailed model rationale remains in approval history and Host logs.
  For `plugin_manager` only, the reviewer receives up to three recent direct user messages to verify intent; assistant, tool, and injected messages are excluded and this context is not saved in approval history.
- **Interaction timeout**: shared by manual approval and `ask_user_question` and stored per session. The composer selector offers Manual (-1), Automatic (0), or Automatic after the configured duration (60 seconds by default). Changes affect subsequent requests, not requests already waiting; sessions are independent. New sessions start in Manual mode; the old global `manualTimeoutSeconds` no longer sets their timeout, while saved session choices persist. Timed-out approvals reject. Question auto-reply is enabled by default and can be turned off to wait for a human. When enabled, an unambiguous explicitly recommended option is selected without calling the model; otherwise the reviewer suggests a practical way to continue. Answers are marked automatic, not human authorization, and obvious authorization or destructive requests are not automatically selected. If the reviewer is unavailable, continue safe independent work. When a model is needed, questions, options, and up to six recent direct user/assistant text messages (at most three of each, 6000 characters total) are sent to the configured model service. Common credentials are redacted on a best-effort basis; tool output, reasoning, and injected messages are excluded, and context is not stored in plugin audit history. Structured plan reviews remain human-only; keyword screening of ordinary questions is only a safeguard and does not replace permission approval. Finite waits use cancellable nested requests; approval waits produce inner and outer Host audit event pairs. If the Host question tool has its own foreground timeout and that expires first, the Host may return a pending question instead of this plugin's auto-reply. **Upgrade warning:** a saved session value of 0 means immediate timeout; the legacy global `manualTimeoutSeconds` is ignored.
- **New sessions inherit the last-used mode**: selecting a mode in a session or settings seeds brand-new chats with it. Existing and resumed sessions keep their own modes; before any mode is selected, the configured default is used.
- **AI approval history**: choose this from the approval-mode menu to view recent decisions for the current session, including tool, time, decision, requested permission, and redacted arguments; up to 500 records are stored locally in `$DSH_HOME/approval-mode/ai-approval-history.json` with restricted file permissions. Common credential fields are redacted, but command arguments may still contain sensitive data.
- **Tool auto-approval**: ordinary tool calls are auto-approved; widening the sandbox to write outside the workspace still prompts you
- **Bypass approval**: every tool call is auto-approved, escalations included, with no prompt at all (high risk)
- Changes apply immediately and persist per session
- The button turns orange in either bypass mode: a hollow shield for escalations-excepted, a bolt for full bypass
- With Full Access permission, the button is greyed out and shows "绕过审批": DSH never issues approval requests, so the mode cannot be switched
- Approval mode is stored in plugin configuration and its session store; switching modes never injects a message into the agent's conversation
- Open the `dsh-approval-mode` configuration page in the plugin manager to set the default approval mode and reviewer route, inspect paginated audit records from all sessions, and view record count and on-disk bytes. Clearing removes all sessions' approval history after a second confirmation; sessions and settings are unaffected.

## Configuration

| Field | Meaning |
| --- | --- |
| `defaultMode` | Initial mode for a new session before any last-used selection exists |
| `reviewerProvider` | Dedicated AI-review Provider ID; empty inherits the current default model's provider |
| `reviewerModel` | Dedicated AI-review Model ID; empty inherits the current default model's model |
| `autoAnswerQuestions` | Enable timed-out question auto-replies; defaults to true |
| `manualTimedSeconds` | Manual handling timeout offered in the session selector; defaults to 60 seconds, range 1–86400 |

The configuration page offers provider and model dropdowns sourced from registered providers and their advertised catalogs, with an option to follow the current default. Changing providers resets the selected model; saved unavailable or unlisted IDs remain visible and are preserved. You may override only one field; the other component is inherited independently. For example, setting only `reviewerModel` calls that model through the current default provider. If the provider is unregistered or the review request is explicitly rejected for an invalid provider/model (for example `NO_ADAPTER`, `MODEL_NOT_FOUND`, or HTTP 400/404), the plugin retries once with the current default model. Model catalogs are advisory; an ID not listed there is still attempted. Authentication, rate-limit, and network failures are not treated as invalid IDs; they fall back to manual approval.

The toolbar changes the current session and stores the selection as the initial mode for later new sessions; existing and resumed sessions are not overwritten. Default/reviewer settings live in the plugin Config/profile patch, while per-session and last-used modes live in `$DSH_HOME/approval-mode/sessions.json`.

> [!IMPORTANT]
> **Upgrading from DSH 0.1.6 or older to 0.1.7+**: 0.1.7 replaced the old settings store (it renames
> `settings.yaml` to `settings.yaml.imported`), so a **default mode** written by an older version can no
> longer be read on the new host — pick it once under Settings → Plugins → dsh-approval-mode. Per-session
> modes are migrated by the plugin on its first start, so nothing there needs doing by hand.

## Install

Requires the [dsh CLI](https://github.com/deepseek-ai/deepseek-harness) (lower bound `0.1.1-rc.2`, verified on `0.1.5-rc.2`, `0.1.7-rc.1`, `0.2.0-rc.1` and manifest-checked on `0.2.0-rc.2` — see the version note below).

Install from the GitHub repository:

```sh
dsh plugin --profile web add github:NEVSTOP-LAB/dsh-approval-mode
```

> [!NOTE]
> `--profile web` is the default profile; replace `web` with the name of any other profile.

> [!NOTE]
> **Version requirement**: DSH `0.1.1-rc.2` or newer (no upper bound); verified on DSH
> `0.1.5-rc.2` (DSH Desktop 2.0.11), `0.1.7-rc.1` (DSH Desktop 2.0.14) and `0.2.0-rc.1`
> (DSH Desktop 2.0.16); `0.2.0-rc.2` passes the installed host's manifest compatibility check (GUI end-to-end installation not yet tested). An older host is reported by dsh-market as "below declared
> minimum", so upgrade DSH first.
> 0.1.7 replaced the settings service contract (plugin Config instead of namespaces); this plugin supports
> both, and the default mode has to be set once after that upgrade — see Configuration above.
> From 0.2.0 on, no `@deepseek-ai/dsh-*` peer is declared: the plugin imports no versioned host
> package (the notification message is built in-tree), so a 0.2 host can no longer report it as
> incompatible.
> Development, the reasoning behind the declared ranges and the compatibility checklist live in
> [CONTRIBUTING.md](./CONTRIBUTING.md).

Pinning a commit is recommended so later pushes cannot silently change what runs:

```sh
dsh plugin --profile web add github:NEVSTOP-LAB/dsh-approval-mode#<commit-sha>
```

Or download the tarball from [Releases](https://github.com/NEVSTOP-LAB/dsh-approval-mode/releases) and install it:

```sh
dsh plugin --profile web add ./dsh-approval-mode-0.2.1.tgz
```

Verify the composed config contains the plugin layer:

```sh
dsh --profile web --dump-config
```

After boot, the "默认审批" button appears next to the permission selector in the composer toolbar.

Uninstall:

```sh
dsh plugin --profile web remove dsh-approval-mode
```

## License

MIT
