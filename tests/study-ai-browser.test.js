import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readHtmlActivity } from "../server/study-ai/html-activity.js";

const browser = process.env.STUDY_BROWSER_EXECUTABLE;

test("the study viewer runs a quiz and an adjustable simulation in isolated browser frames", { skip: !browser }, async t => {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({ configFile: false, logLevel: "silent", esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  t.after(() => vite.close());
  const { default: GeneratedLab } = await vite.ssrLoadModule("/src/pages/GeneratedLab.jsx");
  function renderActivity(title, controls, exercise) {
    const lab = readHtmlActivity(`<!doctype html><html><head><title>${title}</title></head><body>${controls}<output></output>
      <script>
        const output = document.querySelector('output');
        ${exercise}
        let isolated = false;
        try { void parent.document; } catch { isolated = true; }
        fetch('/frame-resource').then(() => false, () => true).then(blocked => {
          top.postMessage({ title: document.title, value: output.value, isolated, blocked }, '*');
        });
      </script></body></html>`);
    return renderToStaticMarkup(createElement(GeneratedLab, { lab }));
  }
  const quiz = renderActivity("Quiz", "<button>Zero</button>", `
    const choice = document.querySelector('button');
    choice.onclick = () => output.value = 'Score 1/1';
    choice.click();`);
  const simulation = renderActivity("Simulation", '<input type="range" min="1" max="8" value="1">', `
    const hours = document.querySelector('input');
    hours.oninput = () => output.value = (Number(hours.value) * 3) + ' km';
    hours.value = '4';
    hours.dispatchEvent(new Event('input'));`);
  const page = `<!doctype html><output id="result"></output><script>
    const results = [];
    addEventListener('message', event => {
      const data = event.data;
      if (event.origin === 'null' && data.isolated && data.blocked) results.push(data.title + '=' + data.value);
      document.querySelector('#result').textContent = results.sort().join('|');
    });
  </script>${quiz}${simulation}`;
  let resourceRequests = 0;
  const server = createServer((req, res) => {
    if (req.url === "/frame-resource") resourceRequests++;
    res.writeHead(req.url === "/" ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/" ? page : "");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const temp = resolve(tmpdir());
  const profile = await mkdtemp(join(temp, "paystud-browser-"));
  t.after(async () => {
    assert.equal(dirname(resolve(profile)), temp);
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  });
  const { stdout } = await promisify(execFile)(browser, ["--headless", "--disable-gpu", "--disable-extensions",
    "--disable-background-networking", "--no-first-run", "--user-data-dir=" + profile,
    "--virtual-time-budget=5000", "--dump-dom", "http://127.0.0.1:" + server.address().port + "/"],
    { windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(/<output id="result">([^<]*)<\/output>/.exec(stdout)?.[1], "Quiz=Score 1/1|Simulation=12 km");
  assert.equal(resourceRequests, 0);
});
