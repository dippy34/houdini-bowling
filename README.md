# Houdini Bowling

Very original and not to be confused with my copy cat (not the other way around) "illusion bowling".

A small, quiet puzzle about angles. A ball, a pin, and a few floating blocks seen from a corner.
Turn and tilt the world until the way to the pin **looks** connected. Then it is.

20 levels. No timer, no score: just "solved", and how many tries it took.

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
| Tilt: look from straight above, or back from the corner | Drag up or down, or the ˄ ˅ buttons | ↑ ↓ or W / S |
| Roll / stop | Round play button | Space or Enter |
| Reset | ↻ button | R |
| Show me the solution | Light bulb button | H |
| Levels | Grid button | Esc |

## The rules

The camera has no perspective, so a far-off block and a near one can line up perfectly on screen. It
always comes to rest at one of eight views: one of four corners, or tilted up from that corner to look
straight down. You can drag it anywhere in between, but it settles on the nearest view when you let
go. Whatever you see from the view you're at is what the ball believes:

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
7. **Time stops while the world turns or tilts**, so you can do either mid-roll as often as you like.
8. Reach the pin to solve the level.

### From straight above

Looking straight down, heights disappear: every tile shows only as its top. The same rules apply,
and this is what they come to:

- **Any tile next to the ball looks attached**, however high or low it really is, so the ball rolls
  onto it. If the next spot holds several blocks stacked or floating, the ball goes onto the top one.
- **A platform anywhere above the ball covers it**, so the ball is picked up onto it.
- **Gaps are real gaps.** If there's nothing at all next to the ball, it falls.
- **There are no fake walls up there** (wall faces are seen edge-on), but real walls still bounce.

Some levels can only be solved from above, and some need you to tilt back down at the right moment.

## How close is this to Illusion Bowling?

I tried to match how Illusion Bowling *plays*, but I haven't played it. Everything here is
reconstructed from public descriptions: the
[App Store listing](https://apps.apple.com/app/id6744579956) and user reviews (summarised, for
example, by [marlvel](https://marlvel.ai/apps/illusion-bowling)). These describe bridges across
gaps, fake walls, sideways shifts onto other platforms, drops, illusions that only work on the ground,
and a single pin.

The exact details are my best guess: when the ball checks what it sees, the controls, the speed, what
happens at a bounce. Some of the original's mechanics are probably missing or work differently.

Tilting is the biggest guess. I couldn't find the original's camera controls described anywhere; one
review mentions making the screen "2D", which I read as a view from straight above. Here the tilt
has just two resting points, the corner and straight down. Those are the angles where far-off blocks
line up exactly; at angles in between they only nearly line up, and every rule here is exact. The
levels, names, visual style, sound and code are all original to this project, and it isn't affiliated
with Illusion Bowling or its developer.

## How it's made

- `src/logic.js` holds the rules, with no rendering. Visibility is exact: on screen, the four corner
  views tile into triangles, and a painter's sort works out which block face owns each triangle.
  From straight above, each column simply shows its highest block. On top of that it has the edge
  decision, the pick-up rule and a solver: a search over ball position × direction × view (all
  eight) for the solution with the fewest moves, counting each quarter turn and each tilt as one.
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
node tools/test-logic.mjs               # checks visibility, edges and pick-ups against brute-force ray casting, in all eight views
node tools/check-levels.mjs --verbose   # solves every level: it must be solvable and need turning; levels meant
                                        # for the view from above must need it, and no other level may get shorter with it
node tools/simulate.mjs                 # replays solutions and random play through the real ball runner, and checks that
                                        # every move of every solution leaves a person enough time to make it
```

## Credits

- Rendering: [three.js](https://threejs.org) r171, MIT licence (`vendor/THREE-LICENSE.txt`).
- Font: [Manrope](https://fonts.google.com/specimen/Manrope) from Google Fonts, SIL Open Font License.
- Game design, levels, art and sound are original to this project.
