// Stockfish 19 lite, single-threaded browser worker.
// This runs the engine on the player's device and keeps game data local.
const STOCKFISH_BASE = "https://cdn.jsdelivr.net/npm/stockfish@19.0.2/";
self.Module = {
  locateFile(path) {
    return new URL(path, STOCKFISH_BASE).href;
  }
};
importScripts(STOCKFISH_BASE + "stockfish-19-lite-single.js");
