<div align="center">
  <img src="ressources/icon.png" alt="AI Chess Assistant" width="120" />
  <h1>AI Chess Assistant (v4.0.0)</h1>
  <p><strong>Chrome Extension for Real-Time Chess Analysis on Chess.com & Lichess.org</strong></p>

  <p>
    <a href="#chrome-extension-installation-guide">Chrome Installation</a> •
    <a href="#features">Features</a> •
    <a href="#play-modes--panel-controls">Play Modes</a> •
    <a href="#architecture">Architecture</a> •
    <a href="#development--testing">Development</a>
  </p>

  <p>
    <a href="https://github.com/HamzaKhan-Cyber/Ai-Chess-Assistant/releases/download/v4.0.0/AI-Chess-Assistant-v4.0.0.zip">
      <img src="https://img.shields.io/badge/Download_Extension_ZIP-v4.0.0-brightgreen?style=for-the-badge&logo=googlechrome" alt="Download Extension ZIP" />
    </a>
    <a href="https://github.com/HamzaKhan-Cyber/Ai-Chess-Assistant/stargazers">
      <img src="https://img.shields.io/github/stars/HamzaKhan-Cyber/Ai-Chess-Assistant?style=for-the-badge&logo=github&color=yellow" alt="GitHub Stars" />
    </a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/TypeScript-5.4-blue?logo=typescript" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Vite-5.2-purple?logo=vite" alt="Vite" />
    <img src="https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-green?logo=googlechrome" alt="Chrome Extension" />
    <img src="https://img.shields.io/badge/Platforms-Chess.com%20%7C%20Lichess.org-orange" alt="Supported Platforms" />
  </p>

  <p><strong>⭐ If you like this project, please give it a Star on GitHub!</strong></p>
</div>

---

> [!WARNING]
> ### ⚠️ Important Warning — Account Ban Risk & Fair Play
> - **Supported Platforms (2 Platforms):** This extension supports **[Chess.com](https://www.chess.com)** and **[Lichess.org](https://lichess.org)**.
> - **Do Not Use in Every Match:** If you use this assistant all the time or in every match and your accuracy consistently reaches **98%–99%**, your account can be **banned**.
> - **For Practice Only:** Do not use this extension in every live match. It is intended **only for practice, bot games, and learning**.

---

<div align="center">
  <img src="ressources/ChessCheatAssistant.gif" width="700" alt="AI Chess Assistant Demo" />
</div>

---

## Overview

**AI Chess Assistant** is a Manifest V3 Chrome Extension that integrates the **Stockfish WASM chess engine** directly into **Chess.com** and **Lichess.org** for real-time board analysis, move evaluation, tactical threat detection, and visual move guidance.

---

## Chrome Extension Installation Guide

### Option 1 — Quick Install (Pre-Built `.zip` — No Node.js Needed)

1. **[Click here to download `AI-Chess-Assistant-v4.0.0.zip`](https://github.com/HamzaKhan-Cyber/Ai-Chess-Assistant/releases/download/v4.0.0/AI-Chess-Assistant-v4.0.0.zip)** from the [Releases page](https://github.com/HamzaKhan-Cyber/Ai-Chess-Assistant/releases).
2. **Extract (Unzip)** the downloaded file to a folder on your computer.
3. Open Google Chrome and go to:
   ```text
   chrome://extensions/
   ```
4. Turn **ON** the **Developer mode** toggle in the **top-right corner**.
5. Click **Load unpacked** (top-left corner) and select the extracted folder (the folder containing `manifest.json`).
6. Open [Chess.com](https://www.chess.com) or [Lichess.org](https://lichess.org) and start playing!

---

### Option 2 — Build from Source (For Developers)

#### Prerequisites
- **Node.js 18+** installed on your computer
- **Google Chrome** (or any Chromium-based browser such as Brave / Edge)

#### Step 1 — Clone & Build the Extension

Open a terminal (PowerShell / Command Prompt / Bash) and run:

```bash
# 1. Clone the repository
git clone https://github.com/HamzaKhan-Cyber/Ai-Chess-Assistant.git
cd Ai-Chess-Assistant

# 2. Install dependencies
npm install

# 3. Build the production extension into the dist/ folder
npm run build
```

After running `npm run build`, a **`dist/`** folder will be generated inside the project directory containing `manifest.json` and the compiled extension files.

#### Step 2 — Load the Extension in Google Chrome

1. Open Google Chrome and type the following in the address bar:
   ```text
   chrome://extensions/
   ```
2. Look at the **top-right corner** of the page and turn **ON** the **Developer mode** toggle switch.
3. Click the **Load unpacked** button (top-left corner).
4. In the folder picker dialog, open the `Ai-Chess-Assistant` project folder and select the **`dist`** folder (`Ai-Chess-Assistant/dist`), then click **Select Folder**.
5. **AI Chess Assistant** will now appear in your Chrome Extensions list and is ready to use!

> **Tip (Updating / Reloading):** Whenever you pull new changes or edit the code, run `npm run build` again and click the **Reload (`↻`)** icon on the AI Chess Assistant card at `chrome://extensions/`.

---

### Step 3 — How to Use on Chess.com or Lichess.org

1. Open [https://www.chess.com](https://www.chess.com) or [https://lichess.org](https://lichess.org) and start any game (vs Bot or Online).
2. The draggable **Chess Assistant** panel will appear in the top-right corner of the page.
3. Click **Start** on the panel.
4. Select your piece color (**♔ White** or **♚ Black**) — or let the assistant auto-detect board orientation.
5. The engine will immediately begin analyzing positions, showing the best move via **board highlights**, **SVG arrows**, and the **evaluation bar**.

---

## Features

- **Dual-Platform Support (`Chess.com` & `Lichess.org`)**: Automatically detects the active board (`wc-chess-board`, `.chessboard`, or `cg-board`), piece coordinates, board flips, and game-over states.
- **Sandboxed Stockfish WASM Engine**: Runs Stockfish WebAssembly inside an isolated offscreen/iframe host (`public/engine/host.html`) with MultiPV support so it works seamlessly even on sites with strict Content Security Policies (CSP).
- **Visual SVG Arrows & Square Highlights**: Draws responsive SVG arrows (including L-shaped Knight jump paths) and color-coded source/destination square highlights directly on the board.
- **Pawn Promotion Support**: Full 5-character UCI promotion handling (`e7e8q`, `a7a8n`, `b2b1r`, `c2c1b`) in both visual suggestions and Auto-Play on Chess.com and Lichess.
- **Opening Book & Tactical Threat Radar**: Identifies ECO openings in real time and scans the board for hanging pieces, checks, and opponent tactical threats.
- **Smart Clock & Time-Trouble Management**: Scrapes player clocks from the DOM and automatically caps search depth and response delay during blitz/bullet time scrambles (`< 30s` and `< 10s`).

<div align="center">
  <img src="ressources/real-time-suggestion.png" alt="Real-Time Analysis" width="400" />
  <img src="ressources/full-board.png" alt="Board Analysis" width="400" />
</div>

---

## Play Modes & Panel Controls

<div align="center">
  <img src="ressources/panel-modes.png" alt="Chess Assistant Panel & Modes" width="280" />
</div>

### Control Buttons

| Button / Mode | Description |
|---------------|-------------|
| **Auto** | Automatically plays the suggested move on the board (supports Chess.com and Lichess, including pawn promotion). |
| **⚔️ Attack** | MultiPV attacking play style that prioritizes active threats, checks, captures, and direct pressure on the opponent's king. |
| **🛡️ Defensive** | MultiPV defensive play style that prioritizes king safety, protecting attacked/hanging pieces, and solid positional structures. |
| **Ghost ON / OFF** | **Default ON at startup.** Stealth mode that hides bright board highlights and arrows, showing subtle minimal dots instead. Press **`Ctrl + Shift + H`** anytime for **Panic Hide** (instantly hides or restores the whole UI). |
| **💎 Brilliant** | Chess.com-calibrated Brilliant (`!!`) Mode (`MultiPV 3`, `Depth 16`, `<= 900ms` hard cap): plays Stockfish `#1` best move instantly with zero eval bleed on normal turns, and uses full Legal X-ray Static Exchange Evaluation (`SEE`) + Win-Probability (`Expected Points`) verification to identify and play genuine `!!` sacrifices. |
| **🎯 Elo (800–3000)** | Authentic human-like Elo rating mode (`1000`, `1500`, `2000`, `2500`, `MAX`) combining native Stockfish `Skill Level (0–20)` + MultiPV probabilistic selection and natural thinking pacing to lower ban risk. |
| **Arrow ON / OFF** | **Default OFF.** Toggles the visual SVG move arrow overlay on the chess board (turning Arrow ON automatically turns Ghost OFF). |
| **Switch** | Switches analysis perspective between White (`♔`) and Black (`♚`). |

### Live Panel Indicators

- **Evaluation Bar (`+1.6`)**: Real-time centipawn advantage bar at the top of the panel.
- **Clock & Pacing Badge (`⏱️ 7:52 | Blitz Pacing`)**: Tracks your game clock and automatically adjusts search depth and move speed during blitz or low-time scrambles.
- **Suggested Move Status (`Suggested Move: c8e6`)**: Displays the current best move or active engine search status.
- **Threat Radar (`🛡️ Position Solid · No immediate threats`)**: Alerts you in real time if any of your pieces are hanging or under immediate tactical threat.
- **Move History List**: Shows recent analyzed moves with their evaluation score and colored rating badge (`EQUAL`, `GOOD`, `EXCELLENT`, `POOR`).

---

## Architecture

```text
Ai-Chess-Assistant/
├── public/
│   └── engine/
│       ├── host.html               # Sandboxed iframe host for Stockfish WASM
│       ├── host.js                 # UCI queue, MultiPV parser & worker bridge
│       ├── stockfish.js            # Stockfish WebWorker loader
│       └── stockfish.wasm          # Stockfish WebAssembly binary
├── src/
│   ├── background/
│   │   └── index.ts                # Manifest V3 service worker (CDP trusted clicks for Lichess)
│   ├── components/
│   │   ├── arrows.component.ts     # Responsive SVG move arrows & Knight paths
│   │   ├── highlights.component.ts # Square highlights & Ghost Mode stealth indicators
│   │   └── panel.component.ts      # Shadow DOM draggable control panel
│   ├── content/
│   │   ├── assistant.ts            # Main orchestrator class
│   │   └── index.ts                # Content script bootstrap & lifecycle cleanup
│   ├── core/
│   │   ├── analysis.manager.ts     # Move history & evaluation tracking
│   │   ├── autoplay.manager.ts     # Automated move & promotion execution (Chess.com & Lichess)
│   │   ├── brilliant-detector.ts   # Brilliant (!!) & Great (!) move classifier
│   │   ├── opening-book.ts         # ECO opening recognition
│   │   ├── play-style.ts           # Attack & Defensive MultiPV candidate selector
│   │   ├── skill-level.ts          # Dynamic Elo configuration & human pacing
│   │   ├── threat-radar.ts         # Hanging piece & tactical threat scanner
│   │   └── time-management.ts      # DOM clock scraper & adaptive depth/delay scaling
│   ├── services/
│   │   ├── board.service.ts        # Chess.com & Lichess DOM parser & FEN generator
│   │   └── engine.service.ts       # Iframe Stockfish communication service
│   ├── types/                      # TypeScript interfaces (FEN, UCI, Engine, UI)
│   └── utils/                      # Chess & DOM simulation utilities
├── tests/                          # 109 automated Node.js unit & integration tests
├── manifest.json                   # Chrome Extension Manifest V3 configuration
├── package.json                    # Scripts and dependencies
├── tsconfig.json                   # Strict TypeScript configuration
└── vite.config.ts                  # Vite + @crxjs/vite-plugin build setup
```

---

## Development & Testing

```bash
# Run the full automated test suite (109 tests)
npm test

# Run TypeScript type checking
npm run type-check

# Run ESLint code quality checks
npm run lint

# Start Vite in watch/development mode
npm run dev

# Build production bundle into dist/
npm run build
```

---

## Disclaimer

This project is developed for **educational and research purposes** to demonstrate WebAssembly chess engine integration, Manifest V3 browser extension architecture, Shadow DOM isolation, and real-time DOM state synchronization. Do not use automated assistance to violate the Fair Play policies of online chess platforms.

## License

MIT License — See [LICENSE](LICENSE) for details.
