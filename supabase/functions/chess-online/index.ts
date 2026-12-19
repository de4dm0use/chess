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

const usernamePattern = /^[A-Za-z0-9_]{3,20}$/;
const escapeIlike = (value: string) => value.replaceAll("_", "\\_");

async function hashBucket(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function allowAuthAttempt(admin: any, req: Request, action: "signup" | "login", username: string) {
  const ip = req.headers.get("cf-connecting-ip")
    || req.headers.get("x-real-ip")
    || req.headers.get("x-forwarded-for")?.split(",")[0].trim()
    || "unknown";
  const ipLimit = action === "signup" ? 5 : 60;
  const windowSeconds = action === "signup" ? 3600 : 900;
  const ipResult = await admin.rpc("chess_take_auth_rate_limit", {
    p_bucket_hash: await hashBucket(action + "|ip|" + ip),
    p_action: action,
    p_max_attempts: ipLimit,
    p_window_seconds: windowSeconds
  });
  if (ipResult.error) throw ipResult.error;
  if (!ipResult.data) return false;

  if (action === "login") {
    const userResult = await admin.rpc("chess_take_auth_rate_limit", {
      p_bucket_hash: await hashBucket("login|username|" + username.toLowerCase()),
      p_action: "login",
      p_max_attempts: 10,
      p_window_seconds: 900
    });
    if (userResult.error) throw userResult.error;
    if (!userResult.data) return false;
  }
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respond({ error: "POST requests only." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!url || !anonKey || !serviceKey) {
      return respond({ error: "The chess service is not fully configured." }, 503);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });

    const body = await req.json();
    const action = String(body.action || "");

    // Username/password-only registration and login. Supabase Auth still hashes
    // and verifies passwords; the synthetic email is never shown to players.
    if (action === "signup" || action === "login") {
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (!usernamePattern.test(username)) {
        return respond({ error: "Use a username with 3–20 letters, numbers or underscores." }, 400);
      }
      if (password.length < 8 || password.length > 72) {
        return respond({ error: "Your password must be between 8 and 72 characters." }, 400);
      }

      const allowed = await allowAuthAttempt(admin, req, action, username);
      if (!allowed) return respond({ error: "Too many attempts. Please try again later." }, 429);

      const { data: profile, error: profileError } = await admin
        .from("chess_profiles")
        .select("user_id,username")
        .ilike("username", escapeIlike(username))
        .maybeSingle();
      if (profileError) throw profileError;

      if (action === "signup") {
        if (profile) return respond({ error: "That username is already taken. Try another one." }, 409);

        const hiddenEmail = crypto.randomUUID().replaceAll("-", "") + "@accounts.chess.invalid";
        const { data: created, error: createError } = await admin.auth.admin.createUser({
          email: hiddenEmail,
          password,
          email_confirm: true,
          user_metadata: { chess_username: username }
        });
        if (createError || !created.user) {
          console.error("Chess account creation failed:", createError?.message || "No user returned");
          return respond({ error: "Could not create this account. Check the password and try again." }, 400);
        }

        const { error: insertError } = await admin.from("chess_profiles").insert({
          user_id: created.user.id,
          username
        });
        if (insertError) {
          await admin.auth.admin.deleteUser(created.user.id);
          if (insertError.code === "23505") {
            return respond({ error: "That username is already taken. Try another one." }, 409);
          }
          throw insertError;
        }

        const { data: signedUp, error: signInError } = await authClient.auth.signInWithPassword({
          email: hiddenEmail,
          password
        });
        if (signInError || !signedUp.session || !signedUp.user) {
          console.error("New Chess account could not start a session:", signInError?.message || "No session returned");
          return respond({ error: "Account created, but sign-in failed. Please sign in with your username and password." }, 500);
        }
        return respond({ session: signedUp.session, user: signedUp.user });
      }

      if (!profile) return respond({ error: "Incorrect username or password." }, 401);
      const { data: authUser, error: userError } = await admin.auth.admin.getUserById(profile.user_id);
      if (userError || !authUser.user?.email) {
        return respond({ error: "Incorrect username or password." }, 401);
      }
      const { data: signedIn, error: signInError } = await authClient.auth.signInWithPassword({
        email: authUser.user.email,
        password
      });
      if (signInError || !signedIn.session || !signedIn.user) {
        return respond({ error: "Incorrect username or password." }, 401);
      }
      return respond({ session: signedIn.session, user: signedIn.user });
    }

    // All game operations still require a genuine Supabase user session.
    const authorization = req.headers.get("Authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token) return respond({ error: "Sign in to play online." }, 401);

    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: auth, error: authError } = await userClient.auth.getUser(token);
    if (authError || !auth.user) return respond({ error: "Your session expired. Sign in again." }, 401);
    const user = auth.user;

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

      const now = new Date().toISOString();
      const updates: Record<string, unknown> = {
        fen: chess.fen(), pgn: chess.pgn(), last_move_at: now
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
    console.error("Chess service error:", error);
    return respond({ error: error instanceof Error ? error.message : "The chess service failed." }, 500);
  }
});