import { expect, test } from "vitest";
import { evaluate, readCalculation } from "./codeCalculation";

const field = {
  id: "price",
  label: "Einzelpreis",
  min: 0,
  max: 100,
  step: 0.5,
  value: 12.5,
};
const other = { ...field, id: "n", label: "Menge", value: 0, step: 1 };
const result = {
  id: "total",
  label: "Gesamtpreis",
  left: "price",
  op: "*",
  right: "n",
  unit: "€",
};
const spec = {
  chatbob: "calculator.v1",
  title: "Beispiel",
  fields: [field, other],
  results: [result],
};
const parse = (opts: object = {}) =>
  readCalculation(JSON.stringify({ ...spec, ...opts }));

test("chains previously computed values and keeps zero values", () => {
  const calc = parse({
    results: [
      result,
      { id: "plus", label: "Mehr", left: "total", op: "+", right: "price" },
    ],
  })!;
  expect(evaluate(calc, ["12.5", "8"])).toEqual([100, 112.5]);
  expect(evaluate(calc, ["0", "8"])).toEqual([0, 0]);
  expect(evaluate(calc, ["12.51", "2"])).toEqual([null, null]);
  expect(evaluate(calc, ["12.5", ""])).toEqual([null, null]);
  expect(evaluate(calc, ["12.5", "-1"])).toEqual([null, null]);
  expect(evaluate(calc, ["12.5", "101"])).toEqual([null, null]);
});

test("no scripts, prototype keys, remote targets, extra fields or implied names", () => {
  for (const invalid of [
    { extra: 1 },
    { url: "https://example.test/" },
    { fields: [field, field] },
    { fields: [{ ...field, id: "__proto__" }, other] },
    { fields: [{ ...field, label: "x\u202e" }, other] },
    { results: [{ ...result, op: "run" }] },
    { results: [{ ...result, left: "total" }] },
    { results: [{ ...result, id: "n" }] },
    { results: [{ ...result, right: "q" }] },
    { results: [{ ...result, script: "1" }] },
    { fields: [{ ...field, step: 0 }, other] },
    { fields: [{ ...field, step: 0.0000001 }, other] },
    { fields: [{ ...field, min: 20 }, other] },
    { results: [] },
    { fields: [] },
  ]) {
    expect(parse(invalid)).toBeNull();
  }
  expect(readCalculation(JSON.stringify(spec) + " ".repeat(16384))).toBeNull();
  expect(readCalculation("{")).toBeNull();
  expect(
    readCalculation('{"__proto__":{},"chatbob":"calculator.v1"}'),
  ).toBeNull();
});

test("undefined results never flow into later calculations", () => {
  const calc = parse({
    results: [
      { ...result, op: "/" },
      { ...result, id: "plus", left: "total", op: "+" },
    ],
  })!;
  expect(evaluate(calc, ["12.5", "0"])).toEqual([null, null]);
  expect(evaluate(calc, ["12.5", "2"])).toEqual([6.25, 8.25]);
});
