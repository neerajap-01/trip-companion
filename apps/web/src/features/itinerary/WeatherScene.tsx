import type { Sky } from '@/lib/weather.ts';

/** A small cloud, drawn from its top-left. */
const CLOUD = 'M9 22 a9 9 0 0 1 2 -17.6 a12 12 0 0 1 22.5 -1.2 a8.5 8.5 0 0 1 9.5 8.3 a5.5 5.5 0 0 1 -1 10.5 z';

function Cloud({ x, y, scale = 1, delay = 0, heavy }: { x: number; y: number; scale?: number; delay?: number; heavy?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d={CLOUD} className="wx-cloud" style={{ animationDelay: `${delay}s` }} fill={heavy ? 'var(--wash)' : 'var(--paper)'} stroke="var(--ink-soft)" strokeWidth={1.6 / scale} strokeLinejoin="round" />
    </g>
  );
}

/** Evenly scattered, repeatable positions under the arc (no randomness, so nothing jumps between renders). */
// Kept to the upper part of the sky, clear of the temperature shown lower down.
const scatter = (count: number) => Array.from({ length: count }, (_, i) => ({ x: 58 + ((i * 53) % 212), y: 44 + ((i * 17) % 26), delay: ((i * 7) % 10) / 10 }));

interface Props {
  sky: Sky;
  /** Wind strong enough to notice, shown as streaks. */
  windy: boolean;
  /** Where the sun or moon is drawn, so a cloud can sit across it when the sky is not clear. */
  body: { x: number; y: number };
}

/**
 * What the sky is doing right now, drawn over the arc: cloud, drizzle, rain, snow, fog, a thunderstorm, wind.
 * A clear sky draws nothing, so the sun stands alone only when it really is sunny.
 */
export function WeatherScene({ sky, windy, body }: Props) {
  const wet = sky === 'drizzle' || sky === 'rain' || sky === 'storm';
  const covered = sky !== 'clear' && sky !== 'partly' && sky !== 'fog';
  return (
    <g>
      {sky === 'partly' && <Cloud x={body.x + 2} y={body.y - 6} scale={0.85} />}
      {covered && (
        <>
          {/* One cloud across the sun, two more filling the sky. */}
          <Cloud x={body.x - 22} y={body.y - 14} scale={1.05} heavy={wet} />
          <Cloud x={84} y={34} scale={0.9} delay={-3} heavy={wet} />
          <Cloud x={196} y={46} scale={1.1} delay={-6} heavy={wet} />
        </>
      )}

      {wet &&
        scatter(sky === 'drizzle' ? 9 : 18).map((d, i) => (
          <line key={i} x1={d.x} y1={d.y} x2={d.x - 3} y2={d.y + (sky === 'drizzle' ? 6 : 10)} className="wx-rain" style={{ animationDelay: `${-d.delay}s` }} stroke="var(--glacier)" strokeWidth={sky === 'drizzle' ? 1.6 : 2.2} strokeLinecap="round" />
        ))}

      {sky === 'snow' && scatter(14).map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="2.2" className="wx-snow" style={{ animationDelay: `${-d.delay * 3}s` }} fill="var(--paper)" stroke="var(--ink-soft)" strokeWidth="1" />)}

      {sky === 'storm' && <path d="M236 40 l-9 15 h7 l-5 14 l14 -19 h-7 l5 -10 z" className="wx-bolt" fill="var(--marigold)" stroke="var(--ink)" strokeWidth="1.4" strokeLinejoin="round" />}

      {sky === 'fog' &&
        [
          [70, 44, 150],
          [112, 58, 150],
          [54, 72, 120],
        ].map(([x, y, w], i) => <rect key={i} x={x} y={y} width={w} height="7" rx="3.5" className="wx-fog" style={{ animationDelay: `${-i * 2}s` }} fill="var(--line)" />)}

      {windy &&
        [
          [58, 40],
          [176, 54],
          [96, 68],
        ].map(([x, y], i) => <path key={i} d={`M${x} ${y} q16 -7 32 0 t32 0 q8 3 5 8`} className="wx-wind" style={{ animationDelay: `${-i * 0.9}s` }} fill="none" stroke="var(--ink-soft)" strokeWidth="2" strokeLinecap="round" />)}
    </g>
  );
}
