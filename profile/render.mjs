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
async function photoLevels(themeName) {
  // Photo source: avatar.jpg if present, else avatar.jpg.b64 (base64 text,
  // so the repo stays text-only and pushable through UTF-8-only tooling).
  const avatarPath = join(here, "avatar.jpg");
  const avatarInput = existsSync(avatarPath)
    ? avatarPath
    : Buffer.from((await readFile(join(here, "avatar.jpg.b64"), "utf8")).replace(/\s/g, ""), "base64");
  const { data: pixels } = await sharp(avatarInput)
    .resize(40, 40, { fit: "cover" })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Light: dark photo parts -> black squares. Dark: flipped, with compressed
  // top end (gamma-style thresholds) so hair stays grey and only the darkest
  // parts (sunglasses) reach pure white instead of the whole head blobbing.
  const thresholds =
    themeName === "light"
      ? [0.14, 0.24, 0.34, 0.46, 0.6, 0.78]
      : [0.14, 0.26, 0.38, 0.52, 0.7, 0.88];
  const levels = [];
  for (let i = 0; i < 1600; i++) {
    const darkness = (255 - pixels[i]) / 255;
    let level = 0;
    while (level < 6 && darkness >= thresholds[level]) level++;
    levels.push(level);
  }
  return levels;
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
  let inner = "";
  // Photo: 40x40 squares, left.
  const levels = await photoLevels(themeName);
  const cell = 7.6, gap = 1.6, pitch = cell + gap;
  const gridSize = 40 * pitch - gap;
  const px = 44, py = (H - gridSize) / 2;
  inner += `<g><rect x="${px - 10}" y="${py - 10}" width="${gridSize + 20}" height="${gridSize + 20}" rx="18" fill="none" stroke="${theme.border}" stroke-width="2"/>`;
  for (let gy = 0; gy < 40; gy++) {
    for (let gx = 0; gx < 40; gx++) {
      const level = levels[gy * 40 + gx];
      inner += square(px + gx * pitch, py + gy * pitch, cell, theme.squares[level],
        bucket(gx + gy, 80), 2, "e");
    }
  }
  inner += `</g>`;
  // Divider.
  inner += `<line x1="500" y1="56" x2="500" y2="${H - 56}" stroke="${theme.border}" stroke-width="2"/>`;
  // Name in pixel squares over a faint random contribution grid.
  const name = config.name || config.username;
  const cols = name.length * 6 - 1;
  const nCell = 26, nGap = 6, nPitch = nCell + nGap;
  const nameW = cols * nPitch - nGap, nameH = 7 * nPitch - nGap;
  const areaX = 540, areaW = W - areaX - 44;
  const nx = areaX + (areaW - nameW) / 2;
  const ny = 78;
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
  let ty = ny + nameH + 58;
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

  // Typewriter timing: lines type top -> bottom, path grows with them.
  const lineStart = [];
  let clock = 0.5;
  laidOut.forEach(({ lines }) => {
    lineStart.push(clock);
    clock += 0.35 + lines.join(" ").length * 0.028;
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
    const start = lineStart[i];
    const dur = Math.max(0.5, lines.join(" ").length * 0.028);
    // Node pops in when its line starts typing.
    inner += i === 0
      ? `<rect class="stay" style="animation-delay:${start.toFixed(2)}s" x="${xLine - 11}" y="${entryY - 19}" width="22" height="22" rx="5" fill="${theme.card}" stroke="${theme.squares[6]}" stroke-width="4"/>`
      : `<rect class="stay" style="animation-delay:${start.toFixed(2)}s" x="${xLine - 11}" y="${entryY - 19}" width="22" height="22" rx="5" fill="${theme.squares[6]}"/>`;
    // The whole entry is revealed left-to-right by an animated clip rect,
    // like a typewriter carriage moving across the line.
    const clipId = `typeClip${i}`;
    const clipX = 100, clipW = W - 44 - clipX;
    const clipY = entryY - 30, clipH = lines.length * 36 + 14;
    inner += `<defs><clipPath id="${clipId}"><rect x="${clipX}" y="${clipY}" width="${clipW}" height="${clipH}">` +
      `<animate attributeName="width" from="0" to="${clipW}" begin="${start.toFixed(2)}s" dur="${dur.toFixed(2)}s" fill="freeze"/></rect></clipPath></defs>`;
    let entry = text(118, entryY, hash7(row.message), { size: 24, fill: theme.secondary });
    if (i === 0) entry += text(236, entryY, "(HEAD -> main)", { size: 24, fill: theme.text, weight: 700 });
    lines.forEach((line, li) => {
      entry += text(msgX, entryY + li * 36, line, { size: 26, fill: theme.text });
    });
    entry += text(W - 44, entryY, row.date, { size: 22, fill: theme.secondary, anchor: "end" });
    inner += `<g clip-path="url(#${clipId})">${entry}</g>`;
    // Blinking block cursor riding the typing edge, gone when line is done.
    inner += `<rect x="${clipX}" y="${entryY - 22}" width="13" height="26" fill="${theme.squares[6]}" opacity="0">` +
      `<animate attributeName="x" from="${clipX}" to="${clipX + clipW}" begin="${start.toFixed(2)}s" dur="${dur.toFixed(2)}s" fill="freeze"/>` +
      `<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.05;0.92;1" begin="${start.toFixed(2)}s" dur="${dur.toFixed(2)}s" fill="freeze"/></rect>`;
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
      // photo + VI squares (Vi, 2026-12-20); tile + label stay steady
      // so skills remain readable while icons cycle.
      const eb = bucket(tileOrder - 1, totalTiles);
      inner += `<g class="tile f0">` +
        `<rect x="${x}" y="${ty}" width="${tileW}" height="${tileH}" rx="14" fill="${theme.tile}"/>` +
        `<g class="e${eb}">` +
        iconSvg(item, x + (tileW - 42) / 2, ty + 14, 42, theme.text, themeName) +
        `</g>`;
      const label = wrapText(item, 11).slice(0, 2);
      const ly = ty + 78 - (label.length - 1) * 9;
      label.forEach((line, li) => {
        inner += text(x + tileW / 2, ly + li * 18, line,
          { size: line.length > 11 ? 12.5 : 15, fill: theme.secondary, anchor: "middle" });
      });
      inner += `</g>`;
    });
  });
  return frame(theme, W, H, inner, "Skills");
}

// Stats exactly like the original reference (SPEC.md card 4, Vi
// 2026-12-20): towers of contribution blocks dropping in, number on
// top, log scale. Real GitHub numbers only, ease-in.
function statsCard(theme) {
  const W = 630, H = 360;
  let inner = cardTitle(theme, "STATS", W, sample);
  const metrics = [
    ["Commits", data.commits], ["PRs", data.pullRequests],
    ["Issues", data.issues], ["Stars", data.stars], ["Repos", data.repos],
  ];
  const baseY = 292, maxBlocks = 9, block = 17, gap = 4, pitch = block + gap;
  const colW = (W - 88) / metrics.length;
  const maxVal = Math.max(1, ...metrics.map(([, v]) => v ?? 0));
  metrics.forEach(([label, rawValue], i) => {
    const value = rawValue ?? 0;
    const cx = 44 + colW * i + colW / 2;
    const blocks = value <= 0 ? 0
      : Math.max(1, Math.round((Math.log10(value + 1) / Math.log10(maxVal + 1)) * maxBlocks));
    // faint empty column behind, like empty contribution squares
    for (let k = 0; k < maxBlocks; k++) {
      inner += square(cx - block / 2, baseY - (k + 1) * pitch + gap, block,
        theme.squares[0], bucket(k, maxBlocks), 4);
    }
    for (let k = 0; k < blocks; k++) {
      const shade = theme.squares[Math.min(6, 2 + Math.floor((k / maxBlocks) * 5))];
      inner += square(cx - block / 2, baseY - (k + 1) * pitch + gap, block,
        shade, bucket(i * maxBlocks + k, metrics.length * maxBlocks), 4);
    }
    const topY = baseY - maxBlocks * pitch;
    inner += text(cx, topY - 12, String(value),
      { size: 30, fill: theme.text, weight: 700, anchor: "middle", cls: `f${2 + i * 2}` });
    inner += text(cx, baseY + 30, label.toUpperCase(),
      { size: 15, fill: theme.secondary, weight: 700, spacing: 2, anchor: "middle", cls: `f${2 + i * 2}` });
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
  const W = 630, H = 360;
  let inner = cardTitle(theme, "LANGUAGES", W, sample);
  const langs = (data.languages ?? []).filter((l) => l.percent > 0).slice(0, 5);
  const total = langs.reduce((a, l) => a + l.percent, 0);
  const cell = 22, gap = 4, pitch = cell + gap, gx0 = 44, gy0 = 88;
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

function streakCard(theme) {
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
  // Real auto-playing snake game over the contribution grid (Vi,
  // 2026-12-20): the point shows FIRST (red, blinking), the snake holds
  // still, then hunts it along the SHORTEST path (BFS pathfinding over
  // grid cells at render time, avoiding its own body), turning at cell
  // corners like a real snake. Eating grows it segment by segment
  // (+3 per point, visibly at the tail); at max length it restarts.
  // Black snake on light, white on dark; red dot in both modes.
  {
    const DUR = 24, HOLD = 1.2, STEP = 0.36; // seconds
    const COLS = 53, ROWS = 7;
    const cx = (wi) => x0 + wi * pitch + cell / 2;
    const cy = (di) => y0 + di * pitch + cell / 2;
    const key = ([a, b]) => a + "," + b;
    const START = [5, 3], START_LEN = 5, GROW_PER_FOOD = 3;
    const FOODS = [[15, 1], [27, 5], [39, 2], [50, 4]];
    // Head history including the starting body trailing to the left.
    const history = [];
    for (let i = START_LEN - 1; i >= 0; i--) history.push([START[0] - i, START[1]]);
    let length = START_LEN, pendingGrowth = 0;
    const lengthAtStep = [length]; // index = steps taken from start
    const eatSteps = [], legLengths = [];
    let collisions = 0;
    const bodyCells = () => history.slice(-length);
    // Breadth-first shortest path on the grid, avoiding the snake's body
    // (the tail cell is allowed: it vacates as the snake moves).
    const bfs = (from, to) => {
      const blocked = new Set(bodyCells().slice(1).map(key));
      blocked.delete(key(to));
      const prev = new Map([[key(from), null]]);
      const queue = [from];
      while (queue.length) {
        const cur = queue.shift();
        if (key(cur) === key(to)) break;
        for (const [da, db] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nxt = [cur[0] + da, cur[1] + db];
          if (nxt[0] < 0 || nxt[0] >= COLS || nxt[1] < 0 || nxt[1] >= ROWS) continue;
          if (blocked.has(key(nxt)) || prev.has(key(nxt))) continue;
          prev.set(key(nxt), cur);
          queue.push(nxt);
        }
      }
      if (!prev.has(key(to))) return null;
      const path = [];
      for (let cur = to; cur; cur = prev.get(key(cur))) path.unshift(cur);
      return path.slice(1); // steps to take, excluding current head
    };
    const advance = (steps, food) => {
      legLengths.push(steps.length);
      for (const cellPos of steps) {
        const tail = bodyCells()[0];
        if (bodyCells().some((c) => key(c) === key(cellPos)) && key(tail) !== key(cellPos)) collisions++;
        history.push(cellPos);
        if (pendingGrowth > 0) { length++; pendingGrowth--; }
        if (food && key(cellPos) === key(food)) {
          eatSteps.push(lengthAtStep.length); // step count at eat moment
          pendingGrowth += GROW_PER_FOOD;
        }
        lengthAtStep.push(length);
      }
    };
    for (const food of FOODS) advance(bfs(history[history.length - 1], food), food);
    // A few more steps after the last point so the final growth shows.
    advance(bfs(history[history.length - 1], [48, 6]), null);
    const totalSteps = lengthAtStep.length - 1;
    const MAX_SEGMENTS = START_LEN + GROW_PER_FOOD * FOODS.length;
    const eatTimes = eatSteps.map((st) => HOLD + st * STEP);
    const travelEnd = HOLD + totalSteps * STEP;
    if (!globalThis.__snakeLogged) {
      globalThis.__snakeLogged = true;
      console.log(`snake BFS legs (cells): ${legLengths.join(", ")}; total steps ${totalSteps}; ` +
        `eat at ${eatTimes.map((t) => t.toFixed(2) + "s").join(", ")}; travel ends ${travelEnd.toFixed(2)}s; ` +
        `max length ${MAX_SEGMENTS}; self-collisions ${collisions}`);
    }
    // Segment birth step: first step where length exceeds the segment index.
    const bornStep = (seg) => lengthAtStep.findIndex((l) => l > seg);
    // Motion path: polyline through every history cell (sharp corners).
    const pts = history.map(([a, b]) => [cx(a), cy(b)]);
    const path = "M " + pts.map(([x, y]) => `${x} ${y}`).join(" L ");
    const totalArc = (pts.length - 1) * pitch;
    const headArcAtStep = (st) => (START_LEN - 1 + st) * pitch;
    const stepTimes = [];
    for (let st = 0; st <= totalSteps; st++) stepTimes.push(HOLD + st * STEP);
    let css = "";
    // Food windows + red blink. Point first: food 1 full-size blinking
    // from t=0 while the snake holds still; each next point appears just
    // before the previous is eaten; food 1 reappears in the reset pause.
    css += `@keyframes foodBlink{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.2;transform:scale(.7)}}`;
    css += `.foodBlink{transform-box:fill-box;transform-origin:center;animation:foodBlink .8s ease-in-out infinite}`;
    eatTimes.forEach((t, fi) => {
      const appear = fi === 0 ? 0 : ((eatTimes[fi - 1] - 0.3) / DUR) * 100;
      const full = fi === 0 ? 0 : (eatTimes[fi - 1] / DUR) * 100;
      const eaten = (t / DUR) * 100;
      css += `@keyframes food${fi}{0%,${appear.toFixed(2)}%{opacity:${fi === 0 ? 1 : 0};transform:scale(${fi === 0 ? 1 : 0.3})}` +
        `${full.toFixed(2)}%,${eaten.toFixed(2)}%{opacity:1;transform:scale(1)}` +
        `${(eaten + 0.7).toFixed(2)}%,96%{opacity:0;transform:scale(0.3)}97.5%,100%{opacity:${fi === 0 ? 1 : 0};transform:scale(${fi === 0 ? 1 : 0.3})}}`;
      css += `.food${fi}{transform-box:fill-box;transform-origin:center;animation:food${fi} ${DUR}s linear infinite}`;
    });
    // Growth: each new segment pops in at the tail, one per step.
    for (let seg = START_LEN; seg < MAX_SEGMENTS; seg++) {
      const born = ((HOLD + bornStep(seg) * STEP) / DUR) * 100;
      const segOpacity = Math.max(0.5, 1 - seg * 0.03).toFixed(2);
      css += `@keyframes grow${seg}{0%,${born.toFixed(2)}%{opacity:0;transform:scale(.3)}` +
        `${(born + 0.8).toFixed(2)}%{opacity:${segOpacity};transform:scale(1.18)}` +
        `${(born + 1.6).toFixed(2)}%,${((travelEnd / DUR) * 100).toFixed(2)}%{opacity:${segOpacity};transform:scale(1)}` +
        `${(((travelEnd + 0.5) / DUR) * 100).toFixed(2)}%,100%{opacity:0;transform:scale(.3)}}`;
      css += `.grow${seg}{transform-box:fill-box;transform-origin:center;animation:grow${seg} ${DUR}s linear infinite}`;
    }
    css += `@keyframes snakeReset{0%,${((travelEnd / DUR) * 100).toFixed(2)}%{opacity:1}` +
      `${(((travelEnd + 0.5) / DUR) * 100).toFixed(2)}%,100%{opacity:0}}`;
    css += `.snakeGame{animation:snakeReset ${DUR}s linear infinite}`;
    inner += `<style>${css}</style>`;
    // Red blinking food dots.
    FOODS.forEach(([fa, fb], fi) => {
      inner += `<g class="food${fi}"><g class="foodBlink">` +
        `<circle cx="${cx(fa)}" cy="${cy(fb)}" r="9" fill="#DC2626" stroke="${theme.card}" stroke-width="2.5"/>` +
        `<circle cx="${cx(fa)}" cy="${cy(fb)}" r="3" fill="#FFFFFF"/></g></g>`;
    });
    // Snake segments: head leads, each segment exactly one cell behind
    // along the BFS path, gliding cell to cell and turning at corners.
    inner += `<g class="snakeGame">`;
    for (let seg = MAX_SEGMENTS - 1; seg >= 0; seg--) {
      const size = seg === 0 ? 19 : Math.max(11, 16.5 - seg * 0.35);
      const opacity = seg === 0 ? 1 : Math.max(0.5, 1 - seg * 0.03).toFixed(2);
      const eye = seg === 0
        ? `<circle cx="4.2" cy="-4.2" r="2.6" fill="${theme.card}"/><circle cx="4.2" cy="4.2" r="2.6" fill="${theme.card}"/>` : "";
      const keyPoints = [], keyTimes = [];
      const fracAt = (st) => Math.max(0, (headArcAtStep(st) - seg * pitch) / totalArc).toFixed(4);
      keyPoints.push(fracAt(0)); keyTimes.push("0");
      stepTimes.forEach((t, st) => { keyPoints.push(fracAt(st)); keyTimes.push((t / DUR).toFixed(4)); });
      keyPoints.push(fracAt(totalSteps)); keyTimes.push("1");
      const rect = `<rect x="${(-size / 2).toFixed(1)}" y="${(-size / 2).toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" rx="4.5" fill="${theme.text}" stroke="${theme.card}" stroke-width="2"/>${eye}`;
      const body = seg >= START_LEN ? `<g class="grow${seg}">${rect}</g>` : rect;
      inner += `<g opacity="${opacity}">${body}` +
        `<animateMotion dur="${DUR}s" begin="0s" repeatCount="indefinite" rotate="auto" ` +
        `keyPoints="${keyPoints.join(";")}" keyTimes="${keyTimes.join(";")}" calcMode="linear" path="${path}"/></g>`;
    }
    inner += `</g>`;
  }
  // Legend.
  const legendY = y0 + 7 * pitch + 26;
  inner += text(x0, legendY + 13, "Less", { size: 16, fill: theme.secondary, cls: "f2" });
  for (let i = 0; i < 5; i++) {
    inner += square(x0 + 52 + i * (cell + 4), legendY, cell, theme.squares[[0, 2, 3, 5, 6][i]], null, 3);
  }
  inner += text(x0 + 52 + 5 * (cell + 4) + 8, legendY + 13, "More", { size: 16, fill: theme.secondary, cls: "f2" });
  if (longest.length > 0) {
    inner += text(x0 + 240, legendY + 13, "■ longest streak", { size: 16, fill: theme.secondary, cls: "f4" });
  }
  inner += `<circle class="f4" cx="${x0 + 478}" cy="${legendY + 7}" r="6" fill="#DC2626"/>`;
  inner += text(x0 + 492, legendY + 13, "snake hunts the red point, grows, restarts", { size: 16, fill: theme.secondary, cls: "f4" });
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
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${card.w}" height="${card.h}" viewBox="0 0 ${card.w} ${card.h}" role="img" aria-label="${esc(card.title)}">` +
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
    streak: streakCard(theme),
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
