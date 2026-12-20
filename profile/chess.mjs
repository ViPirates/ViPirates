// Chess move processor: visitors play White against the bot (Black).
// Input: an issue title like "chess: e2e4" (or "chess: new" to restart),
// passed as argv, or via the ISSUE_TITLE environment variable.
// Optional: --state <path> to use a different state file (for testing).
// Output: one JSON line describing what happened, for the workflow comment.
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";

const here = dirname(fileURLToPath(import.meta.url));
const VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
const args = process.argv.slice(2);
const stateFlag = args.indexOf("--state");
const statePath = stateFlag >= 0 ? args[stateFlag + 1] : join(here, "chess.json");
const title = (stateFlag >= 0
  ? args.filter((_, i) => i !== stateFlag && i !== stateFlag + 1).join(" ")
  : args.join(" ")) || process.env.ISSUE_TITLE || "";

const state = existsSync(statePath)
  ? JSON.parse(await readFile(statePath, "utf8"))
  : { fen: new Chess().fen(), history: [], result: null, lastMove: null };

function finish(out) {
  console.log(JSON.stringify(out));
}

const match = title.trim().match(/^chess:\s*([a-h][1-8][a-h][1-8][qrbn]?|new)$/i);
if (!match) {
  finish({ ok: false, message: "Not a chess move. Use a title like `chess: e2e4`." });
  process.exit(0);
}

if (match[1].toLowerCase() === "new") {
  const fresh = { fen: new Chess().fen(), history: [], result: null, lastMove: null };
  await writeFile(statePath, JSON.stringify(fresh, null, 2) + "\n");
  finish({ ok: true, message: "New game started. Visitors play White — your move!" });
  process.exit(0);
}

const game = new Chess();
try {
  game.load(state.fen);
} catch {
  finish({ ok: false, message: "Saved game state was unreadable; start a new game with `chess: new`." });
  process.exit(0);
}

if (game.isGameOver()) {
  finish({ ok: false, message: "This game is over. Start a new one with `chess: new`." });
  process.exit(0);
}
if (game.turn() !== "w") {
  finish({ ok: false, message: "It is the bot's turn right now; try again in a minute." });
  process.exit(0);
}

const lan = match[1].toLowerCase();
let visitorMove;
try {
  visitorMove = game.move({
    from: lan.slice(0, 2),
    to: lan.slice(2, 4),
    promotion: lan[4] ?? "q",
  });
} catch {
  visitorMove = null;
}
if (!visitorMove) {
  finish({ ok: false, message: `\`${lan}\` is not a legal move in this position. Pick one of the move links on the profile.` });
  process.exit(0);
}

const history = [...(state.history ?? []), visitorMove.san];
let botMove = null;
if (!game.isGameOver()) {
  botMove = chooseBotMove(game);
  if (botMove) {
    const played = game.move(botMove);
    history.push(played.san);
    botMove = played;
  }
}

let result = null;
if (game.isCheckmate()) result = game.turn() === "w" ? "bot wins" : "visitors win";
else if (game.isDraw() || game.isStalemate()) result = "draw";

const last = botMove ?? visitorMove;
await writeFile(statePath, JSON.stringify({
  fen: game.fen(),
  history,
  result,
  lastMove: { from: last.from, to: last.to, san: last.san },
}, null, 2) + "\n");

finish({
  ok: true,
  message:
    `Visitors played **${visitorMove.san}**.` +
    (botMove ? ` Bot replied **${botMove.san}**.` : "") +
    (result ? ` Game over: ${result}.` : " Your move!"),
});

// --- Bot: material minimax, depth 2, with a small centre bonus. ---
function evaluate(game) {
  let score = 0;
  game.board().forEach((row, r) => {
    row.forEach((sq, c) => {
      if (!sq) return;
      const centre = (3.5 - Math.abs(3.5 - c)) + (3.5 - Math.abs(3.5 - r));
      const value = VALUES[sq.type] + (sq.type === "p" || sq.type === "n" ? centre * 4 : 0);
      score += sq.color === "b" ? value : -value;
    });
  });
  return score;
}
function search(game, depth) {
  if (depth === 0 || game.isGameOver()) {
    if (game.isCheckmate()) return game.turn() === "b" ? -100000 - depth : 100000 + depth;
    if (game.isDraw() || game.isStalemate()) return 0;
    return evaluate(game);
  }
  const moves = game.moves({ verbose: true });
  const maximising = game.turn() === "b";
  let best = maximising ? -Infinity : Infinity;
  for (const move of moves) {
    game.move(move);
    const score = search(game, depth - 1);
    game.undo();
    best = maximising ? Math.max(best, score) : Math.min(best, score);
  }
  return best;
}
function chooseBotMove(game) {
  const moves = game.moves({ verbose: true });
  if (!moves.length) return null;
  let bestScore = -Infinity;
  let bestMoves = [];
  for (const move of moves) {
    game.move(move);
    const score = search(game, 1);
    game.undo();
    if (score > bestScore) { bestScore = score; bestMoves = [move]; }
    else if (score === bestScore) bestMoves.push(move);
  }
  return bestMoves[Math.floor(Math.random() * bestMoves.length)];
}
