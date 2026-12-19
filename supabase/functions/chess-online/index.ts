import { createClient } from "npm:@supabase/supabase-js@2.95.0";
import { Chess } from "npm:chess.js@1.4.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json"
};
const respond = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respond({ error: "POST requests only." }, 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token) return respond({ error: "Sign in to play online." }, 401);

    const url = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!url || !anonKey || !serviceKey) {
      return respond({ error: "The online chess service is not fully configured." }, 503);
    }

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: auth, error: authError } = await userClient.auth.getUser(token);
    if (authError || !auth.user) return respond({ error: "Your session expired. Sign in again." }, 401);
    const user = auth.user;

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const body = await req.json();
    const action = String(body.action || "");

    const { data: profile, error: profileError } = await admin
      .from("chess_profiles").select("user_id").eq("user_id", user.id).maybeSingle();
    if (profileError) throw profileError;
    if (!profile) return respond({ error: "Choose a Chess username in your account before playing online." }, 400);

    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    if (action === "create") {
      const { data: game, error } = await admin.from("chess_games").insert({
        white_player: user.id, status: "waiting", fen: startFen, pgn: ""
      }).select("*").single();
      if (error) throw error;
      return respond({ game });
    }

    if (action === "join") {
      const id = String(body.game_id || "");
      if (!id) return respond({ error: "Missing game ID." }, 400);
      const { data: current, error: readError } = await admin
        .from("chess_games").select("*").eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!current) return respond({ error: "That game no longer exists." }, 404);
      if (current.white_player === user.id || current.black_player === user.id) return respond({ game: current });
      if (current.status !== "waiting" || current.black_player) return respond({ error: "That game has already been joined." }, 409);

      const { data: game, error } = await admin.from("chess_games").update({
        black_player: user.id, status: "in_progress"
      }).eq("id", id).eq("status", "waiting").is("black_player", null)
        .select("*").maybeSingle();
      if (error) throw error;
      if (!game) return respond({ error: "Someone else joined that game first. Refresh the lobby." }, 409);
      return respond({ game });
    }

    if (action === "move") {
      const id = String(body.game_id || "");
      const from = String(body.from || "");
      const to = String(body.to || "");
      const promotion = String(body.promotion || "q").toLowerCase();
      if (!id || !/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to) || !/^[qrbn]$/.test(promotion)) {
        return respond({ error: "Invalid move." }, 400);
      }

      const { data: current, error: readError } = await admin
        .from("chess_games").select("*").eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!current || current.status !== "in_progress" || !current.black_player) {
        return respond({ error: "This game is not accepting moves." }, 409);
      }

      const playerSide = current.white_player === user.id ? "w"
        : current.black_player === user.id ? "b" : null;
      if (!playerSide) return respond({ error: "You are not a player in this game." }, 403);

      const chess = new Chess(current.fen);
      if (chess.turn() !== playerSide) return respond({ error: "It is your opponent's turn." }, 409);

      let move;
      try { move = chess.move({ from, to, promotion }); }
      catch { return respond({ error: "That is not a legal move." }, 400); }
      if (!move) return respond({ error: "That is not a legal move." }, 400);

      const updates: Record<string, unknown> = {
        fen: chess.fen(), pgn: chess.pgn(), last_move_at: new Date().toISOString()
      };
      if (chess.isGameOver()) {
        updates.status = "completed";
        if (chess.isCheckmate()) {
          updates.winner_player = user.id;
          updates.result = playerSide === "w" ? "1-0" : "0-1";
        } else {
          updates.winner_player = null;
          updates.result = "1/2-1/2";
        }
      }

      const { data: game, error } = await admin.from("chess_games").update(updates)
        .eq("id", id).eq("status", "in_progress").eq("fen", current.fen)
        .select("*").maybeSingle();
      if (error) throw error;
      if (!game) return respond({ error: "The board changed before your move was saved. Refresh and try again." }, 409);
      return respond({ game });
    }

    if (action === "resign") {
      const id = String(body.game_id || "");
      const { data: current, error: readError } = await admin
        .from("chess_games").select("*").eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!current || current.status !== "in_progress") return respond({ error: "This game is not in progress." }, 409);

      let winner: string | null = null;
      let result = "";
      if (current.white_player === user.id) { winner = current.black_player; result = "0-1"; }
      else if (current.black_player === user.id) { winner = current.white_player; result = "1-0"; }
      else return respond({ error: "You are not playing in this game." }, 403);

      const { data: game, error } = await admin.from("chess_games").update({
        status: "completed", result, winner_player: winner
      }).eq("id", id).eq("status", "in_progress").eq("fen", current.fen)
        .select("*").maybeSingle();
      if (error) throw error;
      if (!game) return respond({ error: "The game changed before resignation was saved." }, 409);
      return respond({ game });
    }

    if (action === "cancel") {
      const id = String(body.game_id || "");
      const { data: game, error } = await admin.from("chess_games").update({
        status: "cancelled"
      }).eq("id", id).eq("white_player", user.id).eq("status", "waiting")
        .select("*").maybeSingle();
      if (error) throw error;
      if (!game) return respond({ error: "Only the creator can cancel a waiting game." }, 403);
      return respond({ game });
    }

    return respond({ error: "Unknown chess action." }, 400);
  } catch (error) {
    console.error("Chess online error:", error);
    return respond({ error: error instanceof Error ? error.message : "The chess service failed." }, 500);
  }
});
