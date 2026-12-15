const STUDIO_TOKEN = (document.querySelector('meta[name="studio-token"]') || {}).content || "";

const files = new Map();
const savedContent = new Map();
const closedTabs = new Set();
const boardsMap = new Map();
let activeBoard = null;
let currentProject = "default";
let availableTemplates = [];
let projectMeta = { top: null, pullups: [], board: "goboard" };
let active = null;
let lastRenderedDirty = false;
let busy = false;
let hasBitstream = false;
let socket = null;
let socketOpen = false;
let uartPaused = false;
let uartEntries = [];
let uartHex = false;
let uartTimestamps = false;
let uartAutoScroll = true;

let diagnostics = [];
let diagLines = [];
let diagWidgets = [];
let activeLineHandle = null;
let bracketMarks = [];
let searchMarks = [];
let searchMatches = [];
let searchIndex = -1;

let pinLookup = new Map();
let lastPinoutGroups = [];
let detectedTop = null;
let prevStats = null;
let lastStats = null;
let lastTiming = null;
let floorplanData = null;
let schematicData = null;
let activeHwView = "board";

let logQueue = [];
let logFlushScheduled = false;
let logLineCount = 0;

let opStartTs = null;
let opTimerId = null;

let waveData = null;
let waveSelected = [];
let waveViewStart = 0;
let waveViewEnd = 1;
let waveCursorA = null;
let waveCursorB = null;
let waveRadix = "hex";
let waveSnap = true;
let waveDrag = null;
let minimapDrag = null;
let simPlaying = false;
let simRafId = null;
let simLastFrameTs = null;

const THEME_IDS = ["dark", "light", "neon", "rainbow", "pink2"];
const THEME_KEY = "nandland-studio-theme";
const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
const BAUD_KEY = "nandland-studio-baud";
const ZOOM_KEY = "nandland-studio-zoom";
const PROJECT_KEY = "nandland-studio-project";
let currentZoom = 100;
const LAYOUT_KEY = "nandland-studio-layout";
const SIM_STOP_KEY = "nandland-studio-sim-stop";

const DEFAULT_LIMITS = { lut4_max: 1280, dff_max: 1280, bram_max: 16, io_max: 72, fmax_target_mhz: 25 };
const HELP = {
  LUT4: {
    text: "A Look-Up Table (LUT) is the basic building block of an FPGA. A 4-input LUT can build any logic gate, mux, or math function from up to 4 inputs. This bar shows how many of your chip's LUTs your design uses.",
    url: "https://nandland.com/lesson-4-what-is-a-look-up-table-lut/",
    label: "Nandland: What is a Look-Up Table (LUT)?",
  },
  "Flip-Flops": {
    text: "A flip-flop remembers one bit of data on every rising clock edge. They're how you build counters, registers, and state machines. Each iCE40 logic cell pairs one flip-flop with one LUT.",
    url: "https://nandland.com/lesson-5-what-is-a-flip-flop/",
    label: "Nandland: What is a Flip-Flop?",
  },
  BRAM: {
    text: "Block RAM (BRAM) is dedicated memory built into the FPGA. Use it for FIFOs, buffers, and lookup tables so you don't burn all your flip-flops. Each block holds 4 Kbits.",
    url: "https://nandland.com/lesson-15-what-is-a-block-ram-bram/",
    label: "Nandland: What is Block RAM (BRAM)?",
  },
  IO: {
    text: "I/O pins connect the signals in your code to the physical pins on the chip — LEDs, switches, UART, VGA, and headers.",
    url: "https://nandland.com/project-1-your-first-go-board-project/",
    label: "Nandland: Mapping Pins & I/O on the Go Board",
  },
  "Timing Closure": {
    text: "Fmax is the fastest clock your design can safely run at before signals stop arriving on time between flip-flops. If Fmax is higher than your board's clock (positive slack), your design passes timing.",
    url: "https://nandland.com/lesson-11-what-is-propagation-delay/",
    label: "Nandland: What is Propagation Delay & Timing?",
  },
  "Hardware Views": {
    title: "Hardware Views",
    items: [
      {
        name: "Board PCB",
        text: "A picture of the physical circuit board. Highlights which LEDs, switches, and connectors your code uses, and lights them up during simulation.",
      },
      {
        name: "Package",
        text: "A close-up of the FPGA chip itself showing every numbered metal pin around its edges and which signal is wired to each pin.",
      },
      {
        name: "Floorplan",
        text: "A map of the silicon grid inside the chip. After a build, it shows where your logic blocks were placed and how signals route between them.",
      },
      {
        name: "Schematic",
        text: "A circuit diagram generated from your code showing the actual logic gates, adders, muxes, and flip-flops the tools built.",
      },
    ],
  },
  Workflow: {
    title: "Simulate · Build · Program",
    items: [
      {
        name: "Simulate",
        text: "Runs your testbench in software (no board needed) so you can inspect waveforms and watch the virtual board respond.",
        url: "https://nandland.com/project-6-how-to-simulate-your-fpga-designs/",
        label: "How to simulate on Nandland ↗",
      },
      {
        name: "Build",
        text: "Synthesizes your code into LUTs, flip-flops, routing, and timing without needing a board plugged in. Updates Schematic and Floorplan.",
        url: "https://nandland.com/lesson-6-synthesizable-vs-non-synthesizable-code/",
        label: "Synthesizable vs. non-synthesizable code ↗",
      },
      {
        name: "Program",
        text: "Builds your latest code and writes the bitstream to your board's SPI flash so it runs on real hardware immediately.",
        url: "https://nandland.com/project-1-your-first-go-board-project/",
        label: "Your first Go Board project ↗",
      },
    ],
  },
};

const STAGE_PROGRESS = {
  analyze: 15,
  synth: 40,
  pnr: 70,
  timing: 85,
  pack: 96,
  flash: 100,
  sim: 60,
};

const SVG_NS = "http://www.w3.org/2000/svg";
const ICO_EDIT = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M11.2 2.3l2.5 2.5L5.4 13H3v-2.4l8.2-8.3z"/></svg>';
const ICO_TRASH = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>';
const ICO_X = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
const ICO_PLAY = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3.5l8 4.5-8 4.5V3.5z"/></svg>';
const ICO_PAUSE = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5v9M11 3.5v9"/></svg>';

const editor = CodeMirror.fromTextArea(document.getElementById("code"), {
  lineNumbers: true,
  gutters: ["CodeMirror-linenumbers", "diag-gutter"],
  theme: "material-darker",
  mode: "verilog",
  indentUnit: 4,
  tabSize: 4,
  extraKeys: {
    "Ctrl-S": () => saveActive(),
    "Cmd-S": () => saveActive(),
    "Ctrl-Enter": () => build(false),
    "Cmd-Enter": () => build(false),
    "Ctrl-F": () => openFindBar(false),
    "Cmd-F": () => openFindBar(false),
    "Ctrl-H": () => openFindBar(true),
    "Cmd-H": () => openFindBar(true),
    Esc: () => {
      if (!document.getElementById("find-bar").hidden) closeFindBar();
    },
  },
});

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function storeGet(key, fallback = null) {
  try {
    let val = localStorage.getItem(key);
    if (val === null && key.startsWith("nandland-studio-")) {
      val = localStorage.getItem(key.replace("nandland-studio-", "goboard-studio-"));
    }
    return val === null ? fallback : val;
  } catch (_err) {
    return fallback;
  }
}

function storeSet(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch (_err) {
    /* ignore private-mode storage restrictions */
  }
}

function currentLimits() {
  return (activeBoard && activeBoard.limits) || DEFAULT_LIMITS;
}

let toastTimer = null;
function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

async function apiPost(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Studio-Token": STUDIO_TOKEN,
    },
    body: JSON.stringify(payload),
  });
  let body = {};
  try {
    body = await response.json();
  } catch (_err) {
    body = { detail: response.statusText };
  }
  if (!response.ok && body.ok === undefined) {
    body.ok = false;
    body.status = response.status;
  }
  return body;
}

function post(body) {
  return apiPost("/api/project/files", { project: currentProject, ...body });
}

/* ---------- Themed in-app modal dialogs ---------- */

let modalResolve = null;

function closeModal(value) {
  const backdrop = document.getElementById("modal-backdrop");
  backdrop.hidden = true;
  const resolve = modalResolve;
  modalResolve = null;
  if (resolve) resolve(value);
}

function openModalBase({ title, message, showInput = false, defaultValue = "", placeholder = "", confirmText = "OK", danger = false, extPills = null, choices = null, validate = null }) {
  return new Promise((resolve) => {
    if (modalResolve) closeModal(null);
    modalResolve = resolve;

    const backdrop = document.getElementById("modal-backdrop");
    const titleEl = document.getElementById("modal-title");
    const msgEl = document.getElementById("modal-message");
    const inputEl = document.getElementById("modal-input");
    const errEl = document.getElementById("modal-error");
    const pillsEl = document.getElementById("modal-ext-pills");
    const choicesEl = document.getElementById("modal-choices");
    const footEl = document.getElementById("modal-foot");
    const okBtn = document.getElementById("modal-confirm");

    titleEl.textContent = title;
    msgEl.textContent = message || "";
    msgEl.hidden = !message;
    errEl.hidden = true;
    errEl.textContent = "";

    pillsEl.innerHTML = "";
    pillsEl.hidden = !extPills;
    if (extPills && extPills.length) {
      for (const ext of extPills) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "modal-pill" + (defaultValue.endsWith(ext.ext) ? " on" : "");
        pill.textContent = ext.label;
        pill.onclick = () => {
          for (const p of pillsEl.children) p.classList.remove("on");
          pill.classList.add("on");
          const stem = inputEl.value.replace(/\.(?:v|sv|vhd|vhdl|pcf)$/i, "") || "design";
          inputEl.value = stem + ext.ext;
          inputEl.focus();
        };
        pillsEl.appendChild(pill);
      }
    }

    inputEl.hidden = !showInput;
    inputEl.value = defaultValue;
    inputEl.placeholder = placeholder;

    choicesEl.innerHTML = "";
    choicesEl.hidden = !choices;
    if (choices && choices.length) {
      for (const ch of choices) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "modal-choice";
        btn.innerHTML = `<strong>${escapeHtml(ch.label)}</strong><span>${escapeHtml(ch.desc || "")}</span>`;
        btn.onclick = () => closeModal(ch.id);
        choicesEl.appendChild(btn);
      }
    }

    footEl.hidden = Boolean(choices);
    okBtn.textContent = confirmText;
    okBtn.className = danger ? "danger" : "primary";

    const submit = () => {
      if (showInput) {
        const val = inputEl.value.trim();
        const err = validate ? validate(val) : !val ? "Value cannot be empty." : null;
        if (err) {
          errEl.textContent = err;
          errEl.hidden = false;
          inputEl.focus();
          return;
        }
        closeModal(val);
      } else {
        closeModal(true);
      }
    };

    okBtn.onclick = submit;
    inputEl.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    };
    inputEl.oninput = () => {
      errEl.hidden = true;
    };

    backdrop.hidden = false;
    if (showInput) {
      inputEl.focus();
      const dot = inputEl.value.lastIndexOf(".");
      inputEl.setSelectionRange(0, dot > 0 ? dot : inputEl.value.length);
    } else if (choices && choicesEl.firstChild) {
      choicesEl.firstChild.focus();
    } else {
      okBtn.focus();
    }
  });
}

function openPromptModal(opts) {
  return openModalBase({ ...opts, showInput: true });
}

function openConfirmModal(opts) {
  return openModalBase({ ...opts, showInput: false }).then(Boolean);
}

function openChoiceModal(opts) {
  return openModalBase({ ...opts, showInput: false });
}

/* ---------- Settings: theme, font, baud, sim stop ---------- */

function normalizeTheme(id) {
  const theme = String(id || "dark").toLowerCase();
  return THEME_IDS.includes(theme) ? theme : "dark";
}

function applyTheme(id) {
  const theme = normalizeTheme(id);
  document.documentElement.dataset.theme = theme;
  const select = document.getElementById("opt-theme");
  if (select && select.value !== theme) select.value = theme;
  storeSet(THEME_KEY, theme);
  drawWaveform();
  drawFloorplan();
  renderSchematicSvg();
}

function applyZoom(percent, announce = false) {
  const clamped = Math.max(70, Math.min(150, Math.round((Number(percent) || 100) / 10) * 10));
  currentZoom = clamped;
  document.documentElement.style.setProperty("--ui-scale", String(clamped / 100));
  const label = document.getElementById("btn-zoom-reset");
  if (label) label.textContent = `${clamped}%`;
  const outBtn = document.getElementById("btn-zoom-out");
  const inBtn = document.getElementById("btn-zoom-in");
  if (outBtn) outBtn.disabled = clamped <= 70;
  if (inBtn) inBtn.disabled = clamped >= 150;
  storeSet(ZOOM_KEY, clamped);
  editor.refresh();
  drawWaveform();
  drawFloorplan();
  if (announce) showToast(`Zoom ${clamped}%`);
}

function stepZoom(delta) {
  applyZoom(currentZoom + delta, true);
}

function normalizeBaud(value) {
  const baud = Number(value);
  return BAUD_RATES.includes(baud) ? baud : 115200;
}

function savedBaud() {
  return normalizeBaud(storeGet(BAUD_KEY, "115200"));
}

function applyBaud(value) {
  const baud = normalizeBaud(value);
  const select = document.getElementById("opt-baud");
  if (select && select.value !== String(baud)) select.value = String(baud);
  storeSet(BAUD_KEY, baud);
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "baud", baud }));
  }
}

function savedSimStop() {
  return Math.max(100, Number(storeGet(SIM_STOP_KEY, "2000")) || 2000);
}

/* ---------- Multi-FPGA board profile rendering & picker modal ---------- */

function renderBoardThumbnailSvg(board) {
  if (board.board_svg === "goboard") {
    return `<svg viewBox="0 0 320 180" role="img" aria-label="${escapeHtml(board.name)} illustration">
      <defs>
        <linearGradient id="th-gb-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#6b3fb0"/>
          <stop offset="100%" stop-color="#371964"/>
        </linearGradient>
      </defs>
      <rect x="44" y="14" width="224" height="152" rx="8" fill="url(#th-gb-pcb)" stroke="#8b62cc" stroke-width="1.2"/>
      <circle cx="54" cy="24" r="4" fill="#e5bf52"/><circle cx="54" cy="24" r="2" fill="#171124"/>
      <circle cx="258" cy="24" r="4" fill="#e5bf52"/><circle cx="258" cy="24" r="2" fill="#171124"/>
      <circle cx="54" cy="156" r="4" fill="#e5bf52"/><circle cx="54" cy="156" r="2" fill="#171124"/>
      <circle cx="258" cy="156" r="4" fill="#e5bf52"/><circle cx="258" cy="156" r="2" fill="#171124"/>
      <!-- VGA -->
      <rect x="8" y="30" width="40" height="64" rx="3" fill="#191c24" stroke="#525a6c"/>
      <rect x="16" y="36" width="28" height="48" rx="2" fill="#2355ab"/>
      <!-- Micro-USB -->
      <rect x="30" y="130" width="28" height="18" rx="2.5" fill="#c7cedb" stroke="#646d80"/>
      <!-- FPGA & FT2232H -->
      <rect x="68" y="30" width="52" height="52" rx="3" fill="#191c24" stroke="#5b6478"/>
      <text x="94" y="59" text-anchor="middle" fill="#cbd3e3" font-size="7.5" font-weight="700" font-family="monospace">iCE40</text>
      <rect x="78" y="88" width="32" height="11" rx="2" fill="#cfd5e0"/>
      <rect x="70" y="114" width="28" height="28" rx="2" fill="#191c24" stroke="#4f5769"/>
      <!-- Dual 7-Segment -->
      <rect x="160" y="22" width="38" height="48" rx="3" fill="#12141b" stroke="#4f5769"/>
      <rect x="204" y="22" width="38" height="48" rx="3" fill="#12141b" stroke="#4f5769"/>
      <path d="M172 30 h14 M172 46 h14 M172 62 h14 M186 32 v12 M186 48 v12 M172 32 v12 M172 48 v12" stroke="#ff4a5a" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>
      <path d="M216 30 h14 M216 46 h14 M216 62 h14 M230 32 v12 M230 48 v12" stroke="#ff4a5a" stroke-width="2.2" stroke-linecap="round" opacity="0.85"/>
      <!-- 4 LEDs row -->
      <circle cx="168" cy="84" r="3.4" fill="#3ecf8e"/><circle cx="189" cy="84" r="3.4" fill="#3ecf8e"/>
      <circle cx="211" cy="84" r="3.4" fill="#3ecf8e"/><circle cx="232" cy="84" r="3.4" fill="#3ecf8e"/>
      <!-- 4 Switches 2x2 -->
      <rect x="168" y="98" width="20" height="20" rx="3" fill="#c6ccd8"/><circle cx="178" cy="108" r="6" fill="#1d2028"/>
      <rect x="212" y="98" width="20" height="20" rx="3" fill="#c6ccd8"/><circle cx="222" cy="108" r="6" fill="#1d2028"/>
      <rect x="168" y="128" width="20" height="20" rx="3" fill="#c6ccd8"/><circle cx="178" cy="138" r="6" fill="#1d2028"/>
      <rect x="212" y="128" width="20" height="20" rx="3" fill="#c6ccd8"/><circle cx="222" cy="138" r="6" fill="#1d2028"/>
      <!-- PMOD -->
      <rect x="266" y="76" width="44" height="28" rx="3" fill="#181a22" stroke="#525a6c"/>
      <g fill="#e5bf52">
        <circle cx="274" cy="85" r="2"/><circle cx="282" cy="85" r="2"/><circle cx="290" cy="85" r="2"/><circle cx="298" cy="85" r="2"/>
        <circle cx="274" cy="95" r="2"/><circle cx="282" cy="95" r="2"/><circle cx="290" cy="95" r="2"/><circle cx="298" cy="95" r="2"/>
      </g>
    </svg>`;
  }
  if (board.board_svg === "icestick") {
    return `<svg viewBox="0 0 320 180" role="img" aria-label="${escapeHtml(board.name)} illustration">
      <defs>
        <linearGradient id="th-is-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#196b62"/>
          <stop offset="100%" stop-color="#0d3b36"/>
        </linearGradient>
      </defs>
      <!-- USB-A Plug -->
      <rect x="10" y="64" width="48" height="52" rx="3" fill="#c8cfdc" stroke="#6c7486" stroke-width="1.2"/>
      <rect x="18" y="74" width="12" height="10" rx="1" fill="#464d5c"/>
      <rect x="18" y="96" width="12" height="10" rx="1" fill="#464d5c"/>
      <!-- Narrow USB-stick PCB -->
      <rect x="56" y="42" width="228" height="96" rx="7" fill="url(#th-is-pcb)" stroke="#2f9e92" stroke-width="1.2"/>
      <!-- J1 & J3 Headers -->
      <g fill="#e5bf52">
        <circle cx="118" cy="52" r="2.4"/><circle cx="130" cy="52" r="2.4"/><circle cx="142" cy="52" r="2.4"/><circle cx="154" cy="52" r="2.4"/><circle cx="166" cy="52" r="2.4"/><circle cx="178" cy="52" r="2.4"/><circle cx="190" cy="52" r="2.4"/><circle cx="202" cy="52" r="2.4"/>
        <circle cx="118" cy="128" r="2.4"/><circle cx="130" cy="128" r="2.4"/><circle cx="142" cy="128" r="2.4"/><circle cx="154" cy="128" r="2.4"/><circle cx="166" cy="128" r="2.4"/><circle cx="178" cy="128" r="2.4"/><circle cx="190" cy="128" r="2.4"/><circle cx="202" cy="128" r="2.4"/>
      </g>
      <!-- FT2232HL -->
      <rect x="72" y="72" width="32" height="36" rx="2.5" fill="#181b23" stroke="#515a6c"/>
      <!-- iCE40HX1K TQ144 -->
      <rect x="132" y="64" width="52" height="52" rx="3" fill="#181b23" stroke="#5b6478"/>
      <text x="158" y="92" text-anchor="middle" fill="#cbd3e3" font-size="7.5" font-weight="700" font-family="monospace">TQ144</text>
      <!-- 5-LED Compass Cross (4 red + 1 green center) -->
      <circle cx="236" cy="70" r="4" fill="#ff4d5a"/>
      <circle cx="252" cy="86" r="4" fill="#ff4d5a"/>
      <circle cx="236" cy="102" r="4" fill="#ff4d5a"/>
      <circle cx="220" cy="86" r="4" fill="#ff4d5a"/>
      <circle cx="236" cy="86" r="4.2" fill="#3ecf8e"/>
      <!-- IrDA -->
      <rect x="218" y="114" width="24" height="10" rx="2" fill="#2a1626" stroke="#7d4a6e"/>
      <!-- PMOD -->
      <rect x="282" y="68" width="28" height="44" rx="2.5" fill="#181a22" stroke="#525a6c"/>
      <g fill="#e5bf52">
        <circle cx="290" cy="76" r="2"/><circle cx="300" cy="76" r="2"/>
        <circle cx="290" cy="86" r="2"/><circle cx="300" cy="86" r="2"/>
        <circle cx="290" cy="96" r="2"/><circle cx="300" cy="96" r="2"/>
        <circle cx="290" cy="106" r="2"/><circle cx="300" cy="106" r="2"/>
      </g>
    </svg>`;
  }
  if (board.board_svg === "icebreaker") {
    return `<svg viewBox="0 0 320 180" role="img" aria-label="${escapeHtml(board.name)} illustration">
      <defs>
        <linearGradient id="th-ib-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#222630"/>
          <stop offset="100%" stop-color="#111319"/>
        </linearGradient>
      </defs>
      <!-- Main iCEBreaker PCB -->
      <rect x="34" y="14" width="248" height="106" rx="8" fill="url(#th-ib-pcb)" stroke="#d4aa3c" stroke-width="1.2"/>
      <!-- Snap-off PMOD2 tab -->
      <rect x="78" y="124" width="160" height="44" rx="6" fill="url(#th-ib-pcb)" stroke="#7a6835" stroke-width="1" stroke-dasharray="4 2"/>
      <!-- USB-C -->
      <rect x="16" y="52" width="26" height="30" rx="5" fill="#c8cfdc" stroke="#626a7c"/>
      <!-- FT2232H + UP5K QFN48 -->
      <rect x="56" y="48" width="34" height="34" rx="3" fill="#151820" stroke="#4f5769"/>
      <rect x="134" y="42" width="46" height="46" rx="3" fill="#151820" stroke="#d4aa3c" stroke-width="1"/>
      <text x="157" y="68" text-anchor="middle" fill="#e6ecf8" font-size="7.5" font-weight="700" font-family="monospace">UP5K</text>
      <!-- Onboard LEDs & Button -->
      <circle cx="104" cy="30" r="3.6" fill="#ff4d5a"/><circle cx="118" cy="30" r="3.6" fill="#3ecf8e"/>
      <rect x="196" y="24" width="16" height="16" rx="3" fill="#c6ccd8"/><circle cx="204" cy="32" r="4.5" fill="#1d2028"/>
      <!-- PMOD1A & PMOD1B -->
      <rect x="256" y="24" width="36" height="36" rx="2.5" fill="#181a22" stroke="#5b6478"/>
      <rect x="256" y="72" width="36" height="36" rx="2.5" fill="#181a22" stroke="#5b6478"/>
      <!-- Snap-off 5-LED diamond + 3 buttons -->
      <circle cx="122" cy="136" r="3" fill="#ff4d5a"/><circle cx="134" cy="146" r="3" fill="#ff4d5a"/>
      <circle cx="122" cy="156" r="3" fill="#ff4d5a"/><circle cx="110" cy="146" r="3" fill="#ff4d5a"/>
      <circle cx="122" cy="146" r="3.2" fill="#3ecf8e"/>
      <rect x="164" y="138" width="14" height="14" rx="2.5" fill="#c6ccd8"/><circle cx="171" cy="145" r="4" fill="#1d2028"/>
      <rect x="184" y="138" width="14" height="14" rx="2.5" fill="#c6ccd8"/><circle cx="191" cy="145" r="4" fill="#1d2028"/>
      <rect x="204" y="138" width="14" height="14" rx="2.5" fill="#c6ccd8"/><circle cx="211" cy="145" r="4" fill="#1d2028"/>
    </svg>`;
  }
  if (board.board_svg === "upduino3") {
    return `<svg viewBox="0 0 320 180" role="img" aria-label="${escapeHtml(board.name)} illustration">
      <defs>
        <linearGradient id="th-up-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#20242e"/>
          <stop offset="100%" stop-color="#0f1117"/>
        </linearGradient>
      </defs>
      <!-- Narrow DIP breadboard PCB -->
      <rect x="34" y="42" width="252" height="96" rx="7" fill="url(#th-up-pcb)" stroke="#4c556b" stroke-width="1.3"/>
      <!-- Micro-USB -->
      <rect x="18" y="74" width="24" height="32" rx="3" fill="#c8cfdc" stroke="#626a7c"/>
      <!-- Top & Bottom DIP gold header rows -->
      <g fill="#e5bf52">
        <circle cx="64" cy="52" r="2.8"/><circle cx="80" cy="52" r="2.8"/><circle cx="96" cy="52" r="2.8"/><circle cx="112" cy="52" r="2.8"/><circle cx="128" cy="52" r="2.8"/><circle cx="144" cy="52" r="2.8"/><circle cx="160" cy="52" r="2.8"/><circle cx="176" cy="52" r="2.8"/><circle cx="192" cy="52" r="2.8"/><circle cx="208" cy="52" r="2.8"/><circle cx="224" cy="52" r="2.8"/><circle cx="240" cy="52" r="2.8"/><circle cx="256" cy="52" r="2.8"/>
        <circle cx="64" cy="128" r="2.8"/><circle cx="80" cy="128" r="2.8"/><circle cx="96" cy="128" r="2.8"/><circle cx="112" cy="128" r="2.8"/><circle cx="128" cy="128" r="2.8"/><circle cx="144" cy="128" r="2.8"/><circle cx="160" cy="128" r="2.8"/><circle cx="176" cy="128" r="2.8"/><circle cx="192" cy="128" r="2.8"/><circle cx="208" cy="128" r="2.8"/><circle cx="224" cy="128" r="2.8"/><circle cx="240" cy="128" r="2.8"/><circle cx="256" cy="128" r="2.8"/>
      </g>
      <!-- FT232H -->
      <rect x="64" y="74" width="32" height="32" rx="2.5" fill="#14171f" stroke="#4f5769"/>
      <!-- UP5K SG48 -->
      <rect x="136" y="66" width="48" height="48" rx="3" fill="#14171f" stroke="#7aa2f7" stroke-width="1"/>
      <text x="160" y="93" text-anchor="middle" fill="#dce3f2" font-size="7.5" font-weight="700" font-family="monospace">UP5K</text>
      <!-- Bright RGB LED -->
      <rect x="228" y="76" width="24" height="28" rx="4" fill="#d8dde8" stroke="#858da0"/>
      <circle cx="240" cy="83" r="3" fill="#ff4d5a"/>
      <circle cx="240" cy="90" r="3" fill="#3ecf8e"/>
      <circle cx="240" cy="97" r="3" fill="#5aa8ff"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 320 180" role="img" aria-label="${escapeHtml(board.name)} illustration">
    <rect x="44" y="22" width="232" height="136" rx="10" fill="#1b3a4b" stroke="#3d7b99" stroke-width="1.2"/>
    <rect x="128" y="58" width="64" height="64" rx="4" fill="#181b23" stroke="#5b6478"/>
    <text x="160" y="93" text-anchor="middle" fill="#cbd3e3" font-size="9" font-weight="700" font-family="monospace">${escapeHtml(board.device.toUpperCase())}</text>
  </svg>`;
}

function renderBoardSelector() {
  if (!activeBoard) return;
  document.getElementById("board-picker-name").textContent = activeBoard.short_name;
  document.getElementById("board-picker-part").textContent = activeBoard.part_number;
}

const BOARD_INFO_FALLBACK = {
  goboard: {
    description: "Everything you need to learn Verilog or VHDL on one board — no breadboard or extra parts required.",
    features: [
      "4 LEDs, 4 pushbuttons, and two 7-segment displays",
      "512-color VGA port and a 12-pin PMOD header",
      "25 MHz clock, Micro-USB flasher, and built-in UART",
    ],
    purchase_url: "https://nandland.com/the-go-board/",
    purchase_label: "Buy Go Board on Nandland",
  },
  icestick: {
    description: "Lattice's plug-in USB evaluation board. Includes a hardware PLL and breaks out 16 extra I/O pins.",
    features: [
      "5 LEDs in a compass cross (4 red, 1 green) plus IrDA",
      "12 MHz clock with hardware PLL (SB_PLL40)",
      "12-pin PMOD and 16 through-hole 3.3V pins (J1 and J3)",
    ],
  },
};

function openBoardModal() {
  if (busy) return;
  const grid = document.getElementById("board-modal-grid");
  grid.innerHTML = "";
  for (const board of boardsMap.values()) {
    const isActive = activeBoard && activeBoard.id === board.id;
    const fb = BOARD_INFO_FALLBACK[board.id] || {};
    const desc = board.description || fb.description || "";
    const featureList = (board.features && board.features.length) ? board.features : (fb.features || []);
    const buyUrl = board.purchase_url || fb.purchase_url || "";
    const buyLabel = board.purchase_label || fb.purchase_label || "Buy board";
    const specRows = (board.specs || [])
      .filter((row) => row.label !== "Board")
      .map((row) => `<dt>${escapeHtml(row.label)}</dt><dd>${escapeHtml(row.value)}</dd>`)
      .join("");
    const cardEl = document.createElement("div");
    cardEl.setAttribute("role", "button");
    cardEl.tabIndex = 0;
    cardEl.className = isActive ? "board-card active" : "board-card";
    const features = featureList
      .map((f) => `<li>${escapeHtml(f)}</li>`)
      .join("");
    const badgeHtml = board.badge ? `<span class="board-role-pill">${escapeHtml(board.badge)}</span>` : "";
    const buyHtml = buyUrl
      ? `<a class="board-buy-link" href="${escapeHtml(buyUrl)}" target="_blank" rel="noopener noreferrer">
           <span>${escapeHtml(buyLabel)}</span>
           <svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3L6 10M11 9.5v3.5H3V5h3.5"/></svg>
         </a>`
      : "";
    cardEl.innerHTML = `
      <div class="board-card-thumb">${renderBoardThumbnailSvg(board)}</div>
      <div class="board-card-body">
        <div class="board-card-head">
          <strong>${escapeHtml(board.name)}</strong>
          ${isActive ? '<span class="board-active-pill">Active</span>' : badgeHtml}
        </div>
        <div class="board-card-badges">
          <span class="board-spec-pill">${escapeHtml(board.part_number)}</span>
          <span class="board-spec-pill">${board.clock_mhz} MHz</span>
          <span class="board-spec-pill">${board.limits.lut4_max.toLocaleString()} LUT4</span>
        </div>
        ${desc ? `<p class="board-card-desc">${escapeHtml(desc)}</p>` : ""}
        ${features ? `<ul class="board-card-features">${features}</ul>` : ""}
        ${buyHtml}
        ${specRows ? `<details class="board-specs-toggle"><summary>Hardware specs</summary><dl class="board-card-specs">${specRows}</dl></details>` : ""}
      </div>
    `;
    const details = cardEl.querySelector(".board-specs-toggle");
    if (details) {
      details.addEventListener("click", (e) => e.stopPropagation());
    }
    const buyLink = cardEl.querySelector(".board-buy-link");
    if (buyLink) {
      buyLink.addEventListener("click", (e) => e.stopPropagation());
    }
    cardEl.onclick = () => selectBoard(board.id);
    cardEl.onkeydown = (e) => {
      if ((e.key === "Enter" || e.key === " ") && !e.target.closest(".board-specs-toggle, .board-buy-link")) {
        e.preventDefault();
        selectBoard(board.id);
      }
    };
    grid.appendChild(cardEl);
  }
  document.getElementById("board-modal-backdrop").hidden = false;
}

function closeBoardModal() {
  document.getElementById("board-modal-backdrop").hidden = true;
}

async function selectBoard(boardId) {
  const next = boardsMap.get(boardId);
  closeBoardModal();
  if (!next || (activeBoard && activeBoard.id === next.id)) return;
  projectMeta.board = next.id;
  applyBoardProfile(next);
  resetAllHwZoom();
  await post({ action: "meta", board: next.id });
  await refreshPinout();
  showToast(`Target board: ${next.name} (${next.part_number})`);
}

function applyBoardProfile(profile) {
  if (!profile) return;
  activeBoard = profile;
  renderBoardSelector();

  document.title = "Nandland Studio";
  document.getElementById("hw-tab-package").textContent = `Package (${(profile.package || "QFP").toUpperCase()})`;

  const isGoBoard = profile.board_svg === "goboard";
  document.getElementById("board-svg").toggleAttribute("hidden", !isGoBoard);
  document.getElementById("generic-board-svg").toggleAttribute("hidden", isGoBoard);

  renderStats(lastStats, lastTiming);
}

function renderGenericBoardSvg(profile, groups) {
  const svg = document.getElementById("generic-board-svg");
  if (!svg || !profile || profile.board_svg === "goboard") return;
  const allPins = [];
  for (const g of groups || []) {
    for (const p of g.pins) allPins.push({ ...p, group: g.name });
  }
  const byPort = new Map(allPins.map((p) => [p.port, p]));
  const clk = allPins.find((p) => p.port.toLowerCase() === (profile.clock_port || "").toLowerCase());

  if (profile.board_svg === "icestick") {
    const j1Pins = allPins.filter((p) => /^io_J1_/i.test(p.port));
    const j3Pins = allPins.filter((p) => /^io_J3_/i.test(p.port));
    const pmodTop = ["io_PMOD_1", "io_PMOD_2", "io_PMOD_3", "io_PMOD_4"].map((n) => byPort.get(n)).filter(Boolean);
    const pmodBot = ["io_PMOD_7", "io_PMOD_8", "io_PMOD_9", "io_PMOD_10"].map((n) => byPort.get(n)).filter(Boolean);
    const rx = byPort.get("i_UART_RX");
    const tx = byPort.get("o_UART_TX");
    const ledCoords = [
      { port: "o_LED_1", x: 544, y: 148, lbl: "D1" },
      { port: "o_LED_2", x: 584, y: 188, lbl: "D2" },
      { port: "o_LED_3", x: 544, y: 228, lbl: "D3" },
      { port: "o_LED_4", x: 504, y: 188, lbl: "D4" },
      { port: "o_LED_5", x: 544, y: 188, lbl: "D5" },
    ];

    let html = `
      <defs>
        <linearGradient id="gen-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#196b62"/>
          <stop offset="100%" stop-color="#0d3b36"/>
        </linearGradient>
        <linearGradient id="is-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#eef1f6"/>
          <stop offset="50%" stop-color="#bfc6d4"/>
          <stop offset="100%" stop-color="#8b92a3"/>
        </linearGradient>
        <linearGradient id="is-ic" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#2c303a"/>
          <stop offset="100%" stop-color="#13151b"/>
        </linearGradient>
      </defs>
      <rect class="board-backdrop" width="760" height="420"/>
      <!-- USB-A Male Plug (Left) -->
      <rect x="14" y="144" width="96" height="132" rx="6" fill="url(#is-metal)" stroke="#626a7c" stroke-width="1.5"/>
      <rect x="28" y="168" width="26" height="24" rx="2" fill="#3a404e"/>
      <rect x="28" y="228" width="26" height="24" rx="2" fill="#3a404e"/>
      <text x="64" y="214" text-anchor="middle" fill="#1e222b" font-size="11" font-weight="700" font-family="monospace">USB-A</text>

      <!-- Narrow iCEstick PCB Body -->
      <rect x="108" y="62" width="548" height="296" rx="14" fill="url(#gen-pcb)" stroke="#2fa194" stroke-width="1.6"/>
      <rect x="115" y="69" width="534" height="282" rx="10" fill="none" stroke="rgba(255,255,255,0.12)"/>

      <text x="132" y="92" fill="rgba(255,255,255,0.86)" font-size="12" font-weight="700" letter-spacing="1.2" font-family="Segoe UI, sans-serif">LATTICE iCEstick</text>
      <text x="132" y="108" fill="rgba(255,255,255,0.55)" font-size="9.5" font-family="monospace">iCE40HX1K-TQ144 · 12 MHz · PLL</text>

      <!-- FT2232HL -->
      <rect x="138" y="164" width="72" height="72" rx="4" fill="url(#is-ic)" stroke="#4f5769" stroke-width="1.2"/>
      <circle cx="148" cy="174" r="2.4" fill="#6b748a"/>
      <text x="174" y="204" text-anchor="middle" fill="#a8b0c4" font-size="9.5" font-family="monospace">FT2232HL</text>

      <!-- Lattice iCE40HX1K TQ144 -->
      <line x1="296" y1="138" x2="404" y2="138" stroke="#c8cfdc" stroke-width="6" stroke-dasharray="2 1.8"/>
      <line x1="296" y1="274" x2="404" y2="274" stroke="#c8cfdc" stroke-width="6" stroke-dasharray="2 1.8"/>
      <line x1="282" y1="152" x2="282" y2="260" stroke="#c8cfdc" stroke-width="6" stroke-dasharray="2 1.8"/>
      <line x1="418" y1="152" x2="418" y2="260" stroke="#c8cfdc" stroke-width="6" stroke-dasharray="2 1.8"/>
      <rect x="286" y="142" width="128" height="128" rx="5" fill="url(#is-ic)" stroke="#555e73" stroke-width="1.4"/>
      <circle cx="298" cy="154" r="3.2" fill="#68728a"/>
      <text x="350" y="198" text-anchor="middle" fill="#d8dfed" font-size="12" font-weight="700" font-family="monospace">LATTICE</text>
      <text x="350" y="214" text-anchor="middle" fill="#9aa3b8" font-size="10.5" font-family="monospace">iCE40HX1K</text>
      <text x="350" y="229" text-anchor="middle" fill="#737d94" font-size="9.5" font-family="monospace">TQ144</text>

      <!-- IrDA Transceiver -->
      <rect x="498" y="274" width="66" height="24" rx="4" fill="#2a1628" stroke="#85517a" stroke-width="1"/>
      <text x="531" y="290" text-anchor="middle" fill="#d9a6cf" font-size="9" font-family="monospace">IrDA</text>
    `;

    if (clk) {
      html += `
        <g class="mark ${clk.used ? "used" : "unused"}" data-port="${escapeHtml(clk.port)}">
          <rect x="142" y="264" width="66" height="26" rx="4" fill="url(#is-metal)" stroke="#626a7a"/>
          <text x="175" y="281" text-anchor="middle" fill="#1b1f27" font-size="10" font-weight="700" font-family="monospace">12 MHz</text>
          <circle class="ring" cx="175" cy="277" r="22"/>
        </g>`;
    }
    if (rx) {
      html += `
        <g class="mark ${rx.used ? "used" : "unused"}" data-port="${escapeHtml(rx.port)}">
          <circle class="hit" cx="236" cy="186" r="10"/>
          <circle class="led" cx="236" cy="186" r="4.5"/><circle class="ring" cx="236" cy="186" r="9"/>
          <text x="247" y="189" fill="#e2f2f0" font-size="8.5" font-family="monospace">RX</text>
        </g>`;
    }
    if (tx) {
      html += `
        <g class="mark ${tx.used ? "used" : "unused"}" data-port="${escapeHtml(tx.port)}">
          <circle class="hit" cx="236" cy="212" r="10"/>
          <circle class="led" cx="236" cy="212" r="4.5"/><circle class="ring" cx="236" cy="212" r="9"/>
          <text x="247" y="215" fill="#e2f2f0" font-size="8.5" font-family="monospace">TX</text>
        </g>`;
    }

    // 5-LED Compass Cross
    for (const item of ledCoords) {
      const p = byPort.get(item.port);
      if (!p) continue;
      html += `
        <g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
          <circle class="hit" cx="${item.x}" cy="${item.y}" r="14"/>
          <rect x="${item.x - 10}" y="${item.y - 10}" width="20" height="20" rx="4" fill="#102b28" stroke="#98b5b2"/>
          <circle class="led" cx="${item.x}" cy="${item.y}" r="5.5"/>
          <circle class="ring" cx="${item.x}" cy="${item.y}" r="12.5"/>
          <text x="${item.x}" y="${item.y + (item.lbl === "D1" ? -14 : 21)}" text-anchor="middle" fill="#e2f2f0" font-size="8.5" font-weight="700" font-family="monospace">${item.lbl}</text>
        </g>`;
    }

    // J1 Top 10-pin Header
    html += `<text x="252" y="96" fill="rgba(255,255,255,0.72)" font-size="9" font-family="monospace">J1</text>`;
    j1Pins.forEach((p, i) => {
      const cx = 278 + i * 26;
      const cy = 92;
      html += `
        <g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
          <circle class="hit" cx="${cx}" cy="${cy}" r="10"/>
          <circle cx="${cx}" cy="${cy}" r="5.5" fill="#e5bf52" stroke="#152b29" stroke-width="1.2"/>
          <circle cx="${cx}" cy="${cy}" r="2.2" fill="#101818"/>
          <circle class="ring" cx="${cx}" cy="${cy}" r="8.5"/>
        </g>`;
    });

    // J3 Bottom 10-pin Header
    html += `<text x="252" y="330" fill="rgba(255,255,255,0.72)" font-size="9" font-family="monospace">J3</text>`;
    j3Pins.forEach((p, i) => {
      const cx = 278 + i * 26;
      const cy = 326;
      html += `
        <g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
          <circle class="hit" cx="${cx}" cy="${cy}" r="10"/>
          <circle cx="${cx}" cy="${cy}" r="5.5" fill="#e5bf52" stroke="#152b29" stroke-width="1.2"/>
          <circle cx="${cx}" cy="${cy}" r="2.2" fill="#101818"/>
          <circle class="ring" cx="${cx}" cy="${cy}" r="8.5"/>
        </g>`;
    });

    // Right-Edge PMOD (J2) 2x6 Header
    html += `<rect x="646" y="138" width="96" height="144" rx="5" fill="#181a22" stroke="#4a5266" stroke-width="1.3"/>`;
    html += `<text x="694" y="298" text-anchor="middle" fill="#d4d8e2" font-size="9.5" font-weight="600" font-family="monospace">PMOD J2</text>`;
    pmodTop.forEach((p, i) => {
      const cx = 674;
      const cy = 158 + i * 22;
      html += `
        <g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
          <circle class="hit" cx="${cx}" cy="${cy}" r="9"/>
          <circle cx="${cx}" cy="${cy}" r="4.5" fill="#e5bf52"/>
          <circle class="ring" cx="${cx}" cy="${cy}" r="8"/>
        </g>`;
    });
    pmodBot.forEach((p, i) => {
      const cx = 708;
      const cy = 158 + i * 22;
      html += `
        <g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
          <circle class="hit" cx="${cx}" cy="${cy}" r="9"/>
          <circle cx="${cx}" cy="${cy}" r="4.5" fill="#e5bf52"/>
          <circle class="ring" cx="${cx}" cy="${cy}" r="8"/>
        </g>`;
    });
    html += `<circle cx="674" cy="246" r="3.4" fill="#9ea6b8"/><circle cx="708" cy="246" r="3.4" fill="#9ea6b8"/>
             <circle cx="674" cy="264" r="3.4" fill="#e5bf52"/><circle cx="708" cy="264" r="3.4" fill="#e5bf52"/>`;

    svg.innerHTML = html;
    wireSvgMarks(svg);
    return;
  }

  if (profile.board_svg === "icebreaker") {
    const p1a = allPins.filter((p) => /^io_PMOD1A_/i.test(p.port));
    const p1b = allPins.filter((p) => /^io_PMOD1B_/i.test(p.port));
    const rx = byPort.get("i_UART_RX");
    const tx = byPort.get("o_UART_TX");
    const ledR = byPort.get("o_LED_1");
    const ledG = byPort.get("o_LED_2");
    const btn0 = byPort.get("i_Switch_1");
    const snapLeds = [
      { port: "o_LED_3", x: 266, y: 318, lbl: "L1" },
      { port: "o_LED_4", x: 294, y: 344, lbl: "L2" },
      { port: "o_LED_5", x: 266, y: 370, lbl: "L3" },
      { port: "o_LED_6", x: 238, y: 344, lbl: "L4" },
      { port: "o_LED_7", x: 266, y: 344, lbl: "L5" },
    ];
    const snapBtns = [
      { port: "i_Switch_2", x: 378, y: 344, lbl: "BTN1" },
      { port: "i_Switch_3", x: 438, y: 344, lbl: "BTN2" },
      { port: "i_Switch_4", x: 498, y: 344, lbl: "BTN3" },
    ];

    let html = `
      <defs>
        <linearGradient id="ib-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#222630"/>
          <stop offset="100%" stop-color="#111319"/>
        </linearGradient>
        <linearGradient id="ib-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#eef1f6"/><stop offset="100%" stop-color="#8b92a3"/>
        </linearGradient>
      </defs>
      <rect class="board-backdrop" width="760" height="420"/>
      <!-- Main matte-black & gold iCEBreaker PCB -->
      <rect x="74" y="26" width="580" height="252" rx="14" fill="url(#ib-pcb)" stroke="#d4aa3c" stroke-width="1.6"/>
      <rect x="81" y="33" width="566" height="238" rx="10" fill="none" stroke="rgba(212,170,60,0.2)"/>
      <!-- Snap-off PMOD2 PCB -->
      <rect x="176" y="290" width="380" height="106" rx="10" fill="url(#ib-pcb)" stroke="#8f7432" stroke-width="1.4" stroke-dasharray="6 3"/>
      <text x="536" y="386" text-anchor="end" fill="rgba(255,255,255,0.48)" font-size="8.5" font-family="monospace">SNAP-OFF PMOD2</text>

      <!-- USB-C Connector -->
      <rect x="34" y="114" width="58" height="68" rx="10" fill="url(#ib-metal)" stroke="#626a7c" stroke-width="1.4"/>
      <text x="63" y="152" text-anchor="middle" fill="#1b1f27" font-size="9.5" font-weight="700" font-family="monospace">USB-C</text>

      <text x="104" y="54" fill="#f0d27a" font-size="12" font-weight="700" letter-spacing="1.2" font-family="Segoe UI, sans-serif">1BitSquared iCEBreaker</text>
      <text x="104" y="70" fill="rgba(255,255,255,0.52)" font-size="9.5" font-family="monospace">iCE40UP5K-SG48 · 5,280 LUT4 · 128 KB SPRAM · DSP</text>

      <!-- FT2232H -->
      <rect x="118" y="116" width="76" height="76" rx="4" fill="#14171f" stroke="#525a6e" stroke-width="1.2"/>
      <text x="156" y="158" text-anchor="middle" fill="#a8b0c4" font-size="9.5" font-family="monospace">FT2232H</text>

      <!-- iCE40UP5K SG48 QFN -->
      <rect x="312" y="102" width="106" height="106" rx="5" fill="#14171f" stroke="#d4aa3c" stroke-width="1.4"/>
      <circle cx="324" cy="114" r="3" fill="#6b748a"/>
      <text x="365" y="148" text-anchor="middle" fill="#e5ebf8" font-size="11.5" font-weight="700" font-family="monospace">iCE40UP5K</text>
      <text x="365" y="165" text-anchor="middle" fill="#9aa3b8" font-size="10" font-family="monospace">SG48 · 12 MHz</text>
    `;

    if (clk) {
      html += `<g class="mark ${clk.used ? "used" : "unused"}" data-port="${escapeHtml(clk.port)}">
        <rect x="330" y="224" width="70" height="24" rx="4" fill="url(#ib-metal)" stroke="#626a7a"/>
        <text x="365" y="240" text-anchor="middle" fill="#1b1f27" font-size="9.5" font-weight="700" font-family="monospace">12 MHz</text>
        <circle class="ring" cx="365" cy="236" r="20"/>
      </g>`;
    }
    if (ledR) {
      html += `<g class="mark ${ledR.used ? "used" : "unused"}" data-port="${escapeHtml(ledR.port)}">
        <circle class="hit" cx="250" cy="86" r="14"/><rect x="240" y="76" width="20" height="20" rx="4" fill="#2a161c" stroke="#c89a9e"/>
        <circle class="led" cx="250" cy="86" r="5.5"/><circle class="ring" cx="250" cy="86" r="12.5"/>
        <text x="250" y="110" text-anchor="middle" fill="#f0d8dc" font-size="8.5" font-family="monospace">LED1</text>
      </g>`;
    }
    if (ledG) {
      html += `<g class="mark ${ledG.used ? "used" : "unused"}" data-port="${escapeHtml(ledG.port)}">
        <circle class="hit" cx="288" cy="86" r="14"/><rect x="278" y="76" width="20" height="20" rx="4" fill="#142b22" stroke="#9ac8b4"/>
        <circle class="led" cx="288" cy="86" r="5.5"/><circle class="ring" cx="288" cy="86" r="12.5"/>
        <text x="288" y="110" text-anchor="middle" fill="#d8f0e4" font-size="8.5" font-family="monospace">LED2</text>
      </g>`;
    }
    if (btn0) {
      html += `<g class="mark ${btn0.used ? "used" : "unused"}" data-port="${escapeHtml(btn0.port)}">
        <rect class="key" x="456" y="72" width="38" height="38" rx="6"/><circle class="cap" cx="475" cy="91" r="12"/><circle class="ring" cx="475" cy="91" r="22"/>
        <text x="475" y="124" text-anchor="middle" fill="#dce3f2" font-size="9" font-family="monospace">BTN</text>
      </g>`;
    }
    if (rx) {
      html += `<g class="mark ${rx.used ? "used" : "unused"}" data-port="${escapeHtml(rx.port)}">
        <circle class="hit" cx="222" cy="144" r="10"/><circle class="led" cx="222" cy="144" r="4.2"/><circle class="ring" cx="222" cy="144" r="9"/>
        <text x="234" y="147" fill="#dce3f2" font-size="8.5" font-family="monospace">RX</text>
      </g>`;
    }
    if (tx) {
      html += `<g class="mark ${tx.used ? "used" : "unused"}" data-port="${escapeHtml(tx.port)}">
        <circle class="hit" cx="222" cy="168" r="10"/><circle class="led" cx="222" cy="168" r="4.2"/><circle class="ring" cx="222" cy="168" r="9"/>
        <text x="234" y="171" fill="#dce3f2" font-size="8.5" font-family="monospace">TX</text>
      </g>`;
    }

    // Snap-off 5-LED diamond + 3 buttons
    for (const item of snapLeds) {
      const p = byPort.get(item.port);
      if (!p) continue;
      html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
        <circle class="hit" cx="${item.x}" cy="${item.y}" r="12"/>
        <rect x="${item.x - 8}" y="${item.y - 8}" width="16" height="16" rx="3" fill="#181c26" stroke="#9aa3b8"/>
        <circle class="led" cx="${item.x}" cy="${item.y}" r="4.8"/><circle class="ring" cx="${item.x}" cy="${item.y}" r="10.5"/>
      </g>`;
    }
    for (const item of snapBtns) {
      const p = byPort.get(item.port);
      if (!p) continue;
      html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
        <rect class="key" x="${item.x - 16}" y="${item.y - 16}" width="32" height="32" rx="5"/>
        <circle class="cap" cx="${item.x}" cy="${item.y}" r="10"/><circle class="ring" cx="${item.x}" cy="${item.y}" r="19"/>
        <text x="${item.x}" y="${item.y + 28}" text-anchor="middle" fill="#cfd6e6" font-size="8.5" font-family="monospace">${item.lbl}</text>
      </g>`;
    }

    // PMOD 1A & PMOD 1B on Right Edge
    const drawPmodBlock = (pinsList, yStart, label) => {
      html += `<rect x="628" y="${yStart}" width="106" height="96" rx="5" fill="#161820" stroke="#4f5769" stroke-width="1.2"/>`;
      html += `<text x="681" y="${yStart + 109}" text-anchor="middle" fill="#d4d8e2" font-size="8.5" font-family="monospace">${label}</text>`;
      pinsList.slice(0, 8).forEach((p, idx) => {
        const col = idx >= 4 ? 1 : 0;
        const row = idx % 4;
        const cx = 656 + col * 36;
        const cy = yStart + 18 + row * 20;
        html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
          <circle class="hit" cx="${cx}" cy="${cy}" r="9"/><circle cx="${cx}" cy="${cy}" r="4.2" fill="#e5bf52"/><circle class="ring" cx="${cx}" cy="${cy}" r="7.5"/>
        </g>`;
      });
    };
    drawPmodBlock(p1a, 34, "PMOD 1A");
    drawPmodBlock(p1b, 158, "PMOD 1B");

    svg.innerHTML = html;
    wireSvgMarks(svg);
    return;
  }

  if (profile.board_svg === "upduino3") {
    const leftGpios = allPins.filter((p) => p.group && /left/i.test(p.group));
    const rightGpios = allPins.filter((p) => p.group && /right/i.test(p.group));
    const rgbPins = [
      { port: "o_LED_1", x: 590, y: 174, lbl: "R" },
      { port: "o_LED_2", x: 590, y: 210, lbl: "G" },
      { port: "o_LED_3", x: 590, y: 246, lbl: "B" },
    ];

    let html = `
      <defs>
        <linearGradient id="up-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#222630"/><stop offset="100%" stop-color="#101218"/>
        </linearGradient>
        <linearGradient id="up-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#eef1f6"/><stop offset="100%" stop-color="#8b92a3"/>
        </linearGradient>
      </defs>
      <rect class="board-backdrop" width="760" height="420"/>
      <!-- Narrow Breadboard DIP PCB -->
      <rect x="86" y="72" width="600" height="276" rx="14" fill="url(#up-pcb)" stroke="#556078" stroke-width="1.6"/>
      <rect x="93" y="79" width="586" height="262" rx="10" fill="none" stroke="rgba(255,255,255,0.1)"/>
      <!-- Micro-USB -->
      <rect x="44" y="176" width="56" height="68" rx="5" fill="url(#up-metal)" stroke="#626a7c" stroke-width="1.4"/>
      <text x="72" y="214" text-anchor="middle" fill="#1b1f27" font-size="9.5" font-weight="700" font-family="monospace">USB</text>

      <text x="122" y="150" fill="rgba(255,255,255,0.88)" font-size="12" font-weight="700" letter-spacing="1" font-family="Segoe UI, sans-serif">UPduino v3.1</text>
      <text x="122" y="166" fill="rgba(255,255,255,0.5)" font-size="9" font-family="monospace">iCE40UP5K-SG48 · 5,280 LUT4</text>

      <!-- FT232H -->
      <rect x="134" y="184" width="64" height="64" rx="4" fill="#14171f" stroke="#4f5769" stroke-width="1.2"/>
      <text x="166" y="220" text-anchor="middle" fill="#a8b0c4" font-size="9" font-family="monospace">FT232H</text>

      <!-- iCE40UP5K SG48 -->
      <rect x="334" y="154" width="112" height="112" rx="5" fill="#14171f" stroke="#7aa2f7" stroke-width="1.4"/>
      <circle cx="346" cy="166" r="3" fill="#6b748a"/>
      <text x="390" y="206" text-anchor="middle" fill="#e5ebf8" font-size="11.5" font-weight="700" font-family="monospace">iCE40UP5K</text>
      <text x="390" y="223" text-anchor="middle" fill="#9aa3b8" font-size="9.5" font-family="monospace">SG48 · PLL</text>

      <!-- RGB LED Housing -->
      <rect x="564" y="154" width="64" height="112" rx="8" fill="#181c26" stroke="#858da0" stroke-width="1.2"/>
      <text x="596" y="282" text-anchor="middle" fill="#d4d8e2" font-size="9" font-weight="700" font-family="monospace">RGB LED</text>
    `;

    if (clk) {
      html += `<g class="mark ${clk.used ? "used" : "unused"}" data-port="${escapeHtml(clk.port)}">
        <rect x="232" y="198" width="70" height="26" rx="4" fill="url(#up-metal)" stroke="#626a7a"/>
        <text x="267" y="215" text-anchor="middle" fill="#1b1f27" font-size="9.5" font-weight="700" font-family="monospace">12 MHz</text>
        <circle class="ring" cx="267" cy="211" r="21"/>
      </g>`;
    }

    for (const item of rgbPins) {
      const p = byPort.get(item.port);
      if (!p) continue;
      html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
        <circle class="hit" cx="${item.x}" cy="${item.y}" r="14"/>
        <circle class="led" cx="${item.x}" cy="${item.y}" r="7.5"/>
        <circle class="ring" cx="${item.x}" cy="${item.y}" r="13"/>
        <text x="${item.x + 19}" y="${item.y + 3}" fill="#e5ebf8" font-size="9.5" font-weight="700" font-family="monospace">${item.lbl}</text>
      </g>`;
    }

    // Top row DIP GPIOs
    leftGpios.forEach((p, idx) => {
      const cx = 128 + idx * 38;
      const cy = 104;
      html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
        <circle class="hit" cx="${cx}" cy="${cy}" r="11"/>
        <circle cx="${cx}" cy="${cy}" r="6" fill="#e5bf52" stroke="#181c24" stroke-width="1.3"/>
        <circle cx="${cx}" cy="${cy}" r="2.4" fill="#101218"/>
        <circle class="ring" cx="${cx}" cy="${cy}" r="9.5"/>
        <text x="${cx}" y="${cy + 18}" text-anchor="middle" fill="rgba(255,255,255,0.68)" font-size="8" font-family="monospace">${p.pin}</text>
      </g>`;
    });

    // Bottom row DIP GPIOs
    rightGpios.forEach((p, idx) => {
      const cx = 114 + idx * 33;
      const cy = 316;
      html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}">
        <circle class="hit" cx="${cx}" cy="${cy}" r="10"/>
        <circle cx="${cx}" cy="${cy}" r="5.5" fill="#e5bf52" stroke="#181c24" stroke-width="1.2"/>
        <circle cx="${cx}" cy="${cy}" r="2.2" fill="#101218"/>
        <circle class="ring" cx="${cx}" cy="${cy}" r="9"/>
        <text x="${cx}" y="${cy - 11}" text-anchor="middle" fill="rgba(255,255,255,0.68)" font-size="7.5" font-family="monospace">${p.pin}</text>
      </g>`;
    });

    svg.innerHTML = html;
    wireSvgMarks(svg);
    return;
  }

  // Generic fallback board view for future boards
  const leds = allPins.filter((p) => /led/i.test(p.port));
  const headers = allPins.filter((p) => !/led/i.test(p.port) && p !== clk);
  let html = `
    <rect class="board-backdrop" width="760" height="420"/>
    <rect x="64" y="42" width="632" height="336" rx="16" fill="#18475a" stroke="#3688a8" stroke-width="1.5"/>
    <text x="92" y="72" fill="rgba(255,255,255,0.85)" font-size="13" font-weight="700" font-family="Segoe UI, sans-serif">${escapeHtml(profile.name.toUpperCase())}</text>
    <rect x="220" y="130" width="124" height="124" rx="5" fill="#1b1e26" stroke="#586175" stroke-width="1.3"/>
    <text x="282" y="196" text-anchor="middle" fill="#d0d7e6" font-size="12" font-weight="700" font-family="monospace">${escapeHtml(profile.device.toUpperCase())}</text>
  `;
  leds.forEach((led, idx) => {
    const cx = 420 + idx * 44;
    const cy = 120;
    html += `<g class="mark ${led.used ? "used" : "unused"}" data-port="${escapeHtml(led.port)}"><circle class="led" cx="${cx}" cy="${cy}" r="6.5"/><circle class="ring" cx="${cx}" cy="${cy}" r="13"/></g>`;
  });
  headers.slice(0, 32).forEach((p, idx) => {
    const cx = 404 + (idx % 8) * 32;
    const cy = 186 + Math.floor(idx / 8) * 40;
    html += `<g class="mark ${p.used ? "used" : "unused"}" data-port="${escapeHtml(p.port)}"><circle class="hit" cx="${cx}" cy="${cy}" r="11"/><circle cx="${cx}" cy="${cy}" r="5.5" fill="#e5bf52"/><circle class="ring" cx="${cx}" cy="${cy}" r="9"/></g>`;
  });
  svg.innerHTML = html;
  wireSvgMarks(svg);
}

/* ---------- Hardware View Pinch-to-Zoom & Pan Controller ---------- */

const hwZoomControllers = new Map();

function setupHwZoom(key, viewportId, stageId, hudId, onZoomChange = null) {
  const viewport = document.getElementById(viewportId);
  const stage = document.getElementById(stageId);
  const hud = document.getElementById(hudId);
  if (!viewport || !stage || !hud) return;

  const state = { scale: 1, tx: 0, ty: 0 };
  const MIN = 1;
  const MAX = 4.5;

  function clamp() {
    const w = viewport.clientWidth || 1;
    const h = viewport.clientHeight || 1;
    if (state.scale <= 1.001) {
      state.scale = 1;
      state.tx = 0;
      state.ty = 0;
      return;
    }
    const minTx = w - w * state.scale;
    const minTy = h - h * state.scale;
    state.tx = Math.max(minTx, Math.min(0, state.tx));
    state.ty = Math.max(minTy, Math.min(0, state.ty));
  }

  function apply() {
    clamp();
    stage.style.transform = `translate(${state.tx.toFixed(1)}px, ${state.ty.toFixed(1)}px) scale(${state.scale.toFixed(3)})`;
    viewport.classList.toggle("zoomed", state.scale > 1.01);
    const pctBtn = hud.querySelector(".hw-zoom-pct");
    if (pctBtn) pctBtn.textContent = `${Math.round(state.scale * 100)}%`;
    if (onZoomChange) onZoomChange(state);
  }

  function zoomAround(nextScale, clientX, clientY) {
    const rect = viewport.getBoundingClientRect();
    const clamped = Math.max(MIN, Math.min(MAX, nextScale));
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const ux = (px - state.tx) / state.scale;
    const uy = (py - state.ty) / state.scale;
    state.scale = clamped;
    state.tx = px - ux * state.scale;
    state.ty = py - uy * state.scale;
    apply();
  }

  function reset() {
    state.scale = 1;
    state.tx = 0;
    state.ty = 0;
    apply();
  }

  // Ctrl/Cmd + wheel zooms. Shift + wheel pans left and right when zoomed in.
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.008);
        zoomAround(state.scale * factor, e.clientX, e.clientY);
        return;
      }
      if (e.shiftKey) {
        e.preventDefault();
        if (state.scale <= 1.001) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        state.tx -= delta;
        apply();
      }
    },
    { passive: false },
  );

  // Two-finger touchscreen pinch-to-zoom
  let pinch = null;
  viewport.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const [a, b] = [e.touches[0], e.touches[1]];
        pinch = {
          dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1,
          scale: state.scale,
          cx: (a.clientX + b.clientX) / 2,
          cy: (a.clientY + b.clientY) / 2,
        };
      }
    },
    { passive: false },
  );
  viewport.addEventListener(
    "touchmove",
    (e) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        const [a, b] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
        const cx = (a.clientX + b.clientX) / 2;
        const cy = (a.clientY + b.clientY) / 2;
        zoomAround(pinch.scale * (dist / pinch.dist), cx, cy);
      }
    },
    { passive: false },
  );
  viewport.addEventListener("touchend", (e) => {
    if (e.touches.length < 2) pinch = null;
  });

  // Drag-to-pan when zoomed in
  let pan = null;
  viewport.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || state.scale <= 1.01 || e.target.closest(".hw-zoom-hud")) return;
    e.preventDefault();
    pan = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
    viewport.classList.add("panning");
  });
  window.addEventListener("mousemove", (e) => {
    if (!pan) return;
    state.tx = pan.tx + (e.clientX - pan.x);
    state.ty = pan.ty + (e.clientY - pan.y);
    apply();
  });
  window.addEventListener("mouseup", () => {
    if (!pan) return;
    pan = null;
    viewport.classList.remove("panning");
  });

  viewport.addEventListener("dblclick", (e) => {
    if (e.target.closest(".hw-zoom-hud")) return;
    if (state.scale > 1.05) reset();
    else zoomAround(2.0, e.clientX, e.clientY);
  });

  hud.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-zoom]");
    if (!btn) return;
    const rect = viewport.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const action = btn.dataset.zoom;
    if (action === "+") zoomAround(state.scale * 1.35, cx, cy);
    else if (action === "-") zoomAround(state.scale / 1.35, cx, cy);
    else reset();
  });

  hwZoomControllers.set(key, { state, reset, apply });
}

function resetAllHwZoom() {
  for (const ctrl of hwZoomControllers.values()) ctrl.reset();
}

/* ---------- Procedural QFP Package View (works for VQ100, TQ144, SG48, etc.) ---------- */

function renderPackageSvg(profile, groups) {
  const svg = document.getElementById("package-svg");
  if (!svg || !profile) return;
  const total = Math.max(16, profile.package_pins || 100);
  const perSide = Math.floor(total / 4);
  const byPin = new Map();
  for (const g of groups || []) {
    for (const p of g.pins) byPin.set(p.pin, { ...p, group: g.name });
  }

  const size = 560;
  const body = 300;
  const x0 = (size - body) / 2;
  const y0 = (size - body) / 2;
  const pad = 16;
  const span = body - pad * 2;
  const step = span / Math.max(1, perSide - 1);
  const leadLen = 22;
  const leadThick = Math.max(2.6, Math.min(6, step * 0.56));

  let html = `
    <rect class="board-backdrop" width="${size}" height="${size}"/>
    <rect x="${x0}" y="${y0}" width="${body}" height="${body}" rx="8" fill="#1a1d26" stroke="#4a5368" stroke-width="2"/>
    <rect x="${x0 + 14}" y="${y0 + 14}" width="${body - 28}" height="${body - 28}" rx="4" fill="none" stroke="rgba(255,255,255,0.08)"/>
    <circle cx="${x0 + 28}" cy="${y0 + 28}" r="7" fill="#3a4256" stroke="#6d7894"/>
    <text x="${size / 2}" y="${size / 2 - 12}" text-anchor="middle" fill="#dce3f2" font-size="18" font-weight="700" font-family="monospace">${escapeHtml(profile.part_number)}</text>
    <text x="${size / 2}" y="${size / 2 + 12}" text-anchor="middle" fill="#8b94a8" font-size="12" font-family="monospace">${total}-pin ${escapeHtml(profile.package_type)} · ${profile.clock_mhz} MHz</text>
    <text x="${size / 2}" y="${size / 2 + 32}" text-anchor="middle" fill="#6f788f" font-size="11" font-family="monospace">${escapeHtml(profile.name)}</text>
  `;

  for (let pin = 1; pin <= total; pin += 1) {
    const side = Math.floor((pin - 1) / perSide); // 0=left, 1=bottom, 2=right, 3=top
    const idx = (pin - 1) % perSide;
    const mapped = byPin.get(pin);
    const isClk = pin === profile.clock_pin;
    const cls = [
      "pkg-pin",
      mapped ? "mapped" : "",
      mapped && mapped.used ? "used" : "",
      isClk ? "clk" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const dataAttr = mapped ? ` data-port="${escapeHtml(mapped.port)}"` : "";
    const label = mapped ? `${pin} ${shortPin(mapped.port)}` : (pin === 1 || pin % 5 === 0 ? String(pin) : "");

    let rx = 0;
    let ry = 0;
    let rw = 0;
    let rh = 0;
    let tx = 0;
    let ty = 0;
    let anchor = "start";
    let rotate = "";

    if (side === 0) {
      const cy = y0 + pad + idx * step;
      rx = x0 - leadLen;
      ry = cy - leadThick / 2;
      rw = leadLen;
      rh = leadThick;
      tx = rx - 4;
      ty = cy + 2.5;
      anchor = "end";
    } else if (side === 1) {
      const cx = x0 + pad + idx * step;
      rx = cx - leadThick / 2;
      ry = y0 + body;
      rw = leadThick;
      rh = leadLen;
      tx = cx;
      ty = ry + leadLen + 5;
      anchor = "start";
      rotate = ` transform="rotate(90 ${tx} ${ty})"`;
    } else if (side === 2) {
      const cy = y0 + body - pad - idx * step;
      rx = x0 + body;
      ry = cy - leadThick / 2;
      rw = leadLen;
      rh = leadThick;
      tx = rx + leadLen + 4;
      ty = cy + 2.5;
      anchor = "start";
    } else {
      const cx = x0 + body - pad - idx * step;
      rx = cx - leadThick / 2;
      ry = y0 - leadLen;
      rw = leadThick;
      rh = leadLen;
      tx = cx;
      ty = ry - 5;
      anchor = "end";
      rotate = ` transform="rotate(90 ${tx} ${ty})"`;
    }

    html += `<g class="${cls}" data-pin="${pin}"${dataAttr}>`;
    html += `<rect class="lead" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" rx="1"/>`;
    if (label) {
      html += `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}"${rotate}>${escapeHtml(label)}</text>`;
    }
    html += "</g>";
  }

  svg.innerHTML = html;
  for (const el of svg.querySelectorAll(".pkg-pin")) {
    const port = el.dataset.port;
    const pinNum = el.dataset.pin;
    el.addEventListener("mouseenter", () => {
      if (port) {
        setPortHover(port, true);
        const info = pinLookup.get(port);
        document.getElementById("package-hover-info").textContent = info
          ? `Pin ${pinNum} · ${port} · ${info.group} · ${info.used ? "USED" : "UNUSED"}`
          : `Pin ${pinNum} · ${port}`;
      } else {
        document.getElementById("package-hover-info").textContent = `Pin ${pinNum} · Power / Config / Unwired`;
      }
    });
    el.addEventListener("mouseleave", () => {
      if (port) setPortHover(port, false);
      document.getElementById("package-hover-info").textContent =
        "Chip package pinout (pin 1 top-left, counter-clockwise) · Hover any pin · Pinch to zoom";
    });
  }
}

/* ---------- iCE40 Die Floorplan Heatmap ---------- */

let fpTileBoxes = [];
let fpLogicalW = 1;
let fpLogicalH = 1;

function drawFloorplan() {
  const canvas = document.getElementById("floorplan-canvas");
  if (!canvas || document.getElementById("hw-pane-floorplan").hidden) return;
  const wrap = canvas.parentElement;
  const width = Math.max(120, wrap.clientWidth);
  const height = Math.max(120, wrap.clientHeight);
  fpLogicalW = width;
  fpLogicalH = height;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--console").trim() || "#0d1016";
  const line = cs.getPropertyValue("--line").trim() || "#2a3244";
  const muted = cs.getPropertyValue("--muted").trim() || "#8b94a8";
  const green = cs.getPropertyValue("--green").trim() || "#3ecf8e";
  const amber = cs.getPropertyValue("--amber").trim() || "#e2a23a";
  const red = cs.getPropertyValue("--red").trim() || "#f07178";
  const blue = cs.getPropertyValue("--blue").trim() || "#7aa2f7";
  const purple = cs.getPropertyValue("--purple").trim() || "#b48ead";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  fpTileBoxes = [];

  if (!floorplanData || !(floorplanData.tiles || []).length) {
    ctx.fillStyle = muted;
    ctx.font = "12px monospace";
    ctx.fillText("Click Build to see where your logic lands on the FPGA.", 14, height / 2);
    return;
  }

  const cols = floorplanData.cols || 14;
  const rows = floorplanData.rows || 18;
  const pad = 12;
  const cell = Math.max(1.5, Math.min((width - pad * 2) / cols, (height - pad * 2) / rows));
  const gridW = cell * cols;
  const gridH = cell * rows;
  const ox = (width - gridW) / 2;
  const oy = (height - gridH) / 2;
  const gap = cell >= 5 ? 1 : 0.25;

  const critSet = new Set((floorplanData.critical_path || []).map(([x, y]) => `${x},${y}`));

  for (const tile of floorplanData.tiles) {
    const px = ox + tile.x * cell;
    // Flip Y so row 0 is at bottom like standard IceStorm floorplans
    const py = oy + (rows - 1 - tile.y) * cell;
    const w = Math.max(1, cell - gap * 2);
    const h = Math.max(1, cell - gap * 2);

    let fill = "rgba(120, 134, 165, 0.10)";
    if (tile.kind === "io") {
      fill = tile.active ? blue : "rgba(122, 162, 247, 0.16)";
    } else if (tile.kind === "ram") {
      fill = tile.active ? purple : "rgba(180, 142, 173, 0.16)";
    } else if (tile.lcs > 0) {
      const heat = tile.lcs / 8;
      if (heat >= 0.85) fill = amber;
      else if (heat >= 0.45) fill = green;
      else fill = "rgba(62, 207, 142, 0.55)";
    } else if (tile.routed) {
      fill = "rgba(122, 162, 247, 0.24)";
    }

    ctx.fillStyle = fill;
    ctx.fillRect(px + gap, py + gap, w, h);

    if (critSet.has(`${tile.x},${tile.y}`)) {
      ctx.strokeStyle = red;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(px + gap + 0.5, py + gap + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
    } else if (cell >= 4) {
      ctx.strokeStyle = line;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(px + gap, py + gap, w, h);
      ctx.globalAlpha = 1;
    }

    fpTileBoxes.push({ x: px, y: py, w: cell, h: cell, tile, onCrit: critSet.has(`${tile.x},${tile.y}`) });
  }

  // Draw icetime critical path polyline across placed tiles
  const path = floorplanData.critical_path || [];
  if (path.length >= 2) {
    ctx.strokeStyle = red;
    ctx.lineWidth = 2;
    ctx.beginPath();
    path.forEach(([tx, ty], i) => {
      const cx = ox + tx * cell + cell / 2;
      const cy = oy + (rows - 1 - ty) * cell + cell / 2;
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    });
    ctx.stroke();

    for (const [tx, ty] of path) {
      const cx = ox + tx * cell + cell / 2;
      const cy = oy + (rows - 1 - ty) * cell + cell / 2;
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/* ---------- Beginner-Friendly RTL Schematic SVG Renderer ---------- */

function schematicDefaultCaption() {
  if (!schematicData || !(schematicData.nodes || []).length) {
    return "Click Build to turn your code into a block diagram · Pinch to zoom";
  }
  const s = schematicData.summary || {};
  const parts = [];
  if (s.inputs) parts.push(`${s.inputs} input${s.inputs === 1 ? "" : "s"}`);
  if (s.registers) parts.push(`${s.registers} register${s.registers === 1 ? "" : "s"}`);
  if (s.logic) parts.push(`${s.logic} logic block${s.logic === 1 ? "" : "s"}`);
  if (s.submodules) parts.push(`${s.submodules} module${s.submodules === 1 ? "" : "s"}`);
  if (s.outputs) parts.push(`${s.outputs} output${s.outputs === 1 ? "" : "s"}`);
  const trunc = schematicData.truncated ? ` (showing first ${schematicData.nodes.length} of ${schematicData.total_cells})` : "";
  return `${schematicData.module || "top"} · ${parts.join(" · ")}${trunc} — hover any block or wire · Pinch to zoom`;
}

function renderSchematicSvg() {
  const svg = document.getElementById("schematic-svg");
  const info = document.getElementById("schematic-info");
  if (!svg) return;
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--console").trim() || "#0d1016";
  const panel = cs.getPropertyValue("--panel").trim() || "#171b24";
  const panel2 = cs.getPropertyValue("--panel-2").trim() || "#1f2533";
  const line = cs.getPropertyValue("--line").trim() || "#2a3244";
  const lineStrong = cs.getPropertyValue("--line-strong").trim() || "#46526d";
  const textCol = cs.getPropertyValue("--text").trim() || "#e7ebf3";
  const muted = cs.getPropertyValue("--muted").trim() || "#8b94a8";
  const blue = cs.getPropertyValue("--blue").trim() || "#7aa2f7";
  const green = cs.getPropertyValue("--green").trim() || "#3ecf8e";
  const purple = cs.getPropertyValue("--purple").trim() || "#b48ead";
  const amber = cs.getPropertyValue("--amber").trim() || "#e2a23a";
  const cyan = cs.getPropertyValue("--cyan").trim() || "#2ac3de";

  if (!schematicData || !(schematicData.nodes || []).length) {
    svg.setAttribute("viewBox", "0 0 740 240");
    svg.innerHTML = `
      <rect width="740" height="240" fill="${bg}"/>
      <text x="370" y="116" text-anchor="middle" fill="${muted}" font-size="13" font-family="Segoe UI, sans-serif">Click Build to see your design as a block diagram.</text>
      <text x="370" y="138" text-anchor="middle" fill="${muted}" opacity="0.65" font-size="11" font-family="monospace">Shows inputs, flip-flops, adders, muxes, gates, and outputs.</text>
    `;
    if (info) info.textContent = schematicDefaultCaption();
    return;
  }

  const accentFor = (kind) => {
    if (kind === "input") return blue;
    if (kind === "output" || kind === "inout") return green;
    if (kind === "reg") return purple;
    if (kind === "arith" || kind === "mux") return amber;
    if (kind === "cmp" || kind === "gate" || kind === "shift") return cyan;
    return green;
  };

  // Group nodes by topological column
  const colMap = new Map();
  for (const n of schematicData.nodes) {
    const c = n.col || 0;
    if (!colMap.has(c)) colMap.set(c, []);
    colMap.get(c).push(n);
  }
  const colKeys = [...colMap.keys()].sort((a, b) => a - b);

  const padX = 28;
  const padY = 26;
  const colGap = 78;
  const rowGap = 24;
  const pinStep = 18;
  const headH = 38;

  const boxMap = new Map();
  const colWidths = new Map();
  const colHeights = new Map();

  for (const c of colKeys) {
    const list = colMap.get(c);
    let maxW = 128;
    let totalH = 0;
    for (const n of list) {
      const isPort = n.kind === "input" || n.kind === "output" || n.kind === "inout";
      const w = isPort ? Math.max(114, n.title.length * 7.5 + 44) : Math.max(146, n.title.length * 7.8 + 56);
      const pinRows = Math.max(1, (n.inputs || []).length, (n.outputs || []).length);
      const h = isPort ? 44 : headH + pinRows * pinStep + 10;
      maxW = Math.max(maxW, w);
      boxMap.set(n.id, { node: n, w, h, x: 0, y: 0, inPins: new Map(), outPins: new Map() });
      totalH += h;
    }
    totalH += Math.max(0, list.length - 1) * rowGap;
    colWidths.set(c, maxW);
    colHeights.set(c, totalH);
  }

  const hasFeedback = (schematicData.edges || []).some((e) => e.feedback);
  const maxColH = Math.max(180, ...colHeights.values());
  const contentH = maxColH + padY * 2 + (hasFeedback ? 42 : 0);
  let curX = padX;
  for (const c of colKeys) {
    const list = colMap.get(c);
    const cw = colWidths.get(c);
    const ch = colHeights.get(c);
    let curY = padY + Math.floor((maxColH - ch) / 2);
    for (const n of list) {
      const b = boxMap.get(n.id);
      b.x = curX + Math.floor((cw - b.w) / 2);
      b.y = curY;
      const isPort = n.kind === "input" || n.kind === "output" || n.kind === "inout";
      (n.inputs || []).forEach((pin, idx) => {
        const py = isPort ? b.y + b.h / 2 : b.y + headH + idx * pinStep + pinStep / 2;
        b.inPins.set(pin.name, { x: b.x, y: py, pin });
      });
      (n.outputs || []).forEach((pin, idx) => {
        const py = isPort ? b.y + b.h / 2 : b.y + headH + idx * pinStep + pinStep / 2;
        b.outPins.set(pin.name, { x: b.x + b.w, y: py, pin });
      });
      curY += b.h + rowGap;
    }
    curX += cw + colGap;
  }

  const totalW = Math.max(560, curX - colGap + padX);
  const totalH = Math.max(240, contentH);
  svg.setAttribute("viewBox", `0 0 ${totalW} ${totalH}`);

  let wiresHtml = "";
  let labelsHtml = "";
  let fbIndex = 0;

  for (const e of schematicData.edges || []) {
    const srcBox = boxMap.get(e.from);
    const dstBox = boxMap.get(e.to);
    if (!srcBox || !dstBox) continue;
    const p0 = srcBox.outPins.get(e.from_pin) || { x: srcBox.x + srcBox.w, y: srcBox.y + srcBox.h / 2 };
    const p1 = dstBox.inPins.get(e.to_pin) || { x: dstBox.x, y: dstBox.y + dstBox.h / 2 };

    let d = "";
    let lx = (p0.x + p1.x) / 2;
    let ly = (p0.y + p1.y) / 2 - 5;

    if (e.feedback || p0.x >= p1.x - 6) {
      const loopY = Math.max(srcBox.y + srcBox.h, dstBox.y + dstBox.h) + 18 + fbIndex * 16;
      fbIndex += 1;
      const rx0 = p0.x + 18;
      const lx1 = p1.x - 18;
      d = `M ${p0.x} ${p0.y} H ${rx0} V ${loopY} H ${lx1} V ${p1.y} H ${p1.x}`;
      lx = (rx0 + lx1) / 2;
      ly = loopY - 5;
    } else {
      const dx = Math.max(26, (p1.x - p0.x) * 0.48);
      d = `M ${p0.x} ${p0.y} C ${p0.x + dx} ${p0.y}, ${p1.x - dx} ${p1.y}, ${p1.x} ${p1.y}`;
    }

    const strokeCol = e.is_clock ? cyan : e.width > 1 ? amber : lineStrong;
    const strokeW = e.is_clock ? 1.2 : e.width > 1 ? 2.2 : 1.5;
    const dash = e.is_clock ? ' stroke-dasharray="4 3"' : "";
    const op = e.is_clock ? ' opacity="0.65"' : "";

    wiresHtml += `<path class="sch-wire" data-edge="${e.id}" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}" d="${d}" stroke="${strokeCol}" stroke-width="${strokeW}"${dash}${op}/>`;
    wiresHtml += `<path class="sch-wire-hit" data-edge="${e.id}" d="${d}"/>`;

    if (e.label && !e.is_clock) {
      const shortLbl = e.label.length > 18 ? e.label.slice(0, 17) + "…" : e.label;
      labelsHtml += `<text class="sch-wire-lbl" data-edge="${e.id}" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="${muted}" font-size="9" font-family="monospace">${escapeHtml(shortLbl)}</text>`;
    }
  }

  let nodesHtml = "";
  for (const b of boxMap.values()) {
    const n = b.node;
    const acc = accentFor(n.kind);
    const isPort = n.kind === "input" || n.kind === "output" || n.kind === "inout";
    const titleShort = n.title.length > 17 ? n.title.slice(0, 16) + "…" : n.title;

    nodesHtml += `<g class="sch-node" data-node="${escapeHtml(n.id)}">`;
    if (isPort) {
      nodesHtml += `
        <rect class="sch-box" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8" fill="${panel}" stroke="${acc}" stroke-width="1.4"/>
        <rect x="${b.x}" y="${b.y}" width="5" height="${b.h}" rx="2.5" fill="${acc}"/>
        <text x="${b.x + 13}" y="${b.y + 19}" fill="${textCol}" font-size="11" font-weight="700" font-family="monospace">${escapeHtml(titleShort)}</text>
        <text x="${b.x + 13}" y="${b.y + 34}" fill="${muted}" font-size="9" font-family="monospace">${escapeHtml(n.badge)} · ${escapeHtml(n.subtitle)}</text>
      `;
    } else {
      nodesHtml += `
        <rect class="sch-box" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="8" fill="${panel}" stroke="${line}" stroke-width="1.3"/>
        <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${headH - 4}" rx="8" fill="${panel2}"/>
        <rect x="${b.x}" y="${b.y + headH - 10}" width="${b.w}" height="6" fill="${panel2}"/>
        <rect x="${b.x}" y="${b.y}" width="4.5" height="${b.h}" rx="2" fill="${acc}"/>
        <text x="${b.x + 12}" y="${b.y + 16}" fill="${textCol}" font-size="11" font-weight="700" font-family="monospace">${escapeHtml(titleShort)}</text>
        <text x="${b.x + 12}" y="${b.y + 29}" fill="${muted}" font-size="9" font-family="monospace">${escapeHtml(n.subtitle)}</text>
        <rect x="${b.x + b.w - 38}" y="${b.y + 7}" width="32" height="16" rx="8" fill="${acc}" opacity="0.18"/>
        <text x="${b.x + b.w - 22}" y="${b.y + 18}" text-anchor="middle" fill="${acc}" font-size="8.5" font-weight="700" font-family="monospace">${escapeHtml(n.badge)}</text>
      `;
      // Input pins (with clock triangle or inline const pill!)
      for (const [pinName, pt] of b.inPins.entries()) {
        const isClk = n.kind === "reg" && (pinName === "CLK" || pinName === "C");
        if (isClk) {
          nodesHtml += `<polygon points="${pt.x},${pt.y - 4.5} ${pt.x + 7},${pt.y} ${pt.x},${pt.y + 4.5}" fill="none" stroke="${cyan}" stroke-width="1.2"/>`;
        } else {
          nodesHtml += `<circle cx="${pt.x}" cy="${pt.y}" r="3" fill="${panel}" stroke="${acc}" stroke-width="1.3"/>`;
        }
        const constTag = pt.pin.const != null ? ` = ${pt.pin.const}` : "";
        nodesHtml += `<text x="${pt.x + (isClk ? 11 : 8)}" y="${pt.y + 3}" fill="${pt.pin.const != null ? amber : muted}" font-size="9" font-family="monospace">${escapeHtml(pinName + constTag)}</text>`;
      }
      // Output pins
      for (const [pinName, pt] of b.outPins.entries()) {
        nodesHtml += `<circle cx="${pt.x}" cy="${pt.y}" r="3" fill="${acc}"/>`;
        nodesHtml += `<text x="${pt.x - 8}" y="${pt.y + 3}" text-anchor="end" fill="${muted}" font-size="9" font-family="monospace">${escapeHtml(pinName)}</text>`;
      }
    }
    nodesHtml += "</g>";
  }

  // Subtle background grid dots
  svg.innerHTML = `
    <defs>
      <pattern id="sch-grid" width="20" height="20" patternUnits="userSpaceOnUse">
        <circle cx="10" cy="10" r="0.8" fill="${line}" opacity="0.45"/>
      </pattern>
    </defs>
    <rect width="${totalW}" height="${totalH}" fill="${bg}"/>
    <rect width="${totalW}" height="${totalH}" fill="url(#sch-grid)"/>
    <g class="sch-wires">${wiresHtml}</g>
    <g class="sch-labels">${labelsHtml}</g>
    <g class="sch-nodes">${nodesHtml}</g>
  `;

  if (info) info.textContent = schematicDefaultCaption();

  const nodeLookup = new Map((schematicData.nodes || []).map((n) => [n.id, n]));
  const edgeLookup = new Map((schematicData.edges || []).map((e) => [e.id, e]));

  function clearFocus() {
    svg.classList.remove("focusing");
    for (const el of svg.querySelectorAll(".hl")) el.classList.remove("hl");
    if (info) info.textContent = schematicDefaultCaption();
  }

  for (const el of svg.querySelectorAll(".sch-node[data-node]")) {
    const nid = el.dataset.node;
    el.addEventListener("mouseenter", () => {
      svg.classList.add("focusing");
      el.classList.add("hl");
      const connectedNodes = new Set([nid]);
      for (const e of schematicData.edges || []) {
        if (e.from === nid || e.to === nid) {
          connectedNodes.add(e.from);
          connectedNodes.add(e.to);
          for (const w of svg.querySelectorAll(`[data-edge="${e.id}"]`)) w.classList.add("hl");
        }
      }
      for (const cn of connectedNodes) {
        const target = svg.querySelector(`.sch-node[data-node="${CSS.escape(cn)}"]`);
        if (target) target.classList.add("hl");
      }
      const n = nodeLookup.get(nid);
      if (info && n) info.textContent = `${n.title} (${n.subtitle}) · ${n.summary}`;
    });
    el.addEventListener("mouseleave", clearFocus);
  }

  for (const hit of svg.querySelectorAll(".sch-wire-hit[data-edge]")) {
    const eid = hit.dataset.edge;
    hit.addEventListener("mouseenter", () => {
      const e = edgeLookup.get(eid);
      if (!e) return;
      svg.classList.add("focusing");
      for (const w of svg.querySelectorAll(`[data-edge="${eid}"]`)) w.classList.add("hl");
      for (const cn of [e.from, e.to]) {
        const target = svg.querySelector(`.sch-node[data-node="${CSS.escape(cn)}"]`);
        if (target) target.classList.add("hl");
      }
      const fromN = nodeLookup.get(e.from);
      const toN = nodeLookup.get(e.to);
      if (info) {
        const busStr = e.width > 1 ? `${e.width}-bit bus` : "1-bit signal";
        const netLabel = e.label ? `Signal ${e.label} · ` : "";
        info.textContent = `${netLabel}${busStr} (${fromN ? fromN.title : e.from}.${e.from_pin} → ${toN ? toN.title : e.to}.${e.to_pin})`;
      }
    });
    hit.addEventListener("mouseleave", clearFocus);
  }
}

function setHwView(view) {
  activeHwView = view;
  const map = [
    ["board", "hw-tab-board", "hw-pane-board"],
    ["package", "hw-tab-package", "hw-pane-package"],
    ["floorplan", "hw-tab-floorplan", "hw-pane-floorplan"],
    ["schematic", "hw-tab-schematic", "hw-pane-schematic"],
  ];
  for (const [id, tabId, paneId] of map) {
    const on = view === id;
    document.getElementById(paneId).hidden = !on;
    const tab = document.getElementById(tabId);
    tab.classList.toggle("on", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  }
  if (view === "floorplan") requestAnimationFrame(drawFloorplan);
  if (view === "schematic") requestAnimationFrame(renderSchematicSvg);
}

/* ---------- Editor ergonomics & tab bar ---------- */

function isPcfFile(name) {
  return /\.pcf$/i.test(name || "");
}

function modeFor(name) {
  if (isPcfFile(name)) return null;
  return /\.vhdl?$/i.test(name || "") ? "vhdl" : "verilog";
}

function fileBadgeInfo(name) {
  if (isPcfFile(name)) return { cls: "pcf", text: "PCF" };
  return modeFor(name) === "vhdl" ? { cls: "vhd", text: "VHD" } : { cls: "v", text: "V" };
}

function isDirty(name) {
  if (!name || !files.has(name)) return false;
  const current = name === active ? editor.getValue() : files.get(name);
  return current !== savedContent.get(name);
}

function anyDirty() {
  for (const name of files.keys()) {
    if (isDirty(name)) return true;
  }
  return false;
}

function updateStatusBar() {
  const fileEl = document.getElementById("status-file");
  const curEl = document.getElementById("status-cursor");
  const langEl = document.getElementById("status-lang");
  const topEl = document.getElementById("status-top");
  if (!active) {
    fileEl.textContent = "No file";
    langEl.textContent = "—";
  } else {
    fileEl.textContent = (isDirty(active) ? "● " : "") + active;
    langEl.textContent = isPcfFile(active) ? "PCF" : (modeFor(active) === "vhdl" ? "VHDL-2008" : "Verilog");
  }
  const pos = editor.getCursor();
  curEl.textContent = `Ln ${pos.line + 1}, Col ${pos.ch + 1}`;
  const chosenTop = projectMeta.top || detectedTop;
  topEl.textContent = chosenTop ? `Top: ${chosenTop}` : "Top: auto";
}

function updateActiveLine() {
  if (activeLineHandle) {
    editor.removeLineClass(activeLineHandle, "background", "cm-active-line");
    activeLineHandle = null;
  }
  const line = editor.getCursor().line;
  activeLineHandle = editor.addLineClass(line, "background", "cm-active-line");
}

function clearBracketMarks() {
  for (const mark of bracketMarks) mark.clear();
  bracketMarks = [];
}

function updateBracketMatch() {
  clearBracketMarks();
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const rev = { ")": "(", "]": "[", "}": "{" };
  const cur = editor.getCursor();
  const lineText = editor.getLine(cur.line) || "";
  let pos = null;
  let ch = null;
  if (cur.ch > 0 && (pairs[lineText[cur.ch - 1]] || rev[lineText[cur.ch - 1]])) {
    pos = { line: cur.line, ch: cur.ch - 1 };
    ch = lineText[cur.ch - 1];
  } else if (cur.ch < lineText.length && (pairs[lineText[cur.ch]] || rev[lineText[cur.ch]])) {
    pos = { line: cur.line, ch: cur.ch };
    ch = lineText[cur.ch];
  }
  if (!pos || !ch) return;

  const isOpen = Boolean(pairs[ch]);
  const target = isOpen ? pairs[ch] : rev[ch];
  const dir = isOpen ? 1 : -1;
  let depth = 0;
  let line = pos.line;
  let col = pos.ch;
  const maxLines = editor.lineCount();
  let steps = 0;

  while (line >= 0 && line < maxLines && steps < 4000) {
    const text = editor.getLine(line) || "";
    while (col >= 0 && col < text.length) {
      const c = text[col];
      if (c === ch) depth += 1;
      else if (c === target) {
        depth -= 1;
        if (depth === 0) {
          bracketMarks.push(
            editor.markText(pos, { line: pos.line, ch: pos.ch + 1 }, { className: "cm-bracket-match" }),
            editor.markText({ line, ch: col }, { line, ch: col + 1 }, { className: "cm-bracket-match" }),
          );
          return;
        }
      }
      col += dir;
      steps += 1;
    }
    line += dir;
    if (line >= 0 && line < maxLines) {
      col = dir > 0 ? 0 : (editor.getLine(line) || "").length - 1;
    }
  }
}

/* ---------- Find & Replace ---------- */

function clearSearchMarks() {
  for (const m of searchMarks) m.clear();
  searchMarks = [];
  searchMatches = [];
  searchIndex = -1;
}

function runFind(jump = false) {
  clearSearchMarks();
  const query = document.getElementById("find-query").value;
  const countEl = document.getElementById("find-count");
  if (!query) {
    countEl.textContent = "0/0";
    return;
  }
  const needle = query.toLowerCase();
  const totalLines = editor.lineCount();
  for (let line = 0; line < totalLines; line += 1) {
    const text = (editor.getLine(line) || "").toLowerCase();
    let idx = 0;
    while ((idx = text.indexOf(needle, idx)) !== -1) {
      const from = { line, ch: idx };
      const to = { line, ch: idx + query.length };
      searchMatches.push({ from, to });
      searchMarks.push(editor.markText(from, to, { className: "cm-search-match" }));
      idx += Math.max(1, query.length);
    }
  }
  if (!searchMatches.length) {
    countEl.textContent = "0/0";
    return;
  }
  if (jump) {
    const cur = editor.getCursor();
    let next = searchMatches.findIndex(
      (m) => m.from.line > cur.line || (m.from.line === cur.line && m.from.ch >= cur.ch),
    );
    if (next === -1) next = 0;
    selectSearchMatch(next);
  } else {
    countEl.textContent = `0/${searchMatches.length}`;
  }
}

function selectSearchMatch(idx) {
  if (!searchMatches.length) return;
  searchIndex = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
  for (const m of searchMarks) m.clear();
  searchMarks = searchMatches.map((m, i) =>
    editor.markText(m.from, m.to, { className: i === searchIndex ? "cm-search-current" : "cm-search-match" }),
  );
  const current = searchMatches[searchIndex];
  editor.setSelection(current.from, current.to);
  editor.scrollIntoView({ from: current.from, to: current.to }, 60);
  document.getElementById("find-count").textContent = `${searchIndex + 1}/${searchMatches.length}`;
}

function openFindBar(focusReplace) {
  const bar = document.getElementById("find-bar");
  bar.hidden = false;
  const sel = editor.getSelection();
  const input = document.getElementById("find-query");
  if (sel && !sel.includes("\n")) input.value = sel;
  runFind(true);
  (focusReplace ? document.getElementById("find-replace") : input).focus();
  editor.refresh();
}

function closeFindBar() {
  document.getElementById("find-bar").hidden = true;
  clearSearchMarks();
  editor.focus();
  editor.refresh();
}

/* ---------- Project & file management ---------- */

function remember() {
  if (active && files.has(active)) files.set(active, editor.getValue());
}

function setHasBitstream(flag) {
  hasBitstream = Boolean(flag);
}

function setActive(name) {
  remember();
  active = name;
  closedTabs.delete(name);
  editor.setValue(files.get(name) || "");
  editor.setOption("mode", modeFor(name));
  applyEditorDiagnostics();
  renderFiles();
  updateStatusBar();
  updateActiveLine();
  editor.refresh();
}

function renderProjects(list) {
  const select = document.getElementById("project-select");
  select.innerHTML = "";
  for (const name of list || ["default"]) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  }
  select.value = currentProject;
  document.getElementById("btn-del-project").hidden = currentProject === "default";
}

function renderTopOptions(modules) {
  const wrap = document.getElementById("top-wrap");
  const select = document.getElementById("top-select");
  const current = projectMeta.top || "";
  const list = modules || [];
  wrap.hidden = list.length < 2 && !current;
  select.innerHTML = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = detectedTop ? `Auto (${detectedTop})` : "Auto-detect";
  select.appendChild(autoOpt);
  for (const mod of list) {
    const opt = document.createElement("option");
    opt.value = mod;
    opt.textContent = mod;
    select.appendChild(opt);
  }
  if (current && !list.includes(current)) {
    const custom = document.createElement("option");
    custom.value = current;
    custom.textContent = `${current} (saved)`;
    select.appendChild(custom);
  }
  select.value = current;
  updateStatusBar();
}

function renderEditorTabs() {
  const bar = document.getElementById("editor-tabs");
  bar.innerHTML = "";
  for (const name of files.keys()) {
    if (closedTabs.has(name) && name !== active) continue;
    const tab = document.createElement("div");
    tab.className = "editor-tab" + (name === active ? " active" : "");
    tab.dataset.file = name;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", name === active ? "true" : "false");
    tab.onclick = () => setActive(name);
    tab.addEventListener("mousedown", (event) => {
      if (event.button === 1) event.preventDefault();
    });
    tab.addEventListener("auxclick", (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
      closeTab(name);
    });

    const info = fileBadgeInfo(name);
    const badge = document.createElement("span");
    badge.className = `lang-tag ${info.cls}`;
    badge.textContent = info.text;
    tab.appendChild(badge);

    if (isDirty(name)) {
      const dot = document.createElement("span");
      dot.className = "dirty-dot";
      dot.textContent = "●";
      tab.appendChild(dot);
    }

    const label = document.createElement("span");
    label.textContent = name;
    label.ondblclick = (event) => {
      event.stopPropagation();
      renameFile(name);
    };
    tab.appendChild(label);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "tab-x";
    closeBtn.title = `Close ${name} (the file stays in your project)`;
    closeBtn.setAttribute("aria-label", `Close ${name}`);
    closeBtn.innerHTML = ICO_X;
    closeBtn.onclick = (event) => {
      event.stopPropagation();
      closeTab(name);
    };
    tab.appendChild(closeBtn);
    bar.appendChild(tab);
  }
}

function renderFiles() {
  lastRenderedDirty = isDirty(active);
  const list = document.getElementById("file-list");
  list.innerHTML = "";
  if (files.size === 0) {
    const item = document.createElement("li");
    item.className = "empty";
    item.textContent = "No files yet";
    list.appendChild(item);
    renderEditorTabs();
    return;
  }
  for (const name of files.keys()) {
    const item = document.createElement("li");
    item.className = name === active ? "active" : "";
    item.dataset.file = name;

    const info = fileBadgeInfo(name);
    const badge = document.createElement("span");
    badge.className = `lang-tag ${info.cls}`;
    badge.textContent = info.text;
    item.appendChild(badge);

    const label = document.createElement("span");
    label.className = "fname";
    if (isDirty(name)) {
      const dot = document.createElement("span");
      dot.className = "dirty-dot";
      dot.textContent = "●";
      dot.title = "Unsaved changes";
      label.appendChild(dot);
    }
    label.appendChild(document.createTextNode(name));
    label.title = `${name} (double-click to rename)`;
    label.ondblclick = (event) => {
      event.stopPropagation();
      renameFile(name);
    };
    item.appendChild(label);

    const actions = document.createElement("span");
    actions.className = "file-actions";

    const renBtn = document.createElement("button");
    renBtn.type = "button";
    renBtn.innerHTML = ICO_EDIT;
    renBtn.title = `Rename ${name}`;
    renBtn.onclick = (event) => {
      event.stopPropagation();
      renameFile(name);
    };
    actions.appendChild(renBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.innerHTML = ICO_TRASH;
    delBtn.title = `Remove ${name}`;
    delBtn.onclick = (event) => {
      event.stopPropagation();
      removeFile(name);
    };
    actions.appendChild(delBtn);

    item.appendChild(actions);
    item.onclick = () => setActive(name);
    list.appendChild(item);
  }
  renderEditorTabs();
}

const projectMenu = document.createElement("div");
projectMenu.id = "project-menu";
projectMenu.hidden = true;
document.body.appendChild(projectMenu);

function hideMenu() {
  projectMenu.hidden = true;
  projectMenu.replaceChildren();
}

function showMenu(x, y, items) {
  hideMenu();
  if (!items || !items.length) return;
  for (const item of items) {
    if (item.sep) {
      const hr = document.createElement("div");
      hr.className = "menu-sep";
      projectMenu.appendChild(hr);
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = item.label;
    if (item.disabled) button.disabled = true;
    button.onclick = (event) => {
      event.stopPropagation();
      hideMenu();
      if (!item.disabled && item.run) item.run();
    };
    projectMenu.appendChild(button);
  }
  projectMenu.hidden = false;
  projectMenu.style.left = "0px";
  projectMenu.style.top = "0px";
  const rect = projectMenu.getBoundingClientRect();
  projectMenu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 8))}px`;
  projectMenu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 8))}px`;
}

async function createNewFile() {
  const defaultExt = active && modeFor(active) === "vhdl" ? ".vhd" : ".v";
  const name = await openPromptModal({
    title: "Create New File",
    message: "Choose a Verilog (.v / .sv), VHDL-2008 (.vhd), or constraints (.pcf) filename.",
    defaultValue: `design${defaultExt}`,
    placeholder: "counter.v",
    confirmText: "Create File",
    extPills: [
      { label: "Verilog (.v)", ext: ".v" },
      { label: "SystemVerilog (.sv)", ext: ".sv" },
      { label: "VHDL-2008 (.vhd)", ext: ".vhd" },
      { label: "Constraints (.pcf)", ext: ".pcf" },
    ],
    validate: (val) =>
      /^[A-Za-z_][\w.\-]*\.(?:v|sv|vhd|vhdl|pcf)$/.test(val)
        ? null
        : "Use a valid identifier ending in .v, .sv, .vhd, .vhdl, or .pcf.",
  });
  if (!name) return;
  const body = await post({ action: "new", name, board: activeBoard?.id });
  if (!body.ok) {
    showToast(body.detail || `Could not create ${name}`);
    return;
  }
  files.set(body.name, body.content);
  savedContent.set(body.name, body.content);
  setActive(body.name);
  await refreshPinout();
  appendLog(`Created ${body.name}`);
}

async function editProjectPcf() {
  const existing = [...files.keys()].find((name) => isPcfFile(name));
  if (existing) {
    setActive(existing);
    return;
  }
  const name = "constraints.pcf";
  const body = await post({ action: "new", name, board: activeBoard?.id });
  if (!body.ok) {
    showToast(body.detail || `Could not create ${name}`);
    return;
  }
  files.set(body.name, body.content);
  savedContent.set(body.name, body.content);
  setActive(body.name);
  await refreshPinout();
  appendLog(`Created ${body.name} from board master constraints.`);
  showToast(`Created ${body.name} — edit pin names or delete to revert.`);
}

function renameFile(oldName) {
  remember();
  const list = document.getElementById("file-list");
  const item = [...list.children].find((li) => li.dataset.file === oldName);
  if (!item || item.classList.contains("renaming")) return;
  const label = item.querySelector(".fname");
  if (!label) return;

  item.classList.add("renaming");
  const input = document.createElement("input");
  input.type = "text";
  input.className = "inline-rename-input";
  input.value = oldName;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", `Rename ${oldName}`);
  input.onclick = (e) => e.stopPropagation();
  input.ondblclick = (e) => e.stopPropagation();

  label.replaceWith(input);
  input.focus();
  const dot = oldName.lastIndexOf(".");
  input.setSelectionRange(0, dot > 0 ? dot : oldName.length);

  let finished = false;
  const cancel = () => {
    if (finished) return;
    finished = true;
    renderFiles();
  };

  const commit = async (cancelIfInvalid = false) => {
    if (finished) return;
    const next = input.value.trim();
    if (!next || next === oldName) {
      cancel();
      return;
    }
    if (!/^[A-Za-z_][\w.\-]*\.(?:v|sv|vhd|vhdl|pcf)$/.test(next)) {
      showToast("Filename must end in .v, .sv, .vhd, .vhdl, or .pcf");
      if (cancelIfInvalid) {
        cancel();
      } else {
        input.classList.add("invalid");
        input.focus();
      }
      return;
    }
    finished = true;
    const body = await post({ action: "rename", name: oldName, new_name: next });
    if (!body.ok) {
      showToast(body.detail || `Could not rename ${oldName}`);
      renderFiles();
      return;
    }
    // Preserve file ordering in the sidebar & tabs
    const nextFiles = [...files.entries()].map(([k, v]) => (k === oldName ? [body.name, v] : [k, v]));
    const nextSaved = [...savedContent.entries()].map(([k, v]) => (k === oldName ? [body.name, v] : [k, v]));
    files.clear();
    savedContent.clear();
    for (const [k, v] of nextFiles) files.set(k, v);
    for (const [k, v] of nextSaved) savedContent.set(k, v);
    if (active === oldName) {
      active = body.name;
      editor.setOption("mode", modeFor(body.name));
    }
    renderFiles();
    updateStatusBar();
    await refreshPinout();
    appendLog(`Renamed ${oldName} -> ${body.name}`);
  };

  input.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };
  input.oninput = () => input.classList.remove("invalid");
  input.onblur = () => {
    if (!finished) commit(true);
  };
}

async function addPickedFile(file) {
  const name = file.name;
  if (files.has(name)) {
    const ok = await openConfirmModal({
      title: "Replace Existing File?",
      message: `${name} is already in project "${currentProject}". Overwrite it with the uploaded file?`,
      confirmText: "Replace",
    });
    if (!ok) return;
  }
  const content = await file.text();
  const body = await post({ action: "save", name, content });
  if (!body.ok) {
    appendLog(typeof body.detail === "string" ? body.detail : `Could not add ${name}`);
    return;
  }
  files.set(name, content);
  savedContent.set(name, content);
  setActive(name);
  await refreshPinout();
  appendLog(`Added ${name}`);
}

function closeTab(name) {
  remember();
  closedTabs.add(name);
  if (active !== name) {
    renderFiles();
    return;
  }
  const next = [...files.keys()].find((n) => !closedTabs.has(n));
  if (next) {
    setActive(next);
    return;
  }
  active = null;
  editor.setValue("");
  clearEditorDiagnostics();
  renderFiles();
  updateStatusBar();
}

async function removeFile(name) {
  const ok = await openConfirmModal({
    title: "Remove File",
    message: `Remove ${name} from project "${currentProject}"? This deletes it from disk.`,
    confirmText: "Remove",
    danger: true,
  });
  if (!ok) return;
  const body = await post({ action: "delete", name });
  if (!body.ok && body.status !== 404) {
    appendLog(typeof body.detail === "string" ? body.detail : `Could not remove ${name}`);
    return;
  }
  const wasActive = active === name;
  files.delete(name);
  savedContent.delete(name);
  closedTabs.delete(name);
  if (wasActive) active = null;
  if (wasActive && files.size) {
    setActive([...files.keys()][0]);
  } else if (wasActive) {
    editor.setValue("");
    clearEditorDiagnostics();
    renderFiles();
    updateStatusBar();
  } else {
    renderFiles();
  }
  await refreshPinout();
  appendLog(`Removed ${name}`);
}

async function saveActive() {
  remember();
  if (!active) return;
  const content = files.get(active);
  const body = await post({ action: "save", name: active, content });
  if (!body.ok) {
    showToast(body.detail || `Could not save ${active}`);
    return;
  }
  savedContent.set(active, content);
  renderFiles();
  updateStatusBar();
  showToast(`Saved ${active}`);
}

async function loadFloorplanForProject() {
  try {
    const resp = await fetch(`/api/floorplan?project=${encodeURIComponent(currentProject)}`);
    if (resp.ok) {
      const body = await resp.json();
      floorplanData = body.floorplan || null;
      drawFloorplan();
    }
  } catch (_err) {
    floorplanData = null;
  }
  try {
    const sresp = await fetch(`/api/schematic?project=${encodeURIComponent(currentProject)}`);
    if (sresp.ok) {
      const sbody = await sresp.json();
      schematicData = sbody.schematic || null;
      renderSchematicSvg();
    }
  } catch (_err) {
    schematicData = null;
  }
}

async function loadProject(projectName) {
  if (anyDirty()) {
    const ok = await openConfirmModal({
      title: "Unsaved Changes",
      message: "You have unsaved edits in this project. Switch anyway?",
      confirmText: "Switch Project",
      danger: true,
    });
    if (!ok) {
      document.getElementById("project-select").value = currentProject;
      return;
    }
  }
  currentProject = projectName || "default";
  storeSet(PROJECT_KEY, currentProject);
  const listed = await post({ action: "list" });
  renderProjects(listed.projects || ["default"]);
  projectMeta = listed.meta || { top: null, pullups: [], board: "goboard" };
  if (boardsMap.has(projectMeta.board)) {
    applyBoardProfile(boardsMap.get(projectMeta.board));
  }
  setHasBitstream(Boolean(listed.has_bitstream));
  files.clear();
  savedContent.clear();
  closedTabs.clear();
  active = null;
  prevStats = null;
  lastStats = null;
  lastTiming = null;
  renderStats(null, null);
  resetUtilizationHidden();
  diagnostics = [];
  clearEditorDiagnostics();
  renderProblems([]);

  for (const file of listed.files || []) {
    const loaded = await post({ action: "load", name: file.name });
    files.set(loaded.name, loaded.content);
    savedContent.set(loaded.name, loaded.content);
  }
  if (files.size) {
    setActive([...files.keys()][0]);
  } else {
    editor.setValue("");
    renderFiles();
    updateStatusBar();
  }
  await Promise.all([refreshPinout(), loadFloorplanForProject()]);
}

async function createProject() {
  const name = await openPromptModal({
    title: "Create New Project",
    message: "Each project keeps its own HDL files, target board, pull-ups, and build outputs.",
    placeholder: "uart_lab",
    confirmText: "Create Project",
    validate: (val) =>
      /^[A-Za-z0-9][A-Za-z0-9_\-]{0,63}$/.test(val)
        ? null
        : "Start with a letter or digit; use only letters, digits, '_' or '-'.",
  });
  if (!name) return;
  const body = await post({
    action: "create_project",
    name,
    board: activeBoard ? activeBoard.id : undefined,
  });
  if (!body.ok) {
    showToast(body.detail || "Could not create project");
    return;
  }
  await loadProject(body.project);
  showToast(`Opened project ${body.project}`);
}

async function deleteProject() {
  if (currentProject === "default") return;
  const ok = await openConfirmModal({
    title: "Delete Project",
    message: `Permanently delete project "${currentProject}" and all of its HDL files?`,
    confirmText: "Delete Project",
    danger: true,
  });
  if (!ok) return;
  const body = await post({ action: "delete_project", name: currentProject });
  if (!body.ok) {
    showToast(body.detail || "Could not delete project");
    return;
  }
  await loadProject("default");
  showToast("Project deleted");
}

let templateModalLang = "verilog";

function setTemplateModalLang(lang) {
  templateModalLang = lang === "vhdl" ? "vhdl" : "verilog";
  const vBtn = document.getElementById("tpl-lang-verilog");
  const hBtn = document.getElementById("tpl-lang-vhdl");
  const isV = templateModalLang === "verilog";
  vBtn.classList.toggle("on", isV);
  vBtn.setAttribute("aria-selected", isV ? "true" : "false");
  hBtn.classList.toggle("on", !isV);
  hBtn.setAttribute("aria-selected", !isV ? "true" : "false");
  renderTemplateModalList();
}

function closeTemplateModal() {
  document.getElementById("template-modal-backdrop").hidden = true;
}

function openAboutModal() {
  setSettingsOpen(false);
  document.getElementById("about-modal-backdrop").hidden = false;
}

function closeAboutModal() {
  document.getElementById("about-modal-backdrop").hidden = true;
}

function renderTemplateModalList() {
  const list = document.getElementById("tpl-modal-list");
  list.innerHTML = "";

  const isGoBoard = ((activeBoard && activeBoard.id) || "goboard") === "goboard";
  const forLang = availableTemplates.filter((t) => t.language === templateModalLang);
  const tutorials = forLang.filter((t) => t.category === "tutorial");
  const starters = forLang.filter((t) => t.category !== "tutorial");
  const isBlinky = (t) => t.id === "blinky_verilog" || t.id === "blinky_vhdl" || t.id === "blinky_verilog_tb" || t.id === "blinky_vhdl_tb";

  const makeCard = (t, { locked = false } = {}) => {
    const card = document.createElement("div");
    card.setAttribute("role", "button");
    card.tabIndex = locked ? -1 : 0;
    card.className = locked ? "tpl-card locked" : "tpl-card";
    if (locked) card.setAttribute("aria-disabled", "true");
    const fileCount = (t.files && t.files.length) || 1;
    const pillClass = t.has_build && t.has_sim ? "both" : t.has_sim ? "sim" : "";
    const pillText = t.has_build && t.has_sim ? "Build + Sim" : t.has_sim ? "Sim" : "Build";
    const boardBadgeHtml = locked ? `<span class="tpl-pill goboard-only">Go Board</span>` : "";
    const lessonHtml = t.lesson_url
      ? `<a class="tpl-lesson-link" href="${escapeHtml(t.lesson_url)}" target="_blank" rel="noopener noreferrer">
           <span>Read lesson on Nandland</span>
           <svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3h7v7M13 3L6 10M11 9.5v3.5H3V5h3.5"/></svg>
         </a>`
      : "";
    const desc = t.summary || `${t.kind === "testbench" ? "Simulation testbench" : "Synthesizable starter"} (${t.file})`;
    card.innerHTML = `
      <div class="tpl-card-head">
        <strong>${escapeHtml(t.title)}</strong>
        <span class="tpl-pill ${pillClass}">${pillText}</span>
        ${boardBadgeHtml}
        <span class="tpl-meta">${fileCount} ${fileCount === 1 ? "file" : "files"}</span>
      </div>
      <p class="tpl-card-desc">${escapeHtml(desc)}</p>
      ${lessonHtml}
    `;
    const link = card.querySelector(".tpl-lesson-link");
    if (link) link.addEventListener("click", (e) => e.stopPropagation());
    if (!locked) {
      card.onclick = () => {
        closeTemplateModal();
        loadTemplateById(t.id);
      };
      card.onkeydown = (e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.target.closest(".tpl-lesson-link")) {
          e.preventDefault();
          closeTemplateModal();
          loadTemplateById(t.id);
        }
      };
    }
    return card;
  };

  if (isGoBoard) {
    for (const t of tutorials) list.appendChild(makeCard(t));

    if (starters.length) {
      const details = document.createElement("details");
      details.className = "tpl-starters-toggle";
      if (!tutorials.length) details.open = true;
      const summary = document.createElement("summary");
      summary.textContent = "Quick starter files";
      details.appendChild(summary);
      const wrap = document.createElement("div");
      wrap.className = "tpl-starters-grid";
      for (const t of starters) wrap.appendChild(makeCard(t));
      details.appendChild(wrap);
      list.appendChild(details);
    }
  } else {
    const blinkyCards = starters.filter(isBlinky);
    for (const t of blinkyCards) list.appendChild(makeCard(t));

    const banner = document.createElement("div");
    banner.className = "tpl-goboard-banner";
    banner.innerHTML = `
      <span>The 10 guided tutorials below are built for the <strong>Nandland Go Board</strong> (4 switches, 4 LEDs, two 7-segment displays, and VGA).</span>
      <a href="https://nandland.com/the-go-board/" target="_blank" rel="noopener noreferrer">Get a Go Board &rarr;</a>
    `;
    list.appendChild(banner);

    for (const t of tutorials) list.appendChild(makeCard(t, { locked: true }));
  }
}

function useTemplate() {
  if (busy || !availableTemplates.length) return;
  const preferred = (active && modeFor(active)) || templateModalLang;
  setTemplateModalLang(preferred);
  document.getElementById("template-modal-backdrop").hidden = false;
}

async function loadTemplateById(id) {
  const chosen = availableTemplates.find((t) => t.id === id);
  if (!chosen) return;

  let mode = "replace";
  if (files.size > 0) {
    const templateLang = chosen.language;
    const existingLangs = new Set([...files.keys()].map(modeFor).filter(Boolean));
    const conflict = templateLang && [...existingLangs].some((l) => l !== templateLang);
    const isMulti = (chosen.files || []).length > 1;
    const choices = [
      { id: "replace", label: "Replace files in current project", desc: `Clear existing HDL files in "${currentProject}" and load this tutorial.` },
      { id: "new_proj", label: "Open in a new project", desc: `Keep "${currentProject}" untouched and start a fresh project.` },
    ];
    if (!conflict && !isMulti) {
      choices.push({ id: "add", label: "Add alongside existing files", desc: "Useful when adding a testbench or helper module of the same language." });
    }
    mode = await openChoiceModal({
      title: `Load "${chosen.title || id}"`,
      message: conflict
        ? "This tutorial uses a different language than your open files."
        : "Where should I load this tutorial?",
      choices,
    });
    if (!mode) return;
  }

  if (mode === "new_proj") {
    const projName = await openPromptModal({
      title: "New Project Name",
      defaultValue: id.replace(/^tut_\d+_/, "").replace(/[^A-Za-z0-9_\-]/g, "_"),
      confirmText: "Create & Load",
      validate: (val) =>
        /^[A-Za-z0-9][A-Za-z0-9_\-]{0,63}$/.test(val)
          ? null
          : "Use only letters, digits, '_' or '-'.",
    });
    if (!projName) return;
    const created = await post({ action: "create_project", name: projName });
    if (!created.ok) {
      showToast(created.detail || "Could not create project");
      return;
    }
    currentProject = created.project;
    storeSet(PROJECT_KEY, currentProject);
    renderProjects(created.projects || ["default"]);
    files.clear();
    savedContent.clear();
    closedTabs.clear();
    active = null;
    mode = "replace";
  }

  const replace = mode === "replace";
  const body = await post({ action: "template", template: id, replace });
  if (!body.name) {
    showToast(body.detail || "Could not load tutorial");
    return;
  }
  if (replace) {
    files.clear();
    savedContent.clear();
    closedTabs.clear();
    active = null;
    projectMeta = { ...projectMeta, top: null, pullups: [] };
  }
  const loadedFiles = (body.files && body.files.length)
    ? body.files
    : [{ name: body.name, content: body.content }];
  for (const f of loadedFiles) {
    files.set(f.name, f.content);
    savedContent.set(f.name, f.content);
  }
  if (body.sim_stop_ns && body.sim_stop_ns > savedSimStop()) {
    const sel = document.getElementById("opt-sim-stop");
    if (sel) {
      const opts = [...sel.options].map((o) => Number(o.value)).filter(Boolean);
      const best = opts.find((v) => v >= body.sim_stop_ns) || opts[opts.length - 1];
      if (best) {
        sel.value = String(best);
        storeSet(SIM_STOP_KEY, best);
      }
    }
  }
  setActive(body.name);
  await refreshPinout();
  const hint = body.has_build && body.has_sim
    ? " — click Build or Simulate"
    : body.has_sim
      ? " — click Simulate"
      : "";
  showToast(`Loaded ${loadedFiles.length} ${loadedFiles.length === 1 ? "file" : "files"}${hint}`);
}

/* ---------- Diagnostics: gutter markers, inline widgets, Problems tab ---------- */

function clearEditorDiagnostics() {
  for (const entry of diagLines) {
    editor.removeLineClass(entry.handle, "background", entry.cls);
  }
  diagLines = [];
  for (const w of diagWidgets) w.clear();
  diagWidgets = [];
  editor.clearGutter("diag-gutter");
}

function applyEditorDiagnostics() {
  clearEditorDiagnostics();
  if (!active) return;
  const seenGutter = new Set();
  for (const diag of diagnostics) {
    if (!diag.line) continue;
    if (diag.file && diag.file !== active) continue;
    const index = Math.max(0, Math.min(editor.lineCount() - 1, diag.line - 1));
    const isErr = diag.severity !== "warning";
    const cls = isErr ? "cm-error-line" : "cm-warn-line";
    const handle = editor.addLineClass(index, "background", cls);
    diagLines.push({ handle, cls });

    if (!seenGutter.has(index) || isErr) {
      seenGutter.add(index);
      const marker = document.createElement("span");
      marker.className = `diag-marker ${isErr ? "error" : "warning"}`;
      marker.textContent = isErr ? "●" : "▲";
      marker.title = diag.message;
      editor.setGutterMarker(index, "diag-gutter", marker);
    }

    const widget = document.createElement("div");
    widget.className = `diag-widget ${isErr ? "error" : "warning"}`;
    widget.textContent = `${isErr ? "Error" : "Warning"}: ${diag.message}`;
    diagWidgets.push(editor.addLineWidget(index, widget, { coverGutter: false, noHScroll: true }));
  }
}

function diagnosticHelpLink(message) {
  const msg = String(message || "").toLowerCase();
  if (/\blatch\b/.test(msg)) {
    return { label: "What is a latch?", url: "https://nandland.com/lesson-9-what-is-a-latch/" };
  }
  if (/non-synthesizable|not synthesizable|unsynthesizable|cannot synthesize/.test(msg)) {
    return { label: "Synthesizable code", url: "https://nandland.com/lesson-6-synthesizable-vs-non-synthesizable-code/" };
  }
  if (/blocking|non-blocking|nonblocking/.test(msg)) {
    return { label: "Blocking vs. non-blocking", url: "https://nandland.com/blocking-vs-nonblocking-in-verilog/" };
  }
  if (/metastab|clock domain/.test(msg)) {
    return { label: "Metastability", url: "https://nandland.com/lesson-13-metastability/" };
  }
  if (/setup|hold time|timing/.test(msg)) {
    return { label: "Setup & hold time", url: "https://nandland.com/lesson-12-setup-and-hold-time/" };
  }
  return null;
}

function renderProblems(items) {
  diagnostics = items || [];
  applyEditorDiagnostics();

  const errCount = diagnostics.filter((d) => d.severity !== "warning").length;
  const warnCount = diagnostics.filter((d) => d.severity === "warning").length;
  const badge = document.getElementById("problems-badge");
  const drawer = document.getElementById("problems-drawer");
  const drawerTitle = document.getElementById("problems-drawer-title");
  const total = errCount + warnCount;
  if (total === 0) {
    badge.hidden = true;
    drawer.hidden = true;
  } else {
    badge.hidden = false;
    badge.textContent = errCount > 0 ? `${errCount}E ${warnCount}W` : `${warnCount}W`;
    badge.className = errCount > 0 ? "tab-badge" : "tab-badge warn-only";
    const parts = [];
    if (errCount > 0) parts.push(`${errCount} ${errCount === 1 ? "error" : "errors"}`);
    if (warnCount > 0) parts.push(`${warnCount} ${warnCount === 1 ? "warning" : "warnings"}`);
    drawerTitle.textContent = parts.join(" · ");
    drawer.classList.toggle("warn-only", errCount === 0);
    drawer.hidden = false;
  }

  const list = document.getElementById("problems-list");
  list.innerHTML = "";
  if (total === 0) return;

  for (const item of diagnostics) {
    const row = document.createElement("div");
    row.setAttribute("role", "button");
    row.tabIndex = 0;
    row.className = "problem-item";
    const isErr = item.severity !== "warning";

    const sev = document.createElement("span");
    sev.className = `problem-sev ${isErr ? "error" : "warning"}`;
    sev.textContent = isErr ? "ERR" : "WRN";

    const msg = document.createElement("span");
    msg.className = "problem-msg";
    msg.textContent = item.message;

    const help = diagnosticHelpLink(item.message);
    if (help) {
      const link = document.createElement("a");
      link.className = "problem-help-link";
      link.href = help.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = `${help.label} ↗`;
      link.addEventListener("click", (e) => e.stopPropagation());
      msg.appendChild(document.createTextNode(" "));
      msg.appendChild(link);
    }

    const loc = document.createElement("span");
    loc.className = "problem-loc";
    loc.textContent = item.file
      ? `${item.file}${item.line ? `:${item.line}` : ""}${item.column ? `:${item.column}` : ""}`
      : "build";

    row.append(sev, msg, loc);
    row.onclick = () => jumpToDiagnostic(item);
    row.onkeydown = (e) => {
      if ((e.key === "Enter" || e.key === " ") && !e.target.closest("a")) {
        e.preventDefault();
        jumpToDiagnostic(item);
      }
    };
    list.appendChild(row);
  }
}

function jumpToDiagnostic(item) {
  if (item.file && files.has(item.file) && active !== item.file) {
    setActive(item.file);
  }
  if (item.line) {
    const line = Math.max(0, Math.min(editor.lineCount() - 1, item.line - 1));
    const ch = Math.max(0, (item.column || 1) - 1);
    editor.focus();
    editor.setCursor({ line, ch });
    editor.scrollIntoView({ line, ch }, 100);
  }
}

/* ---------- Resource cards with % pills, deltas, & timing gauge ---------- */

function deltaBadge(curr, prev, higherIsBetter = false, unit = "") {
  if (typeof curr !== "number" || typeof prev !== "number") return "";
  const diff = curr - prev;
  if (Math.abs(diff) < 0.05) return "";
  const sign = diff > 0 ? "+" : "";
  const fmt = Number.isInteger(curr) && Number.isInteger(prev) ? `${sign}${diff}` : `${sign}${diff.toFixed(1)}`;
  const good = higherIsBetter ? diff > 0 : diff < 0;
  return `<span class="delta-pill ${good ? "down" : "up"}">${fmt}${unit}</span>`;
}

function card(label, used, max, prevUsed) {
  const numeric = typeof used === "number" ? used : null;
  const pct = numeric == null || !max ? 0 : Math.max(0, Math.min(100, (numeric / max) * 100));
  const tone = pct >= 90 ? "bad" : pct >= 70 ? "warn" : "";
  const value = numeric == null ? "—" : String(numeric);
  const pctPill = numeric == null || !max ? "" : `<span class="pct-pill">${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%</span>`;
  const delta = deltaBadge(numeric, prevUsed, false);
  const barWidth = numeric > 0 && pct < 2 ? 2 : pct;
  return `<div class="card">
    <div class="k">
      <div class="k-left"><span>${escapeHtml(label)}</span>${pctPill}</div>
      <button type="button" class="help" aria-expanded="false" aria-label="About ${escapeHtml(label)}" data-help="${escapeHtml(label)}">?</button>
    </div>
    <div class="v-row"><div class="v">${value}<span>/${max}</span></div>${delta}</div>
    <div class="bar ${tone}"><span style="width:${barWidth}%"></span></div>
  </div>`;
}

function timingCard(stats, timing) {
  const lim = currentLimits();
  const fmax = timing && typeof timing.fmax_mhz === "number"
    ? timing.fmax_mhz
    : stats && typeof stats.fmax_mhz === "number"
      ? stats.fmax_mhz
      : null;
  const target = (timing && timing.target_mhz) || (stats && stats.fmax_target_mhz) || lim.fmax_target_mhz;
  const meets = timing ? Boolean(timing.meets_timing) : fmax != null ? fmax >= target : null;
  const pill = meets == null
    ? ""
    : `<span class="timing-pill ${meets ? "pass" : "fail"}">${meets ? "PASS" : "FAIL"} @ ${target} MHz</span>`;
  const delta = deltaBadge(fmax, prevStats && prevStats.fmax_mhz, true, " MHz");
  const slack = timing && typeof timing.slack_ns === "number"
    ? `Slack ${timing.slack_ns >= 0 ? "+" : ""}${timing.slack_ns.toFixed(2)} ns`
    : "";
  const delay = timing && typeof timing.delay_ns === "number" ? `Delay ${timing.delay_ns.toFixed(2)} ns` : "";
  const levels = timing && typeof timing.logic_levels === "number" ? `${timing.logic_levels} levels` : "";
  const src = timing && timing.source ? timing.source : "";
  const metaParts = [slack, delay, levels, src].filter(Boolean).join(" · ");

  let pathHtml = "";
  if (timing && ((timing.path_nets && timing.path_nets.length) || timing.start_net)) {
    const heading = timing.start_net && timing.end_net
      ? `Longest path: ${escapeHtml(timing.start_net)} → ${escapeHtml(timing.end_net)}`
      : "Longest path";
    const rows = (timing.path_nets || [])
      .map(
        (hop) =>
          `<div><span>${escapeHtml(hop.net)}</span><span class="ns">${hop.start_ns.toFixed(2)}..${hop.end_ns.toFixed(2)} ns</span></div>`,
      )
      .join("");
    pathHtml = `<div class="timing-path-head">${heading}</div><div class="timing-path">${rows || "<div>No resolvable net hops.</div>"}</div>`;
  }

  const hasDetails = Boolean(metaParts || pathHtml);
  const valHtml = fmax == null ? "—" : `${fmax.toFixed(1)}<span> MHz</span>`;

  return `<div class="card wide timing-card">
    <div class="timing-main">
      <div class="timing-left">
        <span class="timing-label">Timing</span>
        <span class="timing-val">${valHtml}</span>
        ${pill}${delta}
      </div>
      <div class="timing-right">
        ${hasDetails ? `<button type="button" class="timing-more" aria-expanded="false">Details</button>` : ""}
        <button type="button" class="help" aria-expanded="false" aria-label="About Timing Closure" data-help="Timing Closure">?</button>
      </div>
    </div>
    ${hasDetails ? `<div class="timing-drawer" hidden>
      ${metaParts ? `<div class="timing-meta">${escapeHtml(metaParts)}</div>` : ""}
      ${pathHtml}
      <div class="timing-links">
        <a href="https://nandland.com/lesson-11-what-is-propagation-delay/" target="_blank" rel="noopener noreferrer">Propagation delay ↗</a>
        <a href="https://nandland.com/lesson-12-setup-and-hold-time/" target="_blank" rel="noopener noreferrer">Setup &amp; hold time ↗</a>
      </div>
    </div>` : ""}
  </div>`;
}

let helpHideTimer = null;

function cancelHideCardHelp() {
  clearTimeout(helpHideTimer);
  helpHideTimer = null;
}

function scheduleHideCardHelp() {
  cancelHideCardHelp();
  helpHideTimer = setTimeout(() => hideCardHelp(), 200);
}

function hideCardHelp() {
  cancelHideCardHelp();
  const pop = document.getElementById("card-help");
  pop.hidden = true;
  delete pop.dataset.for;
  for (const button of document.querySelectorAll(".help[data-help]")) {
    button.setAttribute("aria-expanded", "false");
  }
}

function showCardHelp(button) {
  cancelHideCardHelp();
  const key = button.dataset.help;
  const pop = document.getElementById("card-help");
  const entry = HELP[key];
  if (!entry) return;
  if (!pop.hidden && pop.dataset.for === key) return;
  hideCardHelp();
  pop.dataset.for = key;
  document.getElementById("card-help-title").textContent = entry.title || key;
  document.getElementById("card-help-text").textContent = entry.text || "";
  const listEl = document.getElementById("card-help-list");
  if (entry.items && entry.items.length) {
    listEl.innerHTML = entry.items
      .map(
        (item) => `<div class="card-help-item">
          <strong>${escapeHtml(item.name)}</strong>
          <span>${escapeHtml(item.text)}</span>
          ${item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.label || "Learn more ↗")}</a>` : ""}
        </div>`,
      )
      .join("");
    listEl.hidden = false;
  } else {
    listEl.innerHTML = "";
    listEl.hidden = true;
  }
  const link = document.getElementById("card-help-link");
  const linkLabel = document.getElementById("card-help-link-label");
  if (entry.url) {
    link.href = entry.url;
    linkLabel.textContent = entry.label || "Learn more on Nandland";
    link.hidden = false;
  } else {
    link.hidden = true;
  }
  pop.hidden = false;
  button.setAttribute("aria-expanded", "true");
  const width = Math.min(330, window.innerWidth - 16);
  pop.style.width = `${width}px`;
  const rect = button.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  const top = rect.bottom + 4;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  const height = pop.offsetHeight;
  if (top + height > window.innerHeight - 8) {
    pop.style.top = `${Math.max(8, rect.top - height - 4)}px`;
  }
}

function setUtilizationOpen(open, isBuilding = false) {
  const panel = document.getElementById("util-panel");
  const btn = document.getElementById("btn-util");
  const label = document.getElementById("btn-util-label");
  const heading = document.getElementById("util-heading");
  panel.hidden = !open;
  panel.classList.toggle("building", Boolean(isBuilding));
  if (open || lastStats) btn.hidden = false;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  label.textContent = open ? "Hide utilization" : "Show utilization";
  heading.textContent = isBuilding ? "Utilization & Timing · Building…" : "Utilization & Timing";
  if (!open) hideCardHelp();
  editor.refresh();
  drawWaveform();
}

function resetUtilizationHidden() {
  document.getElementById("util-panel").hidden = true;
  document.getElementById("util-panel").classList.remove("building");
  const btn = document.getElementById("btn-util");
  btn.hidden = true;
  btn.setAttribute("aria-expanded", "false");
  btn.title = "";
  document.getElementById("btn-util-label").textContent = "Show utilization";
  document.getElementById("util-dot").className = "util-dot";
  hideCardHelp();
}

function updateUtilSummary(stats, timing, isBuilding = false) {
  const btn = document.getElementById("btn-util");
  const label = document.getElementById("btn-util-label");
  const dot = document.getElementById("util-dot");
  const isOpen = !document.getElementById("util-panel").hidden;
  if (isBuilding) {
    btn.hidden = false;
    label.textContent = isOpen ? "Hide utilization" : "Show utilization";
    btn.title = "Building…";
    dot.className = "util-dot";
    return;
  }
  if (!stats || stats.lut4_used == null) return;
  btn.hidden = false;
  const fmax = timing && typeof timing.fmax_mhz === "number"
    ? timing.fmax_mhz
    : typeof stats.fmax_mhz === "number"
      ? stats.fmax_mhz
      : null;
  const meets = timing ? Boolean(timing.meets_timing) : fmax != null ? fmax >= currentLimits().fmax_target_mhz : null;
  const parts = [`${stats.lut4_used} LUT`];
  if (fmax != null) parts.push(`${fmax.toFixed(1)} MHz`);
  label.textContent = isOpen ? "Hide utilization" : "Show utilization";
  btn.title = parts.join(" · ");
  dot.className = meets === true ? "util-dot pass" : meets === false ? "util-dot fail" : "util-dot";
}

function renderStats(stats, timing) {
  const lim = currentLimits();
  const data = stats || {};
  lastStats = stats || null;
  lastTiming = timing || null;
  hideCardHelp();
  document.getElementById("cards").innerHTML = [
    card("LUT4", data.lut4_used, data.lut4_max || lim.lut4_max, prevStats && prevStats.lut4_used),
    card("Flip-Flops", data.dff_used, data.dff_max || lim.dff_max, prevStats && prevStats.dff_used),
    card("BRAM", data.bram_used, data.bram_max || lim.bram_max, prevStats && prevStats.bram_used),
    card("IO", data.io_used, data.io_max || lim.io_max, prevStats && prevStats.io_used),
    timingCard(data, timing),
  ].join("");
  updateUtilSummary(stats, timing, false);
}

/* ---------- Two-way interactive Board SVG, Package View, & Pull-ups ---------- */

function shortPin(port) {
  return port
    .replace(/^io_/, "")
    .replace(/^o_/, "")
    .replace(/^i_/, "")
    .replaceAll("_", " ");
}

function setPortHover(port, on) {
  for (const el of document.querySelectorAll(`[data-port="${port}"]`)) {
    el.classList.toggle("hot", on);
  }
  const infoEl = document.getElementById("board-hover-info");
  if (on && pinLookup.has(port)) {
    const info = pinLookup.get(port);
    const flags = [info.used ? "USED" : "UNUSED", info.pullup ? "pull-up ON" : ""].filter(Boolean).join(" · ");
    const pkg = activeBoard ? activeBoard.package.toUpperCase() : "VQ100";
    infoEl.textContent = `${port} · ${pkg} pin ${info.pin} · ${info.group} · ${flags}`;
  } else if (!on) {
    infoEl.textContent = "Hover any part or pin to inspect · Pinch to zoom";
  }
}

async function togglePullup(port) {
  const current = new Set(projectMeta.pullups || []);
  if (current.has(port)) current.delete(port);
  else current.add(port);
  projectMeta.pullups = [...current];
  await post({ action: "meta", pullups: projectMeta.pullups });
  await refreshPinout();
  showToast(`${port} pull-up ${current.has(port) ? "enabled" : "disabled"}`);
}

function wireSvgMarks(rootSvg) {
  for (const mark of rootSvg.querySelectorAll(".mark[data-port]")) {
    const port = mark.dataset.port;
    mark.addEventListener("mouseenter", () => setPortHover(port, true));
    mark.addEventListener("mouseleave", () => setPortHover(port, false));
  }
}

function renderPinout(groups, unmapped) {
  lastPinoutGroups = groups || [];
  pinLookup.clear();
  const root = document.getElementById("pinout");
  root.innerHTML = "";

  const usedPorts = new Set();
  for (const group of lastPinoutGroups) {
    for (const pin of group.pins) {
      pinLookup.set(pin.port, { ...pin, group: group.name });
      if (pin.used) usedPorts.add(pin.port);
    }
  }
  for (const mark of document.querySelectorAll("#board-svg .mark[data-port]")) {
    const isUsed = usedPorts.has(mark.dataset.port);
    mark.classList.toggle("used", isUsed);
    mark.classList.toggle("unused", !isUsed);
  }
  renderGenericBoardSvg(activeBoard, lastPinoutGroups);
  renderPackageSvg(activeBoard, lastPinoutGroups);

  const bad = unmapped || [];
  const pill = document.getElementById("unmapped-pill");
  const banner = document.getElementById("unmapped-banner");
  if (bad.length) {
    pill.hidden = false;
    pill.textContent = `${bad.length} unmapped port${bad.length === 1 ? "" : "s"}`;
    banner.hidden = false;
    const bname = activeBoard ? activeBoard.short_name : "board";
    banner.innerHTML = `<strong>No pin match on ${escapeHtml(bname)}:</strong> ${bad.map((p) => `<code>${escapeHtml(p)}</code>`).join(", ")}. Check spelling and capitalization against the board pins below.`;
  } else {
    pill.hidden = true;
    banner.hidden = true;
  }

  for (const group of lastPinoutGroups) {
    const block = document.createElement("div");
    block.className = "group";
    const title = document.createElement("h3");
    title.textContent = group.name;
    block.appendChild(title);
    const pins = document.createElement("div");
    pins.className = "pins";

    for (const pin of group.pins) {
      const chip = document.createElement("span");
      chip.className = pin.used ? "pin-chip" : "pin-chip unused";
      chip.dataset.port = pin.port;

      const label = document.createElement("span");
      label.className = "pin-label";
      label.tabIndex = 0;
      label.title = `${pin.port} · pin ${pin.pin} (${pin.used ? "used" : "unused"})`;
      const dot = document.createElement("span");
      dot.className = "pin-dot";
      dot.setAttribute("aria-hidden", "true");
      const nameSpan = document.createElement("span");
      nameSpan.textContent = shortPin(pin.port);
      label.appendChild(dot);
      label.appendChild(nameSpan);
      label.onmouseenter = () => setPortHover(pin.port, true);
      label.onmouseleave = () => setPortHover(pin.port, false);
      label.onfocus = () => setPortHover(pin.port, true);
      label.onblur = () => setPortHover(pin.port, false);
      chip.appendChild(label);

      if (pin.pullup_eligible) {
        const pu = document.createElement("button");
        pu.type = "button";
        pu.className = pin.pullup ? "pu-btn on" : "pu-btn";
        pu.textContent = "PU";
        pu.title = `Toggle internal iCE40 pull-up (-pullup yes) for ${pin.port}`;
        pu.onclick = (event) => {
          event.stopPropagation();
          togglePullup(pin.port);
        };
        chip.appendChild(pu);
      }

      pins.appendChild(chip);
    }
    block.appendChild(pins);
    root.appendChild(block);
  }
}

let pinoutTimer = null;
function schedulePinout() {
  clearTimeout(pinoutTimer);
  pinoutTimer = setTimeout(refreshPinout, 220);
}

async function refreshPinout() {
  remember();
  const payload = [...files.entries()].map(([name, content]) => ({ name, content }));
  try {
    const body = await apiPost("/api/pinout", {
      files: payload,
      top: projectMeta.top || null,
      project: currentProject,
      pullups: projectMeta.pullups,
      board: activeBoard ? activeBoard.id : projectMeta.board,
    });
    if (body.board && (!activeBoard || body.board.id !== activeBoard.id)) {
      applyBoardProfile(body.board);
    }
    detectedTop = body.detected_top || null;
    renderTopOptions(body.modules || []);
    renderPinout(body.groups || [], body.unmapped || []);
  } catch (_err) {
    /* keep last pinout on transient error */
  }
}

function setPinoutOpen(open) {
  const wrap = document.querySelector(".pinout-wrap");
  const button = document.getElementById("btn-pinout");
  const label = document.getElementById("btn-pinout-label");
  const split = document.getElementById("split-right");
  wrap.hidden = !open;
  split.hidden = !open;
  button.setAttribute("aria-expanded", open ? "true" : "false");
  label.textContent = open ? "Hide hardware view" : "Show hardware view";
  document.querySelector(".right").classList.toggle("pinout-open", open);
  if (!open) {
    document.getElementById("resources-pane").style.height = "";
  }
  editor.refresh();
  drawWaveform();
  if (open && activeHwView === "floorplan") requestAnimationFrame(drawFloorplan);
}

/* ---------- Fast batched colored log viewer ---------- */

function classifyLogLine(line) {
  if (line.startsWith("$ ")) return "cmd";
  if (/\bERROR\b|:\s*error:/i.test(line) || /\bFAIL\b/.test(line)) return "err";
  if (/\bWarning\b|:\s*warning:/i.test(line)) return "warn";
  if (/^(Built |Flashed |Simulated |Flash verified |Erased )/.test(line) || /\bPASS\b/.test(line)) return "ok";
  return "";
}

function clearLogs() {
  logQueue = [];
  logLineCount = 0;
  document.getElementById("log").replaceChildren();
}

function flushLogs() {
  logFlushScheduled = false;
  if (!logQueue.length) return;
  const view = document.getElementById("log");
  const filter = (document.getElementById("log-filter").value || "").toLowerCase();
  const batch = logQueue;
  logQueue = [];

  const frag = document.createDocumentFragment();
  for (const line of batch) {
    const div = document.createElement("div");
    const cls = classifyLogLine(line);
    div.className = cls ? `log-line ${cls}` : "log-line";
    div.textContent = line;
    if (filter && !line.toLowerCase().includes(filter)) div.hidden = true;
    frag.appendChild(div);
    logLineCount += 1;
  }
  view.appendChild(frag);
  while (logLineCount > 4000 && view.firstChild) {
    view.removeChild(view.firstChild);
    logLineCount -= 1;
  }
  view.scrollTop = view.scrollHeight;
}

function appendLog(line) {
  logQueue.push(String(line));
  if (!logFlushScheduled) {
    logFlushScheduled = true;
    requestAnimationFrame(flushLogs);
  }
}

function applyLogFilter() {
  const filter = (document.getElementById("log-filter").value || "").toLowerCase();
  const view = document.getElementById("log");
  for (const child of view.children) {
    child.hidden = Boolean(filter) && !child.textContent.toLowerCase().includes(filter);
  }
}

/* ---------- Pipeline stepper, elapsed timer, & progress bar ---------- */

function startOpTimer() {
  stopOpTimer();
  opStartTs = performance.now();
  const el = document.getElementById("progress-timer");
  el.textContent = "0.0s";
  opTimerId = setInterval(() => {
    el.textContent = `${((performance.now() - opStartTs) / 1000).toFixed(1)}s`;
  }, 100);
}

function stopOpTimer() {
  if (opTimerId) {
    clearInterval(opTimerId);
    opTimerId = null;
  }
  if (opStartTs != null) {
    document.getElementById("progress-timer").textContent = `${((performance.now() - opStartTs) / 1000).toFixed(1)}s`;
    opStartTs = null;
  }
}

function updateFirstStageMarker() {
  let seenFirst = false;
  for (const el of document.querySelectorAll("#stages .stage")) {
    const isFirst = !el.hidden && !seenFirst;
    el.classList.toggle("first-stage", isFirst);
    if (isFirst) seenFirst = true;
  }
}

function resetPipeline(mode) {
  const strip = document.getElementById("pipeline-strip");
  strip.hidden = false;
  const isSim = mode === "sim";
  const isFlashOnly = mode === "flash";
  for (const el of document.querySelectorAll("#stages .stage")) {
    const st = el.dataset.stage;
    el.className = "stage";
    if (isSim) el.hidden = st !== "sim";
    else if (isFlashOnly) el.hidden = st !== "flash";
    else el.hidden = st === "sim" || (st === "flash" && mode === "build");
  }
  updateFirstStageMarker();
  startOpTimer();
  setProgress(2, isSim ? "Starting simulation…" : isFlashOnly ? "Starting flash…" : "Starting build…", "");
}

function setStageStatus(stage, status) {
  const strip = document.getElementById("pipeline-strip");
  strip.hidden = false;
  const el = document.querySelector(`#stages .stage[data-stage="${stage}"]`);
  if (el) {
    el.hidden = false;
    el.className = `stage ${status}`;
    updateFirstStageMarker();
  }
  if (status === "running") {
    const base = Math.max(5, (STAGE_PROGRESS[stage] || 30) - 15);
    setProgress(base, `Running ${stage}…`, "");
  } else if (status === "done") {
    const pct = STAGE_PROGRESS[stage] || 100;
    setProgress(pct, `${stage} complete`, pct >= 95 ? "ok" : "");
  } else if (status === "error") {
    setProgress(100, `${stage} failed`, "err");
  } else if (status === "cancelled") {
    setProgress(0, "Cancelled", "");
  }
}

function setProgress(percent, note, tone) {
  const fill = document.getElementById("progress-fill");
  const label = document.getElementById("progress-note");
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  fill.style.width = `${clamped}%`;
  fill.className = tone || "";
  label.textContent = note ? `${Math.round(clamped)}% · ${note}` : `${Math.round(clamped)}%`;
}

/* ---------- UART console ---------- */

function formatTime(date) {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  const s = String(date.getSeconds()).padStart(2, "0");
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  return `${h}:${m}:${s}.${ms}`;
}

function renderUart() {
  const view = document.getElementById("uart");
  const frag = document.createDocumentFragment();
  for (const entry of uartEntries) {
    const span = document.createElement("span");
    const block = uartTimestamps || uartHex;
    span.className = `uart-entry ${entry.dir === "tx" ? "tx" : "rx"}${block ? " block" : ""}`;
    if (uartTimestamps) {
      const ts = document.createElement("span");
      ts.className = "uart-ts";
      ts.textContent = `[${entry.ts}] ${entry.dir.toUpperCase()}`;
      span.appendChild(ts);
    } else if (uartHex) {
      const tag = document.createElement("span");
      tag.className = "uart-ts";
      tag.textContent = `${entry.dir.toUpperCase()}:`;
      span.appendChild(tag);
    }
    const content = uartHex
      ? entry.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ")
      : entry.bytes
          .map((b) => ((b >= 32 && b < 127) || b === 10 || b === 13 || b === 9 ? String.fromCharCode(b) : "."))
          .join("");
    span.appendChild(document.createTextNode(content));
    frag.appendChild(span);
  }
  view.replaceChildren(frag);
  if (uartAutoScroll) view.scrollTop = view.scrollHeight;
}

function appendUart(message) {
  const dir = message.dir === "tx" ? "tx" : "rx";
  const bytes = [];
  if (message.hex) {
    for (const part of String(message.hex).trim().split(/\s+/)) {
      if (part) bytes.push(parseInt(part, 16) & 0xff);
    }
  } else {
    const text = message.text || "";
    for (let i = 0; i < text.length; i += 1) bytes.push(text.charCodeAt(i) & 0xff);
  }
  if (!bytes.length) return;
  uartEntries.push({ dir, bytes, ts: formatTime(new Date()) });
  while (uartEntries.length > 2000) uartEntries.shift();
  renderUart();
}

function updateUartStatus(message) {
  uartPaused = Boolean(message.paused);
  const statusEl = document.getElementById("uart-status");
  const btn = document.getElementById("uart-conn");
  if (uartPaused) {
    statusEl.textContent = "Disconnected (paused)";
    btn.textContent = "Connect";
  } else if (message.open) {
    statusEl.textContent = `${message.port} @ ${message.baud}`;
    btn.textContent = "Disconnect";
  } else {
    statusEl.textContent = `Channel B idle (${message.baud})`;
    btn.textContent = "Disconnect";
  }
}

/* ---------- Console tabs ---------- */

function showConsole(which) {
  const panes = [
    ["log", "tab-log", "log-panel"],
    ["uart", "tab-uart", "uart-panel"],
    ["wave", "tab-wave", "wave-panel"],
  ];
  const resolved = which === "problems" ? "log" : which;
  for (const [id, tabId, panelId] of panes) {
    const on = resolved === id;
    document.getElementById(panelId).hidden = !on;
    const tab = document.getElementById(tabId);
    tab.classList.toggle("on", on);
    tab.setAttribute("aria-selected", on ? "true" : "false");
  }
  if (resolved === "wave") requestAnimationFrame(drawWaveform);
}

/* ---------- Build, Simulate, Flash, Erase, Cancel ---------- */

function setBusy(value, allowCancel = false) {
  busy = value;
  document.getElementById("btn-sim").disabled = value;
  document.getElementById("btn-build").disabled = value;
  document.getElementById("btn-flash").disabled = value;
  document.getElementById("btn-erase").disabled = value;
  document.getElementById("btn-board-picker").disabled = value;
  document.getElementById("btn-cancel").disabled = !(value && allowCancel);
}

function currentFilePayload() {
  remember();
  return [...files.entries()].map(([name, content]) => ({ name, content }));
}

async function build(andFlash) {
  if (busy) return;
  showConsole("log");
  remember();
  if (!active || files.size === 0) {
    appendLog("Choose a template or create a file first.");
    return;
  }
  if (!document.getElementById("log-keep").checked) clearLogs();
  resetPipeline(andFlash ? "build_flash" : "build");
  setUtilizationOpen(true, true);
  updateUtilSummary(null, null, true);
  setBusy(true, true);
  appendLog(andFlash ? "Build and program" : "Build and check timing");

  try {
    const body = await apiPost("/api/build", {
      files: currentFilePayload(),
      top: projectMeta.top || null,
      project: currentProject,
      pullups: projectMeta.pullups,
      board: activeBoard ? activeBoard.id : projectMeta.board,
    });
    if (body.status === 409) {
      appendLog(`ERROR: ${body.detail || "Build already running."}`);
      return;
    }
    for (const [name, content] of files.entries()) savedContent.set(name, content);
    renderFiles();
    updateStatusBar();

    if (body.ok && lastStats && lastStats.lut4_used != null) {
      prevStats = { ...lastStats };
    }
    if (body.floorplan) {
      floorplanData = body.floorplan;
      drawFloorplan();
    }
    if (body.schematic) {
      schematicData = body.schematic;
      renderSchematicSvg();
    }
    renderStats(body.stats, body.timing);
    setUtilizationOpen(true, false);
    renderProblems([...(body.errors || []), ...(body.warnings || [])]);

    if (!body.ok) {
      appendLog(body.message || body.detail || "Build failed");
      if (!body.cancelled && (body.errors || []).length) showConsole("problems");
      return;
    }
    setHasBitstream(true);
    appendLog(body.message || "Build finished");
    if (!andFlash) {
      setProgress(100, "Build succeeded", "ok");
      return;
    }
    setBusy(true, false);
    await flashProgram();
  } catch (error) {
    appendLog(`ERROR: ${error}`);
    setProgress(100, "Error", "err");
  } finally {
    document.getElementById("util-panel").classList.remove("building");
    document.getElementById("util-heading").textContent = "Utilization & Timing";
    stopOpTimer();
    setBusy(false, false);
  }
}

async function flashProgram() {
  const body = await apiPost("/api/flash", {
    bin_file: "top.bin",
    project: currentProject,
    board: activeBoard ? activeBoard.id : projectMeta.board,
    action: "program",
  });
  if (!body.ok) {
    appendLog(`ERROR: ${body.message || body.detail || "Flash failed"}`);
    setProgress(100, "Flash failed", "err");
    return false;
  }
  setProgress(100, `Verified ${body.bytes} B (${body.jedec_name})`, "ok");
  appendLog(`Flashed ${body.bytes} bytes (${body.jedec_name}), CDONE high.`);
  return true;
}

async function flashOnly() {
  if (busy || !hasBitstream) return;
  showConsole("log");
  if (!document.getElementById("log-keep").checked) clearLogs();
  resetPipeline("flash");
  setBusy(true, false);
  appendLog("Flash existing bitstream (top.bin)");
  try {
    await flashProgram();
  } catch (error) {
    appendLog(`ERROR: ${error}`);
  } finally {
    document.getElementById("util-panel").classList.remove("building");
    document.getElementById("util-heading").textContent = "Utilization & Timing";
    stopOpTimer();
    setBusy(false, false);
  }
}

async function eraseFlash() {
  if (busy) return;
  setSettingsOpen(false);
  const ok = await openConfirmModal({
    title: "Erase SPI Flash?",
    message: "This wipes the flash memory on your connected board. The FPGA stays blank until you program it again.",
    confirmText: "Erase Flash",
    danger: true,
  });
  if (!ok) return;
  showConsole("log");
  if (!document.getElementById("log-keep").checked) clearLogs();
  resetPipeline("flash");
  setBusy(true, false);
  appendLog("Erasing SPI flash…");
  try {
    const body = await apiPost("/api/flash", {
      action: "erase",
      sectors: 1,
      project: currentProject,
      board: activeBoard ? activeBoard.id : projectMeta.board,
    });
    if (!body.ok) {
      appendLog(`ERROR: ${body.message || body.detail || "Erase failed"}`);
      setProgress(100, "Erase failed", "err");
    } else {
      setProgress(100, `Erased (${body.jedec_name})`, "ok");
      appendLog(`Erased ${body.sectors_erased} sector(s) on ${body.jedec_name}.`);
    }
  } catch (error) {
    appendLog(`ERROR: ${error}`);
  } finally {
    document.getElementById("util-panel").classList.remove("building");
    document.getElementById("util-heading").textContent = "Utilization & Timing";
    stopOpTimer();
    setBusy(false, false);
  }
}

async function runSimulate() {
  if (busy) return;
  showConsole("log");
  remember();
  if (!active || files.size === 0) {
    appendLog("Open or create a testbench first.");
    return;
  }
  if (!document.getElementById("log-keep").checked) clearLogs();
  resetPipeline("sim");
  setBusy(true, true);
  const stopNs = savedSimStop();
  appendLog(`Simulate (${stopNs} ns)`);

  try {
    const body = await apiPost("/api/simulate", {
      files: currentFilePayload(),
      top: projectMeta.top || null,
      project: currentProject,
      stop_time_ns: stopNs,
    });
    if (body.status === 409) {
      appendLog(`ERROR: ${body.detail || "Another operation is running."}`);
      return;
    }
    renderProblems([...(body.errors || []), ...(body.warnings || [])]);
    if (!body.ok) {
      appendLog(`ERROR: ${body.message || body.detail || "Simulation failed"}`);
      setProgress(100, "Simulation failed", "err");
      if (!body.cancelled && (body.errors || []).length) showConsole("problems");
      return;
    }
    setProgress(100, `Simulated (${body.simulator})`, "ok");
    appendLog(body.message || "Simulation complete");
    loadWaveform(body.vcd, body.simulator);
    showConsole("wave");
  } catch (error) {
    appendLog(`ERROR: ${error}`);
    setProgress(100, "Simulation error", "err");
  } finally {
    document.getElementById("util-panel").classList.remove("building");
    document.getElementById("util-heading").textContent = "Utilization & Timing";
    stopOpTimer();
    setBusy(false, false);
  }
}

async function cancelActiveOp() {
  try {
    await apiPost("/api/build/cancel", {});
    showToast("Cancelling operation…");
  } catch (_err) {
    /* ignore */
  }
}

/* ---------- Virtual Board Live Simulation Playback ---------- */

function clearVirtualBoardSim() {
  for (const el of document.querySelectorAll(".mark.sim-on")) {
    el.classList.remove("sim-on");
  }
}

function updateVirtualBoardAt(time) {
  if (!waveData || !activeBoard) return;
  const sigByLower = new Map();
  for (const sig of waveData.signals || []) {
    const shortName = (sig.short || sig.name).replace(/\[.*\]$/, "").toLowerCase();
    if (!sigByLower.has(shortName)) sigByLower.set(shortName, sig);
  }

  const widgets = activeBoard.sim_widgets || {};
  const allWidgets = [
    ...(widgets.leds || []),
    ...(widgets.segments || []),
    ...(widgets.switches || []),
  ];

  const activeSvg = activeBoard.board_svg === "goboard"
    ? document.getElementById("board-svg")
    : document.getElementById("generic-board-svg");
  if (!activeSvg) return;

  for (const w of allWidgets) {
    const sig = sigByLower.get(w.port.toLowerCase());
    const el = activeSvg.querySelector(`.mark[data-port="${w.port}"]`);
    if (!el) continue;
    if (!sig) {
      el.classList.remove("sim-on");
      continue;
    }
    const raw = String(valueAtTime(sig.changes, time) ?? "").toLowerCase();
    const lit = w.active_low ? raw === "0" : raw === "1";
    el.classList.toggle("sim-on", lit);
  }

  const end = Math.max(1, waveData.end_time || 1);
  const scrubber = document.getElementById("sim-scrubber");
  scrubber.value = String(Math.round((Math.max(0, Math.min(end, time)) / end) * 1000));
  document.getElementById("sim-play-time").textContent = formatAxisTime(time);
}

function setSimPlaying(playing) {
  if (!waveData) playing = false;
  simPlaying = playing;
  const boardBtn = document.getElementById("sim-play-btn");
  const waveBtn = document.getElementById("wave-play");
  const waveLbl = document.getElementById("wave-play-label");
  boardBtn.innerHTML = playing ? ICO_PAUSE : ICO_PLAY;
  waveBtn.firstElementChild.outerHTML = playing ? ICO_PAUSE : ICO_PLAY;
  waveLbl.textContent = playing ? "Pause" : "Play";

  if (playing) {
    if (document.querySelector(".pinout-wrap").hidden) setPinoutOpen(true);
    setHwView("board");
    simLastFrameTs = performance.now();
    const tick = (now) => {
      if (!simPlaying || !waveData) return;
      const dtSec = Math.min(0.1, (now - simLastFrameTs) / 1000);
      simLastFrameTs = now;
      const speed = Number(document.getElementById("sim-play-speed").value) || 1;
      const end = Math.max(1, waveData.end_time || 1);
      // Full simulation sweep takes ~6 seconds at 1x speed
      const step = (end / 6) * dtSec * speed;
      waveCursorA = ((waveCursorA || 0) + step) % end;
      updateWaveCursorInfo();
      updateVirtualBoardAt(waveCursorA);
      drawWaveform();
      simRafId = requestAnimationFrame(tick);
    };
    simRafId = requestAnimationFrame(tick);
  } else if (simRafId) {
    cancelAnimationFrame(simRafId);
    simRafId = null;
  }
}

/* ---------- Waveform Viewer Pro (Dual Cursor Δt, Roles, Snap, Minimap) ---------- */

function signalColorVar(sig) {
  const n = (sig.short || sig.name).toLowerCase();
  if (n.includes("clk") || n.includes("clock")) return "--cyan";
  if (n.startsWith("i_") || n.includes("sw") || n.includes("rx")) return "--blue";
  if (n.startsWith("o_") || n.includes("led") || n.includes("seg") || n.includes("tx")) return "--green";
  return sig.width > 1 ? "--amber" : "--purple";
}

function formatBusValue(raw, width, radix) {
  if (raw == null) return "—";
  const str = String(raw).toLowerCase();
  if (width <= 1) return str;
  if (/[^01]/.test(str)) return str;
  const val = BigInt(`0b${str}`);
  if (radix === "dec") return val.toString(10);
  if (radix === "bin") return str.padStart(width, "0");
  const hexDigits = Math.ceil(width / 4);
  return "0x" + val.toString(16).toUpperCase().padStart(hexDigits, "0");
}

function valueAtTime(changes, time) {
  if (!changes || !changes.length) return null;
  let lo = 0;
  let hi = changes.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (changes[mid][0] <= time) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best === -1 ? null : changes[best][1];
}

function formatAxisTime(rawTicks) {
  if (!waveData) return "";
  const val = rawTicks / (waveData.unit_divisor || 1);
  const abs = Math.abs(val);
  const rounded = abs >= 100 ? val.toFixed(0) : abs >= 10 ? val.toFixed(1) : val.toFixed(2);
  return `${rounded} ${waveData.display_unit || "ns"}`;
}

function formatDeltaFreq(dtTicks) {
  if (!waveData || dtTicks <= 0) return "";
  const nsDivisor = waveData.display_unit === "us"
    ? (waveData.unit_divisor || 1) / 1000
    : waveData.display_unit === "ms"
      ? (waveData.unit_divisor || 1) / 1e6
      : waveData.display_unit === "ps"
        ? (waveData.unit_divisor || 1) * 1000
        : waveData.display_unit === "fs"
          ? (waveData.unit_divisor || 1) * 1e6
          : waveData.unit_divisor || 1;
  const dtNs = dtTicks / Math.max(1e-9, nsDivisor);
  if (dtNs <= 0) return "";
  const mhz = 1000 / dtNs;
  if (mhz >= 1) return `${mhz.toFixed(2)} MHz`;
  const khz = mhz * 1000;
  return `${khz.toFixed(1)} kHz`;
}

function snapTimeToEdge(rawTime, widthPx) {
  if (!waveSnap || !waveData) return rawTime;
  const span = Math.max(1, waveViewEnd - waveViewStart);
  const tol = (8 / Math.max(1, widthPx)) * span;
  let best = rawTime;
  let bestDist = tol;
  for (const sig of visibleWaveSignals()) {
    for (const [t] of sig.changes || []) {
      const dist = Math.abs(t - rawTime);
      if (dist < bestDist) {
        bestDist = dist;
        best = t;
      }
    }
  }
  return best;
}

function loadWaveform(vcd, simulator) {
  setSimPlaying(false);
  clearVirtualBoardSim();
  waveData = vcd;
  waveSelected = (vcd && vcd.signals ? vcd.signals : []).map((s) => s.name);
  waveViewStart = 0;
  waveViewEnd = Math.max(1, (vcd && vcd.end_time) || 1);
  waveCursorA = 0;
  waveCursorB = null;
  const hasSigs = Boolean(vcd && (vcd.signals || []).length);
  document.getElementById("sim-play-bar").hidden = !hasSigs;
  document.getElementById("wave-signals-btn").disabled = !hasSigs;
  renderWaveSignalList();
  updateWaveCursorInfo(simulator);
  updateVirtualBoardAt(0);
  requestAnimationFrame(drawWaveform);
}

function visibleWaveSignals() {
  if (!waveData || !waveData.signals) return [];
  const byName = new Map(waveData.signals.map((s) => [s.name, s]));
  return waveSelected.map((n) => byName.get(n)).filter(Boolean);
}

function updateWaveSignalsButton() {
  const btn = document.getElementById("wave-signals-btn");
  const lbl = document.getElementById("wave-signals-btn-label");
  if (!waveData || !(waveData.signals || []).length) {
    btn.disabled = true;
    lbl.textContent = "Signals";
    return;
  }
  btn.disabled = false;
  const shown = visibleWaveSignals().length;
  const total = waveData.signals.length;
  lbl.textContent = `Signals (${shown}/${total})`;
}

function removeWaveSignal(sigName) {
  waveSelected = waveSelected.filter((n) => n !== sigName);
  renderWaveSignalList();
  updateWaveCursorInfo();
  drawWaveform();
  if (!document.getElementById("wave-signals-modal-backdrop").hidden) {
    renderWaveSignalPicker();
  }
}

function addWaveSignal(sigName) {
  if (!waveSelected.includes(sigName)) {
    waveSelected.push(sigName);
  }
  renderWaveSignalList();
  updateWaveCursorInfo();
  drawWaveform();
  if (!document.getElementById("wave-signals-modal-backdrop").hidden) {
    renderWaveSignalPicker();
  }
}

function toggleWaveSignal(sigName) {
  if (waveSelected.includes(sigName)) removeWaveSignal(sigName);
  else addWaveSignal(sigName);
}

function moveWaveSignal(sigName, delta) {
  const idx = waveSelected.indexOf(sigName);
  const next = idx + delta;
  if (idx < 0 || next < 0 || next >= waveSelected.length) return;
  const copy = [...waveSelected];
  [copy[idx], copy[next]] = [copy[next], copy[idx]];
  waveSelected = copy;
  renderWaveSignalList();
  drawWaveform();
}

function showAllWaveSignals() {
  if (!waveData || !(waveData.signals || []).length) return;
  waveSelected = waveData.signals.map((s) => s.name);
  renderWaveSignalList();
  updateWaveCursorInfo();
  drawWaveform();
  if (!document.getElementById("wave-signals-modal-backdrop").hidden) {
    renderWaveSignalPicker();
  }
}

function isBoardIoSignal(sig) {
  const leaf = (sig.short || sig.name).toLowerCase();
  for (const port of pinLookup.keys()) {
    const p = port.toLowerCase();
    if (leaf === p || leaf.endsWith(`_${p}`) || p.endsWith(`_${leaf}`)) return true;
  }
  return /^(i_|o_|io_)/.test(leaf) || /(clk|led|switch|sw|seg|uart|vga|pmod)/.test(leaf);
}

function openWaveSignalsModal() {
  if (!waveData || !(waveData.signals || []).length) return;
  const search = document.getElementById("wave-sig-search");
  search.value = "";
  renderWaveSignalPicker();
  document.getElementById("wave-signals-modal-backdrop").hidden = false;
  requestAnimationFrame(() => search.focus());
}

function closeWaveSignalsModal() {
  document.getElementById("wave-signals-modal-backdrop").hidden = true;
}

function renderWaveSignalPicker() {
  const container = document.getElementById("wave-sig-picker-list");
  const summary = document.getElementById("wave-sig-picker-summary");
  container.innerHTML = "";
  if (!waveData || !(waveData.signals || []).length) return;

  const query = (document.getElementById("wave-sig-search").value || "").trim().toLowerCase();
  const selectedSet = new Set(waveSelected);
  const grouped = new Map();
  let matchCount = 0;

  for (const sig of waveData.signals) {
    if (query && !sig.name.toLowerCase().includes(query) && !(sig.short || "").toLowerCase().includes(query)) {
      continue;
    }
    matchCount += 1;
    const scopeKey = sig.scope || "Top Level";
    if (!grouped.has(scopeKey)) grouped.set(scopeKey, []);
    grouped.get(scopeKey).push(sig);
  }

  if (matchCount === 0) {
    const empty = document.createElement("div");
    empty.className = "problems-empty";
    empty.textContent = "No signals match that filter.";
    container.appendChild(empty);
  } else {
    for (const [scopeName, sigs] of grouped.entries()) {
      const heading = document.createElement("div");
      heading.className = "wave-scope-heading";
      heading.textContent = scopeName;
      container.appendChild(heading);

      for (const sig of sigs) {
        const added = selectedSet.has(sig.name);
        const row = document.createElement("div");
        row.className = added ? "wave-picker-row added" : "wave-picker-row";

        const swatch = document.createElement("span");
        swatch.className = "wave-sig-swatch";
        swatch.style.background = `var(${signalColorVar(sig)})`;

        const name = document.createElement("span");
        name.className = "wave-picker-name";
        name.textContent = sig.short || sig.name;
        name.title = sig.name;

        const widthTag = document.createElement("span");
        widthTag.className = "wave-sig-width";
        widthTag.textContent = sig.width > 1 ? `[${sig.width - 1}:0]` : "1b";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = added ? "wave-picker-toggle added" : "wave-picker-toggle";
        btn.textContent = added ? "Added ✓" : "+ Add";
        btn.onclick = () => toggleWaveSignal(sig.name);

        row.append(swatch, name, widthTag, btn);
        container.appendChild(row);
      }
    }
  }

  summary.textContent = `${visibleWaveSignals().length} of ${waveData.signals.length} signals shown`;
}

function renderWaveSignalList() {
  const list = document.getElementById("wave-signals");
  list.innerHTML = "";
  updateWaveSignalsButton();
  if (!waveData || !(waveData.signals || []).length) return;
  const sigs = visibleWaveSignals();
  if (!sigs.length) {
    const empty = document.createElement("div");
    empty.className = "wave-signals-empty";
    empty.textContent = 'No traces shown. Click "+ Signals" to add signals.';
    list.appendChild(empty);
    return;
  }
  for (const sig of sigs) {
    const row = document.createElement("div");
    row.className = "wave-sig-row";
    row.dataset.sig = sig.name;
    row.title = `${sig.name} (${sig.width} bit${sig.width === 1 ? "" : "s"})`;

    const swatch = document.createElement("span");
    swatch.className = "wave-sig-swatch";
    swatch.style.background = `var(${signalColorVar(sig)})`;

    const name = document.createElement("span");
    name.className = "wave-sig-name";
    name.textContent = sig.short || sig.name;

    const val = document.createElement("span");
    val.className = "wave-sig-val";
    val.dataset.sig = sig.name;
    val.textContent = formatBusValue(valueAtTime(sig.changes, waveCursorA || 0), sig.width, waveRadix);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "wave-sig-rm";
    rm.title = `Remove ${sig.short || sig.name} from waveform`;
    rm.setAttribute("aria-label", `Remove ${sig.short || sig.name}`);
    rm.innerHTML = ICO_X;
    rm.onclick = (e) => {
      e.stopPropagation();
      removeWaveSignal(sig.name);
    };

    row.append(swatch, name, val, rm);
    list.appendChild(row);
  }
}

function updateWaveCursorInfo(simLabel) {
  const el = document.getElementById("wave-cursor-info");
  if (!waveData) {
    el.textContent = "Run Simulate to inspect waveforms";
    return;
  }
  const aText = waveCursorA == null ? "—" : formatAxisTime(waveCursorA);
  let info = `A: ${aText}`;
  if (waveCursorB != null && waveCursorA != null) {
    const dt = Math.abs(waveCursorA - waveCursorB);
    const freq = formatDeltaFreq(dt);
    info += ` · B: ${formatAxisTime(waveCursorB)} · Δt: ${formatAxisTime(dt)}${freq ? ` (${freq})` : ""}`;
  } else {
    const total = (waveData.signals || []).length;
    const shown = visibleWaveSignals().length;
    const countStr = shown === total ? `${total}` : `${shown}/${total}`;
    info += ` · ${countStr} signal${total === 1 ? "" : "s"}${simLabel ? ` (${simLabel})` : ""}`;
  }
  el.textContent = info;

  for (const valEl of document.querySelectorAll("#wave-signals .wave-sig-val")) {
    const sig = (waveData.signals || []).find((s) => s.name === valEl.dataset.sig);
    if (sig) {
      valEl.textContent = formatBusValue(valueAtTime(sig.changes, waveCursorA || 0), sig.width, waveRadix);
    }
  }
}

function drawWaveformMinimap() {
  const canvas = document.getElementById("wave-minimap");
  if (!canvas || document.getElementById("wave-panel").hidden) return;
  const wrap = canvas.parentElement;
  const width = Math.max(80, wrap.clientWidth);
  const height = Math.max(16, wrap.clientHeight);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--panel").trim() || "#171b24";
  const amber = cs.getPropertyValue("--amber").trim() || "#e2a23a";
  const muted = cs.getPropertyValue("--muted").trim() || "#8b94a8";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  if (!waveData || !waveData.end_time) return;

  const end = Math.max(1, waveData.end_time);
  ctx.fillStyle = muted;
  ctx.globalAlpha = 0.28;
  for (const sig of visibleWaveSignals().slice(0, 8)) {
    for (const [t] of (sig.changes || []).slice(0, 200)) {
      const x = (t / end) * width;
      ctx.fillRect(x, 4, 1, height - 8);
    }
  }
  ctx.globalAlpha = 1;

  const x0 = (waveViewStart / end) * width;
  const x1 = (waveViewEnd / end) * width;
  ctx.fillStyle = "rgba(226, 162, 58, 0.22)";
  ctx.fillRect(x0, 2, Math.max(6, x1 - x0), height - 4);
  ctx.strokeStyle = amber;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x0 + 0.5, 2.5, Math.max(5, x1 - x0 - 1), height - 5);
}

function drawWaveform() {
  const canvas = document.getElementById("wave-canvas");
  if (!canvas || document.getElementById("wave-panel").hidden) return;
  const wrap = canvas.parentElement;
  const width = Math.max(100, wrap.clientWidth);
  const height = Math.max(80, wrap.clientHeight);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--console").trim() || "#0d1016";
  const zebra = cs.getPropertyValue("--panel").trim() || "#171b24";
  const line = cs.getPropertyValue("--line").trim() || "#2a3244";
  const muted = cs.getPropertyValue("--muted").trim() || "#8b94a8";
  const amber = cs.getPropertyValue("--amber").trim() || "#e2a23a";
  const cyan = cs.getPropertyValue("--cyan").trim() || "#2ac3de";
  const red = cs.getPropertyValue("--red").trim() || "#f07178";
  const textCol = cs.getPropertyValue("--text").trim() || "#e7ebf3";

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  if (!waveData || !(waveData.signals || []).length) {
    ctx.fillStyle = muted;
    ctx.font = "12px monospace";
    ctx.fillText("Click Simulate on a VHDL or Verilog testbench to inspect waveforms.", 14, 34);
    drawWaveformMinimap();
    return;
  }

  const rulerH = 24;
  const rowH = 30;
  const span = Math.max(1, waveViewEnd - waveViewStart);
  const timeToX = (t) => ((t - waveViewStart) / span) * width;

  // Time ruler & vertical grid
  ctx.fillStyle = line;
  ctx.fillRect(0, rulerH - 1, width, 1);
  ctx.font = "10.5px monospace";
  const ticks = Math.max(3, Math.min(10, Math.floor(width / 95)));
  for (let i = 0; i <= ticks; i += 1) {
    const t = waveViewStart + (span * i) / ticks;
    const x = Math.round(timeToX(t)) + 0.5;
    ctx.strokeStyle = line;
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    ctx.moveTo(x, rulerH);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = muted;
    ctx.fillText(formatAxisTime(t), Math.min(width - 56, x + 3), 15);
  }

  const sigs = visibleWaveSignals();
  if (!sigs.length) {
    ctx.fillStyle = muted;
    ctx.font = "12px monospace";
    ctx.fillText('No signals selected — click "+ Signals" above to add traces.', 14, rulerH + 26);
    drawWaveformMinimap();
    return;
  }
  const scrollY = document.getElementById("wave-signals").scrollTop || 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, rulerH, width, Math.max(0, height - rulerH));
  ctx.clip();

  sigs.forEach((sig, rowIdx) => {
    const top = rulerH + rowIdx * rowH - scrollY;
    const bottom = top + rowH;
    if (bottom < rulerH || top > height) return;

    if (rowIdx % 2 === 1) {
      ctx.fillStyle = zebra;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(0, top, width, rowH);
      ctx.globalAlpha = 1;
    }

    ctx.strokeStyle = line;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.moveTo(0, bottom - 0.5);
    ctx.lineTo(width, bottom - 0.5);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const changes = sig.changes || [];
    if (!changes.length) return;
    const yHigh = top + 6;
    const yMid = top + rowH / 2;
    const yLow = bottom - 6;
    const roleColor = cs.getPropertyValue(signalColorVar(sig)).trim() || "#3ecf8e";

    for (let i = 0; i < changes.length; i += 1) {
      const t0 = changes[i][0];
      const t1 = i + 1 < changes.length ? changes[i + 1][0] : Math.max(waveData.end_time, waveViewEnd);
      if (t1 < waveViewStart || t0 > waveViewEnd) continue;
      const x0 = Math.max(0, timeToX(t0));
      const x1 = Math.min(width, timeToX(t1));
      const raw = String(changes[i][1]).toLowerCase();

      if (sig.width <= 1) {
        const y = raw === "1" ? yHigh : raw === "0" ? yLow : yMid;
        ctx.strokeStyle = raw === "1" || raw === "0" ? roleColor : raw === "z" ? amber : red;
        ctx.lineWidth = 1.65;
        ctx.beginPath();
        if (i > 0 && t0 >= waveViewStart) {
          const prev = String(changes[i - 1][1]).toLowerCase();
          const prevY = prev === "1" ? yHigh : prev === "0" ? yLow : yMid;
          ctx.moveTo(x0, prevY);
          ctx.lineTo(x0, y);
        } else {
          ctx.moveTo(x0, y);
        }
        ctx.lineTo(x1, y);
        ctx.stroke();
      } else {
        const unknown = /[^01]/.test(raw);
        const slope = Math.min(4.5, (x1 - x0) / 3);
        ctx.strokeStyle = unknown ? red : roleColor;
        ctx.fillStyle = unknown ? "rgba(240, 113, 120, 0.14)" : "rgba(122, 162, 247, 0.12)";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(x0, yMid);
        ctx.lineTo(x0 + slope, yHigh);
        ctx.lineTo(x1 - slope, yHigh);
        ctx.lineTo(x1, yMid);
        ctx.lineTo(x1 - slope, yLow);
        ctx.lineTo(x0 + slope, yLow);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        const segW = x1 - x0;
        if (segW > 26) {
          const label = formatBusValue(raw, sig.width, waveRadix);
          ctx.fillStyle = textCol;
          ctx.font = "10.5px monospace";
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0 + 4, yHigh, Math.max(0, segW - 8), yLow - yHigh);
          ctx.clip();
          ctx.fillText(label, x0 + 6, yMid + 3.5);
          ctx.restore();
        }
      }
    }
  });
  ctx.restore();

  // Shaded delta span between Cursor A and Cursor B
  if (waveCursorA != null && waveCursorB != null) {
    const xa = Math.max(0, Math.min(width, timeToX(waveCursorA)));
    const xb = Math.max(0, Math.min(width, timeToX(waveCursorB)));
    ctx.fillStyle = "rgba(42, 195, 222, 0.10)";
    ctx.fillRect(Math.min(xa, xb), rulerH, Math.abs(xb - xa), height - rulerH);
  }

  // Cursor B (pinned)
  if (waveCursorB != null && waveCursorB >= waveViewStart && waveCursorB <= waveViewEnd) {
    const cx = Math.round(timeToX(waveCursorB)) + 0.5;
    ctx.strokeStyle = cyan;
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Cursor A (active)
  if (waveCursorA != null && waveCursorA >= waveViewStart && waveCursorA <= waveViewEnd) {
    const cx = Math.round(timeToX(waveCursorA)) + 0.5;
    ctx.strokeStyle = amber;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, height);
    ctx.stroke();
  }

  drawWaveformMinimap();
}

function zoomWave(factor, anchorFrac = 0.5) {
  if (!waveData) return;
  const end = Math.max(1, waveData.end_time || 1);
  const span = waveViewEnd - waveViewStart;
  const anchor = waveViewStart + span * anchorFrac;
  const nextSpan = Math.max(1, Math.min(end, span * factor));
  waveViewStart = Math.max(0, Math.min(end - nextSpan, anchor - nextSpan * anchorFrac));
  waveViewEnd = waveViewStart + nextSpan;
  drawWaveform();
}

/* ---------- Resizable splitters ---------- */

function applySavedLayout() {
  try {
    const saved = JSON.parse(storeGet(LAYOUT_KEY, "{}"));
    if (saved.filesWidth) document.getElementById("files-pane").style.width = `${saved.filesWidth}px`;
    if (saved.leftFlex) {
      document.getElementById("left-pane").style.flex = `0 0 ${saved.leftFlex}%`;
      document.getElementById("right-pane").style.flex = "1 1 0%";
    }
  } catch (_err) {
    /* ignore corrupt layout */
  }
}

function saveLayout(patch) {
  let current = {};
  try {
    current = JSON.parse(storeGet(LAYOUT_KEY, "{}"));
  } catch (_err) {
    current = {};
  }
  storeSet(LAYOUT_KEY, JSON.stringify({ ...current, ...patch }));
}

function setupSplitters() {
  const splitFiles = document.getElementById("split-files");
  const filesPane = document.getElementById("files-pane");
  splitFiles.addEventListener("mousedown", (startEvent) => {
    startEvent.preventDefault();
    splitFiles.classList.add("dragging");
    const startX = startEvent.clientX;
    const startW = filesPane.getBoundingClientRect().width;
    const onMove = (e) => {
      const next = Math.max(155, Math.min(360, startW + (e.clientX - startX)));
      filesPane.style.width = `${next}px`;
      editor.refresh();
    };
    const onUp = () => {
      splitFiles.classList.remove("dragging");
      saveLayout({ filesWidth: Math.round(filesPane.getBoundingClientRect().width) });
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  const splitMain = document.getElementById("split-main");
  const workspace = document.getElementById("workspace");
  const leftPane = document.getElementById("left-pane");
  const rightPane = document.getElementById("right-pane");
  splitMain.addEventListener("mousedown", (startEvent) => {
    startEvent.preventDefault();
    splitMain.classList.add("dragging");
    const rect = workspace.getBoundingClientRect();
    const onMove = (e) => {
      const pct = Math.max(30, Math.min(76, ((e.clientX - rect.left) / rect.width) * 100));
      leftPane.style.flex = `0 0 ${pct}%`;
      rightPane.style.flex = "1 1 0%";
      editor.refresh();
      drawWaveform();
      drawFloorplan();
    };
    const onUp = () => {
      splitMain.classList.remove("dragging");
      const pct = Math.round((leftPane.getBoundingClientRect().width / rect.width) * 100);
      saveLayout({ leftFlex: pct });
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  const splitRight = document.getElementById("split-right");
  const resourcesPane = document.getElementById("resources-pane");
  splitRight.addEventListener("mousedown", (startEvent) => {
    startEvent.preventDefault();
    splitRight.classList.add("dragging");
    const rect = rightPane.getBoundingClientRect();
    const onMove = (e) => {
      const h = Math.max(200, Math.min(rect.height - 150, e.clientY - rect.top));
      resourcesPane.style.height = `${h}px`;
      drawWaveform();
      drawFloorplan();
    };
    const onUp = () => {
      splitRight.classList.remove("dragging");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

/* ---------- WebSocket & board presence ---------- */

function applyBoardStatus(body) {
  const badge = document.getElementById("conn");
  const label = document.getElementById("conn-label");
  label.textContent = body.label || (body.detected ? "Board Connected" : "Disconnected");
  badge.className = body.detected ? "badge on" : "badge off";
  const details = [body.detail, body.uart_port ? `UART: ${body.uart_port}` : ""].filter(Boolean).join(" · ");
  badge.title = details || "No FT2232H FPGA board detected";
}

async function refreshBoardFallback() {
  if (socketOpen) return;
  try {
    const response = await fetch("/api/board");
    if (response.ok) applyBoardStatus(await response.json());
  } catch (_err) {
    /* keep last badge */
  }
}

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const url = `${proto}://${location.host}/ws/stream?token=${encodeURIComponent(STUDIO_TOKEN)}`;
  socket = new WebSocket(url);
  socket.onopen = () => {
    socketOpen = true;
  };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "hello" && message.baud !== savedBaud()) {
      socket.send(JSON.stringify({ type: "baud", baud: savedBaud() }));
    }
    if (message.type === "log") appendLog(message.line);
    if (message.type === "stage") setStageStatus(message.stage, message.status);
    if (message.type === "flash") {
      setProgress(message.percent, message.note || "Flashing", message.percent >= 100 ? "ok" : "");
    }
    if (message.type === "board") applyBoardStatus(message);
    if (message.type === "uart") appendUart(message);
    if (message.type === "uart_status") updateUartStatus(message);
  };
  socket.onclose = () => {
    socketOpen = false;
    setTimeout(connect, 1000);
  };
}

/* ---------- Event wiring ---------- */

function setSettingsOpen(open) {
  const panel = document.getElementById("settings");
  panel.hidden = !open;
  document.getElementById("btn-settings").setAttribute("aria-expanded", open ? "true" : "false");
}

document.addEventListener("click", (event) => {
  if (!projectMenu.contains(event.target)) hideMenu();
  const settings = document.getElementById("settings");
  if (!settings.hidden && !event.target.closest("#settings") && !event.target.closest("#btn-settings")) {
    setSettingsOpen(false);
  }
  const pop = document.getElementById("card-help");
  if (!pop.hidden && !event.target.closest("#card-help") && !event.target.closest(".help")) {
    hideCardHelp();
  }
});

document.getElementById("modal-close").onclick = () => closeModal(null);
document.getElementById("modal-cancel").onclick = () => closeModal(null);
document.getElementById("modal-backdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeModal(null);
});
document.getElementById("board-modal-close").onclick = closeBoardModal;
document.getElementById("board-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeBoardModal();
});
document.getElementById("wave-signals-modal-close").onclick = closeWaveSignalsModal;
document.getElementById("wave-signals-modal-done").onclick = closeWaveSignalsModal;
document.getElementById("wave-signals-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeWaveSignalsModal();
});
document.getElementById("template-modal-close").onclick = closeTemplateModal;
document.getElementById("template-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeTemplateModal();
});
document.getElementById("tpl-lang-verilog").onclick = () => setTemplateModalLang("verilog");
document.getElementById("tpl-lang-vhdl").onclick = () => setTemplateModalLang("vhdl");
document.getElementById("btn-help").onclick = openAboutModal;
document.getElementById("about-modal-close").onclick = closeAboutModal;
document.getElementById("about-modal-done").onclick = closeAboutModal;
document.getElementById("about-modal-backdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) closeAboutModal();
});
document.getElementById("about-open-tutorials").onclick = () => {
  closeAboutModal();
  useTemplate();
};

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (event.key === "=" || event.key === "+") {
      event.preventDefault();
      stepZoom(10);
      return;
    }
    if (event.key === "-") {
      event.preventDefault();
      stepZoom(-10);
      return;
    }
    if (event.key === "0") {
      event.preventDefault();
      applyZoom(100, true);
      return;
    }
  }
  if (event.key === "Escape") {
    if (!document.getElementById("about-modal-backdrop").hidden) {
      closeAboutModal();
      return;
    }
    if (!document.getElementById("template-modal-backdrop").hidden) {
      closeTemplateModal();
      return;
    }
    if (!document.getElementById("wave-signals-modal-backdrop").hidden) {
      closeWaveSignalsModal();
      return;
    }
    if (!document.getElementById("board-modal-backdrop").hidden) {
      closeBoardModal();
      return;
    }
    if (!document.getElementById("modal-backdrop").hidden) {
      closeModal(null);
      return;
    }
    hideMenu();
    setSettingsOpen(false);
    hideCardHelp();
    if (!document.getElementById("find-bar").hidden) closeFindBar();
  }
});
window.addEventListener("scroll", hideMenu, true);
window.addEventListener("resize", () => {
  editor.refresh();
  drawWaveform();
  drawFloorplan();
  renderSchematicSvg();
});
window.addEventListener("beforeunload", (event) => {
  if (anyDirty()) {
    event.preventDefault();
    event.returnValue = "";
  }
});

/* Suppress Chrome's native context menu globally; offer tailored menus only where helpful */
document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  const target = event.target instanceof Element ? event.target : null;
  if (!target) {
    hideMenu();
    return;
  }

  // 1. File list item in sidebar
  const fileItem = target.closest("#file-list li[data-file]");
  if (fileItem && !fileItem.classList.contains("renaming")) {
    const name = fileItem.dataset.file;
    showMenu(event.clientX, event.clientY, [
      { label: "Rename", run: () => renameFile(name) },
      { label: "Remove from project", run: () => removeFile(name) },
    ]);
    return;
  }

  // 2. Files sidebar empty area
  if (target.closest(".files")) {
    showMenu(event.clientX, event.clientY, [
      { label: "New HDL file…", run: () => createNewFile() },
      { label: "Upload file…", run: () => document.getElementById("add-file").click() },
    ]);
    return;
  }

  // 3. Editor tab
  const tabEl = target.closest(".editor-tab[data-file]");
  if (tabEl) {
    const name = tabEl.dataset.file;
    showMenu(event.clientX, event.clientY, [
      { label: "Rename", run: () => renameFile(name) },
      { label: "Remove from project", run: () => removeFile(name) },
    ]);
    return;
  }

  // 4. Code editor
  if (target.closest(".CodeMirror")) {
    const sel = editor.getSelection();
    const hasSel = Boolean(sel);
    const items = [];
    if (hasSel) {
      items.push(
        {
          label: "Cut",
          run: () => {
            if (navigator.clipboard) navigator.clipboard.writeText(sel);
            editor.replaceSelection("");
            editor.focus();
          },
        },
        {
          label: "Copy",
          run: () => {
            if (navigator.clipboard) navigator.clipboard.writeText(sel);
            editor.focus();
          },
        },
      );
    }
    items.push(
      {
        label: "Paste",
        run: async () => {
          if (navigator.clipboard && navigator.clipboard.readText) {
            try {
              const text = await navigator.clipboard.readText();
              if (text) editor.replaceSelection(text);
            } catch (_err) {
              showToast("Use Ctrl+V to paste");
            }
          }
          editor.focus();
        },
      },
      { sep: true },
      { label: "Find & Replace…", run: () => openFindBar(false) },
      { label: "Save file", disabled: !active, run: () => saveActive() },
      { label: "Build", disabled: busy || !active, run: () => build(false) },
    );
    showMenu(event.clientX, event.clientY, items);
    return;
  }

  // 5. Build logs pane
  if (target.closest("#log")) {
    showMenu(event.clientX, event.clientY, [
      {
        label: "Copy build logs",
        run: () => {
          const text = [...document.getElementById("log").children].map((c) => c.textContent).join("\n");
          if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => showToast("Copied build logs"));
        },
      },
      { label: "Clear logs", run: clearLogs },
    ]);
    return;
  }

  // 6. UART output pane
  if (target.closest("#uart")) {
    showMenu(event.clientX, event.clientY, [
      {
        label: "Copy UART output",
        run: () => {
          const text = document.getElementById("uart").innerText;
          if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => showToast("Copied UART output"));
        },
      },
      {
        label: uartHex ? "Switch to ASCII view" : "Switch to HEX view",
        run: () => document.getElementById("uart-mode").click(),
      },
      {
        label: "Clear UART",
        run: () => {
          uartEntries = [];
          renderUart();
        },
      },
    ]);
    return;
  }

  // 7. Waveform signal row
  const waveSigRow = target.closest("#wave-signals .wave-sig-row[data-sig]");
  if (waveSigRow && waveData) {
    const sigName = waveSigRow.dataset.sig;
    const idx = waveSelected.indexOf(sigName);
    showMenu(event.clientX, event.clientY, [
      { label: "Move up", disabled: idx <= 0, run: () => moveWaveSignal(sigName, -1) },
      { label: "Move down", disabled: idx < 0 || idx >= waveSelected.length - 1, run: () => moveWaveSignal(sigName, 1) },
      { label: "Remove signal", run: () => removeWaveSignal(sigName) },
      { sep: true },
      { label: "Add / Manage signals…", run: openWaveSignalsModal },
      { label: "Show all signals", disabled: waveSelected.length >= (waveData.signals || []).length, run: showAllWaveSignals },
    ]);
    return;
  }

  // 8. Waveform canvas or signal pane empty area
  if ((target.closest("#wave-canvas") || target.closest("#wave-signals")) && waveData) {
    const rect = waveCanvas.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
    const raw = waveViewStart + frac * (waveViewEnd - waveViewStart);
    const snapped = snapTimeToEdge(raw, rect.width);
    showMenu(event.clientX, event.clientY, [
      { label: "Add / Manage signals…", run: openWaveSignalsModal },
      { label: "Show all signals", disabled: waveSelected.length >= (waveData.signals || []).length, run: showAllWaveSignals },
      { sep: true },
      {
        label: waveCursorB != null ? "Clear Cursor B" : "Pin Cursor B here",
        run: () => {
          waveCursorB = waveCursorB != null ? null : snapped;
          updateWaveCursorInfo();
          drawWaveform();
        },
      },
      {
        label: "Zoom to fit",
        run: () => {
          waveViewStart = 0;
          waveViewEnd = Math.max(1, waveData.end_time || 1);
          drawWaveform();
        },
      },
    ]);
    return;
  }

  // Everywhere else: stay quiet and do nothing
  hideMenu();
});

const cardsEl = document.getElementById("cards");
cardsEl.addEventListener("click", (event) => {
  const button = event.target.closest(".timing-more");
  if (!button) return;
  const drawer = button.closest(".timing-card")?.querySelector(".timing-drawer");
  if (!drawer) return;
  const open = drawer.hidden;
  drawer.hidden = !open;
  button.setAttribute("aria-expanded", open ? "true" : "false");
  button.textContent = open ? "Hide" : "Details";
});
const cardHelpPop = document.getElementById("card-help");
cardHelpPop.addEventListener("mouseenter", cancelHideCardHelp);
cardHelpPop.addEventListener("mouseleave", scheduleHideCardHelp);

document.addEventListener("mouseover", (event) => {
  const button = event.target.closest?.(".help[data-help]");
  if (button) showCardHelp(button);
});
document.addEventListener("mouseout", (event) => {
  const button = event.target.closest?.(".help[data-help]");
  if (!button) return;
  const to = event.relatedTarget;
  if (to && (button.contains(to) || cardHelpPop.contains(to))) return;
  scheduleHideCardHelp();
});
document.addEventListener("focusin", (event) => {
  const button = event.target.closest?.(".help[data-help]");
  if (button) showCardHelp(button);
});
document.addEventListener("focusout", (event) => {
  const button = event.target.closest?.(".help[data-help]");
  if (!button) return;
  const to = event.relatedTarget;
  if (to && cardHelpPop.contains(to)) return;
  scheduleHideCardHelp();
});
document.addEventListener("click", (event) => {
  const button = event.target.closest?.(".help[data-help]");
  if (!button) return;
  event.stopPropagation();
  if (!cardHelpPop.hidden && cardHelpPop.dataset.for === button.dataset.help) hideCardHelp();
  else showCardHelp(button);
});

document.getElementById("btn-board-picker").onclick = openBoardModal;

document.getElementById("project-select").onchange = (e) => loadProject(e.target.value);
document.getElementById("btn-new-project").onclick = createProject;
document.getElementById("btn-open-project-folder").onclick = async () => {
  const body = await post({ action: "open_folder" });
  if (!body.ok) showToast(body.detail || "Could not open project folder");
  else if (body.path) showToast(`Opened ${body.path}`);
};
document.getElementById("btn-del-project").onclick = deleteProject;
document.getElementById("btn-new-file").onclick = createNewFile;
document.getElementById("btn-edit-pcf").onclick = editProjectPcf;
document.getElementById("btn-tab-new").onclick = createNewFile;
document.getElementById("btn-upload-file").onclick = () => document.getElementById("add-file").click();
document.getElementById("btn-save-file").onclick = saveActive;
document.getElementById("top-select").onchange = async (e) => {
  projectMeta.top = e.target.value || null;
  await post({ action: "meta", top: projectMeta.top || "" });
  await refreshPinout();
};
document.getElementById("btn-template").onclick = useTemplate;
document.getElementById("btn-pinout").onclick = () => setPinoutOpen(document.querySelector(".pinout-wrap").hidden);
document.getElementById("btn-util").onclick = () => setUtilizationOpen(document.getElementById("util-panel").hidden, false);
document.getElementById("btn-util-close").onclick = () => setUtilizationOpen(false, false);
document.getElementById("btn-dismiss-pipeline").onclick = () => {
  if (!busy) document.getElementById("pipeline-strip").hidden = true;
};

for (const tab of document.querySelectorAll(".hw-tab")) {
  tab.onclick = () => setHwView(tab.dataset.hw);
}

document.getElementById("floorplan-canvas").addEventListener("mousemove", (e) => {
  if (!fpTileBoxes.length) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const mx = (e.clientX - rect.left) * (fpLogicalW / Math.max(1, rect.width));
  const my = (e.clientY - rect.top) * (fpLogicalH / Math.max(1, rect.height));
  const hit = fpTileBoxes.find((b) => mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h);
  const info = document.getElementById("floorplan-info");
  if (!hit) return;
  const t = hit.tile;
  const kindLabel = t.kind === "logic" ? `Logic Tile (${t.x},${t.y}) · ${t.lcs}/8 LCs` : t.kind === "io" ? `I/O Tile (${t.x},${t.y}) · ${t.active ? "used" : "idle"}` : `BRAM Tile (${t.x},${t.y}) · ${t.active ? "used" : "idle"}`;
  info.textContent = kindLabel + (hit.onCrit ? " · CRITICAL PATH" : t.routed && t.lcs === 0 && t.kind === "logic" ? " · routing" : "");
});

document.getElementById("add-file").onchange = async (event) => {
  const picked = [...event.target.files];
  event.target.value = "";
  for (const file of picked) await addPickedFile(file);
};

document.getElementById("opt-theme").onchange = (e) => applyTheme(e.target.value);
document.getElementById("btn-zoom-out").onclick = () => stepZoom(-10);
document.getElementById("btn-zoom-in").onclick = () => stepZoom(10);
document.getElementById("btn-zoom-reset").onclick = () => applyZoom(100, true);
document.getElementById("opt-baud").onchange = (e) => applyBaud(e.target.value);
document.getElementById("opt-sim-stop").onchange = (e) => storeSet(SIM_STOP_KEY, e.target.value);
const optTelemetry = document.getElementById("opt-telemetry");
if (optTelemetry) {
  optTelemetry.onchange = async (e) => {
    try {
      await apiPost("/api/telemetry", { enabled: Boolean(e.target.checked) });
    } catch (_err) {
      /* ignore */
    }
  };
}
document.getElementById("btn-erase").onclick = eraseFlash;
document.getElementById("btn-settings").onclick = (event) => {
  event.stopPropagation();
  setSettingsOpen(document.getElementById("settings").hidden);
};

document.getElementById("btn-sim").onclick = runSimulate;
document.getElementById("btn-build").onclick = () => build(false);
document.getElementById("btn-flash").onclick = () => build(true);
document.getElementById("btn-cancel").onclick = cancelActiveOp;

document.getElementById("tab-log").onclick = () => showConsole("log");
document.getElementById("tab-uart").onclick = () => showConsole("uart");
document.getElementById("tab-wave").onclick = () => showConsole("wave");
document.getElementById("problems-drawer-close").onclick = () => {
  document.getElementById("problems-drawer").hidden = true;
};

document.getElementById("log-filter").oninput = applyLogFilter;
document.getElementById("log-clear").onclick = clearLogs;
document.getElementById("log-copy").onclick = () => {
  const text = [...document.getElementById("log").children].map((c) => c.textContent).join("\n");
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => showToast("Copied build logs"));
};

document.getElementById("btn-find-toggle").onclick = () => {
  const hidden = document.getElementById("find-bar").hidden;
  if (hidden) openFindBar(false);
  else closeFindBar();
};
document.getElementById("find-query").oninput = () => runFind(true);
document.getElementById("find-query").onkeydown = (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    selectSearchMatch(searchIndex + (e.shiftKey ? -1 : 1));
  }
};
document.getElementById("find-prev").onclick = () => selectSearchMatch(searchIndex - 1);
document.getElementById("find-next").onclick = () => selectSearchMatch(searchIndex + 1);
document.getElementById("find-do-replace").onclick = () => {
  if (searchIndex < 0 || !searchMatches[searchIndex]) return;
  const rep = document.getElementById("find-replace").value;
  const m = searchMatches[searchIndex];
  editor.replaceRange(rep, m.from, m.to);
  runFind(true);
};
document.getElementById("find-do-all").onclick = () => {
  const query = document.getElementById("find-query").value;
  if (!query || !searchMatches.length) return;
  const rep = document.getElementById("find-replace").value;
  editor.operation(() => {
    for (let i = searchMatches.length - 1; i >= 0; i -= 1) {
      editor.replaceRange(rep, searchMatches[i].from, searchMatches[i].to);
    }
  });
  runFind(false);
};
document.getElementById("find-close").onclick = closeFindBar;

document.getElementById("uart-conn").onclick = () => {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify({ type: uartPaused ? "uart_connect" : "uart_disconnect" }));
};
document.getElementById("uart-mode").onclick = () => {
  uartHex = !uartHex;
  document.getElementById("uart-mode").textContent = uartHex ? "HEX" : "ASCII";
  renderUart();
};
document.getElementById("uart-ts").onchange = (e) => {
  uartTimestamps = e.target.checked;
  renderUart();
};
document.getElementById("uart-scroll").onchange = (e) => {
  uartAutoScroll = e.target.checked;
};
document.getElementById("uart-clear").onclick = () => {
  uartEntries = [];
  renderUart();
};
document.getElementById("uart-form").onsubmit = (event) => {
  event.preventDefault();
  const input = document.getElementById("uart-input");
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  const asHex = document.getElementById("uart-send-hex").checked;
  if (asHex) {
    socket.send(JSON.stringify({ type: "uart", data: input.value, hex: true }));
  } else {
    const eolMap = { none: "", lf: "\n", cr: "\r", crlf: "\r\n" };
    const eol = eolMap[document.getElementById("uart-eol").value] ?? "\n";
    socket.send(JSON.stringify({ type: "uart", data: input.value + eol }));
  }
  input.value = "";
};

document.getElementById("sim-play-btn").onclick = () => setSimPlaying(!simPlaying);
document.getElementById("wave-play").onclick = () => setSimPlaying(!simPlaying);
document.getElementById("sim-scrubber").oninput = (e) => {
  if (!waveData) return;
  setSimPlaying(false);
  const end = Math.max(1, waveData.end_time || 1);
  waveCursorA = (Number(e.target.value) / 1000) * end;
  updateWaveCursorInfo();
  updateVirtualBoardAt(waveCursorA);
  drawWaveform();
};

document.getElementById("wave-signals-btn").onclick = openWaveSignalsModal;
document.getElementById("wave-sig-search").oninput = renderWaveSignalPicker;
document.getElementById("wave-sig-add-all").onclick = showAllWaveSignals;
document.getElementById("wave-sig-io-only").onclick = () => {
  if (!waveData || !(waveData.signals || []).length) return;
  waveSelected = waveData.signals.filter(isBoardIoSignal).map((s) => s.name);
  renderWaveSignalList();
  renderWaveSignalPicker();
  updateWaveCursorInfo();
  drawWaveform();
};
document.getElementById("wave-sig-clear-all").onclick = () => {
  waveSelected = [];
  renderWaveSignalList();
  renderWaveSignalPicker();
  updateWaveCursorInfo();
  drawWaveform();
};
document.getElementById("wave-zin").onclick = () => zoomWave(0.6);
document.getElementById("wave-zout").onclick = () => zoomWave(1.6);
document.getElementById("wave-fit").onclick = () => {
  if (!waveData) return;
  waveViewStart = 0;
  waveViewEnd = Math.max(1, waveData.end_time || 1);
  drawWaveform();
};
document.getElementById("wave-pin-b").onclick = () => {
  if (!waveData) return;
  if (waveCursorB != null && waveCursorB === waveCursorA) {
    waveCursorB = null;
  } else {
    waveCursorB = waveCursorA;
  }
  updateWaveCursorInfo();
  drawWaveform();
};
document.getElementById("wave-snap").onchange = (e) => {
  waveSnap = e.target.checked;
};
document.getElementById("wave-radix").onchange = (e) => {
  waveRadix = e.target.value;
  updateWaveCursorInfo();
  drawWaveform();
};
document.getElementById("wave-signals").addEventListener("scroll", drawWaveform);

const waveCanvas = document.getElementById("wave-canvas");
waveCanvas.addEventListener("wheel", (e) => {
  if (!waveData) return;
  const rect = waveCanvas.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  // Ctrl/Cmd + wheel zooms in and out around the pointer.
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    zoomWave(Math.exp(e.deltaY * 0.004), frac);
    return;
  }
  // Shift + wheel pans left and right in time.
  if (e.shiftKey) {
    e.preventDefault();
    const end = Math.max(1, waveData.end_time || 1);
    const span = waveViewEnd - waveViewStart;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const shift = (delta / Math.max(1, rect.width)) * span;
    waveViewStart = Math.max(0, Math.min(end - span, waveViewStart + shift));
    waveViewEnd = waveViewStart + span;
    drawWaveform();
  }
}, { passive: false });
waveCanvas.addEventListener("mousedown", (e) => {
  if (!waveData || e.button !== 0) return;
  const rect = waveCanvas.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
  const raw = waveViewStart + frac * (waveViewEnd - waveViewStart);
  const snapped = snapTimeToEdge(raw, rect.width);
  if (e.shiftKey) {
    waveCursorB = snapped;
    updateWaveCursorInfo();
    drawWaveform();
    return;
  }
  waveDrag = { x: e.clientX, start: waveViewStart, end: waveViewEnd, moved: false };
});

const minimapCanvas = document.getElementById("wave-minimap");
function panFromMinimap(clientX) {
  if (!waveData) return;
  const rect = minimapCanvas.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  const end = Math.max(1, waveData.end_time || 1);
  const span = waveViewEnd - waveViewStart;
  waveViewStart = Math.max(0, Math.min(end - span, frac * end - span / 2));
  waveViewEnd = waveViewStart + span;
  drawWaveform();
}
minimapCanvas.addEventListener("mousedown", (e) => {
  if (!waveData) return;
  minimapDrag = true;
  panFromMinimap(e.clientX);
});

window.addEventListener("mousemove", (e) => {
  if (!waveData) return;
  if (minimapDrag) {
    panFromMinimap(e.clientX);
    return;
  }
  const rect = waveCanvas.getBoundingClientRect();
  if (waveDrag) {
    const dx = e.clientX - waveDrag.x;
    if (Math.abs(dx) > 3) waveDrag.moved = true;
    const span = waveDrag.end - waveDrag.start;
    const end = Math.max(1, waveData.end_time || 1);
    const dt = (-dx / Math.max(1, rect.width)) * span;
    waveViewStart = Math.max(0, Math.min(end - span, waveDrag.start + dt));
    waveViewEnd = waveViewStart + span;
    drawWaveform();
    return;
  }
  if (e.target === waveCanvas && !simPlaying) {
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const raw = waveViewStart + frac * (waveViewEnd - waveViewStart);
    waveCursorA = snapTimeToEdge(raw, rect.width);
    updateWaveCursorInfo();
    updateVirtualBoardAt(waveCursorA);
    drawWaveform();
  }
});
window.addEventListener("mouseup", () => {
  waveDrag = null;
  minimapDrag = false;
});

editor.on("cursorActivity", () => {
  updateStatusBar();
  updateActiveLine();
  updateBracketMatch();
});

/* ---------- Auto-Update ---------- */

let latestUpdateInfo = null;

function renderUpdateStatus(info, checking = false) {
  const pill = document.getElementById("btn-update");
  const statusEl = document.getElementById("about-update-status");
  const checkBtn = document.getElementById("btn-check-update");
  const applyBtn = document.getElementById("btn-apply-update");
  if (!pill || !statusEl || !checkBtn || !applyBtn) return;

  if (checking) {
    statusEl.textContent = "Checking for updates…";
    statusEl.classList.remove("has-update");
    checkBtn.disabled = true;
    return;
  }
  checkBtn.disabled = false;

  if (!info) {
    statusEl.textContent = "";
    pill.hidden = true;
    applyBtn.hidden = true;
    return;
  }

  if (!info.ok) {
    statusEl.textContent = `v${info.current_version} (offline)`;
    statusEl.classList.remove("has-update");
    pill.hidden = true;
    applyBtn.hidden = true;
    return;
  }

  if (info.update_available) {
    const label = `v${info.latest_version}`;
    pill.textContent = `Update ${label}`;
    pill.title = `Nandland Studio ${label} is available (installed: v${info.current_version})`;
    pill.hidden = false;
    statusEl.textContent = `v${info.current_version} → ${label} available`;
    statusEl.classList.add("has-update");
    applyBtn.textContent = info.can_auto_install ? `Install ${label}` : `Download ${label} ↗`;
    applyBtn.hidden = false;
    applyBtn.disabled = false;
  } else {
    pill.hidden = true;
    statusEl.textContent = `v${info.current_version} · Up to date`;
    statusEl.classList.remove("has-update");
    applyBtn.hidden = true;
  }
}

async function checkUpdates(force = false) {
  if (force) renderUpdateStatus(latestUpdateInfo, true);
  try {
    const resp = await fetch(`/api/update/check${force ? "?force=1" : ""}`);
    if (!resp.ok) throw new Error(resp.statusText);
    latestUpdateInfo = await resp.json();
    renderUpdateStatus(latestUpdateInfo, false);
    if (force && latestUpdateInfo.ok) {
      showToast(
        latestUpdateInfo.update_available
          ? `Update v${latestUpdateInfo.latest_version} available.`
          : `You're up to date (v${latestUpdateInfo.current_version}).`,
      );
    }
  } catch (_err) {
    if (force) {
      renderUpdateStatus(
        { ok: false, current_version: latestUpdateInfo?.current_version || "0.3.2" },
        false,
      );
      showToast("Could not check for updates.");
    }
  }
}

// The chromeless app window has no download bar, so say where the file went.
function openUpdateDownload(info) {
  const targetUrl = info.asset_url || info.release_url;
  if (!targetUrl) return;
  window.open(targetUrl, "_blank", "noopener,noreferrer");
  const assetName = info.asset_name || latestUpdateInfo?.asset_name || "the installer";
  const message = info.asset_url
    ? `Saving ${assetName} to your Downloads folder…`
    : "Opened the release page in your browser.";
  showToast(message);
  const statusEl = document.getElementById("about-update-status");
  if (statusEl) statusEl.textContent = message;
}

async function applyUpdate() {
  if (!latestUpdateInfo || !latestUpdateInfo.update_available) return;
  if (!latestUpdateInfo.can_auto_install) {
    openUpdateDownload(latestUpdateInfo);
    return;
  }
  const applyBtn = document.getElementById("btn-apply-update");
  const statusEl = document.getElementById("about-update-status");
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = "Downloading…";
  }
  if (statusEl) statusEl.textContent = "Downloading & launching installer…";
  showToast(`Downloading Nandland Studio v${latestUpdateInfo.latest_version}…`);
  try {
    const res = await apiPost("/api/update/apply", {});
    if (res.installing) {
      if (statusEl) statusEl.textContent = "Installing update — Studio will restart shortly…";
      showToast("Installing update… Studio will restart automatically.");
      setTimeout(() => {
        try {
          window.close();
        } catch (_) {}
      }, 350);
    } else if (res.asset_url || res.release_url) {
      openUpdateDownload(res);
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = `Download v${latestUpdateInfo.latest_version} ↗`;
      }
    }
  } catch (err) {
    showToast(`Update failed: ${err.message || err}`);
    renderUpdateStatus(latestUpdateInfo, false);
  }
}

document.getElementById("btn-update").addEventListener("click", () => {
  const btnHelp = document.getElementById("btn-help");
  if (btnHelp) btnHelp.click();
});
document.getElementById("btn-check-update").addEventListener("click", () => checkUpdates(true));
document.getElementById("btn-apply-update").addEventListener("click", () => applyUpdate());

/* ---------- Boot ---------- */

applyTheme(document.documentElement.dataset.theme || "dark");
applyZoom(storeGet(ZOOM_KEY, "100"), false);
applyBaud(savedBaud());
document.getElementById("opt-sim-stop").value = String(savedSimStop());
fetch("/api/telemetry")
  .then((r) => (r.ok ? r.json() : null))
  .then((res) => {
    const cb = document.getElementById("opt-telemetry");
    if (cb && typeof res?.enabled === "boolean") cb.checked = res.enabled;
  })
  .catch(() => {});
applySavedLayout();
setupSplitters();
wireSvgMarks(document.getElementById("board-svg"));
setupHwZoom("board", "board-viewport", "board-stage", "board-zoom-hud");
setupHwZoom("package", "package-viewport", "package-stage", "package-zoom-hud");
setupHwZoom("floorplan", "floorplan-viewport", "floorplan-stage", "floorplan-zoom-hud");
setupHwZoom("schematic", "schematic-viewport", "schematic-stage", "schematic-zoom-hud");
renderSchematicSvg();
renderStats(null, null);
connect();
refreshBoardFallback();
setInterval(refreshBoardFallback, 4000);
setTimeout(() => checkUpdates(false), 2000);

(async function init() {
  try {
    const resp = await fetch("/api/boards");
    if (resp.ok) {
      const bdata = await resp.json();
      for (const b of bdata.boards || []) boardsMap.set(b.id, b);
      activeBoard = boardsMap.get(bdata.default || "goboard") || [...boardsMap.values()][0] || null;
      renderBoardSelector();
      applyBoardProfile(activeBoard);
    }
  } catch (_err) {
    /* proceed with defaults if board registry fetch fails */
  }

  const templates = await post({ action: "templates" });
  availableTemplates = templates.templates || [];

  const savedProj = storeGet(PROJECT_KEY, "default");
  const projInfo = await post({ action: "projects" });
  const available = projInfo.projects || ["default"];
  currentProject = available.includes(savedProj) ? savedProj : "default";
  await loadProject(currentProject);

  if (files.size === 0 && availableTemplates.length) {
    const starter = availableTemplates.find((t) => t.id === "blinky_verilog") || availableTemplates[0];
    const body = await post({ action: "template", template: starter.id, replace: true });
    if (body.name) {
      const loadedFiles = (body.files && body.files.length)
        ? body.files
        : [{ name: body.name, content: body.content }];
      for (const f of loadedFiles) {
        files.set(f.name, f.content);
        savedContent.set(f.name, f.content);
      }
      setActive(body.name);
      await refreshPinout();
    }
  }

  editor.on("change", () => {
    const nowDirty = isDirty(active);
    if (nowDirty !== lastRenderedDirty) {
      renderFiles();
    }
    updateStatusBar();
    schedulePinout();
  });
  editor.refresh();
})();
