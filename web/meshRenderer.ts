// Orthographic, normalized triangle renderer. Both paths use the same local view transform.
export type View = { yaw: number; pitch: number; zoom: number; edges: boolean };
export type Mesh = {
  format: "OBJ" | "STL";
  triangles: number;
  size: [number, number, number];
  area: number;
  positions: string;
};
export type Projection = { data: Float32Array; radius: number };
export type Renderer = {
  mode: "webgl2" | "canvas";
  paint: (view: View) => void;
  close: () => void;
};

export function readGeometry(mesh: Mesh): Projection {
  if (
    !Number.isInteger(mesh.triangles) ||
    mesh.triangles < 1 ||
    mesh.triangles > 50000 ||
    mesh.positions.length !== mesh.triangles * 48
  )
    throw new Error("3D");
  const encoded = atob(mesh.positions);
  if (encoded.length !== mesh.triangles * 36) throw new Error("3D");
  const bytes = Uint8Array.from(encoded, (x) => x.charCodeAt(0));
  const floats = new DataView(bytes.buffer);
  const data = new Float32Array(mesh.triangles * 9);
  let radius = 0;
  for (let i = 0; i < data.length; i++) {
    const n = floats.getFloat32(4 * i, true);
    if (!Number.isFinite(n) || Math.abs(n) > 1.00001) throw new Error("3D");
    data[i] = n;
    if (i % 3 === 2)
      radius = Math.max(radius, Math.hypot(n, data[i - 1], data[i - 2]));
  }
  if (!(radius > 0)) throw new Error("3D");
  return { data, radius };
}
export function camera(yaw: number, pitch: number) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    u = Math.cos(pitch),
    v = Math.sin(pitch);
  return new Float32Array([c, v * s, -u * s, 0, u, v, s, -v * c, u * c]);
}

const vertex = [
  "#version 300 es",
  "layout(location=0) in vec3 point;",
  "uniform mat3 rotation;",
  "uniform vec2 scale;",
  "out vec3 localPosition;",
  "out vec3 bary;",
  "void main(){",
  "  vec3 p = rotation*point;",
  "  localPosition = p;",
  "  int i=gl_VertexID%3;",
  "  bary=vec3(i==0?1.:0.,i==1?1.:0.,i==2?1.:0.);",
  "  gl_Position=vec4(p.xy*scale,-p.z*0.48,1.);",
  "}",
].join("\n");
const fragment = [
  "#version 300 es",
  "precision highp float;",
  "in vec3 localPosition;",
  "in vec3 bary;",
  "uniform bool edges;",
  "out vec4 outColor;",
  "void main(){",
  "  vec3 n=normalize(cross(dFdx(localPosition),dFdy(localPosition)));",
  "  vec3 sun=normalize(vec3(-0.45,0.78,0.5));",
  "  float diffuse=max(0.,dot(n,sun));",
  "  float rim=pow(1.-clamp(n.z,0.,1.),3.);",
  "  float highlight=pow(max(0.,dot(n,normalize(sun+vec3(0.,0.,1.)))),30.);",
  "  vec3 color=vec3(0.12,0.34,0.53)+vec3(0.24,0.36,0.34)*diffuse;",
  "  color+=vec3(0.30)*highlight+vec3(0.05,0.13,0.19)*rim;",
  "  color*=0.90+0.13*n.y+0.12*n.z;",
  "  vec3 width=smoothstep(vec3(0.),fwidth(bary)*1.2,bary);",
  "  if(edges) color=mix(vec3(0.04,0.12,0.2),color,min(width.x,min(width.y,width.z)));",
  "  outColor=vec4(color,1.);",
  "}",
].join("\n");

function accelerated(gl: WebGL2RenderingContext, mesh: Projection): Renderer {
  const program = gl.createProgram();
  if (!program) throw new Error("WebGL");
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) throw new Error("WebGL");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw new Error("WebGL");
  }
  gl.useProgram(program);
  const positions = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positions);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  const turn = gl.getUniformLocation(program, "rotation");
  const zoom = gl.getUniformLocation(program, "scale");
  const edges = gl.getUniformLocation(program, "edges");
  gl.enable(gl.DEPTH_TEST);
  return {
    mode: "webgl2",
    paint(view) {
      const w = gl.drawingBufferWidth,
        h = gl.drawingBufferHeight;
      if (!w || !h) return;
      const k = (0.86 * Math.min(w, h) * view.zoom) / mesh.radius;
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix3fv(turn, false, camera(view.yaw, view.pitch));
      gl.uniform2f(zoom, k / w, k / h);
      gl.uniform1i(edges, view.edges ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.data.length / 3);
    },
    close() {
      gl.deleteBuffer(positions);
      gl.deleteProgram(program);
    },
  };
}

// For browsers without WebGL2, retain orbit, scale, lighting and optional edges.
// CPU fallbacks sort surfaces by depth. A complex intersecting mesh may show seams.
function software(canvas: HTMLCanvasElement, mesh: Projection): Renderer {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas");
  const ctx = context;
  const d = mesh.data,
    p = new Float32Array(d.length);
  const ids = Uint32Array.from({ length: d.length / 9 }, (_, i) => i);
  const depth = new Float32Array(ids.length);
  const shades = Array.from(
    { length: 64 },
    (_, i) =>
      "rgb(" +
      Math.round(26 + i * 1.15) +
      "," +
      Math.round(74 + i * 1.8) +
      "," +
      Math.round(123 + i * 1.65) +
      ")",
  );
  let raf = 0;
  return {
    mode: "canvas",
    paint(view) {
      cancelAnimationFrame(raf);
      const w = canvas.width,
        h = canvas.height;
      const m = camera(view.yaw, view.pitch);
      const k = (0.43 * Math.min(w, h) * view.zoom) / mesh.radius;
      for (let i = 0; i < d.length; i += 3) {
        const x = d[i],
          y = d[i + 1],
          z = d[i + 2];
        p[i] = w / 2 + k * (x * m[0] + y * m[3] + z * m[6]);
        p[i + 1] = h / 2 - k * (x * m[1] + y * m[4] + z * m[7]);
        p[i + 2] = k * (x * m[2] + y * m[5] + z * m[8]);
        if (i % 9 === 6) depth[(i - 6) / 9] = p[i - 4] + p[i - 1] + p[i + 2];
      }
      ids.sort((a, b) => depth[a] - depth[b]);
      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = view.edges ? 1 : 0.75;
      ctx.lineJoin = "round";
      let face = 0;
      function layer() {
        const start = performance.now();
        while (face < ids.length) {
          const i = 9 * ids[face++];
          const a = p[i + 3] - p[i],
            b = p[i + 1] - p[i + 4],
            c = p[i + 5] - p[i + 2],
            x = p[i + 6] - p[i],
            y = p[i + 1] - p[i + 7],
            z = p[i + 8] - p[i + 2];
          const nx = b * z - c * y,
            ny = c * x - a * z,
            nz = a * y - b * x;
          const length = Math.hypot(nx, ny, nz);
          if (!length) continue;
          const amount = Math.max(
            0,
            Math.min(
              1,
              (Math.sign(nz) * (-0.45 * nx + 0.78 * ny + 0.5 * nz)) / length,
            ),
          );
          ctx.fillStyle = shades[Math.round(amount * 63)];
          ctx.beginPath();
          ctx.moveTo(p[i], p[i + 1]);
          ctx.lineTo(p[i + 3], p[i + 4]);
          ctx.lineTo(p[i + 6], p[i + 7]);
          ctx.closePath();
          ctx.fill();
          // Cover antialiasing gaps between adjacent canvas triangles.
          ctx.strokeStyle = view.edges ? "#173a5a" : ctx.fillStyle;
          ctx.stroke();
          if (face % 128 === 0 && performance.now() - start > 10) {
            raf = requestAnimationFrame(layer);
            break;
          }
        }
      }
      layer();
    },
    close() {
      cancelAnimationFrame(raf);
    },
  };
}
export function renderer(
  canvas: HTMLCanvasElement,
  mesh: Projection,
  basic = false,
) {
  const gl = basic
    ? null
    : canvas.getContext("webgl2", {
        alpha: true,
        antialias: true,
        depth: true,
        preserveDrawingBuffer: false,
      });
  return gl ? accelerated(gl, mesh) : software(canvas, mesh);
}
