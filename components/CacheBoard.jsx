"use client";

import React, { useState, useRef, useCallback, useEffect } from "react";
import {
  Type,
  Square,
  Image as ImageIcon,
  Download,
  Link2,
  Trash2,
  ChevronUp,
  ChevronDown,
  X,
  Undo2,
  FileText,
  ExternalLink,
  Paperclip,
  Save,
  GripVertical,
  Minus,
  HelpCircle,
  LayoutGrid,
} from "lucide-react";
import styles from "./CacheBoard.module.css";
import ColorPicker from "./ColorPicker";

const BOARD_W = 1400;
const BOARD_H = 900;
const MOBILE_BREAKPOINT = 768;

// Client-side background removal via @imgly/background-removal. Runs
// entirely in the browser (ONNX/WASM model fetched from imgly's CDN at
// runtime), so it works on Vercel with no server-side image processing.
// Requires Next.js 15+ — @imgly/background-removal's WASM loader hits a
// webpack incompatibility under Next.js 14 (traces into onnxruntime-web's
// bundled RelativeURL helper); the library's docs only claim support for
// Next.js 15+.
const BG_REMOVAL_ENABLED = true;

// monochrome chrome + three pastel accents, each doing exactly one job —
// lavender marks selection, butter marks the primary action, pink marks resize
const INK = "#0d0d0c";
const BONE = "#fbfcf5";
const CONCRETE = "#8f8b81";
const GRAPHITE = "#1c1b19";
const LAVENDER = "#c9bce0";
const BUTTER = "#f5e6a8";
const PINK = "#f0bfd0";
// curved-arrow cursor for the rotate zones just outside a selected piece's corners
const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M5 14a7 7 0 1 0 2-7" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/><path d="M5 14a7 7 0 1 0 2-7" fill="none" stroke="#0d0d0c" stroke-width="2" stroke-linecap="round"/><path d="M3 4l4 3-4 3z" fill="#0d0d0c" stroke="#fff" stroke-width="1"/></svg>',
)}") 12 12, alias`;

const SWATCHES = [
  { name: "bone", hex: BONE },
  { name: "lavender", hex: LAVENDER },
  { name: "butter", hex: BUTTER },
  { name: "pink", hex: PINK },
];

const PATTERNS = [
  { id: "none", label: "none" },
  { id: "dots", label: "dots" },
  { id: "grid", label: "grid" },
  { id: "diagonal", label: "diagonal" },
];

// shape options for color-block pieces — rect (default, plain box), blob,
// or flower, all generated from the same parametric silhouette function
const SHAPES = [
  { id: "rect", label: "rect" },
  { id: "blob", label: "blob" },
  { id: "flower", label: "flower" },
];

// generates a closed, smoothed silhouette for a piece — combines a few cosine
// harmonics into a radius profile (rather than one clean wave, which reads as
// a geometric star/polygon), then traces it with quadratic curves through
// midpoints instead of straight lines, so peaks and valleys come out rounded
// instead of pointed. Same function drives the live clip-path, the canvas
// export (via Path2D), and the HTML export, so all three always match.
function shapePathPoints(w, h, harmonics) {
  const cx = w / 2;
  const cy = h / 2;
  const minDim = Math.min(w, h);
  const baseR = (minDim / 2) * 0.8;
  const steps = 56;
  const points = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    let r = baseR;
    harmonics.forEach(({ lobes, amp, phase = 0 }) => {
      r += amp * (minDim / 2) * Math.cos(lobes * theta + phase);
    });
    points.push([
      cx + r * Math.cos(theta) * (w / minDim),
      cy + r * Math.sin(theta) * (h / minDim),
    ]);
  }
  return points;
}

// traces the sampled points as one smooth closed curve — each point acts as
// a bezier control point, with the curve actually passing through the
// midpoints between them, which is what rounds off the peaks and valleys
function smoothClosedPath(points) {
  const n = points.length;
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(points[n - 1], points[0]);
  let d = `M ${start[0]},${start[1]} `;
  for (let i = 0; i < n; i++) {
    const next = points[(i + 1) % n];
    const m = mid(points[i], next);
    d += `Q ${points[i][0]},${points[i][1]} ${m[0]},${m[1]} `;
  }
  return d + "Z";
}

function shapePathString(shapeId, w, h) {
  if (shapeId === "rect" || !shapeId) return null;
  // blob: two overlapping frequencies at low amplitude — irregular and
  // organic rather than a clean rounded triangle
  // flower: one frequency at moderate amplitude — five distinct petals,
  // smoothed so they read as rounded lobes instead of star points
  const harmonics =
    shapeId === "flower"
      ? [{ lobes: 5, amp: 0.28 }]
      : [
          { lobes: 3, amp: 0.09, phase: 0.4 },
          { lobes: 7, amp: 0.05, phase: 1.7 },
        ];
  const points = shapePathPoints(w, h, harmonics);
  return smoothClosedPath(points);
}

// text font presets — cssVar drives the live contentEditable (via next/font,
// no flash of unstyled text), family is the real font name used for canvas
// drawing (PNG/PDF export) and document.fonts.load() readiness checks
const FONT_PRESETS = [
  {
    id: "mono",
    label: "mono",
    cssVar: "var(--font-mono)",
    family: "IBM Plex Mono",
  },
  {
    id: "display",
    label: "display",
    cssVar: "var(--font-display)",
    family: "Space Grotesk",
  },
  {
    id: "serif",
    label: "serif",
    cssVar: "var(--font-serif)",
    family: "Playfair Display",
  },
  { id: "sans", label: "sans", cssVar: "var(--font-sans)", family: "Inter" },
  {
    id: "hand",
    label: "handwritten",
    cssVar: "var(--font-hand)",
    family: "Caveat",
  },
  {
    id: "monoAlt",
    label: "mono alt",
    cssVar: "var(--font-mono-alt)",
    family: "JetBrains Mono",
  },
];

// CSS for the live board — used only when there's no background image set
function patternCSS(patternId) {
  switch (patternId) {
    case "dots":
      return {
        backgroundImage:
          "radial-gradient(rgba(13,13,12,0.16) 1.4px, transparent 1.4px)",
        backgroundSize: "18px 18px",
      };
    case "grid":
      return {
        backgroundImage:
          "linear-gradient(rgba(13,13,12,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(13,13,12,0.12) 1px, transparent 1px)",
        backgroundSize: "28px 28px, 28px 28px",
      };
    case "diagonal":
      return {
        backgroundImage:
          "repeating-linear-gradient(45deg, rgba(13,13,12,0.14) 0 1.5px, transparent 1.5px 14px)",
        backgroundSize: "auto",
      };
    default:
      return {};
  }
}

// same patterns, rendered as a small tile for canvas export via createPattern —
// keeps the exported PNG matching what's on screen
function makePatternTile(patternId) {
  const size = patternId === "diagonal" ? 28 : patternId === "grid" ? 28 : 18;
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  const tctx = tile.getContext("2d");

  if (patternId === "dots") {
    tctx.fillStyle = "rgba(13,13,12,0.16)";
    tctx.beginPath();
    tctx.arc(size / 2, size / 2, 1.4, 0, Math.PI * 2);
    tctx.fill();
  } else if (patternId === "grid") {
    tctx.strokeStyle = "rgba(13,13,12,0.12)";
    tctx.lineWidth = 1;
    tctx.beginPath();
    tctx.moveTo(0, 0.5);
    tctx.lineTo(size, 0.5);
    tctx.moveTo(0.5, 0);
    tctx.lineTo(0.5, size);
    tctx.stroke();
  } else if (patternId === "diagonal") {
    tctx.strokeStyle = "rgba(13,13,12,0.14)";
    tctx.lineWidth = 1.5;
    tctx.beginPath();
    tctx.moveTo(0, size);
    tctx.lineTo(size, 0);
    tctx.stroke();
  }
  return tile;
}

let idCounter = 1;
const newId = () => `el-${idCounter++}`;

const URL_PATTERN = /^https?:\/\/[^\s]+$/i;
const IMAGE_URL_PATTERN = /\.(jpe?g|png|gif|webp|avif|svg)(\?.*)?$/i;

function escapeHtml(str) {
  return String(str ?? "").replace(
    /[&<>]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c],
  );
}

function escapeAttr(str) {
  return String(str ?? "").replace(
    /[&"<>]/g,
    (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[c],
  );
}

// minimal IndexedDB key-value wrapper — swapped in for localStorage
// specifically because localStorage's ~5-10MB quota gets exceeded fast once
// a patch has more than a few images (base64 encoding is already ~33%
// larger than the source file), and when that quota is hit, the *entire*
// save silently fails, not just the newest addition. IndexedDB's quota is
// dramatically larger and is the right tool for this amount of data.
const IDB_NAME = "cache-db";
const IDB_STORE = "patches";
const IDB_KEY = "lastPatch";

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readonly");
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// share-link encoding — gzip-compressed, base64url. The previous version did
// btoa(encodeURIComponent(json)): encodeURIComponent triples every non-ASCII
// or quote character into "%XX" *before* base64 even runs, then base64 adds
// its own ~33% overhead on top of that already-bloated string — for a real
// patch with several pieces this was making links 2-3x longer than
// necessary. This version converts straight to UTF-8 bytes (no percent-
// encoding detour) and gzips before encoding, a large win specifically
// because JSON with repeated keys (every element has "type", "x", "y", "w",
// "h", "rotation", "opacity"...) compresses very well.
async function compressToBase64Url(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const compressed = new Uint8Array(
    await new Response(cs.readable).arrayBuffer(),
  );
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < compressed.length; i += chunkSize) {
    binary += String.fromCharCode.apply(
      null,
      compressed.subarray(i, i + chunkSize),
    );
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function decompressFromBase64Url(str) {
  const base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const text = new TextDecoder().decode(
    await new Response(ds.readable).arrayBuffer(),
  );
  return JSON.parse(text);
}

// arrange: plain layout math for tidying a whole patch at once, no ai.
// every layout returns { id, x, y, w, h, rotation } for each piece and keeps
// each piece's own aspect ratio
const ARRANGE_PAD = 40;
const ARRANGE_GAP = 16;
const ARRANGE_LAYOUTS = [
  { id: "grid", label: "grid" },
  { id: "masonry", label: "masonry" },
  { id: "scatter", label: "scatter" },
  { id: "color", label: "by color" },
];

// even cells, picking the column count that gives the biggest cells
function layoutGrid(items) {
  const W = BOARD_W - ARRANGE_PAD * 2;
  const H = BOARD_H - ARRANGE_PAD * 2;
  const n = items.length;
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cellW = (W - ARRANGE_GAP * (cols - 1)) / cols;
    const cellH = (H - ARRANGE_GAP * (rows - 1)) / rows;
    const size = Math.min(cellW, cellH);
    if (!best || size > best.size) best = { cols, rows, cellW, cellH, size };
  }
  const { cols, rows, cellW, cellH } = best;
  // center the whole grid on the patch
  const usedW = cols * cellW + (cols - 1) * ARRANGE_GAP;
  const usedH = rows * cellH + (rows - 1) * ARRANGE_GAP;
  const ox = (BOARD_W - usedW) / 2;
  const oy = (BOARD_H - usedH) / 2;
  return items.map((el, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    // fit the cell, but don't blow small pieces up past 1.5x
    const k = Math.min(cellW / el.w, cellH / el.h, 1.5);
    const w = el.w * k;
    const h = el.h * k;
    return {
      id: el.id,
      x: ox + col * (cellW + ARRANGE_GAP) + (cellW - w) / 2,
      y: oy + row * (cellH + ARRANGE_GAP) + (cellH - h) / 2,
      w,
      h,
      rotation: 0,
    };
  });
}

// pinterest-style columns: every piece gets the column width, and each one
// drops into whichever column is shortest
function layoutMasonry(items) {
  const W = BOARD_W - ARRANGE_PAD * 2;
  const H = BOARD_H - ARRANGE_PAD * 2;
  const place = (cols) => {
    // columns cap at 320px so a few pieces don't balloon across the patch
    const colW = Math.min(320, (W - ARRANGE_GAP * (cols - 1)) / cols);
    const heights = new Array(cols).fill(0);
    const out = items.map((el) => {
      const h = (el.h / el.w) * colW;
      const c = heights.indexOf(Math.min(...heights));
      const pos = { id: el.id, col: c, y: heights[c], w: colW, h };
      heights[c] += h + ARRANGE_GAP;
      return pos;
    });
    return { cols, colW, out, tallest: Math.max(...heights) - ARRANGE_GAP };
  };
  // start around 280px columns, then add columns until it fits the height
  const start = Math.min(
    items.length,
    Math.max(1, Math.floor((W + ARRANGE_GAP) / (280 + ARRANGE_GAP))),
  );
  let fit = null;
  for (let cols = start; cols <= Math.max(start, items.length); cols++) {
    fit = place(cols);
    if (fit.tallest <= H) break;
  }
  // if even one column per piece is too tall, shrink everything to fit
  const k = fit.tallest > H ? H / fit.tallest : 1;
  const colW = fit.colW * k;
  const usedW = fit.cols * colW + (fit.cols - 1) * ARRANGE_GAP;
  const ox = (BOARD_W - usedW) / 2;
  const oy = (BOARD_H - fit.tallest * k) / 2;
  return fit.out.map((p) => ({
    id: p.id,
    x: ox + p.col * (colW + ARRANGE_GAP),
    y: oy + p.y * k,
    w: p.w * k,
    h: p.h * k,
    rotation: 0,
  }));
}

// loose, like photos tossed on a table: each piece tries a handful of spots
// and keeps the one that overlaps the others least, with a small tilt
function layoutScatter(items) {
  const W = BOARD_W - ARRANGE_PAD * 2;
  const H = BOARD_H - ARRANGE_PAD * 2;
  const area = items.reduce((sum, el) => sum + el.w * el.h, 0);
  // shrink so the pieces cover about half the patch
  const k = Math.min(1, Math.sqrt((0.5 * W * H) / area));
  const placed = [];
  const overlap = (a, b) =>
    Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return items.map((el) => {
    const w = el.w * k;
    const h = el.h * k;
    let best = null;
    for (let t = 0; t < 40; t++) {
      const c = {
        x: ARRANGE_PAD + Math.random() * Math.max(0, W - w),
        y: ARRANGE_PAD + Math.random() * Math.max(0, H - h),
        w,
        h,
      };
      const score = placed.reduce((sum, p) => sum + overlap(c, p), 0);
      if (!best || score < best.score) best = { ...c, score };
      if (score === 0) break;
    }
    placed.push(best);
    return {
      id: el.id,
      x: best.x,
      y: best.y,
      w,
      h,
      rotation: Math.round((Math.random() * 2 - 1) * 8),
    };
  });
}

// the average color of a piece: images are shrunk to 16x16 and averaged,
// color blocks and text cards use their fill
async function averageColor(el) {
  const hexToRgb = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  if (el.type === "image" && el.src) {
    const img = await loadImage(el.src);
    if (!img) return null;
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, 16, 16);
    let data;
    try {
      data = ctx.getImageData(0, 0, 16, 16).data;
    } catch {
      return null;
    }
    let r = 0, g = 0, b = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 32) continue; // skip see-through pixels (cut-out backgrounds)
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count++;
    }
    return count ? [r / count, g / count, b / count] : null;
  }
  return hexToRgb(el.bg);
}

function rgbToHsl([r, g, b]) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

// a gradient: colorful pieces by hue, then the near-greys light to dark,
// then anything without a color (links, files) at the end
async function sortByColor(items) {
  const colors = await Promise.all(items.map(averageColor));
  const keyed = items.map((el, i) => {
    const rgb = colors[i];
    if (!rgb) return { el, group: 2, key: 0 };
    const [h, sat, l] = rgbToHsl(rgb);
    if (sat < 0.12) return { el, group: 1, key: -l };
    return { el, group: 0, key: h + l * 0.01 };
  });
  keyed.sort((a, b) => a.group - b.group || a.key - b.key);
  return keyed.map((k) => k.el);
}

function loadImage(src, allowCrossOrigin) {
  return new Promise((resolve) => {
    const img = new window.Image();
    if (allowCrossOrigin) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export default function CacheBoard() {
  const [elements, setElements] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [allSelected, setAllSelected] = useState(false);
  // a hand-picked group (shift/cmd-click or drag a box), separate from select-all
  const [multiIds, setMultiIds] = useState([]);
  const [marquee, setMarquee] = useState(null); // { x, y, w, h } in board px while dragging a box
  const groupIds = allSelected ? elements.map((e) => e.id) : multiIds;
  const groupActive = allSelected || multiIds.length > 1;
  const groupEls = () =>
    allSelected ? elements : elements.filter((e) => multiIds.includes(e.id));
  const [canvasBg, setCanvasBg] = useState(BONE);
  const [canvasPattern, setCanvasPattern] = useState("none");
  const [canvasImage, setCanvasImage] = useState(null);
  const [bgPanelOpen, setBgPanelOpen] = useState(false);
  const [helpPanelOpen, setHelpPanelOpen] = useState(false);
  const helpPanelRef = useRef(null);
  const helpButtonRef = useRef(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [bgRemovalId, setBgRemovalId] = useState(null);
  const [customFonts, setCustomFonts] = useState([]); // [{ id, label, family, dataUrl }]
  const fontUploadInputRef = useRef(null);
  const customFontStyleRef = useRef(null);
  const [bgRemovalError, setBgRemovalError] = useState(null);
  const [linkPanelOpen, setLinkPanelOpen] = useState(false);
  const [linkInputValue, setLinkInputValue] = useState("");
  const linkPanelRef = useRef(null);
  const linkButtonRef = useRef(null);
  const fileUploadInputRef = useRef(null);
  const [downloadPanelOpen, setDownloadPanelOpen] = useState(false);
  const [arrangePanelOpen, setArrangePanelOpen] = useState(false);
  const [panelPos, setPanelPos] = useState({ x: 0, y: 0 });
  const [panelMinimized, setPanelMinimized] = useState(false);
  const panelDragRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null); // { x, y, targetId, boardX, boardY } | null
  const contextMenuRef = useRef(null);
  const clipboardRef = useRef(null); // holds an array of copied/cut elements, for paste-elsewhere via right-click
  const [clipboardStatus, setClipboardStatus] = useState("");
  const downloadPanelRef = useRef(null);
  const downloadButtonRef = useRef(null);
  const arrangePanelRef = useRef(null);
  const arrangeButtonRef = useRef(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [isMobile, setIsMobile] = useState(false);
  const [scale, setScale] = useState(1);
  const scaleRef = useRef(1);
  const boardRef = useRef(null);
  const boardWrapRef = useRef(null);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const rotateRef = useRef(null);
  const [rotatingId, setRotatingId] = useState(null);
  const fileInputRef = useRef(null);
  const bgImageInputRef = useRef(null);
  const bgPanelRef = useRef(null);
  const bgButtonRef = useRef(null);
  const zCounter = useRef(1);
  const placeCounter = useRef(0);
  const historyRef = useRef([]);

  // each new piece lands a bit further along a diagonal cascade instead of
  // dead-center every time, so repeated pastes don't stack exactly on top of
  // each other
  const nextOffset = () => {
    placeCounter.current += 1;
    const step = placeCounter.current % 10;
    return { dx: step * 26, dy: step * 20 };
  };

  const pushHistory = (snapshot) => {
    historyRef.current.push(snapshot);
    if (historyRef.current.length > 50) historyRef.current.shift();
  };

  const undo = () => {
    const prev = historyRef.current.pop();
    if (prev) {
      setElements(prev);
      setSelectedId(null);
    }
  };

  const [editingId, setEditingId] = useState(null);
  const selected = elements.find((e) => e.id === selectedId) || null;

  // responsive: track viewport and compute a fit scale for the board.
  // Desktop fits to width only — laptop screens are close enough in aspect
  // ratio to the 1400x900 board that width-fit happens to fill most of the
  // height too. A portrait phone isn't even close: fitting to width alone
  // left the board tiny with huge empty gaps above/below. Mobile fits to
  // whichever dimension needs LESS zoom-out (like background-size: cover
  // instead of contain), so the board actually fills the screen the way it
  // does on desktop — the other dimension overflows and scrolls/pans,
  // which boardWrap already supports (overflow: auto).
  useEffect(() => {
    const compute = () => {
      const vw = window.innerWidth;
      const mobile = vw < MOBILE_BREAKPOINT;
      setIsMobile(mobile);
      const wrapEl = boardWrapRef.current;
      // fall back to window dims if the wrap isn't measurable yet (e.g. ref
      // not attached on the very first tick) so we never divide by ~0
      const availableW = (wrapEl && wrapEl.clientWidth) || vw;
      const availableH =
        (wrapEl && wrapEl.clientHeight) ||
        (window.visualViewport
          ? window.visualViewport.height
          : window.innerHeight);
      const padding = mobile ? 16 : 64;

      if (mobile) {
        const scaleW = (availableW - padding) / BOARD_W;
        const scaleH = (availableH - padding) / BOARD_H;
        const next = Math.max(scaleW, scaleH);
        // clamp to a sane range: guards against a momentarily 0-height
        // wrap producing Infinity/NaN, or a huge phone producing >1
        const clamped =
          next > 0 && Number.isFinite(next) ? Math.min(next, 2) : 1;
        setScale(clamped);
        scaleRef.current = clamped;
      } else {
        const next = Math.min(1, (availableW - padding) / BOARD_W);
        const clamped = next > 0 && Number.isFinite(next) ? next : 1;
        setScale(clamped);
        scaleRef.current = clamped;
      }
    };
    compute();
    // rerun after layout settles once fonts/first paint land, and again on
    // any resize/rotation, including mobile's address-bar show/hide which
    // fires on visualViewport, not always on window
    const raf = requestAnimationFrame(compute);
    window.addEventListener("resize", compute);
    window.addEventListener("orientationchange", compute);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", compute);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", compute);
      window.removeEventListener("orientationchange", compute);
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", compute);
      }
    };
  }, []);

  // load state from URL hash on mount (the "share link" mechanism)
  useEffect(() => {
    const restore = async () => {
      try {
        const hash = window.location.hash;
        if (hash && hash.startsWith("#patch=")) {
          const raw = hash.slice(7);
          let decoded;
          try {
            // current format: gzip + base64url
            decoded = await decompressFromBase64Url(raw);
          } catch {
            // fall back to the old format (plain JSON, encodeURIComponent +
            // btoa) so links shared before this change still work
            decoded = JSON.parse(decodeURIComponent(atob(raw)));
          }
          if (decoded?.elements) {
            setElements(decoded.elements);
            setCanvasBg(decoded.canvasBg || BONE);
            setCanvasPattern(decoded.canvasPattern || "none");
            setCanvasImage(decoded.canvasImage || null);
            const maxZ = Math.max(
              1,
              ...decoded.elements.map((e) => e.zIndex || 1),
            );
            zCounter.current = maxZ + 1;
            idCounter = decoded.elements.length + 1;
            return;
          }
        }
        // no share link — recover the last auto-saved session for this
        // browser, if there is one
        let decoded = await idbGet(IDB_KEY).catch(() => null);
        if (!decoded) {
          // one-time migration path: earlier versions saved to localStorage
          // before it was clear that quota was too small for real use
          const legacy = localStorage.getItem("cache:lastPatch");
          if (legacy) {
            try {
              decoded = JSON.parse(legacy);
              localStorage.removeItem("cache:lastPatch");
            } catch {
              // corrupted legacy save — ignore it
            }
          }
        }
        if (decoded?.elements?.length) {
          setElements(decoded.elements);
          setCanvasBg(decoded.canvasBg || BONE);
          setCanvasPattern(decoded.canvasPattern || "none");
          setCanvasImage(decoded.canvasImage || null);
          const maxZ = Math.max(
            1,
            ...decoded.elements.map((e) => e.zIndex || 1),
          );
          zCounter.current = maxZ + 1;
          idCounter = decoded.elements.length + 1;
        }
      } catch (e) {
        // ignore malformed hash or corrupted saved state
      }
    };
    restore();
  }, []);

  // auto-save so a refresh doesn't lose the patch — this is per-browser only
  // (not shared, not synced across devices); the share link is still the
  // only way to hand a patch to someone else
  const autosaveTimer = useRef(null);
  const [saveStatus, setSaveStatus] = useState("");
  const saveNow = useCallback(async () => {
    try {
      await idbSet(IDB_KEY, { elements, canvasBg, canvasPattern, canvasImage });
      setSaveStatus("cached");
    } catch (e) {
      setSaveStatus("couldn't save — patch may be too large");
    }
    setTimeout(() => setSaveStatus(""), 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements, canvasBg, canvasPattern, canvasImage]);

  useEffect(() => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => {
      idbSet(IDB_KEY, { elements, canvasBg, canvasPattern, canvasImage }).catch(
        () => {
          // storage full or unavailable — silently skip the *background*
          // autosave; the manual save button/shortcut still surfaces a real
          // error if this keeps failing
        },
      );
    }, 500);
    return () => clearTimeout(autosaveTimer.current);
  }, [elements, canvasBg, canvasPattern, canvasImage]);

  const addElement = useCallback((el, { autoSelect = true } = {}) => {
    zCounter.current += 1;
    const full = {
      rotation: 0,
      opacity: 1,
      radius: 0,
      zIndex: zCounter.current,
      ...el,
    };
    setElements((prev) => {
      pushHistory(prev);
      return [...prev, full];
    });
    if (autoSelect) setSelectedId(full.id);

    // the board can be zoomed/panned well beyond the visible wrap (mobile's
    // cover-fit scale in particular), so a piece placed at board-space
    // coordinates can land completely outside the current scroll position
    // with nothing on screen to suggest it worked — bring it into view
    const wrapEl = boardWrapRef.current;
    if (wrapEl) {
      const s = scaleRef.current || 1;
      const pieceLeft = full.x * s;
      const pieceTop = full.y * s;
      const pieceW = (full.w || 0) * s;
      const pieceH = (full.h || 0) * s;
      const pieceRight = pieceLeft + pieceW;
      const pieceBottom = pieceTop + pieceH;

      const needsScrollX =
        pieceLeft < wrapEl.scrollLeft ||
        pieceRight > wrapEl.scrollLeft + wrapEl.clientWidth;
      const needsScrollY =
        pieceTop < wrapEl.scrollTop ||
        pieceBottom > wrapEl.scrollTop + wrapEl.clientHeight;

      if (needsScrollX || needsScrollY) {
        wrapEl.scrollTo({
          left: Math.max(0, pieceLeft + pieceW / 2 - wrapEl.clientWidth / 2),
          top: Math.max(0, pieceTop + pieceH / 2 - wrapEl.clientHeight / 2),
          behavior: "smooth",
        });
      }
    }
  }, []);

  const addText = () => {
    const { dx, dy } = nextOffset();
    addElement({
      id: newId(),
      type: "text",
      x: BOARD_W / 2 - 110 + dx,
      y: BOARD_H / 2 - 50 + dy,
      w: 220,
      h: 100,
      text: "double-tap to edit",
      fontSize: 18,
      fontFamily: "mono",
      textColor: INK,
      bg: "transparent",
    });
  };

  const addColorBlock = (hex) => {
    const { dx, dy } = nextOffset();
    addElement({
      id: newId(),
      type: "color",
      x: BOARD_W / 2 - 100 + dx,
      y: BOARD_H / 2 - 80 + dy,
      w: 200,
      h: 160,
      shape: "rect",
      bg: hex || CONCRETE,
    });
  };

  // links: create immediately with a placeholder, then enrich once the
  // server-side unfurl route returns a title/description/image
  const addLink = (rawUrl) => {
    const url = rawUrl.trim();
    if (!URL_PATTERN.test(url)) return;
    const { dx, dy } = nextOffset();
    const id = newId();
    let domain = url;
    try {
      domain = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      // keep raw url as fallback
    }
    addElement(
      {
        id,
        type: "link",
        url,
        title: domain,
        description: "",
        image: null,
        domain,
        x: BOARD_W / 2 - 130 + dx,
        y: BOARD_H / 2 - 80 + dy,
        w: 260,
        h: 160,
        radius: 0,
      },
      { autoSelect: false },
    );

    fetch(`/api/unfurl?url=${encodeURIComponent(url)}`)
      .then((res) => res.json())
      .then((data) => {
        if (data && !data.error) {
          updateElement(id, {
            title: data.title,
            description: data.description,
            image: data.image,
            domain: data.domain,
          });
        } else if (data) {
          updateElement(id, { domain: data.domain || domain });
        }
      })
      .catch(() => {
        // keep the placeholder card — still a working link even without a preview
      });
  };

  // image links: pull the picture through /api/image so it lands as a real
  // image (stored as a data url like any other); falls back to a link card
  const addImageFromUrl = (rawUrl) => {
    const url = rawUrl.trim();
    const asImage = (res) => {
      if (!res.ok) throw new Error("not an image");
      return res.blob().then((blob) => {
        if (!blob.type.startsWith("image/")) throw new Error("not an image");
        return blob;
      });
    };
    fetch(`/api/image?url=${encodeURIComponent(url)}`)
      .then(asImage)
      // some hosts (flickr) turn away the server but allow the browser
      .catch(() => fetch(url, { mode: "cors" }).then(asImage))
      .then((blob) => {
        const name = url.split("/").pop()?.split("?")[0] || "image";
        handleFiles([new File([blob], name, { type: blob.type })]);
      })
      .catch(() => addLink(url));
  };

  // a pasted url: images become images, everything else a link card
  const addUrl = (url) => {
    let path = url;
    try {
      path = new URL(url).pathname;
    } catch {
      // keep the raw url
    }
    if (IMAGE_URL_PATTERN.test(path)) addImageFromUrl(url);
    else addLink(url);
  };

  // files: PDFs and other documents, stored inline as a data URL (same
  // no-backend approach as images)
  const handleFileUpload = (file) => {
    if (!file) return;
    // images picked via the file button (accept is just a UI hint, not
    // enforced everywhere) still get the real image treatment instead of a
    // generic file card
    if (file.type.startsWith("image/")) {
      handleFiles([file]);
      return;
    }
    const { dx, dy } = nextOffset();
    const reader = new FileReader();
    reader.onload = () => {
      addElement(
        {
          id: newId(),
          type: "file",
          name: file.name,
          fileType: file.type || "application/octet-stream",
          size: file.size,
          dataUrl: reader.result,
          x: BOARD_W / 2 - 110 + dx,
          y: BOARD_H / 2 - 70 + dy,
          w: 220,
          h: 140,
          radius: 0,
        },
        { autoSelect: false },
      );
    };
    reader.readAsDataURL(file);
  };

  const handleFiles = (files, dropPos) => {
    const { dx, dy } = nextOffset();
    Array.from(files).forEach((file, i) => {
      if (!file.type.startsWith("image/")) return;
      const reader = new FileReader();
      reader.onload = () => {
        const src = reader.result;
        const img = new window.Image();
        img.onload = () => {
          const targetW = 260;
          const targetH = (img.height / img.width) * targetW;
          const baseX = dropPos ? dropPos.x - targetW / 2 : BOARD_W / 2 - 130;
          const baseY = dropPos
            ? dropPos.y - targetH / 2
            : BOARD_H / 2 - targetH / 2;
          addElement(
            {
              id: newId(),
              type: "image",
              src,
              x: baseX + dx + i * 24,
              y: baseY + dy + i * 24,
              w: targetW,
              h: targetH,
              radius: 0,
            },
            { autoSelect: false },
          );
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });
  };

  // resolves a text element's fontFamily (a preset id, or "custom:<id>")
  // into { cssVar, family } — cssVar for live rendering, family for canvas
  // export and document.fonts.load() readiness checks
  const resolveFont = (fontFamily) => {
    if (fontFamily?.startsWith("custom:")) {
      const id = fontFamily.slice(7);
      const custom = customFonts.find((f) => f.id === id);
      if (custom)
        return { cssVar: `"${custom.family}"`, family: custom.family };
    }
    const preset =
      FONT_PRESETS.find((f) => f.id === fontFamily) || FONT_PRESETS[0];
    return { cssVar: preset.cssVar, family: preset.family };
  };

  const addCustomFont = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      const id = `f${Date.now()}`;
      const family = `CustomFont${id}`;
      const label = file.name.replace(/\.(woff2?|ttf|otf)$/i, "").slice(0, 20);

      if (!customFontStyleRef.current) {
        const styleEl = document.createElement("style");
        styleEl.id = "cache-custom-fonts";
        document.head.appendChild(styleEl);
        customFontStyleRef.current = styleEl;
      }
      customFontStyleRef.current.appendChild(
        document.createTextNode(
          `@font-face { font-family: "${family}"; src: url(${dataUrl}); }`,
        ),
      );

      setCustomFonts((prev) => [...prev, { id, label, family, dataUrl }]);
      if (selected?.id)
        updateElement(selected.id, { fontFamily: `custom:${id}` });
    };
    reader.readAsDataURL(file);
  };

  const handleBgImage = (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => setCanvasImage(reader.result);
    reader.readAsDataURL(file);
  };

  // remove background from an image piece on the board (client-side ML, no backend)
  const removeImageBackground = async (id) => {
    const el = elements.find((e) => e.id === id);
    if (!el || el.type !== "image") return;

    setBgRemovalError(null);
    setBgRemovalId(id);
    pushHistory(elements);

    try {
      // Loaded from a CDN URL (not the bare "@imgly/background-removal"
      // specifier) with webpackIgnore so Next's webpack never statically
      // resolves/bundles this import — and therefore never pulls in
      // onnxruntime-web as a local webpack module either. That local
      // bundling is what was breaking: webpack rewrites onnxruntime-web's
      // internal `import.meta.url` to a static value, which its own
      // WASM/worker-loading code then can't use to construct a URL,
      // throwing "RelativeURL ... url.replace is not a function". Loading
      // straight from esm.sh sidesteps that class of bug completely, since
      // nothing in this import graph passes through our webpack build.
      const { removeBackground } = await import(
        /* webpackIgnore: true */
        "https://esm.sh/@imgly/background-removal@1.7.0"
      );
      // el.src is always a data: URL (that's how every image is stored
      // here). The library's own string-handling has a real bug for this:
      // it checks isAbsoluteURI() with a regex requiring "//" right after
      // the scheme (matches "http://", "https://") — a data: URI has no "//"
      // after "data:", so the library wrongly treats our base64 string as a
      // *relative* path and tries to resolve it against publicPath, which
      // breaks downstream ("e.replace is not a function"). Converting to a
      // Blob ourselves first sends it through the library's Blob path
      // instead, which is unaffected by that bug.
      const srcBlob = await (await fetch(el.src)).blob();
      const blob = await removeBackground(srcBlob, {
        publicPath:
          "https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/",
        // onnxruntime-web's default worker path calls `new Worker(new URL(...,
        // import.meta.url))` internally — webpack statically rewrites
        // import.meta.url at build time, which breaks that URL construction
        // and is exactly what throws "RelativeURL ... url.replace is not a
        // function". Forcing the computation onto the main thread sidesteps
        // that code path entirely. Tradeoff: the tab may briefly stutter
        // while a removal is running, since it's no longer off-thread.
        proxyToWorker: false,
      });
      const reader = new FileReader();
      reader.onload = () => {
        updateElement(id, {
          src: reader.result,
          originalSrc: el.originalSrc || el.src,
        });
        setBgRemovalId(null);
      };
      reader.readAsDataURL(blob);
    } catch (err) {
      // the real error (network failure, CORS, WASM instantiation, etc.) was
      // being silently discarded — logging it is the only way to actually
      // diagnose what's failing instead of guessing
      console.error("background removal failed:", err);
      setBgRemovalError(
        "couldn't remove background — check your connection and try again",
      );
      setBgRemovalId(null);
    }
  };

  const restoreImageBackground = (id) => {
    const el = elements.find((e) => e.id === id);
    if (!el || !el.originalSrc) return;
    pushHistory(elements);
    updateElement(id, { src: el.originalSrc });
  };

  // paste support: images and plain text land straight on the board.
  // Also checks for this app's own clipboard format first (see
  // writeToClipboard/CLIPBOARD_MARKER above) — a normal cmd+v is the more
  // natural way to paste, and since copy/cut now write to the real OS
  // clipboard, this is what makes "copy in one cacheboard tab, paste in a
  // different one" actually work.
  useEffect(() => {
    const onPaste = (e) => {
      const text = e.clipboardData?.getData("text/plain");
      if (text) {
        try {
          const parsed = JSON.parse(text);
          if (parsed?.[CLIPBOARD_MARKER] && Array.isArray(parsed.items)) {
            addClipboardItems(parsed.items, BOARD_W / 2, BOARD_H / 2);
            return;
          }
        } catch {
          // not JSON, or not ours — fall through to normal paste handling
        }
      }

      const items = e.clipboardData?.items;
      if (!items) return;
      let handledImage = false;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            handleFiles([file]);
            handledImage = true;
          }
        }
      }
      if (!handledImage) {
        const trimmed = text?.trim();
        if (trimmed) {
          const lines = trimmed.split(/\s+/).filter(Boolean);
          if (lines.every((l) => URL_PATTERN.test(l))) {
            // one or many urls (one per line) each get their own item
            lines.forEach(addUrl);
          } else {
            const { dx, dy } = nextOffset();
            addElement({
              id: newId(),
              type: "text",
              x: BOARD_W / 2 - 110 + dx,
              y: BOARD_H / 2 - 50 + dy,
              w: 240,
              h: 110,
              text: trimmed.slice(0, 400),
              fontSize: 16,
              fontFamily: "mono",
              textColor: INK,
              bg: "#ffffff",
            });
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateElement = (id, patch) =>
    setElements((prev) =>
      prev.map((e) => (e.id === id ? { ...e, ...patch } : e)),
    );

  const deleteElement = (id) => {
    setElements((prev) => {
      pushHistory(prev);
      return prev.filter((e) => e.id !== id);
    });
    setSelectedId(null);
  };

  const bringToFront = (id) => {
    zCounter.current += 1;
    updateElement(id, { zIndex: zCounter.current });
  };
  const sendToBack = (id) => updateElement(id, { zIndex: 0 });

  // batch version of addElement — used for pasting more than one piece at
  // once, so the whole paste is a single undo step instead of one per piece
  const addElements = useCallback((els) => {
    if (!els.length) return;
    let z = zCounter.current;
    const full = els.map((el) => {
      z += 1;
      return { rotation: 0, opacity: 1, radius: 0, ...el, zIndex: z };
    });
    zCounter.current = z;
    setElements((prev) => {
      pushHistory(prev);
      return [...prev, ...full];
    });
  }, []);

  // cut/copy write to the REAL OS clipboard (navigator.clipboard.writeText),
  // not just an in-memory ref — a ref only exists inside one tab's JS
  // memory, so copying in one cacheboard tab and pasting into a different
  // one simply couldn't work before this. The payload is JSON with a marker
  // key so paste can tell "this is Cache data" apart from any other text
  // someone might have copied. clipboardRef is kept as a same-tab fallback
  // in case the OS clipboard write/read fails (permissions, non-secure
  // context, etc.) — the feature still works within one tab even then.
  const CLIPBOARD_MARKER = "__cachePatchClipboard";

  const writeToClipboard = async (items) => {
    clipboardRef.current = items;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ [CLIPBOARD_MARKER]: true, items }),
      );
    } catch {
      // clipboard write blocked (permissions, insecure context, etc.) —
      // clipboardRef.current above still covers same-tab cut/paste
    }
  };

  const cutElement = (id) => {
    const el = elements.find((e) => e.id === id);
    if (!el) return;
    writeToClipboard([{ ...el }]);
    deleteElement(id);
  };

  const copyElement = (id) => {
    const el = elements.find((e) => e.id === id);
    if (!el) return;
    writeToClipboard([{ ...el }]);
    setClipboardStatus("copied");
    setTimeout(() => setClipboardStatus(""), 1200);
  };

  const cutAllSelected = () => {
    const group = groupEls();
    if (!group.length) return;
    const ids = new Set(group.map((el) => el.id));
    writeToClipboard(group.map((el) => ({ ...el })));
    setElements((prev) => {
      pushHistory(prev);
      return prev.filter((el) => !ids.has(el.id));
    });
    setAllSelected(false);
    setMultiIds([]);
  };

  const copyAllSelected = () => {
    const group = groupEls();
    if (!group.length) return;
    writeToClipboard(group.map((el) => ({ ...el })));
    setClipboardStatus(`${group.length} copied`);
    setTimeout(() => setClipboardStatus(""), 1200);
  };

  const duplicateElement = (id) => {
    const el = elements.find((e) => e.id === id);
    if (!el) return;
    const { dx, dy } = nextOffset();
    addElement({ ...el, id: newId(), x: el.x + dx, y: el.y + dy });
  };

  // adds a group of pieces (from a copy/cut, from anywhere — same tab,
  // another tab, another cacheboard entirely) preserving their position
  // relative to each other, offset so the group's center lands at the
  // given board coordinates
  const addClipboardItems = (items, boardX, boardY) => {
    if (!items || !items.length) return;
    const minX = Math.min(...items.map((el) => el.x));
    const minY = Math.min(...items.map((el) => el.y));
    const maxX = Math.max(...items.map((el) => el.x + el.w));
    const maxY = Math.max(...items.map((el) => el.y + el.h));
    const offsetX = boardX - (minX + maxX) / 2;
    const offsetY = boardY - (minY + maxY) / 2;
    addElements(
      items.map((el) => ({
        ...el,
        id: newId(),
        x: el.x + offsetX,
        y: el.y + offsetY,
      })),
    );
    setSelectedId(null);
  };

  // right-click "paste" — tries the real OS clipboard first (so pasting
  // something copied in a *different* tab or a different cacheboard
  // entirely works), falls back to the same-tab ref if that fails. Doesn't
  // pre-check whether there's "something to paste" before offering the
  // button — the OS clipboard can't be read synchronously without a user
  // gesture, so a disabled-by-default button would block a legitimate
  // cross-tab paste based on stale local knowledge.
  const pasteFromClipboard = async (boardX, boardY) => {
    try {
      const text = await navigator.clipboard.readText();
      const parsed = JSON.parse(text);
      if (parsed?.[CLIPBOARD_MARKER] && Array.isArray(parsed.items)) {
        addClipboardItems(parsed.items, boardX, boardY);
        return;
      }
    } catch {
      // not JSON, not ours, or clipboard read blocked — fall through
    }
    if (clipboardRef.current?.length) {
      addClipboardItems(clipboardRef.current, boardX, boardY);
    } else {
      setClipboardStatus("nothing to paste");
      setTimeout(() => setClipboardStatus(""), 1200);
    }
  };

  // drag (pointer events cover touch + mouse; divide by scale so screen px map to board px).
  // When everything's selected (cmd/ctrl+a), dragging any single piece moves the whole
  // group together — every piece's *starting* position is captured up front, and the same
  // dx/dy delta is applied to all of them each move, so the group stays rigid relative to
  // itself instead of drifting.
  const onPointerDownElement = (e, el) => {
    e.stopPropagation();

    // shift or cmd/ctrl-click adds or removes a piece from the picked group
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      const base = allSelected
        ? elements.map((it) => it.id)
        : multiIds.length
          ? multiIds
          : selectedId
            ? [selectedId]
            : [];
      const next = base.includes(el.id)
        ? base.filter((id) => id !== el.id)
        : [...base, el.id];
      setAllSelected(false);
      if (next.length > 1) {
        setMultiIds(next);
        setSelectedId(null);
      } else {
        setMultiIds([]);
        setSelectedId(next[0] ?? null);
      }
      return;
    }

    pushHistory(elements);

    if (groupActive && groupIds.includes(el.id)) {
      const ids = new Set(groupIds);
      dragRef.current = {
        group: true,
        startX: e.clientX,
        startY: e.clientY,
        origPositions: elements
          .filter((it) => ids.has(it.id))
          .map((it) => ({ id: it.id, x: it.x, y: it.y })),
      };
    } else {
      setSelectedId(el.id);
      setAllSelected(false);
    setMultiIds([]);
      dragRef.current = {
        id: el.id,
        startX: e.clientX,
        startY: e.clientY,
        origX: el.x,
        origY: el.y,
      };
    }

    window.addEventListener("pointermove", onPointerMoveDrag);
    window.addEventListener("pointerup", onPointerUpDrag);
  };
  const onPointerMoveDrag = (e) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) / scale;
    const dy = (e.clientY - d.startY) / scale;

    if (d.group) {
      setElements((prev) =>
        prev.map((it) => {
          const orig = d.origPositions.find((p) => p.id === it.id);
          return orig ? { ...it, x: orig.x + dx, y: orig.y + dy } : it;
        }),
      );
    } else {
      updateElement(d.id, { x: d.origX + dx, y: d.origY + dy });
    }
  };
  const onPointerUpDrag = () => {
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMoveDrag);
    window.removeEventListener("pointerup", onPointerUpDrag);
  };

  // drag a box on the empty patch to pick every piece it touches (mouse only,
  // so touch still pans). shift keeps what was already picked
  const marqueeRef = useRef(null);
  const onPointerDownBoard = (e) => {
    setContextMenu(null);
    if (e.pointerType !== "mouse" || e.button !== 0) {
      setSelectedId(null);
      setAllSelected(false);
      setMultiIds([]);
      return;
    }
    const rect = boardRef.current.getBoundingClientRect();
    const keep = e.shiftKey
      ? allSelected
        ? elements.map((it) => it.id)
        : multiIds.length
          ? multiIds
          : selectedId
            ? [selectedId]
            : []
      : [];
    marqueeRef.current = {
      rect,
      x0: (e.clientX - rect.left) / scale,
      y0: (e.clientY - rect.top) / scale,
      keep,
    };
    if (!e.shiftKey) {
      setSelectedId(null);
      setAllSelected(false);
      setMultiIds([]);
    }
    window.addEventListener("pointermove", onPointerMoveMarquee);
    window.addEventListener("pointerup", onPointerUpMarquee);
  };
  const onPointerMoveMarquee = (e) => {
    const m = marqueeRef.current;
    if (!m) return;
    const x1 = (e.clientX - m.rect.left) / scale;
    const y1 = (e.clientY - m.rect.top) / scale;
    const box = {
      x: Math.min(m.x0, x1),
      y: Math.min(m.y0, y1),
      w: Math.abs(x1 - m.x0),
      h: Math.abs(y1 - m.y0),
    };
    m.box = box;
    if (box.w > 3 || box.h > 3) setMarquee(box);
  };
  const onPointerUpMarquee = () => {
    const m = marqueeRef.current;
    marqueeRef.current = null;
    window.removeEventListener("pointermove", onPointerMoveMarquee);
    window.removeEventListener("pointerup", onPointerUpMarquee);
    setMarquee(null);
    if (!m?.box || (m.box.w <= 3 && m.box.h <= 3)) return;
    const b = m.box;
    const hits = elements
      .filter(
        (el) =>
          el.x < b.x + b.w && el.x + el.w > b.x && el.y < b.y + b.h && el.y + el.h > b.y,
      )
      .map((el) => el.id);
    const next = [...new Set([...m.keep, ...hits])];
    setAllSelected(false);
    if (next.length > 1) {
      setMultiIds(next);
      setSelectedId(null);
    } else {
      setMultiIds([]);
      setSelectedId(next[0] ?? null);
    }
  };

  const onPointerDownResize = (e, el) => {
    e.stopPropagation();
    pushHistory(elements);
    resizeRef.current = {
      id: el.id,
      startX: e.clientX,
      startY: e.clientY,
      origW: el.w,
      origH: el.h,
    };
    window.addEventListener("pointermove", onPointerMoveResize);
    window.addEventListener("pointerup", onPointerUpResize);
  };
  const onPointerMoveResize = (e) => {
    const r = resizeRef.current;
    if (!r) return;
    const dx = (e.clientX - r.startX) / scale;
    const dy = (e.clientY - r.startY) / scale;
    updateElement(r.id, {
      w: Math.max(40, r.origW + dx),
      h: Math.max(40, r.origH + dy),
    });
  };
  const onPointerUpResize = () => {
    resizeRef.current = null;
    window.removeEventListener("pointermove", onPointerMoveResize);
    window.removeEventListener("pointerup", onPointerUpResize);
  };

  // rotate on the canvas, like figma: grab just outside any corner and turn.
  // spins around the piece's center, shift snaps to 15°
  const onPointerDownRotate = (e, el) => {
    e.stopPropagation();
    e.preventDefault();
    pushHistory(elements);
    // a rotated box's bounding rect still shares its center with the box
    const box = e.currentTarget.parentElement.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    rotateRef.current = {
      id: el.id,
      cx,
      cy,
      startAngle: Math.atan2(e.clientY - cy, e.clientX - cx),
      origRotation: el.rotation || 0,
    };
    setRotatingId(el.id);
    window.addEventListener("pointermove", onPointerMoveRotate);
    window.addEventListener("pointerup", onPointerUpRotate);
  };
  const onPointerMoveRotate = (e) => {
    const r = rotateRef.current;
    if (!r) return;
    const angle = Math.atan2(e.clientY - r.cy, e.clientX - r.cx);
    let deg = r.origRotation + ((angle - r.startAngle) * 180) / Math.PI;
    if (e.shiftKey) deg = Math.round(deg / 15) * 15;
    deg = Math.round(deg);
    // keep it in the knob's -180..180 range
    deg = ((((deg + 180) % 360) + 360) % 360) - 180;
    updateElement(r.id, { rotation: deg });
  };
  const onPointerUpRotate = () => {
    rotateRef.current = null;
    setRotatingId(null);
    window.removeEventListener("pointermove", onPointerMoveRotate);
    window.removeEventListener("pointerup", onPointerUpRotate);
  };

  // dragging the style panel itself — separate from dragging pieces on the
  // board. Position persists for the session (not per-piece), so once it's
  // moved out of the way it stays out of the way for the next selection too.
  const onPointerDownPanelDrag = (e) => {
    e.stopPropagation();
    panelDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: panelPos.x,
      origY: panelPos.y,
    };
    window.addEventListener("pointermove", onPointerMovePanelDrag);
    window.addEventListener("pointerup", onPointerUpPanelDrag);
  };
  const onPointerMovePanelDrag = (e) => {
    const d = panelDragRef.current;
    if (!d) return;
    setPanelPos({
      x: d.origX + (e.clientX - d.startX),
      y: d.origY + (e.clientY - d.startY),
    });
  };
  const onPointerUpPanelDrag = () => {
    panelDragRef.current = null;
    window.removeEventListener("pointermove", onPointerMovePanelDrag);
    window.removeEventListener("pointerup", onPointerUpPanelDrag);
  };

  // export to PNG (always renders at full BOARD_W/BOARD_H regardless of on-screen scale)
  // draws the whole board (background + every element) onto a fresh canvas.
  // Shared by the PNG export and the PDF export, so the drawing logic only
  // lives in one place.
  const renderBoardCanvas = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = BOARD_W;
    canvas.height = BOARD_H;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = canvasBg;
    ctx.fillRect(0, 0, BOARD_W, BOARD_H);

    if (canvasImage) {
      const bg = await loadImage(canvasImage);
      if (bg) {
        // cover-fit crop, same behavior as CSS background-size: cover
        const scaleCover = Math.max(BOARD_W / bg.width, BOARD_H / bg.height);
        const drawW = bg.width * scaleCover;
        const drawH = bg.height * scaleCover;
        const offX = (BOARD_W - drawW) / 2;
        const offY = (BOARD_H - drawH) / 2;
        ctx.drawImage(bg, offX, offY, drawW, drawH);
      }
    } else if (canvasPattern !== "none") {
      const tile = makePatternTile(canvasPattern);
      const pattern = ctx.createPattern(tile, "repeat");
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    }

    const sorted = [...elements].sort(
      (a, b) => (a.zIndex || 0) - (b.zIndex || 0),
    );
    for (const el of sorted) {
      ctx.save();
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate(((el.rotation || 0) * Math.PI) / 180);
      ctx.translate(-el.w / 2, -el.h / 2);
      ctx.globalAlpha = el.opacity ?? 1;

      if (el.type === "color") {
        ctx.fillStyle = el.bg;
        if (el.shape && el.shape !== "rect") {
          const path = new Path2D(shapePathString(el.shape, el.w, el.h));
          ctx.fill(path);
        } else {
          roundRectPath(ctx, 0, 0, el.w, el.h, el.radius || 0);
          ctx.fill();
        }
      } else if (el.type === "image" && el.src) {
        const img = await loadImage(el.src);
        if (img) {
          ctx.save();
          roundRectPath(ctx, 0, 0, el.w, el.h, el.radius || 0);
          ctx.clip();
          ctx.drawImage(img, 0, 0, el.w, el.h);
          ctx.restore();
        }
      } else if (el.type === "text") {
        if (el.bg && el.bg !== "transparent") {
          ctx.fillStyle = el.bg;
          roundRectPath(ctx, 0, 0, el.w, el.h, el.radius || 0);
          ctx.fill();
        }
        ctx.fillStyle = el.textColor || INK;
        const fontSize = el.fontSize || 16;
        const { family } = resolveFont(el.fontFamily);
        try {
          await document.fonts.load(`${fontSize}px "${family}"`);
        } catch {
          // font failed to load in time — canvas falls back to its default,
          // better than throwing and aborting the whole export
        }
        ctx.font = `${fontSize}px "${family}", ui-monospace, monospace`;
        ctx.textBaseline = "top";
        wrapText(ctx, el.text || "", 14, 14, el.w - 28, fontSize * 1.35);
      } else if (el.type === "link") {
        ctx.fillStyle = "#ffffff";
        roundRectPath(ctx, 0, 0, el.w, el.h, el.radius || 0);
        ctx.fill();
        ctx.strokeStyle = "rgba(13,13,12,0.2)";
        ctx.lineWidth = 1;
        roundRectPath(ctx, 0.5, 0.5, el.w - 1, el.h - 1, el.radius || 0);
        ctx.stroke();

        const bodyH = 52;
        const imgH = Math.max(0, el.h - bodyH);
        let drewImage = false;
        if (el.image) {
          const img = await loadImage(el.image, true);
          if (img) {
            try {
              ctx.save();
              roundRectPath(ctx, 0, 0, el.w, imgH, 0);
              ctx.clip();
              const s = Math.max(el.w / img.width, imgH / img.height);
              const dw = img.width * s;
              const dh = img.height * s;
              ctx.drawImage(img, (el.w - dw) / 2, (imgH - dh) / 2, dw, dh);
              ctx.restore();
              drewImage = true;
            } catch {
              // remote image didn't allow CORS — fall back to a plain fill
              // rather than tainting (and breaking) the whole export
              ctx.restore();
            }
          }
        }
        if (!drewImage) {
          ctx.fillStyle = "rgba(13,13,12,0.06)";
          ctx.fillRect(0, 0, el.w, imgH);
        }
        ctx.fillStyle = INK;
        ctx.font = "600 13px ui-monospace, monospace";
        ctx.textBaseline = "top";
        ctx.fillText(
          (el.title || el.url || "").slice(0, 40),
          12,
          imgH + 10,
          el.w - 24,
        );
        ctx.fillStyle = "rgba(13,13,12,0.5)";
        ctx.font = "11px ui-monospace, monospace";
        ctx.fillText(el.domain || "", 12, imgH + 28, el.w - 24);
      } else if (el.type === "file") {
        ctx.fillStyle = "#ffffff";
        roundRectPath(ctx, 0, 0, el.w, el.h, el.radius || 0);
        ctx.fill();
        ctx.strokeStyle = "rgba(13,13,12,0.2)";
        ctx.lineWidth = 1;
        roundRectPath(ctx, 0.5, 0.5, el.w - 1, el.h - 1, el.radius || 0);
        ctx.stroke();

        ctx.fillStyle = INK;
        ctx.font = "600 13px ui-monospace, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        ctx.fillText(
          (el.name || "file").slice(0, 30),
          el.w / 2,
          el.h / 2 + 4,
          el.w - 24,
        );
        ctx.fillStyle = "rgba(13,13,12,0.5)";
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillText(
          `${(el.fileType || "file").split("/").pop()} · ${Math.round((el.size || 0) / 1024)}kb`,
          el.w / 2,
          el.h / 2 + 22,
          el.w - 24,
        );
        ctx.textAlign = "left";
      }
      ctx.restore();
    }

    return canvas;
  };

  const handleExport = async () => {
    const canvas = await renderBoardCanvas();
    canvas.toBlob((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "patch.png";
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  // export as a real PDF — the board is drawn as a raster image (same
  // rendering as the PNG), then real clickable link annotations are laid on
  // top for every link-type card, using jsPDF (MIT licensed). File cards stay
  // visual-only here — embedding an openable attachment inside a PDF is a
  // much heavier feature (PDF file-attachment annotations) than a link
  // overlay, so that's a noted limitation, not a silent gap.
  const handleExportPDF = async () => {
    const canvas = await renderBoardCanvas();
    const imgData = canvas.toDataURL("image/png");

    const { jsPDF } = await import("jspdf");
    const doc = new jsPDF({
      orientation: "landscape",
      unit: "px",
      format: [BOARD_W, BOARD_H],
      hotfixes: ["px_scaling"],
    });

    doc.addImage(imgData, "PNG", 0, 0, BOARD_W, BOARD_H);

    elements
      .filter((el) => el.type === "link" && el.url)
      .forEach((el) => {
        // link() ignores rotation — fine for the common case (most link
        // cards aren't rotated), noted as a limitation for rotated ones
        doc.link(el.x, el.y, el.w, el.h, { url: el.url });
      });

    doc.save("patch.pdf");
  };

  // export as a standalone HTML file — the "functional" export.
  // Unlike the PNG, link cards stay real <a> tags and file cards stay
  // real openable/downloadable links; no backend involved, it's just a
  // single self-contained file.
  const handleExportHTML = () => {
    const bg = canvasImage
      ? `background-image:url('${escapeAttr(canvasImage)}');background-size:cover;background-position:center;background-color:${canvasBg};`
      : canvasPattern !== "none"
        ? (() => {
            const p = patternCSS(canvasPattern);
            return `background-color:${canvasBg};background-image:${p.backgroundImage};background-size:${p.backgroundSize};`;
          })()
        : `background-color:${canvasBg};`;

    const sorted = [...elements].sort(
      (a, b) => (a.zIndex || 0) - (b.zIndex || 0),
    );

    // figure out which fonts are actually used, so the export only loads
    // what it needs — presets go through the Google Fonts CDN (no next/font
    // available in a standalone file), custom uploads get their real bytes
    // embedded directly so the file stays self-contained
    const usedPresetIds = new Set();
    const usedCustomIds = new Set();
    sorted.forEach((el) => {
      if (el.type !== "text") return;
      const ff = el.fontFamily || "mono";
      if (ff.startsWith("custom:")) usedCustomIds.add(ff.slice(7));
      else usedPresetIds.add(ff);
    });

    const GOOGLE_FONT_PARAMS = {
      mono: "IBM+Plex+Mono:wght@400;500;600",
      display: "Space+Grotesk:wght@500;600;700",
      serif: "Playfair+Display:wght@400;600",
      sans: "Inter:wght@400;600",
      hand: "Caveat:wght@500;700",
      monoAlt: "JetBrains+Mono:wght@400;600",
    };
    const googleFontsLink =
      usedPresetIds.size > 0
        ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${[
            ...usedPresetIds,
          ]
            .map(
              (id) =>
                `family=${GOOGLE_FONT_PARAMS[id] || GOOGLE_FONT_PARAMS.mono}`,
            )
            .join("&")}&display=swap" />`
        : "";

    const customFontFaces = [...usedCustomIds]
      .map((id) => customFonts.find((f) => f.id === id))
      .filter(Boolean)
      .map(
        (f) =>
          `@font-face { font-family: "${f.family}"; src: url(${f.dataUrl}); }`,
      )
      .join("\n");

    const pieces = sorted
      .map((el) => {
        const common = `position:absolute;left:${el.x}px;top:${el.y}px;width:${el.w}px;height:${el.h}px;transform:rotate(${
          el.rotation || 0
        }deg);opacity:${el.opacity ?? 1};border-radius:${el.radius || 0}px;overflow:hidden;box-sizing:border-box;`;

        if (el.type === "color") {
          const clip =
            el.shape && el.shape !== "rect"
              ? `clip-path:path('${shapePathString(el.shape, el.w, el.h)}');`
              : "";
          return `<div style="${common}background:${el.bg};${clip}"></div>`;
        }
        if (el.type === "image" && el.src) {
          return `<div style="${common}"><img src="${escapeAttr(el.src)}" style="width:100%;height:100%;object-fit:cover;display:block;" alt="" /></div>`;
        }
        if (el.type === "text") {
          const textBg =
            el.bg && el.bg !== "transparent" ? el.bg : "transparent";
          const { family } = resolveFont(el.fontFamily);
          return `<div style="${common}background:${textBg};padding:14px;font-family:'${family}',ui-monospace,monospace;font-size:${
            el.fontSize || 16
          }px;color:${el.textColor || INK};white-space:pre-wrap;word-break:break-word;">${escapeHtml(el.text)}</div>`;
        }
        if (el.type === "link") {
          const imgHtml = el.image
            ? `<div style="flex:1;background-image:url('${escapeAttr(el.image)}');background-size:cover;background-position:center;"></div>`
            : `<div style="flex:1;background:rgba(13,13,12,0.06);"></div>`;
          return `<a href="${escapeAttr(el.url)}" target="_blank" rel="noopener noreferrer" style="${common}display:flex;flex-direction:column;background:#fff;border:1px solid rgba(13,13,12,0.2);text-decoration:none;color:inherit;">${imgHtml}<div style="padding:10px 12px;flex-shrink:0;"><div style="font-family:ui-monospace,monospace;font-weight:600;font-size:13px;color:#0d0d0c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(
            el.title,
          )}</div><div style="font-family:ui-monospace,monospace;font-size:11px;color:rgba(13,13,12,0.5);margin-top:2px;">${escapeHtml(
            el.domain,
          )}</div></div></a>`;
        }
        if (el.type === "file") {
          const meta = `${(el.fileType || "file").split("/").pop()} · ${Math.round((el.size || 0) / 1024)}kb — click to open`;
          return `<a href="${escapeAttr(el.dataUrl)}" download="${escapeAttr(el.name)}" target="_blank" style="${common}display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:#fff;border:1px solid rgba(13,13,12,0.2);text-decoration:none;color:inherit;padding:12px;text-align:center;"><div style="font-family:ui-monospace,monospace;font-weight:600;font-size:12px;color:#0d0d0c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;">${escapeHtml(
            el.name,
          )}</div><div style="font-family:ui-monospace,monospace;font-size:10px;color:rgba(13,13,12,0.5);text-transform:uppercase;">${escapeHtml(
            meta,
          )}</div></a>`;
        }
        return "";
      })
      .join("\n    ");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>cache — patch export</title>
${googleFontsLink}
<style>
* { box-sizing: border-box; } body { margin: 0; padding: 24px; background: #1c1b19; display: flex; justify-content: center; }
${customFontFaces}
</style>
</head>
<body>
  <div style="position:relative;width:${BOARD_W}px;height:${BOARD_H}px;${bg}box-shadow:0 12px 40px rgba(0,0,0,0.35);">
    ${pieces}
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "patch.html";
    a.click();
    URL.revokeObjectURL(url);
  };

  // share link (state packed into the URL hash — no backend needed for this starter)
  const handleShare = async () => {
    const encoded = await compressToBase64Url({
      elements,
      canvasBg,
      canvasPattern,
      canvasImage,
    });
    const url = `${window.location.origin}${window.location.pathname}#patch=${encoded}`;
    window.location.hash = `patch=${encoded}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus("cached — link copied");
    } catch {
      setCopyStatus("couldn't cache — copy the address bar");
    }
    setTimeout(() => setCopyStatus(""), 2000);
  };

  // close the background popover when clicking outside it
  useEffect(() => {
    if (!bgPanelOpen) return;
    const onClickOutside = (e) => {
      if (
        bgPanelRef.current?.contains(e.target) ||
        bgButtonRef.current?.contains(e.target)
      )
        return;
      setBgPanelOpen(false);
    };
    window.addEventListener("pointerdown", onClickOutside);
    return () => window.removeEventListener("pointerdown", onClickOutside);
  }, [bgPanelOpen]);

  // close the help popover when clicking outside it
  useEffect(() => {
    if (!helpPanelOpen) return;
    const onClickOutside = (e) => {
      if (
        helpPanelRef.current?.contains(e.target) ||
        helpButtonRef.current?.contains(e.target)
      )
        return;
      setHelpPanelOpen(false);
    };
    window.addEventListener("pointerdown", onClickOutside);
    return () => window.removeEventListener("pointerdown", onClickOutside);
  }, [helpPanelOpen]);

  // close the link-add popover when clicking outside it
  useEffect(() => {
    if (!linkPanelOpen) return;
    const onClickOutside = (e) => {
      if (
        linkPanelRef.current?.contains(e.target) ||
        linkButtonRef.current?.contains(e.target)
      )
        return;
      setLinkPanelOpen(false);
    };
    window.addEventListener("pointerdown", onClickOutside);
    return () => window.removeEventListener("pointerdown", onClickOutside);
  }, [linkPanelOpen]);

  // close the arrange popover when clicking outside it
  useEffect(() => {
    if (!arrangePanelOpen) return;
    const onClickOutside = (e) => {
      if (
        arrangePanelRef.current?.contains(e.target) ||
        arrangeButtonRef.current?.contains(e.target)
      )
        return;
      setArrangePanelOpen(false);
    };
    window.addEventListener("pointerdown", onClickOutside);
    return () => window.removeEventListener("pointerdown", onClickOutside);
  }, [arrangePanelOpen]);

  // tidy every piece on the patch into one layout, as a single undo step.
  // by color sorts first, then lays the gradient out as a grid
  const arrangePatch = async (layout) => {
    if (elements.length < 2) return;
    const snapshot = elements;
    let items = [...elements].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    if (layout === "color") items = await sortByColor(items);
    const placed =
      layout === "masonry"
        ? layoutMasonry(items)
        : layout === "scatter"
          ? layoutScatter(items)
          : layoutGrid(items);
    const byId = new Map(placed.map((p) => [p.id, p]));
    pushHistory(snapshot);
    setElements((prev) =>
      prev.map((el) => {
        const p = byId.get(el.id);
        if (!p) return el;
        const { id, ...rest } = p;
        return {
          ...el,
          x: Math.round(rest.x),
          y: Math.round(rest.y),
          w: Math.max(24, Math.round(rest.w)),
          h: Math.max(24, Math.round(rest.h)),
          rotation: rest.rotation,
        };
      }),
    );
    setSelectedId(null);
    setAllSelected(false);
    setMultiIds([]);
  };

  // close the download-options popover when clicking outside it
  useEffect(() => {
    if (!downloadPanelOpen) return;
    const onClickOutside = (e) => {
      if (
        downloadPanelRef.current?.contains(e.target) ||
        downloadButtonRef.current?.contains(e.target)
      )
        return;
      setDownloadPanelOpen(false);
    };
    window.addEventListener("pointerdown", onClickOutside);
    return () => window.removeEventListener("pointerdown", onClickOutside);
  }, [downloadPanelOpen]);

  // close the right-click context menu on any click elsewhere, or on scroll
  useEffect(() => {
    if (!contextMenu) return;
    const close = (e) => {
      if (contextMenuRef.current?.contains(e?.target)) return;
      setContextMenu(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [contextMenu]);

  // keyboard shortcuts: delete/backspace removes the selected piece (or every
  // piece, if select-all is active), cmd/ctrl+a selects all, cmd/ctrl+z undoes
  useEffect(() => {
    const onKeyDown = (e) => {
      const active = document.activeElement;
      const isTypingSomewhere =
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.isContentEditable);

      if (isTypingSomewhere) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        if (elements.length > 0) {
          setAllSelected(true);
          setMultiIds([]);
          setSelectedId(null);
        }
        return;
      }

      if (e.key === "Escape" && groupActive) {
        setAllSelected(false);
    setMultiIds([]);
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && groupActive) {
        e.preventDefault();
        const ids = new Set(groupIds);
        setElements((prev) => {
          pushHistory(prev);
          return prev.filter((el) => !ids.has(el.id));
        });
        setAllSelected(false);
    setMultiIds([]);
        return;
      }

      if ((e.key === "Delete" || e.key === "Backspace") && selectedId) {
        e.preventDefault();
        deleteElement(selectedId);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "x") {
        if (groupActive) {
          e.preventDefault();
          cutAllSelected();
        } else if (selectedId) {
          e.preventDefault();
          cutElement(selectedId);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
        if (groupActive) {
          e.preventDefault();
          copyAllSelected();
        } else if (selectedId) {
          e.preventDefault();
          copyElement(selectedId);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveNow();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedId, allSelected, multiIds, elements]);

  // viewfinder-bracket selection indicator and style panel now live outside
  // this component (see below) so their identity is stable across renders —
  // sliders and inputs no longer remount on every drag tick.

  return (
    <div
      style={{
        backgroundColor: GRAPHITE,
        backgroundImage:
          "linear-gradient(rgba(236,231,219,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(236,231,219,0.045) 1px, transparent 1px)",
        backgroundSize: "32px 32px, 32px 32px",
      }}
      className={styles.page}
    >
      {/* toolbar */}
      <div className={styles.toolbar}>
        <span className={`fg-brand ${styles.brand}`}>CACHE</span>

        <div style={{ position: "relative" }}>
          <button
            ref={helpButtonRef}
            onClick={() => setHelpPanelOpen((v) => !v)}
            className={styles.iconBtnPlain}
            title="help"
          >
            <HelpCircle size={15} />
          </button>
          {helpPanelOpen && (
            <div
              ref={helpPanelRef}
              className={styles.bgPanel}
              style={{ width: 240 }}
            >
              <p
                style={{
                  margin: 0,
                  fontSize: 12,
                  lineHeight: 1.6,
                  color: "rgba(236,231,219,0.8)",
                }}
              >
                paste anywhere on the patch, drag the corner dot to resize,
                double-click text to edit.
              </p>
              <a
                href="/case-study"
                style={{
                  fontSize: 12,
                  color: "#ece7db",
                  marginTop: 8,
                  display: "inline-block",
                }}
              >
                how this was built ↗
              </a>
            </div>
          )}
        </div>

        <button onClick={addText} className={styles.btn}>
          <Type size={13} /> <span className={styles.hideOnMobile}>text</span>
        </button>

        <div className={styles.swatchGroup}>
          <Square size={13} className={styles.swatchIcon} />
          {SWATCHES.map((s) => (
            <button
              key={s.hex}
              title={s.name}
              onClick={() => addColorBlock(s.hex)}
              style={{ background: s.hex }}
              className={styles.swatchDot}
            />
          ))}
        </div>

        <button
          onClick={() => fileInputRef.current?.click()}
          className={styles.btn}
        >
          <ImageIcon size={13} />{" "}
          <span className={styles.hideOnMobile}>image</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => e.target.files && handleFiles(e.target.files)}
        />

        <div style={{ position: "relative" }}>
          <button
            ref={linkButtonRef}
            onClick={() => setLinkPanelOpen((v) => !v)}
            className={styles.btn}
          >
            <Link2 size={13} />{" "}
            <span className={styles.hideOnMobile}>link</span>
          </button>
          {linkPanelOpen && (
            <div ref={linkPanelRef} className={styles.bgPanel}>
              <div className={styles.bgPanelLabel}>paste a url</div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (linkInputValue.trim()) {
                    addLink(linkInputValue.trim());
                    setLinkInputValue("");
                    setLinkPanelOpen(false);
                  }
                }}
                style={{ display: "flex", gap: 6 }}
              >
                <input
                  type="text"
                  value={linkInputValue}
                  onChange={(e) => setLinkInputValue(e.target.value)}
                  placeholder="https://…"
                  autoFocus
                  className={styles.linkTextInput}
                />
                <button
                  type="submit"
                  className={styles.smallBtn}
                  style={{ marginTop: 0 }}
                >
                  add
                </button>
              </form>
            </div>
          )}
        </div>

        <button
          onClick={() => fileUploadInputRef.current?.click()}
          className={styles.btn}
        >
          <Paperclip size={13} />{" "}
          <span className={styles.hideOnMobile}>file</span>
        </button>
        <input
          ref={fileUploadInputRef}
          type="file"
          accept=".pdf,.doc,.docx,.zip,.txt,.csv,.json,.xlsx,.xls,.ppt,.pptx,.mp3,.mp4,.mov,.wav,application/pdf,text/*,application/*,audio/*,video/*"
          hidden
          onChange={(e) => {
            if (e.target.files?.[0]) handleFileUpload(e.target.files[0]);
            e.target.value = "";
          }}
        />
        <input
          ref={fontUploadInputRef}
          type="file"
          accept=".woff,.woff2,.ttf,.otf"
          hidden
          onChange={(e) => {
            if (e.target.files?.[0]) addCustomFont(e.target.files[0]);
            e.target.value = "";
          }}
        />

        <div style={{ position: "relative" }}>
          <button
            ref={bgButtonRef}
            onClick={() => setBgPanelOpen((v) => !v)}
            className={styles.btn}
          >
            <span className={styles.hideOnMobile}>patch</span>
            <span
              aria-hidden="true"
              style={{
                width: 14,
                height: 14,
                border: "1px solid rgba(236,231,219,0.5)",
                backgroundColor: canvasBg,
                ...(canvasImage
                  ? {
                      backgroundImage: `url(${canvasImage})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }
                  : {
                      ...patternCSS(canvasPattern),
                      backgroundSize: "14px 14px",
                    }),
              }}
            />
          </button>

          {bgPanelOpen && (
            <div ref={bgPanelRef} className={styles.bgPanel}>
              <div className={styles.bgPanelLabel}>fill</div>
              <ColorPicker
                value={canvasBg}
                onChange={setCanvasBg}
                label="patch fill"
              />

              <div className={styles.bgPanelLabel}>pattern</div>
              <div className={styles.bgPatternRow}>
                {PATTERNS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setCanvasPattern(p.id)}
                    className={`${styles.bgPatternBtn} ${canvasPattern === p.id ? styles.bgPatternBtnActive : ""}`}
                    title={p.label}
                  >
                    {p.id !== "none" && (
                      <span
                        aria-hidden="true"
                        style={{
                          display: "inline-block",
                          width: 12,
                          height: 12,
                          marginRight: 5,
                          verticalAlign: "-2px",
                          backgroundColor: "#fff",
                          border: "1px solid rgba(13,13,12,0.3)",
                          ...patternCSS(p.id),
                          backgroundSize: "12px 12px",
                        }}
                      />
                    )}
                    {p.label}
                  </button>
                ))}
              </div>

              <div className={styles.bgPanelLabel}>background image</div>
              {canvasImage ? (
                <div className={styles.bgImagePreviewRow}>
                  <div
                    className={styles.bgImagePreview}
                    style={{ backgroundImage: `url(${canvasImage})` }}
                  />
                  <button
                    onClick={() => setCanvasImage(null)}
                    className={styles.smallBtn}
                  >
                    remove
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => bgImageInputRef.current?.click()}
                  className={styles.smallBtn}
                >
                  upload image
                </button>
              )}
              <input
                ref={bgImageInputRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) =>
                  e.target.files?.[0] && handleBgImage(e.target.files[0])
                }
              />
            </div>
          )}
        </div>

        <div style={{ position: "relative" }}>
          <button
            ref={arrangeButtonRef}
            onClick={() => setArrangePanelOpen((v) => !v)}
            className={styles.btn}
            title="arrange the patch"
          >
            <LayoutGrid size={13} />{" "}
            <span className={styles.hideOnMobile}>arrange</span>
          </button>
          {arrangePanelOpen && (
            <div ref={arrangePanelRef} className={styles.bgPanel}>
              <div className={styles.bgPanelLabel}>arrange the patch</div>
              {ARRANGE_LAYOUTS.map((l, i) => (
                <button
                  key={l.id}
                  disabled={elements.length < 2}
                  onClick={() => {
                    arrangePatch(l.id);
                    setArrangePanelOpen(false);
                  }}
                  className={styles.smallBtn}
                  style={{ width: "100%", ...(i === 0 ? { marginTop: 0 } : {}) }}
                >
                  {l.label}
                </button>
              ))}
              {elements.length < 2 && (
                <div className={styles.bgPanelLabel}>add a few pieces first</div>
              )}
            </div>
          )}
        </div>

        <div className={styles.toolbarEnd}>
          {(copyStatus || saveStatus || clipboardStatus) && (
            <span className={`${styles.copyStatus} ${styles.hideOnMobile}`}>
              {copyStatus || saveStatus || clipboardStatus}
            </span>
          )}
          <button
            onClick={saveNow}
            className={styles.btn}
            title="save (cmd/ctrl+s)"
          >
            <Save size={13} /> <span className={styles.hideBelowMd}>save</span>
          </button>
          <button
            onClick={undo}
            className={styles.btn}
            title="undo (cmd/ctrl+z)"
          >
            <Undo2 size={13} /> <span className={styles.hideBelowMd}>undo</span>
          </button>
          <button onClick={handleShare} className={styles.btn}>
            <Link2 size={13} />{" "}
            <span className={styles.hideBelowMd}>share</span>
          </button>
          <div style={{ position: "relative" }}>
            <button
              ref={downloadButtonRef}
              onClick={() => setDownloadPanelOpen((v) => !v)}
              style={{
                borderColor: BUTTER,
                background: BUTTER,
                border: "1px solid " + BUTTER,
              }}
              className={`${styles.btn} ${styles.btnPrimary}`}
            >
              <Download size={13} />{" "}
              <span className={styles.hideBelowMd}>download</span>
            </button>
            {downloadPanelOpen && (
              <div
                ref={downloadPanelRef}
                className={styles.bgPanel}
                style={{ right: 0, left: "auto" }}
              >
                <div className={styles.bgPanelLabel}>export as</div>
                <button
                  onClick={() => {
                    handleExport();
                    setDownloadPanelOpen(false);
                  }}
                  className={styles.smallBtn}
                  style={{ marginTop: 0, width: "100%" }}
                >
                  PNG — flat image
                </button>
                <button
                  onClick={() => {
                    handleExportHTML();
                    setDownloadPanelOpen(false);
                  }}
                  className={styles.smallBtn}
                  style={{ width: "100%" }}
                >
                  HTML — links & files stay clickable
                </button>
                <button
                  onClick={() => {
                    handleExportPDF();
                    setDownloadPanelOpen(false);
                  }}
                  className={styles.smallBtn}
                  style={{ width: "100%" }}
                >
                  PDF — clickable links
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className={styles.body}>
        {/* board */}
        <div ref={boardWrapRef} className={styles.boardWrap}>
          <div
            style={{
              width: BOARD_W * scale,
              height: BOARD_H * scale,
              flexShrink: 0,
            }}
          >
            <div
              ref={boardRef}
              onPointerDown={onPointerDownBoard}
              onContextMenu={(e) => {
                e.preventDefault();
                const rect = boardRef.current.getBoundingClientRect();
                setContextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  targetId: null,
                  boardX: (e.clientX - rect.left) / scale,
                  boardY: (e.clientY - rect.top) / scale,
                });
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (!isDraggingOver) setIsDraggingOver(true);
              }}
              onDragLeave={(e) => {
                if (
                  e.currentTarget === e.target ||
                  !e.currentTarget.contains(e.relatedTarget)
                ) {
                  setIsDraggingOver(false);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingOver(false);
                const files = e.dataTransfer?.files;
                if (!files || !files.length) return;
                const rect = boardRef.current.getBoundingClientRect();
                const dropPos = {
                  x: (e.clientX - rect.left) / scale,
                  y: (e.clientY - rect.top) / scale,
                };
                handleFiles(files, dropPos);
              }}
              style={{
                width: BOARD_W,
                height: BOARD_H,
                backgroundColor: canvasBg,
                ...(canvasImage
                  ? {
                      backgroundImage: `url(${canvasImage})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }
                  : patternCSS(canvasPattern)),
                position: "relative",
                boxShadow: isDraggingOver
                  ? `0 0 0 2px ${LAVENDER}, 0 12px 40px rgba(0,0,0,0.35)`
                  : "0 0 0 1px rgba(236,231,219,0.08), 0 12px 40px rgba(0,0,0,0.35)",
                transform: `scale(${scale})`,
                transformOrigin: "top left",
                overflow: "hidden",
              }}
            >
              {isDraggingOver && (
                <div className={styles.dropOverlay}>drop to add</div>
              )}
              {elements.length === 0 && (
                <div className={styles.emptyState}>
                  paste anything to start this patch
                </div>
              )}

              {/* a patch, literally — white fabric, black stitching, a tiny embroidered ⌘v as the one wink at what this thing actually does */}
              <svg
                width="64"
                height="44"
                viewBox="0 0 64 44"
                style={{
                  position: "absolute",
                  bottom: 16,
                  right: 16,
                  pointerEvents: "none",
                  userSelect: "none",
                }}
              >
                {/* fabric, edge kept dark for shape definition against the pale board */}
                <rect
                  x="1"
                  y="1"
                  width="62"
                  height="42"
                  rx="3"
                  fill="#ffffff"
                  stroke={INK}
                  strokeWidth="1"
                />
                {/* running stitch attaching it to the board */}
                <rect
                  x="7"
                  y="7"
                  width="50"
                  height="30"
                  rx="2"
                  fill="none"
                  stroke={INK}
                  strokeWidth="1.4"
                  strokeDasharray="2 3"
                  strokeLinecap="round"
                />
                {/* corner tack stitches */}
                {[
                  [4, 4],
                  [60, 4],
                  [4, 40],
                  [60, 40],
                ].map(([cx, cy], i) => (
                  <path
                    key={i}
                    d={`M${cx - 3},${cy} L${cx + 3},${cy} M${cx},${cy - 3} L${cx},${cy + 3}`}
                    stroke={INK}
                    strokeWidth="1.3"
                  />
                ))}
                {/* the embroidered detail */}
                <text
                  x="32"
                  y="26"
                  textAnchor="middle"
                  fontFamily="var(--font-mono)"
                  fontSize="10"
                  fill={INK}
                  letterSpacing="0.02em"
                >
                  ⌘v
                </text>
              </svg>

              {/* HUD readout, opposite corner */}
              <div
                style={{
                  position: "absolute",
                  bottom: 16,
                  left: 16,
                  fontSize: 10,
                  color: INK,
                  opacity: groupActive ? 0.6 : 0.35,
                  letterSpacing: "0.08em",
                  pointerEvents: "none",
                  userSelect: "none",
                  fontFamily: "var(--font-mono)",
                }}
              >
                {groupActive
                  ? `${groupIds.length} SELECTED — ⌘C COPY, ⌘X CUT, DELETE TO CLEAR, ESC TO CANCEL`
                  : `${BOARD_W}×${BOARD_H} / ${String(elements.length).padStart(3, "0")} ITEMS`}
              </div>

              {marquee && (
                <div
                  aria-hidden="true"
                  style={{
                    position: "absolute",
                    left: marquee.x,
                    top: marquee.y,
                    width: marquee.w,
                    height: marquee.h,
                    border: `1px dashed ${INK}`,
                    background: "rgba(201, 188, 224, 0.18)",
                    zIndex: 100000,
                    pointerEvents: "none",
                  }}
                />
              )}

              {elements
                .slice()
                .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
                .map((el) => (
                  <div
                    key={el.id}
                    onPointerDown={(e) => onPointerDownElement(e, el)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedId(el.id);
                      setAllSelected(false);
    setMultiIds([]);
                      setContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        targetId: el.id,
                      });
                    }}
                    style={{
                      position: "absolute",
                      left: el.x,
                      top: el.y,
                      width: el.w,
                      height: el.h,
                      transform: `rotate(${el.rotation || 0}deg)`,
                      opacity: el.opacity ?? 1,
                      zIndex: el.zIndex,
                      cursor: "grab",
                      touchAction: "none",
                      borderRadius:
                        el.type === "color" && el.shape && el.shape !== "rect"
                          ? 0
                          : el.radius || 0,
                      clipPath:
                        el.type === "color" && el.shape && el.shape !== "rect"
                          ? `path("${shapePathString(el.shape, el.w, el.h)}")`
                          : "none",
                      background:
                        el.type === "color"
                          ? el.bg
                          : el.type === "text"
                            ? el.bg
                            : "transparent",
                    }}
                  >
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        borderRadius: "inherit",
                        overflow: "hidden",
                      }}
                    >
                      {el.type === "image" && (
                        <img
                          src={el.src}
                          alt=""
                          draggable={false}
                          style={{
                            width: "100%",
                            height: "100%",
                            objectFit: "cover",
                            pointerEvents: "none",
                          }}
                        />
                      )}
                      {el.type === "text" && (
                        <div
                          contentEditable={editingId === el.id}
                          suppressContentEditableWarning
                          ref={(node) => {
                            if (
                              node &&
                              editingId === el.id &&
                              document.activeElement !== node
                            )
                              node.focus();
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setEditingId(el.id);
                          }}
                          onPointerDown={(e) => {
                            if (editingId === el.id) e.stopPropagation();
                          }}
                          onBlur={(e) => {
                            updateElement(el.id, {
                              text: e.currentTarget.innerText,
                            });
                            setEditingId(null);
                          }}
                          style={{
                            width: "100%",
                            height: "100%",
                            padding: 14,
                            fontSize: el.fontSize || 16,
                            color: el.textColor || INK,
                            outline: "none",
                            cursor: editingId === el.id ? "text" : "grab",
                            whiteSpace: "pre-wrap",
                            wordBreak: "break-word",
                            fontFamily: resolveFont(el.fontFamily).cssVar,
                          }}
                        >
                          {el.text}
                        </div>
                      )}
                      {el.type === "link" && (
                        <div className={styles.linkCard}>
                          {el.image ? (
                            <div
                              className={styles.linkCardImage}
                              style={{ backgroundImage: `url(${el.image})` }}
                            />
                          ) : (
                            <div
                              className={styles.linkCardImage}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <Link2 size={24} style={{ opacity: 0.3 }} />
                            </div>
                          )}
                          <div className={styles.linkCardBody}>
                            <div className={styles.linkCardTitle}>
                              {el.title}
                            </div>
                            <div className={styles.linkCardDomain}>
                              {el.domain}
                            </div>
                          </div>
                        </div>
                      )}
                      {el.type === "file" && (
                        <div className={styles.fileCard}>
                          <FileText
                            size={28}
                            style={{ color: INK, opacity: 0.6 }}
                          />
                          <div className={styles.fileCardName}>{el.name}</div>
                          <div className={styles.fileCardMeta}>
                            {(el.fileType || "file").split("/").pop()} ·{" "}
                            {Math.round((el.size || 0) / 1024)}kb
                          </div>
                        </div>
                      )}
                    </div>

                    {(el.type === "link" || el.type === "file") && (
                      <button
                        className={styles.openBtn}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          const target =
                            el.type === "link" ? el.url : el.dataUrl;
                          window.open(target, "_blank", "noopener,noreferrer");
                        }}
                        title={el.type === "link" ? "open link" : "open file"}
                      >
                        <ExternalLink size={13} />
                      </button>
                    )}
                    {(selectedId === el.id ||
                      allSelected ||
                      multiIds.includes(el.id)) && (
                      <CornerBrackets el={el} />
                    )}
                    {selectedId === el.id && (
                      <div
                        onPointerDown={(e) => onPointerDownResize(e, el)}
                        style={{
                          position: "absolute",
                          right: -8,
                          bottom: -8,
                          width: 14,
                          height: 14,
                          background: PINK,
                          border: `1px solid ${INK}`,
                          cursor: "nwse-resize",
                          touchAction: "none",
                        }}
                      />
                    )}
                    {selectedId === el.id &&
                      [
                        { left: -26, top: -26 },
                        { right: -26, top: -26 },
                        { left: -26, bottom: -26 },
                        { right: -26, bottom: -26 },
                      ].map((pos, i) => (
                        <div
                          key={i}
                          aria-hidden="true"
                          onPointerDown={(e) => onPointerDownRotate(e, el)}
                          style={{
                            position: "absolute",
                            ...pos,
                            width: 22,
                            height: 22,
                            cursor: ROTATE_CURSOR,
                            touchAction: "none",
                          }}
                        />
                      ))}
                    {rotatingId === el.id && (
                      <div
                        style={{
                          position: "absolute",
                          left: "50%",
                          top: -34,
                          transform: `translateX(-50%) rotate(${-(el.rotation || 0)}deg)`,
                          padding: "2px 6px",
                          background: INK,
                          color: "#fff",
                          fontFamily: "var(--font-mono), monospace",
                          fontSize: 11,
                          whiteSpace: "nowrap",
                          pointerEvents: "none",
                        }}
                      >
                        {el.rotation || 0}°
                      </div>
                    )}
                  </div>
                ))}
            </div>
          </div>
        </div>

        {contextMenu && (
          <div
            ref={contextMenuRef}
            className={styles.contextMenu}
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            {contextMenu.targetId ? (
              <>
                <button
                  onClick={() => {
                    copyElement(contextMenu.targetId);
                    setContextMenu(null);
                  }}
                  className={styles.contextMenuBtn}
                >
                  copy
                </button>
                <button
                  onClick={() => {
                    cutElement(contextMenu.targetId);
                    setContextMenu(null);
                  }}
                  className={styles.contextMenuBtn}
                >
                  cut
                </button>
                <button
                  onClick={() => {
                    duplicateElement(contextMenu.targetId);
                    setContextMenu(null);
                  }}
                  className={styles.contextMenuBtn}
                >
                  duplicate
                </button>
                <button
                  onClick={() => {
                    deleteElement(contextMenu.targetId);
                    setContextMenu(null);
                  }}
                  className={styles.contextMenuBtn}
                >
                  delete
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  pasteFromClipboard(contextMenu.boardX, contextMenu.boardY);
                  setContextMenu(null);
                }}
                className={styles.contextMenuBtn}
              >
                paste
              </button>
            )}
          </div>
        )}

        {/* style panel: floats in on desktop when something's selected, bottom sheet on mobile */}
        {!isMobile && selected && (
          <div
            className={styles.panel}
            style={{ transform: `translate(${panelPos.x}px, ${panelPos.y}px)` }}
          >
            <div className={styles.panelDragHandle}>
              <span
                onPointerDown={onPointerDownPanelDrag}
                onDoubleClick={() => setPanelPos({ x: 0, y: 0 })}
                title="drag to move, double-click to reset position"
                className={styles.panelDragGrip}
              >
                <GripVertical size={14} />
              </span>
              <span className={styles.panelDragLabel}>{selected.type}</span>
              <button
                onClick={() => setPanelMinimized((v) => !v)}
                className={styles.panelMinimizeBtn}
                title={panelMinimized ? "expand" : "minimize"}
              >
                {panelMinimized ? <ChevronUp size={14} /> : <Minus size={14} />}
              </button>
            </div>
            {!panelMinimized && (
              <StylePanelContent
                selected={selected}
                isMobile={isMobile}
                updateElement={updateElement}
                deleteElement={deleteElement}
                setSelectedId={setSelectedId}
                bringToFront={bringToFront}
                sendToBack={sendToBack}
                onAdjustStart={() => pushHistory(elements)}
                removeImageBackground={removeImageBackground}
                restoreImageBackground={restoreImageBackground}
                bgRemovalId={bgRemovalId}
                bgRemovalError={bgRemovalError}
                customFonts={customFonts}
                fontUploadInputRef={fontUploadInputRef}
              />
            )}
          </div>
        )}

        {isMobile && selected && (
          <div
            className={styles.mobileSheet}
            style={{
              maxHeight: panelMinimized ? "auto" : "55vh",
              boxShadow: "0 -4px 20px rgba(0,0,0,0.4)",
            }}
          >
            <StylePanelContent
              selected={selected}
              isMobile={isMobile}
              updateElement={updateElement}
              deleteElement={deleteElement}
              setSelectedId={setSelectedId}
              bringToFront={bringToFront}
              sendToBack={sendToBack}
              onAdjustStart={() => pushHistory(elements)}
              removeImageBackground={removeImageBackground}
              restoreImageBackground={restoreImageBackground}
              bgRemovalId={bgRemovalId}
              bgRemovalError={bgRemovalError}
              customFonts={customFonts}
              fontUploadInputRef={fontUploadInputRef}
              panelMinimized={panelMinimized}
              setPanelMinimized={setPanelMinimized}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// viewfinder-bracket selection indicator — sharp corner marks, not a soft outline.
// Defined outside CacheBoard so its identity is stable across renders.
function CornerBrackets({ el }) {
  const m = 9;
  const len = 15;
  const w = el.w;
  const h = el.h;
  return (
    <svg
      width={w + m * 2}
      height={h + m * 2}
      style={{
        position: "absolute",
        left: -m,
        top: -m,
        pointerEvents: "none",
        overflow: "visible",
      }}
    >
      <path
        d={`M ${0} ${len} L ${0} ${0} L ${len} ${0}`}
        fill="none"
        stroke={LAVENDER}
        strokeWidth={2}
        strokeLinecap="square"
      />
      <path
        d={`M ${w + m * 2 - len} ${0} L ${w + m * 2} ${0} L ${w + m * 2} ${len}`}
        fill="none"
        stroke={LAVENDER}
        strokeWidth={2}
        strokeLinecap="square"
      />
      <path
        d={`M ${0} ${h + m * 2 - len} L ${0} ${h + m * 2} L ${len} ${h + m * 2}`}
        fill="none"
        stroke={LAVENDER}
        strokeWidth={2}
        strokeLinecap="square"
      />
      <path
        d={`M ${w + m * 2 - len} ${h + m * 2} L ${w + m * 2} ${h + m * 2} L ${w + m * 2} ${h + m * 2 - len}`}
        fill="none"
        stroke={LAVENDER}
        strokeWidth={2}
        strokeLinecap="square"
      />
    </svg>
  );
}

// Style panel, also defined outside CacheBoard for the same reason — kept as a
// stable component so range/color inputs don't lose native drag state on every
// keystroke or slider tick.
function StylePanelContent({
  selected,
  isMobile,
  updateElement,
  deleteElement,
  setSelectedId,
  bringToFront,
  sendToBack,
  onAdjustStart,
  removeImageBackground,
  restoreImageBackground,
  bgRemovalId,
  bgRemovalError,
  customFonts,
  fontUploadInputRef,
  panelMinimized,
  setPanelMinimized,
}) {
  return (
    <>
      <div className={styles.panelHeader}>
        {isMobile && <span className={styles.typeLabel}>{selected.type}</span>}
        <div className={styles.iconRow}>
          <button
            onClick={() => deleteElement(selected.id)}
            className={styles.iconBtn}
          >
            <Trash2 size={16} />
          </button>
          {isMobile && (
            <button
              onClick={() => setPanelMinimized((v) => !v)}
              className={styles.iconBtnPlain}
              title={panelMinimized ? "expand" : "minimize"}
            >
              {panelMinimized ? <ChevronUp size={18} /> : <Minus size={18} />}
            </button>
          )}
          {isMobile && (
            <button
              onClick={() => setSelectedId(null)}
              className={styles.iconBtnPlain}
            >
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      {!(isMobile && panelMinimized) && (
        <>
          {selected.type === "image" && BG_REMOVAL_ENABLED && (
            <div className={styles.field}>
              background removal
              {bgRemovalId === selected.id ? (
                <span className={styles.processingLabel}>
                  removing background…
                </span>
              ) : (
                <div className={styles.frontBackRow} style={{ marginTop: 4 }}>
                  <button
                    onClick={() => removeImageBackground(selected.id)}
                    className={styles.smallBtn}
                    style={{ marginTop: 0 }}
                  >
                    remove background
                  </button>
                  {selected.originalSrc && (
                    <button
                      onClick={() => restoreImageBackground(selected.id)}
                      className={styles.smallBtn}
                      style={{ marginTop: 0 }}
                    >
                      restore original
                    </button>
                  )}
                </div>
              )}
              {bgRemovalError && bgRemovalId === null && (
                <span className={styles.errorLabel}>{bgRemovalError}</span>
              )}
            </div>
          )}

          {(selected.type === "color" || selected.type === "text") && (
            <div className={styles.field}>
              {selected.type === "color" ? "fill" : "background"}
              <ColorPicker
                value={selected.bg === "transparent" ? "#ffffff" : selected.bg}
                onChange={(hex) => updateElement(selected.id, { bg: hex })}
                onAdjustStart={onAdjustStart}
                label="fill"
              />
            </div>
          )}

          {selected.type === "color" && (
            <div className={styles.field}>
              shape
              <div className={styles.bgPatternRow}>
                {SHAPES.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => updateElement(selected.id, { shape: s.id })}
                    className={`${styles.bgPatternBtn} ${
                      (selected.shape || "rect") === s.id
                        ? styles.bgPatternBtnActive
                        : ""
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {selected.type === "text" && (
            <>
              <div className={styles.field}>
                text color
                <ColorPicker
                  value={selected.textColor || INK}
                  onChange={(hex) =>
                    updateElement(selected.id, { textColor: hex })
                  }
                  onAdjustStart={onAdjustStart}
                  label="text color"
                />
              </div>
              <label className={styles.field}>
                font size — {selected.fontSize || 16}px
                <input
                  onPointerDown={onAdjustStart}
                  type="range"
                  min="10"
                  max="48"
                  value={selected.fontSize || 16}
                  onChange={(e) =>
                    updateElement(selected.id, {
                      fontSize: Number(e.target.value),
                    })
                  }
                />
              </label>
              <div className={styles.field}>
                font
                <div className={styles.bgPatternRow}>
                  {FONT_PRESETS.map((f) => (
                    <button
                      key={f.id}
                      onClick={() =>
                        updateElement(selected.id, { fontFamily: f.id })
                      }
                      style={{ fontFamily: f.cssVar }}
                      className={`${styles.bgPatternBtn} ${
                        (selected.fontFamily || "mono") === f.id
                          ? styles.bgPatternBtnActive
                          : ""
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  {customFonts.map((f) => (
                    <button
                      key={f.id}
                      onClick={() =>
                        updateElement(selected.id, {
                          fontFamily: `custom:${f.id}`,
                        })
                      }
                      style={{ fontFamily: `"${f.family}"` }}
                      className={`${styles.bgPatternBtn} ${
                        selected.fontFamily === `custom:${f.id}`
                          ? styles.bgPatternBtnActive
                          : ""
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  <button
                    onClick={() => fontUploadInputRef.current?.click()}
                    className={styles.bgPatternBtn}
                  >
                    + upload
                  </button>
                </div>
              </div>
              <button
                onClick={() =>
                  updateElement(selected.id, {
                    bg:
                      selected.bg === "transparent" ? "#ffffff" : "transparent",
                  })
                }
                className={styles.smallBtn}
              >
                {selected.bg === "transparent"
                  ? "add background"
                  : "make transparent"}
              </button>
            </>
          )}

          {!(
            selected.type === "color" &&
            selected.shape &&
            selected.shape !== "rect"
          ) && (
            <label className={styles.field}>
              corner radius — {selected.radius ?? 0}px
              <input
                onPointerDown={onAdjustStart}
                type="range"
                min="0"
                max="80"
                value={selected.radius ?? 0}
                onChange={(e) =>
                  updateElement(selected.id, { radius: Number(e.target.value) })
                }
              />
            </label>
          )}

          <div className={styles.field}>
            rotation — {selected.rotation ?? 0}°
            <RotationKnob
              value={selected.rotation ?? 0}
              onChange={(deg) => updateElement(selected.id, { rotation: deg })}
              onAdjustStart={onAdjustStart}
            />
          </div>

          <label className={styles.field}>
            opacity — {Math.round((selected.opacity ?? 1) * 100)}%
            <input
              onPointerDown={onAdjustStart}
              type="range"
              min="10"
              max="100"
              value={Math.round((selected.opacity ?? 1) * 100)}
              onChange={(e) =>
                updateElement(selected.id, {
                  opacity: Number(e.target.value) / 100,
                })
              }
            />
          </label>

          <div className={styles.frontBackRow}>
            <button
              onClick={() => bringToFront(selected.id)}
              className={styles.frontBackBtn}
            >
              <ChevronUp size={13} /> front
            </button>
            <button
              onClick={() => sendToBack(selected.id)}
              className={styles.frontBackBtn}
            >
              <ChevronDown size={13} /> back
            </button>
          </div>
        </>
      )}
    </>
  );
}

// a real rotary knob for rotation — the one control where "turn a dial" and
// "the thing it does" are literally the same motion, unlike font size/
// opacity/corner radius where a knob would just be a slider wearing a
// costume. The knob's visual angle maps 1:1 to the actual rotation value
// (both run the full -180 to 180), so there's no unit conversion happening
// anywhere — what you see is exactly the number being set.
function RotationKnob({ value, onChange, onAdjustStart }) {
  const knobRef = useRef(null);
  const draggingRef = useRef(false);

  const angleFromPointer = (clientX, clientY) => {
    const rect = knobRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (angle > 180) angle -= 360;
    return Math.round(angle);
  };

  const onPointerDown = (e) => {
    e.stopPropagation();
    onAdjustStart?.();
    draggingRef.current = true;
    onChange(angleFromPointer(e.clientX, e.clientY));
    const onMove = (ev) => {
      if (draggingRef.current)
        onChange(angleFromPointer(ev.clientX, ev.clientY));
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // compass-style tick marks every 45° around the full circle, for the same
  // "readable instrument" feel as the corner HUD and selection brackets
  const ticks = [-180, -135, -90, -45, 0, 45, 90, 135];

  return (
    <div
      ref={knobRef}
      onPointerDown={onPointerDown}
      title="drag to rotate"
      style={{
        width: 52,
        height: 52,
        margin: "6px auto 2px",
        position: "relative",
        cursor: "pointer",
        touchAction: "none",
      }}
    >
      <svg
        width="52"
        height="52"
        viewBox="0 0 52 52"
        style={{ position: "absolute", inset: 0 }}
      >
        <circle
          cx="26"
          cy="26"
          r="24"
          fill="#1c1b19"
          stroke="rgba(236,231,219,0.3)"
          strokeWidth="1.5"
        />
        {ticks.map((t) => (
          <line
            key={t}
            x1="26"
            y1="4"
            x2="26"
            y2="8"
            stroke="rgba(236,231,219,0.35)"
            strokeWidth="1.5"
            transform={`rotate(${t} 26 26)`}
          />
        ))}
        <line
          x1="26"
          y1="26"
          x2="26"
          y2="8"
          stroke="#ece7db"
          strokeWidth="2"
          strokeLinecap="round"
          transform={`rotate(${value ?? 0} 26 26)`}
        />
        <circle cx="26" cy="26" r="3" fill="#ece7db" />
      </svg>
    </div>
  );
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const paragraphs = text.split("\n");
  let cursorY = y;
  paragraphs.forEach((paragraph) => {
    const words = paragraph.split(" ");
    let line = "";
    for (let n = 0; n < words.length; n++) {
      const testLine = line + words[n] + " ";
      if (ctx.measureText(testLine).width > maxWidth && n > 0) {
        ctx.fillText(line, x, cursorY);
        line = words[n] + " ";
        cursorY += lineHeight;
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line, x, cursorY);
    cursorY += lineHeight;
  });
}
