# Shade Hop

An ice cube is stuck in a sunny little town. Drag the sun across the sky to swing every shadow, and hop
from shade to shade until the cube reaches the cooler. Step into the sun and it melts.

It's a short-session puzzle game for phones and browsers: one board per level, a new town every day
(the same one for everyone), and a result you can copy and share.

Open `index.html` through any local web server (for example `python3 -m http.server` in this folder,
then visit http://localhost:8000). It needs no build step and no internet connection apart from the font.

## How it plays

- **Hop.** Tap a tile in the shade and the cube hops there, along a shady path if there is one. Hops
  don't move the clock. The cooler can always be entered.
- **Move the sun.** Drag the sun along its track (or drag sideways anywhere on the board). Time only
  goes forward, from 6:00 to 18:00. Shadows point away from the sun: long in the morning and evening,
  short at noon.
- **The sun stops for you.** It won't move past the moment the cube's own tile would be lit. The blue
  part of the track shows how long the cube's tile stays shaded; the coral dot is where that ends.
  Hop into fresh shade, then keep going.
- **Plan ahead.** Some shade runs out with no way on. Undo is unlimited.
- **Stars.** Reach the cooler in the par number of hops (the fewest possible) for three stars. Stars
  unlock new cubes.

Controls: tap or click to hop, drag to move the sun, long-press a tile to see when it's shaded. On a
keyboard, use the arrow keys or WASD to hop, hold Space to move the sun, Z to undo, R to restart, H for a
hint and Esc for the menu.

## What's in it

- 6 tutorial levels, each teaching one idea (shade, moving the sun, the stop, midday, umbrellas, dead ends).
- 300 stored campaign levels that climb from easy to expert with easier breathers, then endless generated
  levels (the same level number always gives the same town).
- A daily town: 760 stored days from 6 December 2026, generated after that. Monday is easy and
  Saturday is expert. Streaks are counted, and the result can be copied to share.
- Hints show the next move, including the range of times the sun can be dragged to. Tutorial hints are
  free; otherwise you get 3 a day.
- "Watch the day" replays your solution as a time-lapse.
- Sound effects are made on the spot with WebAudio, so there are no audio files.
- Progress is saved in this browser only (localStorage). The game still works where storage is blocked.

## How it's made

| File | What it does |
| --- | --- |
| `src/sun.js` | The sun's path: where it is at each moment of the day, and the clock. |
| `src/world.js` | A level as geometry. Decides whether a tile is in the shade, and works out when each tile is shaded during the day. |
| `src/solver.js` | Exact solver: the fewest hops, the fewest sun moves, dead ends, and whether the cooler can still be reached. |
| `src/game.js` | One play of a level: hops, sun drags, undo and hints. It draws nothing, so the tests drive it exactly as the screen does. |
| `src/generator.js` | Makes levels from a seed and keeps only ones that fit a difficulty tier. |
| `src/levels.js`, `src/levels-data.js` | The tutorial, the stored campaign and daily towns, and the daily calendar. |
| `src/render.js` | The three.js scene: an orthographic camera and a real shadow map. |
| `src/main.js` | Screens, input, stars, streaks, saving. |
| `src/platform.js` | Empty hooks where a game portal's or app wrapper's SDK goes (ads, gameplay events). |

**What you see is what the rules use.** Buildings, umbrella tops, tree crowns and the cooler cast shadows
in exactly the shapes the rules test. Things the rules ignore (poles, trunks, roof trims, the cube) cast
no shadow.

**Room to aim.** Every level is checked for a solution that still works when each sun drag lands up to
±1.5% of the day (about ±11 minutes) off, so no level needs pixel-perfect dragging.

### Checks

```
npm test            # both checks below
node tools/test-rules.mjs    # rules and solver against brute force
node tools/check-levels.mjs  # every shipped level
npm run levels      # rebuild src/levels-data.js (about 12 minutes)
```

- `test-rules` compares the shade test with ray marching, the shade times with dense sampling, and the
  solver with a brute-force search over a fine time grid. It also covers the dead-end analysis, the
  fewest-sun-moves count and the game controller, on 160 random boards and generated levels of every
  tier. The last run: 13,358,634 checks, 0 failed.
- `check-levels` re-solves all 1,066 shipped levels. It plays each one through the real game controller,
  checks that each generated level still fits its tier, and follows the hints to the cooler with sun
  drags that land anywhere in the hinted range. The last run: 41,231 checks, 0 failed.
- It was also played in Chromium with real taps, drags and keys at 320, 375, 390 and 1280 px wide.

## Making money from it: an honest view

Nothing here guarantees income, and most casual games earn little. The game's job is to give people a
reason to come back. It has the usual hooks: a daily puzzle with streaks and a shareable result, stars
that unlock cubes, and limited hints. Ways to ship it:

1. **Web game portals** such as CrazyGames and Poki host HTML5 games and pay developers a share of ad
   revenue. Each has its own SDK and review. Wire the SDK into `src/platform.js`:
   - `gameplayStart`/`gameplayStop` around play
   - `levelDone` as the natural break for an ad
   - `rewarded` for "watch an ad for a hint"
2. **App stores.** Wrap the same files as an iOS/Android app (for example with Capacitor), add rewarded
   ads (for example AdMob) and an in-app purchase such as "no ads + unlimited hints". This needs
   developer accounts and store reviews.
3. **Test the hook before spending money.** The shadows swinging as the sun moves is the visual hook.
   Post 15–30 second screen recordings and see if people react. Then add analytics and watch day-1 and
   day-7 retention before scaling anything.

Before committing to the name, search the app stores and trademark databases for "Shade Hop". A quick
web search found no game by exactly that name, but that is not a legal check.

## Credits

- [three.js](https://threejs.org) r171, MIT licence (`vendor/THREE-LICENSE.txt`).
- [Fredoka](https://fonts.google.com/specimen/Fredoka) font, SIL Open Font License, loaded from Google Fonts.
- Everything else (game design, levels, code, art and sounds) was made for this project. It is not
  affiliated with any other game or company.
