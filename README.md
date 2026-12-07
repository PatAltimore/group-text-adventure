# 🏰 Group Text Adventure

**A real-time multiplayer text adventure game built on Cloudflare.**

Gather 1–20 players, explore a shared world, solve puzzles, and collaborate to find the ultimate treasure. Using voice commands (or text), navigate dungeons, manage inventory, and communicate with teammates in real time via WebSocket.

🎮 **[Play the Live Demo](https://group-text-adventure.snoopy-the-author-push.workers.dev)** — Try it now!

---

## Features

- **1–20 Multiplayer** — Host and join games via URL or QR code; use Web Share API or clipboard to invite
- **Multiple Worlds** — Choose from 16 pre-built adventures spanning fantasy, sci-fi, horror, mystery, and more — or create your own
- **Customizable Lobby Settings** — Host can adjust Respawn Timer (15–60s), Hazard Hints (Show/Hide), Say Scope (Room Only/Global), and Puzzle Hints (Enabled/Disabled)
- **Real-Time Sync** — All actions broadcast instantly over WebSockets
- **Hazard & Health System** — Players have 3 hearts. Hazardous items and rooms deal deterministic damage unless you carry the right protective item; some hazards are instantly lethal. Healing items restore health. Hazard hints can be shown or hidden via lobby settings; defeated players respawn after timer expires
- **Ghost System** — Dead or disconnected players become ghosts; items drop to room floor immediately; others can pick them up with the "get" command
- **Auto-Reconnection** — Refresh your browser and rejoin seamlessly with your progress
- **Puzzle Rooms** — 🧩 Emoji prefix marks puzzle rooms; optional hints show required items
- **Goal System** — Puzzles marked as goals trigger ASCII art celebrations when solved and broadcast to all players. When all goals are completed, a victory screen celebrates the entire group's success. Goal progress is displayed in the room view.
- **Map Command** — Navigate with an ASCII map showing visited rooms up to 2 rooms away. Current room marked with [*], unvisited rooms shown as [?].
- **Displaced Items** — Items not in their original room display distinctly as "dropped items"
- **Explore & Interact** — Navigate rooms, examine items, collect treasures
- **Collaborative Puzzles** — Solve challenges that require teamwork and item trading
- **Inventory & Items** — Pick up, drop, use, and give items to other players
- **Direct Communication** — Say messages to players in the same room (or globally, per lobby settings)
- **Room Awareness** — See who's nearby and what's in each room
- **Share Link & QR Code** — Share button copies the join URL instantly. QR Code button displays a scannable QR code for easy mobile joining. QR code always visible on host screen.
- **Host New Game Button** — Easily start a fresh game from the game header without navigating away.
- **Improved Help Command** — Help text now features clear sections and enhanced readability for easier command discovery.
- **World Editor** — Create and edit custom worlds visually with the built-in editor. Visit `<game-url>/editor.html` (for example, https://group-text-adventure.snoopy-the-author-push.workers.dev/editor.html) to design your own worlds interactively.

---

## How to Play

### Supported Commands

| Command | Syntax | Example |
|---------|--------|---------|
| **Go** | `go <direction>` or shortcut `<n/s/e/w>` | `go north` or `n` |
| **Look** | `look`,  `look <item>`, or `l` | `look` or `look torch` |
| **Examine** | `examine <item>` | `examine torch` |
| **Get** | `get <item>` or `get items` - Get all items including hazardous items. | `get torch` or `get items` or `g` |
| **Drop** | `drop <item>` | `drop torch` |
| **Inventory** | `inventory` or `i` | `i` |
| **Use** | `use <item>` (also heals with healing items) | `use key` |
| **Health** | `health`, `hp`, or `status` | `hp` |
| **Give** | `give <item> to <player>` | `give key to Alice` |
| **Say** | `say <message>` | `say Help me with the puzzle!` |
| **Map** | `map` | `map`  or `m` |
| **Help** | `help` | `help` or `h` |

### Partial Name Matching

All item commands support **partial/fuzzy name matching**, so you don't need to type the full item name:
- ✅ `look book` matches "red book" or "old book"
- ✅ `get torch` matches "wooden torch" or "silver torch"
- ✅ `examine statue` matches "golden statue"
- ✅ `drop key` matches "brass key"
- ✅ `use lock` matches "silver lock" or "iron lock"
- ✅ `give ring to Alice` matches "golden ring"

**Disambiguation:** If multiple items match (e.g., "old book" and "red book" both match "book"), the game will ask you to be more specific. Simply add another word to distinguish them.

### Quick Start

1. **Host a Game** — Enter your name and select a world
2. **Configure Lobby** — Adjust Respawn Timer, Hazard Hints, Say Scope, and Puzzle Hints (optional)
3. **Create Game** — Click "Host New Game"
4. **Share the Link** — Click the Share button to invite friends via Web Share API or clipboard
5. **Start When Ready** — Once everyone joins, click "Start Game"
6. **Explore Together** — Use commands to move, interact, solve puzzles, and avoid hazards
7. **Collaborate** — Trade items, solve challenges, reach the treasure; dead players respawn after the timer

---

## Architecture

One Cloudflare Worker serves the whole game:

```
┌──────────────────┐
│   Web Browser    │
│  (Vanilla JS)    │
└────────┬─────────┘
         │ HTTPS + WebSocket
         ▼
┌──────────────────────────┐       ┌──────────────────────────┐
│   Cloudflare Worker      │─────> │  Durable Object per game │
│   (static files, API)    │       │  (game logic and state)  │
└──────────────────────────┘       └──────────────────────────┘
```

**Data Flow:**

1. The player opens the site; the Worker serves the files in `client/`
2. The client opens a WebSocket to `/api/ws?gameId=…`
3. The Worker routes the socket to the Durable Object for that game ID
4. The Durable Object runs each command, saves the game and broadcasts the results
5. A game with no connections is deleted after 30 days without activity

**Endpoints:**

- `/api/ws` — Game WebSocket
- `/api/worlds` — List available world definitions
- `/api/worlds/<id>` — A full world definition (used by the world editor presets)
- `/api/health` — Service health check

---

## The Worlds

Choose from sixteen pre-built adventures, each with unique themes, puzzles, and challenges:

### 🏰 The Forgotten Castle
- **Theme:** Medieval fantasy castle exploration
- **Highlights:** 9 items, 4 puzzles, hidden throne room, secret garden
- **File:** `default-world.json`

### 🕰️ The Clockmaker's Mansion
- **Theme:** Victorian steampunk escape room
- **Highlights:** Time-based puzzles, intricate mechanisms, seven hidden keys
- **File:** `escape-room.json`

### 🚀 The Derelict Station
- **Theme:** Sci-fi space station survival
- **Highlights:** Technical challenges, alien artifacts, zero-gravity navigation
- **File:** `space-adventure.json`

### 🌿 The Temple of the Jaguar God
- **Theme:** Lost Mayan jungle temple expedition
- **Highlights:** Ancient traps, jungle survival, hidden treasure vaults
- **File:** `jungle-adventure.json`

### 🔺 The Lost Pyramid
- **Theme:** Ancient Egyptian expedition and treasure hunt
- **Highlights:** Hieroglyphic puzzles, hidden chambers, ancient traps
- **File:** `egyptian-pyramid.json`

### 🔴 Mars: The Buried City
- **Theme:** Mars exploration discovering an ancient civilization
- **Highlights:** Alien technology, underground ruins, terraforming mysteries
- **File:** `mars-adventure.json`

### 🏴‍☠️ Dead Man's Fortune
- **Theme:** Pirate treasure hunt on a skull-shaped island
- **Highlights:** Sea caves, booby traps, legendary pirate gold
- **File:** `pirate-treasure.json`

### 🕵️ Shadows Over Blackwater
- **Theme:** Noir-style murder mystery investigation
- **Highlights:** Crime scene evidence, suspect interrogation, plot twists
- **File:** `true-crime.json`

### 👻 The Mystery House
- **Theme:** Spooky haunted mansion mystery
- **Highlights:** Supernatural encounters, hidden secrets, eerie atmosphere
- **File:** `mystery-house.json`

### 👽 Paranormal Mysteries
- **Theme:** Cryptids, aliens, UFOs, and unexplained phenomena
- **Highlights:** Bermuda Triangle, Stonehenge, extraterrestrial encounters
- **File:** `paranormal-mysteries.json`

### ⚙️ The Forgotten Mechanica
- **Theme:** Myst-inspired mechanical puzzle world
- **Highlights:** Ancient machines, environmental puzzles, mysterious contraptions
- **File:** `myst-island.json`

### 👻 Alcatraz: The Zozo Investigation
- **Theme:** Ghost hunting at haunted Alcatraz prison
- **Highlights:** Paranormal equipment, spirit communication, confronting the entity Zozo
- **File:** `alcatraz-ghosts.json`

### 🌙 Hollow Moon
- **Theme:** Lunar mining colony mystery — is the moon an alien space station?
- **Highlights:** Hard sci-fi, ancient alien structures, hollow interior discovery
- **File:** `hollow-moon.json`

### 💠 The Grid
- **Theme:** Tron-inspired digital world — a hacker sucked into ENCOM's mainframe
- **Highlights:** Light cycle arena, identity disc combat, MCP exploits, I/O port escape
- **File:** `tron-grid.json`

### 🚢 HMHS Britannic
- **Theme:** Nonary Game aboard a sinking ocean liner
- **Highlights:** Numbered door puzzles, digital root mechanics, rising water, escape under pressure
- **File:** `nonary-game.json`

### ⏳ The Microsoft Time Trap
- **Theme:** Escape a time loop through the eras of Microsoft history
- **Highlights:** Era artifacts, temporal anomaly, retro tech
- **File:** `microsoft-escape-room.json`

### World Format

Worlds are defined as JSON files in `world/` with the following structure:

```json
{
  "name": "World Name",
  "description": "World description",
  "startRoom": "entrance",
  "rooms": {
    "roomId": {
      "name": "Room Name",
      "description": "Long description",
      "exits": { "north": "targetRoom", "south": "otherRoom" },
      "items": ["itemId1", "itemId2"],
      "hazards": [
        {
          "description": "Hint text for the hazard",
          "probability": 0,
          "deathText": "Shown if the damage kills the player",
          "damage": 1,
          "counteredBy": "itemId",
          "counterText": "Shown when the player is protected",
          "damageText": "Shown when the player is hurt"
        }
      ]
    }
  },
  "items": {
    "itemId": {
      "name": "Item Name",
      "description": "Item description",
      "pickupText": "Message when picked up",
      "portable": true,
      "hazardItem": false,
      "damage": 2,
      "counteredBy": "otherItemId",
      "counterText": "Shown when the player is protected",
      "damageText": "Shown when the player is hurt but survives",
      "deathText": "Shown when the hazard kills the player",
      "heal": 1,
      "useText": "Shown when a healing item is used"
    }
  },
  "puzzles": {
    "puzzleId": {
      "room": "roomId",
      "requiredItem": "itemId",
      "solvedText": "Success message",
      "action": {
        "type": "openExit",
        "direction": "north",
        "targetRoom": "newRoom"
      }
    }
  }
}
```

**Hazards and health.** Every player has 3 hearts. A hazard item (`hazardItem: true`) is resolved when someone takes it: if they carry any item listed in `counteredBy` (an item id or a list), they pick it up safely; otherwise they take `damage` hearts and the item stays put. A hazard item with no `damage` is instantly lethal. Room hazards with a `damage` field work the same way each time a player enters the room (hazards without `damage` are just flavor text). Reaching 0 hearts kills the player. Items with `heal` restore that many hearts when used and are consumed. Everything is deterministic — no dice.

**You can create new worlds** by editing the JSON structure — no code changes needed. Place your world file in `world/` and deploy; the build bundles every world into the Worker.

---

## Local Development

### Prerequisites

- **Node.js** 22+

### Run the Game

```bash
npm install
npm run dev
```

Then open `http://localhost:8787`. This runs the Worker, Durable Objects and client locally. No Cloudflare account is needed.

### Tests

```bash
npm test
```

Jest unit tests are in `tests/`. With `npm run dev` running, a two-player smoke test checks the server over real WebSockets:

```bash
npm run e2e
```

To run it against a deployed site, set `BASE` to the host name.

---

## Deploy to Cloudflare

The game runs on the Cloudflare Workers free plan. Over the free daily limits, requests fail until the limits reset.

### Manual Deploy

```bash
npx wrangler login
npm run deploy
```

Wrangler prints the game URL. The Worker name and settings are in `wrangler.jsonc`.

### Automatic Deploy

[`.github/workflows/cloudflare.yml`](.github/workflows/cloudflare.yml) tests pull requests to `main`, and tests and deploys pushes to `main`. It needs two repository secrets:

- `CLOUDFLARE_API_TOKEN` — an API token that can edit Workers
- `CLOUDFLARE_ACCOUNT_ID` — shown by `npx wrangler whoami`

If you deploy your own copy, change the `BASE` host name in the workflow.

---

## Project Structure

```
group-text-adventure/
├── client/                 # Frontend (vanilla HTML/CSS/JS), including the world editor
├── worker/                 # Cloudflare Worker backend
│   ├── index.js            # Routes: WebSocket, world list, health
│   ├── game-room.js        # Durable Object: sockets, storage, cleanup
│   ├── room.js             # Game session logic
│   ├── game-engine.js      # Core game logic (pure functions)
│   └── command-parser.js   # Command parsing
├── world/                  # World definitions (16 worlds) and validator
├── scripts/                # World bundling and smoke test
├── tests/                  # Test suite (Jest)
├── .github/                # GitHub workflows
├── .squad/                 # AI team configuration
├── wrangler.jsonc          # Cloudflare configuration
├── package.json            # Scripts and dev dependencies
├── LICENSE                 # MIT License
└── README.md               # This file
```

---

## Tech Stack

- **Frontend:** Vanilla JavaScript, HTML5, CSS3 (no frameworks)
- **Backend:** Cloudflare Workers
- **Real-Time:** WebSockets with Durable Object hibernation
- **Persistence:** SQLite-backed Durable Object storage
- **Hosting:** Workers Static Assets
- **Testing:** Jest (ESM-compatible)
- **Game Logic:** Pure, side-effect-free functions for easy testing and portability

---

## License

MIT License © 2026 Pat Altimore. See [LICENSE](LICENSE) for details.

---

## Contributing

Found a bug or have a feature idea? Open an issue or submit a pull request!

---

**Ready to play?** Start with `npm test` to verify everything works, then `npm run dev` to host your first game. 🏰
