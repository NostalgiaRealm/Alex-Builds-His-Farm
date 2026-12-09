// The menu uses a finite cloud panel behind its trees and signs. Its original
// 256 × 256 RGB565 texture is shared by the retail language editions.
const cloudSurfaces = new WeakMap();
function isCloudSurface(surface, bytes) {
  if (!surface || surface.width !== 256 || surface.height !== 256 ||
      surface.format[2] !== 0xf800 || surface.format[3] !== 0x07e0 ||
      surface.format[4] !== 0x001f) return false;
  const cached = cloudSurfaces.get(surface);
  if (cached && cached.version === surface.version) return cached.matches;
  let hash = 0x811c9dc5;
  for (let y = 0; y < surface.height; y++) {
    const row = surface.ptr + y * surface.pitch;
    for (let x = row; x < row + 512; x++)
      hash = Math.imul(hash ^ bytes[x], 0x01000193);
  }
  const matches = (hash >>> 0) === 0xbe19d970;
  cloudSurfaces.set(surface, { version: surface.version, matches });
  return matches;
}

// GLI sometimes clips the panel before submission. Any surviving triangle
// defines its perspective UVs (u/w, v/w and 1/w are linear in screen space).
function backdrop(renderer, vertices) {
  const f = new Float32Array(vertices.buffer, vertices.byteOffset, vertices.byteLength / 4);
  const words = new Uint32Array(f.buffer, f.byteOffset, f.length);
  const dx1 = f[8] - f[0], dy1 = f[9] - f[1];
  const dx2 = f[16] - f[0], dy2 = f[17] - f[1];
  const area = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(area) < 0.01) return null;
  const out = (renderer.menuSkyVertices ??= new Float32Array(32));
  const packed = new Uint32Array(out.buffer);
  for (let i = 0; i < 4; i++) {
    const offset = i * 8;
    const x = (i & 1 ? renderer.modeW : 0) - 0.5;
    const y = (i & 2 ? renderer.modeH : 0) - 0.5;
    const b = ((x - f[0]) * dy2 - (y - f[1]) * dx2) / area;
    const c = (dx1 * (y - f[1]) - dy1 * (x - f[0])) / area;
    const a = 1 - b - c;
    const wa = a * f[3], wb = b * f[11], wc = c * f[19];
    const rhw = Math.max(f[3] / 4, wa + wb + wc);
    out[offset] = x;
    out[offset + 1] = y;
    // The guest uses reversed depth. Keep the extension behind the panel and
    // all genuine geometry, including the ground in front of the backdrop.
    out[offset + 2] = 0;
    out[offset + 3] = rhw;
    for (let slot = 4; slot <= 5; slot++) {
      let color = 0;
      for (let shift = 0; shift < 32; shift += 8) {
        const channel = a * (words[slot] >>> shift & 255) +
          b * (words[8 + slot] >>> shift & 255) +
          c * (words[16 + slot] >>> shift & 255);
        color |= Math.min(255, Math.max(0, Math.round(channel))) << shift;
      }
      packed[offset + slot] = color;
    }
    out[offset + 6] = (wa * f[6] + wb * f[14] + wc * f[22]) / rhw;
    out[offset + 7] = (wa * f[7] + wb * f[15] + wc * f[23]) / rhw;
  }
  return out;
}

export function drawMenuSky(renderer, bytes, vertices) {
  if (renderer.menuSkyFrame === renderer.frames || vertices.byteLength < 96 ||
      !isCloudSurface(renderer.surface, bytes)) return;
  const sky = backdrop(renderer, vertices);
  if (!sky) return;
  renderer.menuSkyFrame = renderer.frames;
  const gl = renderer.gl;
  const addressU = renderer.stage[13] || renderer.stage[12];
  const addressV = renderer.stage[14] || renderer.stage[12];
  const wrap = address => address === 2 ? gl.MIRRORED_REPEAT :
    address === 3 || address === 4 ? gl.CLAMP_TO_EDGE : gl.REPEAT;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
  gl.bufferData(gl.ARRAY_BUFFER, sky, gl.STREAM_DRAW);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap(addressU));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap(addressV));
}
