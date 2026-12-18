// The Settings sheet: which agent and model the Lead and the workers run, and the autonomous fleet's portfolio (auto.wip,
// L0, L1), read from and saved to the one config file through GET and POST /api/config. The server holds every rule
// (cli/config.js): the sheet sends what was typed and shows a refusal beside the section it names.
import { For, Show, createSignal, onSettled } from "solid-js";
import { X } from "./icons.jsx";
import { Input, Modal, ScrollArea, Select, cn } from "./ui.jsx";
import { api } from "./data.js";

// 16px on a touch screen, so iOS does not zoom the page into a field.
const TOUCH = "max-lg:text-base [@media(pointer:coarse)]:text-base";
const TIERS = [
  ["l0", "L0 \u00b7 Fast path", "One attempt per entry for a small, clear goal."],
  ["l1", "L1 \u00b7 Multi-model race", "Each entry races the same goal; the first that passes the kernel lands."],
];
let seq = 0;
const entry = ({ agent, model }) => ({ key: ++seq, agent, model: model ?? "" });
const formOf = (v) => ({
  lead: { agent: v.lead.agent ?? "", model: v.lead.model ?? "" },
  worker: { agent: v.worker.agent ?? "", model: v.worker.model ?? "" },
  wip: String(v.auto.wip), l0: v.auto.l0.map(entry), l1: v.auto.l1.map(entry),
});
// A wip that is not a whole number goes as typed, for the server to refuse by name.
const bodyOf = (f) => {
  const pick = ({ agent, model }) => ({ agent, model: model.trim() || null });
  return { lead: pick(f.lead), worker: pick(f.worker), auto: { wip: /^-?\d+$/.test(f.wip.trim()) ? Number(f.wip) : f.wip, l0: f.l0.map(pick), l1: f.l1.map(pick) } };
};
// Which section a refusal is about: "lead: …", "worker.agent …", "config <path>: auto.l1: …". The path prefix is the footer's.
const sectionOf = (msg) => msg.match(/\bauto\.(wip|l0|l1)\b/)?.[1] ?? msg.match(/^(lead|worker)\b/)?.[1] ?? "form";
const shown = (msg) => msg.replace(/^config .*?: (?=auto\.)/, "");
const launchName = ({ agent, model }) => agent + (model ? ":" + model : "");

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
      <h3 class="text-[13.5px] font-[620] text-ink">{props.title}</h3>
      <p class="text-[12.5px] leading-relaxed text-ink-3">{props.hint}</p>
    </div>
    {props.children}
    <Alert text={props.error} section={props.name} />
  </section>
);

function Form(props) {
  const [view, setView] = createSignal(null), [form, setForm] = createSignal(null), [loadError, setLoadError] = createSignal("");
  const [busy, setBusy] = createSignal(false), [error, setError] = createSignal(""), [saved, setSaved] = createSignal(false);
  const [dirty, setDirty] = createSignal(false), [warned, setWarned] = createSignal(false);
  const load = (v) => { setView(v); setForm(formOf(v)); setDirty(false); setWarned(false); };
  onSettled(() => { api("/api/config").then(load, (err) => setLoadError(err.message)); });
  const change = (fn) => { setForm((f) => fn(f)); setDirty(true); setWarned(false); setSaved(false); setError(""); };
  const setRole = (role, patch) => change((f) => ({ ...f, [role]: { ...f[role], ...patch } }));
  const setEntry = (tier, key, patch) => change((f) => ({ ...f, [tier]: f[tier].map((e) => (e.key === key ? { ...e, ...patch } : e)) }));
  const addEntry = (tier) => change((f) => ({ ...f, [tier]: [...f[tier], entry({ agent: "claude", model: "" })] }));
  const dropEntry = (tier, key) => change((f) => ({ ...f, [tier]: f[tier].filter((e) => e.key !== key) }));
  let box;
  // A refusal is shown where its section is, scrolled into sight.
  const reveal = () => requestAnimationFrame(() => box?.querySelector("[data-settings-error]")?.scrollIntoView({ block: "nearest" }));
  const leave = () => { if (dirty() && !warned()) setWarned(true); else props.onClose(); };
  const save = async () => {
    if (busy() || !form()) return;
    setBusy(true); setError("");
    try { load(await api("/api/config", bodyOf(form()))); setSaved(true); props.onSaved?.(); }
    catch (err) { setError(err.message); reveal(); }
    setBusy(false);
  };
  const errorFor = (section) => (error() && sectionOf(error()) === section ? shown(error()) : "");
  // An agent CLI that is not on PATH can still be picked (for a machine that will have it): its name says so.
  const agentOptions = (unset) => [...(unset ? [{ value: "", label: "Auto" }] : []),
    ...(view()?.agents ?? []).map((a) => ({ value: a, label: a + ((view()?.installed ?? []).includes(a) ? "" : " \u00b7 missing") }))];

  // Agent and model side by side at every width; an entry's remove button stays on their line.
  const Agent = (p) => (
    <div class="flex min-w-0 items-center gap-2">
      <div class="grid min-w-0 flex-1 grid-cols-[minmax(0,10.5rem)_minmax(0,1fr)] gap-2 max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Select label={p.label + " agent"} value={p.value.agent} options={agentOptions(p.unset)} onChange={(agent) => p.onChange({ agent })}
          class={cn("w-full min-w-0 justify-between", TOUCH)} />
        <Input aria-label={p.label + " model"} value={p.value.model} placeholder={p.placeholder} autocomplete="off" autocapitalize="off" spellcheck={false}
          onInput={(e) => p.onChange({ model: e.currentTarget.value })} class={cn("min-w-0 font-mono", TOUCH)} />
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

  return (
    <Modal open onClose={leave} label="Settings" overlay="bg-black/30"
      class="top-1/2 left-1/2 flex max-h-[min(760px,90dvh)] w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl bg-card shadow-[var(--shadow-pop)] animate-in fade-in-0 zoom-in-95 max-lg:top-[max(0.75rem,env(safe-area-inset-top))] max-lg:translate-y-0">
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
        <ScrollArea class="flex flex-col gap-6 px-5 pb-4">
          <Role role="lead" title="Lead" hint="The agent loomr lead starts. Auto takes the first agent CLI on PATH; a flag or an environment variable still wins." />
          <Role role="worker" title="Worker" hint="The agent a dispatch --launch starts, unless the dispatch names one." />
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

// Esc, the scrim, × and Close leave at once when nothing changed; with unsaved changes the first one warns, the second discards.
// theme: the theme toggle, on a phone only (its top bar gives the toggle's place to Settings).
export const SettingsSheet = (props) => <Show when={props.open}><Form onClose={props.onClose} onSaved={props.onSaved} theme={props.theme} /></Show>;
