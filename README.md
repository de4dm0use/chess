# Chess

A lightweight browser chess app published with GitHub Pages. Play on one device or sign in to find an online opponent.

## Features

- Legal chess rules powered by `chess.js` (including castling, en passant, promotion, checkmate and draws).
- Local two-player games, undo, restart and board flip.
- Email/password accounts with a public chess username.
- Live public lobby: create a game as White or join an open game as Black.
- Live board updates through Supabase Realtime.
- Online moves are checked by the server before they are saved.
- Responsive dark/light interface. No application build step.

## Live site

After enabling GitHub Pages, the site will be:

https://de4dm0use.github.io/chess/

## Publish with GitHub Pages

1. Open **Settings → Pages** in this repository.
2. Under **Build and deployment**, set the source to **GitHub Actions**, then save. GitHub requires this one-time setup by a repository owner.
3. Re-run the `Deploy Chess to GitHub Pages` workflow from the **Actions** tab, or push another commit to `main`.
4. In Supabase Auth URL Configuration, add `https://de4dm0use.github.io/chess/` to **Redirect URLs**. Keep the existing global Site URL unchanged because this Supabase project is also used by Darts Fantasy. Chess signup explicitly redirects confirmation links back to the Chess page.
5. Open the Pages URL after the deployment workflow succeeds.

You can run it locally with a static HTTP server:

```bash
python -m http.server 8000
```

Then open http://localhost:8000.

## Supabase backend

The frontend uses the project's public publishable key. That key is designed to be visible in browser code. The app does **not** contain a service-role or secret key.

The backend uses two app-specific tables:

- `chess_profiles` — usernames linked to Supabase Auth users.
- `chess_games` — lobby state, FEN, PGN and match results.

Both tables have Row Level Security enabled. Clients can read the public lobby and player usernames, but cannot directly write online game state. Game creation, joining, moves, resignation and cancellation are handled by the `chess-online` Edge Function. The function authenticates the user's session and validates every move with `chess.js` before committing it.

The deployed project is in the EU West region. The migration and Edge Function source are also kept in this repository:

- `supabase/migrations/20261219174302_chess_accounts_and_online_games.sql`
- `supabase/functions/chess-online/index.ts`

The Edge Function uses Supabase's server-side `SUPABASE_SERVICE_ROLE_KEY` environment variable. Never copy that key into `app.js`, HTML, CSS or any public GitHub file.

## Account setup

Supabase Auth email/password sign-up is used. If email confirmation is enabled in the Supabase project, new users must click the confirmation email before signing in. The app stores the chosen username locally while the user confirms their email, then creates the profile on their first sign-in in that browser.

Add the GitHub Pages URL and any local development URL (for example `http://localhost:8000/`) to Supabase Auth **Redirect URLs**. Do not change the shared project's global Site URL just for Chess.

## Privacy and limitations

- User email addresses are managed by Supabase Auth and are not shown in the public lobby.
- Player usernames and open games are public to signed-in users.
- Online games have no clocks yet.
- Clearing browser storage signs the player out locally; their account and completed games remain in Supabase.
- This project is independent and is not affiliated with Chess.com or Lichess.

## Dependencies

- [chess.js](https://github.com/jhlywa/chess.js) — legal chess rules.
- [Supabase JavaScript client](https://github.com/supabase/supabase-js) — authentication, database access and realtime updates.


## Username-only accounts and game review

Players create accounts and sign in with a username and password. The chess Edge Function maps usernames to Supabase Auth users; passwords are still handled by Supabase Auth and are not stored in the chess profile table. New account Auth emails use internal-only .invalid addresses and are never shown in the interface. Login attempts and signups are rate-limited.

The Stockfish review runs in the browser using the Stockfish 19 lite single-threaded WebAssembly build. It analyses the game's PGN locally; the game is not sent to an external analysis API. The engine is GPL-3.0 licensed.
