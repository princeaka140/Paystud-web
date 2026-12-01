import { useEffect, useRef, useState } from "react";
import Icon from "../icons.jsx";
import PaidStudyGenerator, { StudyCharge } from "../PaidStudyGenerator.jsx";
import GeneratedLab from "./GeneratedLab.jsx";
import { recordStudyActivity } from "../studyProgress.js";

const G = 9.81;
const makeId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const DEFAULTS = { angle: 45, velocity: 25, water: 100, stock: 1, growth: 8, start: 100 };

const SIMS = {
  projectile: {
    subject: "Physics",
    label: "Projectile motion",
    icon: "arc",
    tone: "blue",
    blurb: "Launch angle and speed vs. range.",
    desc: "Explore how launch speed and angle shape a projectile's flight (idealised, no air resistance).",
    presets: [
      { label: "Max range", values: { angle: 45, velocity: 25 } },
      { label: "High arc", values: { angle: 75, velocity: 25 } },
      { label: "Flat shot", values: { angle: 20, velocity: 25 } },
    ],
  },
  dilution: {
    subject: "Chemistry",
    label: "Dilution",
    icon: "flask",
    tone: "violet",
    blurb: "Add water to a stock solution.",
    desc: "Dilute 100 mL of stock solution with water and watch the concentration fall (C₂ = C₁ · V₁ / V₂).",
    presets: [
      { label: "1 : 1", values: { water: 100 } },
      { label: "1 : 4", values: { water: 400 } },
      { label: "1 : 9", values: { water: 900 } },
    ],
  },
  population: {
    subject: "Biology",
    label: "Population growth",
    icon: "dna",
    tone: "green",
    blurb: "Compounding growth over generations.",
    desc: "Model a population that grows by a steady percentage each generation.",
    presets: [
      { label: "Slow · 3%", values: { growth: 3 } },
      { label: "Steady · 8%", values: { growth: 8 } },
      { label: "Rapid · 15%", values: { growth: 15 } },
    ],
  },
};

const niceMax = (v) => {
  const e = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 4, 8, 10].find((step) => v / e <= step) * e;
};

/* Drives a 0 → 1 animation. Any parameter change snaps back to the finished state. */
function useRun(resetKey) {
  const [progress, setProgress] = useState(1);
  const raf = useRef(0);
  const stop = () => cancelAnimationFrame(raf.current);
  useEffect(() => {
    stop();
    setProgress(1);
    return stop;
  }, [resetKey]);
  const run = (ms) => {
    stop();
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return setProgress(1);
    const t0 = performance.now();
    setProgress(0);
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      setProgress(p);
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  return { progress, run, running: progress < 1 };
}

function Slider({ id, label, unit, min, max, step = 1, value, onChange }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <div className="slider-top">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="num">{value}<small>{unit}</small></output>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} style={{ "--pct": `${pct}%` }}
        onChange={(e) => onChange(Number(e.target.value))} />
      <div className="slider-scale"><span>{min}{unit}</span><span>{max}{unit}</span></div>
    </div>
  );
}

function Readouts({ items }) {
  return (
    <dl className="readouts">
      {items.map(([label, value, unit]) => (
        <div className="readout" key={label}>
          <dt>{label}</dt>
          <dd className="num">{value}<small>{unit}</small></dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------- stages ---------- */

function ProjectileStage({ params, progress }) {
  const { angle, velocity } = params;
  const th = (angle * Math.PI) / 180;
  const vx = velocity * Math.cos(th);
  const vy = velocity * Math.sin(th);
  const T = (2 * vy) / G;
  const R = vx * T;
  const Hm = (vy * vy) / (2 * G);

  const W = 600, H = 320, L = 54, RT = 20, TP = 18, B = 44;
  const X_MAX = 100, Y_MAX = 50;
  const sx = (m) => L + (m / X_MAX) * (W - L - RT);
  const sy = (m) => H - B - (m / Y_MAX) * (H - TP - B);
  const N = 80;
  const pts = Array.from({ length: N + 1 }, (_, i) => {
    const t = (T * i) / N;
    return [vx * t, Math.max(0, vy * t - 0.5 * G * t * t)];
  });
  const toPath = (arr) => arr.map(([x, y], i) => `${i ? "L" : "M"}${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ");
  const k = Math.round(progress * N);
  const ball = pts[k];

  return (
    <>
      <svg className="sim-svg" viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`Projectile launched at ${angle} degrees and ${velocity} metres per second lands ${R.toFixed(1)} metres away`}>
        {[0, 10, 20, 30, 40, 50].map((y) => (
          <g key={`y${y}`}>
            <line className={y === 0 ? "sim-axis" : "sim-grid"} x1={L} x2={W - RT} y1={sy(y)} y2={sy(y)} />
            <text className="sim-tick" x={L - 8} y={sy(y) + 4} textAnchor="end">{y}</text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100].map((x) => (
          <g key={`x${x}`}>
            <line className={x === 0 ? "sim-axis" : "sim-grid"} x1={sx(x)} x2={sx(x)} y1={TP} y2={sy(0)} />
            <text className="sim-tick" x={sx(x)} y={sy(0) + 18} textAnchor="middle">{x}</text>
          </g>
        ))}
        <text className="sim-axis-title" x={(L + W - RT) / 2} y={H - 6} textAnchor="middle">Distance (m)</text>
        <text className="sim-axis-title" transform={`translate(14 ${(TP + sy(0)) / 2}) rotate(-90)`} textAnchor="middle">Height (m)</text>

        <path className="sim-path-ghost" d={toPath(pts)} />
        <path className="sim-path" d={toPath(pts.slice(0, k + 1))} />

        <line className="sim-guide" x1={sx(R / 2)} x2={sx(R / 2)} y1={sy(Hm)} y2={sy(0)} />
        <circle className="sim-marker" cx={sx(R / 2)} cy={sy(Hm)} r="4" />
        <text className="sim-label" x={sx(R / 2)} y={sy(Hm) - 10} textAnchor="middle">Peak {Hm.toFixed(1)} m</text>
        <circle className="sim-target" cx={sx(R)} cy={sy(0)} r="5" />
        <text className="sim-label" x={sx(R)} y={sy(0) - 12} textAnchor="middle">{R.toFixed(1)} m</text>

        <circle className="sim-ball" cx={sx(ball[0])} cy={sy(ball[1])} r="7" />
      </svg>
      <Readouts items={[["Range", R.toFixed(1), " m"], ["Peak height", Hm.toFixed(1), " m"], ["Flight time", T.toFixed(2), " s"]]} />
    </>
  );
}

function DilutionStage({ params, progress }) {
  const { water, stock } = params;
  const w = water * progress;
  const conc = (stock * 100) / (100 + w);
  const total = 100 + w;
  const finalConc = (stock * 100) / (100 + water);

  const W = 600, H = 320;
  const bx = 70, bw = 150, bottom = 272, bh = 230;
  const level = (total / 1000) * bh;
  const opacity = 0.14 + 0.72 * (conc / 2);
  const px0 = 308, px1 = W - 24, py0 = 272, py1 = 36;
  const cx = (v) => px0 + (v / 900) * (px1 - px0);
  const cy = (c) => py0 - (c / 2) * (py0 - py1);
  const curve = Array.from({ length: 31 }, (_, i) => {
    const v = i * 30;
    return `${i ? "L" : "M"}${cx(v).toFixed(1)},${cy((stock * 100) / (100 + v)).toFixed(1)}`;
  }).join(" ");

  return (
    <>
      <svg className="sim-svg" viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`Diluted solution is ${finalConc.toFixed(2)} molar after adding ${water} millilitres of water`}>
        <defs>
          <clipPath id="beaker-clip"><path d="M70 36 V262 Q70 272 80 272 H210 Q220 272 220 262 V36 Z" /></clipPath>
        </defs>
        <g clipPath="url(#beaker-clip)">
          <rect className="sim-liquid" x={bx} y={bottom - level} width={bw} height={level} style={{ opacity }} />
        </g>
        <line className="sim-liquid-top" x1={bx} x2={bx + bw} y1={bottom - level} y2={bottom - level} />
        <path className="sim-beaker" d="M70 36 V262 Q70 272 80 272 H210 Q220 272 220 262 V36" />
        {[250, 500, 750, 1000].map((v) => {
          const y = bottom - (v / 1000) * bh;
          return (
            <g key={v}>
              <line className="sim-axis" x1={bx} x2={bx + 14} y1={y} y2={y} />
              <text className="sim-tick" x={bx - 8} y={y + 4} textAnchor="end">{v} mL</text>
            </g>
          );
        })}
        <text className="sim-label" x={bx + bw / 2} y={Math.min(bottom - 10, bottom - level + 22)} textAnchor="middle">{conc.toFixed(2)} M</text>

        {[0, 0.5, 1, 1.5, 2].map((c) => (
          <g key={`c${c}`}>
            <line className={c === 0 ? "sim-axis" : "sim-grid"} x1={px0} x2={px1} y1={cy(c)} y2={cy(c)} />
            <text className="sim-tick" x={px0 - 8} y={cy(c) + 4} textAnchor="end">{c.toFixed(1)}</text>
          </g>
        ))}
        {[0, 300, 600, 900].map((v) => (
          <g key={`v${v}`}>
            <line className="sim-grid" x1={cx(v)} x2={cx(v)} y1={py1} y2={py0} />
            <text className="sim-tick" x={cx(v)} y={py0 + 18} textAnchor="middle">{v}</text>
          </g>
        ))}
        <text className="sim-axis-title" x={(px0 + px1) / 2} y={H - 6} textAnchor="middle">Water added (mL)</text>
        <text className="sim-axis-title" transform={`translate(256 ${(py0 + py1) / 2}) rotate(-90)`} textAnchor="middle">Concentration (M)</text>
        <path className="sim-path" d={curve} />
        <line className="sim-guide" x1={cx(w)} x2={cx(w)} y1={cy(conc)} y2={py0} />
        <circle className="sim-ball" cx={cx(w)} cy={cy(conc)} r="7" />
      </svg>
      <Readouts items={[["Final concentration", finalConc.toFixed(2), " M"], ["Total volume", 100 + water, " mL"], ["Dilution factor", `×${((100 + water) / 100).toFixed(1)}`, ""]]} />
    </>
  );
}

function PopulationStage({ params, progress }) {
  const { growth, start } = params;
  const r = growth / 100;
  const GEN = 8;
  const at = (g) => start * (1 + r) ** g;
  const final = at(GEN);
  const yMax = niceMax(final * 1.05);

  const W = 600, H = 320, L = 64, RT = 24, TP = 18, B = 44;
  const sx = (g) => L + (g / GEN) * (W - L - RT);
  const sy = (v) => H - B - (v / yMax) * (H - TP - B);
  const cur = progress * GEN;
  const whole = Math.floor(cur);
  const series = Array.from({ length: whole + 1 }, (_, g) => [g, at(g)]);
  if (cur > whole) series.push([cur, at(cur)]);
  const line = series.map(([g, v], i) => `${i ? "L" : "M"}${sx(g).toFixed(1)},${sy(v).toFixed(1)}`).join(" ");
  const area = `${line} L${sx(series[series.length - 1][0]).toFixed(1)},${sy(0)} L${sx(0)},${sy(0)} Z`;
  const last = series[series.length - 1];

  return (
    <>
      <svg className="sim-svg" viewBox={`0 0 ${W} ${H}`} role="img"
        aria-label={`Population grows from ${start} to ${Math.round(final)} over ${GEN} generations at ${growth} percent per generation`}>
        {[0, 1, 2, 3, 4].map((i) => {
          const v = (i * yMax) / 4;
          return (
            <g key={`y${i}`}>
              <line className={i === 0 ? "sim-axis" : "sim-grid"} x1={L} x2={W - RT} y1={sy(v)} y2={sy(v)} />
              <text className="sim-tick" x={L - 8} y={sy(v) + 4} textAnchor="end">{Math.round(v)}</text>
            </g>
          );
        })}
        {Array.from({ length: GEN + 1 }, (_, g) => (
          <text className="sim-tick" key={`x${g}`} x={sx(g)} y={sy(0) + 18} textAnchor="middle">{g}</text>
        ))}
        <text className="sim-axis-title" x={(L + W - RT) / 2} y={H - 6} textAnchor="middle">Generation</text>
        <text className="sim-axis-title" transform={`translate(14 ${(TP + sy(0)) / 2}) rotate(-90)`} textAnchor="middle">Population</text>
        <path className="sim-area" d={area} />
        <path className="sim-path" d={line} />
        {series.filter(([g]) => Number.isInteger(g)).map(([g, v]) => (
          <circle className="sim-marker" key={g} cx={sx(g)} cy={sy(v)} r="3.5" />
        ))}
        <circle className="sim-ball" cx={sx(last[0])} cy={sy(last[1])} r="7" />
      </svg>
      <Readouts items={[["After 8 generations", Math.round(final).toLocaleString(), " organisms"], ["Growth factor", `×${(final / start).toFixed(2)}`, ""], ["Doubling time", (Math.log(2) / Math.log(1 + r)).toFixed(1), " generations"]]} />
    </>
  );
}

/* ---------- board ---------- */

function PracticeLabs({ community, saveCommunity, ownerKey }) {
  const [type, setType] = useState("projectile");
  const [params, setParams] = useState(DEFAULTS);
  const [notice, setNotice] = useState("");
  const sim = SIMS[type];
  const { progress, run, running } = useRun(JSON.stringify([type, params]));
  const set = (key) => (value) => { setNotice(""); setParams((p) => ({ ...p, [key]: value })); };

  const duration = () => {
    if (type === "projectile") {
      const flight = (2 * params.velocity * Math.sin((params.angle * Math.PI) / 180)) / G;
      return Math.min(4200, Math.max(1500, flight * 600));
    }
    return type === "dilution" ? 2200 : 2600;
  };

  const summary = {
    projectile: `${params.angle}° at ${params.velocity} m/s`,
    dilution: `${params.stock} M stock, +${params.water} mL water`,
    population: `${params.start} start, ${params.growth}% growth`,
  }[type];

  const saveExperiment = () => {
    const lab = { id: makeId(), title: `${sim.label} · ${summary}`, type, params: { ...params }, ownerKey, createdAt: Date.now() };
    saveCommunity({ ...community, labs: [lab, ...community.labs] });
    setNotice("Experiment saved on this device.");
  };
  const openLab = (lab) => { setNotice(""); setType(lab.type); setParams({ ...DEFAULTS, ...(lab.params || {}) }); };
  const deleteLab = (lab) => saveCommunity({ ...community, labs: community.labs.filter((item) => item.id !== lab.id) });
  const presetActive = (preset) => Object.entries(preset.values).every(([key, value]) => params[key] === value);
  const saved = community.labs.filter((lab) => SIMS[lab.type]);

  return (
    <section className="surface lab">
      <div className="lab-head">
        <div><p className="eyebrow">PRACTICE THE CONCEPT</p><h2>Simulation labs</h2></div>
        <span className="study-count">{saved.length} saved</span>
      </div>

      <div className="sim-picker" role="group" aria-label="Choose a simulation">
        {Object.entries(SIMS).map(([key, item]) => (
          <button type="button" key={key} className={`sim-card${type === key ? " is-selected" : ""}`} aria-pressed={type === key} onClick={() => setType(key)}>
            <span className={`tile-icon tone-${item.tone}`}><Icon name={item.icon} size={20} /></span>
            <span className="sim-card-copy">
              <small>{item.subject}</small>
              <strong>{item.label}</strong>
              <span>{item.blurb}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="lab-workspace">
        <aside className="lab-controls" aria-label="Parameters">
          <p className="eyebrow">PARAMETERS</p>
          {type === "projectile" && (
            <>
              <Slider id="lab-angle" label="Launch angle" unit="°" min={5} max={85} value={params.angle} onChange={set("angle")} />
              <Slider id="lab-velocity" label="Launch speed" unit=" m/s" min={5} max={30} value={params.velocity} onChange={set("velocity")} />
            </>
          )}
          {type === "dilution" && (
            <>
              <Slider id="lab-stock" label="Stock concentration" unit=" M" min={0.5} max={2} step={0.1} value={params.stock} onChange={set("stock")} />
              <Slider id="lab-water" label="Water added" unit=" mL" min={0} max={900} step={10} value={params.water} onChange={set("water")} />
              <p className="lab-note">Stock volume is fixed at 100 mL.</p>
            </>
          )}
          {type === "population" && (
            <>
              <Slider id="lab-start" label="Starting population" unit="" min={50} max={500} step={10} value={params.start} onChange={set("start")} />
              <Slider id="lab-growth" label="Growth per generation" unit="%" min={1} max={20} value={params.growth} onChange={set("growth")} />
            </>
          )}

          <p className="eyebrow lab-presets-label">PRESETS</p>
          <div className="chip-row">
            {sim.presets.map((preset) => (
              <button type="button" key={preset.label} className={`chip${presetActive(preset) ? " is-active" : ""}`}
                onClick={() => { setNotice(""); setParams((p) => ({ ...p, ...preset.values })); }}>{preset.label}</button>
            ))}
          </div>

          <div className="lab-actions">
            <button className="btn btn-primary btn-block" disabled={running} onClick={() => { setNotice(""); recordStudyActivity(ownerKey); run(duration()); }}>
              <Icon name="play" size={14} /> {running ? "Running…" : "Run simulation"}
            </button>
            <div className="lab-actions-row">
              <button className="btn" onClick={() => { setNotice(""); setParams(DEFAULTS); }}><Icon name="reset" size={15} /> Reset</button>
              <button className="btn" onClick={saveExperiment}><Icon name="save" size={15} /> Save</button>
            </div>
            {notice && <p className="mint lab-notice" role="status">{notice}</p>}
          </div>
        </aside>

        <div className="lab-stage">
          <div className="lab-stage-head">
            <div><h3>{sim.label}</h3><p className="muted">{sim.desc}</p></div>
            <span className={`badge badge-${sim.tone}`}>{sim.subject}</span>
          </div>
          {type === "projectile" && <ProjectileStage params={params} progress={progress} />}
          {type === "dilution" && <DilutionStage params={params} progress={progress} />}
          {type === "population" && <PopulationStage params={params} progress={progress} />}
        </div>
      </div>

      <div className="lab-saved">
        <div className="sec-head"><h3>Saved experiments</h3><span className="count-pill">{saved.length}</span></div>
        {saved.length === 0 ? (
          <p className="muted">Save a setup to reopen it later. Experiments stay on this device.</p>
        ) : (
          <ul className="saved-list">
            {saved.map((lab) => (
              <li key={lab.id}>
                <span className={`tile-icon tone-${SIMS[lab.type].tone}`}><Icon name={SIMS[lab.type].icon} size={16} /></span>
                <div>
                  <strong>{lab.title}</strong>
                  <small>{SIMS[lab.type].subject} · {new Date(lab.createdAt).toLocaleDateString([], { dateStyle: "medium" })}</small>
                </div>
                <button className="btn btn-sm" onClick={() => openLab(lab)}>Open</button>
                <button className="btn btn-sm btn-danger btn-icon" onClick={() => deleteLab(lab)} aria-label={`Delete ${lab.title}`}><Icon name="trash" size={15} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export default function SimulationBoard(props) {
  const [generated, setGenerated] = useState(null);
  return <div className="study-labs">
    {generated
      ? <><StudyCharge receipt={generated.receipt} /><GeneratedLab key={generated.id} lab={generated.lab} onBack={() => setGenerated(null)} onRun={() => recordStudyActivity(props.ownerKey)} /></>
      : <PaidStudyGenerator kind="simulation" onResult={(lab, id, receipt) => setGenerated({ lab, id, receipt })} />}
    <details className="practice-labs"><summary>Free practice labs and saved setups</summary><PracticeLabs {...props} /></details>
  </div>;
}
