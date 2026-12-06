# Rajanya — Night-Sky Drone Light Show

A deployable web-based night-sky drone light show animation:

**Swarm Launches → Swirling Vortex → Glowing Sphere → Morphs into Rajanya's Portrait + `RAJANYA`**  
Featuring fireworks (`peony`, `ring`, `willow`), twinkling stars, a lit city skyline, additive bloom, drone trails, and smooth 3D camera sway.

## Run Locally

```bash
npm start
# or
node server.js
```

Then open [http://localhost:3000](http://localhost:3000).

## Controls

- `SPACE` — Pause / Resume
- `R` — Restart show
- `C` — Cycle drone color (`Warm`, `Photo`, `White`)
- `S` — Save PNG screenshot
- `F` — Toggle fullscreen
- `H` — Hide / Show HUD

## Deploy

This is a static web app (`index.html`, `style.css`, `app.js`, `assets/rajanya.jpg`) and can be deployed directly to **GitHub Pages**, **Vercel**, **Netlify**, or **Cloudflare Pages** with no build step required.
