#!/usr/bin/env node
/**
 * check-client.mjs — offline contract check for lib/client.js.
 *
 * The client half is a `window.__ModuleLoader__` bundle: it cannot be imported
 * as a module, nothing type-checks it, and its failures are visible only in a
 * browser console. This script loads it with stubbed globals (window, document,
 * react, fetch) and asserts what would otherwise be discovered by opening the
 * GUI:
 *
 *   1. the composer picker is registered into conversation.input.left;
 *   2. the plugin-page card is registered into settings.plugin.item keyed by
 *      the settings namespace — what makes the plugins tab dispatch it;
 *   3. a host WITHOUT the settingsScope client service still gets the picker
 *      and no card (the graceful-degradation claim in the file header);
 *   4. the card renders every mode option, reflects the current default, and
 *      writes the DEFAULT address;
 *   5. the picker renders every mode option, shows the SESSION's value and
 *      writes the SESSION address; its selection also seeds later new sessions;
 *   6. a session with no mode of its own follows a change to the default
 *      without a reload;
 *   7. every dictionary key the surfaces ask for exists in BOTH languages;
 *   8. a failed read leaves the mode UNKNOWN on both surfaces instead of
 *      presenting the schema default as the setting;
 *   9. a read that a later selection superseded never overwrites that selection;
 *  10. a failed write restores the last value the HOST confirmed — not the
 *      optimistic value of an overlapping selection.
 *
 * It deliberately does not import lib/client.js as a module, needs no browser
 * and needs no dependencies — `npm run check` is its only caller.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(path.join(root, "lib", "client.js"), "utf8");

const NS = "approval-mode";
const ROUTE = "/approval-mode";
const HISTORY_ROUTE = "/approval-mode/history";
const SELECT_SLOT = "conversation.input.left";
const CARD_SLOT = "settings.plugin.item";
/** The session the picker seat belongs to; the Host address is derived from it. */
const SESSION = "session-1";
const SESSION_ROUTE = `${ROUTE}?session=${SESSION}`;

const failures = [];
function check(condition, label) {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures.push(label);
    console.error(`  FAIL ${label}`);
  }
}

/** Every dictionary key any surface asked for, asserted against both languages. */
const asked = [];
function translate(dictionaries) {
  return (key, params) => {
    asked.push(key);
    const zh = dictionaries?.[NS]?.zh ?? {};
    let text = zh[key] ?? key;
    if (params) {
      for (const name of Object.keys(params)) text = text.split(`{${name}}`).join(String(params[name]));
    }
    return text;
  };
}

/** Minimal element tree: enough to walk what a component returns. */
function createElement(type, props, ...children) {
  const flat = [];
  for (const child of children) {
    if (Array.isArray(child)) flat.push(...child.flat(Infinity));
    else if (child !== null && child !== undefined && child !== false) flat.push(child);
  }
  return { type, props: props ?? {}, children: flat };
}

function collectText(node, out = []) {
  if (node === null || node === undefined || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  for (const child of node.children ?? []) collectText(child, out);
  return out;
}

function findBy(node, predicate, out = []) {
  if (node === null || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findBy(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  for (const child of node.children ?? []) findBy(child, predicate, out);
  return out;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const okJson = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

/** A promise whose settlement the test decides. */
function deferred() {
  let settle;
  const promise = new Promise((resolve, reject) => {
    settle = (kind, value) => (kind === "reject" ? reject(value) : resolve(value));
  });
  return { promise, resolve: (value) => settle("resolve", value), reject: (error) => settle("reject", error) };
}

/**
 * Boot a fresh bundle instance (a new closure, so module-level state is clean).
 *
 * `stateQueue` pins successive `useState` calls of the component under test; an
 * `undefined` entry means "use the component's real initial value", which is
 * how a render reads the live store instead of a pinned snapshot. Effects run
 * during the render call — a stub simplification that is what makes the store's
 * lazy load observable offline.
 */
function boot({ withSettingsScope, stateQueue = [], fetchImpl, sessionId = SESSION }) {
  let registration;
  const window = { __ModuleLoader__: { load: (value) => { registration = value; } } };
  const document = {
    head: { appendChild() {} },
    createElement: () => ({ setAttribute() {}, remove() {}, style: {}, textContent: "" }),
    addEventListener() {},
    removeEventListener() {}
  };
  // The bundle is a script, not a module: evaluate it with its globals bound.
  new Function("window", "document", "fetch", "console", source)(window, document, fetchImpl, console);
  if (registration === undefined) throw new Error("bundle did not call window.__ModuleLoader__.load");

  const dictionaries = {};
  const registrations = [];
  let queue = stateQueue.slice();
  const react = {
    useState(initial) {
      const pinned = queue.length > 0 ? queue.shift() : undefined;
      return [pinned !== undefined ? pinned : (typeof initial === "function" ? initial() : initial), () => {}];
    },
    useEffect(fn) {
      if (typeof fn === "function") fn();
    },
    createElement
  };
  const ctx = {
    effect(fn) {
      const off = fn();
      return typeof off === "function" ? off : () => {};
    },
    on() {
      return () => {};
    },
    locale: {
      register(ns, dicts) {
        dictionaries[ns] = dicts;
        return () => {};
      }
    },
    slots: {
      inject(slot, register) {
        register();
      },
      register(options, component) {
        registrations.push({ slot: options.name, options, component });
        return () => {};
      }
    },
    inject(services, callback) {
      if (withSettingsScope && services.includes("settingsScope")) callback(ctx);
    }
  };

  if (registration.id !== "dsh-approval-mode") throw new Error(`unexpected bundle id ${String(registration.id)}`);
  const module = registration.factory((id) => {
    if (id === "react") return react;
    throw new Error(`unexpected require(${JSON.stringify(id)})`);
  });
  module.apply(ctx);

  const surface = (slot) => registrations.find((entry) => entry.slot === slot);
  return {
    module,
    registrations,
    dictionaries,
    /** Replace the pinned state queue used by the next render. */
    setQueue(values) {
      queue = (values ?? []).slice();
    },
    /** Render a surface; `undefined` entries read the component's real state. */
    render(slot, values, extraProps = {}) {
      queue = (values ?? []).slice();
      const entry = surface(slot);
      if (entry === undefined) throw new Error(`no registration for ${slot}`);
      const props = { t: translate(dictionaries), ...extraProps };
      if (slot === SELECT_SLOT) {
        props.useProjection = () => null;
        props.sessionId = sessionId;
      }
      return entry.component(props);
    }
  };
}

/** The trigger's visible label, i.e. what the user reads as the current mode. */
function toolbarLabel(tree) {
  const trigger = findBy(tree, (node) =>
    typeof node.props?.className === "string" &&
    node.props.className.split(" ").includes("dsh-approval-mode-trigger"))[0];
  if (trigger === undefined) throw new Error("toolbar trigger not found");
  const label = findBy(trigger, (node) => node.props?.className === "dsh-approval-mode-triggerLabel")[0];
  return { text: collectText(label).join(""), trigger };
}

/** One menu entry by its exact label — "绕过审批" is a prefix of the safer one. */
function menuitem(tree, text) {
  return findBy(tree, (node) => node.props?.role === "menuitem")
    .find((node) => collectText(node).join("") === text);
}

/** Record every request the bundle makes, so an address can be asserted. */
function recorder(respond) {
  const requests = [];
  const fetchImpl = (url, init) => {
    const entry = { url, method: init?.method ?? "GET", body: init?.body, headers: init?.headers };
    requests.push(entry);
    return respond(entry);
  };
  return { requests, fetchImpl };
}

// ---------------------------------------------------------------------------

console.log("dsh-approval-mode: client bundle contract");

// 1 + 2: a complete host registers both surfaces.
{
  const ui = boot({ withSettingsScope: true, fetchImpl: () => okJson({ ok: true, mode: "ask" }) });
  const picker = ui.registrations.find((entry) => entry.slot === SELECT_SLOT);
  const card = ui.registrations.find((entry) => entry.slot === CARD_SLOT);
  check(ui.module.name === "dsh-approval-mode", "bundle exports the plugin name");
  check(Array.isArray(ui.module.inject) && ui.module.inject.includes("slots") && ui.module.inject.includes("locale"), "bundle injects slots + locale");
  check(picker !== undefined && picker.options.id === "approval-mode-select", "picker registered in conversation.input.left");
  check(picker !== undefined && picker.options.locale === NS, "picker binds the approval-mode dictionary");
  check(card !== undefined && card.options.key === NS, "plugin card registered into settings.plugin.item keyed by the settings namespace");
  check(card !== undefined && card.options.locale === NS, "plugin card binds the approval-mode dictionary");
  check(ui.registrations.some((entry) => entry.slot === "plugins.row.config" && entry.options.key === "dsh-approval-mode#dsh-approval-mode"), "the current plugin-manager row has a configuration page");
  check(ui.registrations.some((entry) => entry.slot === SELECT_SLOT && entry.options.id === "approval-timeout-select" && entry.options.order === 51), "the session timeout selector is registered next to approval mode");
}
{
  const { requests, fetchImpl } = recorder(() => okJson({ ok: true, entries: [], total: 0, storageBytes: 0, nextOffset: null }));
  const ui = boot({ fetchImpl });
  const writes = [];
  const form = { state: { status: "ready", writable: true, revision: 4, value: { defaultMode: "ask", reviewerProvider: "provider", reviewerModel: "model" } }, mutate: async (ops, revision) => { writes.push({ ops, revision }); return true; } };
  const tree = ui.render("plugins.row.config", [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { loading: false, error: false, providers: [{ id: "provider", name: "Provider" }], defaultSelection: { provider: "provider", model: "model" } }, { loading: false, error: false, provider: "provider", models: [{ id: "model", name: "Model" }, { id: "model-2", name: "Second" }] }], { view: "page", form });
  const selects = findBy(tree, (node) => node.type === "select");
  const providerSelect = selects.find((input) => input.props.id === "approval-reviewer-provider");
  const modelSelect = selects.find((input) => input.props.id === "approval-reviewer-model");
  check(providerSelect?.props.value === "provider" && modelSelect?.props.value === "model", "settings page renders configured reviewer provider and model as dropdowns");
  check(findBy(modelSelect, (node) => node.type === "option").some((option) => option.props.value === "model-2"), "model dropdown lists advertised models for the selected provider");
  check(findBy(providerSelect, (node) => node.type === "option").some((option) => option.props.value === ""), "provider dropdown supports inheriting the current default");
  check(collectText(tree).join(" ").includes(ui.dictionaries[NS].zh["settings.audit"]), "settings page exposes the profile-wide approval audit");
  check(findBy(tree, (node) => node.type === "section" && node.props.className === "dsh-approval-settings-panel").length === 2, "settings and audit are organized into separate labeled panels");
  const auditTree = ui.render("plugins.row.config", ["provider", "model", "ask", false, "", { loaded: true, loading: false, error: false, entries: [{ id: "r1", toolName: "bash", decision: "denied", sessionId: "s" }], total: 1, storageBytes: 123, nextOffset: null }, false, false], { view: "page", form });
  check(findBy(auditTree, (node) => node.type === "details").length === 1 && collectText(auditTree).join(" ").includes(ui.dictionaries[NS].zh["history.denied"]), "audit rows retain expandable details with a localized decision badge");
  const save = findBy(tree, (node) => node.type === "button" && collectText(node).join("") === ui.dictionaries[NS].zh["settings.save"])[0];
  await save.props.onClick();
  check(writes[0]?.revision === 4 && writes[0].ops.some((op) => op.path[0] === "reviewerModel" && op.value === "model"), "settings page saves model fields using the Host form revision");
  check(writes[0]?.ops.some((op) => op.path[0] === "autoAnswerQuestions" && op.value === true) && !writes[0]?.ops.some((op) => op.path[0] === "manualTimeoutSeconds"), "question auto-reply is enabled by default and the old session default is not written");
  check(writes[0]?.ops.some((op) => op.path[0] === "manualTimedSeconds" && op.value === 60), "settings page saves the positive session timeout option");
  check(collectText(tree).join(" ").includes("手动处理超时时间（秒）") && !collectText(tree).join(" ").includes("新会话默认超时"), "settings page uses the requested timeout label and removes the old default field");
  const disabledTree = ui.render("plugins.row.config", [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, false], { view: "page", form });
  check(findBy(disabledTree, (node) => node.type === "input" && node.props.role === "switch" && node.props.checked === false).length === 1, "question auto-reply switch reflects the disabled state");
  await findBy(disabledTree, (node) => node.type === "button" && collectText(node).join("") === ui.dictionaries[NS].zh["settings.save"])[0].props.onClick();
  check(writes.at(-1)?.ops.some((op) => op.path[0] === "autoAnswerQuestions" && op.value === false), "settings page persists the disabled switch");
  check(requests.some((request) => request.url.startsWith("/approval-mode/history?")), "settings page loads audit history from the Host");
  check(requests.some((request) => request.url === "/approval-mode/models") && requests.some((request) => request.url === "/approval-mode/models?provider=provider"), "settings page requests the provider directory and chosen provider models");
  const unavailable = ui.render("plugins.row.config", ["old-provider", "old-model", "ask", false, "", undefined, false, false, { loading: false, error: false, providers: [], defaultSelection: null }, { loading: false, error: true, provider: "old-provider", models: [] }], { view: "page", form });
  const oldProvider = findBy(unavailable, (node) => node.type === "select" && node.props.id === "approval-reviewer-provider")[0];
  const oldModel = findBy(unavailable, (node) => node.type === "select" && node.props.id === "approval-reviewer-model")[0];
  check(findBy(oldProvider, (node) => node.type === "option").some((option) => option.props.value === "old-provider") && findBy(oldModel, (node) => node.type === "option").some((option) => option.props.value === "old-model"), "unavailable or unlisted configured choices remain selectable and are not silently erased");
  const confirming = ui.render("plugins.row.config", ["provider", "model", "ask", false, "", { loaded: true, loading: false, error: false, entries: [], total: 2, storageBytes: 128, nextOffset: null }, true, false], { view: "page", form });
  check(collectText(confirming).join(" ").includes("128"), "settings page displays the actual history storage size");
  const confirm = findBy(confirming, (node) => node.type === "button" && collectText(node).join("") === ui.dictionaries[NS].zh["settings.confirmClear"])[0];
  await confirm.props.onClick();
  check(requests.some((request) => request.method === "POST" && request.body === '{"action":"clear-all"}' && request.headers?.["x-dsh-approval-action"] === "clear-history"), "confirmed cleanup uses the protected history endpoint");
}

// Session timeout selector retains a separate address and three choices.
{
  const { requests, fetchImpl } = recorder((entry) => okJson({ ok: true, session: "session-a", timeoutSeconds: entry.method === "POST" ? JSON.parse(entry.body).timeoutSeconds : -1, timedChoiceSeconds: 45 }));
  const ui = boot({ fetchImpl });
  const selector = ui.registrations.find((entry) => entry.options.id === "approval-timeout-select");
  ui.setQueue([{ session: "session-a", ready: true, saving: false, error: false, value: -1, timed: 45 }, true]);
  const tree = selector.component({ sessionId: "session-a", t: translate(ui.dictionaries) });
  const trigger = findBy(tree, (node) => node.type === "button" && node.props?.["aria-haspopup"] === "menu")[0];
  const items = findBy(tree, (node) => node.props?.role === "menuitem");
  const labels = items.map((node) => collectText(node).join(""));
  check(trigger.props.className === "dsh-approval-mode-trigger" && !collectText(tree).includes("本会话超时"), "timeout control uses approval-mode styling without the separate visible label");
  check(labels.includes("手动处理") && labels.includes("自动处理") && labels.includes("45秒后自动处理"), "timeout menu offers the three requested processing labels");
  items.find((item) => collectText(item).join("") === "自动处理").props.onClick();
  await tick();
  check(requests.some((request) => request.method === "POST" && request.url === "/approval-mode/timeout?session=session-a" && request.body === '{"timeoutSeconds":0}' && request.headers?.["x-dsh-approval-action"] === "set-timeout"), "session timeout selection writes only the addressed session");
}

// 3: a host that does not compose the settings client keeps the picker and loses only the card.
{
  const ui = boot({ withSettingsScope: false, fetchImpl: () => Promise.reject(new Error("this check must not fetch")) });
  check(ui.registrations.some((entry) => entry.slot === SELECT_SLOT), "without settingsScope the picker is still registered");
  check(!ui.registrations.some((entry) => entry.slot === CARD_SLOT), "without settingsScope no plugin card is registered");
}

// 4: the card renders every mode against a bypass host and writes the DEFAULT.
{
  const { requests, fetchImpl } = recorder((entry) =>
    entry.method === "POST" ? okJson({ ok: true }) : okJson({ ok: true, mode: "bypass" }));
  const ui = boot({ withSettingsScope: true, fetchImpl });
  const snapshot = { mode: "bypass", ready: true, known: true, saving: false, failed: false };
  const tree = ui.render(CARD_SLOT, [snapshot, true]);

  const texts = collectText(tree).join(" | ");
  check(tree.type === "li", "card renders a list item (the tab's container is a <ul>)");
  check(texts.includes(ui.dictionaries[NS].zh["card.title"]), "card header shows the plugin title");
  const items = ["item.ask", "item.bypassSafe", "item.llmAutoFallback", "item.bypass"].map((key) => ui.dictionaries[NS].zh[key]);
  check(items.every((label) => texts.includes(label)), "card shows every mode option");
  check(texts.includes(ui.dictionaries[NS].zh["card.hint.bypass"]), "card explains the currently selected mode");

  const radios = findBy(tree, (node) => node.props?.role === "radio");
  check(radios.length === 4, "card renders exactly four radio options");
  const chosen = radios.find((node) => collectText(node).join("") === ui.dictionaries[NS].zh["item.bypass"]);
  const others = radios.filter((node) => node !== chosen);
  check(chosen?.props?.["aria-checked"] === true, "the current mode is the checked option");
  check(others.every((node) => node.props["aria-checked"] === false), "the other options are not checked");

  const asks = radios.find((node) => collectText(node).join("") === ui.dictionaries[NS].zh["item.ask"]);
  asks?.props?.onClick?.();
  await tick();
  const post = requests.find((entry) => entry.method === "POST");
  check(post !== undefined && post.url === ROUTE, "the card writes the DEFAULT address");
  check(post !== undefined && post.body === JSON.stringify({ mode: "ask" }), "the POST body carries the chosen mode");
}

// 5: the picker shows and writes the SESSION's value, never the default's.
{
  const { requests, fetchImpl } = recorder((entry) => {
    if (entry.method === "POST") return okJson({ ok: true });
    return okJson({ ok: true, mode: entry.url === SESSION_ROUTE ? "bypass-except-escalation" : "ask" });
  });
  const ui = boot({ withSettingsScope: true, fetchImpl });
  check(requests.length === 0, "the picker fetches nothing until it is rendered");

  const menu = ui.render(SELECT_SLOT, [undefined, true]);
  await tick();
  check(
    toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.bypassSafe"],
    "the picker shows the SESSION's mode while the default is ask"
  );
  check(requests.some((entry) => entry.url === SESSION_ROUTE), "the picker reads the SESSION address");

  const menuitems = findBy(menu, (node) => node.props?.role === "menuitem");
  check(menuitems.length === 5, "the picker offers four modes and the AI approval history action");
  menuitem(menu, ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.();
  await tick();
  const post = requests.find((entry) => entry.method === "POST");
  check(post !== undefined && post.url === SESSION_ROUTE, "the picker writes the SESSION address");
  check(post !== undefined && post.body === JSON.stringify({ mode: "bypass" }), "the picker POST body carries the chosen mode");
}

// 5a: the history action reads only the current session's local audit records.
{
  const { requests, fetchImpl } = recorder((entry) => {
    if (entry.url.startsWith(HISTORY_ROUTE)) return okJson({ ok: true, entries: [{ id: "review-1", toolName: "bash", decision: "approved" }], total: 1, nextOffset: null });
    return okJson({ ok: true, mode: "llm-auto" });
  });
  const ui = boot({ withSettingsScope: true, fetchImpl });
  const menu = ui.render(SELECT_SLOT, [undefined, true]);
  menuitem(menu, ui.dictionaries[NS].zh["history.open"])?.props?.onClick?.();
  await tick();
  const historyRead = requests.find((entry) => entry.url.startsWith(HISTORY_ROUTE));
  check(historyRead?.method === "GET", "opening AI approval history performs a read-only GET");
  check(historyRead?.url.includes("session=session-1"), "history lookup is scoped to the current session");
  const historyKeys = ["history.open", "history.title", "history.close", "history.refresh", "history.more", "history.loading", "history.empty", "history.error", "history.approved", "history.denied", "history.unavailable", "history.escalation", "history.manualApproved", "history.manualDenied", "history.manualUnavailable", "history.callDetails", "history.requestedMode", "history.timestamp"];
  check(historyKeys.every((key) => ui.dictionaries[NS].zh[key] && ui.dictionaries[NS].en[key]), "AI history labels exist in both languages");
}

// 6: a session that follows the default follows it live while both are mounted.
{
  let defaultMode = "ask";
  const fetchImpl = (url, init) => {
    if (init?.method === "POST") {
      defaultMode = JSON.parse(init.body).mode;
      return okJson({ ok: true });
    }
    // A session with no override of its own resolves to the default.
    return okJson({ ok: true, mode: defaultMode });
  };
  const ui = boot({ withSettingsScope: true, fetchImpl });
  const card = ui.render(CARD_SLOT, [undefined, true]);
  await tick();
  ui.render(SELECT_SLOT, [undefined, true]);
  await tick();
  check(toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.ask"], "a session without its own mode starts on the default");

  const radios = findBy(card, (node) => node.props?.role === "radio");
  radios.find((node) => collectText(node).join("") === ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.();
  await tick();
  await tick();
  check(
    toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.bypass"],
    "changing the default moves a session that follows it, without a reload"
  );
}

// 8: a failed read leaves the value UNKNOWN — never the schema default.
{
  const ui = boot({ withSettingsScope: true, fetchImpl: () => Promise.reject(new Error("host unreachable")) });
  ui.render(SELECT_SLOT, [undefined]); // mount: starts the (failing) reads
  await tick();
  const card = ui.render(CARD_SLOT, [undefined, true]);
  const radios = findBy(card, (node) => node.props?.role === "radio");
  check(radios.length === 4 && radios.every((node) => node.props["aria-checked"] === false), "after a failed read the card marks no option");
  check(collectText(card).join(" ").includes(ui.dictionaries[NS].zh["card.error"]), "after a failed read the card shows the error line");

  const label = toolbarLabel(ui.render(SELECT_SLOT, [undefined]));
  check(label.text === ui.dictionaries[NS].zh["mode.unknown"], "after a failed read the toolbar says the mode is unknown");
  check(label.trigger.props.disabled === true, "after a failed read the toolbar is not switchable");
  await tick();
}

// 9: a read overtaken by a selection must not publish its stale value.
{
  const reads = [];
  const ui = boot({
    withSettingsScope: true,
    fetchImpl: (url, init) => {
      if (init?.method === "POST") return okJson({ ok: true });
      const d = deferred();
      reads.push({ url, d });
      return d.promise;
    }
  });
  const menu = ui.render(SELECT_SLOT, [undefined, true]); // mounts the store; the GETs stay pending
  menuitem(menu, ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.();
  await tick();
  check(toolbarLabel(ui.render(SELECT_SLOT, [undefined]))?.text === ui.dictionaries[NS].zh["mode.bypass"], "the selection is applied optimistically");

  reads.find((entry) => entry.url === SESSION_ROUTE).d.resolve({ ok: true, json: () => Promise.resolve({ ok: true, mode: "ask" }) });
  await tick();
  check(
    toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.bypass"],
    "a read superseded by a selection does not overwrite it (stale GET is dropped)"
  );
}

// 10a: with nothing confirmed, a failed write restores UNKNOWN, not the sibling's optimistic value.
{
  const posts = [];
  const ui = boot({
    withSettingsScope: true,
    fetchImpl: (url, init) => {
      if (init?.method !== "POST") return okJson({ ok: true, mode: "ask" });
      const d = deferred();
      posts.push({ body: init.body, d });
      return d.promise;
    }
  });
  const menu = ui.render(SELECT_SLOT, [undefined, true]);
  await tick(); // the read confirms "ask"
  menuitem(menu, ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.(); // optimistic "bypass", never confirmed
  menuitem(menu, ui.dictionaries[NS].zh["item.ask"])?.props?.onClick?.(); // newer selection
  posts[0].d.reject(new Error("offline"));
  posts[1].d.reject(new Error("offline"));
  await tick();
  check(
    toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.ask"],
    "a failed write restores the value the Host confirmed, not the optimistic sibling"
  );
}

// 10b: a superseded write that SUCCEEDED is the restore point for a later failure.
{
  const posts = [];
  const ui = boot({
    withSettingsScope: true,
    fetchImpl: (url, init) => {
      if (init?.method !== "POST") return okJson({ ok: true, mode: "ask" });
      const d = deferred();
      posts.push({ body: init.body, d });
      return d.promise;
    }
  });
  const menu = ui.render(SELECT_SLOT, [undefined, true]);
  await tick(); // the read confirms "ask"
  menuitem(menu, ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.(); // first write: will succeed
  menuitem(menu, ui.dictionaries[NS].zh["item.ask"])?.props?.onClick?.(); // second write: supersedes, will fail
  posts[0].d.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) });
  posts[1].d.resolve({ ok: true, json: () => Promise.resolve({ ok: false }) });
  await tick();
  check(
    toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.bypass"],
    "a superseded write the Host applied becomes the restore point"
  );
}

// 10c: out-of-order responses — only the NEWEST success may set the restore point.
{
  const posts = [];
  const ui = boot({
    withSettingsScope: true,
    fetchImpl: (url, init) => {
      if (init?.method !== "POST") return okJson({ ok: true, mode: "ask" });
      const d = deferred();
      posts.push({ body: init.body, d });
      return d.promise;
    }
  });
  const menu = ui.render(SELECT_SLOT, [undefined, true]);
  await tick(); // the read confirms "ask"
  menuitem(menu, ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.();
  menuitem(menu, ui.dictionaries[NS].zh["item.ask"])?.props?.onClick?.();
  posts[1].d.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) }); // newest succeeds first
  posts[0].d.resolve({ ok: true, json: () => Promise.resolve({ ok: true }) }); // older success arrives late
  await tick();
  menuitem(menu, ui.dictionaries[NS].zh["item.bypass"])?.props?.onClick?.(); // a third write that fails
  posts[2].d.reject(new Error("offline"));
  await tick();
  check(
    toolbarLabel(ui.render(SELECT_SLOT, [undefined])).text === ui.dictionaries[NS].zh["mode.ask"],
    "a late response from a superseded write does not regress the confirmed value"
  );
}

// 7: every key a surface asked for exists in both languages.
{
  const ui = boot({ withSettingsScope: true, fetchImpl: () => okJson({ ok: true, mode: "ask" }) });
  ui.render(CARD_SLOT, [undefined, true]);
  ui.render(SELECT_SLOT, [undefined, true]);
  await tick();
  const zh = ui.dictionaries[NS]?.zh ?? {};
  const en = ui.dictionaries[NS]?.en ?? {};
  const missing = asked.filter((key) => zh[key] === undefined || en[key] === undefined);
  check(asked.length > 0 && missing.length === 0, `every key asked for exists in zh and en${missing.length > 0 ? ` (missing: ${missing.join(", ")})` : ""}`);
}

// ---------------------------------------------------------------------------

if (failures.length > 0) {
  console.error(`\n${failures.length} client bundle check(s) failed:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log("\nall client bundle checks passed");
