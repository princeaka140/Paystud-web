// Generated labs describe differential equations using bounded, whitespace-separated postfix expressions.
const binary = new Map([["+", (a, b) => a + b], ["-", (a, b) => a - b], ["*", (a, b) => a * b], ["/", (a, b) => a / b],
  ["^", Math.pow], ["min", Math.min], ["max", Math.max]]);
const unary = new Map([["sin", Math.sin], ["cos", Math.cos], ["exp", Math.exp], ["log", Math.log], ["sqrt", Math.sqrt], ["abs", Math.abs], ["neg", a => -a]]);
const numeric = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const bounded = n => Number.isFinite(n) && Math.abs(n) <= 1e12;
export class SimulationError extends Error {}

function compile(expression, names) {
  if (typeof expression !== "string" || expression.length > 300) throw new SimulationError("A simulation equation is invalid or too long.");
  const tokens = expression.trim().split(/\s+/);
  if (tokens.length > 64) throw new SimulationError("A simulation equation exceeds the supported number of terms.");
  let depth = 0;
  const operations = tokens.map(token => {
    if (names.has(token)) { depth++; return (stack, values) => stack.push(values[token]); }
    if (numeric.test(token) && bounded(Number(token))) {
      const value = Number(token);
      depth++;
      return stack => stack.push(value);
    }
    if (binary.has(token) && depth >= 2) {
      depth--;
      const op = binary.get(token);
      return stack => { const b = stack.pop(); stack.push(op(stack.pop(), b)); };
    }
    if (unary.has(token) && depth >= 1) {
      const op = unary.get(token);
      return stack => stack.push(op(stack.pop()));
    }
    throw new SimulationError("A simulation equation uses an unknown name or has its operands in the wrong order.");
  });
  if (depth !== 1) throw new SimulationError("A simulation equation is incomplete.");
  return values => {
    const stack = [];
    for (const operation of operations) {
      operation(stack, values);
      if (!bounded(stack[stack.length - 1])) throw new SimulationError("A simulation equation exceeds its numeric range at these settings.");
    }
    return stack[0];
  };
}

export const SIMULATION_STEPS = 240;
export function simulate(lab, adjustments = {}) {
  if (!lab || !Array.isArray(lab.parameters) || !Array.isArray(lab.variables) ||
      lab.parameters.length < 1 || lab.parameters.length > 4 || lab.variables.length < 1 || lab.variables.length > 3 ||
      !Number.isFinite(lab.duration) || lab.duration <= 0 || lab.duration > 10000) throw new SimulationError("The simulation has an unsupported duration or number of controls or variables.");
  const names = new Set(["t"]);
  const values = Object.create(null);
  const addKey = key => {
    if (!/^[a-z][a-z0-9_]{0,15}$/.test(key) || names.has(key) || binary.has(key) || unary.has(key) || key in Object.prototype) throw new SimulationError("The simulation uses an invalid, reserved, or duplicate variable name.");
    names.add(key);
  };
  for (const p of lab.parameters) {
    addKey(p.key);
    const value = adjustments[p.key] ?? p.initial;
    if (![p.min, p.max, p.initial, p.step, value].every(bounded) || p.min >= p.max || p.step <= 0 || p.step > p.max - p.min ||
        p.initial < p.min || p.initial > p.max || value < p.min || value > p.max) throw new SimulationError("A simulation control has an invalid range, starting value, or step.");
    values[p.key] = value;
  }
  values.t = 0;
  let state = lab.variables.map(v => compile(v.initial, names)(values));
  for (const v of lab.variables) addKey(v.key);
  const rates = lab.variables.map(v => compile(v.rate, names));
  const dt = lab.duration / SIMULATION_STEPS;
  const derivatives = (t, current) => {
    values.t = t;
    lab.variables.forEach((v, i) => { values[v.key] = current[i]; });
    return rates.map(rate => rate(values));
  };
  const advance = (s, k, delta) => s.map((v, i) => v + k[i] * delta);
  const samples = [{ t: 0, values: state }];
  for (let i = 0; i < SIMULATION_STEPS; i++) {
    const t = dt * i;
    const a = derivatives(t, state);
    const b = derivatives(t + dt / 2, advance(state, a, dt / 2));
    const c = derivatives(t + dt / 2, advance(state, b, dt / 2));
    const d = derivatives(t + dt, advance(state, c, dt));
    state = state.map((v, j) => v + dt * (a[j] + 2 * b[j] + 2 * c[j] + d[j]) / 6);
    if (!state.every(bounded)) throw new SimulationError("The simulation becomes numerically unstable at these settings.");
    samples.push({ t: (i + 1) * dt, values: state });
  }
  return samples;
}
