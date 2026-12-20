// Render the black-and-white profile cards (light primary, dark variant)
// as animated SVGs, plus README.md and a local preview.html.
// Personal details come only from profile/config.json.
// Real numbers come only from profile/data/github.json (written by fetch.mjs);
// without it, stats/languages/streak use sample data labelled "Sample data".
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import subsetFont from "subset-font";
import * as simpleIcons from "simple-icons";
import * as legacyIcons from "simple-icons-legacy";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));

const dataArgIndex = process.argv.indexOf("--data");
const dataPath =
  dataArgIndex >= 0 ? process.argv[dataArgIndex + 1] : join(here, "data", "github.json");
const hasRealData = existsSync(dataPath);
const data = hasRealData ? JSON.parse(await readFile(dataPath, "utf8")) : sampleData();
const sample = !hasRealData;


const THEMES = {
  light: {
    card: "#FFFFFF", tile: "#F3F4F6", text: "#0A0A0A", secondary: "#5B6470", border: "#E1E4E8",
    squares: ["#EBEDF0", "#D1D5DB", "#9AA3AF", "#6B7280", "#454B54", "#1F2328", "#000000"],
  },
  dark: {
    card: "#0A0A0A", tile: "#17171B", text: "#FFFFFF", secondary: "#9AA3AF", border: "#26262B",
    squares: ["#161B22", "#2A2F36", "#454B54", "#6B7280", "#9AA3AF", "#D1D5DB", "#FFFFFF"],
  },
};

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Deterministic pseudo-random so renders are stable between runs.
function rng(seedText) {
  let seed = 2166136261;
  for (const ch of seedText) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  return () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822519);
    seed ^= seed >>> 13;
    return ((seed >>> 0) % 100000) / 100000;
  };
}

function hash7(text) {
  let h = 5381;
  for (const ch of text) h = Math.imul(h, 33) ^ ch.charCodeAt(0);
  return (h >>> 0).toString(16).padStart(7, "0").slice(0, 7);
}

// Animation: cards ease in ONCE and then STAY (Vi, 2026-12-20), except
// the header photo + VI squares, which keep the old erase/rebuild cycle,
// and the contribution snake game. Resting state = finished card.
function animationCss() {
  let css = "";
  for (let b = 0; b < 20; b++) {
    const delay = (b * 0.07).toFixed(2);
    css += `.b${b}{transform-box:fill-box;transform-origin:center;animation:popIn .9s ease ${delay}s both}`;
    css += `.f${b}{animation:fadeIn .9s ease ${delay}s both}`;
  }
  css += `@keyframes popIn{from{opacity:0;transform:scale(.35)}to{opacity:1;transform:scale(1)}}`;
  css += `@keyframes fadeIn{from{opacity:0}to{opacity:1}}`;
  css += `.stay{animation:fadeIn .6s ease both}`;
  // About typewriter, CSS only (SMIL does not run in GitHub <img> on
  // Vi's devices): each character is a tspan fading in at its turn;
  // the cursor rides the typing edge via translateX(--tw).
  css += `.tc{animation:typeChar .04s linear both}`;
  css += `@keyframes typeChar{from{opacity:0}to{opacity:1}}`;
  css += `.typeCursor{opacity:0;animation:typeCursor 1s linear both}`;
  css += `@keyframes typeCursor{0%{opacity:0;transform:translateX(0)}5%{opacity:1}92%{opacity:1}100%{opacity:0;transform:translateX(var(--tw))}}`;
  css += `.draw{stroke-dasharray:1000;stroke-dashoffset:1000;animation:draw 2.4s ease .2s forwards}`;
  css += `@keyframes draw{to{stroke-dashoffset:0}}`;
  css += `.sweep{animation:sweep 2.6s ease .5s both}`;
  css += `@keyframes sweep{from{transform:translateX(-460px);opacity:0}35%{opacity:.32}to{transform:translateX(460px);opacity:0}}`;
  // Header photo + VI squares: the OLD erase effect (Vi, 2026-12-20):
  // squares build up bucket by bucket, hold, erase, then rebuild on a
  // loop. Only the header photo/VI use this; title/tagline stay, and
  // every other card eases in once and stays.
  for (let b = 0; b < 20; b++) {
    const inStart = (b * 0.9).toFixed(1), inEnd = (b * 0.9 + 5).toFixed(1);
    const outStart = (58 + b * 0.7).toFixed(1), outEnd = (58 + b * 0.7 + 5).toFixed(1);
    css += `.e${b}{transform-box:fill-box;transform-origin:center;animation:erase${b} 11s ease-in-out infinite}`;
    css += `@keyframes erase${b}{0%,${inStart}%{opacity:0;transform:scale(.3)}${inEnd}%,${outStart}%{opacity:1;transform:scale(1)}${outEnd}%,100%{opacity:0;transform:scale(.3)}}`;
    // Photo cells: identical erase timing/phase, opacity only variant
    // kept for grouped paths.
    css += `.p${b}{animation:perase${b} 11s ease-in-out infinite}`;
    css += `@keyframes perase${b}{0%,${inStart}%{opacity:0}${inEnd}%,${outStart}%{opacity:1}${outEnd}%,100%{opacity:0}}`;
  }
  css += `@media (prefers-reduced-motion:reduce){*{animation:none!important;opacity:1!important}}`;
  return css;
}
const ANIM_CSS = animationCss();
const bucket = (order, total) =>
  Math.max(0, Math.min(19, Math.floor((order / Math.max(1, total)) * 20)));

function text(x, y, str, o = {}) {
  const size = o.size ?? 24;
  const anchor = o.anchor ? ` text-anchor="${o.anchor}"` : "";
  const weight = o.weight ? ` font-weight="${o.weight}"` : "";
  const spacing = o.spacing ? ` letter-spacing="${o.spacing}"` : "";
  const cls = o.cls ? ` class="${o.cls}"` : "";
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${o.fill}"${anchor}${weight}${spacing}${cls}>${esc(str)}</text>`;
}

function square(x, y, size, fill, b = null, r = null, prefix = "b") {
  const cls = b === null ? "" : ` class="${prefix}${b}"`;
  const radius = r ?? Math.max(2, Math.round(size * 0.22));
  return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${size}" height="${size}" rx="${radius}" fill="${fill}"${cls}/>`;
}

function frame(theme, w, h, inner, title) {
  return {
    w, h, title,
    body:
      `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="24" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"/>` +
      inner,
  };
}

function cardTitle(theme, label, w, sampleLabel = false) {
  let out = text(44, 58, label, { size: 21, fill: theme.secondary, weight: 700, spacing: 4, cls: "f0" });
  if (sampleLabel) {
    out += text(w - 44, 58, "Sample data", { size: 18, fill: theme.secondary, anchor: "end", cls: "f0" });
  }
  return out;
}

function wrapText(str, maxChars) {
  const words = String(str).split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if ((line + " " + word).trim().length > maxChars && line) {
      lines.push(line);
      line = word;
    } else {
      line = (line + " " + word).trim();
    }
  }
  if (line) lines.push(line);
  return lines;
}

// ---------- sample data (only when no fetched data file exists) ----------
function sampleData() {
  const rand = rng("sample-calendar");
  const days = [];
  const today = new Date();
  for (let i = 363; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86400000);
    const dow = d.getDay();
    let count = 0;
    const r = rand();
    if (dow !== 0 && r > 0.42) count = 1 + Math.floor(rand() * 6);
    if (i >= 40 && i < 52) count = 3 + Math.floor(rand() * 5); // one clear longest streak
    if (i < 5) count = 2 + Math.floor(rand() * 4); // current streak
    days.push({ date: d.toISOString().slice(0, 10), count });
  }
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push({ days: days.slice(i, i + 7) });
  }
  return {
    followers: 24, repos: 12, stars: 57, commits: 248, pullRequests: 36, issues: 18,
    totalContributions: days.reduce((a, d) => a + d.count, 0),
    languages: [
      { name: "C#", percent: 46 }, { name: "JavaScript", percent: 34 },
      { name: "HTML", percent: 12 }, { name: "CSS", percent: 8 },
    ],
    weeks,
  };
}

function streakStats(weeks) {
  const days = weeks.flatMap((w) => w.days).slice().sort((a, b) => a.date.localeCompare(b.date));
  let longest = { length: 0, start: null, end: null };
  let run = 0, runStart = null;
  for (const day of days) {
    if (day.count > 0) {
      if (run === 0) runStart = day.date;
      run++;
      if (run > longest.length) longest = { length: run, start: runStart, end: day.date };
    } else {
      run = 0;
    }
  }
  let current = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i].count > 0) current++;
    else if (i === days.length - 1) continue; // today may simply have no commits yet
    else break;
  }
  const longestDates = new Set();
  if (longest.start) {
    for (const day of days) {
      if (day.date >= longest.start && day.date <= longest.end && day.count > 0) longestDates.add(day.date);
    }
  }
  return { days, longest, current, longestDates };
}

const fmtDate = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

// ---------- photo ----------
// 40x40 rounded squares, 7 levels from the theme square palette
// (original version, restored 2026-12-20 per Vi -- the 72x72/24-shade
// accuracy version looked worse). Light: dark photo parts -> black
// squares. Dark: same levels through the inverted palette, so dark
// photo parts -> white squares.
const PHOTO_N = 40;
async function photoGrays(theme) {
  // Photo source: avatar.jpg if present, else avatar.jpg.b64 (base64 text,
  // so the repo stays text-only and pushable through UTF-8-only tooling).
  const avatarPath = join(here, "avatar.jpg");
  const avatarInput = existsSync(avatarPath)
    ? avatarPath
    : Buffer.from((await readFile(join(here, "avatar.jpg.b64"), "utf8")).replace(/\s/g, ""), "base64");
  const { data: pixels } = await sharp(avatarInput)
    .resize(PHOTO_N, PHOTO_N, { fit: "cover" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const grays = [];
  for (let i = 0; i < PHOTO_N * PHOTO_N; i++) {
    const darkness = (255 - pixels[i]) / 255;
    const t = Math.min(1, Math.max(0, (darkness - 0.04) / 0.92));
    const level = Math.round(t * 6); // 7 levels, 0..6
    grays.push(theme.squares[level]);
  }
  return grays;
}

// ---------- 5x7 pixel font for the header name ----------
const GLYPHS = {
  A: ["01110","10001","10001","11111","10001","10001","10001"],
  B: ["11110","10001","10001","11110","10001","10001","11110"],
  C: ["01110","10001","10000","10000","10000","10001","01110"],
  D: ["11100","10010","10001","10001","10001","10010","11100"],
  E: ["11111","10000","10000","11110","10000","10000","11111"],
  F: ["11111","10000","10000","11110","10000","10000","10000"],
  G: ["01110","10001","10000","10111","10001","10001","01111"],
  H: ["10001","10001","10001","11111","10001","10001","10001"],
  I: ["01110","00100","00100","00100","00100","00100","01110"],
  J: ["00111","00010","00010","00010","00010","10010","01100"],
  K: ["10001","10010","10100","11000","10100","10010","10001"],
  L: ["10000","10000","10000","10000","10000","10000","11111"],
  M: ["10001","11011","10101","10101","10001","10001","10001"],
  N: ["10001","11001","10101","10011","10001","10001","10001"],
  O: ["01110","10001","10001","10001","10001","10001","01110"],
  P: ["11110","10001","10001","11110","10000","10000","10000"],
  Q: ["01110","10001","10001","10001","10101","10010","01101"],
  R: ["11110","10001","10001","11110","10100","10010","10001"],
  S: ["01111","10000","10000","01110","00001","00001","11110"],
  T: ["11111","00100","00100","00100","00100","00100","00100"],
  U: ["10001","10001","10001","10001","10001","10001","01110"],
  V: ["10001","10001","10001","10001","10001","01010","00100"],
  W: ["10001","10001","10001","10101","10101","10101","01010"],
  X: ["10001","01010","00100","00100","00100","01010","10001"],
  Y: ["10001","10001","01010","00100","00100","00100","00100"],
  Z: ["11111","00001","00010","00100","01000","10000","11111"],
  i: ["00100","00000","01100","00100","00100","00100","01110"],
  l: ["01100","00100","00100","00100","00100","00100","01110"],
  " ": ["00000","00000","00000","00000","00000","00000","00000"],
};
const glyphFor = (ch) => GLYPHS[ch] ?? GLYPHS[ch.toUpperCase()] ?? GLYPHS[" "];

// ---------- cards ----------
async function headerCard(theme, themeName) {
  const W = 1280, H = 440;
  // One consistent 44px padding grid for the whole header, matching
  // every other card (Vi, 2026-12-20): content bounds are
  // x 44..1236, y 44..396. Photo frame fills the left bound exactly
  // (44,44,352x352); divider at x=440 is 44px right of the frame;
  // the VI section starts 44px right of the divider (x=484) and
  // ends at the 44px right bound (x=1236). VI grid top = 44 and
  // tagline baseline = 396, so top/bottom padding match too.
  const PAD = 44;
  let inner = "";
  // Photo: 40x40 rounded squares, left, one rect per square with the
  // same erase bucket classes as the VI squares.
  const grays = await photoGrays(theme);
  const frameSize = H - 2 * PAD; // 352
  const frameX = PAD, frameY = PAD;
  const gridSize = frameSize - 20; // equal 10px frame inset all sides
  const pitch = gridSize / (PHOTO_N - 0.16), cell = pitch * 0.84;
  const px = frameX + 10, py = frameY + 10;
  inner += `<g><rect x="${frameX}" y="${frameY}" width="${frameSize}" height="${frameSize}" rx="18" fill="none" stroke="${theme.border}" stroke-width="2"/>`;
  for (let gy = 0; gy < PHOTO_N; gy++) {
    for (let gx = 0; gx < PHOTO_N; gx++) {
      const fill = grays[gy * PHOTO_N + gx];
      const b = bucket(gx + gy, 2 * PHOTO_N);
      inner += square(px + gx * pitch, py + gy * pitch, Number(cell.toFixed(1)), fill, b, 2, "e");
    }
  }
  inner += `</g>`;
  // Divider, spanning exactly the padded content height.
  const dividerX = frameX + frameSize + PAD; // 440
  inner += `<line x1="${dividerX}" y1="${PAD}" x2="${dividerX}" y2="${H - PAD}" stroke="${theme.border}" stroke-width="2"/>`;
  // Name in pixel squares over a faint random contribution grid.
  const name = config.name || config.username;
  const cols = name.length * 6 - 1;
  const nCell = 29, nGap = 5, nPitch = nCell + nGap;
  const nameW = cols * nPitch - nGap, nameH = 7 * nPitch - nGap;
  const areaX = dividerX + PAD, areaW = W - PAD - areaX;
  const nx = areaX + (areaW - nameW) / 2;
  const ny = PAD + nPitch;
  const rand = rng("header-grid-" + name);
  const bgCols = cols + 6, bgRows = 8;
  const bgX = nx - 3 * nPitch, bgY = ny - nPitch;
  const nameCells = new Set();
  [...name].forEach((ch, gi) => {
    glyphFor(ch).forEach((row, ry) => {
      [...row].forEach((bit, rx) => {
        if (bit === "1") nameCells.add(`${gi * 6 + rx},${ry}`);
      });
    });
  });
  for (let gy = 0; gy < bgRows; gy++) {
    for (let gx = 0; gx < bgCols; gx++) {
      const key = `${gx - 3},${gy - 1}`;
      const x = bgX + gx * nPitch, y = bgY + gy * nPitch;
      if (nameCells.has(key)) {
        inner += square(x, y, nCell, theme.squares[6], bucket(gx, bgCols), 7, "e");
      } else {
        const r = rand();
        // Keep the random grid faint (levels 0-1 only) so the name letters
        // in full-strength squares read clearly against it.
        const level = r > 0.72 ? 1 : 0;
        inner += square(x, y, nCell, theme.squares[level], bucket(gx + gy, bgCols + bgRows), 7, "e");
      }
    }
  }
  // Soft light sweep across the name.
  const sweepColour = themeName === "light" ? "#9AA3AF" : "#FFFFFF";
  inner += `<defs><linearGradient id="sweepGrad" x1="0" x2="1"><stop offset="0" stop-color="${sweepColour}" stop-opacity="0"/><stop offset=".5" stop-color="${sweepColour}" stop-opacity=".25"/><stop offset="1" stop-color="${sweepColour}" stop-opacity="0"/></linearGradient>` +
    `<clipPath id="nameClip"><rect x="${nx - 6}" y="${ny - 6}" width="${nameW + 12}" height="${nameH + 12}" rx="12"/></clipPath></defs>`;
  inner += `<g clip-path="url(#nameClip)"><rect class="sweep" x="${nx}" y="${ny - 10}" width="180" height="${nameH + 20}" fill="url(#sweepGrad)"/></g>`;
  // Role, location (only if set), username.
  const centreX = areaX + areaW / 2;
  // Tagline baseline lands exactly on the bottom padding bound
  // (H - PAD = 396); role sits one 38px line above it.
  let ty = H - PAD - 38;
  const roleSize = Math.min(34, Math.floor(areaW / Math.max(1, config.role.length * 0.62)));
  inner += text(centreX, ty, config.role, { size: roleSize, fill: theme.text, weight: 700, anchor: "middle", cls: "f6" });
  ty += 38;
  const sub = [config.tagline, config.location, "@" + config.username].filter(Boolean).join("  ·  ");
  const subSize = Math.min(23, Math.floor(areaW / Math.max(1, sub.length * 0.62)));
  inner += text(centreX, ty, sub, { size: subSize, fill: theme.secondary, anchor: "middle", cls: "f8" });
  return frame(theme, W, H, inner, `${name} — ${config.role}`);
}


function aboutCard(theme) {
  const W = 1280;
  const rows = (config.about ?? []).slice(0, 4);
  const xLine = 78;
  let y = 158;
  const laidOut = rows.map((row, i) => {
    const msgX = i === 0 ? 468 : 236;
    const maxChars = Math.floor((1040 - msgX) / (26 * 0.62));
    const lines = wrapText(row.message, maxChars);
    const entry = { row, i, msgX, lines, y };
    y += lines.length * 36 + 20;
    return entry;
  });
  const H = y - 20 + 44;
  let inner = cardTitle(theme, "ABOUT", W);
  inner += text(44, 104, "$ git log --graph --oneline", { size: 23, fill: theme.secondary, cls: "f1" });

  // Typewriter timing: strictly sequential -- entry 1 types fully
  // (prefix, then each wrapped line in turn), then entry 2, etc.
  // Untyped entries are completely hidden (clip width 0). Path grows
  // with the typing; after the last entry everything stays.
  const CHAR_T = 0.028, PREFIX_T = 0.35, GAP_T = 0.35;
  const entryTiming = [];
  let clock = 0.5;
  laidOut.forEach(({ lines }) => {
    const lineDurs = lines.map((l) => Math.max(0.3, l.length * CHAR_T));
    const dur = PREFIX_T + lineDurs.reduce((a, b) => a + b, 0);
    entryTiming.push({ start: clock, dur, lineDurs });
    clock += dur + GAP_T;
  });
  const totalTime = clock;

  // Square branch path growing downward in step with the typing.
  if (laidOut.length) {
    const topY = laidOut[0].y - 8, botY = laidOut[laidOut.length - 1].y - 8;
    const shades = [2, 3, 4, 3];
    let si = 0;
    const steps = Math.max(1, Math.floor((botY - topY) / 17));
    for (let py = topY; py <= botY; py += 17) {
      const delay = (0.5 + (si / steps) * (totalTime - 0.7)).toFixed(2);
      inner += `<rect class="stay" style="animation-delay:${delay}s" x="${xLine - 5}" y="${py - 5}" width="10" height="10" rx="3" fill="${theme.squares[shades[si % shades.length]]}"/>`;
      si++;
    }
  }

  laidOut.forEach(({ row, i, msgX, lines, y: entryY }) => {
    const { start, dur, lineDurs } = entryTiming[i];
    // Node pops in when its entry starts typing.
    inner += i === 0
      ? `<rect class="stay" style="animation-delay:${start.toFixed(2)}s" x="${xLine - 11}" y="${entryY - 19}" width="22" height="22" rx="5" fill="${theme.card}" stroke="${theme.squares[6]}" stroke-width="4"/>`
      : `<rect class="stay" style="animation-delay:${start.toFixed(2)}s" x="${xLine - 11}" y="${entryY - 19}" width="22" height="22" rx="5" fill="${theme.squares[6]}"/>`;
    // Prefix (hash + HEAD) types first, character by character (CSS
    // opacity per tspan), so nothing of this entry is visible before
    // its turn. SMIL clip animation does not run in GitHub <img> on
    // Vi's devices, so the whole typewriter is CSS only.
    const typedText = (x, y, str, size, fill, t0, durT, weight = null) => {
      const chars = [...str];
      const tspans = chars.map((ch, ci) =>
        `<tspan class="tc" style="animation-delay:${(t0 + (ci / Math.max(1, chars.length)) * durT).toFixed(3)}s">${esc(ch)}</tspan>`).join("");
      const w = weight ? ` font-weight="${weight}"` : "";
      return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}"${w} xml:space="preserve">${tspans}</text>`;
    };
    const hash = hash7(row.message);
    const prefixChars = hash.length + (i === 0 ? "(HEAD -> main)".length : 0);
    inner += typedText(118, entryY, hash, 24, theme.secondary,
      start, PREFIX_T * (hash.length / prefixChars));
    if (i === 0) {
      inner += typedText(236, entryY, "(HEAD -> main)", 24, theme.text,
        start + PREFIX_T * (hash.length / prefixChars),
        PREFIX_T * ("(HEAD -> main)".length / prefixChars), 700);
    }
    // Each wrapped message line types in turn, cursor riding its edge.
    let t = start + PREFIX_T;
    lines.forEach((line, li) => {
      const lineW = Math.ceil(line.length * 26 * 0.62) + 12;
      inner += typedText(msgX, entryY + li * 36, line, 26, theme.text, t, lineDurs[li]);
      inner += `<rect class="typeCursor" style="--tw:${lineW}px;animation-delay:${t.toFixed(3)}s;animation-duration:${lineDurs[li].toFixed(3)}s" ` +
        `x="${msgX}" y="${entryY + li * 36 - 22}" width="13" height="26" fill="${theme.squares[6]}"/>`;
      t += lineDurs[li];
    });
    // Date appears only when the entry has finished typing.
    inner += `<g class="stay" style="animation-delay:${(start + dur).toFixed(2)}s">` +
      text(W - 44, entryY, row.date, { size: 22, fill: theme.secondary, anchor: "end" }) + `</g>`;
  });
  return frame(theme, W, H, inner, "About — git log");
}

const ICON_KEYS = {
  ".NET": "siDotnet", "C#": "siSharp", "JavaScript": "siJavascript", "TypeScript": "siTypescript",
  "HTML": "siHtml5", "CSS": "siCss", "React": "siReact", "Angular": "siAngular", "Vue": "siVuedotjs",
  "Node.js": "siNodedotjs", "GitHub": "siGithub", "Docker": "siDocker",
  "PostgreSQL": "siPostgresql", "MySQL": "siMysql", "MongoDB": "siMongodb", "Python": "siPython",
  "Java": "siOpenjdk", "SQL Server": "siMicrosoftsqlserver", "Azure": "siMicrosoftazure",
  "Instagram": "siInstagram", "LinkedIn": "siLinkedin",
  "Angular (v8+)": "siAngular", "jQuery": "siJquery", "Bootstrap": "siBootstrap",
  "HTML5": "siHtml5", "CSS3": "siCss", "Git": "siGit", "Postman": "siPostman",
  "Swagger": "siSwagger", "JSON": "siJson", "Gemini": "siGooglegemini", "Claude": "siClaude",
};

// Brand colours for skill/link icons, matching the reference design where
// logos keep their original colours on the black-and-white cards.
const BRAND_COLORS = {
  "C#": "#68217A", "SQL": "#336791", "JavaScript": "#E8C90E", "TypeScript": "#3178C6",
  "ASP.NET Core": "#512BD4", "ASP.NET MVC": "#512BD4", ".NET": "#512BD4",
  ".NET Framework": "#512BD4", "EF Core": "#512BD4", "Web API": "#0078D4",
  "Microservices": "#0E7490", "LINQ": "#68217A", "REST APIs": "#059669",
  "Angular (v8+)": "#DD0031", "jQuery": "#0769AD", "Bootstrap": "#7952B3",
  "HTML5": "#E34F26", "CSS3": "#1572B6", "MySQL": "#4479A1", "SQL Server": "#CC2927",
  "Stored Procedures": "#B45309", "Query Optimization": "#0F766E",
  "Performance Tuning": "#C026D3", "Azure App Services": "#0078D4",
  "Azure Web Jobs": "#0078D4", "Azure Functions": "#F59E0B", "Azure DevOps": "#0078D7",
  "CI/CD": "#2563EB", "Git": "#F03C2E", "Postman": "#FF6C37", "Swagger": "#5FA31A",
  "Visual Studio": "#5C2D91", "SSMS": "#CC2927", "VS Code": "#007ACC",
  "JSON": "#444444", "WinForms": "#512BD4", "ChatGPT": "#10A37F",
  "Gemini": "#4285F4", "Claude": "#D97757", "AI-assisted coding": "#7C3AED",
  "Debugging": "#DC2626", "Refactoring": "#0891B2", "Documentation": "#4F46E5",
  "Test generation": "#16A34A", "Rapid prototyping": "#EA580C",
  "GitHub": "#181717", "Instagram": "#E4405F", "LinkedIn": "#0A66C2",
};

function brandColor(name, themeName) {
  const icon = simpleIcons[ICON_KEYS[name] ?? ""];
  let hex = BRAND_COLORS[name] ?? (icon?.hex ? "#" + icon.hex : "#512BD4");
  // Near-black brand marks would vanish on the dark card; flip them light.
  if (themeName === "dark") {
    const n = parseInt(hex.slice(1), 16);
    const lum = (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255;
    if (lum < 0.18) hex = "#E6EDF3";
  }
  return hex;
}

// Real original icons first: Devicon (full-colour brand artwork), then
// legacy simple-icons for marks removed from current simple-icons
// (ChatGPT), then Lucide line icons for concepts with no brand logo.
const DEVICON = {
  "C#": "csharp/csharp-original", ".NET": "dotnetcore/dotnetcore-original",
  "ASP.NET Core": "dotnetcore/dotnetcore-original",
  "ASP.NET MVC": "dotnetcore/dotnetcore-original",
  ".NET Framework": "dotnetcore/dotnetcore-original",
  "EF Core": "dotnetcore/dotnetcore-original",
  "SQL": "azuresqldatabase/azuresqldatabase-original",
  "SQL Server": "microsoftsqlserver/microsoftsqlserver-original",
  "SSMS": "microsoftsqlserver/microsoftsqlserver-original",
  "Azure App Services": "azure/azure-original",
  "Azure Web Jobs": "azure/azure-original",
  "Azure Functions": "azure/azure-original",
  "Azure DevOps": "azuredevops/azuredevops-original",
  "CI/CD": "githubactions/githubactions-original",
  "Visual Studio": "visualstudio/visualstudio-original",
  "VS Code": "vscode/vscode-original",
};
const LUCIDE = {
  "Web API": "globe", "Microservices": "boxes", "LINQ": "filter",
  "REST APIs": "webhook", "Stored Procedures": "database-zap",
  "Query Optimization": "gauge", "Performance Tuning": "rocket",
  "WinForms": "app-window", "AI-assisted coding": "sparkles",
  "Debugging": "bug", "Refactoring": "refresh-ccw",
  "Documentation": "book-open", "Test generation": "flask-conical",
  "Rapid prototyping": "rocket",
};
const deviconCache = {};
function deviconSvg(rel, x, y, size) {
  if (!(rel in deviconCache)) {
    try {
      const raw = readFileSync(join(root, "node_modules", "devicon", "icons", rel + ".svg"), "utf8");
      deviconCache[rel] = raw.replace(/^\s*<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
    } catch { deviconCache[rel] = null; }
  }
  const inner = deviconCache[rel];
  if (!inner) return null;
  const scale = (size / 128).toFixed(4);
  return `<g transform="translate(${x} ${y}) scale(${scale})">${inner}</g>`;
}
function lucideSvg(name, x, y, size, colour) {
  try {
    const raw = readFileSync(join(root, "node_modules", "lucide-static", "icons", name + ".svg"), "utf8");
    const inner = raw.replace(/<!--[\s\S]*?-->/, "").replace(/^\s*<svg[\s\S]*?>/, "").replace(/<\/svg>\s*$/, "");
    const scale = (size / 24).toFixed(3);
    return `<g transform="translate(${x} ${y}) scale(${scale})" fill="none" stroke="${colour}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`;
  } catch { return null; }
}

function iconSvg(name, x, y, size, fill, themeName = "light") {
  const colour = brandColor(name, themeName);
  if (DEVICON[name]) {
    const svg = deviconSvg(DEVICON[name], x, y, size);
    if (svg) return svg;
  }
  if (name === "ChatGPT" && legacyIcons.siOpenai?.path) {
    const scale = (size / 24).toFixed(3);
    return `<g transform="translate(${x} ${y}) scale(${scale})"><path d="${legacyIcons.siOpenai.path}" fill="${colour}"/></g>`;
  }
  if (LUCIDE[name]) {
    const svg = lucideSvg(LUCIDE[name], x, y, size, colour);
    if (svg) return svg;
  }
  const icon = simpleIcons[ICON_KEYS[name] ?? ""];
  if (icon?.path) {
    const scale = size / 24;
    return `<g transform="translate(${x} ${y}) scale(${scale.toFixed(3)})"><path d="${icon.path}" fill="${colour}"/></g>`;
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${size * 0.24}" fill="${colour}"/>` +
    text(x + size / 2, y + size / 2 + size * 0.18, ((name || "?").match(/[A-Za-z0-9]/)?.[0] ?? "?").toUpperCase(),
      { size: size * 0.52, fill: "#FFFFFF", weight: 700, anchor: "middle" });
}


// Skills card: category rows with chips, sized to hold Vi's full list.
// Logos in original brand colours where a real logo exists; colourful
// initial tiles for concepts and tools with no available logo.
function skillCategories() {
  if (Array.isArray(config.skills) && config.skills.length) return config.skills;
  if (Array.isArray(config.stack) && config.stack.length)
    return [{ category: "Stack", items: config.stack }];
  return [];
}

function hasLogo(name) {
  return Boolean(simpleIcons[ICON_KEYS[name] ?? ""]?.path);
}

function stackCard(theme, themeName = "light") {
  const W = 1280;
  const categories = skillCategories();
  const labelX = 44, labelW = 232;
  const tilesX = labelX + labelW + 24;
  const tileW = 118, tileH = 106, tileGap = 12;
  const cols = Math.floor((W - tilesX - 44 + tileGap) / (tileW + tileGap));

  let y = 96;
  const laidOut = categories.map((cat, ci) => {
    const rows = Math.max(1, Math.ceil((cat.items ?? []).length / cols));
    const blockH = rows * (tileH + tileGap) - tileGap;
    const block = { cat, ci, rows, y, blockH };
    y += blockH + 34;
    return block;
  });
  const H = y - 34 + 44;

  let inner = cardTitle(theme, "SKILLS", W);
  const totalTiles = categories.reduce((a, c) => a + (c.items?.length ?? 0), 0);
  let tileOrder = 0;
  laidOut.forEach(({ cat, ci, y: blockY, blockH }, bi) => {
    if (bi > 0) {
      inner += `<line x1="${labelX}" y1="${blockY - 18}" x2="${W - 44}" y2="${blockY - 18}" stroke="${theme.border}" stroke-width="1.5"/>`;
    }
    const labelLines = wrapText(cat.category.toUpperCase(), 14);
    const labelStartY = blockY + blockH / 2 - ((labelLines.length - 1) * 30) / 2 + 8;
    labelLines.forEach((line, li) => {
      inner += text(labelX, labelStartY + li * 30, line,
        { size: 20, fill: theme.secondary, weight: 700, spacing: 2, cls: "f0" });
    });
    (cat.items ?? []).forEach((item, ii) => {
      const col = ii % cols, row = Math.floor(ii / cols);
      const x = tilesX + col * (tileW + tileGap);
      const ty = blockY + row * (tileH + tileGap);
      tileOrder++;
      // Full square block: flat offset fill, big logo centred in the
      // upper part, label under it. Tiles ease in together and stay.
      // Icon gets the SAME build/hold/erase/rebuild loop as the header
      // photo + VI squares (Vi, 2026-12-20): identical e-bucket classes,
      // 11s cycle, no animation-delay and no parent fade, so timing and
      // phase match the header exactly. Tile + label stay steady so
      // skills remain readable while icons cycle.
      const eb = bucket(tileOrder - 1, totalTiles);
      inner += `<g class="tile">` +
        `<rect class="f0" x="${x}" y="${ty}" width="${tileW}" height="${tileH}" rx="14" fill="${theme.tile}"/>` +
        `<g class="e${eb}">` +
        iconSvg(item, x + (tileW - 42) / 2, ty + 14, 42, theme.text, themeName) +
        `</g>`;
      const label = wrapText(item, 11).slice(0, 2);
      const ly = ty + 78 - (label.length - 1) * 9;
      label.forEach((line, li) => {
        inner += text(x + tileW / 2, ly + li * 18, line,
          { size: line.length > 11 ? 12.5 : 15, fill: theme.secondary, anchor: "middle", cls: "f0" });
      });
      inner += `</g>`;
    });
  });
  return frame(theme, W, H, inner, "Skills");
}

// Stats exactly like the first preview (preview-light.png, Vi
// 2026-12-20): 630x340 card (same height as Languages beside it),
// towers of horizontal rounded bars, shades dark at the top fading
// lighter to the bottom, number directly above each tower, title-case
// labels under the baseline. Log scale. Real GitHub numbers only.
function statsCard(theme) {
  const W = 630, H = 340;
  let inner = cardTitle(theme, "STATS", W, sample);
  const metrics = [
    ["Commits", data.commits], ["PRs", data.pullRequests],
    ["Issues", data.issues], ["Stars", data.stars], ["Repos", data.repos],
  ];
  const baseY = 285, maxBlocks = 8, barW = 47, barH = 16, pitch = 19;
  const colW = (W - 88) / metrics.length;
  const maxVal = Math.max(1, ...metrics.map(([, v]) => v ?? 0));
  metrics.forEach(([label, rawValue], i) => {
    const value = rawValue ?? 0;
    const cx = 44 + colW * i + colW / 2;
    const ratio = Math.log10(value + 1) / Math.log10(maxVal + 1);
    const blocks = Math.max(1, Math.min(maxBlocks, 1 + Math.round((maxBlocks - 1) * ratio)));
    for (let k = 0; k < blocks; k++) {
      const fromTop = blocks - 1 - k;
      const level = blocks === 1 ? 2
        : Math.round(6 - (fromTop / (blocks - 1)) * 4); // dark top -> light bottom
      const y = baseY - (k + 1) * pitch + (pitch - barH);
      inner += `<rect class="b${bucket(i * maxBlocks + k, metrics.length * maxBlocks)}" ` +
        `x="${(cx - barW / 2).toFixed(1)}" y="${y}" width="${barW}" height="${barH}" rx="5" fill="${theme.squares[level]}"/>`;
    }
    const topY = baseY - blocks * pitch + (pitch - barH);
    inner += text(cx, topY - 12, String(value),
      { size: 30, fill: theme.text, weight: 700, anchor: "middle", cls: `f${2 + i * 2}` });
    inner += text(cx, baseY + 36, label,
      { size: 17, fill: theme.secondary, anchor: "middle", cls: `f${2 + i * 2}` });
  });
  inner += `<line x1="44" y1="${baseY + 6}" x2="${W - 44}" y2="${baseY + 6}" stroke="${theme.border}" stroke-width="2"/>`;
  return frame(theme, W, H, inner, "GitHub stats");
}

// Language squares in each language's real brand/skill colour.
const LANGUAGE_COLORS = {
  "C#": "#68217A", "JavaScript": "#E8C90E", "TypeScript": "#3178C6",
  "SQL": "#336791", "HTML": "#E34F26", "CSS": "#1572B6", "Python": "#3776AB",
  "Java": "#ED8B00", "C++": "#00599C", "C": "#A8B9CC", "Go": "#00ADD8",
  "Rust": "#DEA584", "PHP": "#777BB4", "Ruby": "#CC342D", "Swift": "#F05138",
  "Kotlin": "#7F52FF", "Shell": "#89E051", "Dockerfile": "#2496ED",
  "Vue": "#42B883", "Angular": "#DD0031", "SCSS": "#CD6799", "Less": "#1D365D",
};
function languageColor(name, themeName) {
  return LANGUAGE_COLORS[name] ?? brandColor(name, themeName);
}

function languagesCard(theme, themeName = "light") {
  const W = 630, H = 340; // equal height with Stats beside it
  let inner = cardTitle(theme, "LANGUAGES", W, sample);
  const langs = (data.languages ?? []).filter((l) => l.percent > 0).slice(0, 5);
  const total = langs.reduce((a, l) => a + l.percent, 0);
  const cell = 22, gap = 3, pitch = cell + gap, gx0 = 44, gy0 = 80;
  const assignments = [];
  if (total > 0) {
    let assigned = 0;
    langs.forEach((lang, li) => {
      const count = li === langs.length - 1
        ? 100 - assigned
        : Math.round((lang.percent / total) * 100);
      for (let k = 0; k < count && assignments.length < 100; k++) assignments.push(li);
      assigned += count;
    });
  }
  for (let idx = 0; idx < 100; idx++) {
    const gx = idx % 10, gy = Math.floor(idx / 10);
    const li = assignments[idx];
    const fill = li === undefined ? theme.squares[0] : languageColor(langs[li].name, themeName);
    inner += `<rect class="b${bucket(idx, 100)}" x="${gx0 + gx * pitch}" y="${gy0 + gy * pitch}" width="${cell}" height="${cell}" rx="5" fill="${fill}" stroke="${theme.border}" stroke-width="1"/>`;
  }
  const legendX = gx0 + 10 * pitch + 34;
  if (langs.length === 0) {
    inner += text(legendX, 150, "No language", { size: 23, fill: theme.secondary, cls: "f4" });
    inner += text(legendX, 184, "data yet", { size: 23, fill: theme.secondary, cls: "f4" });
    inner += text(legendX, 232, "Push code and", { size: 19, fill: theme.secondary, cls: "f6" });
    inner += text(legendX, 260, "this fills in.", { size: 19, fill: theme.secondary, cls: "f6" });
  } else {
    langs.forEach((lang, li) => {
      const y = 122 + li * 46;
      inner += `<rect class="b${4 + li * 2}" x="${legendX}" y="${y - 18}" width="20" height="20" rx="5" fill="${languageColor(lang.name, themeName)}" stroke="${theme.border}" stroke-width="1"/>`;
      inner += text(legendX + 34, y, lang.name, { size: 23, fill: theme.text, cls: `f${4 + li * 2}` });
      inner += text(W - 44, y, `${lang.percent}%`,
        { size: 23, fill: theme.secondary, anchor: "end", cls: `f${4 + li * 2}` });
    });
  }
  return frame(theme, W, H, inner, "Languages");
}

// Perfect-snake AI simulation (see streakCard for design notes).
// Hamiltonian cycle + safe shortcuts, the proven perfect-play
// algorithm (lkforge.com/games/snake/blog-how-the-ai-works,
// kongesque.com/blog/perfect-snake-ai,
// emergentmind.com/visualizations/snake-hamiltonian):
//  - The body always stays a contiguous arc on a Hamiltonian cycle
//    (in cycle order), so following the cycle can never collide.
//  - A shortcut to a neighbour is legal only if
//    d(head,candidate) < d(head,tail) - buffer, where buffer is a
//    fixed margin plus pending growth -- the head can never jump
//    past its tail or trap itself.
//  - Route to the dot is A* shortest path constrained by that
//    invariant (shortest legal shortcut), accepted only if the
//    head can still reach its tail after eating (classic
//    safe-search tail-reach check); fallback is the safe move with
//    the smallest Manhattan distance to the dot, straight-ahead
//    first. A dot straight ahead in the same row/column with a
//    clear, legal straight path is always taken straight -- no
//    curves (Vi, 2026-12-20). Dots also spawn biased to the same
//    row ahead when a straight legal approach exists.
//  - Shortcuts stop once the board is >60% full; then it winds the
//    cycle to fill the remaining squares.
// The cycle itself is randomised (macro-block perimeters merged along
// a random spanning tree, deterministic seed) so the route winds
// organically instead of sweeping stripes. 53x7 is odd, so no cycle
// covers all 371 squares: the cycle covers 370 (only the bottom-right
// corner square (52,6) is off-cycle) and the snake fills all 370.
// Deterministic seed; cached so light+dark renders share one run.
let smartSnakeCache = null;
function simulateSmartSnake() {
  if (smartSnakeCache) return smartSnakeCache;
  const COLS = 53, ROWS = 7, EXCLUDE = "52,6", GROWTH = 2, SEED = 42; // seed picked by metrics scan
  const key = (x, y) => x + "," + y;
  // Deterministic RNG (mulberry32) for cycle shape + dot spawns.
  let seedState = SEED >>> 0;
  const rand = () => {
    seedState = (seedState + 0x6D2B79F5) >>> 0;
    let t = seedState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Randomised Hamiltonian cycle over 52x7: partition into macro blocks
  // (2x2 rows 0-3, 2x3 rows 4-6), start from each block's perimeter
  // cycle, merge neighbouring cycles along a random spanning tree of
  // blocks by swapping parallel border edges. Then splice the x=52
  // column pairs in; (52,6) stays off-cycle.
  const cyc = (() => {
    const adj = new Map(), cells = new Map();
    const addCell = (x, y) => { adj.set(key(x, y), new Set()); cells.set(key(x, y), [x, y]); };
    const link = (a, b) => { adj.get(key(...a)).add(key(...b)); adj.get(key(...b)).add(key(...a)); };
    const unlink = (a, b) => { adj.get(key(...a)).delete(key(...b)); adj.get(key(...b)).delete(key(...a)); };
    const has = (a, b) => adj.get(key(...a))?.has(key(...b));
    for (let x = 0; x < 52; x++) for (let y = 0; y < 7; y++) addCell(x, y);
    const blocks = [];
    for (let mx = 0; mx < 26; mx++) {
      blocks.push({ x0: mx * 2, y0: 0, w: 2, h: 2, mx, my: 0 });
      blocks.push({ x0: mx * 2, y0: 2, w: 2, h: 2, mx, my: 1 });
      blocks.push({ x0: mx * 2, y0: 4, w: 2, h: 3, mx, my: 2 });
    }
    for (const b of blocks) {
      const per = [];
      for (let x = b.x0; x < b.x0 + b.w; x++) per.push([x, b.y0]);
      for (let y = b.y0 + 1; y < b.y0 + b.h; y++) per.push([b.x0 + b.w - 1, y]);
      for (let x = b.x0 + b.w - 2; x >= b.x0; x--) per.push([x, b.y0 + b.h - 1]);
      for (let y = b.y0 + b.h - 2; y > b.y0; y--) per.push([b.x0, y]);
      per.forEach((c, i) => link(c, per[(i + 1) % per.length]));
    }
    const at = (mx, my) => blocks.find((b) => b.mx === mx && b.my === my);
    const macroEdges = [];
    for (let mx = 0; mx < 26; mx++) for (let my = 0; my < 3; my++) {
      if (mx < 25) macroEdges.push([at(mx, my), at(mx + 1, my), "h"]);
      if (my < 2) macroEdges.push([at(mx, my), at(mx, my + 1), "v"]);
    }
    macroEdges.sort(() => rand() - 0.5);
    const parent = blocks.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (const [A, B, dir] of macroEdges) {
      const ia = blocks.indexOf(A), ib = blocks.indexOf(B);
      if (find(ia) === find(ib)) continue;
      let done = false;
      if (dir === "h") {
        const xL = A.x0 + A.w - 1, xR = B.x0;
        const yTop = Math.max(A.y0, B.y0), yBot = Math.min(A.y0 + A.h, B.y0 + B.h) - 1;
        const ys = [];
        for (let y = yTop; y < yBot; y++) ys.push(y);
        ys.sort(() => rand() - 0.5);
        for (const y of ys) {
          if (has([xL, y], [xL, y + 1]) && has([xR, y], [xR, y + 1])) {
            unlink([xL, y], [xL, y + 1]); unlink([xR, y], [xR, y + 1]);
            link([xL, y], [xR, y]); link([xL, y + 1], [xR, y + 1]);
            done = true; break;
          }
        }
      } else {
        const yT = A.y0 + A.h - 1, yB = B.y0, x = A.x0;
        if (has([x, yT], [x + 1, yT]) && has([x, yB], [x + 1, yB])) {
          unlink([x, yT], [x + 1, yT]); unlink([x, yB], [x + 1, yB]);
          link([x, yT], [x, yB]); link([x + 1, yT], [x + 1, yB]);
          done = true;
        }
      }
      if (!done) throw new Error("snake cycle merge failed");
      parent[find(ia)] = find(ib);
    }
    for (const y of [0, 2, 4]) {
      if (has([51, y], [51, y + 1])) {
        addCell(52, y); addCell(52, y + 1);
        unlink([51, y], [51, y + 1]);
        link([51, y], [52, y]); link([52, y], [52, y + 1]); link([52, y + 1], [51, y + 1]);
      }
    }
    const order = [[0, 0]];
    let prev = null, cur = [0, 0];
    for (let i = 0; i < adj.size; i++) {
      const nexts = [...adj.get(key(...cur))].map((k) => cells.get(k))
        .filter((c) => !prev || key(...c) !== key(...prev));
      if (!nexts.length) break;
      prev = cur; cur = nexts[0];
      if (key(...cur) === "0,0") break;
      order.push(cur);
    }
    if (order.length !== adj.size)
      throw new Error(`snake cycle traverse ${order.length}/${adj.size}`);
    return order;
  })();
  const N = cyc.length;
  const idx = new Map(cyc.map((c, i) => [key(...c), i]));
  const dist = (a, b) => (idx.get(key(...b)) - idx.get(key(...a)) + N) % N;
  const nbrs = ([x, y]) =>
    [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]
      .filter(([a, b]) => a >= 0 && a < COLS && b >= 0 && b < ROWS && key(a, b) !== EXCLUDE);
  let body = [];
  for (let i = 0; i < 5; i++) body.push(cyc[100 - i]); // head first, contiguous arc
  const initialBody = body.map((c) => [...c]);
  let pending = 0, dots = 0, steps = 0, shortcuts = 0, bfsSteps = 0;
  const foods = [], eatSteps = [], headPath = [body[0]], lengths = [body.length];
  const margin = (len) => (len < N * 0.85 ? 1 : 0);
  const skippedOf = (b) => (N - b.length) - (dist(b[0], b[b.length - 1]) - 1);
  let food = null;
  function spawn() {
    const bs = new Set(body.map((c) => key(...c)));
    const gap = dist(body[0], body[body.length - 1]);
    let cand = cyc.filter((c) => !bs.has(key(...c)) &&
      dist(body[0], c) >= 8 && dist(body[0], c) <= Math.min(16, gap - 2));
    if (!cand.length) cand = cyc.filter((c) => !bs.has(key(...c)));
    // Bias spawns to the same row ahead of the head when the straight
    // approach is clear and every straight step is legal, so the
    // snake visibly dashes straight at the dot (Vi, 2026-12-20).
    let f = null;
    const head = body[0], dir = [head[0] - body[1][0], head[1] - body[1][1]];
    const straight = cand.filter((c) => {
      if (dir[1] !== 0 || c[1] !== head[1] || Math.sign(c[0] - head[0]) !== dir[0]) return false;
      let b = body, p = pending, x = head[0];
      while (x !== c[0]) {
        x += dir[0];
        const r = legal(b, p, [x, head[1]]);
        if (!r) return false;
        b = r.body; p = r.pending;
      }
      return true;
    });
    if (straight.length && rand() < 0.75) {
      straight.sort((a, b) => Math.abs(a[0] - head[0]) - Math.abs(b[0] - head[0]));
      f = straight[Math.min(straight.length - 1, Math.floor(rand() * 3))];
    }
    if (!f) f = cand.length ? cand[Math.floor(rand() * cand.length)] : null;
    if (f) foods.push(f);
    return f;
  }
  food = spawn();
  // Legal move: spec invariant d(head,cand) < d(head,tail) - buffer
  // (buffer = margin + pending growth), plus a skipped-squares budget
  // that shrinks to zero in the endgame so pockets always flush out.
  function legal(b, p, n) {
    if (b.some((c) => key(...c) === key(...n))) return null;
    const gap = dist(b[0], b[b.length - 1]);
    const d = dist(b[0], n);
    if (d === 0) return null;
    const fill = b.length / N;
    let np = p + (food && key(...n) === key(...food) ? GROWTH : 0);
    const buffer = margin(b.length) + Math.min(np, N - b.length);
    const finalFill = b.length + np >= N - skippedOf(b);
    if (d >= gap - buffer && !(d === 1 && finalFill)) {
      if (!(d === 1 && gap > np)) return null;
    }
    const nb = [n, ...b];
    if (np > 0) np--; else nb.pop();
    if (nb.length + np > N) np = N - nb.length;
    const newGap = dist(nb[0], nb[nb.length - 1]);
    if (nb.length < N && newGap <= np && nb.length + np < N) return null;
    const skipped = skippedOf(nb);
    const K = fill < 0.3 ? 120 : fill < 0.45 ? 60 : fill < 0.6 ? 25 : 0;
    // Pocket-flush moves (that reduce skipped squares) stay legal
    // even over budget, so pockets always recover.
    if (skipped > K && d > 1 && skipped >= skippedOf(b)) return null;
    return { body: nb, pending: np, d, skipped };
  }
  // Tail-reach safety (safe-search): BFS head -> tail through free
  // cells, tail cell allowed since it vacates. If the head can
  // reach its tail after eating, it can never be boxed in.
  function tailReachable(b) {
    const tail = b[b.length - 1];
    const bs = new Set(b.slice(0, -1).map((c) => key(...c)));
    const q = [b[0]], seen = new Set([key(...b[0])]);
    while (q.length) {
      const c = q.shift();
      if (key(...c) === key(...tail)) return true;
      for (const n of nbrs(c)) {
        const k = key(...n);
        if (seen.has(k) || bs.has(k)) continue;
        seen.add(k); q.push(n);
      }
    }
    return false;
  }
  // A* shortest path to the dot; every step must be legal in the
  // simulated state, so the route is the shortest legal shortcut.
  // Small turn penalty tie-breaks toward straight runs; the route
  // is accepted only if the tail stays reachable after eating.
  function astarPath(start, goal, b, p) {
    const h = (c) => Math.abs(c[0] - goal[0]) + Math.abs(c[1] - goal[1]);
    const open = [{ c: start, b, p, path: [], g: 0, dir: [start[0] - b[1][0], start[1] - b[1][1]] }];
    const seen = new Map([[key(...start), 0]]);
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++)
        if (open[i].g + h(open[i].c) < open[bi].g + h(open[bi].c)) bi = i;
      const cur = open.splice(bi, 1)[0];
      if (key(...cur.c) === key(...goal) && cur.path.length && tailReachable(cur.b)) return cur.path;
      if (cur.path.length > 90) continue;
      for (const n of nbrs(cur.c)) {
        const r = legal(cur.b, cur.p, n);
        if (!r) continue;
        const nd = [n[0] - cur.c[0], n[1] - cur.c[1]];
        const g = cur.g + 1 + ((nd[0] !== cur.dir[0] || nd[1] !== cur.dir[1]) ? 0.08 : 0);
        if (seen.has(key(...n)) && seen.get(key(...n)) <= g) continue;
        seen.set(key(...n), g);
        open.push({ c: n, b: r.body, p: r.pending, path: [...cur.path, n], g, dir: nd });
      }
    }
    return null;
  }
  while (steps < 12000) {
    if (body.length >= N || !food) break;
    const head = body[0];
    const fill = body.length / N;
    let nxt = null;
    // Direct straight dash: dot in the same row/column, clear path,
    // every straight step legal and tail reachable after eating --
    // go straight cell-by-cell, never curve away (Vi, 2026-12-20).
    if (head[0] === food[0] || head[1] === food[1]) {
      const dx = Math.sign(food[0] - head[0]), dy = Math.sign(food[1] - head[1]);
      let b = body, p = pending, ok = true, cx = head[0], cy = head[1];
      while (cx !== food[0] || cy !== food[1]) {
        cx += dx; cy += dy;
        const r = legal(b, p, [cx, cy]);
        if (!r) { ok = false; break; }
        b = r.body; p = r.pending;
      }
      if (ok && tailReachable(b)) nxt = [head[0] + dx, head[1] + dy];
    }
    if (!nxt && fill <= 0.6) {
      const path = astarPath(head, food, body, pending);
      if (path) { nxt = path[0]; bfsSteps++; }
    }
    if (!nxt) {
      const cands = [];
      for (const n of nbrs(head)) {
        const r = legal(body, pending, n);
        // Stop shortcuts once the board is >60% full; wind the cycle.
        if (r && (fill <= 0.6 || r.d === 1)) cands.push({ n, d: r.d });
      }
      if (!cands.length) break; // head touching tail: reset point
      const fd = dist(head, food);
      const man = (c) => Math.abs(c[0] - food[0]) + Math.abs(c[1] - food[1]);
      const curDir = [head[0] - body[1][0], head[1] - body[1][1]];
      const turnOf = (n) =>
        (n[0] - head[0] === curDir[0] && n[1] - head[1] === curDir[1]) ? 0 : 1;
      cands.sort((A, B) =>
        ((A.d > fd ? 1 : 0) - (B.d > fd ? 1 : 0)) ||
        (man(A.n) - man(B.n)) ||
        (turnOf(A.n) - turnOf(B.n)) ||
        (dist(A.n, food) - dist(B.n, food)));
      nxt = cands[0].n;
    }
    if (dist(head, nxt) > 1) shortcuts++;
    const ate = key(...nxt) === key(...food);
    body = [nxt, ...body];
    if (ate) pending += GROWTH;
    if (pending > 0) pending--; else body.pop();
    if (body.length + pending > N) pending = N - body.length;
    steps++;
    headPath.push(nxt);
    lengths.push(body.length);
    if (new Set(body.map((c) => key(...c))).size !== body.length)
      throw new Error("snake self-collision in simulation");
    if (ate) {
      dots++;
      eatSteps.push(steps);
      if (body.length >= N) break;
      food = spawn();
    }
  }
  const head = body[0], tail = body[body.length - 1];
  const tailAdj = Math.abs(head[0] - tail[0]) + Math.abs(head[1] - tail[1]);
  if (N !== 370 || body.length !== N || tailAdj !== 1 || skippedOf(body) !== 0) {
    throw new Error(`snake end state invalid: cycle ${N}, length ${body.length}, ` +
      `tailAdj ${tailAdj}, skipped ${skippedOf(body)}`);
  }
  smartSnakeCache = {
    steps, dots, length: body.length, coverage: body.length / 371,
    shortcuts, bfsSteps, foods, eatSteps, headPath, lengths,
    initialBody, finalBody: body,
  };
  return smartSnakeCache;
}

function streakCard(theme, themeName) {
  const W = 1280, H = 360;
  let inner = cardTitle(theme, "CONTRIBUTIONS — LAST YEAR", W, sample);
  const { longest, current, longestDates } = streakStats(data.weeks ?? []);
  let weeks = (data.weeks ?? []).slice(-53);
  while (weeks.length < 53) weeks = [{ days: [] }, ...weeks];
  const cell = 13, gap = 3, pitch = cell + gap, x0 = 44, y0 = 118;
  const maxCount = Math.max(1, ...weeks.flatMap((w) => w.days.map((d) => d.count)));
  let longestOrder = 0;
  const monthLabels = [];
  let lastMonth = null, lastLabelWeek = -10;
  weeks.forEach((week, wi) => {
    const first = week.days[0];
    if (first) {
      const month = first.date.slice(0, 7);
      if (month !== lastMonth) {
        lastMonth = month;
        const label = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(first.date.slice(5, 7)) - 1];
        if (wi < 50 && wi - lastLabelWeek >= 4) { monthLabels.push([x0 + wi * pitch, label]); lastLabelWeek = wi; }
      }
    }
    for (let di = 0; di < 7; di++) {
      const day = week.days[di];
      const x = x0 + wi * pitch, y = y0 + di * pitch;
      if (!day || day.count === 0) {
        inner += square(x, y, cell, theme.squares[0], bucket(wi, 53), 3);
      } else {
        // Active squares ease in once and stay; the snake game plays over them.
        let fill;
        if (longestDates.has(day.date)) { fill = theme.squares[6]; longestOrder++; }
        else {
          const level = 2 + Math.min(3, Math.floor((day.count / maxCount) * 4));
          fill = theme.squares[level];
        }
        inner += square(x, y, cell, fill, bucket(wi, 53), 3);
      }
    }
  });
  monthLabels.forEach(([x, label]) => {
    inner += text(x, y0 - 16, label, { size: 16, fill: theme.secondary, cls: "f1" });
  });
  // Perfect auto-playing snake game over the contribution grid
  // (Vi, 2026-12-20). Algorithm: Hamiltonian cycle + safe shortcuts
  // (see simulateSmartSnake) -- shortest legal route to each red dot,
  // body avoidance by invariant, shortcuts stop at 60% full, then it
  // winds the cycle and fills all 370 cycle squares (only the
  // bottom-right corner square is off-cycle; 53x7 is odd). Head ends
  // touching its tail, pauses, resets, restarts point-first.
  // Rendering is CSS ONLY (see below): SMIL does not run in the
  // GitHub <img> on Vi's devices and left the snake frozen. Rainbow
  // RGB skin (Vi's decided theme, restored 2026-12-20) with colour
  // changing by snake size, tapered mouth -> tail by per-cell
  // scale/opacity/fill windows -- all CSS, no SMIL.
  // Red blinking dot (white ring so it stands out) shown first with
  // a 1.2s hold, next dot before the previous is eaten.
  {
    const sim = simulateSmartSnake();
    const HOLD = 1.2;
    const cx = (wi) => x0 + wi * pitch + cell / 2;
    const cy = (di) => y0 + di * pitch + cell / 2;
    // Standard speed curve (Vi, 2026-12-20): slow at the start,
    // faster as the snake grows from eating -- speed is a function
    // of current length, integrated step by step (dt = 1/speed).
    // 3 cells/sec at length 5, rising smoothly to 12 cells/sec at
    // full length 370; the 0.6 exponent keeps the early game calm
    // while still finishing the long +2-growth game in ~4 minutes.
    const SPEED_START = 3, SPEED_END = 12; // cells per second
    const speedAtLength = (len) => {
      const p = Math.min(1, Math.max(0,
        (len - sim.lengths[0]) / Math.max(1, sim.length - sim.lengths[0])));
      return SPEED_START + (SPEED_END - SPEED_START) * Math.pow(p, 0.6);
    };
    const timeAtStep = [HOLD];
    let clock = HOLD;
    for (let step = 0; step < sim.steps; step++) {
      const lenNow = (sim.lengths[step] + sim.lengths[step + 1]) / 2;
      clock += 1 / speedAtLength(lenNow);
      timeAtStep.push(clock);
    }
    const fullTime = clock;
    const touchTime = fullTime + 0.35; // head lunges into the tail
    const fadeStart = touchTime + 1.9;
    const fadeEnd = fadeStart + 1.2;
    // Jump back to the initial state while faded out, then hold the
    // starting frame briefly so the loop restarts point-first.
    // (Derived from times, not fixed percentages: the slower speed
    // curve lengthens the loop, which broke the old 98.5% stops.)
    const resetAt = fadeEnd + 0.35;
    const resetDone = resetAt + 0.08;
    const DUR = Math.round((resetDone + 1.6) * 100) / 100;
    const pct = (t) => ((t / DUR) * 100).toFixed(2);
    const eatTimes = sim.eatSteps.map((st) => timeAtStep[st]);
    if (!globalThis.__snakeLogged) {
      globalThis.__snakeLogged = true;
      console.log(`perfect snake: ${sim.steps} steps, ${sim.dots} dots, length ${sim.length}/371 ` +
        `(${(sim.coverage * 100).toFixed(1)}% cover), A* steps ${sim.bfsSteps}, ` +
        `shortcuts ${sim.shortcuts}, self-collisions 0; loop ${DUR.toFixed(1)}s, hold ${HOLD}s, ` +
        `full at ${fullTime.toFixed(1)}s, tail touch ${touchTime.toFixed(1)}s; ` +
        `speed cells/s len5=${speedAtLength(5).toFixed(1)} len100=${speedAtLength(100).toFixed(1)} ` +
        `len200=${speedAtLength(200).toFixed(1)} len370=${speedAtLength(370).toFixed(1)}`);
    }

    let css = "";
    css += `@keyframes foodBlink{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.2;transform:scale(.7)}}`;
    css += `.foodBlink{transform-box:fill-box;transform-origin:center;animation:foodBlink .8s ease-in-out infinite}`;
    eatTimes.forEach((t, fi) => {
      const appear = fi === 0 ? 0 : eatTimes[fi - 1] - 0.3;
      const full = fi === 0 ? 0 : eatTimes[fi - 1];
      if (fi === 0) {
        css += `@keyframes food0{0%,${pct(t)}%{opacity:1;transform:scale(1)}` +
          `${pct(t + 0.25)}%,${pct(resetAt)}%{opacity:0;transform:scale(.3)}${pct(resetDone)}%,100%{opacity:1;transform:scale(1)}}`;
      } else {
        css += `@keyframes food${fi}{0%,${pct(appear)}%{opacity:0;transform:scale(.3)}` +
          `${pct(full)}%,${pct(t)}%{opacity:1;transform:scale(1)}` +
          `${pct(t + 0.25)}%,100%{opacity:0;transform:scale(.3)}}`;
      }
      css += `.food${fi}{transform-box:fill-box;transform-origin:center;animation:food${fi} ${DUR}s linear infinite}`;
    });
    css += `@keyframes snakeReset{0%,${pct(fadeStart)}%{opacity:1}` +
      `${pct(fadeEnd)}%,${pct(resetAt)}%{opacity:0}100%{opacity:1}}`;
    css += `.snakeGame{animation:snakeReset ${DUR}s linear infinite}`;
    inner += `<style>${css}</style>`;

    // CSS-ONLY rendering (Vi, 2026-12-20): SMIL (animate /
    // animateMotion / dash windows on <use>) does not run in the
    // GitHub <img> on Vi's iPhone or laptop -- the snake sat frozen.
    // The header/skills CSS animations DO run there, so the snake
    // uses that proven mechanism only: no SMIL anywhere in this SVG.
    // Body = one rect per grid cell with CSS @keyframes opacity /
    // transform-scale windows for every interval the body occupies
    // that cell (revisits combined, identical patterns deduplicated
    // into shared classes). Taper: a cell enters at scale 1.06 /
    // opacity 1 (head end) and leaves at scale 0.42 / opacity 0.45
    // (tail end), interpolating as it travels down the body, so the
    // snapshot body is thick at the mouth, thin at the tail.
    // Rainbow RGB skin, colour by snake size (Vi's decided theme):
    // per-cell CSS fill keyframes -- small snake green, medium
    // cyan/blue, large full rainbow head -> tail. Head = one group
    // moved by CSS transform translate +
    // rotate keyframes along the exact simulated path, eyes leading.
    const initLen = sim.initialBody.length;
    // Full head trajectory: initial body (tail -> head), then every
    // simulated head step. Head at step s is traj[initLen - 1 + s];
    // the body at step s is the last sim.lengths[s] trajectory cells.
    const traj = [...sim.initialBody].reverse().concat(sim.headPath.slice(1));
    const headIdx = (s) => initLen - 1 + s;
    // Occupancy interval per trajectory occurrence. A cell entered at
    // step e stays while lengths[s] >= headIdx(s) - j + 1; lengths[s]-s
    // is non-increasing, so the last occupied step is binary-searched.
    const intervalsByCell = new Map();
    for (let j = 0; j < traj.length; j++) {
      const enterStep = Math.max(0, j - (initLen - 1));
      let lo = enterStep, hi = sim.steps;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (sim.lengths[mid] >= headIdx(mid) - j + 1) lo = mid; else hi = mid - 1;
      }
      const exitStep = lo;
      const enter = enterStep === 0 ? 0 : timeAtStep[enterStep];
      const exit = exitStep >= sim.steps ? fadeStart : timeAtStep[exitStep + 1];
      // Body fraction at enter/exit (0 = mouth, 1 = tail) for taper.
      const fEnter = enterStep === 0
        ? (headIdx(0) - j) / Math.max(1, sim.lengths[0] - 1) : 0;
      const fExit = exitStep >= sim.steps
        ? (headIdx(sim.steps) - j) / Math.max(1, sim.lengths[sim.steps] - 1) : 1;
      // Occupancy point at body fraction 0.5 for taper +
      // rainbow stops, so scale/opacity/fill track body position and
      // snake length, not just elapsed time. Each point carries the
      // snake length at that moment (colour is a function of size).
      const points = [{ time: enter, f: fEnter, len: sim.lengths[enterStep] }];
      for (const target of []) { // mid stop dropped: size
        if (fEnter < target && fExit > target) {
          let mlo = enterStep, mhi = exitStep;
          while (mlo < mhi) {
            const mm = Math.floor((mlo + mhi) / 2);
            if (headIdx(mm) - j >= sim.lengths[mm] * target) mhi = mm; else mlo = mm + 1;
          }
          if (mlo > enterStep && mlo < exitStep) {
            points.push({ time: timeAtStep[mlo], f: target, len: sim.lengths[mlo] });
          }
        }
      }
      points.push({ time: exit, f: fExit, len: sim.lengths[exitStep] });
      const k = traj[j][0] + "," + traj[j][1];
      if (!intervalsByCell.has(k)) intervalsByCell.set(k, []);
      intervalsByCell.get(k).push({ enter, exit, fEnter, points });
    }
    // Rainbow RGB skin, colour by snake size (Vi's decided theme):
    // head hue rotates 120deg green -> cyan -> blue -> 320deg magenta
    // as length grows 5 -> 370, and the spectrum span across the body
    // widens 50deg -> 300deg. Small = green/yellow-green, medium =
    // cyan/blue/amber, large = full rainbow magenta head -> orange
    // tail. Head never reaches red, so the red dot (white ring)
    // always stands out. CSS fill keyframes only -- no SMIL.
    const hslHex = (h, s, l) => {
      h = ((h % 360) + 360) % 360;
      const c = (1 - Math.abs(2 * l - 1)) * s;
      const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
      const m = l - c / 2;
      const rgb = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
        : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return "#" + rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
    };
    const rainbowFill = (len, f) => {
      const p = Math.min(1, Math.max(0, (len - sim.lengths[0]) / Math.max(1, sim.length - sim.lengths[0])));
      const headHue = 120 + 200 * p;
      const span = 50 + 250 * p;
      const lightness = themeName === "dark" ? 0.58 : 0.45;
      return hslHex(headHue - f * span, 0.85, lightness);
    };
    const taperDecl = (f, len) =>
      `opacity:${(1 - 0.25 * f).toFixed(2)};transform:scale(${(1.06 - 0.64 * f).toFixed(2)});fill:${rainbowFill(len, f)}`;
    const EPS = Number((5.4 / DUR).toFixed(3)); // percent, ~54ms on/off edge
    const pctN = (t) => Number(((t / DUR) * 100).toFixed(3));
    const classByKeyframes = new Map();
    let snakeCss = `.sc{transform-box:fill-box;transform-origin:center}`;
    let bodyRects = "";
    for (let wi = 0; wi < 53; wi++) {
      for (let di = 0; di < 7; di++) {
        const ivs = intervalsByCell.get(wi + "," + di);
        const initiallyOn = !!(ivs && ivs[0].enter === 0);
        if (!ivs) continue; // off-cycle corner square: never occupied
        const stops = [];
        if (!initiallyOn) stops.push([0, "opacity:0"]);
        for (const iv of ivs) {
          if (iv.enter > 0) stops.push([pctN(iv.enter) - EPS, "opacity:0"]);
          for (const pt of iv.points) stops.push([pctN(pt.time), taperDecl(pt.f, pt.len)]);
          if (iv.exit < fadeStart) stops.push([pctN(iv.exit) + EPS, "opacity:0"]);
        }
        // Jump back to the initial state while the reset fade hides
        // the card (resetAt..resetDone), so the loop restarts point-first.
        const initDecl = initiallyOn ? taperDecl(ivs[0].points[0].f, ivs[0].points[0].len) : "opacity:0";
        stops.push([pctN(resetAt), stops[stops.length - 1][1]]);
        stops.push([pctN(resetDone), initDecl]);
        stops.push([100, initDecl]);
        const kf = stops.map(([p, d]) => `${p}%{${d}}`).join("");
        let cls = classByKeyframes.get(kf);
        if (!cls) {
          cls = `s${classByKeyframes.size}`;
          classByKeyframes.set(kf, cls);
          snakeCss += `@keyframes k${cls.slice(1)}{${kf}}` +
            `.${cls}{animation:k${cls.slice(1)} ${DUR}s linear infinite}`;
        }
        const baseFill = initiallyOn
          ? rainbowFill(ivs[0].points[0].len, ivs[0].points[0].f) : rainbowFill(sim.lengths[0], 0);
        bodyRects += `<rect class="sc ${cls}" x="${(cx(wi) - 7.5).toFixed(1)}" y="${(cy(di) - 7.5).toFixed(1)}" ` +
          `width="15" height="15" rx="4" fill="${baseFill}" opacity="${initiallyOn ? 1 : 0}"/>`;
      }
    }
    inner += `<style>${snakeCss}</style>`;
    inner += `<g class="snakeGame">${bodyRects}</g>`;

    // Red blinking food dots at the simulated spawn positions.
    sim.foods.slice(0, eatTimes.length).forEach(([fa, fb], fi) => {
      inner += `<g class="food${fi}" opacity="${fi === 0 ? 1 : 0}"><g class="foodBlink">` +
        `<circle cx="${cx(fa)}" cy="${cy(fb)}" r="9" fill="#DC2626" stroke="#FFFFFF" stroke-width="3"/>` +
        `<circle cx="${cx(fa)}" cy="${cy(fb)}" r="3" fill="#FFFFFF"/></g></g>`;
    });

    // Head: biggest segment, CSS transform translate + rotate along
    // the exact simulated path. Orientation is the direction of the
    // interval being travelled and stays EXACTLY axis-aligned
    // (0/90/180/270) through every straight run: at a corner there
    // are two stops at the same position -- arrival with the old
    // angle, then +SNAP seconds later with the new angle -- so the
    // head snap-turns at the corner instead of CSS interpolating
    // the rotation across the whole next run (that left the mouth,
    // eyes and tongue tilted/cross while moving straight; Vi,
    // 2026-12-21). Angles unwrapped so turns never swing long way.
    // Holds still for HOLD, lunges into the tail, pauses, then
    // jumps back while faded out for the restart.
    const headPos = (s) => traj[headIdx(s)];
    const SNAP = 0.06; // seconds for the corner snap-turn
    // Direction of travel during interval s -> s+1 (final step keeps
    // its incoming direction).
    const dirAngle = [];
    let prevAngle = null;
    for (let s = 0; s <= sim.steps; s++) {
      const [hx, hy] = headPos(s);
      const [tx, ty] = s < sim.steps ? headPos(s + 1) : headPos(s);
      const [fx, fy] = s < sim.steps ? [hx, hy] : headPos(s - 1);
      let a = Math.atan2(ty - fy, tx - fx) * 180 / Math.PI;
      if (prevAngle !== null) {
        while (a - prevAngle > 180) a -= 360;
        while (a - prevAngle < -180) a += 360;
      }
      dirAngle.push(a); prevAngle = a;
    }
    let angle = dirAngle[sim.steps];
    const headStops = [];
    const headDecl = (x, y, ang) =>
      `transform:translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${Math.round(ang)}deg)`;
    for (let s = 0; s <= sim.steps; s++) {
      const [hx, hy] = headPos(s);
      if (s === 0) {
        headStops.push([0, headDecl(cx(hx), cy(hy), dirAngle[0])]);
        continue;
      }
      const turned = dirAngle[s] !== dirAngle[s - 1];
      if (turned) {
        // Arrival at the corner still facing the old direction,
        // then snap to the new direction in place.
        headStops.push([pctN(timeAtStep[s]), headDecl(cx(hx), cy(hy), dirAngle[s - 1])]);
        headStops.push([pctN(timeAtStep[s] + SNAP), headDecl(cx(hx), cy(hy), dirAngle[s])]);
      } else if (s === sim.steps) {
        headStops.push([pctN(timeAtStep[s]), headDecl(cx(hx), cy(hy), dirAngle[s])]);
      }
      // Straight-run interior steps need no stop: position and the
      // constant axis-aligned angle interpolate exactly.
    }
    const headCell = sim.finalBody[0], tailCell = sim.finalBody[sim.finalBody.length - 1];
    const lungeX = cx((headCell[0] + tailCell[0]) / 2);
    const lungeY = cy((headCell[1] + tailCell[1]) / 2);
    headStops.push([pctN(touchTime), headDecl(lungeX, lungeY, angle)]);
    headStops.push([pctN(resetAt), headDecl(lungeX, lungeY, angle)]);
    const initHeadDecl = headStops[0][1];
    headStops.push([pctN(resetDone), initHeadDecl]);
    headStops.push([100, initHeadDecl]);
    // Head rainbow fill by snake size (CSS keyframes, sampled at
    // every eat + start/full so the hue shift tracks growth).
    const headFillStops = [[0, `fill:${rainbowFill(sim.lengths[0], 0)}`]];
    sim.eatSteps.forEach((st) => {
      headFillStops.push([pctN(timeAtStep[st]), `fill:${rainbowFill(sim.lengths[st], 0)}`]);
    });
    headFillStops.push([pctN(resetAt), `fill:${rainbowFill(sim.length, 0)}`]);
    headFillStops.push([pctN(resetDone), `fill:${rainbowFill(sim.lengths[0], 0)}`]);
    headFillStops.push([100, `fill:${rainbowFill(sim.lengths[0], 0)}`]);
    const headCss = `@keyframes snakeHead{${headStops.map(([p, d]) => `${p}%{${d}}`).join("")}}` +
      // transform-origin 0 0: rotate about the head centre (local
      // 0,0), NOT fill-box centre -- the tongue extends the group
      // bbox, so fill-box centre offset the pivot and swung the
      // mouth cross at turns.
      `.snakeHead{transform-origin:0 0;animation:snakeHead ${DUR}s linear infinite}` +
      `@keyframes snakeHeadFill{${headFillStops.map(([p, d]) => `${p}%{${d}}`).join("")}}` +
      `.snakeHeadRect{animation:snakeHeadFill ${DUR}s linear infinite}` +
      // Tongue in/out (Vi, 2026-12-20): pink forked tongue flicks
      // out of the mouth every ~1.2s, inside the rotating head
      // group so it always points where the snake is heading.
      `@keyframes snakeTongue{0%,52%{opacity:0;transform:scaleX(0)}` +
      `62%{opacity:1;transform:scaleX(1)}74%{opacity:1;transform:scaleX(.55)}` +
      `86%{opacity:1;transform:scaleX(1)}96%,100%{opacity:0;transform:scaleX(0)}}` +
      `.snakeTongue{transform-box:fill-box;transform-origin:left center;` +
      `animation:snakeTongue 1.2s ease-in-out infinite}`;
    inner += `<style>${headCss}</style>`;
    const headSize = 18;
    const [initHx, initHy] = headPos(0);
    const initAngle = Math.round(Math.atan2(initHy - traj[headIdx(0) - 1][1],
      initHx - traj[headIdx(0) - 1][0]) * 180 / Math.PI);
    // Base transform = start position, so a no-animation render still
    // shows the snake correctly placed (CSS animation overrides it).
    inner += `<g class="snakeGame"><g class="snakeHead" ` +
      `transform="translate(${cx(initHx).toFixed(1)} ${cy(initHy).toFixed(1)}) rotate(${initAngle})">` +
      `<rect class="snakeHeadRect" x="${-headSize / 2}" y="${-headSize / 2}" width="${headSize}" height="${headSize}" rx="5" ` +
      `fill="${rainbowFill(sim.lengths[0], 0)}" stroke="${theme.card}" stroke-width="2"/>` +
      `<circle cx="4" cy="-4" r="3.1" fill="#FFFFFF"/><circle cx="4" cy="4" r="3.1" fill="#FFFFFF"/>` +
      `<circle cx="5" cy="-4" r="1.5" fill="#111111"/><circle cx="5" cy="4" r="1.5" fill="#111111"/>` +
      `<path class="snakeTongue" d="M8 0 H15 M15 0 L19.5 -3.5 M15 0 L19.5 3.5" ` +
      `fill="none" stroke="#F472B6" stroke-width="2.2" stroke-linecap="round" opacity="0"/>` +
      `</g></g>`;

    // Live score board (Vi, 2026-12-20): pill on the legend line,
    // right-aligned to the grid edge (x 748..892, same baseline as
    // the legend text). CSS ONLY like the snake: one stacked value
    // per score state (0, 1, 2, ... +1 per dot eaten), each with an
    // opacity window that opens exactly at that dot's eat time and
    // closes at the next, flashing red on the update. Final score
    // holds through the tail-touch pause and resets to 0 at resetDone,
    // the same hidden moment the snake jumps back for the restart.
    const scoreY = y0 + 7 * pitch + 26; // = legendY below
    let scoreCss = "";
    let scoreValues = "";
    for (let i = 0; i <= sim.dots; i++) {
      const start = i === 0 ? 0 : eatTimes[i - 1];
      const end = i < sim.dots ? eatTimes[i] : null;
      const stops = [];
      if (i === 0) {
        stops.push([0, "opacity:1"]);
        stops.push([pctN(end) - EPS, "opacity:1"]);
        stops.push([pctN(end), "opacity:0"]);
        stops.push([pctN(resetAt), "opacity:0"]);
        stops.push([pctN(resetDone), "opacity:1"]);
        stops.push([100, "opacity:1"]);
      } else if (end !== null) {
        stops.push([0, "opacity:0"]);
        stops.push([pctN(start) - EPS, "opacity:0"]);
        stops.push([pctN(start), "opacity:1;fill:#DC2626"]);
        // Flash back to normal colour; late-game eats are <0.45s
        // apart, so scale the flash to the eat interval.
        stops.push([pctN(start + Math.min(0.45, (end - start) * 0.4)), `opacity:1;fill:${theme.text}`]);
        stops.push([pctN(end) - EPS, "opacity:1"]);
        stops.push([pctN(end), "opacity:0"]);
        stops.push([100, "opacity:0"]);
      } else {
        stops.push([0, "opacity:0"]);
        stops.push([pctN(start) - EPS, "opacity:0"]);
        stops.push([pctN(start), "opacity:1;fill:#DC2626"]);
        stops.push([pctN(start + 0.45), `opacity:1;fill:${theme.text}`]);
        stops.push([pctN(resetAt), "opacity:1"]);
        stops.push([pctN(resetDone), "opacity:0"]);
        stops.push([100, "opacity:0"]);
      }
      scoreCss += `@keyframes score${i}{${stops.map(([p, d]) => `${p}%{${d}}`).join("")}}` +
        `.score${i}{animation:score${i} ${DUR}s linear infinite}`;
      scoreValues += text(880, scoreY + 13, String(i), {
        size: 18, fill: theme.text, weight: 700, anchor: "end",
        cls: `scoreVal score${i}`,
      }).replace("<text ", `<text opacity="${i === 0 ? 1 : 0}" `);
    }
    // Reduced motion: global rule forces opacity:1 on everything,
    // which would stack all score values; keep only the start value.
    scoreCss += `@media (prefers-reduced-motion:reduce){.scoreVal{opacity:0!important}.score0{opacity:1!important}}`;
    inner += `<style>${scoreCss}</style>`;
    inner += `<g class="f4">` +
      `<rect x="748" y="${scoreY - 9}" width="144" height="30" rx="15" ` +
      `fill="${theme.tile}" stroke="${theme.border}" stroke-width="1.5"/>` +
      `<circle cx="767" cy="${scoreY + 6}" r="5" fill="#DC2626" stroke="#FFFFFF" stroke-width="1.5"/>` +
      text(779, scoreY + 12, "SCORE", { size: 15, fill: theme.secondary, weight: 700, spacing: 2 }) +
      scoreValues + `</g>`;
  }
  // Legend.
  const legendY = y0 + 7 * pitch + 26;
  inner += text(x0, legendY + 13, "Less", { size: 16, fill: theme.secondary, cls: "f2" });
  for (let i = 0; i < 5; i++) {
    inner += square(x0 + 52 + i * (cell + 4), legendY, cell, theme.squares[[0, 2, 3, 5, 6][i]], null, 3);
  }
  inner += text(x0 + 52 + 5 * (cell + 4) + 8, legendY + 13, "More", { size: 16, fill: theme.secondary, cls: "f2" });
  if (longest.length > 0) {
    inner += text(x0 + 212, legendY + 13, "■ longest streak", { size: 16, fill: theme.secondary, cls: "f4" });
  }
  inner += `<circle class="f4" cx="${x0 + 390}" cy="${legendY + 7}" r="6" fill="#DC2626" stroke="#FFFFFF" stroke-width="1.5"/>`;
  inner += text(x0 + 404, legendY + 13, "rainbow snake fills, restarts", { size: 16, fill: theme.secondary, cls: "f4" });
  // Live SCORE pill sits right of this legend text (drawn in the
  // snake block above, x 748..892, same baseline).
  // Side numbers.
  const sx = 940;
  inner += `<line x1="908" y1="92" x2="908" y2="${H - 44}" stroke="${theme.border}" stroke-width="2"/>`;
  const sideRows = [
    ["TOTAL", String(data.totalContributions ?? 0), "contributions"],
    ["CURRENT STREAK", `${current} day${current === 1 ? "" : "s"}`, ""],
    ["LONGEST STREAK", `${longest.length} day${longest.length === 1 ? "" : "s"}`,
      longest.start ? `${fmtDate(longest.start)} – ${fmtDate(longest.end)}` : "no streak yet"],
  ];
  sideRows.forEach(([label, value, sub], i) => {
    const y = 112 + i * 86;
    inner += text(sx, y, label, { size: 16, fill: theme.secondary, weight: 700, spacing: 3, cls: `f${2 + i * 2}` });
    inner += text(sx, y + 38, value, { size: 34, fill: theme.text, weight: 700, cls: `f${3 + i * 2}` });
    if (sub) inner += text(sx, y + 64, sub, { size: 17, fill: theme.secondary, cls: `f${4 + i * 2}` });
  });
  return frame(theme, W, H, inner, "Contribution streak");
}


function projectsHeadingCard(theme) {
  const W = 1280, H = 128;
  let inner = text(44, 80, "PROJECTS", { size: 40, fill: theme.text, weight: 700, spacing: 6, cls: "f1" });
  const rand = rng("projects-heading");
  for (let i = 0; i < 18; i++) {
    const level = rand() > 0.7 ? 3 : rand() > 0.4 ? 1 : 0;
    inner += square(430 + i * 42, 52, 28, theme.squares[level], bucket(i, 18), 7);
  }
  return frame(theme, W, H, inner, "Projects");
}

function projectCard(theme, project, index) {
  const W = 630, H = 230;
  const dashed = project.placeholder ? ` stroke-dasharray="8 8"` : "";
  let inner = `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="24" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"${dashed}/>`;
  inner += text(44, 66, project.name, { size: 32, fill: theme.text, weight: 700, cls: `f${2 + index}` });
  if (project.placeholder) {
    inner += text(W - 44, 66, "COMING SOON", { size: 16, fill: theme.secondary, weight: 700, spacing: 3, anchor: "end", cls: "f4" });
  }
  wrapText(project.description, 38).slice(0, 2).forEach((line, li) => {
    inner += text(44, 112 + li * 34, line, { size: 23, fill: theme.secondary, cls: `f${4 + index}` });
  });
  const metaY = H - 38;
  if (project.language) {
    inner += `<circle class="b${6 + index}" cx="54" cy="${metaY - 8}" r="9" fill="${theme.squares[6]}"/>`;
    inner += text(74, metaY, project.language, { size: 21, fill: theme.text, cls: `f${6 + index}` });
  } else {
    inner += text(44, metaY, "In progress", { size: 20, fill: theme.secondary, cls: `f${6 + index}` });
  }
  const tags = (project.tags ?? []).slice(0, 3);
  let tagX = W - 44;
  if (tags.length === 0) {
    inner += text(tagX, metaY, "Details soon", { size: 20, fill: theme.secondary, anchor: "end", cls: `f${7 + index}` });
  } else {
    [...tags].reverse().forEach((tag) => {
      const w = tag.length * 13 + 30;
      tagX -= w;
      inner += `<rect x="${tagX}" y="${metaY - 28}" width="${w}" height="38" rx="19" fill="none" stroke="${theme.border}" stroke-width="2"/>`;
      inner += text(tagX + w / 2, metaY - 2, tag, { size: 19, fill: theme.secondary, anchor: "middle", cls: `f${7 + index}` });
      tagX -= 10;
    });
  }
  return { w: W, h: H, title: `Project: ${project.name}`, body: inner };
}

const LINK_DEFS = [
  ["github", "GitHub", "GitHub"],
  ["instagram", "Instagram", "Instagram"],
  ["linkedin", "LinkedIn", "LinkedIn"],
  ["email", "Email", ""],
];

function filledLinks() {
  return LINK_DEFS.filter(([key]) => (config.links?.[key] ?? "").trim() !== "")
    .map(([key, label, iconName]) => {
      let url = config.links[key].trim();
      if (key === "email" && !url.startsWith("mailto:")) url = "mailto:" + url;
      return { key, label, iconName, url };
    });
}

function linkCard(theme, link, themeName = "light") {
  const W = 300, H = 100;
  let inner = "";
  if (link.key === "email") {
    inner += `<g class="f2"><rect x="44" y="30" width="48" height="38" rx="7" fill="none" stroke="${theme.text}" stroke-width="4"/>` +
      `<path d="M48 36 L68 54 L88 36" fill="none" stroke="${theme.text}" stroke-width="4" stroke-linecap="round"/></g>`;
  } else {
    inner += `<g class="f2">${iconSvg(link.iconName, 44, 28, 44, theme.text, themeName)}</g>`;
  }
  inner += text(110, 62, link.label, { size: 29, fill: theme.text, weight: 700, cls: "f3" });
  return frame(theme, W, H, inner, link.label);
}

function footerCard(theme) {
  const W = 1280, H = 210;
  let inner = text(44, 66, "$ git push origin main", { size: 27, fill: theme.text, weight: 700, cls: "f1" });
  const count = 44, cell = 18, gap = 5, pitch = cell + gap;
  const totalW = count * pitch - gap;
  const x0 = (W - totalW) / 2, y0 = 96;
  for (let i = 0; i < count; i++) {
    const level = 2 + Math.min(4, Math.floor((i / count) * 5));
    inner += square(x0 + i * pitch, y0, cell, theme.squares[level], bucket(i, count), 4);
  }
  inner += text(W / 2, 172, "Everything up-to-date.", { size: 24, fill: theme.secondary, anchor: "middle", cls: "f17" });
  return frame(theme, W, H, inner, "git push origin main — everything up-to-date");
}

// ---------- SVG assembly with subsetted JetBrains Mono ----------
// JetBrains Mono comes from the @fontsource package (installed by npm ci),
// so no font binaries live in the repo. Licence: profile/fonts/OFL.txt.
const fontDir = join(root, "node_modules", "@fontsource", "jetbrains-mono", "files");
const fontRegular = await readFile(join(fontDir, "jetbrains-mono-latin-400-normal.woff2"));
const fontBold = await readFile(join(fontDir, "jetbrains-mono-latin-700-normal.woff2"));

async function toSvg(card) {
  // SMIL does not run in GitHub <img> on Vi's devices (snake/about
  // froze); every animation must be CSS. Fail the render if any
  // SMIL element creeps back in.
  if (/<animate/.test(card.body)) throw new Error(`SMIL found in card: ${card.title}`);
  const plainText = card.body.replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
  const glyphs = [...new Set((plainText + card.title).split(""))].join("");
  const [regular, bold] = await Promise.all([
    subsetFont(fontRegular, glyphs, { targetFormat: "woff2" }),
    subsetFont(fontBold, glyphs, { targetFormat: "woff2" }),
  ]);
  const css =
    `@font-face{font-family:'JetBrains Mono';font-weight:400;src:url(data:font/woff2;base64,${regular.toString("base64")}) format('woff2')}` +
    `@font-face{font-family:'JetBrains Mono';font-weight:700;src:url(data:font/woff2;base64,${bold.toString("base64")}) format('woff2')}` +
    `text{font-family:'JetBrains Mono',ui-monospace,monospace}` + ANIM_CSS;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${card.w}" height="${card.h}" viewBox="0 0 ${card.w} ${card.h}" role="img" aria-label="${esc(card.title)}">` +
    `<title>${esc(card.title)}</title><style>${css}</style>${card.body}</svg>\n`;
}

// ---------- README + preview ----------
function picture(name, alt, width, href = "") {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg">` +
    `<img src="profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${width}"></picture>`;
  return href ? `<a href="${esc(href)}">${img}</a>` : img;
}

function buildReadme(links) {
  const projects = (config.projects ?? []).slice(0, 2);
  const lines = [];
  lines.push(picture("header", `${config.name} — ${config.role}`, "100%"));
  lines.push("");
  lines.push(picture("about", "About — git log", "100%"));
  lines.push("");
  lines.push(picture("stack", "Skills", "100%"));
  lines.push("");
  lines.push(`${picture("stats", "GitHub stats", "49%")} ${picture("languages", "Languages", "49%")}`);
  lines.push("");
  lines.push(picture("streak", "Contribution streak", "100%"));
  lines.push("");
  lines.push(picture("projects-heading", "Projects", "100%"));
  lines.push("");
  for (let i = 0; i < projects.length; i += 2) {
    const pair = projects.slice(i, i + 2)
      .map((p, j) => picture(`project-${i + j + 1}`, `Project: ${p.name}`, "49%", p.url || ""));
    lines.push(pair.join(" "));
    lines.push("");
  }
  if (links.length) {
    lines.push(links.map((l) => picture(`link-${l.key}`, l.label, "23%", l.url)).join(" "));
    lines.push("");
  }
  lines.push(picture("footer", "git push origin main — everything up-to-date", "100%"));
  lines.push("");
  return lines.join("\n");
}

function buildPreview(links) {
  const projects = (config.projects ?? []).slice(0, 2);
  const section = (mode) => {
    const img = (name, alt, cls = "") =>
      `<img class="${cls}" src="profile/cards/${name}-${mode}.svg" alt="${esc(alt)}">`;
    const projectImgs = projects.map((p, i) => img(`project-${i + 1}`, p.name, "half")).join("");
    const linkImgs = links.map((l) => img(`link-${l.key}`, l.label, "link")).join("");
    return `<section class="${mode}"><h2>${mode === "light" ? "Light mode (primary)" : "Dark mode"}</h2>` +
      img("header", "Header") + img("about", "About") + img("stack", "Skills") +
      `<div class="row">${img("stats", "Stats", "half")}${img("languages", "Languages", "half")}</div>` +
      img("streak", "Streak") + img("projects-heading", "Projects") +
      `<div class="row">${projectImgs}</div>` +
      `<div class="row links">${linkImgs}</div>` +
      img("footer", "Footer") + `</section>`;
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ViPirates profile preview</title>
<style>
  body{margin:0;font-family:ui-monospace,monospace}
  section{padding:28px 16px 40px}
  section.light{background:#ffffff;color:#0a0a0a}
  section.dark{background:#0d1117;color:#ffffff}
  h2{max-width:880px;margin:0 auto 18px;font-size:18px;letter-spacing:2px}
  img{display:block;width:100%;max-width:880px;margin:0 auto 14px}
  .row{display:flex;flex-wrap:wrap;gap:14px;max-width:880px;margin:0 auto}
  .row img{margin:0 0 14px}
  .half{width:calc(50% - 7px)}
  .link{width:calc(25% - 11px)}
  @media (max-width:560px){.half{width:100%}.link{width:calc(50% - 7px)}}
</style></head><body>
${section("light")}
${section("dark")}
</body></html>
`;
}

// ---------- main ----------
const cardsDir = join(here, "cards");
await mkdir(cardsDir, { recursive: true });
for (const file of await readdir(cardsDir)) {
  if (file.endsWith(".svg")) await unlink(join(cardsDir, file));
}

const links = filledLinks();
let written = 0;
for (const themeName of ["light", "dark"]) {
  const theme = THEMES[themeName];
  const cards = {
    header: await headerCard(theme, themeName),
    about: aboutCard(theme),
    stack: stackCard(theme, themeName),
    stats: statsCard(theme),
    languages: languagesCard(theme, themeName),
    streak: streakCard(theme, themeName),
    "projects-heading": projectsHeadingCard(theme),
    footer: footerCard(theme),
  };
  (config.projects ?? []).slice(0, 2).forEach((p, i) => {
    cards[`project-${i + 1}`] = projectCard(theme, p, i);
  });
  links.forEach((link) => {
    cards[`link-${link.key}`] = linkCard(theme, link, themeName);
  });
  for (const [name, card] of Object.entries(cards)) {
    await writeFile(join(cardsDir, `${name}-${themeName}.svg`), await toSvg(card));
    written++;
  }
}

await writeFile(join(root, "README.md"), buildReadme(links));
await writeFile(join(root, "preview.html"), buildPreview(links));
console.log(
  `render.mjs: wrote ${written} cards (light + dark), README.md and preview.html. ` +
    (sample ? "Using labelled sample data (no profile/data/github.json)." : `Using real data from ${dataPath}.`)
);
