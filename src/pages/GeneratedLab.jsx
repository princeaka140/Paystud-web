import { useEffect, useMemo, useState } from "react";
import { simulate, SIMULATION_STEPS } from "../../shared/studySimulation.js";
import { activityFrameDocument } from "../../shared/studyActivityFrame.js";
import Icon from "../icons.jsx";

const display = n => Number(n.toPrecision(5)).toLocaleString(undefined, { maximumSignificantDigits: 5 });

export default function GeneratedLab(props) {
  return props.lab.format === "html" ? <HtmlActivity {...props} /> : <NumericalLab {...props} />;
}

function HtmlActivity({ lab, onBack, onRun }) {
  const [run, setRun] = useState(0);
  const document = useMemo(() => activityFrameDocument(lab.html), [lab.html]);
  return <section className="surface generated-lab">
    <div className="lab-head">
      <h2>{lab.title}</h2>
      <div className="activity-actions">
        <button type="button" className="btn btn-sm" onClick={() => setRun(value => value + 1)}><Icon name="reset" size={15} />Restart</button>
        <button type="button" className="btn btn-sm" onClick={onBack}>My labs</button>
      </div>
    </div>
    <iframe key={run} className="activity-frame" title={lab.title} sandbox="allow-scripts" referrerPolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'" srcDoc={document} onLoad={onRun} />
  </section>;
}

function NumericalLab({ lab, onBack, onRun }) {
  const [controls, setControls] = useState({});
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState(0);
  const result = useMemo(() => {
    try { return { samples: simulate(lab, controls) }; }
    catch (error) { return { error: error.message }; }
  }, [lab, controls]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => setFrame(i => Math.min(i + 2, SIMULATION_STEPS)), 32);
    return () => window.clearInterval(timer);
  }, [playing]);
  useEffect(() => { if (frame === SIMULATION_STEPS) setPlaying(false); }, [frame]);
  const variable = lab.variables[selected];
  const chart = useMemo(() => {
    if (!result.samples) return null;
    const values = result.samples.map(s => s.values[selected]);
    const min = Math.min(...values), max = Math.max(...values);
    const pad = (max - min || Math.abs(max) || 1) * .08;
    const low = min - pad, high = max + pad;
    const y = value => 170 - 146 * (value - low) / (high - low);
    const x = i => 58 + 426 * i / SIMULATION_STEPS;
    const points = values.map((v, i) => [x(i), y(v)]);
    return { points, line: points.map(p => p.join(",")).join(" "), low, high };
  }, [result, selected]);
  function toggle() {
    if (!playing) { if (frame === SIMULATION_STEPS) setFrame(0); onRun(); }
    setPlaying(!playing);
  }
  return <section className="surface generated-lab">
    <div className="lab-head"><div><h2>{lab.title}</h2><p className="muted">{lab.description}</p></div><button className="btn btn-sm" type="button" onClick={onBack}>My labs</button></div>
    <div className="lab-workspace">
      <aside className="lab-controls">
        <h3>Experiment controls</h3>
        {lab.parameters.map(p => <div className="slider" key={p.key}>
          <div className="slider-top"><label htmlFor={`condition-${p.key}`}>{p.label}</label><output htmlFor={`condition-${p.key}`}>{display(controls[p.key] ?? p.initial)} {p.unit}</output></div>
          <input id={`condition-${p.key}`} type="range" min={p.min} max={p.max} step={p.step} value={controls[p.key] ?? p.initial}
            style={{ "--pct": 100 * ((controls[p.key] ?? p.initial) - p.min) / (p.max - p.min) + "%" }}
            onChange={e => { setPlaying(false); setFrame(0); setControls({ ...controls, [p.key]: Number(e.target.value) }); }} />
        </div>)}
        <button className="btn btn-primary" type="button" disabled={!chart} onClick={toggle}>{playing ? "Pause" : "Run experiment"}</button>
        <button className="btn" type="button" onClick={() => { setPlaying(false); setFrame(0); setControls({}); }}><Icon name="reset" size={15} />Reset conditions</button>
      </aside>
      <div className="lab-stage">
        {result.error ? <p className="coral" role="alert">{result.error}</p> : <>
          <label>Plot variable<select value={selected} onChange={e => setSelected(Number(e.target.value))}>{lab.variables.map((v, i) => <option key={v.key} value={i}>{v.label} {v.unit && `(${v.unit})`}</option>)}</select></label>
          <svg className="sim-svg" viewBox="0 0 510 210" role="img" aria-label={`${variable.label} versus time in ${lab.timeUnit}`}>
            {[0, 1, 2].map(i => <g key={i}><line className="sim-grid" x1="58" x2="484" y1={24 + i * 73} y2={24 + i * 73} />
              <text className="sim-tick" x="52" y={28 + i * 73} textAnchor="end">{display(chart.high - i * (chart.high - chart.low) / 2)}</text></g>)}
            <polyline className="sim-path-ghost" points={chart.line} /><polyline className="sim-path" points={chart.points.slice(0, frame + 1).map(p => p.join(",")).join(" ")} />
            <circle className="sim-ball" cx={chart.points[frame][0]} cy={chart.points[frame][1]} r="5" />
            <text className="sim-tick" x="58" y="188">0</text><text className="sim-tick" x="484" y="188" textAnchor="end">{display(lab.duration)}</text>
            <text className="sim-axis-title" x="270" y="202" textAnchor="middle">Time ({lab.timeUnit})</text>
          </svg>
          <label>Elapsed time · {display(result.samples[frame].t)} {lab.timeUnit}
            <input type="range" min="0" max={SIMULATION_STEPS} value={frame} onChange={e => { setPlaying(false); setFrame(Number(e.target.value)); }} /></label>
          <dl className="readouts">{lab.variables.map((v, i) => <div className="readout" key={v.key}><dt>{v.label}</dt><dd>{display(result.samples[frame].values[i])}<small> {v.unit}</small></dd></div>)}</dl>
        </>}
        <p className="experiment-challenge"><strong>Try it</strong> {lab.challenge}</p>
      </div>
    </div>
  </section>;
}
