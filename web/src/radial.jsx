import { For, Show, createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { LED_COLOR } from "../../core/view.js";
import { Moon, Sun } from "./icons.jsx";
import { FocusRingIcon } from "./chat.jsx";
import { FAN, fanGeometry, hitCapsule } from "./radial-model.js";
import { cn } from "./ui.jsx";

export function RadialSwitcher(props) {
  const [size, setSize] = createSignal({ width: innerWidth, height: innerHeight });
  const [bottomClear, setBottomClear] = createSignal(FAN.bottomClear);
  const [target, setTarget] = createSignal(null);
  const caps = () => (props.items.length >= 2 ? props.items : []);
  const geo = createMemo(() => fanGeometry(size(), caps().length, { bottomClear: bottomClear() }));
  const measureClear = () => {
    const foot = document.querySelector("[data-composer-foot]") ?? document.querySelector("[data-dock]");
    const top = foot?.getBoundingClientRect().top ?? 0;
    setBottomClear(top > 0 ? Math.max(FAN.bottomClear, Math.ceil(innerHeight - top + 14)) : FAN.bottomClear);
  };
  let dock, start = null, swallow = false;
  createEffect(() => props.open, (isOpen) => { if (isOpen) measureClear(); });
  onSettled(() => {
    const fit = () => { setSize({ width: innerWidth, height: innerHeight }); if (props.open) measureClear(); };
    const key = (e) => { if (e.key === "Escape" && props.open) { e.preventDefault(); props.onOpen(false); } };
    addEventListener("resize", fit);
    addEventListener("keydown", key);
    return () => { removeEventListener("resize", fit); removeEventListener("keydown", key); };
  });
  const down = (e) => {
    swallow = false;
    if (e.button !== 0) return;
    dock.setPointerCapture?.(e.pointerId);
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, was: props.open, moved: false };
  };
  const move = (e) => {
    if (!start || e.pointerId !== start.id || !caps().length) return;
    if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < FAN.slop) return;
    if (!start.moved) { start.moved = true; props.onOpen(true); }
    const g = geo();
    setTarget(hitCapsule(g.points, e.clientX - g.pivot.x, e.clientY - g.pivot.y, g.step));
  };
  const up = (e) => {
    if (!start || e.pointerId !== start.id) return;
    const { moved, was } = start, hit = target();
    start = null;
    setTarget(null);
    if (!moved) return;
    swallow = true;
    if (hit != null && hit >= 0) return props.onPick(caps()[hit]);
    if (!was) props.onOpen(false);
  };
  const cancel = () => { start = null; setTarget(null); };
  const click = () => { if (swallow) { swallow = false; return; } props.onOpen(!props.open); };
  const dragging = () => target() != null;
  const focusOn = () => Boolean(props.showFocus && props.focus);
  return (
    <div data-radial data-open={props.open ? "" : undefined} data-drag={dragging() ? "" : undefined} class="rs">
      <Show when={props.open}><div data-radial-catch class="rs-catch" onPointerDown={() => props.onOpen(false)} /></Show>
      <button type="button" ref={(el) => (dock = el)} data-radial-dock data-focus-on={focusOn() ? "true" : undefined}
        aria-expanded={props.open ? "true" : "false"}
        aria-label={(caps().length ? "Switch workspace and controls" : "Quick controls") + (props.alert ? ", another workspace or Lead is blocked" : "")}
        title={caps().length ? "Workspaces & controls" : "Quick controls"}
        style={{ left: geo().pivot.x - 22 + "px", top: geo().pivot.y - 22 + "px" }} class="rs-dock"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} onClick={click}>
        <span class="rs-glyph" />
        <Show when={props.alert}><span data-radial-alert class="dot red rs-alert" /></Show>
      </button>
      <For each={caps()} keyed={(c) => c.key}>{(c, i) => {
        const p = () => geo().points[i()] ?? { x: 0, y: 0 };
        return (
          <button type="button" data-radial-cap={c().key} data-target={target() === i() ? "" : undefined} aria-current={c().current ? "true" : undefined}
            aria-label={"Switch to " + c().hint} title={c().hint} tabindex={props.open ? 0 : -1}
            style={{ left: geo().pivot.x + "px", top: geo().pivot.y + "px", "--x": p().x + "px", "--y": p().y + "px", "--i": i() }}
            class="rs-cap" onClick={() => props.onPick(c())}>
            <span class={cn("dot", LED_COLOR[c().tone])} />
            <span class="rs-name">{c().label}</span>
            <Show when={c().tag}><span data-radial-tag class="-ml-1 shrink-0">{c().tag}</span></Show>
          </button>
        );
      }}</For>
      <div data-radial-actions role="group" aria-label="Quick controls"
        style={{ top: geo().actions.top + "px", right: geo().actions.right + "px" }} class="rs-actions">
        <Show when={props.showFocus}>
          <button type="button" data-chat-focus-toggle aria-pressed={props.focus ? "true" : "false"}
            aria-label={props.focus ? "Focus on \u00b7 show all" : "Focus: hide background updates"}
            title={props.focus ? "Focus on \u00b7 show all" : "Focus: hide background updates"}
            tabindex={props.open ? 0 : -1}
            onClick={() => props.onToggleFocus?.()}
            class={cn("rs-act", props.focus && "rs-act-on")}>
            <FocusRingIcon active={props.focus} class="size-[15px] shrink-0" />
            <span>Focus</span>
            <Show when={props.focus && props.hiddenCount > 0}>
              <span data-focus-hidden class="font-mono text-[11px] leading-none font-[600] tabular-nums">{props.hiddenCount}</span>
            </Show>
          </button>
        </Show>
        <button type="button" data-radial-theme aria-label={props.dark ? "Light mode" : "Dark mode"} title={props.dark ? "Light mode" : "Dark mode"}
          tabindex={props.open ? 0 : -1} onClick={() => props.onToggleTheme?.()} class="rs-act">
          <Show when={props.dark} fallback={<Moon class="size-[15px] shrink-0" />}><Sun class="size-[15px] shrink-0" /></Show>
          <span>{props.dark ? "Light" : "Dark"}</span>
        </button>
      </div>
    </div>
  );
}
