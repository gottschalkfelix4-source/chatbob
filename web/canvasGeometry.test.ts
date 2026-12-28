import { describe, expect, it } from "vitest";
import {
  bounds,
  fitLabel,
  nextId,
  preview,
  resize,
  translate,
  validShape,
  type Shape,
} from "./boardGeometry";
import { camera, readGeometry, type Mesh } from "./meshRenderer";

const pen: Shape = {
  id: "F1",
  color: "#000000",
  kind: "pen",
  points: [
    [2, 1],
    [202, 301],
    [302, 501],
  ],
  width: 5,
};
const rect: Shape = {
  id: "F2",
  color: "#234efc",
  kind: "rect",
  x: 100,
  y: 120,
  x2: 200,
  y2: 220,
  width: 3,
  fill: false,
};
describe("Whiteboard geometry", () => {
  it("preserves a whole stroke when dragged beyond the edges", () => {
    const moved = translate(pen, 1600, -2200);
    expect(bounds(moved)).toEqual([900, 0, 1200, 500]);
    expect(bounds(pen)).toEqual([2, 1, 302, 501]);
    expect(bounds(resize(moved, [1050, 250]))).toEqual([900, 0, 1050, 250]);
    expect(bounds(resize(rect, [5, 6]))).toEqual([100, 120, 101, 121]);
  });
  it("keeps resized multiline text on the board", () => {
    const label = fitLabel({
      id: "F3",
      color: "#222222",
      kind: "text",
      x: 1199,
      y: 799,
      size: 32,
      text: "Abc\n🛠",
    });
    const bigger = resize(label, [1200, 800]);
    expect(bounds(label)[2]).toBeCloseTo(1200);
    expect(bounds(bigger)[3]).toBeLessThanOrEqual(800);
    expect(bounds(translate(bigger, -2500, -2500)).slice(0, 2)).toEqual([0, 0]);
  });
  it("maintains stacking order and never assigns a pending id twice", () => {
    const ops = [
      { op: "front", target: "F1", value: null },
      { op: "erase", target: "F2", value: null },
    ];
    expect(preview([pen, rect], ops.slice(0, 1))).toEqual([rect, pen]);
    expect(preview([pen, rect], ops)).toEqual([pen]);
    expect(nextId([pen], ops)).toBe("F3");
  });
  it("ignores untrusted draft graphics with invalid values", () => {
    for (const shape of [
      { ...rect, color: "url(file)" },
      { ...pen, points: [[1, NaN]] },
      { ...rect, kind: "image" },
      { ...rect, x: Infinity },
      { ...pen, width: "5" },
    ]) {
      expect(validShape(shape as Shape)).toBe(false);
      expect(
        preview([pen], [{ op: "draw", target: shape.id, value: shape }]),
      ).toEqual([pen]);
    }
  });
});
function sample(values: number[]): Mesh {
  const floats = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, i) => floats.setFloat32(i * 4, value, true));
  return {
    format: "OBJ",
    triangles: 1,
    size: [1, 1, 1],
    area: 0.5,
    positions: btoa(String.fromCharCode(...new Uint8Array(floats.buffer))),
  };
}
describe("3D coordinate safety", () => {
  it("checks packed triangle count, finite numbers and normalization before rendering", () => {
    const coords = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const valid = sample(coords);
    expect(readGeometry(valid).radius).toBe(1);
    expect(() => readGeometry({ ...valid, triangles: 50001 })).toThrow();
    for (const bad of [Infinity, NaN, 1.1])
      expect(() => readGeometry(sample([bad, ...coords.slice(1)]))).toThrow();
    expect(() => readGeometry(sample(coords.slice(1)))).toThrow();
    expect(() => readGeometry(sample(Array(9).fill(0)))).toThrow();
  });
  it("preserves vector lengths and orthogonal axes through orbit", () => {
    for (const [yaw, pitch] of [
      [0, 0],
      [Math.PI / 2, 0],
      [0, Math.PI / 2],
      [-0.5, -0.45],
      [9.1, -1.2],
    ]) {
      const m = camera(yaw, pitch);
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          const dot = [0, 1, 2].reduce(
            (sum, k) => sum + m[3 * i + k] * m[3 * j + k],
            0,
          );
          expect(dot).toBeCloseTo(i === j ? 1 : 0, 6);
        }
    }
  });
});
