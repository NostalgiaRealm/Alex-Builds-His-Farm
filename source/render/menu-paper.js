// The save notebook bitmap has uninterrupted grass in its outer 64 columns
// on each side. Mirror those strips at their edges using the native pixel size.
const artworkWidth = 640, artworkHeight = 480, stripWidth = 64;

const isFullPage = ([left, top, right, bottom]) =>
  left === 0 && top === 0 && right === artworkWidth && bottom === artworkHeight;

function grassVertices(width, height, box) {
  const tileWidth = Math.max(1, box.width * stripWidth / artworkWidth);
  const tileHeight = box.height;
  const points = [];
  function area(left, top, right, bottom, rightStrip) {
    for (let j = Math.floor((top - box.y) / tileHeight); box.y + j * tileHeight < bottom; j++) {
      const tileY = box.y + j * tileHeight;
      const y0 = Math.max(top, tileY), y1 = Math.min(bottom, tileY + tileHeight);
      const v = y => j % 2 ? 1 - (y - tileY) / tileHeight : (y - tileY) / tileHeight;
      for (let i = Math.floor((left - box.x) / tileWidth); box.x + i * tileWidth < right; i++) {
        const tileX = box.x + i * tileWidth;
        const x0 = Math.max(left, tileX), x1 = Math.min(right, tileX + tileWidth);
        const u = x => {
          const position = (x - tileX) / tileWidth;
          const offset = (i % 2 ? 1 - position : position) * stripWidth / artworkWidth;
          return rightStrip ? 1 - offset : offset;
        };
        const a = [x0, y0, u(x0), v(y0)], b = [x1, y0, u(x1), v(y0)];
        const c = [x0, y1, u(x0), v(y1)], d = [x1, y1, u(x1), v(y1)];
        points.push(a, b, c, c, b, d);
      }
    }
  }
  if (box.width < width) {
    area(0, 0, box.x, height, false);
    area(box.x + box.width, 0, width, height, true);
  } else {
    area(0, 0, width, box.y, false);
    area(0, box.y + box.height, width, height, false);
  }
  const vertices = new Float32Array(points.length * 8);
  const packed = new Uint32Array(vertices.buffer);
  points.forEach(([x, y, u, v], i) => {
    const start = i * 8;
    vertices.set([x - 0.5, y - 0.5, 0, 1], start);
    packed[start + 4] = 0xffffffff;
    vertices.set([u, v], start + 6);
  });
  return vertices;
}

export function paintMenuGrass(renderer, bytes, rect, sourceRect, box) {
  const surface = renderer.surface, {width, height} = renderer;
  if ((width === box.width && height === box.height) ||
      surface.width !== artworkWidth || surface.height !== artworkHeight ||
      surface.format[2] !== 0xf800 || surface.format[3] !== 0x07e0 || surface.format[4] !== 0x001f ||
      !isFullPage(rect) || !isFullPage(sourceRect)) return;
  // Identify the painted page independently of the current selection, dynamic
  // text and save previews. Other full-screen DirectDraw blits stay untouched.
  const p = surface.ptr;
  if (bytes[p] !== 0x24 || bytes[p + 1] !== 0x3c || bytes[p + 4] !== 0x64 || bytes[p + 5] !== 0x34) return;
  let mesh = renderer.notebookGrass;
  if (!mesh || mesh.width !== width || mesh.height !== height) {
    mesh = renderer.notebookGrass = {width, height, vertices: grassVertices(width, height, box)};
  }
  const gl = renderer.gl, mode = renderer.locations.mode;
  gl.viewport(0, 0, width, height);
  gl.scissor(0, 0, width, height);
  gl.uniform2f(mode, width, height);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STREAM_DRAW);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.vertices.length / 8);
  gl.viewport(box.x, height - box.y - box.height, box.width, box.height);
  gl.scissor(box.x, height - box.y - box.height, box.width, box.height);
  gl.uniform2f(mode, artworkWidth, artworkHeight);
  return true;
}
