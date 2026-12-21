import { createRoot } from "solid-js";
import { copyText } from "./data.js";
import { Check, Copy, X } from "./icons.jsx";
import { cn } from "./ui.jsx";

const FLASH_MS = 1500, timers = new WeakMap();
const LABEL = { "": "Copy", true: "Copied", failed: "Copy failed" };

function flash(btn, state) {
  clearTimeout(timers.get(btn));
  if (state) btn.dataset.copied = state;
  else delete btn.dataset.copied;
  btn.title = LABEL[state];
  if (state) timers.set(btn, setTimeout(() => flash(btn, ""), FLASH_MS));
}

export const CopyButton = (props) => (
  <button type="button" data-copy={props.what} title="Copy" aria-label={"Copy " + props.what} class={cn("copy-btn", props.class)}
    onClick={(ev) => {
      const btn = ev.currentTarget;
      copyText(props.text()).then(() => flash(btn, "true"), () => flash(btn, "failed"));
    }}>
    <Copy class="copy-idle" /><Check class="copy-ok" /><X class="copy-no" />
  </button>
);

export function addCopyButtons(root) {
  for (const pre of root.querySelectorAll("pre")) {
    const box = document.createElement("div");
    box.className = "code-box";
    pre.replaceWith(box);
    box.append(pre, createRoot(() => <CopyButton what="code" text={() => pre.textContent.replace(/\n$/, "")} />));
  }
}
