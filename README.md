# Houdini Bowling

Very original and not to be confused with my copy cat (not the other way around) "illusion bowling".

A small, quiet puzzle about angles. A ball, a pin, and a few floating blocks seen from a corner.
Turn the world until the way to the pin **looks** connected. Then it is.

16 levels. No timer, no score: just "solved", and how many tries it took.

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
| Turn the world | Drag sideways, or the turn buttons | ← → or A / D |
| Roll / stop | Round play button | Space or Enter |
| Reset | ↻ button | R |
| Show me the solution | Light bulb button | H |
| Levels | Grid button | Esc |

## The rules

The camera always sits at one of four corners and has no perspective, so a far-off block and a near
one can line up perfectly on screen. Whatever you see from the corner you're at is what the ball
believes:

1. **Solid ground** holds the ball. A **real wall** bounces it straight back.
2. **Gaps that look closed are closed.** At the edge of a tile, if the next platform looks attached
   from here, the ball rolls across, however far away it really is, higher or lower.
3. **Blocks that look like walls are walls.** If a block looks as if it stands at the edge in front
   of the ball, the ball bounces off it.
4. **A platform in front picks the ball up.** If a nearer platform covers the ball on screen, the ball
   is on that platform now. This is checked as the ball enters a tile, halfway across it, when it
   lands, and every time the world stops turning, even before the ball has started rolling.
5. If nothing looks connected, the ball **drops** onto whatever is straight below, or falls off.
6. Illusions only work while the ball is on the ground, not while it falls.
7. **Time stops while the world turns**, so you can turn mid-roll as often as you like.
8. Reach the pin to solve the level.

## How close is this to Illusion Bowling?

I tried to match how Illusion Bowling *plays*, but I haven't played it. Everything here is
reconstructed from public descriptions: the
[App Store listing](https://apps.apple.com/app/id6744579956) and user reviews (summarised, for
example, by [marlvel](https://marlvel.ai/apps/illusion-bowling)). These describe bridges across
gaps, fake walls, sideways shifts onto other platforms, drops, illusions that only work on the ground,
and a single pin.

The exact details are my best guess: when the ball checks what it sees, the controls, the speed, what
happens at a bounce. Some of the original's mechanics are probably missing or work differently. The
levels, names, visual style, sound and code are all original to this project, and it isn't affiliated
with Illusion Bowling or its developer.

## How it's made

- `src/logic.js` holds the rules, with no rendering. Visibility is exact: on screen, the four corner
  views tile into triangles, and a painter's sort works out which block face owns each triangle.
  On top of that it has the edge decision, the pick-up rule and a solver: a search over
  ball position × direction × view for the solution with the fewest quarter turns.
- `src/levels.js` holds the levels, built with a small path toolkit that works out where each block
  has to float so that it lines up from a given corner.
- `src/ball.js` rolls the ball in real time and asks the rules what happens at each checkpoint.
- `src/render.js` draws the scene with three.js and a few tiny shaders. Faces are flat and exact, so
  illusions are seamless.
- `src/audio.js` makes every sound with WebAudio. There are no image or audio files.
- `src/main.js` runs the game: screens, turning, the "show me" replay and saved progress (in
  `localStorage`).

### Checks

```sh
npm test                                # all three checks below
node tools/test-logic.mjs               # checks visibility, edges and pick-ups against brute-force ray casting
node tools/check-levels.mjs --verbose   # solves every level: it must be solvable and need turning
node tools/simulate.mjs                 # replays solutions and random play through the real ball runner
```

## Credits

- Rendering: [three.js](https://threejs.org) r171, MIT licence (`vendor/THREE-LICENSE.txt`).
- Font: [Manrope](https://fonts.google.com/specimen/Manrope) from Google Fonts, SIL Open Font License.
- Game design, levels, art and sound are original to this project.
