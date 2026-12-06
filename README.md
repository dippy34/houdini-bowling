# Houdini Bowling

Very original and not to be confused with my copy cat (not the other way around) "illusion bowling".

A small, quiet puzzle about angles: a ball, a pin, and a few floating blocks. Turn and tilt the
world, freely, until the way to the pin **looks** connected. Then it is.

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
| Turn the world, all the way round | Drag sideways, or hold a turn button | Hold ← → or A / D |
| Tilt, anywhere from eye level to straight down | Drag up or down, or hold ˄ ˅ | Hold ↑ ↓ or W / S |
| Roll / stop | Round play button | Space or Enter |
| Reset | ↻ button | R |
| Show me the solution | Light bulb button | H |
| Levels | Grid button | Esc |

The camera stays exactly where you leave it. Nothing snaps, and nothing corrects your aim. The tilt
buttons dim at the two ends of their travel.

## The rules

The camera has no perspective, so a far-off block and a near one can line up on screen. Wherever the
camera comes to rest, what you see is what the ball believes:

1. **Solid ground** holds the ball. A **real wall** bounces it straight back.
2. **Gaps that look closed are closed.** At the edge of a tile, if the next platform looks attached
   from here, the ball rolls across, however far away it really is, higher or lower.
3. **Blocks that look like walls are walls.** If a block looks as if it stands at the edge in front
   of the ball, the ball bounces off it.
4. **A platform in front picks the ball up.** If a nearer platform covers the ball on screen, the ball
   is on that platform now. This is checked as the ball enters a tile, halfway across it, when it
   lands, and every time the camera stops moving, even before the ball has started rolling.
5. If nothing looks connected, the ball **drops** onto whatever is straight below, or falls off.
6. Illusions only work while the ball is on the ground, not while it falls.
7. **Time stops while the camera moves**, so you can turn or tilt mid-roll as often as you like.
8. Reach the pin to solve the level.

Two details decide what counts as "looks":

- **Close enough is lined up.** At most angles nothing lines up perfectly, so two things count as
  lined up when they are within a fifth of a tile of each other on screen. That gives you a few
  degrees of room for each move.
- **Surfaces seen almost edge-on don't count.** A top face only counts when you look down on it by
  more than about 12°, and a side face only counts as a wall when it is turned toward you by a similar
  margin. Without this, at eye level every top would collapse into a line and every gap would look
  closed. Near straight down, wall faces are seen edge-on, so there are no fake walls up there.

### From straight above

Looking straight down, heights disappear: every tile shows only as its top. The same rules apply,
and this is what they come to:

- **Any tile next to the ball looks attached**, however high or low it really is.
- **A platform anywhere above the ball covers it**, so the ball is picked up onto it.
- **Gaps are real gaps.** If there's nothing at all next to the ball, it falls.
- **There are no fake walls**, but real walls still bounce.

With a free camera there is often more than one way: a platform high above can also pick the ball up
from a steep angle. Level 11 is built around the view from above: without looking from within 15° of
straight down, it takes an extra move.

## How close is this to Illusion Bowling?

I tried to match how Illusion Bowling *plays*, but I haven't played it. Everything here is
reconstructed from public descriptions: the
[App Store listing](https://apps.apple.com/app/id6744579956) and user reviews (summarised, for
example, by [marlvel](https://marlvel.ai/apps/illusion-bowling)). These describe bridges across
gaps, fake walls, sideways shifts onto other platforms, drops, illusions that only work on the ground,
and a single pin.

The exact details are my best guess: when the ball checks what it sees, the controls, the speed, what
happens at a bounce. Some of the original's mechanics are probably missing or work differently.

The camera is the biggest guess. Earlier versions snapped it to eight fixed views, where things line
up exactly. Now it moves freely, so I had to choose how close counts as lined up (a fifth of a tile)
and when a surface is too edge-on to count (about 12°). Both are my choices, not something I know
about the original. The levels, names, visual style, sound and code are all original to this project,
and it isn't affiliated with Illusion Bowling or its developer.

## How it's made

- `src/logic.js` holds the rules, with no rendering: what is in sight (a ray cast through the blocks),
  the edge decision, the pick-up rule and a solver. The solver searches ball position × direction ×
  camera view for the solution with the fewest camera moves. Since the camera can point anywhere, it
  works with the views that matter: every direction in which two edges or tiles line up exactly, a
  small ring of views around each (for when the exact one is hidden), and the lowest tilt at which a
  top still counts.
- `src/aim.js` checks that a person could actually aim each move. Round each move of a solution it
  measures the patch of views that does the same job, and it finds solutions in which every patch is
  at least a given number of degrees wide. The "show me" replay uses it.
- `src/levels.js` holds the levels, built with a small path toolkit that works out where each block
  has to float so that it lines up from a given view.
- `src/ball.js` rolls the ball in real time and asks the rules what happens at each checkpoint.
- `src/render.js` draws the scene with three.js and a few tiny shaders. Faces are flat and exact, so
  illusions are seamless.
- `src/audio.js` makes every sound with WebAudio. There are no image or audio files.
- `src/main.js` runs the game: screens, the camera, the "show me" replay and saved progress (in
  `localStorage`).

When the camera became free, several of the hand-made levels turned out to have shortcuts: some angle
solved them in fewer moves than intended. Levels 11 and 13 to 20 were replaced by generated layouts.
A generator made a few thousand candidates that pass the level checks below, and I picked from those,
keeping ones that also pass the timing check and read clearly on screen. Levels 1 to 10 and 12 are
the original hand-made ones and still pass.

### Checks

```sh
npm test                                # all three checks below
node tools/test-logic.mjs               # checks the rules against a separate brute-force implementation at random
                                        # views, against the old exact rules at the eight old views, and under quarter
                                        # turns, and that the solver's views find every move with at least 1° of room
node tools/check-levels.mjs --verbose   # every level must be solvable with each move aimable within ±2°, take no fewer
                                        # moves with ±1° of room, have no one-move solution anywhere on a 2° grid of
                                        # views (if it is meant to take more), and need the camera to move
node tools/simulate.mjs                 # replays solutions and random play through the real ball runner, and checks that
                                        # every move of every solution leaves a person at least 0.4 s to start it
```

What the checks can't promise: a view that works only within a sliver under 1° wide can slip past the
solver. So there may be odd ways to solve a level that nobody planned for. Every level can be solved
the way the checks found, and "show me" plays that solution.

## Credits

- Rendering: [three.js](https://threejs.org) r171, MIT licence (`vendor/THREE-LICENSE.txt`).
- Font: [Manrope](https://fonts.google.com/specimen/Manrope) from Google Fonts, SIL Open Font License.
- Game design, levels, art and sound are original to this project.
