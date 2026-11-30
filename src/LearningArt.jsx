import { useEffect, useRef } from "react";

// A shared, resolution-independent illustration for the learning and wallet screens.
const INK = "#20334f";

function shape(ctx, path, fill, stroke = INK, width = 1.8) {
  const outline = new Path2D(path);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(outline);
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke(outline);
  }
}

function polygon(ctx, points, fill, stroke = INK, width = 1.8) {
  shape(ctx, `M${points.map(([x, y]) => `${x},${y}`).join(" L")} Z`, fill, stroke, width);
}

function between(a, b, fraction, down = 0) {
  return [a[0] + (b[0] - a[0]) * fraction, a[1] + (b[1] - a[1]) * fraction + down];
}

function drawBook(ctx, { corners, depth, cover, spine, edge, foil, ribbon }) {
  const [left, back, right, front] = corners;
  const lower = corners.map(([x, y]) => [x, y + depth]);
  polygon(ctx, lower, edge);

  // The paper block is inset from the two hard covers.
  const paperLeft = between(front, right, 0.015);
  const paperRight = between(front, right, 0.983);
  const paper = (end, y) => [end[0], end[1] + y];
  polygon(ctx, [paper(paperLeft, 2), paper(paperRight, 2), paper(paperRight, depth - 3), paper(paperLeft, depth - 3)], "#fff3dc");
  for (let offset = 6; offset < depth - 4; offset += 3.5) {
    const a = between(paperLeft, paperRight, 0.03 + (offset % 4) * 0.025, offset);
    const b = between(paperLeft, paperRight, 0.95 - (offset % 3) * 0.03, offset);
    shape(ctx, `M${a} L${b}`, null, "#b2a49e", 0.85);
  }

  polygon(ctx, [left, front, lower[3], lower[0]], spine);
  const insetLeft = between(left, front, 0.018, depth - 3);
  const insetRight = between(left, front, 0.985, depth - 3);
  shape(ctx, `M${insetLeft} L${insetRight}`, null, edge, 1.2);
  for (const fraction of [0.077, 0.098, 0.89, 0.911]) {
    const from = between(left, front, fraction, 2);
    const to = between(left, front, fraction, depth - 3);
    shape(ctx, `M${from} Q${from[0] - 2},${from[1] + depth / 2} ${to}`, null, foil, 1.6);
  }
  polygon(ctx, corners.map(([x, y]) => [x, y + 3.5]), edge);
  polygon(ctx, [left, back, right, front], cover);
  const hingeA = between(left, back, 0.085);
  const hingeB = between(front, right, 0.085);
  shape(ctx, `M${hingeA} L${hingeB}`, null, edge, 1.4);
  if (ribbon) {
    const a = between(front, right, 0.30, depth * 0.45);
    const b = between(front, right, 0.39, depth * 0.45);
    polygon(ctx, [a, b, [b[0] + 8, b[1] + 29], [a[0] + 14, a[1] + 21], [a[0] + 7, a[1] + 32]], ribbon, INK, 1.3);
  }
}

function sparkle(ctx, x, y, size, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  shape(ctx, "M0,-1 Q0.12,-0.13 0.76,0 Q0.12,0.12 0,1 Q-0.12,0.12 -0.76,0 Q-0.12,-0.13 0,-1Z", fill, null);
  ctx.restore();
}

function drawIllustration(ctx) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // An orbital line connects the books to the little payment token.
  ctx.save();
  ctx.strokeStyle = "#86a4c9";
  ctx.lineWidth = 1.1;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.ellipse(308, 216, 234, 81, -0.34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  shadow.addColorStop(0, "rgba(31, 60, 98, 0.26)");
  shadow.addColorStop(1, "rgba(31, 60, 98, 0)");
  ctx.save();
  ctx.translate(299, 344);
  ctx.scale(188, 30);
  ctx.fillStyle = shadow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();

  drawBook(ctx, {
    corners: [[112, 267], [287, 200], [469, 266], [292, 339]],
    depth: 29, cover: "#799fce", spine: "#355578", edge: "#213f62", foil: "#b6d2f1",
  });
  drawBook(ctx, {
    corners: [[134, 223], [278, 152], [464, 213], [321, 296]],
    depth: 35, cover: "#ffd48b", spine: "#efb96e", edge: "#b48146", foil: "#855d35", ribbon: "#3685e6",
  });
  drawBook(ctx, {
    corners: [[115, 194], [286, 131], [461, 193], [289, 263]],
    depth: 27, cover: "#a0c6ff", spine: "#75a6eb", edge: "#497cb7", foil: "#285995",
  });
  shape(ctx, "M156 195 287 147 428 195 290 249Z", null, "#638fca", 1.1);

  // Mortarboard crown, binding, and embroidered tassel.
  shape(ctx, "M219 115 381 109 372 162 Q367 170 347 175 Q306 187 288 207 Q266 183 224 172Z", "#2859a1");
  shape(ctx, "M219 115 288 151 288 207 Q265 184 224 172Z", "#214579");
  shape(ctx, "M229 167 Q263 177 286 198 M295 195 Q326 172 362 165", null, "#6990cd", 1.15);
  shape(ctx, "M150 102 300 45 447 96 447 103 299 169 150 109Z", "#174f9e");
  shape(ctx, "M150 102 300 44 447 96 299 161Z", "#1769e8");
  shape(ctx, "M160 102 300 48 435 96 299 155Z", null, "#78a9fa", 1.15);
  shape(ctx, "M299 101 Q342 107 388 126 Q396 131 396 146 L396 172", null, INK, 5);
  shape(ctx, "M299 100 Q342 106 388 125 Q395 129 395 146 L395 172", null, "#ffd077", 2.8);
  shape(ctx, "M293 99 Q298 95 305 98 Q308 102 302 104 Q295 106 292 103Z", "#edbc70", INK, 1.2);
  shape(ctx, "M393 173 Q389 178 389 186 L385 199 Q393 205 403 200 L400 180 Q399 172 396 172Z", "#f3b75f");
  shape(ctx, "M392 184 390 198 M396 183 395 199 M397 182 400 198", null, "#ab7544", 1.1);
  shape(ctx, "M391 173 Q395 169 400 173 L400 177 Q395 179 391 176Z", "#ffd282", INK, 1.3);

  ctx.save();
  ctx.translate(479, 165);
  ctx.rotate(-0.32);
  for (const [x, color] of [[4, "#b99053"], [0, "#ffda8f"]]) {
    ctx.beginPath();
    ctx.ellipse(x, 0, 19, 24, 0, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(0, 0, 14.5, 19.5, 0, 0, 2 * Math.PI);
  ctx.strokeStyle = "#b48c50";
  ctx.lineWidth = 1;
  ctx.stroke();
  shape(ctx, "M5 -7 C-7 -14 -11 -2 -1 0 C10 2 5 14 -6 8 M0 -13 0 13", null, "#785a3e", 1.8);
  ctx.restore();

  sparkle(ctx, 126, 124, 13, "#336397");
  sparkle(ctx, 449, 54, 9, "#5281b9");
  sparkle(ctx, 480, 282, 15, "#336397");
  sparkle(ctx, 461, 291, 5, "#6693ce");
}

export default function LearningArt() {
  const canvasRef = useRef(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 600, 400);
    drawIllustration(ctx);
  }, []);
  return <canvas ref={canvasRef} className="learning-art" width="1200" height="800" aria-hidden="true" />;
}
