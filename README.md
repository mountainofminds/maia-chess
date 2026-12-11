# Maia Chess

A web app for playing chess against Maia-3 (5M), a human-like chess AI. Everything runs on the phone: the model runs locally with ONNX Runtime Web, chess.js handles the rules and chessground draws the board.

## Put it on your iPhone

1. Host the folder over **HTTPS**. Easiest is GitHub Pages: make a repo, upload these files, then go to Settings → Pages → Deploy from branch `main` / root.
2. Open the page in Safari on the iPhone.
3. Tap Share → **Add to Home Screen**.
4. On first launch the app downloads the model (about 23 MB) once. After that it also works offline.

Optional: put `maia3_5m.onnx` (from https://huggingface.co/cemoss17/maia3-onnx) in the same folder. The app then loads the model from your own host instead of Hugging Face.

## Testing on a computer

```
python3 -m http.server 8000
```

Then open http://localhost:8000. Offline mode only works on localhost or HTTPS. Over a plain-HTTP LAN address the game still runs, just without offline support.

## Features

- Maia's rating (500–2500) and your own rating. Maia-3 adjusts its play to both. Below 1000, the bot plays as Maia 1000 with flatter move choice and occasional random moves. 500 is the weakest setting.
- Tap any move in the move list to go back to the position right after it. The list scrolls on its own and the board stays in place.
- Style: "Human-like" samples from Maia's move distribution (temperature 1, top-p 0.95). "Most likely move" always plays the move Maia rates highest.
- Undo, flip board, promotion picker or auto-queen, Copy PGN.
- An outlook bar showing your predicted score, based on how humans at these ratings play.
- The game in progress and the settings are saved on the device.

## Files

- `index.html`: markup and import map (pinned library versions)
- `app.js`: game logic and Maia integration
- `style.css`: styles
- `sw.js`: offline cache
- `manifest.webmanifest`: home-screen app settings

## Licenses

maia3-js is MIT. The Maia-3 weights are AGPL-3.0 and chessground is GPL-3.0. Both are fine for private use. If you ever publish the app, release its source under a compatible license.
