# Houdini Bowling

Very original and not to be confused with my copy cat (not the other way around) "illusion bowling".

A bowling act of impossible angles. The lanes are broken into floating pieces. Turn the stage until
the pieces line up from where you're watching. **If it looks joined, it is joined**, and the ball rolls
straight across. Knock all ten pins down with one ball for a strike.

20 frames in two acts: *Smoke and Mirrors* and *The Escape Artist*.

## Play

Open `index.html` through any static web server. It uses ES modules, so opening the file straight from
disk won't work.

```sh
npm run serve        # or: python3 -m http.server 8000
# then open http://localhost:8000
```

There's nothing to install or build. three.js is vendored in `vendor/`.

| Action | Mouse / touch | Keyboard |
| --- | --- | --- |
| Turn the stage | Drag sideways, or tap the turn buttons | ← → or A / D |
| Throw | **Throw** button | Space or Enter |
| Restart the frame | ↻ button | R |
| Show me the trick | 💡 button | H |
| All frames | ☰ button | Esc |

You can turn the stage while the ball is rolling. Time stops while the stage turns.

## The rules of the trick

The camera always looks at the stage from one of four corners, with no perspective. From a corner, a
ledge further back and lower down can look exactly like the next tile of the lane. When the ball
reaches the edge of a tile:

1. If there is solid lane ahead, it rolls on.
2. If a wall stands in the way, it stops dead.
3. If the next ledge *looks* joined from the current corner, the ball crosses the gap.
4. Otherwise it drops onto whatever is straight below, or falls into the gutter.

Bumpers turn the ball, top hats make it vanish and reappear at their twin, and a frame can spread its
ten pins over several decks.

## How it's made

- `src/logic.js` holds the rules, with no rendering: exact visibility on the isometric triangle lattice
  for each of the four views, the edge decision above, and a solver (Dijkstra over ball state × view)
  that finds the strike needing the fewest quarter-turns.
- `src/levels.js` holds the frames, built with a small path toolkit that works out where each floating
  piece must sit so that it lines up from a chosen corner.
- `src/ball.js` moves the ball, `src/render.js` draws the stage with three.js, `src/textures.js`
  paints every texture on a canvas, and `src/audio.js` synthesizes every sound with WebAudio. There
  are no image or audio files.
- `src/main.js` runs the game: screens, turning, the "show me" demo and saved progress (in
  `localStorage`).

### Checks

```sh
npm test                    # both checks below
node tools/test-logic.mjs   # cross-checks visibility and bridges against brute-force ray casting
node tools/check-levels.mjs --verbose   # solves every frame: it must allow a strike and need turning
node tools/simulate.mjs     # plays every frame's solution through the real ball physics
```

## Credits

- Rendering: [three.js](https://threejs.org) r171, MIT licence (`vendor/THREE-LICENSE.txt`).
- Fonts: [Rye](https://fonts.google.com/specimen/Rye) and
  [Barlow Semi Condensed](https://fonts.google.com/specimen/Barlow+Semi+Condensed) from Google Fonts,
  SIL Open Font License.
- Game design, frames, art and sound are original to this project. It belongs to the same
  forced-perspective family as games like *Monument Valley* and *Illusion Bowling*, but it shares no
  levels, art, names or code with them and isn't affiliated with either.
