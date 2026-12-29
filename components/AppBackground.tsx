/**
 * Global decorative background (rendered once in the root layout):
 * the 26×26 diamond-dot pattern (CSS, see .app-bg) plus two floral
 * mandalas using the reference geometry — a petal pair rotated at
 * 0/30/60° inside a quadrant group repeated at 90° steps, with solid,
 * dotted (r=38) and outer dotted (r=138) rings. Slow 90s spin; static
 * under prefers-reduced-motion. Always behind the UI, never interactive.
 */
function Mandala({ id, variant }: { id: string; variant: 'gold' | 'green' }) {
  const petal = `petal-${id}`;
  const pair = `pair-${id}`;
  const quadrant = `quad-${id}`;
  return (
    <svg
      className={`app-bg__mandala app-bg__mandala--${variant}`}
      viewBox="-160 -160 320 320"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <path id={petal} d="M0-52Q22-88 0-124Q-22-88 0-52" fill="none" />
        <g id={pair} fill="none">
          <use href={`#${petal}`} />
          <use href={`#${petal}`} transform="rotate(180)" />
        </g>
        <g id={quadrant} fill="none">
          <use href={`#${pair}`} />
          <use href={`#${pair}`} transform="rotate(30)" />
          <use href={`#${pair}`} transform="rotate(60)" />
        </g>
      </defs>
      <g className="app-bg__spin" fill="none" strokeWidth="1.5">
        <use href={`#${quadrant}`} />
        <use href={`#${quadrant}`} transform="rotate(90)" />
        <use href={`#${quadrant}`} transform="rotate(180)" />
        <use href={`#${quadrant}`} transform="rotate(270)" />
        <circle r="52" />
        <circle r="38" strokeDasharray="1 9" strokeWidth="5" strokeLinecap="round" />
        <circle r="138" strokeDasharray="1 12" strokeWidth="5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export default function AppBackground() {
  return (
    <div className="app-bg" aria-hidden="true">
      <Mandala id="tr" variant="gold" />
      <Mandala id="bl" variant="green" />
    </div>
  );
}
