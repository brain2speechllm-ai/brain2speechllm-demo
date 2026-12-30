// Timeline player: every panel shows one test sentence on the listener's clock (0 s = onset of the attempt).
// Top lane: the recorded neural activity and the attempted words (external word clock). Other lanes: the audio each
// system made a listener hear, with its loudness envelope; the Whisper-medium transcript of the system's output below.
const SYS = Object.fromEntries(SYSTEMS.map(s => [s.key, s]));
const CH = ["0.25", "0.5", "0.75", "1.0"];
const VB = 1000;                                           // SVG user units across the time axis
const PLAY = '<svg viewBox="0 0 12 12"><path d="M2 1 L11 6 L2 11 Z"/></svg>';
const STOP = '<svg viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';

const PANELS = [
  { mount: "panel-stream", chunk: "1.0",
    title: "Cascades and Brain2SpeechLLM",
    text: "The three cascades and Brain2SpeechLLM with local agreement and phonetic grounding at the chosen chunk size, against Brain2SpeechLLM with the adaptive release gate (k = 4).",
    lanes: c => [`cascade${c}`, `cascade_llm${c}`, `cascade_qwen${c}`, `ours_chunkg${c}`, "ours_n4"] },
  { mount: "panel-cascade",
    title: "Cascades at every chunk size",
    text: "Each cascade re-decodes the signal received so far once per chunk and commits a word once two consecutive decodes agree on it (local agreement); VITS voices the committed words in phrases of at least three words.",
    lanes: () => [{ g: "B2T→TTS" }, ...CH.map(c => `cascade${c}`), { g: "B2T+LLM→TTS (OPT-6.7B rescoring)" },
                  ...CH.map(c => `cascade_llm${c}`), { g: "B2T+Qwen3-30B→TTS (Qwen3-30B-A3B rescoring)" }, ...CH.map(c => `cascade_qwen${c}`)] },
  { mount: "panel-gate",
    title: "Release gate settings",
    text: "The adaptive release gate with a word required to stay unchanged over the last k = 2, 3 or 4 checks (one check every 160 ms).",
    lanes: () => ["ours_n2", "ours_n3", "ours_n4"] },
  { mount: "panel-la", chunk: "0.25",
    title: "Local agreement with and without phonetic grounding",
    text: "Brain2SpeechLLM with the cascades' rule (local agreement, LA) at the chosen chunk size, alone and with phonetic grounding (LA + PG), against the adaptive release gate.",
    lanes: c => [`ours_chunk${c}`, `ours_chunkg${c}`, "ours_n4"] },
  { mount: "panel-offline",
    title: "All offline models",
    text: "Every model decodes and speaks only once the whole attempt has been received. Brain2SpeechLLM is voiced by the whole-sentence Talker. The streaming release gate is shown for comparison.",
    lanes: () => ["off_b2sllm", "off_b2sllm_rs", "off_cascade", "off_cascade_llm", "off_cascade_qwen", "off_b2snet",
                  { g: "Streaming, for comparison" }, "ours_n4"] },
  { mount: "panel-backbone",
    title: "Thinker backbones",
    text: "The Thinker of Brain2SpeechLLM replaced by another model. In every row, the released words are voiced by the same stream-adapted Qwen3-Omni Talker.",
    names: { ours_n4: "Qwen3-Omni (ours)" },
    lanes: () => ["ours_n4", "bb_omni25", "bb_audio2", "bb_text"] },
];

let SENT = SENTENCES[0];
const audio = new Audio();
audio.preload = "auto";
let active = null;          // {panel, lane, queue}
let raf = 0;

function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

function tmaxOf(keys) {
  let t = SENT.neural_s;
  keys.forEach(k => { const c = CLIPS[k][SENT.u]; if (c) t = Math.max(t, c.dur); });
  return Math.ceil(t * 2) / 2;
}

function svgEl(h) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", `0 0 ${VB} ${h}`); s.setAttribute("preserveAspectRatio", "none"); s.style.height = h + "px";
  return s;
}
function ns(tag, attrs) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}

function attemptLane(T) {
  const lane = el("div", "lane attempt");
  lane.appendChild(el("div", "who", `<div><div class="name">Attempted speech</div><div class="meta">neural activity, attempted words</div></div>`));
  const tr = el("div", "track");
  const H = 52, s = svgEl(H), X = t => t / T * VB;
  const img = ns("image", { href: SENT.img, x: 0, y: 18, width: X(SENT.neural_s), height: 32, preserveAspectRatio: "none" });
  s.appendChild(img);
  s.appendChild(ns("rect", { class: "fade", x: X(SENT.neural_s), y: 17, width: 0, height: 34, fill: "#fff", opacity: 0.72 }));
  SENT.words.forEach(w => {
    s.appendChild(ns("path", { d: `M${X(w.s)} 15 V11 H${X(w.e)} V15`, fill: "none", stroke: "#1d1d1f", "stroke-width": 1,
                               "vector-effect": "non-scaling-stroke" }));
  });
  tr.appendChild(s);
  SENT.words.forEach(w => {
    const lb = el("span", "", esc(w.w));
    lb.style.cssText = `position:absolute;top:0;left:${w.s / T * 100}%;font-size:12px;line-height:1;white-space:nowrap`;
    tr.appendChild(lb);
  });
  lane.appendChild(tr);
  return lane;
}

function sysLane(key, T, panel, names) {
  const c = CLIPS[key][SENT.u];
  const lane = el("div", "lane");
  lane.dataset.key = key;
  const who = el("div", "who");
  const b = el("button", "pbtn", PLAY); b.title = "Play"; b.setAttribute("aria-label", "Play " + ((names || {})[key] || SYS[key].label));
  b.onclick = () => toggle(panel, lane, key);
  who.appendChild(b);
  who.appendChild(el("div", "", `<div class="name">${esc((names || {})[key] || SYS[key].label)}</div>` +
                                 `<div class="meta">first audio at ${c.first.toFixed(2)} s</div>`));
  lane.appendChild(who);
  const tr = el("div", "track");
  const H = 26, s = svgEl(H), X = t => t / T * VB, mid = H / 2;
  let d = "";
  c.env.forEach((v, k) => { if (v > 0.02) { const t = (k + 0.5) / ENV_HZ, a = Math.max(0.6, v * (H / 2 - 1)); d += `M${X(t).toFixed(1)} ${(mid - a).toFixed(1)}V${(mid + a).toFixed(1)}`; } });
  const id = "clip" + Math.random().toString(36).slice(2);
  const cp = ns("clipPath", { id }); const cr = ns("rect", { x: 0, y: 0, width: 0, height: H, class: "cliprect" }); cp.appendChild(cr);
  s.appendChild(cp);
  s.appendChild(ns("line", { x1: 0, x2: VB, y1: mid, y2: mid, stroke: "#e6e6eb", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }));
  s.appendChild(ns("path", { d, stroke: "#8e8e93", "stroke-width": 1.4, "vector-effect": "non-scaling-stroke" }));
  s.appendChild(ns("path", { d, stroke: "#0066cc", "stroke-width": 1.4, "vector-effect": "non-scaling-stroke", "clip-path": `url(#${id})` }));
  tr.appendChild(s);
  tr.appendChild(el("div", "said", c.text ? `Whisper: <b>${esc(c.text)}</b>` : "Whisper: (no words recognised)"));
  lane.appendChild(tr);
  return lane;
}

function axis(T) {
  const a = el("div", "axis");
  a.appendChild(el("div", "cap", "time from the onset of the attempt"));
  const tr = el("div", "track"); tr.style.position = "relative"; tr.style.height = "22px";
  const step = [1, 2, 5, 10, 20].find(v => T / v <= 12) || 20, s = svgEl(6);
  for (let t = 0; t <= T + 1e-9; t += step) {
    s.appendChild(ns("line", { x1: t / T * VB, x2: t / T * VB, y1: 0, y2: 5, stroke: "#6e6e73", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }));
    const lb = el("span", "", `${t} s`);
    lb.style.cssText = `position:absolute;top:7px;left:${t / T * 100}%;transform:translateX(-50%);font-size:12px;color:#6e6e73;white-space:nowrap`;
    tr.appendChild(lb);
  }
  tr.prepend(s); a.appendChild(tr);
  return a;
}

function renderPanel(p) {
  const root = document.getElementById(p.mount);
  if (active && active.panel === p) stop();
  root.innerHTML = "";
  const head = el("div", "panel-head");
  head.appendChild(el("div", "", `<h3>${esc(p.title)}</h3><p>${esc(p.text)}</p>`));
  const tools = el("div", "panel-tools");
  if (p.chunk) {
    tools.appendChild(el("span", "seg-lbl", "chunk"));
    const seg = el("div", "seg");
    CH.forEach(c => { const b = el("button", c === p.chunk ? "on" : "", c + " s"); b.onclick = () => { p.chunk = c; renderPanel(p); }; seg.appendChild(b); });
    tools.appendChild(seg);
  }
  const pa = el("button", "btn btn-secondary playall", "Play all in turn");
  pa.onclick = () => playAll(p);
  tools.appendChild(pa);
  head.appendChild(tools);
  root.appendChild(head);
  const lanes = p.lanes(p.chunk);
  const keys = lanes.filter(x => typeof x === "string");
  const T = tmaxOf(keys);
  const tl = el("div", "tl");
  tl.appendChild(attemptLane(T));
  lanes.forEach(x => tl.appendChild(typeof x === "string" ? sysLane(x, T, p, p.names) : el("div", "lane group", esc(x.g))));
  tl.appendChild(axis(T));
  const ph = el("div", "playhead"); tl.appendChild(ph);
  root.appendChild(tl);
  let last = -1e9;                                         // hide attempted-word labels that would overlap
  tl.querySelectorAll(".lane.attempt .track > span").forEach(lb => {
    if (lb.offsetLeft < last + 4) lb.style.visibility = "hidden"; else last = lb.offsetLeft + lb.offsetWidth;
  });
  p.T = T; p.tl = tl; p.ph = ph;
}

function setProgress(p, lane, t) {
  const tr = p.tl.querySelector(".lane.attempt .track");
  const left = tr.offsetLeft, w = tr.clientWidth;
  p.ph.style.display = "block";
  p.ph.style.left = (left + Math.min(t, p.T) / p.T * w) + "px";
  const x = Math.min(t, p.T) / p.T * VB;
  const fade = p.tl.querySelector(".fade");
  const nx = SENT.neural_s / p.T * VB;
  fade.setAttribute("x", Math.min(x, nx)); fade.setAttribute("width", Math.max(0, nx - x));
  const cr = lane.querySelector(".cliprect"); if (cr) cr.setAttribute("width", x);
}

function clearProgress(p) {
  if (!p.tl) return;
  p.ph.style.display = "none";
  const fade = p.tl.querySelector(".fade"); fade.setAttribute("width", 0);
  p.tl.querySelectorAll(".cliprect").forEach(r => r.setAttribute("width", 0));
  p.tl.querySelectorAll(".lane.playing").forEach(l => { l.classList.remove("playing"); l.querySelector(".pbtn").innerHTML = PLAY; });
}

function loop() {
  if (!active) return;
  setProgress(active.panel, active.lane, audio.currentTime);
  raf = requestAnimationFrame(loop);
}

function start(p, lane, key, queue) {
  stop();
  active = { panel: p, lane, queue: queue || [] };
  lane.classList.add("playing"); lane.querySelector(".pbtn").innerHTML = STOP;
  audio.src = CLIPS[key][SENT.u].src;
  audio.currentTime = 0;
  audio.play().catch(() => stop());
  raf = requestAnimationFrame(loop);
}

function stop() {
  cancelAnimationFrame(raf);
  audio.pause();
  if (active) clearProgress(active.panel);
  active = null;
}

function toggle(p, lane, key) {
  if (active && active.lane === lane) { stop(); return; }
  start(p, lane, key);
}

function playAll(p) {
  const lanes = [...p.tl.querySelectorAll(".lane[data-key]")];
  if (!lanes.length) return;
  const [first, ...rest] = lanes;
  start(p, first, first.dataset.key, rest);
}

audio.addEventListener("ended", () => {
  if (!active) return;
  const { panel, queue } = active;
  if (queue.length) {
    const [next, ...rest] = queue;
    setTimeout(() => start(panel, next, next.dataset.key, rest), 500);
    clearProgress(panel); active = null;
  } else stop();
});

function renderPicker() {
  const row = document.getElementById("sent-chips");
  row.innerHTML = "";
  SENTENCES.forEach((s, i) => {
    const b = el("button", "chip" + (s === SENT ? " on" : ""), `${i + 1}`);
    b.title = s.ref;
    b.onclick = () => { SENT = s; renderAll(); };
    row.appendChild(b);
  });
  const fig = { 549: "the sentence of Figures 2 and 3", 121: "the sentence of Figure 4" }[SENT.u];
  document.getElementById("sent-ref").innerHTML =
    `<b>${esc(SENT.ref)}</b><span>test sentence ${SENT.u}, attempt of ${SENT.dur.toFixed(2)} s, ` +
    (fig ? fig : "drawn at random") + "</span>";
}

function renderAll() { stop(); renderPicker(); PANELS.forEach(renderPanel); }
window.addEventListener("resize", () => { if (active) setProgress(active.panel, active.lane, audio.currentTime); });
renderAll();
