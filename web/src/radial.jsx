import { For, Show, createMemo, createSignal, onSettled } from "solid-js";
import { LED_COLOR } from "../../core/view.js";
import { FAN, fanGeometry, hitCapsule } from "./radial-model.js";
import { cn } from "./ui.jsx";

export function RadialSwitcher(props) {
  const [size, setSize] = createSignal({ width: innerWidth, height: innerHeight });
  const [target, setTarget] = createSignal(null);
  const geo = createMemo(() => fanGeometry(size(), props.items.length));
  let dock, start = null, swallow = false;
  onSettled(() => {
    const fit = () => setSize({ width: innerWidth, height: innerHeight });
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
    if (!start || e.pointerId !== start.id) return;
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
    if (hit != null && hit >= 0) return props.onPick(props.items[hit].repo);
    if (!was) props.onOpen(false);
  };
  const cancel = () => { start = null; setTarget(null); };
  const click = () => { if (swallow) { swallow = false; return; } props.onOpen(!props.open); };
  const dragging = () => target() != null;
  return (
    <div data-radial data-open={props.open ? "" : undefined} data-drag={dragging() ? "" : undefined} class="rs">
      <Show when={props.open}><div data-radial-catch class="rs-catch" onPointerDown={() => props.onOpen(false)} /></Show>
      <button type="button" ref={(el) => (dock = el)} data-radial-dock aria-expanded={props.open ? "true" : "false"}
        aria-label={"Switch workspace" + (props.alert ? ", another workspace is blocked" : "")} title="Switch workspace"
        style={{ left: geo().pivot.x - 22 + "px", top: geo().pivot.y - 22 + "px" }} class="rs-dock"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={cancel} onClick={click}>
        <span class="rs-glyph" />
        <Show when={props.alert}><span data-radial-alert class="dot red rs-alert" /></Show>
      </button>
      <For each={props.items} keyed={(c) => c.repo}>{(c, i) => {
        const p = () => geo().points[i()] ?? { x: 0, y: 0 };
        return (
          <button type="button" data-radial-cap={c().repo} data-target={target() === i() ? "" : undefined} aria-current={c().current ? "true" : undefined}
            aria-label={"Switch to " + c().label} title={c().label} tabindex={props.open ? 0 : -1}
            style={{ left: geo().pivot.x + "px", top: geo().pivot.y + "px", "--x": p().x + "px", "--y": p().y + "px", "--i": i() }}
            class="rs-cap" onClick={() => props.onPick(c().repo)}>
            <span class={cn("dot", LED_COLOR[c().tone])} />
            <span class="rs-name">{c().label}</span>
          </button>
        );
      }}</For>
    </div>
  );
}
