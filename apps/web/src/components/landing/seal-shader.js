/**
 * The seal of the landing page: a guilloché wound around three rings in space.
 * The graphics card moves the threads, so a frame costs almost nothing.
 */
const VERTEX = `
attribute vec3 thread; // Way around the ring, which thread, which ring.
uniform float time, engraved, aspect;
uniform vec2 tilt, lamp, center;
uniform float scale;
uniform vec3 teal, rose, violet;
varying vec4 color;
const float TURN = 6.2831853;

vec3 ringOf(float ring) {
  // Radius, thickness, lobes.
  if (ring < 0.5) return vec3(0.30, 0.13, 7.0);
  if (ring < 1.5) return vec3(0.60, 0.15, 13.0);
  return vec3(0.92, 0.17, 21.0);
}

void main() {
  float around = thread.x * TURN;
  vec3 ring = ringOf(thread.z);
  float turn = mod(thread.z, 2.0) < 0.5 ? 1.0 : -1.0;
  float winding = ring.z * around + thread.y * TURN + turn * time * 0.35;
  float swell = 1.0 + 0.22 * sin(3.0 * around - time * 0.5 + thread.z * 2.0);
  float radius = ring.x + ring.y * swell * cos(winding);
  float spin = around + turn * time * 0.03;
  vec3 at = vec3(radius * cos(spin), radius * sin(spin), ring.y * 1.7 * swell * sin(winding));
  at.z += 0.10 * sin(2.0 * spin + time * 0.4) * ring.x;

  float cx = cos(tilt.x), sx = sin(tilt.x), cy = cos(tilt.y), sy = sin(tilt.y);
  at = vec3(at.x, at.y * cx - at.z * sx, at.y * sx + at.z * cx);
  at = vec3(at.x * cy + at.z * sy, at.y, -at.x * sy + at.z * cy);

  float depth = 1.0 / (2.6 - at.z);
  vec2 place = center + at.xy * depth * 2.6 * scale * vec2(1.0 / aspect, 1.0);
  gl_Position = vec4(place, 0.0, 1.0);

  // The lamp makes the ink glow. Light also runs along the threads.
  vec2 away = (place - lamp) * vec2(aspect, 1.0);
  float glow = exp(-dot(away, away) * 5.5);
  float run = pow(fract(thread.x + thread.y * 5.0 - time * 0.045 * turn), 36.0);
  float ink = 0.5 + 0.5 * sin(spin + time * 0.12 + thread.z * 1.7);
  vec3 tone = mix(mix(rose, teal, smoothstep(0.15, 0.7, ink)), violet, 0.12 * smoothstep(0.7, 0.0, glow));
  float near = smoothstep(-0.9, 1.0, at.z);
  float light = 0.10 + 0.24 * near + 0.62 * glow + 0.9 * run;
  light *= step(fract(thread.x + thread.y * 0.31 + thread.z * 0.27), engraved);
  color = vec4(tone * light, light);
}`;

const FRAGMENT = `
precision mediump float;
varying vec4 color;
void main() { gl_FragColor = color; }`;

const THREADS = [18, 26, 34];
const STEPS = [360, 620, 960];
/** The two inner rings, for slow computers. */
const LIGHT_VERTICES = 2 * (THREADS[0] * STEPS[0] + THREADS[1] * STEPS[1]);
const ENGRAVING_SECONDS = 2.6;

function buildLines() {
  const values = [];
  THREADS.forEach((count, ring) => {
    for (let thread = 0; thread < count; thread += 1) {
      for (let step = 0; step < STEPS[ring]; step += 1) {
        values.push(step / STEPS[ring], thread / count, ring);
        values.push((step + 1) / STEPS[ring], thread / count, ring);
      }
    }
  });
  return new Float32Array(values);
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

/** From `#rrggbb`, as the tokens are written. */
const toRgb = (hex) =>
  [1, 3, 5].map((start) => Number.parseInt(hex.trim().slice(start, start + 2), 16) / 255);

/**
 * @param canvas Gets the colors from the tokens around it.
 * @returns `{ draw, dispose }`, or null where the browser has no WebGL.
 */
export function createSeal(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const lines = buildLines();
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
  const thread = gl.getAttribLocation(program, 'thread');
  gl.enableVertexAttribArray(thread);
  gl.vertexAttribPointer(thread, 3, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);

  const at = (name) => gl.getUniformLocation(program, name);
  const style = getComputedStyle(canvas);
  gl.uniform3fv(at('teal'), toRgb(style.getPropertyValue('--color-engrave-teal')));
  gl.uniform3fv(at('rose'), toRgb(style.getPropertyValue('--color-engrave-rose')));
  gl.uniform3fv(at('violet'), toRgb(style.getPropertyValue('--color-lamp')));
  const uniforms = Object.fromEntries(
    ['time', 'engraved', 'aspect', 'tilt', 'lamp', 'center', 'scale'].map((name) => [
      name,
      at(name),
    ]),
  );

  return {
    draw({ time, sinceStart, tilt, lamp, center, scale, isLight }) {
      const density = isLight ? 0.75 : Math.min(window.devicePixelRatio, 2);
      const width = Math.round(canvas.clientWidth * density);
      const height = Math.round(canvas.clientHeight * density);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }
      const engraved = Math.min(sinceStart / ENGRAVING_SECONDS, 1);
      gl.uniform1f(uniforms.time, time);
      gl.uniform1f(uniforms.engraved, 1.001 * (1 - (1 - engraved) ** 3));
      gl.uniform1f(uniforms.aspect, width / height);
      gl.uniform2fv(uniforms.tilt, tilt);
      gl.uniform2fv(uniforms.lamp, lamp);
      gl.uniform2fv(uniforms.center, center);
      gl.uniform1f(uniforms.scale, scale);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // The rings come one after the other, the largest last.
      gl.drawArrays(gl.LINES, 0, isLight ? LIGHT_VERTICES : lines.length / 3);
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}
