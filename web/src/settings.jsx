// The Settings sheet: which agent, model and reasoning effort the Lead and the workers run, the named worker profiles a launch
// picks with --worker <name>, the autonomous fleet's portfolio (auto.wip, L0, L1) and the optional decision model, read from and saved to the one config file through GET and POST
// /api/config. Model fields offer each agent CLI's live model list (GET /api/models, Refresh asks the CLIs again) and still
// take any id typed. The server holds every rule (cli/config.js): the sheet sends what was typed and shows a refusal beside
// the section it names. The config file is the one source; the Lead is its main author: Configure with Lead (onLead) hands the
// live Lead a CONFIG request through POST /api/config/handoff, closes the sheet and opens the Chat, for a change said in plain words.
import { For, Show, createSignal, onSettled } from "solid-js";
import { RotateCw, X } from "./icons.jsx";
import { Input, Modal, ScrollArea, Select, cn } from "./ui.jsx";
import { api } from "./data.js";

// 16px on a touch screen, so iOS does not zoom the page into a field.
const TOUCH = "max-lg:text-base [@media(pointer:coarse)]:text-base";
const TIERS = [
  ["l0", "L0 \u00b7 Fast path", "One attempt per entry for a small, clear goal."],
  ["l1", "L1 \u00b7 Multi-model race", "Each entry races the same goal; the first that passes the kernel lands."],
];
const PROVIDER_LABEL = { off: "Off", "gemini-decision-2": "Google \u00b7 gemini-decision-2", jev: "Jev", "jev-omni": "Jev-Omni", custom: "Custom" };
const DECISION_FIELDS = ["provider", "model", "base_url", "api_format", "api_key_env", "light_model", "heavy_model"];
let seq = 0;
const entry = ({ agent, model, effort }) => ({ key: ++seq, agent, model: model ?? "", effort: effort ?? "" });
const profile = ({ name, agent, model, effort, when }) => ({ ...entry({ agent, model, effort }), name: name ?? "", when: when ?? "" });
const formOf = (v) => ({
  lead: entry(v.lead), worker: entry(v.worker), workers: (v.workers ?? []).map(profile),
  wip: String(v.auto.wip), l0: v.auto.l0.map(entry), l1: v.auto.l1.map(entry),
  decision: { ...Object.fromEntries(DECISION_FIELDS.map((k) => [k, v.decision[k] ?? ""])), provider: v.decision.provider ?? "off" },
  decisionTouched: false,
});
// A wip that is not a whole number goes as typed, for the server to refuse by name. The decision section goes only once it
// was touched, so a save elsewhere never writes one. A field its provider does not take goes empty.
const bodyOf = (f, providers) => {
  const pick = ({ agent, model, effort }) => ({ agent, model: model.trim() || null, effort: effort || null });
  const p = providers.find((x) => x.name === f.decision.provider), d = f.decision;
  const decision = { ...Object.fromEntries(DECISION_FIELDS.map((k) => [k, d[k].trim() || null])), api_format: p?.format ? null : d.api_format || null, api_key_env: p && !p.ownKey ? null : d.api_key_env.trim() || null };
  const workers = f.workers.map((w) => ({ name: w.name.trim(), ...pick(w), when: w.when.trim() || null }));
  return { lead: pick(f.lead), worker: pick(f.worker), workers, auto: { wip: /^-?\d+$/.test(f.wip.trim()) ? Number(f.wip) : f.wip, l0: f.l0.map(pick), l1: f.l1.map(pick) }, ...(f.decisionTouched ? { decision } : {}) };
};
// Which section a refusal is about: "lead: \u2026", "worker.effort \u2026", "workers.docs.model \u2026", "decision.base_url \u2026", "config <path>: auto.l1: \u2026".
const sectionOf = (msg) => msg.match(/\bauto\.(wip|l0|l1)\b/)?.[1] ?? msg.match(/^(lead|workers|worker|decision)\b/)?.[1] ?? "form";
const shown = (msg) => msg.replace(/^config .*?: (?=auto\.)/, "");
const launchName = ({ agent, model, effort }) => agent + (model || effort ? ":" + (model ?? "") : "") + (effort ? ":" + effort : "");
const at = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toTimeString().slice(0, 5); };

const Alert = (props) => (
  <Show when={props.text}>
    <p data-settings-error={props.section} role="alert" class="flex min-w-0 items-start gap-1.5 text-[12.5px] leading-snug text-ink">
      <span class="dot red mt-1.5" /><span class="min-w-0 break-words [overflow-wrap:anywhere]">{props.text}</span>
    </p>
  </Show>
);
const Section = (props) => (
  <section data-settings-section={props.name} aria-label={props.title} class="flex min-w-0 flex-col gap-2.5">
    <div class="flex min-w-0 flex-col gap-0.5">
      <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 class="text-[13.5px] font-[620] text-ink">{props.title}</h3>
        {props.aside}
      </div>
      <p class="text-[12.5px] leading-relaxed text-ink-3">{props.hint}</p>
    </div>
    {props.children}
    <Alert text={props.error} section={props.name} />
  </section>
);
// A labelled text field; the label is shown above it and is its accessible name.
const Field = (props) => (
  <label class={cn("flex min-w-0 flex-col gap-1", props.class)}>
    <span class="text-[12px] font-[560] text-ink-2">{props.title}</span>
    <Input aria-label={props.label} value={props.value} placeholder={props.placeholder} list={props.list} autocomplete="off" autocapitalize="off" spellcheck={false}
      onInput={(e) => props.onInput(e.currentTarget.value)} class={cn("min-w-0 font-mono", TOUCH)} />
  </label>
);

function Form(props) {
  const [view, setView] = createSignal(null), [form, setForm] = createSignal(null), [loadError, setLoadError] = createSignal("");
  const [busy, setBusy] = createSignal(false), [error, setError] = createSignal(""), [saved, setSaved] = createSignal(false);
  const [dirty, setDirty] = createSignal(false), [warned, setWarned] = createSignal(false);
  const [catalog, setCatalog] = createSignal(null), [catalogError, setCatalogError] = createSignal(""), [refreshing, setRefreshing] = createSignal(false);
  const load = (v) => { setView(v); setForm(formOf(v)); setDirty(false); setWarned(false); };
  const fetchModels = async (refresh) => {
    setRefreshing(true); setCatalogError("");
    try { setCatalog(await api("/api/models" + (refresh ? "?refresh=1" : ""))); } catch (err) { setCatalogError(err.message); }
    setRefreshing(false);
  };
  onSettled(() => { api("/api/config").then(load, (err) => setLoadError(err.message)); fetchModels(false); });
  const change = (fn) => { setForm((f) => fn(f)); setDirty(true); setWarned(false); setSaved(false); setError(""); };
  const levels = (agent) => catalog()?.efforts?.[agent] ?? view()?.efforts?.[agent] ?? [];
  // A new agent keeps the effort only when it is one of that agent's levels.
  const patched = (e, patch) => { const next = { ...e, ...patch }; return "agent" in patch && !levels(next.agent).includes(next.effort) ? { ...next, effort: "" } : next; };
  const setRole = (role, patch) => change((f) => ({ ...f, [role]: patched(f[role], patch) }));
  const setEntry = (tier, key, patch) => change((f) => ({ ...f, [tier]: f[tier].map((e) => (e.key === key ? patched(e, patch) : e)) }));
  const addEntry = (tier) => change((f) => ({ ...f, [tier]: [...f[tier], entry({ agent: "claude", model: "" })] }));
  const dropEntry = (tier, key) => change((f) => ({ ...f, [tier]: f[tier].filter((e) => e.key !== key) }));
  const setProfile = (key, patch) => change((f) => ({ ...f, workers: f.workers.map((w) => (w.key === key ? patched(w, patch) : w)) }));
  const addProfile = () => change((f) => ({ ...f, workers: [...f.workers, profile({ agent: "claude" })] }));
  const dropProfile = (key) => change((f) => ({ ...f, workers: f.workers.filter((w) => w.key !== key) }));
  const setDecision = (patch) => change((f) => ({ ...f, decision: { ...f.decision, ...patch }, decisionTouched: true }));
  let box;
  // A refusal is shown where its section is, scrolled into sight.
  const reveal = () => requestAnimationFrame(() => box?.querySelector("[data-settings-error]")?.scrollIntoView({ block: "nearest" }));
  const leave = () => { if (dirty() && !warned()) setWarned(true); else props.onClose(); };
  // Unsaved changes warn first here too: the Lead writes the file, and this sheet's edits would be lost.
  const askLead = () => { if (dirty() && !warned()) setWarned(true); else props.onLead?.(); };
  const save = async () => {
    if (busy() || !form()) return;
    setBusy(true); setError("");
    try { load(await api("/api/config", bodyOf(form(), view().decisionProviders))); setSaved(true); props.onSaved?.(); }
    catch (err) { setError(err.message); reveal(); }
    setBusy(false);
  };
  const errorFor = (section) => (error() && sectionOf(error()) === section ? shown(error()) : "");
  // An agent CLI that is not on PATH can still be picked (for a machine that will have it): its name says so.
  const agentOptions = (unset) => [...(unset ? [{ value: "", label: "Auto" }] : []),
    ...(view()?.agents ?? []).map((a) => ({ value: a, label: a + ((view()?.installed ?? []).includes(a) ? "" : " \u00b7 missing") }))];
  const effortOptions = (agent) => [{ value: "", label: "Default" }, ...levels(agent).map((l) => ({ value: l, label: l }))];
  const listId = (agent) => (agent ? "settings-models-" + agent : undefined);
  const modelCount = () => Object.values(catalog()?.models ?? {}).reduce((n, l) => n + l.length, 0);

  // Agent, model and effort side by side; on a phone agent and effort share a line and the model takes the next one whole.
  // An entry's remove button stays beside them.
  const Agent = (p) => (
    <div data-settings-row class="flex min-w-0 items-center gap-2">
      <div class="grid min-w-0 flex-1 grid-cols-[minmax(0,9rem)_minmax(0,1fr)_minmax(0,7.5rem)] gap-2 max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Select label={p.label + " agent"} value={p.value.agent} options={agentOptions(p.unset)} onChange={(agent) => p.onChange({ agent })}
          class={cn("w-full min-w-0 justify-between", TOUCH)} />
        <Input aria-label={p.label + " model"} value={p.value.model} placeholder={p.placeholder} list={listId(p.value.agent)} autocomplete="off" autocapitalize="off" spellcheck={false}
          onInput={(e) => p.onChange({ model: e.currentTarget.value })} class={cn("min-w-0 font-mono max-sm:order-last max-sm:col-span-2", TOUCH)} />
        <Select label={p.label + " effort"} value={p.value.effort} options={effortOptions(p.value.agent)} disabled={!p.value.agent} onChange={(effort) => p.onChange({ effort })}
          class={cn("w-full min-w-0 justify-between", !p.value.agent && "opacity-60", TOUCH)} />
      </div>
      {p.children}
    </div>
  );
  const Role = (p) => (
    <Section name={p.role} title={p.title} hint={p.hint} error={errorFor(p.role)}>
      <Agent label={p.title} unset value={form()[p.role]} onChange={(patch) => setRole(p.role, patch)}
        placeholder={p.role === "worker" && form()[p.role].agent === "claude" ? "Required for claude, e.g. opus" : "The agent's own default"} />
    </Section>
  );

  // The decision model as the saved file and this server's environment have it: on, off, or what it still needs.
  const provider = () => view()?.decisionProviders.find((x) => x.name === form()?.decision.provider) ?? null;
  const status = () => {
    const s = view().decision.status, d = form().decision;
    if (form().decisionTouched && (d.provider !== (view().decision.provider ?? "off"))) return { tone: "", text: "Not saved yet" };
    if (s.active) return { tone: "green", text: "Active \u00b7 " + s.model };
    if (!s.provider || s.provider === "off") return { tone: "", text: s.from === "LOOMR_DECISION_PROVIDER" ? "Off by LOOMR_DECISION_PROVIDER" : "Off" };
    if (s.keyEnv && !s.keySet && s.reason === s.keyEnv + " is not set") return { tone: "red", text: "Missing " + s.keyEnv };
    return { tone: "red", text: s.reason };
  };
  const Decision = () => {
    const d = () => form().decision, on = () => d().provider && d().provider !== "off";
    return (
      <Section name="decision" title="Decision model" error={errorFor("decision")}
        hint="An optional cheap classifier: with both tiers set, a dispatch --launch without --model asks it light or heavy and takes that tier's model; loomr decide asks it too. Its API key stays in the server's environment."
        aside={<span data-settings-decision-status={status().tone || "off"} class="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-[560] text-ink-2"><span class={cn("dot", status().tone)} /><span class="min-w-0 truncate">{status().text}</span></span>}>
        <Select label="Decision provider" value={d().provider} options={["off", ...view().decisionProviders.map((x) => x.name)].map((v) => ({ value: v, label: PROVIDER_LABEL[v] ?? v }))}
          onChange={(provider) => setDecision({ provider })} class={cn("w-full min-w-0 justify-between sm:w-72", TOUCH)} />
        <Show when={on() && provider()}>
          <div data-settings-decision-fields class="grid min-w-0 grid-cols-2 gap-x-2 gap-y-2.5 max-sm:grid-cols-1">
            <Field title="Base URL" label="Decision base URL" value={d().base_url} onInput={(base_url) => setDecision({ base_url })}
              placeholder={provider().defaultBase ?? "Required, e.g. http://localhost:8000/v1"} />
            <Field title="Model" label="Decision model ID" value={d().model} onInput={(model) => setDecision({ model })} placeholder={provider().defaultModel ?? "Required"} />
            <Show when={!provider().format}>
              <label class="flex min-w-0 flex-col gap-1">
                <span class="text-[12px] font-[560] text-ink-2">API format</span>
                <Select label="Decision API format" value={d().api_format} onChange={(api_format) => setDecision({ api_format })}
                  options={[{ value: "", label: "From the URL, else decisions" }, ...view().apiFormats.map((f) => ({ value: f, label: f }))]} class={cn("w-full min-w-0 justify-between", TOUCH)} />
              </label>
            </Show>
            <Show when={provider().ownKey} fallback={<p class="self-end pb-2 text-[12px] leading-snug text-ink-3">{"Key: " + provider().keyEnv + (provider().keyOptional ? ", optional" : "") + " in the server's environment"}</p>}>
              <Field title="API key variable" label="Decision API key variable" value={d().api_key_env} onInput={(api_key_env) => setDecision({ api_key_env })} placeholder={provider().keyEnv} />
            </Show>
            <Field title="Light model" label="Decision light model" value={d().light_model} onInput={(light_model) => setDecision({ light_model })}
              list={listId(form().worker.agent)} placeholder="Worker model for a small task, e.g. sonnet" />
            <Field title="Heavy model" label="Decision heavy model" value={d().heavy_model} onInput={(heavy_model) => setDecision({ heavy_model })}
              list={listId(form().worker.agent)} placeholder="Worker model for deep work, e.g. opus" />
          </div>
        </Show>
      </Section>
    );
  };

  return (
    <Modal open onClose={leave} label="Settings" overlay="bg-black/30"
      class="top-1/2 left-1/2 flex max-h-[min(820px,90dvh)] w-[calc(100%-1.5rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl bg-card shadow-[var(--shadow-pop)] animate-in fade-in-0 zoom-in-95 max-lg:top-[max(0.75rem,env(safe-area-inset-top))] max-lg:translate-y-0">
    <form ref={(el) => (box = el)} data-settings data-loaded={form() ? "" : undefined} novalidate class="flex min-h-0 flex-col" onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target.tagName === "INPUT" && !e.isComposing) { e.preventDefault(); save(); } }}>
      <div class="flex h-15 shrink-0 items-center gap-2 pr-3 pl-5">
        <div class="flex min-w-0 flex-1 flex-col">
          <h2 class="truncate text-[15px] font-semibold tracking-tight">Settings</h2>
          <Show when={view()}><p data-settings-installed class="truncate text-[12px] text-ink-3">{view().installed.length ? "On PATH: " + view().installed.join(", ") : "No agent CLI on PATH"}</p></Show>
        </div>
        {props.theme?.()}
        <button type="button" aria-label="Close" title="Close" onClick={leave} class="icon-btn max-lg:size-10"><X /></button>
      </div>
      <Show when={form()} fallback={<div class="px-5 pb-6"><Show when={loadError()} fallback={<p class="text-[13px] text-ink-3">Loading\u2026</p>}><Alert text={"Could not read the settings \u00b7 " + loadError()} section="load" /></Show></div>}>
        <For each={view().agents}>{(a) => (
          <datalist id={listId(a)} data-settings-models={a}><For each={catalog()?.models?.[a] ?? []}>{(m) => <option value={m} />}</For></datalist>
        )}</For>
        <ScrollArea class="flex flex-col gap-6 px-5 pb-4">
          <div data-settings-lead-card class="flex min-w-0 items-center gap-3 rounded-xl bg-subtle py-2.5 pr-2.5 pl-3.5 max-sm:flex-col max-sm:items-stretch">
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <p class="text-[13px] font-[620] text-ink">Say it in plain words</p>
              <p class="text-[12px] leading-snug text-ink-3">The Lead reads every option from loomr itself, shows you where you stand and applies what you ask; this sheet shows what the file holds.</p>
            </div>
            <button type="button" data-settings-lead class="confirm ml-0! shrink-0" onClick={askLead}>Configure with Lead</button>
          </div>
          <div data-settings-catalog class="flex min-w-0 items-center gap-2 rounded-xl bg-subtle py-1.5 pr-1.5 pl-3">
            <p data-settings-catalog-status class="min-w-0 flex-1 truncate text-[12px] text-ink-3" title={Object.entries(catalog()?.sources ?? {}).map(([a, s]) => a + ": " + s).join("\n")}>
              {catalog() ? "Model picks: " + modelCount() + " live from the agent CLIs \u00b7 " + at(catalog().fetchedAt) + " \u00b7 any id can be typed"
                : catalogError() ? "Model lists unavailable \u00b7 " + catalogError() : "Asking the agent CLIs for their models\u2026"}
            </p>
            <button type="button" data-settings-models-refresh class="ghost shrink-0 max-lg:h-10" disabled={refreshing()} onClick={() => fetchModels(true)}>
              <RotateCw class={cn(refreshing() && "animate-spin")} />{refreshing() ? "Refreshing\u2026" : "Refresh"}
            </button>
          </div>
          <Role role="lead" title="Lead" hint="The agent loomr lead starts. Auto takes the first agent CLI on PATH; a flag or an environment variable still wins. Effort: the agent's reasoning level, Default leaves it to the agent." />
          <Role role="worker" title="Worker" hint="The agent a dispatch --launch starts, unless the dispatch names one or a profile." />
          <Section name="workers" title="Worker profiles" error={errorFor("workers")}
            hint="Named workers to pick per task: post|dispatch --launch --worker <name> takes its agent, model and effort, and a flag still overrides each. A launch that names none takes the Worker above.">
            <div data-settings-profiles class="flex min-w-0 flex-col gap-2">
              <For each={form().workers} keyed={(w) => w.key}>{(w, i) => (
                <div data-settings-profile={i()} class="flex min-w-0 flex-col gap-2 rounded-xl bg-subtle p-2.5">
                  <div class="grid min-w-0 grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-2 max-sm:grid-cols-1">
                    <Field title="Name" label={"Profile " + (i() + 1) + " name"} value={w().name} placeholder="e.g. docs" onInput={(name) => setProfile(w().key, { name })} />
                    <Field title="When to use it" label={"Profile " + (i() + 1) + " when"} value={w().when} placeholder="e.g. docs and small fixes" onInput={(when) => setProfile(w().key, { when })} />
                  </div>
                  <Agent label={"Profile " + (i() + 1)} value={w()} onChange={(patch) => setProfile(w().key, patch)} placeholder={w().agent === "claude" ? "Required for claude, e.g. sonnet" : "The agent's own default"}>
                    <button type="button" data-settings-remove aria-label={"Remove profile " + (i() + 1)} title="Remove" onClick={() => dropProfile(w().key)} class="icon-btn shrink-0 max-lg:size-10"><X /></button>
                  </Agent>
                </div>
              )}</For>
              <Show when={!form().workers.length}><p class="text-[12.5px] text-ink-3">No profiles yet: every launch takes the Worker above.</p></Show>
              <button type="button" data-settings-add="workers" class="ghost -ml-2 w-fit" onClick={addProfile}>+ Add profile</button>
            </div>
          </Section>
          <Section name="auto" title="Autonomous fleet" hint={"What the reconciler launches for a goal of each tier. Defaults: wip " + view().defaults.wip + " \u00b7 L0 " + view().defaults.l0.map(launchName).join(", ") + " \u00b7 L1 " + view().defaults.l1.map(launchName).join(", ") + "."} error={view().autoProblem && !dirty() ? "The file's auto section cannot run, so these are the defaults: " + view().autoProblem : ""}>
            <label class="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <span class="flex min-w-0 flex-col"><span class="text-[13px] font-[560] text-ink-2">Concurrent goals per repo</span><span class="text-[12px] text-ink-3">auto.wip, a whole number from 1</span></span>
              <Input data-settings-wip type="number" inputmode="numeric" min={1} step={1} value={form().wip} aria-label="Concurrent goals per repo"
                onInput={(e) => change((f) => ({ ...f, wip: e.currentTarget.value }))} class={cn("w-24 shrink-0 tabular-nums", TOUCH)} />
            </label>
            <Alert text={errorFor("wip")} section="wip" />
          </Section>
          <For each={TIERS}>{(t) => {
            const [tier, title, hint] = t;
            return (
              <Section name={tier} title={title} hint={hint} error={errorFor(tier)}>
                <div data-settings-tier={tier} class="flex min-w-0 flex-col gap-2">
                  <For each={form()[tier]} keyed={(e) => e.key}>{(e, i) => (
                    <div data-settings-entry={i()} class="min-w-0">
                      <Agent label={title.split(" ")[0] + " entry " + (i() + 1)} value={e()} onChange={(patch) => setEntry(tier, e().key, patch)} placeholder={e().agent === "claude" ? "e.g. opus" : "The agent's own default"}>
                        <button type="button" data-settings-remove aria-label={"Remove " + title.split(" ")[0] + " entry " + (i() + 1)} title="Remove" onClick={() => dropEntry(tier, e().key)} class="icon-btn shrink-0 max-lg:size-10"><X /></button>
                      </Agent>
                    </div>
                  )}</For>
                  <Show when={!form()[tier].length}><p class="text-[12.5px] text-ink-3">No entries: a goal of this tier would launch nothing.</p></Show>
                  <button type="button" data-settings-add={tier} class="ghost -ml-2 w-fit" onClick={() => addEntry(tier)}>+ Add entry</button>
                </div>
              </Section>
            );
          }}</For>
          <Decision />
        </ScrollArea>
        <div class="flex shrink-0 flex-col gap-2 px-5 pt-2 pb-5">
          <Alert text={warned() ? "Unsaved changes. Close once more to discard them." : errorFor("form")} section="form" />
          <div class="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <span data-settings-path class="mr-auto min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-3" title={view().path}>{view().path}</span>
            <Show when={saved()}><span data-settings-saved aria-live="polite" class="inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-[560] text-ink-2"><span class="dot green" />Saved</span></Show>
            <button type="button" class="btn-soft h-8! px-3.5! max-lg:h-10!" onClick={leave}>Close</button>
            <button type="submit" data-settings-save class="confirm ml-0!" disabled={busy() || !dirty()}>{busy() ? "Saving\u2026" : "Save"}</button>
          </div>
        </div>
      </Show>
    </form>
    </Modal>
  );
}

// Esc, the scrim, \u00d7 and Close leave at once when nothing changed; with unsaved changes the first one warns, the second discards.
// theme: the theme toggle, on a phone only (its top bar gives the toggle's place to Settings).
// onLead(): Configure with Lead.
export const SettingsSheet = (props) => <Show when={props.open}><Form onClose={props.onClose} onSaved={props.onSaved} onLead={props.onLead} theme={props.theme} /></Show>;
