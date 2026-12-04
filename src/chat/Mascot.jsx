import React, { forwardRef } from 'react';

const LABELS = { idle: 'AI assistant robot, idle', listening: 'AI assistant robot, listening', thinking: 'AI assistant robot, thinking', speaking: 'AI assistant robot, speaking' };

/**
 * Animated AI robot mascot. `mode` is derived from the voice state machine (see mascotMode),
 * so it can never show LISTENING without an active mic or SPEAKING after audio stopped.
 * The forwarded ref receives a --level CSS variable from speech boundary events.
 */
export const Mascot = forwardRef(function Mascot({ mode = 'idle', size = 150, className = '' }, ref) {
  return <div ref={ref} className={`mascot mascot--${mode} ${className}`} style={{ '--mascot-size': `${size}px` }} role="img" aria-label={LABELS[mode]}>
    <svg viewBox="0 0 200 210" aria-hidden="true" focusable="false">
      <ellipse className="m-shadow" cx="100" cy="199" rx="46" ry="6"/>
      <g className="m-body">
        <rect className="r-shell-dark" x="72" y="184" width="22" height="11" rx="5"/>
        <rect className="r-shell-dark" x="106" y="184" width="22" height="11" rx="5"/>
        <rect className="r-shell-dark" x="91" y="126" width="18" height="10" rx="3"/>
        <rect className="r-shell" x="60" y="132" width="80" height="56" rx="18"/>
        <rect className="r-panel" x="74" y="144" width="52" height="32" rx="10"/>
        <circle className="r-core" cx="100" cy="160" r="8"/>
        <circle className="r-core-ring" cx="100" cy="160" r="12.5"/>
      </g>
      <g className="m-head">
        <g className="r-antenna">
          <path d="M100 46V26" strokeWidth="4" strokeLinecap="round"/>
          <circle className="r-antenna-tip" cx="100" cy="20" r="7"/>
        </g>
        <g className="m-ear m-ear--left"><rect className="r-shell-dark" x="38" y="76" width="16" height="32" rx="7"/><rect className="r-light" x="42" y="86" width="5" height="12" rx="2.5"/></g>
        <g className="m-ear m-ear--right"><rect className="r-shell-dark" x="146" y="76" width="16" height="32" rx="7"/><rect className="r-light" x="153" y="86" width="5" height="12" rx="2.5"/></g>
        <rect className="r-shell" x="50" y="44" width="100" height="88" rx="28"/>
        <rect className="r-visor" x="62" y="60" width="76" height="58" rx="20"/>
        <path className="r-visor-shine" d="M72 68q10-4 22-3" fill="none" strokeWidth="3" strokeLinecap="round"/>
        <g className="m-brows"><path d="M75 74q8-4 15 0"/><path d="M110 74q8-4 15 0"/></g>
        <g className="m-eyes">
          <g className="m-eye"><rect className="r-eye" x="76" y="80" width="15" height="18" rx="7.5"/><circle cx="87" cy="85" r="2.2" className="m-glint"/></g>
          <g className="m-eye"><rect className="r-eye" x="109" y="80" width="15" height="18" rx="7.5"/><circle cx="120" cy="85" r="2.2" className="m-glint"/></g>
        </g>
        <path className="m-mouth m-mouth--smile" d="M92 106q8 6 16 0" fill="none" strokeWidth="3" strokeLinecap="round"/>
        <path className="m-mouth m-mouth--flat" d="M93 108h14" fill="none" strokeWidth="3" strokeLinecap="round"/>
        <rect className="m-mouth m-mouth--talk" x="92" y="104" width="16" height="8" rx="4"/>
      </g>
      <g transform="translate(62 144)"><g className="m-arm m-arm--left">
        <path d="M0 0L0 34" strokeWidth="9" strokeLinecap="round" fill="none"/><circle cx="0" cy="38" r="7.5" className="m-hand"/>
      </g></g>
      <g transform="translate(138 144)"><g className="m-arm m-arm--right">
        <path d="M0 0L0 34" strokeWidth="9" strokeLinecap="round" fill="none"/><circle cx="0" cy="38" r="7.5" className="m-hand"/>
      </g></g>
      <g className="m-waves" fill="none" strokeLinecap="round">
        <path d="M168 76q8 14 0 28"/><path d="M177 68q13 22 0 44"/><path d="M186 60q18 30 0 60"/>
      </g>
      <g className="m-thought"><circle cx="156" cy="40" r="4"/><circle cx="168" cy="26" r="5.5"/><circle cx="183" cy="12" r="7"/></g>
    </svg>
    <div className="m-bars" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <span key={i} style={{ '--i': i }}/>)}</div>
  </div>;
});

/** Compact robot head used in the launcher and chat header. */
export function BotFace({ size = 30, className = '' }) {
  return <svg className={`bot-face ${className}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
    <path className="bf-line" d="M50 22V10" strokeWidth="4" strokeLinecap="round"/>
    <circle className="bf-tip" cx="50" cy="8" r="6"/>
    <rect className="bf-shell" x="8" y="42" width="10" height="24" rx="4"/>
    <rect className="bf-shell" x="82" y="42" width="10" height="24" rx="4"/>
    <rect className="bf-shell" x="15" y="22" width="70" height="64" rx="20"/>
    <rect className="bf-visor" x="24" y="34" width="52" height="40" rx="14"/>
    <rect className="bf-eye" x="33" y="44" width="10" height="13" rx="5"/>
    <rect className="bf-eye" x="57" y="44" width="10" height="13" rx="5"/>
    <path className="bf-mouth" d="M43 64q7 5 14 0" fill="none" strokeWidth="3" strokeLinecap="round"/>
  </svg>;
}
