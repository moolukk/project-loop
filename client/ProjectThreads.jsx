import React, { useEffect, useRef } from 'react';

// Two pen strokes. Each segment stores its control points and endpoint in print coordinates.
const humanStroke = [[22, 160],
  [102, 186, 161, 109, 213, 64], [263, 17, 297, 34, 261, 83],
  [220, 141, 202, 108, 254, 100], [312, 92, 344, 178, 457, 72]];
const agentStroke = [[35, 179],
  [113, 153, 136, 80, 212, 73], [266, 66, 333, 127, 348, 96],
  [367, 59, 305, 63, 322, 94], [342, 131, 407, 110, 478, 39]];

function contours(path) {
  let [x, y] = path[0];
  const points = [];
  for (let segment = 1; segment < path.length; segment++) {
    const [ax, ay, bx, by, endX, endY] = path[segment];
    for (let step = 0; step <= 60; step++) {
      if (step === 0 && segment > 1) continue;
      const t = step / 60, u = 1 - t;
      const dx = u*u*(ax-x) + 2*u*t*(bx-ax) + t*t*(endX-bx);
      const dy = u*u*(ay-y) + 2*u*t*(by-ay) + t*t*(endY-by);
      const length = Math.hypot(dx, dy) || 1;
      points.push({
        x: u**3*x + 3*u*u*t*ax + 3*u*t*t*bx + t**3*endX,
        y: u**3*y + 3*u*u*t*ay + 3*u*t*t*by + t**3*endY,
        nx: -dy/length, ny: dx/length, progress: (segment-1+t)/(path.length-1)
      });
    }
    x = endX; y = endY;
  }
  return points;
}

const humanContour = contours(humanStroke);
const agentContour = contours(agentStroke);

function draw(canvas, seed, humans, agents) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const pixels = Math.round(canvas.clientWidth * Math.min(devicePixelRatio || 1, 3));
  if (!pixels) return;
  canvas.width = pixels;
  canvas.height = Math.round(pixels * 218 / 500);
  ctx.scale(canvas.width / 500, canvas.height / 218);
  const colors = getComputedStyle(canvas);
  let hash = 5381;
  for (const ch of seed) hash = ((hash * 33) ^ ch.charCodeAt(0)) >>> 0;
  const drift = (hash % 100) / 100;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  function print(points, count, side, color) {
    if (!count) return;
    const lines = 3 + Math.min(count, 4);
    ctx.strokeStyle = color;
    for (let i = 0; i < lines; i++) {
      const strand = 2 * i / (lines-1) - 1;
      ctx.beginPath();
      for (const {x, y, nx, ny, progress: t} of points) {
        const taper = Math.sin(Math.PI*t) ** .68;
        const fold = Math.cos(t*7 + side + drift*.55);
        const offset = strand * taper * (4 + 23*fold);
        const px = x + offset*nx;
        const py = y + offset*ny + 12*(drift-.5)*Math.sin(Math.PI*t*2);
        if (t === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.lineWidth = i === 0 || i === lines-1 ? 5.5 : 3.5;
      ctx.stroke();
    }
  }
  print(agentContour, agents, 1.2, colors.getPropertyValue('--agent-ink').trim());
  print(humanContour, humans, -.8, colors.getPropertyValue('--human-ink').trim());
}

export function ProjectThreads({ seed, humans, agents }) {
  const ref = useRef(null);
  useEffect(() => {
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    const paint = () => draw(ref.current, seed, humans, agents);
    const size = new ResizeObserver(paint);
    size.observe(ref.current);
    paint();
    scheme.addEventListener('change', paint);
    return () => { size.disconnect(); scheme.removeEventListener('change', paint); };
  }, [seed, humans, agents]);
  return <canvas className="project-threads" ref={ref} width="500" height="218" aria-hidden="true" />;
}
