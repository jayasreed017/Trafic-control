# Traffic Control (G0279)

**Genre:** Simulation · **Difficulty:** Medium · **Core mechanic:** Traffic signal control

## Description
Manage traffic signals to keep vehicles moving without collisions.

## Objective
Get the required number of vehicles safely through the junctions before time runs out.

## Technology
HTML5 Canvas, CSS and vanilla JavaScript. Single-screen 2D, with no external libraries or assets.

## How to run
Open `index.html` in a modern web browser.

## Controls
| Input | Action |
|---|---|
| Click or tap a signal | Switch between green and red |
| `R` or Restart button | Restart the level |
| `Esc` or Pause button | Pause or resume |

## Levels

### Level 1: First Junction (low hazard)
- One four-way junction with slow, light traffic.
- On-screen instructions introduce the signals.
- No countdown.
- **Win:** 10 vehicles cross safely.

### Level 2: Shifting City (full mastery)
- Two junctions with faster, heavier traffic.
- Road layout shifts every 20 seconds, with a warning before each change.
- 90-second countdown.
- **Win:** 30 vehicles cross safely before time runs out.

## Losing
- Two vehicles collide.
- A traffic queue reaches the edge of the screen.
- The Level 2 timer reaches zero before the target is met.

## HUD
Level, score, timer, vehicles cleared, traffic status, Pause and Restart.

## Scoring
- 100 points per vehicle cleared.
- 10 bonus points per second left in Level 2.

## Files
| File | Purpose |
|---|---|
| `index.html` | Page layout, HUD and canvas |
| `style.css` | Styling and responsive layout |
| `script.js` | Traffic, signals, collisions, levels and game states |
