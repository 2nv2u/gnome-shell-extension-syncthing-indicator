/* =============================================================================================================
	SyncthingIndicator
===============================================================================================================

	Masking logic for the state icons: cuts the state-mask svg out of the
	menu icons so the state badge fills the bitten corner. The svg is
	rasterized on the CPU, turned into a compact signed distance field and
	baked into the fragment snippet as GLSL literals, so any shape the
	rasterizer renders works and no texture binding is needed.

	Copyright (c) 2019-2026, 2nv2u <info@2nv2u.com>
	This work is distributed under GPLv3, see LICENSE for more information.
============================================================================================================== */

import Clutter from "gi://Clutter";
import Cogl from "gi://Cogl";
import GdkPixbuf from "gi://GdkPixbuf";
import Gio from "gi://Gio";

const LOG_PREFIX = "syncthing-indicator-mask:";

export const CUTOUT_SUPPORTED =
  typeof Clutter.ShaderEffect.new_with_snippet === "function";

const HR_SIZE = 128;
const SDF_GRID = 16;

const PAIR_EXPRS = [
  "r[0].xy",
  "r[0].yz",
  "r[0].zw",
  "vec2(r[0].w,r[1].x)",
  "r[1].xy",
  "r[1].yz",
  "r[1].zw",
  "vec2(r[1].w,r[2].x)",
  "r[2].xy",
  "r[2].yz",
  "r[2].zw",
  "vec2(r[2].w,r[3].x)",
  "r[3].xy",
  "r[3].yz",
  "r[3].zw",
];

export class StateCutoutMask {
  static #snippets = new Map();
  static #waiters = new Map();

  static applyToIcon(icon, iconPath, iconSize) {
    const attach = (snippet) => {
      try {
        icon.remove_effect_by_name("state-cutout");
        icon.add_effect_with_name(
          "state-cutout",
          Clutter.ShaderEffect.new_with_snippet(snippet),
        );
      } catch (e) {
        console.warn(LOG_PREFIX, "cutout attach failed", e);
      }
    };
    const cached = StateCutoutMask.#snippets.get(iconPath);
    if (cached) {
      attach(cached);
      return;
    }
    StateCutoutMask.#preload(iconPath, iconSize, (snippet) => {
      if (snippet)
        attach(snippet);
    });
  }

  static #preload(iconPath, iconSize, callback) {
    const maskPath = iconPath + "state-mask.svg";
    if (StateCutoutMask.#waiters.has(maskPath)) {
      StateCutoutMask.#waiters.get(maskPath).push(callback);
      return;
    }
    StateCutoutMask.#waiters.set(maskPath, [callback]);
    const file = Gio.File.new_for_path(maskPath);
    file.load_contents_async(null, (source, result) => {
      let contents = null;
      try {
        contents = source.load_contents_finish(result)[1];
      } catch (e) {
        console.warn(LOG_PREFIX, "mask svg read failed", e);
        StateCutoutMask.#resolve(maskPath, null);
        return;
      }
      const text = new TextDecoder().decode(contents);
      const size = /<svg[^>]*\swidth="([\d.]+)"[^>]*\sheight="([\d.]+)"/.exec(text);
      if (!size) {
        console.warn(LOG_PREFIX, "mask svg canvas size missing");
        StateCutoutMask.#resolve(maskPath, null);
        return;
      }
      const stream = Gio.MemoryInputStream.new_from_bytes(contents);
      GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
        stream,
        HR_SIZE,
        HR_SIZE,
        true,
        null,
        (_source, pixResult) => {
          let snippet = null;
          try {
            const pixbuf = GdkPixbuf.Pixbuf.new_from_stream_finish(pixResult);
            snippet = StateCutoutMask.#snippetFrom(
              pixbuf,
              parseFloat(size[1]),
              parseFloat(size[2]),
              iconSize,
            );
          } catch (e) {
            console.warn(LOG_PREFIX, "mask svg rasterization failed", e);
          }
          StateCutoutMask.#resolve(maskPath, snippet);
        },
      );
    });
  }

  static #resolve(maskPath, snippet) {
    if (snippet)
      StateCutoutMask.#snippets.set(maskPath, snippet);
    const waiters = StateCutoutMask.#waiters.get(maskPath) ?? [];
    StateCutoutMask.#waiters.delete(maskPath);
    waiters.forEach((callback) => callback(snippet));
  }

  static #snippetFrom(pixbuf, canvasW, canvasH, iconSize) {
    const width = pixbuf.get_width();
    const height = pixbuf.get_height();
    const stride = pixbuf.get_rowstride();
    const channels = pixbuf.get_n_channels();
    const pixels = pixbuf.get_pixels();
    const scale = width / canvasW;
    const offX = canvasW / 2 - iconSize / 2;
    const offY = canvasH / 2 - iconSize / 2;
    const total = HR_SIZE * HR_SIZE;
    const hole = new Float64Array(total);
    const seedOut = new Float64Array(total);
    const seedIn = new Float64Array(total);

    for (let y = 0; y < HR_SIZE; y++) {
      const sy = Math.min(
        Math.floor((((y + 0.5) / HR_SIZE) * iconSize + offY) * scale),
        height - 1,
      );
      const rowOff = sy * stride;
      for (let x = 0; x < HR_SIZE; x++) {
        const sx = Math.min(
          Math.floor((((x + 0.5) / HR_SIZE) * iconSize + offX) * scale),
          width - 1,
        );
        const p = rowOff + sx * channels;
        const alpha = channels >= 4 ? pixels[p + 3] / 255.0 : 1.0;
        const idx = y * HR_SIZE + x;
        hole[idx] = alpha;
        const boundary = alpha > 1e-3 && alpha < 1.0 - 1e-3;
        if (alpha >= 0.5) {
          seedOut[idx] = 0.0;
          seedIn[idx] = boundary ? (alpha - 0.5) ** 2 : 1e12;
        } else {
          seedOut[idx] = boundary ? (0.5 - alpha) ** 2 : 1e12;
          seedIn[idx] = 0.0;
        }
      }
    }

    const distOut = StateCutoutMask.#edt2d(seedOut);
    const distIn = StateCutoutMask.#edt2d(seedIn);
    const sdf = new Float64Array(total);
    for (let i = 0; i < total; i++) {
      const alpha = hole[i];
      const boundary = alpha > 1e-3 && alpha < 1.0 - 1e-3;
      const px = boundary
        ? 0.5 - alpha
        : alpha >= 0.5
          ? -distIn[i]
          : distOut[i];
      sdf[i] = Math.max(-2.0, Math.min(2.0, px / HR_SIZE));
    }

    const grid = [];
    for (let gy = 0; gy < SDF_GRID; gy++) {
      const py = (gy / (SDF_GRID - 1)) * (HR_SIZE - 1);
      const y0 = Math.floor(py);
      const y1 = Math.min(y0 + 1, HR_SIZE - 1);
      const ty = py - y0;
      const row = [];
      for (let gx = 0; gx < SDF_GRID; gx++) {
        const px = (gx / (SDF_GRID - 1)) * (HR_SIZE - 1);
        const x0 = Math.floor(px);
        const x1 = Math.min(x0 + 1, HR_SIZE - 1);
        const tx = px - x0;
        row.push(
          (1 - ty) * ((1 - tx) * sdf[y0 * HR_SIZE + x0] + tx * sdf[y0 * HR_SIZE + x1]) +
            ty * ((1 - tx) * sdf[y1 * HR_SIZE + x0] + tx * sdf[y1 * HR_SIZE + x1]),
        );
      }
      grid.push(row);
    }

    const rowTree = StateCutoutMask.#emitTree("y", 0, SDF_GRID, (y) =>
      `mat4(${grid[y].map((v) => v.toFixed(4)).join(",")})`,
    );
    const pairTree = StateCutoutMask.#emitTree("x", 0, SDF_GRID - 1, (x) =>
      PAIR_EXPRS[x],
    );
    const decl = `mat4 _maskRow(int y){${rowTree}}\nvec2 _maskPair(mat4 r,int x){${pairTree}}`;
    const post = `
  vec2 uv = clamp(cogl_tex_coord0_in.st, 0.0, 1.0);
  vec2 g = clamp(uv * ${(SDF_GRID - 1).toFixed(1)}, 0.0, ${(SDF_GRID - 1.0001).toFixed(4)});
  vec2 idx = floor(g);
  vec2 f = g - idx;
  mat4 row = _maskRow(int(idx.y)) * (1.0 - f.y) + _maskRow(int(idx.y) + 1) * f.y;
  vec2 pair = _maskPair(row, int(idx.x));
  float dist = mix(pair.x, pair.y, f.x);
  float aa = max(fwidth(dist), 1e-4) * 0.5;
  cogl_color_out *= smoothstep(-aa, aa, dist);
`;
    return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, decl, post);
  }

  static #emitTree(name, lo, hi, leaf) {
    if (hi - lo === 1)
      return `return ${leaf(lo)};`;
    const mid = (lo + hi) >> 1;
    const left = StateCutoutMask.#emitTree(name, lo, mid, leaf);
    const right = StateCutoutMask.#emitTree(name, mid, hi, leaf);
    return `if(${name}<${mid}){${left}}else{${right}}`;
  }

  static #edt1d(f, d, v, z) {
    const n = f.length;
    v[0] = 0;
    z[0] = -1e20;
    z[1] = 1e20;
    let k = 0;
    for (let q = 1; q < n; q++) {
      let s = 0;
      while (k >= 0) {
        const vk = v[k];
        s = (f[q] + q * q - f[vk] - vk * vk) / (2 * (q - vk));
        if (s > z[k])
          break;
        k--;
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = 1e20;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q)
        k++;
      const dx = q - v[k];
      d[q] = dx * dx + f[v[k]];
    }
  }

  static #edt2d(seed) {
    const out = Float64Array.from(seed);
    const f = new Float64Array(HR_SIZE);
    const d = new Float64Array(HR_SIZE);
    const v = new Int32Array(HR_SIZE);
    const z = new Float64Array(HR_SIZE + 1);
    for (let y = 0; y < HR_SIZE; y++) {
      for (let x = 0; x < HR_SIZE; x++)
        f[x] = out[y * HR_SIZE + x];
      StateCutoutMask.#edt1d(f, d, v, z);
      for (let x = 0; x < HR_SIZE; x++)
        out[y * HR_SIZE + x] = d[x];
    }
    for (let x = 0; x < HR_SIZE; x++) {
      for (let y = 0; y < HR_SIZE; y++)
        f[y] = out[y * HR_SIZE + x];
      StateCutoutMask.#edt1d(f, d, v, z);
      for (let y = 0; y < HR_SIZE; y++)
        out[y * HR_SIZE + x] = Math.sqrt(d[y]);
    }
    return out;
  }
}