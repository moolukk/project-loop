import React, { useEffect, useRef } from 'react';

// A ruled ribbon drawn in depth order. Its silhouette depends on a stable project key.
function engrave(canvas, seed) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let hash = 2166136261;
  for (const ch of seed) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  const tilt = -.26 + (hash % 91) / 230;
  const offset = ((hash >>> 9) % 100) / 160;
  const sweep = ((hash >>> 17) % 40) / 210;
  const W = 560, H = 350;
  const ink = '#173c52', blue = '#326882', cream = '#faf3de';
  canvas.width = W * 2;
  canvas.height = H * 2;
  ctx.scale(2, 2);
  const curve = t => {
    const r = 112 + 37 * Math.cos(3 * t + offset);
    const x = r * Math.cos(2 * t), y = r * Math.sin(2 * t);
    const z = 70 * Math.sin(3 * t + offset);
    return { x: 1.43 * x, y: .72 * y + z * (.57 + sweep), z: z - y * .13 };
  };
  const n = 330;
  function section(i) {
    const t = 2 * Math.PI * i / n;
    const c = curve(t), next = curve(t + .001);
    const angle = Math.atan2(next.y - c.y, next.x - c.x) + Math.PI / 2;
    const width = 11 + 9 * (.5 + .5 * Math.cos(t * 3 + offset));
    const point = side => {
      const x = c.x + side * width * Math.cos(angle);
      const y = c.y + side * width * Math.sin(angle);
      return [W / 2 + x * Math.cos(tilt) - y * Math.sin(tilt), H / 2 + x * Math.sin(tilt) + y * Math.cos(tilt)];
    };
    return { point, depth: c.z, t };
  }
  const slices = Array.from({length:n}, (_,i) => ({ a: section(i), b: section(i + 1) }));
  slices.sort((l,r) => l.a.depth - r.a.depth);
  ctx.lineCap = 'round';
  for (const {a,b} of slices) {
    const fill = a.depth > 25 ? blue : ink;
    ctx.fillStyle = ctx.strokeStyle = fill;
    ctx.beginPath();
    ctx.moveTo(...a.point(-1)); ctx.lineTo(...b.point(-1)); ctx.lineTo(...b.point(1)); ctx.lineTo(...a.point(1));
    ctx.closePath(); ctx.fill(); ctx.lineWidth = .9; ctx.stroke();
    ctx.strokeStyle = cream;
    for (let line = 0; line < 8; line++) {
      const k = -.87 + line * .23;
      ctx.beginPath();
      ctx.moveTo(...a.point(k)); ctx.lineTo(...b.point(k));
      ctx.lineWidth = .7 + .55 * (.5 + .5 * Math.sin(a.t * 2 + line * .24)); ctx.stroke();
    }
  }
}

export function Imprint({ seed }) {
  const ref = useRef(null);
  useEffect(() => { engrave(ref.current, seed); }, [seed]);
  return <canvas ref={ref} className="loop-imprint" width="560" height="350" aria-hidden="true"/>;
}

export function Wordmark() {
  return <span className="wordmark">Project <em>Loop</em></span>;
}
