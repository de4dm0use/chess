import { Chess } from "https://cdn.jsdelivr.net/npm/chess.js@1.4.0/+esm";
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.95.0/+esm";

// These are public browser credentials. Access to user data is controlled by Auth and RLS.
const SUPABASE_URL = "https://nvgnvpekbuecsrnqtnjm.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_Dgur9htxDQifvrZXXb2T3Q_LyKZbMgL";
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const $ = id => document.getElementById(id);
const pieceShapes = {
  p: '<path class="piece-base" d="M25 81h50l-5 9H30z"/><path class="piece-main" d="M36 73c1-8 5-14 11-19-6-4-9-10-9-17a12 12 0 1 1 24 0c0 7-3 13-9 17 6 5 10 11 11 19z"/><path class="piece-detail" d="M43 57h14M39 74h22"/>',
  r: '<path class="piece-base" d="M19 82h62l-5 9H24z"/><path class="piece-main" d="M27 76V39h9V25h9v12h10V25h9v14h9v37z"/><path class="piece-detail" d="M27 47h46M35 53v17m30-17v17M24 79h52"/>',
  n: '<path class="piece-base" d="M19 82h62l-5 9H24z"/><path class="piece-main" d="M27 77c4-12 7-19 13-26-5-5-7-11-6-19l12 6 7-17 7 5 12-1-4 12 8 9-7 10c-2 8 1 13 6 21z"/><path class="piece-detail" d="M44 42l8-8 8 4-5 8z"/><circle class="piece-eye" cx="63" cy="39" r="2.6"/>',
  b: '<path class="piece-base" d="M21 82h58l-5 9H26z"/><path class="piece-main" d="M35 76c2-8 8-14 13-21-7-6-10-13-9-21 1-10 6-17 11-23 5 7 10 13 11 23 1 8-2 15-9 21 5 7 11 13 13 21z"/><path class="piece-detail" d="M54 18L45 49l10-6-8 18"/>',
  q: '<path class="piece-base" d="M18 82h64l-6 9H24z"/><path class="piece-main" d="M27 75l-7-29 18 13 12-26 12 26 18-13-7 29z"/><path class="piece-detail" d="M29 70h42M38 59l-9-13m21 13V34m21 12L62 59"/><circle class="piece-orb" cx="20" cy="43" r="5"/><circle class="piece-orb" cx="50" cy="31" r="5"/><circle class="piece-orb" cx="80" cy="43" r="5"/>',
  k: '<path class="piece-base" d="M18 82h64l-6 9H24z"/><path class="piece-main" d="M28 76c1-10 7-17 14-22-5-5-7-10-7-16h30c0 6-2 11-7 16 7 5 13 12 14 22z"/><path class="piece-detail" d="M50 8v28m-11-17h22M34 76h32"/>'
};
function pieceMarkup(color, type) {
  const side = color === "w" ? "white" : "black";
  const shape = pieceShapes[type] || pieceShapes.p;
  return '<span class="piece ' + side + '" aria-hidden="true"><svg class="piece-svg" viewBox="0 0 100 100" focusable="false">' + shape + '</svg></span>';
}
const state = {
  user: null, profile: null, chess: new Chess(), mode: null, game: null,
  selected: null, legal: [], flipped: false, lastMove: null,
  gameChannel: null, lobbyChannel: null, busy: false, pendingPromotion: null,
  playerNames: {}, authLoading: false, reviewBusy: false
};

function message(id, text, isError = false) {
  const node = $(id);
  if (!node) return;
  node.textContent = text || "";
  node.classList.toggle("error", !!isError);
}
function setConnection(text, connected = false) {
  $("connectionStatus").textContent = text;
  $("connectionStatus").classList.toggle("online", connected);
}
function setView(view) {
  document.querySelectorAll(".nav-tab").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  ["play", "online", "account"].forEach(name => $(name + "View").classList.toggle("hidden", name !== view));
  if (view === "online" && state.user) refreshOnlineLists();
}
function localiseError(error) {
  return error?.message || "Something went wrong. Please try again.";
}
function currentPlayerSide() {
  if (!state.game || !state.user) return null;
  if (state.game.white_player === state.user.id) return "w";
  if (state.game.black_player === state.user.id) return "b";
  return null;
}
function isOnlinePlayersTurn() {
  return state.mode === "online" && state.game?.status === "in_progress" &&
    currentPlayerSide() === state.chess.turn() && !state.busy;
}
function gameIsOver() {
  return state.mode === "online"
    ? !state.game || state.game.status !== "in_progress"
    : state.chess.isGameOver();
}
function showGame() {
  $("emptyGame").classList.add("hidden");
  $("gamePanel").classList.remove("hidden");
}
function hideGame() {
  $("gamePanel").classList.add("hidden");
  $("emptyGame").classList.remove("hidden");
}

function renderMoveList() {
  const history = state.chess.history({ verbose: true });
  $("moveCount").textContent = history.length + " PLY";
  if (!history.length) {
    $("moveList").innerHTML = '<div class="empty-state">Moves will show up here.</div>';
    return;
  }
  let html = "";
  for (let i = 0; i < history.length; i += 2) {
    const white = history[i];
    const black = history[i + 1];
    html += '<div class="move-row"><span class="move-number">' + (Math.floor(i / 2) + 1) + '.</span>' +
      '<strong>' + white.san + '</strong><strong>' + (black?.san || "") + '</strong></div>';
  }
  $("moveList").innerHTML = html;
  $("moveList").scrollTop = $("moveList").scrollHeight;
}

function getGameStatusText() {
  if (state.mode === "online" && state.game) {
    if (state.game.status === "waiting") return "Waiting for an opponent to join.";
    if (state.game.status === "cancelled") return "This game was cancelled.";
    if (state.game.status === "completed") {
      if (state.game.result === "1/2-1/2") return "Game drawn.";
      if (state.game.winner_player === state.user?.id) return "You won! Checkmate or opponent resigned.";
      return "Game finished. " + (state.game.result || "");
    }
  }
  if (state.chess.isCheckmate()) return "Checkmate — " + (state.chess.turn() === "w" ? "Black" : "White") + " wins.";
  if (state.chess.isStalemate()) return "Draw — stalemate.";
  if (state.chess.isThreefoldRepetition()) return "Draw — threefold repetition.";
  if (state.chess.isInsufficientMaterial()) return "Draw — insufficient material.";
  if (state.chess.isDraw()) return "Draw.";
  return (state.chess.turn() === "w" ? "White" : "Black") + " to move" + (state.chess.isCheck() ? " · Check" : "");
}

function renderGameHeader() {
  if (!state.mode) return;
  const online = state.mode === "online";
  const mySide = currentPlayerSide();
  const whiteName = online
    ? (state.playerNames[state.game?.white_player] || "White")
    : "White";
  const blackName = online
    ? (state.playerNames[state.game?.black_player] || (state.game?.status === "waiting" ? "Waiting for player…" : "Black"))
    : "Black";
  $("gameTitle").textContent = online
    ? (state.game?.status === "waiting" ? "Open challenge" : whiteName + " vs " + blackName)
    : "White vs Black";
  $("gameModeLabel").textContent = online ? "ONLINE MATCH" : "LOCAL GAME";
  $("whitePlayerName").textContent = whiteName;
  $("blackPlayerName").textContent = blackName;
  $("whitePlayerMeta").textContent = online ? (mySide === "w" ? "You · White" : "White") : "White pieces";
  $("blackPlayerMeta").textContent = online ? (mySide === "b" ? "You · Black" : "Black") : "Black pieces";

  const status = getGameStatusText();
  $("turnPill").textContent = status;
  $("turnPill").classList.toggle("check", state.chess.isCheck() && !gameIsOver());
  $("gameMessage").textContent = online && state.game?.status === "in_progress" && mySide !== state.chess.turn()
    ? status + " Waiting for your opponent."
    : status;

  $("undoMove").classList.toggle("hidden", online);
  $("resetGame").classList.toggle("hidden", online);
  $("resignGame").classList.toggle("hidden", !online || state.game?.status !== "in_progress");
  $("leaveGame").classList.toggle("hidden", !online);
  $("undoMove").disabled = online || !state.chess.history().length;
  $("resetGame").disabled = online || !state.chess.history().length;
  renderMoveList();
  if ($("flipBoard")) $("flipBoard").classList.toggle("hidden", online);
  if ($("reviewGame")) $("reviewGame").disabled = !state.chess.history().length || state.reviewBusy;
}

function renderBoard() {
  const board = $("board");
  if (!board) return;
  const boardWrap = board.parentElement;
  const blackBar = $("blackBar");
  const whiteBar = $("whiteBar");
  if (state.flipped) {
    boardWrap.before(whiteBar);
    boardWrap.after(blackBar);
    whiteBar.style.marginTop = "0";
    whiteBar.style.marginBottom = "10px";
    blackBar.style.marginTop = "10px";
    blackBar.style.marginBottom = "0";
  } else {
    boardWrap.before(blackBar);
    boardWrap.after(whiteBar);
    blackBar.style.marginTop = "0";
    blackBar.style.marginBottom = "10px";
    whiteBar.style.marginTop = "10px";
    whiteBar.style.marginBottom = "0";
  }
  const files = state.flipped ? "hgfedcba" : "abcdefgh";
  const ranks = state.flipped ? [1,2,3,4,5,6,7,8] : [8,7,6,5,4,3,2,1];
  $("rankLabels").innerHTML = ranks.map(rank => "<span>" + rank + "</span>").join("");
  $("fileLabels").innerHTML = files.split("").map(file => "<span>" + file + "</span>").join("");
  let html = "";
  for (const rank of ranks) {
    for (const file of files) {
      const square = file + rank;
      const fileIndex = file.charCodeAt(0) - 97;
      const light = (fileIndex + rank) % 2 === 0;
      const piece = state.chess.get(square);
      const isSelected = state.selected === square;
      const isTarget = state.legal.some(move => move.to === square);
      const isLast = state.lastMove && (state.lastMove.from === square || state.lastMove.to === square);
      const pieceHtml = piece ? pieceMarkup(piece.color, piece.type) : "";
      html += '<button type="button" class="square ' + (light ? "light" : "dark") +
        (isSelected ? " selected" : "") + (isLast ? " last-move" : "") +
        '" data-square="' + square + '" aria-label="' + square + (piece ? " " + piece.color + " " + piece.type : "") + '">' +
        pieceHtml + (isTarget ? '<span class="legal-dot"></span>' : "") + '</button>';
    }
  }
  $("blackBar").querySelector(".piece-avatar").innerHTML = pieceMarkup("b", "k");
  $("whiteBar").querySelector(".piece-avatar").innerHTML = pieceMarkup("w", "k");
  board.innerHTML = html;
  board.querySelectorAll("[data-square]").forEach(button => {
    button.addEventListener("click", () => handleSquareClick(button.dataset.square));
  });
  renderGameHeader();
}

function clearSelection() {
  state.selected = null;
  state.legal = [];
  state.pendingPromotion = null;
  $("promotionPicker").classList.add("hidden");
}
function showPromotionChoices(from, to, moves) {
  state.pendingPromotion = { from, to };
  $("promotionChoices").innerHTML = moves.map(move => {
    const color = state.chess.turn();
    const letter = move.promotion;
    return '<button type="button" data-promotion="' + letter + '" aria-label="' + letter + '">' +
      pieceMarkup(color, letter) + '</button>';
  }).join("");
  $("promotionPicker").classList.remove("hidden");
  $("promotionChoices").querySelectorAll("[data-promotion]").forEach(button => {
    button.onclick = () => {
      const promotion = button.dataset.promotion;
      $("promotionPicker").classList.add("hidden");
      state.pendingPromotion = null;
      playMove(from, to, promotion);
    };
  });
}
function handleSquareClick(square) {
  if (!state.mode || state.busy || gameIsOver()) return;
  if (state.mode === "online" && !isOnlinePlayersTurn()) {
    message("gameMessage", state.game?.status === "waiting" ? "Waiting for an opponent to join." : "It's your opponent's turn.");
    return;
  }

  if (state.selected && state.legal.some(move => move.to === square)) {
    const candidates = state.legal.filter(move => move.to === square);
    if (candidates.some(move => move.promotion)) {
      showPromotionChoices(state.selected, square, candidates);
    } else {
      playMove(state.selected, square);
    }
    return;
  }

  const piece = state.chess.get(square);
  if (piece && piece.color === state.chess.turn()) {
    state.selected = square;
    state.legal = state.chess.moves({ square, verbose: true });
    renderBoard();
    return;
  }
  clearSelection();
  renderBoard();
}

async function playMove(from, to, promotion = "q") {
  if (state.mode === "online") {
    state.busy = true;
    renderBoard();
    const result = await callOnline("move", {
      game_id: state.game.id, from, to, promotion
    });
    state.busy = false;
    if (!result) {
      renderBoard();
      return;
    }
    applyServerGame(result.game);
    return;
  }

  try {
    const move = state.chess.move({ from, to, promotion });
    state.lastMove = { from: move.from, to: move.to };
    clearSelection();
    renderBoard();
  } catch (error) {
    message("gameMessage", "That move is not legal.", true);
  }
}

function startLocalGame() {
  if (state.mode === "online" && state.game?.status === "in_progress" &&
      !confirm("Start a local game? Your online game will remain open and will not be resigned.")) return;
  stopGameSubscription();
  state.mode = "local";
  state.game = null;
  state.chess = new Chess();
  state.selected = null;
  state.legal = [];
  state.flipped = false;
  state.lastMove = null;
  state.busy = false;
  showGame();
  renderBoard();
  $("gameMessage").textContent = "White to move. Choose a piece to begin.";
}

function stopGameSubscription() {
  if (state.gameChannel) {
    supabase.removeChannel(state.gameChannel);
    state.gameChannel = null;
  }
}
async function fetchPlayerNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return {};
  const { data, error } = await supabase.from("chess_profiles").select("user_id,username").in("user_id", unique);
  if (error) return {};
  return Object.fromEntries((data || []).map(profile => [profile.user_id, profile.username]));
}
async function applyServerGame(game) {
  if (!game) return;
  state.game = game;
  state.flipped = !!state.user && game.black_player === state.user.id;
  const replay = new Chess();
  try {
    if (game.pgn) replay.loadPgn(game.pgn);
    else replay.load(game.fen);
    if (replay.fen() !== game.fen) replay.load(game.fen);
  } catch {
    replay.load(game.fen);
  }
  state.chess = replay;
  const history = replay.history({ verbose: true });
  state.lastMove = history.length ? { from: history.at(-1).from, to: history.at(-1).to } : null;
  clearSelection();
  state.playerNames = await fetchPlayerNames([game.white_player, game.black_player]);
  showGame();
  renderBoard();
  if (game.status === "completed") {
    if (game.result === "1/2-1/2") message("gameMessage", "Game drawn.");
    else if (game.winner_player === state.user?.id) message("gameMessage", "You won! GG.");
    else message("gameMessage", "Game over. " + (game.result || ""));
  }
  refreshOnlineLists();
}
function subscribeToGame(gameId) {
  stopGameSubscription();
  state.gameChannel = supabase.channel("chess-game-" + gameId)
    .on("postgres_changes", {
      event: "UPDATE", schema: "public", table: "chess_games", filter: "id=eq." + gameId
    }, payload => {
      applyServerGame(payload.new);
    })
    .subscribe();
}
async function openOnlineGame(game) {
  state.mode = "online";
  state.flipped = game.black_player === state.user?.id;
  await applyServerGame(game);
  subscribeToGame(game.id);
  setView("play");
}

async function callOnline(action, extra = {}) {
  if (!state.user) {
    message("onlineStatus", "Sign in before playing online.", true);
    return null;
  }
  try {
    const { data, error } = await supabase.functions.invoke("chess-online", {
      body: { action, ...extra }
    });
    if (error) {
      let detail = error.message;
      try {
        const payload = await error.context?.json?.();
        if (payload?.error) detail = payload.error;
      } catch {}
      throw new Error(detail || "Online request failed.");
    }
    if (data?.error) throw new Error(data.error);
    return data;
  } catch (error) {
    message("onlineStatus", localiseError(error), true);
    message("gameMessage", localiseError(error), true);
    return null;
  }
}

async function createOnlineGame() {
  if (!state.profile) {
    setView("account");
    message("usernameMessage", "Choose a username before creating a game.");
    $("usernameSetup").classList.remove("hidden");
    return;
  }
  $("createOnlineGame").disabled = true;
  message("onlineStatus", "Creating your game…");
  const result = await callOnline("create");
  $("createOnlineGame").disabled = false;
  if (result?.game) {
    message("onlineStatus", "Game created. Waiting for an opponent.");
    await openOnlineGame(result.game);
  }
}
async function joinOnlineGame(gameId) {
  message("onlineStatus", "Joining game…");
  const result = await callOnline("join", { game_id: gameId });
  if (result?.game) await openOnlineGame(result.game);
}

function renderLobbyItems(node, games, isHistory = false) {
  if (!games?.length) {
    node.innerHTML = '<div class="empty-state">' + (isHistory ? "You haven't played an online game yet." : "No open games right now. Create one to get started.") + '</div>';
    return;
  }
  const ids = games.flatMap(game => [game.white_player, game.black_player]).filter(Boolean);
  fetchPlayerNames(ids).then(names => {
    node.innerHTML = games.map(game => {
      const white = names[game.white_player] || "White";
      const black = names[game.black_player] || (game.status === "waiting" ? "Waiting…" : "Black");
      const title = white + (game.black_player ? " vs " + black : " is waiting");
      const detail = game.status === "waiting" ? "Open challenge · " : game.status === "in_progress" ? "Live game · " : "Finished · ";
      const canJoin = !isHistory && game.status === "waiting" && game.white_player !== state.user?.id;
      const canOpen = isHistory || game.white_player === state.user?.id || game.black_player === state.user?.id;
      const button = canJoin
        ? '<button class="primary" data-join="' + game.id + '">Join as Black →</button>'
        : canOpen
          ? '<button class="secondary" data-open="' + game.id + '">Open game</button>'
          : '<span class="mini-label">' + game.status + '</span>';
      const cancel = game.status === "waiting" && game.white_player === state.user?.id
        ? '<button class="secondary" data-cancel="' + game.id + '">Cancel</button>' : "";
      return '<div class="lobby-item"><div><b>' + escapeHtml(title) + '</b><small>' + detail +
        new Date(game.created_at).toLocaleString() + '</small></div><div class="lobby-buttons">' + button + cancel + '</div></div>';
    }).join("");
    node.querySelectorAll("[data-join]").forEach(button => button.onclick = () => joinOnlineGame(button.dataset.join));
    node.querySelectorAll("[data-open]").forEach(button => button.onclick = async () => {
      const { data, error } = await supabase.from("chess_games").select("*").eq("id", button.dataset.open).single();
      if (error) message("onlineStatus", error.message, true);
      else await openOnlineGame(data);
    });
    node.querySelectorAll("[data-cancel]").forEach(button => button.onclick = async () => {
      const result = await callOnline("cancel", { game_id: button.dataset.cancel });
      if (result?.game) refreshOnlineLists();
    });
  });
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  }[char]));
}
async function refreshOnlineLists() {
  if (!state.user) return;
  const [lobby, history] = await Promise.all([
    supabase.from("chess_games").select("id,white_player,black_player,status,created_at")
      .eq("status", "waiting").order("created_at", { ascending: false }).limit(30),
    supabase.from("chess_games").select("id,white_player,black_player,status,created_at,result,winner_player,fen,pgn")
      .or("white_player.eq." + state.user.id + ",black_player.eq." + state.user.id)
      .order("updated_at", { ascending: false }).limit(12)
  ]);
  if (lobby.error) message("onlineStatus", lobby.error.message, true);
  else renderLobbyItems($("lobbyList"), lobby.data || [], false);
  if (history.error) message("onlineStatus", history.error.message, true);
  else renderLobbyItems($("myGames"), history.data || [], true);
}
function subscribeToLobby() {
  if (state.lobbyChannel || !state.user) return;
  state.lobbyChannel = supabase.channel("chess-lobby")
    .on("postgres_changes", { event: "*", schema: "public", table: "chess_games" }, () => refreshOnlineLists())
    .subscribe();
}
function stopLobbySubscription() {
  if (state.lobbyChannel) {
    supabase.removeChannel(state.lobbyChannel);
    state.lobbyChannel = null;
  }
}

async function loadProfile() {
  if (!state.user) {
    state.profile = null;
    $("accountSignedOut").classList.remove("hidden");
    $("accountSignedIn").classList.add("hidden");
    $("usernameSetup").classList.add("hidden");
    $("onlineSignedOut").classList.remove("hidden");
    $("onlineContent").classList.add("hidden");
    $("headerAccount").textContent = "Sign in";
    stopLobbySubscription();
    return;
  }
  const { data, error } = await supabase.from("chess_profiles")
    .select("user_id,username").eq("user_id", state.user.id).maybeSingle();
  if (error) {
    message("profileMessage", error.message, true);
    return;
  }
  state.profile = data || null;
  $("accountSignedOut").classList.add("hidden");
  $("accountSignedIn").classList.toggle("hidden", !state.profile);
  $("usernameSetup").classList.toggle("hidden", !!state.profile);
  $("onlineSignedOut").classList.add("hidden");
  $("onlineContent").classList.remove("hidden");
  $("headerAccount").textContent = state.profile ? state.profile.username : "Finish profile";
  if (state.profile) {
    $("profileUsername").textContent = state.profile.username;
    message("profileMessage", "Your account is ready for online games.");
    subscribeToLobby();
    refreshOnlineLists();
  }
}
async function setSignedInUser(user) {
  state.user = user || null;
  await loadProfile();
}
async function createProfile(username) {
  if (!state.user) throw new Error("Sign in first.");
  const clean = username.trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(clean)) {
    throw new Error("Use 3–20 letters, numbers or underscores.");
  }
  const { data, error } = await supabase.from("chess_profiles")
    .upsert({ user_id: state.user.id, username: clean }, { onConflict: "user_id" })
    .select("user_id,username").single();
  if (error) {
    if (error.code === "23505") throw new Error("That username is already taken. Try another one.");
    throw error;
  }
  state.profile = data;
  $("accountSignedIn").classList.remove("hidden");
  $("usernameSetup").classList.add("hidden");
  $("profileUsername").textContent = data.username;
  $("headerAccount").textContent = data.username;
  message("profileMessage", "Username saved. You're ready to play online.");
  subscribeToLobby();
  refreshOnlineLists();
}
async function handleAuthSession(session) {
  if (state.authLoading) return;
  state.authLoading = true;
  try {
    if (session?.user) {
      await setSignedInUser(session.user);
      const pending = localStorage.getItem("chess.pending_username");
      if (!state.profile && pending) {
        try {
          await createProfile(pending);
          localStorage.removeItem("chess.pending_username");
        } catch (error) {
          message("usernameMessage", localiseError(error), true);
        }
      }
    } else {
      if (state.mode === "online") {
        stopGameSubscription();
        state.mode = null;
        state.game = null;
        hideGame();
      }
      state.user = null;
      await setSignedInUser(null);
    }
  } finally {
    state.authLoading = false;
  }
}

async function resignOnlineGame() {
  if (!state.game || state.game.status !== "in_progress") return;
  if (!confirm("Resign this game?")) return;
  state.busy = true;
  const result = await callOnline("resign", { game_id: state.game.id });
  state.busy = false;
  if (result?.game) applyServerGame(result.game);
}
function leaveOnlineGame() {
  stopGameSubscription();
  state.mode = null;
  state.game = null;
  state.selected = null;
  state.legal = [];
  hideGame();
  setView("online");
  refreshOnlineLists();
}


async function authenticateWithUsername(action, username, password) {
  const { data, error } = await supabase.functions.invoke("chess-online", {
    body: { action, username, password }
  });
  if (error) {
    let detail = error.message;
    try {
      const payload = await error.context?.json?.();
      if (payload?.error) detail = payload.error;
    } catch {}
    throw new Error(detail || "Sign-in failed.");
  }
  if (data?.error) throw new Error(data.error);
  if (!data?.session?.access_token || !data?.session?.refresh_token) {
    throw new Error("The sign-in service did not return a session.");
  }
  const { error: sessionError } = await supabase.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token
  });
  if (sessionError) throw sessionError;
  return data.user;
}

let stockfishWorker = null;
let stockfishInitPromise = null;
let stockfishInitStage = "idle";
let stockfishReadyResolve = null;
let stockfishReadyReject = null;
let activeStockfishSearch = null;
let reviewCancelled = false;

function stockfishMessage(event) {
  const line = String(event.data || "").trim();
  if (stockfishInitStage === "uci" && line === "uciok") {
    stockfishWorker.postMessage("setoption name Threads value 1");
    stockfishWorker.postMessage("setoption name Hash value 48");
    stockfishInitStage = "ready";
    stockfishWorker.postMessage("isready");
    return;
  }
  if (stockfishInitStage === "ready" && line === "readyok") {
    stockfishInitStage = "done";
    stockfishReadyResolve?.();
    return;
  }
  if (!activeStockfishSearch) return;
  if (line.startsWith("info ")) {
    const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
    const cp = line.match(/\bscore cp (-?\d+)/);
    const mate = line.match(/\bscore mate (-?\d+)/);
    if (depth >= activeStockfishSearch.info.depth && (cp || mate)) {
      activeStockfishSearch.info = {
        depth,
        type: cp ? "cp" : "mate",
        value: Number((cp || mate)[1])
      };
    }
  } else if (line.startsWith("bestmove ")) {
    const search = activeStockfishSearch;
    activeStockfishSearch = null;
    clearTimeout(search.timeout);
    search.resolve({
      bestMove: line.split(/\s+/)[1] || null,
      score: search.info
    });
  }
}

function ensureStockfish() {
  if (stockfishInitPromise) return stockfishInitPromise;
  stockfishInitPromise = new Promise((resolve, reject) => {
    stockfishReadyResolve = resolve;
    stockfishReadyReject = reject;
    stockfishInitStage = "uci";
    try {
      stockfishWorker = new Worker("./stockfish-worker.js?v=1");
      stockfishWorker.addEventListener("message", stockfishMessage);
      stockfishWorker.addEventListener("error", event => {
        stockfishReadyReject?.(new Error(event.message || "Stockfish failed to load."));
      }, { once: true });
      const timeout = setTimeout(() => {
        if (stockfishInitStage !== "done") {
          stockfishReadyReject?.(new Error("Stockfish took too long to start. Check your connection and try again."));
        }
      }, 30000);
      stockfishWorker.addEventListener("message", event => {
        if (String(event.data).trim() === "readyok") clearTimeout(timeout);
      });
      stockfishWorker.postMessage("uci");
    } catch (error) {
      reject(error);
    }
  }).catch(error => {
    stockfishWorker?.terminate();
    stockfishWorker = null;
    stockfishInitPromise = null;
    stockfishInitStage = "idle";
    throw error;
  });
  return stockfishInitPromise;
}

function analyseFen(fen, depth) {
  return new Promise((resolve, reject) => {
    if (!stockfishWorker || activeStockfishSearch) {
      reject(new Error("Stockfish is already analysing another position."));
      return;
    }
    const search = {
      info: { depth: 0, type: "cp", value: 0 },
      resolve,
      reject,
      timeout: null
    };
    search.timeout = setTimeout(() => {
      if (activeStockfishSearch !== search) return;
      activeStockfishSearch = null;
      stockfishWorker?.postMessage("stop");
      reject(new Error("Stockfish analysis timed out."));
    }, depth >= 22 ? 600000 : depth >= 18 ? 180000 : 45000);
    activeStockfishSearch = search;
    stockfishWorker.postMessage("position fen " + fen);
    stockfishWorker.postMessage("go depth " + depth);
  });
}

function engineScoreForMover(score, flip = false) {
  if (!score) return null;
  const value = score.type === "mate"
    ? Math.sign(score.value) * (10000 - Math.min(Math.abs(score.value), 99) * 100)
    : score.value;
  return flip ? -value : value;
}

function classifyMove(loss, playedBest, beforeValue, afterValue, sacrifice) {
  if (beforeValue !== null && beforeValue >= 300 && afterValue !== null && afterValue < 100) return "Missed win";
  if (sacrifice && loss <= 25) return "Brilliant";
  if (beforeValue !== null && afterValue !== null && beforeValue <= 0 && afterValue >= 300 && loss <= 15) return "Great";
  if (playedBest) return "Best";
  if (loss <= 10) return "Excellent";
  if (loss <= 30) return "Good";
  if (loss <= 75) return "Inaccuracy";
  if (loss <= 150) return "Mistake";
  return "Blunder";
}
function uciForMove(move) { return move.from + move.to + (move.promotion || ""); }
function gamePhase(chess, fullMoveNumber) {
  const pieces = chess.board().flat().filter(Boolean);
  const queens = pieces.filter(piece => piece.type === "q").length;
  const material = pieces.reduce((sum, piece) => sum + ({ q: 9, r: 5, b: 3, n: 3, p: 1 }[piece.type] || 0), 0);
  if (fullMoveNumber <= 12 && queens === 2 && material >= 50) return "Opening";
  if (queens === 0 || material <= 25) return "Endgame";
  return "Middlegame";
}
function moveType(move) {
  if (move.promotion) return "Promotion";
  if (move.san === "O-O" || move.san === "O-O-O") return "Castling";
  if (move.san.includes("#")) return "Checkmate";
  if (move.captured) return "Capture";
  if (move.san.includes("+")) return "Check";
  return "Quiet move";
}
function isSoundSacrifice(afterFen, move) {
  const value = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 99 };
  const afterBoard = new Chess(afterFen);
  const movedPiece = afterBoard.get(move.to);
  if (!movedPiece || movedPiece.type === "p" || movedPiece.type === "k") return false;
  const canBeTaken = afterBoard.moves({ verbose: true }).some(reply => reply.to === move.to && !!reply.captured);
  if (!canBeTaken) return false;
  const capturedValue = move.captured ? value[move.captured] || 0 : 0;
  return (value[movedPiece.type] || 0) > capturedValue;
}
function categoryClass(category) { return category.toLowerCase().replaceAll(" ", "-"); }

async function reviewCurrentGame() {
  if (state.reviewBusy) return;
  const pgn = state.mode === "online" ? state.game?.pgn : state.chess.pgn();
  if (!pgn || !state.chess.history().length) {
    message("reviewStatus", "Play some moves before reviewing.");
    return;
  }
  const depth = Number($("reviewDepth").value || 12);
  const game = new Chess();
  try { game.loadPgn(pgn); }
  catch { message("reviewStatus", "Could not load this game's move history.", true); return; }
  const moves = game.history({ verbose: true });
  if (!moves.length) return;

  state.reviewBusy = true;
  reviewCancelled = false;
  $("reviewGame").classList.add("hidden");
  $("cancelReview").classList.remove("hidden");
  $("reviewSummary").classList.add("hidden");
  $("reviewResults").innerHTML = "";
  message("reviewStatus", "Starting Stockfish…");
  const totals = { Brilliant: 0, Great: 0, Best: 0, Excellent: 0, Good: 0, Inaccuracy: 0, Mistake: 0, Blunder: 0, "Missed win": 0 };

  try {
    await ensureStockfish();
    const replay = new Chess();
    for (let i = 0; i < moves.length; i++) {
      if (reviewCancelled) break;
      const move = moves[i];
      const beforeFen = replay.fen();
      const beforeBoard = new Chess(beforeFen);
      const phase = gamePhase(beforeBoard, Math.floor(i / 2) + 1);
      const kind = moveType(move);
      message("reviewStatus", "Analysing move " + (i + 1) + " of " + moves.length + " · depth " + depth + "…");
      const before = await analyseFen(beforeFen, depth);
      if (reviewCancelled) break;
      replay.move({ from: move.from, to: move.to, promotion: move.promotion || "q" });
      const afterFen = replay.fen();
      const after = await analyseFen(afterFen, depth);
      const best = before.bestMove;
      const playedBest = best === uciForMove(move);
      const beforeValue = engineScoreForMover(before.score);
      const afterValue = engineScoreForMover(after.score, true);
      const loss = beforeValue === null || afterValue === null ? 0 : Math.max(0, beforeValue - afterValue);
      const sacrifice = isSoundSacrifice(afterFen, move);
      const grade = classifyMove(loss, playedBest, beforeValue, afterValue, sacrifice);
      totals[grade] = (totals[grade] || 0) + 1;

      let bestSan = best || "—";
      if (best && /^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(best)) {
        try {
          const bestBoard = new Chess(beforeFen);
          const bestMoveSan = bestBoard.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best.length > 4 ? best[4] : undefined });
          if (bestMoveSan) bestSan = bestMoveSan.san;
        } catch {}
      }

      const shownLoss = beforeValue === null || afterValue === null ? "Evaluation unavailable" : (Math.round(loss) + " cp lost");
      const label = Math.floor(i / 2) + 1 + (move.color === "w" ? ". " : "… ") + move.san;
      const gradeCss = categoryClass(grade);
      $("reviewResults").insertAdjacentHTML("beforeend",
        '<div class="review-move">' +
          '<div class="review-move-title"><strong>' + escapeHtml(label) + '</strong><span class="review-grade ' + gradeCss + '">' + escapeHtml(grade) + '</span></div>' +
          '<div class="review-tags"><span>' + phase + '</span><span>' + kind + '</span></div>' +
          '<small>Stockfish best: ' + escapeHtml(bestSan) + ' · ' + shownLoss + '</small>' +
        '</div>');
    }

    if (moves.length && !reviewCancelled) {
      $("reviewSummary").innerHTML =
        '<div class="review-stat"><b>' + (totals.Brilliant + totals.Great) + '</b><small>Brilliant / Great</small></div>' +
        '<div class="review-stat"><b>' + (totals.Best + totals.Excellent) + '</b><small>Best / Excellent</small></div>' +
        '<div class="review-stat"><b>' + (totals.Good + totals.Inaccuracy) + '</b><small>Good / Inaccuracy</small></div>' +
        '<div class="review-stat"><b>' + (totals.Mistake + totals.Blunder + totals["Missed win"]) + '</b><small>Mistakes / Blunders</small></div>';
      $("reviewSummary").classList.remove("hidden");
    }
    message("reviewStatus", reviewCancelled ? "Review cancelled" : "Finished · depth " + depth);
  } catch (error) {
    message("reviewStatus", error.message || "Stockfish review failed.", true);
  } finally {
    activeStockfishSearch = null;
    stockfishWorker?.terminate();
    stockfishWorker = null;
    stockfishInitPromise = null;
    stockfishInitStage = "idle";
    state.reviewBusy = false;
    $("cancelReview").classList.add("hidden");
    $("reviewGame").classList.remove("hidden");
    renderGameHeader();
  }
}

function cancelStockfishReview() {
  reviewCancelled = true;
  if (activeStockfishSearch && stockfishWorker) stockfishWorker.postMessage("stop");
}

function bindEvents() {
  document.querySelectorAll(".nav-tab").forEach(button => button.addEventListener("click", () => setView(button.dataset.view)));
  $("newLocalGame").onclick = startLocalGame;
  $("emptyNewGame").onclick = startLocalGame;
  $("undoMove").onclick = () => {
    if (state.mode !== "local" || !state.chess.history().length) return;
    state.chess.undo();
    const history = state.chess.history({ verbose: true });
    const last = history.at(-1);
    state.lastMove = last ? { from:last.from, to:last.to } : null;
    clearSelection();
    renderBoard();
  };
  $("resetGame").onclick = () => {
    if (state.mode === "local") startLocalGame();
  };
  $("flipBoard").onclick = () => {
    if (state.mode === "online") return;
    state.flipped = !state.flipped;
    renderBoard();
  };
  $("reviewGame").onclick = reviewCurrentGame;
  $("cancelReview").onclick = cancelStockfishReview;
  $("resignGame").onclick = resignOnlineGame;
  $("leaveGame").onclick = leaveOnlineGame;
  $("createOnlineGame").onclick = createOnlineGame;
  $("refreshLobby").onclick = refreshOnlineLists;
  $("goSignIn").onclick = () => setView("account");
  $("headerAccount").onclick = () => setView("account");
  $("themeToggle").onclick = () => document.body.classList.toggle("light");

  $("signInForm").onsubmit = async event => {
    event.preventDefault();
    message("signInMessage", "Signing in…");
    try {
      await authenticateWithUsername("login", $("signInUsername").value.trim(), $("signInPassword").value);
      message("signInMessage", "Signed in.");
    } catch (error) {
      message("signInMessage", localiseError(error), true);
    }
  };
  $("signUpForm").onsubmit = async event => {
    event.preventDefault();
    const username = $("signUpUsername").value.trim();
    if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
      message("signUpMessage", "Use 3–20 letters, numbers or underscores.", true);
      return;
    }
    message("signUpMessage", "Creating account…");
    try {
      await authenticateWithUsername("signup", username, $("signUpPassword").value);
      message("signUpMessage", "Account created. You're ready to play.");
      $("signUpForm").reset();
    } catch (error) {
      message("signUpMessage", localiseError(error), true);
    }
  };
  $("usernameForm").onsubmit = async event => {
    event.preventDefault();
    message("usernameMessage", "Saving username…");
    try {
      await createProfile($("profileUsernameInput").value);
      message("usernameMessage", "Username saved.");
    } catch (error) {
      message("usernameMessage", localiseError(error), true);
    }
  };
  $("signOut").onclick = async () => {
    await supabase.auth.signOut();
    stopGameSubscription();
    state.mode = null;
    state.game = null;
    hideGame();
    message("signInMessage", "Signed out.");
  };
}

async function init() {
  bindEvents();
  setConnection("Connecting…");
  const { data, error } = await supabase.auth.getSession();
  if (error) {
    setConnection("Offline", false);
    message("signInMessage", error.message, true);
  } else {
    setConnection("Connected", true);
    await handleAuthSession(data.session);
  }
  supabase.auth.onAuthStateChange((_event, session) => {
    queueMicrotask(() => handleAuthSession(session));
  });
  renderBoard();
}
init().catch(error => {
  setConnection("Connection issue", false);
  console.error(error);
  message("signInMessage", error.message, true);
});