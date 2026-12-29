// A closed data format, never a script language. Only earlier named numbers are operands.
type Field = {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
};
type Result = {
  id: string;
  label: string;
  left: string;
  right: string;
  op: "+" | "-" | "*" | "/";
  unit?: string;
};
export type Calculation = {
  chatbob: "calculator.v1";
  title: string;
  fields: Field[];
  results: Result[];
};
function object(
  value: unknown,
  keys: string,
): value is Record<string, unknown> {
  const names = keys.split(" ");
  return (
    typeof value === "object" &&
    !!value &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => names.includes(k))
  );
}
function label(value: unknown, max = 90) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= max &&
    !/[\p{Cc}\p{Cf}]/u.test(value)
  );
}
function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e9;
}
export function readCalculation(source: string): Calculation | null {
  if (source.length > 16384) return null;
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (
    !object(value, "chatbob title fields results") ||
    value.chatbob !== "calculator.v1" ||
    !label(value.title) ||
    !Array.isArray(value.fields) ||
    !value.fields.length ||
    value.fields.length > 12 ||
    !Array.isArray(value.results) ||
    !value.results.length ||
    value.results.length > 12
  )
    return null;
  const ids = new Set<string>();
  const fresh = (id: unknown): id is string =>
    typeof id === "string" && /^[a-z][a-z0-9_]{0,29}$/.test(id) && !ids.has(id);
  for (const f of value.fields) {
    if (
      !object(f, "id label min max step value") ||
      !fresh(f.id) ||
      !label(f.label) ||
      !finite(f.min) ||
      !finite(f.max) ||
      !finite(f.step) ||
      !finite(f.value) ||
      f.min >= f.max ||
      f.value < f.min ||
      f.value > f.max ||
      f.step < 0.000001 ||
      (f.max - f.min) / f.step > 1e7 ||
      f.step > f.max - f.min ||
      Math.abs(
        (f.value - f.min) / f.step - Math.round((f.value - f.min) / f.step),
      ) > 1e-5
    )
      return null;
    ids.add(f.id);
  }
  for (const r of value.results) {
    if (
      !object(r, "id label left right op unit") ||
      !fresh(r.id) ||
      !label(r.label) ||
      typeof r.left !== "string" ||
      !ids.has(r.left) ||
      typeof r.right !== "string" ||
      !ids.has(r.right) ||
      typeof r.op !== "string" ||
      !["+", "-", "*", "/"].includes(r.op) ||
      (r.unit !== undefined && !label(r.unit, 16))
    )
      return null;
    ids.add(r.id);
  }
  return value as Calculation;
}
export function evaluate(spec: Calculation, values: string[]) {
  const numbers = new Map<string, number>();
  for (const [i, f] of spec.fields.entries()) {
    const n = Number(values[i]);
    const units = (n - f.min) / f.step;
    if (
      values[i]?.trim() &&
      finite(n) &&
      n >= f.min &&
      n <= f.max &&
      Math.abs(units - Math.round(units)) <= 1e-5
    )
      numbers.set(f.id, n);
  }
  return spec.results.map((r) => {
    const a = numbers.get(r.left),
      b = numbers.get(r.right);
    if (a === undefined || b === undefined || (r.op === "/" && b === 0))
      return null;
    const value =
      r.op === "+"
        ? a + b
        : r.op === "-"
          ? a - b
          : r.op === "*"
            ? a * b
            : a / b;
    if (!Number.isFinite(value) || Math.abs(value) > 1e15) return null;
    numbers.set(r.id, value);
    return value;
  });
}
