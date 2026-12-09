// Fixed pages contain text, controls and saved pictures. Keep their exact
// clickable rectangle and continue only the background into the unused space.
// Work directly from the current DirectDraw texture so a fading or changing
// page never shows pixels left behind by a previous frame.
const vertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2. - 1., 0., 1.);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D page;
uniform vec4 box, source;
uniform float height;
out vec4 result;
void main() {
  vec2 p = (vec2(gl_FragCoord.x, height - gl_FragCoord.y) - box.xy) / box.zw;
  vec2 edge = clamp(p, 0., 1.);
  vec2 delta = edge - p;
  float distance = length(delta);
  float spread = 1. - exp(-distance * 6.);
  // Extend a narrow strip at the closest edge. Increase the softness with
  // distance to avoid repeating writing, icons or figures in the margins.
  vec2 center = edge + sign(delta) * (.048 * spread);
  vec2 radius = spread * mix(vec2(.115), vec2(.041), abs(sign(delta)));
  vec3 sum = vec3(0.);
  for (int i = 0; i < 12; ++i) {
    float a = float(i) * 2.399963;
    vec2 shift = vec2(cos(a),sin(a)) * sqrt((float(i)+.5)/12.);
    vec2 uv = clamp(center + radius * shift, .001, .999);
    sum += texture(page, source.xy + source.zw * uv).rgb;
  }
  result = vec4(sum * ((1. - .32 * spread) / 12.), 1.);
}`;

export function paintPageMargins(renderer, box, sourceRect, compile) {
  const {gl, width, height, surface} = renderer;
  if (box.width >= width && box.height >= height) return;
  if (!renderer.pageMargins) {
    const program = compile(gl, vertex, fragment);
    const location = name => gl.getUniformLocation(program, name);
    renderer.pageMargins = {program, box:location('box'), source:location('source'), height:location('height')};
  }
  const pass = renderer.pageMargins;
  const [x,y,r,b] = sourceRect;
  gl.useProgram(pass.program);
  gl.uniform4f(pass.box, box.x, box.y, box.width, box.height);
  gl.uniform4f(pass.source, x/surface.width, y/surface.height, (r-x)/surface.width, (b-y)/surface.height);
  gl.uniform1f(pass.height, height);
  gl.viewport(0,0,width,height);
  function band(left,bottom,w,h) {
    if (w <= 0 || h <= 0) return;
    gl.scissor(left,bottom,w,h);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  if (box.width < width) {
    band(0,0,box.x,height);
    band(box.x+box.width,0,width-box.x-box.width,height);
  } else {
    band(0,0,width,height-box.y-box.height);
    band(0,height-box.y,width,box.y);
  }
  gl.useProgram(renderer.program);
  gl.viewport(box.x,height-box.y-box.height,box.width,box.height);
  gl.scissor(box.x,height-box.y-box.height,box.width,box.height);
}
