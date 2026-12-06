(() => {
  "use strict";

  // --------------------------------------------------------------------------
  // Configuration & Timeline (seconds) — matches drone_show.py
  // --------------------------------------------------------------------------
  const PHOTO_SRC = "assets/rajanya.jpg";
  const DRONE_NAME = "RAJANYA";
  const TARGET_DRONES = 9000;
  const DARK_CUT = 8; // % of darkest pixels left empty

  const T_LAUNCH = 2.0;        // drones rise from the ground into the swarm
  const T_VORTEX_END = 4.0;    // swirling swarm
  const T_SPHERE_START = 4.0;  // swarm -> sphere
  const T_SPHERE_FORMED = 6.2;
  const T_SPHERE_END = 8.4;    // sphere rotates
  const T_FACE_START = 8.4;    // sphere -> portrait
  const T_FACE_FORMED = 11.4;
  const FIREWORK_START = 4.5;
  const CAM_D = 2.3;           // camera distance (perspective strength)

  const WARM = [1.0, 0.80, 0.70];
  const WHITE = [1.0, 0.97, 0.92];
  const COLOR_MODES = ["white", "warm", "photo"];

  const BAYER = [
    [0 / 16, 8 / 16, 2 / 16, 10 / 16],
    [12 / 16, 4 / 16, 14 / 16, 6 / 16],
    [3 / 16, 11 / 16, 1 / 16, 9 / 16],
    [15 / 16, 7 / 16, 13 / 16, 5 / 16],
  ];

  const PALETTE = [
    [255 / 255, 90 / 255, 160 / 255],
    [255 / 255, 210 / 255, 80 / 255],
    [90 / 255, 255 / 255, 160 / 255],
    [80 / 255, 200 / 255, 255 / 255],
    [190 / 255, 110 / 255, 255 / 255],
    [255 / 255, 140 / 255, 60 / 255],
    [255 / 255, 255 / 255, 255 / 255],
  ];

  // --------------------------------------------------------------------------
  // Deterministic PRNG (Mulberry32) + Gaussian helper
  // --------------------------------------------------------------------------
  function makeRng(seed) {
    let a = seed >>> 0;
    const rand = () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const uniform = (lo, hi) => lo + (hi - lo) * rand();
    const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo));
    const normal = () => {
      const u1 = Math.max(1e-7, rand());
      const u2 = rand();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    };
    return { rand, uniform, randInt, normal };
  }

  function sstep(x) {
    const c = x < 0 ? 0 : x > 1 ? 1 : x;
    return c * c * c * (c * (c * 6 - 15) + 10);
  }

  function hsvToRgb(h, s, v) {
    const h6 = ((h % 1) + 1) % 1 * 6;
    const i = Math.floor(h6) % 6;
    const f = h6 - Math.floor(h6);
    const p = v * (1 - s);
    const q = v * (1 - s * f);
    const t = v * (1 - s * (1 - f));
    switch (i) {
      case 0: return [v, t, p];
      case 1: return [q, v, p];
      case 2: return [p, v, t];
      case 3: return [p, q, v];
      case 4: return [t, p, v];
      default: return [v, p, q];
    }
  }

  function percentile(arr, p) {
    if (!arr.length) return 0;
    const sorted = Float32Array.from(arr).sort();
    const idx = (p / 100) * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(sorted.length - 1, lo + 1);
    const frac = idx - lo;
    return sorted[lo] * (1 - frac) + sorted[hi] * frac;
  }

  // --------------------------------------------------------------------------
  // Image -> Portrait Drone Cloud
  // --------------------------------------------------------------------------
  function hexLattice(w, h, s) {
    const dy = s * 0.8660254;
    const nj = Math.floor(h / dy) + 1;
    const ni = Math.floor(w / s) + 2;
    const xs = [];
    const ys = [];
    const iis = [];
    const jjs = [];
    for (let j = 0; j < nj; j++) {
      const y = j * dy;
      if (y >= h - 1) continue;
      const offset = (j % 2) * s * 0.5;
      for (let i = 0; i < ni; i++) {
        const x = i * s + offset;
        if (x < w - 1) {
          xs.push(x);
          ys.push(y);
          iis.push(i);
          jjs.push(j);
        }
      }
    }
    return { xs, ys, iis, jjs };
  }

  function boxBlurGray(src, w, h, radius) {
    const r = Math.max(1, Math.round(radius));
    const tmp = new Float32Array(w * h);
    const dst = new Float32Array(w * h);
    const win = r * 2 + 1;
    // Horizontal pass
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let k = -r; k <= r; k++) {
        const x = k < 0 ? 0 : k >= w ? w - 1 : k;
        sum += src[row + x];
      }
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / win;
        const xAdd = Math.min(w - 1, x + r + 1);
        const xRem = Math.max(0, x - r);
        sum += src[row + xAdd] - src[row + xRem];
      }
    }
    // Vertical pass
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) {
        const y = k < 0 ? 0 : k >= h ? h - 1 : k;
        sum += tmp[y * w + x];
      }
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = sum / win;
        const yAdd = Math.min(h - 1, y + r + 1);
        const yRem = Math.max(0, y - r);
        sum += tmp[yAdd * w + x] - tmp[yRem * w + x];
      }
    }
    return dst;
  }

  function buildPortraitFromImage(img, targetN) {
    // Focus on face, hair, and upper shoulders (trim lower coat area)
    const srcW = img.width;
    const srcH = Math.round(img.height * 0.84);
    const maxDim = 480;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(2, Math.round(srcW * scale));
    const h = Math.max(2, Math.round(srcH * scale));

    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d", { willReadFrequently: true });
    octx.drawImage(img, 0, 0, srcW, srcH, 0, 0, w, h);
    const data = octx.getImageData(0, 0, w, h).data;

    const rgb = new Float32Array(w * h * 3);
    const lum = new Float32Array(w * h);
    const mask = new Uint8Array(w * h);

    // Soft oval mask centered on subject (prevents rectangular edges)
    const cx = w * 0.52;
    const cy = h * 0.50;
    const rx = w * 0.47;
    const ry = h * 0.49;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const p = idx * 4;
        const r = data[p] / 255;
        const g = data[p + 1] / 255;
        const b = data[p + 2] / 255;
        rgb[idx * 3] = r;
        rgb[idx * 3 + 1] = g;
        rgb[idx * 3 + 2] = b;
        lum[idx] = 0.299 * r + 0.587 * g + 0.114 * b;

        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1.0) {
          mask[idx] = 1;
        }
      }
    }

    // Flood-fill background from top & upper-side borders so wall/trees around head are removed
    const bgVisited = new Uint8Array(w * h);
    const queue = [];
    const trySeed = (sx, sy) => {
      const sIdx = sy * w + sx;
      if (bgVisited[sIdx]) return;
      const sr = data[sIdx * 4], sg = data[sIdx * 4 + 1], sb = data[sIdx * 4 + 2];
      // Only flood-fill bright/neutral background pixels (avoid eating dark hair)
      if (0.299 * sr + 0.587 * sg + 0.114 * sb < 95) return;
      bgVisited[sIdx] = 1;
      queue.push(sIdx, sr, sg, sb);
    };
    for (let k = 0; k <= 8; k++) {
      const fx = Math.min(w - 1, Math.floor((k / 8) * (w - 1)));
      trySeed(fx, 0);
    }
    for (let k = 0; k <= 4; k++) {
      const fy = Math.min(Math.floor(h * 0.55), Math.floor((k / 4) * h * 0.55));
      trySeed(0, fy);
      trySeed(w - 1, fy);
    }
    let head = 0;
    const bgThresh = 46;
    while (head < queue.length) {
      const idx = queue[head++];
      const sr = queue[head++];
      const sg = queue[head++];
      const sb = queue[head++];
      mask[idx] = 0;
      const x = idx % w;
      const y = (idx / w) | 0;
      const neighbors = [];
      if (x > 0) neighbors.push(idx - 1);
      if (x < w - 1) neighbors.push(idx + 1);
      if (y > 0) neighbors.push(idx - w);
      if (y < h * 0.72) neighbors.push(idx + w);
      for (let n = 0; n < neighbors.length; n++) {
        const ni = neighbors[n];
        if (bgVisited[ni]) continue;
        const nr = data[ni * 4], ng = data[ni * 4 + 1], nb = data[ni * 4 + 2];
        if (Math.abs(nr - sr) <= bgThresh && Math.abs(ng - sg) <= bgThresh && Math.abs(nb - sb) <= bgThresh) {
          bgVisited[ni] = 1;
          queue.push(ni, sr, sg, sb);
        }
      }
    }

    const maskedLums = [];
    for (let i = 0; i < w * h; i++) {
      if (mask[i]) maskedLums.push(lum[i]);
    }

    // Tone stretch + local contrast so eyes, glasses & hair pop
    const lo = percentile(maskedLums, 2);
    const hi = percentile(maskedLums, 98);
    const span = Math.max(hi - lo, 1e-3);
    const toneBase = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      toneBase[i] = Math.max(0, Math.min(1, (lum[i] - lo) / span));
    }
    const blur = boxBlurGray(toneBase, w, h, Math.max(w, h) / 40);
    const tone = new Float32Array(w * h);
    const maskedTones = [];
    for (let i = 0; i < w * h; i++) {
      const t = Math.max(0, Math.min(1, toneBase[i] + 1.35 * (toneBase[i] - blur[i])));
      tone[i] = t;
      if (mask[i]) maskedTones.push(t);
    }
    const thr = percentile(maskedTones, DARK_CUT);

    function keepFor(s) {
      const { xs, ys, iis, jjs } = hexLattice(w, h, s);
      const outX = [];
      const outY = [];
      const outTv = [];
      const outCol = [];
      for (let k = 0; k < xs.length; k++) {
        const xi = xs[k] | 0;
        const yi = ys[k] | 0;
        const idx = yi * w + xi;
        if (!mask[idx]) continue;
        const tv = tone[idx];
        const bayerVal = BAYER[jjs[k] & 3][iis[k] & 3];
        if (tv + (bayerVal - 0.5) * 0.35 > thr) {
          outX.push(xs[k]);
          outY.push(ys[k]);
          outTv.push(tv);
          outCol.push(rgb[idx * 3], rgb[idx * 3 + 1], rgb[idx * 3 + 2]);
        }
      }
      return { outX, outY, outTv, outCol };
    }

    let loS = 1.0;
    let hiS = Math.max(w, h);
    for (let it = 0; it < 18; it++) {
      const mid = (loS + hiS) * 0.5;
      if (keepFor(mid).outX.length > targetN) {
        loS = mid;
      } else {
        hiS = mid;
      }
    }
    const sImg = hiS;
    const { outX, outY, outTv, outCol } = keepFor(sImg);
    const count = outX.length;

    const PH = 1.28;
    const sc = Math.min(PH / h, 0.96 / w);
    const xs = new Float32Array(count);
    const ys = new Float32Array(count);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = (outX[i] - w * 0.5) * sc;
      const y = -(outY[i] - h * 0.5) * sc;
      xs[i] = x;
      ys[i] = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const midX = (maxX + minX) * 0.5;
    const midY = (maxY + minY) * 0.5;
    let maxAbsX = 1e-3;
    let maxAbsY = 1e-3;
    for (let i = 0; i < count; i++) {
      xs[i] -= midX;
      ys[i] = ys[i] - midY + 0.03;
      if (Math.abs(xs[i]) > maxAbsX) maxAbsX = Math.abs(xs[i]);
      if (Math.abs(ys[i]) > maxAbsY) maxAbsY = Math.abs(ys[i]);
    }

    const pts = new Float32Array(count * 3);
    const photoCol = new Float32Array(count * 3);
    const bri = new Float32Array(count);
    let yMin = Infinity;
    let yMax = -Infinity;

    for (let i = 0; i < count; i++) {
      const rxN = xs[i] / maxAbsX;
      const ryN = ys[i] / maxAbsY;
      const radTerm = Math.max(0, 1 - 0.55 * rxN * rxN - 0.35 * ryN * ryN);
      const z = -(0.11 * Math.sqrt(radTerm) + 0.035 * outTv[i]);

      pts[i * 3] = xs[i];
      pts[i * 3 + 1] = ys[i];
      pts[i * 3 + 2] = z;

      if (ys[i] < yMin) yMin = ys[i];
      if (ys[i] > yMax) yMax = ys[i];

      const r = outCol[i * 3];
      const g = outCol[i * 3 + 1];
      const b = outCol[i * 3 + 2];
      const m = Math.max(r, g, b, 0.25);
      photoCol[i * 3] = 0.80 * (r / m) + 0.20 * WARM[0];
      photoCol[i * 3 + 1] = 0.80 * (g / m) + 0.20 * WARM[1];
      photoCol[i * 3 + 2] = 0.80 * (b / m) + 0.20 * WARM[2];

      bri[i] = 0.35 + 0.65 * Math.max(0, Math.min(1, outTv[i]));
    }

    return { pts, photoCol, bri, spacing: sImg * sc, yMin, yMax };
  }

  function buildTextPoints(text, spacing, yCenter, maxW = 0.86, height = 0.092) {
    const cw = 1600;
    const ch = 260;
    const c = document.createElement("canvas");
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 160px 'Arial Black', 'Segoe UI', Arial, sans-serif";
    ctx.textBaseline = "top";
    ctx.fillText(text, 24, 24);

    const img = ctx.getImageData(0, 0, cw, ch).data;
    let minX = cw, maxX = 0, minY = ch, maxY = 0;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        if (img[(y * cw + x) * 4] > 127) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return new Float32Array(0);

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const sc = Math.min(height / bh, maxW / bw);
    const { xs, ys } = hexLattice(bw, bh, spacing / sc);
    const out = [];
    for (let i = 0; i < xs.length; i++) {
      const px = minX + (xs[i] | 0);
      const py = minY + (ys[i] | 0);
      if (img[(py * cw + px) * 4] > 127) {
        out.push((xs[i] - bw * 0.5) * sc, -(ys[i] - bh * 0.5) * sc + yCenter, -0.02);
      }
    }
    return new Float32Array(out);
  }

  // --------------------------------------------------------------------------
  // Fireworks
  // --------------------------------------------------------------------------
  class Fireworks {
    constructor(W, H, U, rng) {
      this.W = W;
      this.H = H;
      this.U = U;
      this.rng = rng;
      this.reset();
    }

    resize(W, H, U) {
      this.W = W;
      this.H = H;
      this.U = U;
    }

    reset() {
      this.particles = [];
      this.nextT = FIREWORK_START;
    }

    burst(cx, cy) {
      const { rng, U } = this;
      const kinds = ["peony", "ring", "willow", "peony"];
      const kind = kinds[rng.randInt(0, kinds.length)];
      const col = PALETTE[rng.randInt(0, PALETTE.length - 1)];
      const s0 = U * rng.uniform(0.17, 0.26);

      if (kind === "ring") {
        const n = 110;
        const tilt = rng.uniform(0.35, 1.0);
        for (let i = 0; i < n; i++) {
          const a = (2 * Math.PI * i) / n;
          this.particles.push({
            x: cx, y: cy,
            vx: Math.cos(a) * s0,
            vy: Math.sin(a) * s0 * tilt,
            life: 1.5, maxlife: 1.5,
            g: U * 0.05,
            r: col[0], gC: col[1], b: col[2],
          });
        }
      } else if (kind === "willow") {
        const n = 170;
        for (let i = 0; i < n; i++) {
          const a = rng.uniform(0, 2 * Math.PI);
          const sp = s0 * rng.uniform(0.3, 1.0);
          const life = rng.uniform(2.2, 3.4);
          this.particles.push({
            x: cx, y: cy,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            life, maxlife: life,
            g: U * 0.16,
            r: 1.0, gC: 0.78, b: 0.35,
          });
        }
      } else {
        const n = 230;
        for (let i = 0; i < n; i++) {
          const a = rng.uniform(0, 2 * Math.PI);
          const sp = s0 * rng.uniform(0.82, 1.0);
          const life = rng.uniform(1.4, 2.1);
          const white = rng.rand() < 0.25;
          this.particles.push({
            x: cx, y: cy,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp,
            life, maxlife: life,
            g: U * 0.07,
            r: white ? 1 : col[0],
            gC: white ? 1 : col[1],
            b: white ? 1 : col[2],
          });
        }
      }
    }

    update(t, dt) {
      const { W, H, rng } = this;
      while (t >= this.nextT) {
        const zone = rng.rand();
        let fx;
        if (zone < 0.38) fx = rng.uniform(0.08, 0.30);
        else if (zone < 0.76) fx = rng.uniform(0.70, 0.92);
        else fx = rng.uniform(0.30, 0.70);
        const fy = (fx > 0.30 && fx < 0.70) ? rng.uniform(0.07, 0.20) : rng.uniform(0.08, 0.42);
        this.burst(fx * W, fy * H);
        this.nextT += t < T_FACE_FORMED ? rng.uniform(0.7, 1.7) : rng.uniform(0.9, 1.9);
      }

      if (dt <= 0) return;
      const drag = Math.exp(-1.7 * dt);
      const alive = [];
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.vx *= drag;
        p.vy = p.vy * drag + p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life > 0) alive.push(p);
      }
      this.particles = alive;
    }

    draw(ctx, rad) {
      const size = rad * 2 + 1;
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        let f = Math.pow(Math.max(0, Math.min(1, p.life / p.maxlife)), 0.6);
        f *= 0.75 + 0.25 * this.rng.rand();
        const r = Math.min(255, (p.r * f * 255) | 0);
        const g = Math.min(255, (p.gC * f * 255) | 0);
        const b = Math.min(255, (p.b * f * 255) | 0);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect((p.x - rad) | 0, (p.y - rad) | 0, size, size);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Drone Show Engine
  // --------------------------------------------------------------------------
  class DroneShow {
    constructor(canvas, portraitData) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.rng = makeRng(7);
      this.fw = new Fireworks(1, 1, 1, makeRng(8));
      this.colorModeIdx = 0; // 0: warm, 1: photo, 2: white

      this.setupFormations(portraitData);
      this.setupBuffers();
      this.resize();
    }

    setupFormations(portrait) {
      const { pts, photoCol, bri, spacing, yMin } = portrait;
      const textPts = buildTextPoints(DRONE_NAME, spacing, yMin - 0.085);
      const K = pts.length / 3;
      const T = textPts.length / 3;
      const N = K + T;
      this.N = N;

      const allPts = new Float32Array(N * 3);
      allPts.set(pts, 0);
      allPts.set(textPts, K * 3);

      const allPhotoCol = new Float32Array(N * 3);
      allPhotoCol.set(photoCol, 0);
      for (let i = 0; i < T; i++) {
        allPhotoCol[(K + i) * 3] = 0.85;
        allPhotoCol[(K + i) * 3 + 1] = 0.75;
        allPhotoCol[(K + i) * 3 + 2] = 1.0;
      }

      const allBri = new Float32Array(N);
      allBri.set(bri, 0);
      for (let i = 0; i < T; i++) allBri[K + i] = 0.95;

      // Order drones by horizontal bands so sphere -> portrait morph is coherent
      let minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < N; i++) {
        const y = allPts[i * 3 + 1];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const ptpY = maxY - minY + 1e-6;
      const nb = Math.max(20, Math.floor(Math.sqrt(N) * 0.8));

      const faceIdx = Array.from({ length: N }, (_, i) => i);
      faceIdx.sort((a, b) => {
        const bandA = Math.floor(((maxY - allPts[a * 3 + 1]) / ptpY) * (nb - 1e-3));
        const bandB = Math.floor(((maxY - allPts[b * 3 + 1]) / ptpY) * (nb - 1e-3));
        if (bandA !== bandB) return bandA - bandB;
        return allPts[a * 3] - allPts[b * 3];
      });

      this.face = new Float32Array(N * 3);
      this.facePhotoCol = new Float32Array(N * 3);
      this.faceBri = new Float32Array(N);
      this.isText = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        const src = faceIdx[i];
        this.face[i * 3] = allPts[src * 3];
        this.face[i * 3 + 1] = allPts[src * 3 + 1];
        this.face[i * 3 + 2] = allPts[src * 3 + 2];
        this.facePhotoCol[i * 3] = allPhotoCol[src * 3];
        this.facePhotoCol[i * 3 + 1] = allPhotoCol[src * 3 + 1];
        this.facePhotoCol[i * 3 + 2] = allPhotoCol[src * 3 + 2];
        this.faceBri[i] = allBri[src];
        if (src >= K) this.isText[i] = 1;
      }

      // Fibonacci sphere sorted by latitude band + azimuth
      const sphRaw = new Float32Array(N * 3);
      const golden = Math.PI * (1 + Math.sqrt(5));
      for (let i = 0; i < N; i++) {
        const idx = i + 0.5;
        const phi = Math.acos(1 - (2 * idx) / N);
        const th = golden * idx;
        sphRaw[i * 3] = Math.sin(phi) * Math.cos(th);
        sphRaw[i * 3 + 1] = Math.cos(phi);
        sphRaw[i * 3 + 2] = Math.sin(phi) * Math.sin(th);
      }
      const sphIdx = Array.from({ length: N }, (_, i) => i);
      sphIdx.sort((a, b) => {
        const sbA = Math.floor(((1 - sphRaw[a * 3 + 1]) / 2) * (nb - 1e-3));
        const sbB = Math.floor(((1 - sphRaw[b * 3 + 1]) / 2) * (nb - 1e-3));
        if (sbA !== sbB) return sbA - sbB;
        const azA = Math.atan2(sphRaw[a * 3], sphRaw[a * 3 + 2]);
        const azB = Math.atan2(sphRaw[b * 3], sphRaw[b * 3 + 2]);
        return azA - azB;
      });
      this.sph = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const s = sphIdx[i];
        this.sph[i * 3] = sphRaw[s * 3];
        this.sph[i * 3 + 1] = sphRaw[s * 3 + 1];
        this.sph[i * 3 + 2] = sphRaw[s * 3 + 2];
      }

      // Ground, vortex, delays, arcs, swarm colors
      const rng = this.rng;
      this.ground = new Float32Array(N * 3);
      this.vR = new Float32Array(N);
      this.vTh = new Float32Array(N);
      this.vY = new Float32Array(N);
      this.phase = new Float32Array(N);
      this.delayLaunch = new Float32Array(N);
      this.delaySphere = new Float32Array(N);
      this.delayFace = new Float32Array(N);
      this.arcLaunch = new Float32Array(N * 3);
      this.arcSphere = new Float32Array(N * 3);
      this.arcFace = new Float32Array(N * 3);
      this.swarmCol = new Float32Array(N * 3);

      for (let i = 0; i < N; i++) {
        this.ground[i * 3] = rng.uniform(-0.5, 0.5);
        this.ground[i * 3 + 1] = -0.80 + rng.uniform(0, 0.02);
        this.ground[i * 3 + 2] = rng.uniform(-0.25, 0.5);

        let dx = rng.normal(), dy = rng.normal(), dz = rng.normal();
        const len = Math.hypot(dx, dy, dz) || 1;
        const rad = Math.cbrt(rng.rand());
        const vx = (dx / len) * rad * 0.52;
        const vy = (dy / len) * rad * 0.50;
        const vz = (dz / len) * rad * 0.36;
        this.vR[i] = Math.hypot(vx, vz);
        this.vTh[i] = Math.atan2(vz, vx);
        this.vY[i] = vy;
        this.phase[i] = rng.uniform(0, 2 * Math.PI);

        this.delayLaunch[i] = rng.rand();
        this.delaySphere[i] = rng.rand();
        const ynorm = (maxY - this.face[i * 3 + 1]) / ptpY;
        this.delayFace[i] = 0.72 * ynorm + 0.28 * rng.rand();

        for (let k = 0; k < 3; k++) {
          this.arcLaunch[i * 3 + k] = rng.normal() * 0.05;
          this.arcSphere[i * 3 + k] = rng.normal() * 0.18;
          this.arcFace[i * 3 + k] = rng.normal() * 0.22;
        }

        if (rng.rand() < 0.4) {
          this.swarmCol[i * 3] = 0.80;
          this.swarmCol[i * 3 + 1] = 0.90;
          this.swarmCol[i * 3 + 2] = 1.0;
        } else {
          const [r, g, b] = hsvToRgb(rng.rand(), 0.38, 1.0);
          this.swarmCol[i * 3] = r;
          this.swarmCol[i * 3 + 1] = g;
          this.swarmCol[i * 3 + 2] = b;
        }
      }

      // Working buffers for frame projection
      this.posBuf = new Float32Array(N * 3);
      this.sx = new Float32Array(N);
      this.sy = new Float32Array(N);
      this.sz = new Float32Array(N);
      this.dispX = new Float32Array(N);
      this.dispY = new Float32Array(N);
      this.cursorGlow = new Float32Array(N);
      this.order = new Int32Array(N);
      for (let i = 0; i < N; i++) this.order[i] = i;

      this.pointerX = 0;
      this.pointerY = 0;
      this.pointerActive = false;
      this.cursorParticles = [];
    }

    setupBuffers() {
      this.bgCanvas = document.createElement("canvas");
      this.skyCanvas = document.createElement("canvas");
      this.trailD = document.createElement("canvas");
      this.trailF = document.createElement("canvas");
      this.compCanvas = document.createElement("canvas");
      this.bloom1 = document.createElement("canvas");
      this.bloom2 = document.createElement("canvas");
    }

    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const W = Math.max(320, Math.floor(window.innerWidth * dpr));
      const H = Math.max(320, Math.floor(window.innerHeight * dpr));
      this.W = W;
      this.H = H;
      this.U = Math.min(W, (H * 9) / 16);
      this.rad = Math.max(1, Math.round((this.U / 720) * 1.15));

      this.canvas.width = W;
      this.canvas.height = H;
      for (const c of [this.bgCanvas, this.skyCanvas, this.trailD, this.trailF, this.compCanvas]) {
        c.width = W;
        c.height = H;
      }
      this.bloom1.width = Math.max(2, (W / 5) | 0);
      this.bloom1.height = Math.max(2, (H / 5) | 0);
      this.bloom2.width = Math.max(2, (W / 14) | 0);
      this.bloom2.height = Math.max(2, (H / 14) | 0);

      this.fw.resize(W, H, this.U);
      this.makeBackground();
    }

    makeBackground() {
      const { W, H } = this;
      const bgCtx = this.bgCanvas.getContext("2d");
      const grad = bgCtx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0.0, "rgb(3, 4, 12)");
      grad.addColorStop(0.6, "rgb(8, 7, 24)");
      grad.addColorStop(1.0, "rgb(34, 14, 58)");
      bgCtx.fillStyle = grad;
      bgCtx.fillRect(0, 0, W, H);

      // Radial vignette
      const vig = bgCtx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.3, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.42)");
      bgCtx.fillStyle = vig;
      bgCtx.fillRect(0, 0, W, H);

      // City skyline
      const skyCtx = this.skyCanvas.getContext("2d");
      skyCtx.clearRect(0, 0, W, H);
      const sRng = makeRng(42);
      const base = Math.floor(H * 0.965);
      let x = 0;
      while (x < W) {
        const bw = Math.floor(sRng.uniform(0.035, 0.09) * W);
        const bh = Math.floor(sRng.uniform(0.012, 0.055) * H);
        skyCtx.fillStyle = "rgb(2, 2, 6)";
        skyCtx.fillRect(x, base - bh, bw, H - base + bh);

        const stepY = Math.max(6, Math.floor(H * 0.008));
        const stepX = Math.max(6, Math.floor(W * 0.012));
        const winSize = Math.max(1, Math.floor(W / 360));
        skyCtx.fillStyle = "rgba(255, 200, 120, 0.75)";
        for (let wy = base - bh + 6; wy < base - 4; wy += stepY) {
          for (let wx = x + 4; wx < x + bw - 4; wx += stepX) {
            if (sRng.rand() < 0.12) {
              skyCtx.fillRect(wx, wy, winSize, winSize);
            }
          }
        }
        x += bw + Math.floor(sRng.uniform(0, 0.01) * W);
      }
      skyCtx.fillStyle = "rgb(2, 2, 6)";
      skyCtx.fillRect(0, base + Math.floor(H * 0.012), W, H);

      // Stars
      const nStars = Math.floor((W * H) / 5200);
      this.stars = new Float32Array(nStars * 4); // x, y, brightness, phase
      for (let i = 0; i < nStars; i++) {
        this.stars[i * 4] = sRng.uniform(2, W - 2);
        this.stars[i * 4 + 1] = sRng.uniform(2, H * 0.78);
        this.stars[i * 4 + 2] = sRng.uniform(25, 120);
        this.stars[i * 4 + 3] = sRng.uniform(0, 6.28);
      }
    }

    computePositions(t) {
      const { N, posBuf } = this;

      if (t < T_LAUNCH) {
        const u = t / T_LAUNCH;
        const cx = 0.12 * Math.sin(0.5 * t);
        const cy = 0.06 * Math.sin(0.37 * t) + 0.02;
        for (let i = 0; i < N; i++) {
          const e = sstep((u - this.delayLaunch[i] * 0.7) / 0.3);
          const arcS = Math.sin(Math.PI * e);
          const om = 0.55 / (0.22 + this.vR[i]);
          const th = this.vTh[i] + om * t;
          const vx = this.vR[i] * Math.cos(th) + cx;
          const vy = this.vY[i] + 0.04 * Math.sin(1.7 * t + this.phase[i]) + cy;
          const vz = this.vR[i] * Math.sin(th);

          const gx = this.ground[i * 3], gy = this.ground[i * 3 + 1], gz = this.ground[i * 3 + 2];
          posBuf[i * 3] = gx + (vx - gx) * e + this.arcLaunch[i * 3] * arcS;
          posBuf[i * 3 + 1] = gy + (vy - gy) * e + this.arcLaunch[i * 3 + 1] * arcS;
          posBuf[i * 3 + 2] = gz + (vz - gz) * e + this.arcLaunch[i * 3 + 2] * arcS;
        }
      } else if (t < T_SPHERE_START) {
        const cx = 0.12 * Math.sin(0.5 * t);
        const cy = 0.06 * Math.sin(0.37 * t) + 0.02;
        for (let i = 0; i < N; i++) {
          const om = 0.55 / (0.22 + this.vR[i]);
          const th = this.vTh[i] + om * t;
          posBuf[i * 3] = this.vR[i] * Math.cos(th) + cx;
          posBuf[i * 3 + 1] = this.vY[i] + 0.04 * Math.sin(1.7 * t + this.phase[i]) + cy;
          posBuf[i * 3 + 2] = this.vR[i] * Math.sin(th);
        }
      } else if (t < T_SPHERE_FORMED) {
        const u = (t - T_SPHERE_START) / (T_SPHERE_FORMED - T_SPHERE_START);
        const cx = 0.12 * Math.sin(0.5 * t);
        const cy = 0.06 * Math.sin(0.37 * t) + 0.02;
        const R = 0.355 * (1 + 0.012 * Math.sin(2.2 * t));
        const ca = Math.cos(0.75 * t), sa = Math.sin(0.75 * t);
        const ct = Math.cos(0.32), st = Math.sin(0.32);

        for (let i = 0; i < N; i++) {
          const om = 0.55 / (0.22 + this.vR[i]);
          const th = this.vTh[i] + om * t;
          const ax = this.vR[i] * Math.cos(th) + cx;
          const ay = this.vY[i] + 0.04 * Math.sin(1.7 * t + this.phase[i]) + cy;
          const az = this.vR[i] * Math.sin(th);

          const px = this.sph[i * 3], py = this.sph[i * 3 + 1], pz = this.sph[i * 3 + 2];
          const sx = (px * ca + pz * sa) * R;
          const z1 = -px * sa + pz * ca;
          const sy = (py * ct - z1 * st) * R + 0.03;
          const sz = (py * st + z1 * ct) * R;

          const e = sstep((u - this.delaySphere[i] * 0.6) / 0.4);
          const arcS = Math.sin(Math.PI * e);
          posBuf[i * 3] = ax + (sx - ax) * e + this.arcSphere[i * 3] * arcS;
          posBuf[i * 3 + 1] = ay + (sy - ay) * e + this.arcSphere[i * 3 + 1] * arcS;
          posBuf[i * 3 + 2] = az + (sz - az) * e + this.arcSphere[i * 3 + 2] * arcS;
        }
      } else if (t < T_FACE_START) {
        const R = 0.355 * (1 + 0.012 * Math.sin(2.2 * t));
        const ca = Math.cos(0.75 * t), sa = Math.sin(0.75 * t);
        const ct = Math.cos(0.32), st = Math.sin(0.32);
        for (let i = 0; i < N; i++) {
          const px = this.sph[i * 3], py = this.sph[i * 3 + 1], pz = this.sph[i * 3 + 2];
          const z1 = -px * sa + pz * ca;
          posBuf[i * 3] = (px * ca + pz * sa) * R;
          posBuf[i * 3 + 1] = (py * ct - z1 * st) * R + 0.03;
          posBuf[i * 3 + 2] = (py * st + z1 * ct) * R;
        }
      } else if (t < T_FACE_FORMED) {
        const u = (t - T_FACE_START) / (T_FACE_FORMED - T_FACE_START);
        const R = 0.355 * (1 + 0.012 * Math.sin(2.2 * t));
        const ca = Math.cos(0.75 * t), sa = Math.sin(0.75 * t);
        const ct = Math.cos(0.32), st = Math.sin(0.32);
        for (let i = 0; i < N; i++) {
          const px = this.sph[i * 3], py = this.sph[i * 3 + 1], pz = this.sph[i * 3 + 2];
          const z1 = -px * sa + pz * ca;
          const ax = (px * ca + pz * sa) * R;
          const ay = (py * ct - z1 * st) * R + 0.03;
          const az = (py * st + z1 * ct) * R;

          const bx = this.face[i * 3], by = this.face[i * 3 + 1], bz = this.face[i * 3 + 2];
          const e = sstep((u - this.delayFace[i] * 0.65) / 0.35);
          const arcS = Math.sin(Math.PI * e);
          posBuf[i * 3] = ax + (bx - ax) * e + this.arcFace[i * 3] * arcS;
          posBuf[i * 3 + 1] = ay + (by - ay) * e + this.arcFace[i * 3 + 1] * arcS;
          posBuf[i * 3 + 2] = az + (bz - az) * e + this.arcFace[i * 3 + 2] * arcS;
        }
      } else {
        for (let i = 0; i < N; i++) {
          const ph = this.phase[i];
          posBuf[i * 3] = this.face[i * 3] + 0.0015 * Math.sin(2 * t + ph);
          posBuf[i * 3 + 1] = this.face[i * 3 + 1] + 0.0015 * Math.cos(2.3 * t + ph * 2);
          posBuf[i * 3 + 2] = this.face[i * 3 + 2];
        }
      }
    }

    getPhaseLabel(t) {
      if (t < T_LAUNCH) return "Launching Swarm...";
      if (t < T_SPHERE_START) return "Swirling Vortex";
      if (t < T_SPHERE_FORMED) return "Forming Glowing Sphere...";
      if (t < T_FACE_START) return "Glowing Sphere";
      if (t < T_FACE_FORMED) return "Morphing into Rajanya...";
      return "Rajanya — Night-Sky Portrait";
    }

    resetTrails() {
      this.fw.reset();
      this.trailD.getContext("2d").clearRect(0, 0, this.W, this.H);
      this.trailF.getContext("2d").clearRect(0, 0, this.W, this.H);
    }

    cycleColor() {
      this.colorModeIdx = (this.colorModeIdx + 1) % COLOR_MODES.length;
      return COLOR_MODES[this.colorModeIdx];
    }

    render(t, dt) {
      const { W, H, U, N, rad } = this;
      this.computePositions(t);

      // Camera sway
      const sway = sstep((t - T_FACE_START - 1.0) / 3.0);
      const yaw = 0.09 * Math.sin(0.50 * (t - T_FACE_START)) * sway + 0.04 * Math.sin(0.4 * t);
      const pitch = 0.03 * Math.sin(0.43 * t) * sway;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);

      const cursorRadius = U * 0.11;
      const cursorR2 = cursorRadius * cursorRadius;
      const cursorActive = t >= T_FACE_FORMED && this.pointerActive;
      const springBack = Math.exp(-8 * Math.max(dt, 0.001));

      for (let i = 0; i < N; i++) {
        const px = this.posBuf[i * 3];
        const py = this.posBuf[i * 3 + 1];
        const pz = this.posBuf[i * 3 + 2];

        const x = px * cy + pz * sy;
        const z1 = -px * sy + pz * cy;
        const y = py * cp - z1 * sp;
        const z = py * sp + z1 * cp;

        const k = CAM_D / (CAM_D + z);
        let baseX = W * 0.5 + x * k * U;
        let baseY = H * 0.47 - y * k * U;

        if (cursorActive) {
          const dx = baseX - this.pointerX;
          const dy = baseY - this.pointerY;
          const d2 = dx * dx + dy * dy;
          if (d2 < cursorR2 && d2 > 1e-3) {
            const dist = Math.sqrt(d2);
            const falloff = 1 - dist / cursorRadius;
            const push = falloff * falloff * U * 0.055;
            const targetDx = (dx / dist) * push;
            const targetDy = (dy / dist) * push;
            this.dispX[i] += (targetDx - this.dispX[i]) * 0.35;
            this.dispY[i] += (targetDy - this.dispY[i]) * 0.35;
            this.cursorGlow[i] = Math.max(this.cursorGlow[i], falloff);
          } else {
            this.dispX[i] *= springBack;
            this.dispY[i] *= springBack;
            this.cursorGlow[i] *= springBack;
          }
        } else {
          this.dispX[i] *= springBack;
          this.dispY[i] *= springBack;
          this.cursorGlow[i] *= springBack;
        }

        this.sx[i] = baseX + this.dispX[i];
        this.sy[i] = baseY + this.dispY[i];
        this.sz[i] = z;
      }

      // Decay drone trails (0.70 retention)
      const tdCtx = this.trailD.getContext("2d");
      tdCtx.globalCompositeOperation = "destination-in";
      tdCtx.fillStyle = "rgba(0,0,0,0.70)";
      tdCtx.fillRect(0, 0, W, H);
      tdCtx.globalCompositeOperation = "source-over";

      // Sort back-to-front
      this.order.sort((a, b) => this.sz[b] - this.sz[a]);

      const ww = sstep((t - 4.5) / 2.0);
      const tw = sstep((t - T_FACE_START - 0.6) / (T_FACE_FORMED - T_FACE_START));
      const launchFade = Math.max(0, Math.min(1, t / 0.6));
      const mode = COLOR_MODES[this.colorModeIdx];
      const wySweep = 0.75 - ((t - T_FACE_FORMED) % 5.5) * 0.42;
      const dotSize = rad * 2 + 1;

      for (let k = 0; k < N; k++) {
        const i = this.order[k];
        const ix = this.sx[i] | 0;
        const iy = this.sy[i] | 0;
        if (ix <= rad || ix >= W - rad - 1 || iy <= rad || iy >= H - rad - 1) continue;

        let fcR, fcG, fcB;
        if (this.isText[i]) {
          fcR = 0.85; fcG = 0.75; fcB = 1.0;
        } else if (mode === "photo") {
          fcR = this.facePhotoCol[i * 3];
          fcG = this.facePhotoCol[i * 3 + 1];
          fcB = this.facePhotoCol[i * 3 + 2];
        } else if (mode === "white") {
          fcR = WHITE[0]; fcG = WHITE[1]; fcB = WHITE[2];
        } else {
          fcR = WARM[0]; fcG = WARM[1]; fcB = WARM[2];
        }

        const swR = this.swarmCol[i * 3], swG = this.swarmCol[i * 3 + 1], swB = this.swarmCol[i * 3 + 2];
        let cR = swR + (WARM[0] - swR) * ww;
        let cG = swG + (WARM[1] - swG) * ww;
        let cB = swB + (WARM[2] - swB) * ww;
        cR += (fcR - cR) * tw;
        cG += (fcG - cG) * tw;
        cB += (fcB - cB) * tw;

        let bri = 1.0 + (this.faceBri[i] - 1.0) * tw;
        bri *= 0.86 + 0.14 * Math.sin(t * 6.0 + this.phase[i] * 3);
        const depthFade = Math.max(0, Math.min(1, (this.sz[i] + 0.4) / 0.8));
        bri *= 1 - 0.40 * depthFade;
        if (t > T_FACE_FORMED) {
          const dy = (this.posBuf[i * 3 + 1] - wySweep) / 0.09;
          bri *= 1 + 0.32 * Math.exp(-dy * dy) + 0.55 * this.cursorGlow[i];
        }

        const scale = bri * 255 * launchFade;
        const r = Math.min(255, (cR * scale) | 0);
        const g = Math.min(255, (cG * scale) | 0);
        const b = Math.min(255, (cB * scale) | 0);
        tdCtx.fillStyle = `rgb(${r},${g},${b})`;
        tdCtx.fillRect(ix - rad, iy - rad, dotSize, dotSize);
      }

      // Fireworks + Stars + Cursor Stardust trail buffer (0.90 retention)
      this.fw.update(t, dt);
      const tfCtx = this.trailF.getContext("2d");
      tfCtx.globalCompositeOperation = "destination-in";
      tfCtx.fillStyle = "rgba(0,0,0,0.90)";
      tfCtx.fillRect(0, 0, W, H);
      tfCtx.globalCompositeOperation = "source-over";
      this.fw.draw(tfCtx, rad);

      if (this.cursorParticles.length) {
        const aliveP = [];
        for (let i = 0; i < this.cursorParticles.length; i++) {
          const cp = this.cursorParticles[i];
          cp.x += cp.vx * dt;
          cp.y += cp.vy * dt;
          cp.life -= dt;
          if (cp.life > 0) {
            const f = cp.life / cp.maxLife;
            tfCtx.fillStyle = `rgba(${cp.r},${cp.g},${cp.b},${f.toFixed(2)})`;
            tfCtx.fillRect((cp.x - rad) | 0, (cp.y - rad) | 0, rad * 2 + 1, rad * 2 + 1);
            aliveP.push(cp);
          }
        }
        this.cursorParticles = aliveP;
      }

      // Stars
      for (let i = 0; i < this.stars.length; i += 4) {
        const sx = this.stars[i];
        const sy = this.stars[i + 1];
        const sb = this.stars[i + 2];
        const sp = this.stars[i + 3];
        const twS = (0.55 + 0.45 * Math.sin(t * 2.0 + sp)) * sb;
        const v = Math.min(255, twS | 0);
        const vb = Math.min(255, (twS * 1.1) | 0);
        tfCtx.fillStyle = `rgb(${v},${v},${vb})`;
        tfCtx.fillRect(sx | 0, sy | 0, 2, 2);
      }

      // Combine drone + firework layers
      const compCtx = this.compCanvas.getContext("2d");
      compCtx.globalCompositeOperation = "source-over";
      compCtx.clearRect(0, 0, W, H);
      compCtx.drawImage(this.trailD, 0, 0);
      compCtx.globalCompositeOperation = "lighter";
      compCtx.drawImage(this.trailF, 0, 0);
      compCtx.globalCompositeOperation = "source-over";

      // Compose final frame: background + sharp layer + 2 bloom passes + skyline
      const { ctx } = this;
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(this.bgCanvas, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      ctx.drawImage(this.compCanvas, 0, 0);

      // Bloom pass 1 (div=5)
      const b1Ctx = this.bloom1.getContext("2d");
      b1Ctx.globalCompositeOperation = "source-over";
      b1Ctx.clearRect(0, 0, this.bloom1.width, this.bloom1.height);
      b1Ctx.drawImage(this.compCanvas, 0, 0, this.bloom1.width, this.bloom1.height);
      ctx.globalAlpha = 125 / 255;
      ctx.drawImage(this.bloom1, 0, 0, W, H);

      // Bloom pass 2 (div=14)
      const b2Ctx = this.bloom2.getContext("2d");
      b2Ctx.globalCompositeOperation = "source-over";
      b2Ctx.clearRect(0, 0, this.bloom2.width, this.bloom2.height);
      b2Ctx.drawImage(this.compCanvas, 0, 0, this.bloom2.width, this.bloom2.height);
      ctx.globalAlpha = 150 / 255;
      ctx.drawImage(this.bloom2, 0, 0, W, H);

      ctx.globalAlpha = 1.0;
      ctx.globalCompositeOperation = "source-over";
      ctx.drawImage(this.skyCanvas, 0, 0);
    }
  }

  // --------------------------------------------------------------------------
  // Boot & Controls
  // --------------------------------------------------------------------------
  const canvas = document.getElementById("show");
  const bgm = document.getElementById("bgm");
  const hud = document.getElementById("hud");
  const phaseLabel = document.getElementById("phase-label");
  const btnPlay = document.getElementById("btn-play");
  const btnRestart = document.getElementById("btn-restart");
  const btnColor = document.getElementById("btn-color");
  const btnMusic = document.getElementById("btn-music");
  const btnShot = document.getElementById("btn-shot");
  const btnFull = document.getElementById("btn-full");

  let musicMutedByUser = false;
  const syncMusicBtn = () => {
    btnMusic.textContent = musicMutedByUser ? "Music: Off" : "Music: On";
  };
  const tryPlayMusic = () => {
    if (!bgm || musicMutedByUser) return;
    bgm.muted = false;
    bgm.volume = 1.0;
    const p = bgm.play();
    if (p && typeof p.then === "function") {
      p.then(syncMusicBtn).catch(() => {
        // Fallback: start muted playback immediately, then attempt unmute
        bgm.muted = true;
        const pm = bgm.play();
        if (pm && typeof pm.then === "function") {
          pm.then(() => {
            bgm.muted = false;
            if (bgm.paused) bgm.muted = true;
            syncMusicBtn();
          }).catch(syncMusicBtn);
        }
      });
    } else {
      syncMusicBtn();
    }
  };
  tryPlayMusic();
  if (bgm) {
    bgm.addEventListener("canplaythrough", () => {
      if (bgm.paused && !musicMutedByUser) tryPlayMusic();
    }, { once: true });
  }
  const unlockAudio = () => {
    if (!bgm || musicMutedByUser) return;
    if (bgm.muted || bgm.paused) tryPlayMusic();
  };
  window.addEventListener("pointerdown", unlockAudio, { once: true });
  window.addEventListener("keydown", unlockAudio, { once: true });
  window.addEventListener("touchstart", unlockAudio, { once: true });
  window.addEventListener("click", unlockAudio, { once: true });

  const img = new Image();
  img.onerror = () => {
    phaseLabel.textContent = "Failed to load portrait image (assets/rajanya.jpg).";
  };
  img.onload = () => {
    const portrait = buildPortraitFromImage(img, TARGET_DRONES);
    const show = new DroneShow(canvas, portrait);

    let t = 0;
    let paused = false;
    let lastTs = performance.now();

    function frame(ts) {
      const dt = Math.min((ts - lastTs) / 1000, 0.05);
      lastTs = ts;
      if (!paused) t += dt;
      show.render(t, paused ? 0 : dt);
      phaseLabel.textContent = show.getPhaseLabel(t);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    window.addEventListener("resize", () => show.resize());

    const updatePointer = (e) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = show.W / rect.width;
      const scaleY = show.H / rect.height;
      const px = (e.clientX - rect.left) * scaleX;
      const py = (e.clientY - rect.top) * scaleY;
      show.pointerX = px;
      show.pointerY = py;
      show.pointerActive = true;
      if (t >= T_FACE_FORMED && show.cursorParticles.length < 180) {
        for (let s = 0; s < 2; s++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 18 + Math.random() * 48;
          show.cursorParticles.push({
            x: px,
            y: py,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 12,
            life: 0.45 + Math.random() * 0.45,
            maxLife: 0.9,
            r: 180 + ((Math.random() * 75) | 0),
            g: 225 + ((Math.random() * 30) | 0),
            b: 255,
          });
        }
      }
    };
    canvas.addEventListener("pointermove", updatePointer);
    canvas.addEventListener("pointerdown", updatePointer);
    canvas.addEventListener("pointerleave", () => {
      show.pointerActive = false;
    });

    const toggleMusic = () => {
      if (!bgm) return;
      if (bgm.paused) {
        musicMutedByUser = false;
        tryPlayMusic();
      } else {
        musicMutedByUser = true;
        bgm.pause();
        syncMusicBtn();
      }
    };

    const togglePlay = () => {
      paused = !paused;
      btnPlay.textContent = paused ? "Resume" : "Pause";
    };

    const restart = () => {
      t = 0;
      show.resetTrails();
      if (paused) togglePlay();
    };

    const cycleColor = () => {
      const m = show.cycleColor();
      btnColor.textContent = `Color: ${m[0].toUpperCase()}${m.slice(1)}`;
    };

    const takeShot = () => {
      const a = document.createElement("a");
      a.download = `rajanya-drone-show-${Date.now()}.png`;
      a.href = canvas.toDataURL("image/png");
      a.click();
    };

    const toggleFull = () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen().catch(() => {});
      }
    };

    btnPlay.addEventListener("click", togglePlay);
    btnRestart.addEventListener("click", restart);
    btnColor.addEventListener("click", cycleColor);
    btnMusic.addEventListener("click", toggleMusic);
    btnShot.addEventListener("click", takeShot);
    btnFull.addEventListener("click", toggleFull);

    window.addEventListener("keydown", (e) => {
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "r" || e.key === "R") {
        restart();
      } else if (e.key === "c" || e.key === "C") {
        cycleColor();
      } else if (e.key === "m" || e.key === "M") {
        toggleMusic();
      } else if (e.key === "s" || e.key === "S") {
        takeShot();
      } else if (e.key === "f" || e.key === "F") {
        toggleFull();
      } else if (e.key === "h" || e.key === "H") {
        hud.classList.toggle("hidden");
      }
    });
  };
  img.src = PHOTO_SRC;
})();
