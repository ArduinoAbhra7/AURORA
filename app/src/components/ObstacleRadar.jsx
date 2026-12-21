import { useMemo } from 'react';

export default function ObstacleRadar({ sensorData, lastUpdated }) {
  const { irL, irR, dist, state } = sensorData;

  const stateBadge = useMemo(() => {
    if (state === 'CRUISING') {
      return { className: 'pill-safe', label: 'PATROL: ACTIVE' };
    }
    if (state === 'SCANNING') {
      return { className: 'pill-cobalt', label: 'SCANNING PATH' };
    }
    if (state === 'STOPPED') {
      return { className: 'pill-alert', label: 'SAFETY BRAKE' };
    }
    return { className: 'pill-neutral', label: 'STANDBY' };
  }, [state]);

  const distStatus = useMemo(() => {
    if (dist < 130) {
      return { color: '#dc2626', pill: 'pill-alert', level: 'Brake (< 130 mm)' };
    }
    if (dist <= 300) {
      return { color: '#d97706', pill: 'pill-caution', level: 'Caution' };
    }
    return { color: '#0f766e', pill: 'pill-safe', level: 'Clear' };
  }, [dist]);

  const laserLength = Math.max(20, Math.min(92, (dist / 600) * 92));
  const laserConeY = 104 - laserLength;
  const distText = dist > 0 && dist < 8190 ? `${dist}` : '--';

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Front &amp; Side Sensors</div>
          <div className="card-caption">ToF laser + side IR • {lastUpdated || 'Waiting'}</div>
        </div>
        <span className={`pill ${stateBadge.className}`}>{stateBadge.label}</span>
      </div>

      <div className="radar-svg-wrap">
        <svg viewBox="0 0 340 202" className="clinical-radar-svg" role="img" aria-label="Proximity sensor map">
          <defs>
            <linearGradient id="calmLaserGrad" x1="0" y1="1" x2="0" y2="0">
              <stop offset="0%" stopColor={distStatus.color} stopOpacity="0.24" />
              <stop offset="100%" stopColor={distStatus.color} stopOpacity="0.03" />
            </linearGradient>
          </defs>

          <circle cx="170" cy="120" r="92" fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="1" />
          <circle cx="170" cy="120" r="64" fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx="170" cy="120" r="36" fill="none" stroke="#dc2626" strokeOpacity="0.35" strokeWidth="1" strokeDasharray="4 4" />

          <line x1="170" y1="18" x2="170" y2="196" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="68" y1="120" x2="272" y2="120" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />

          <text x="170" y="13" fill="currentColor" fillOpacity="0.5" fontSize="9" fontWeight="600" textAnchor="middle">
            FRONT
          </text>
          <text x="176" y="88" fill="#dc2626" fillOpacity="0.75" fontSize="8" fontWeight="600">
            130 mm
          </text>

          <polygon
            points={`156,104 184,104 ${170 + laserLength * 0.36},${laserConeY} ${170 - laserLength * 0.36},${laserConeY}`}
            fill="url(#calmLaserGrad)"
            stroke={distStatus.color}
            strokeWidth="1.5"
          />
          <path
            d={`M ${170 - laserLength * 0.36} ${laserConeY} Q 170 ${laserConeY - 4} ${170 + laserLength * 0.36} ${laserConeY}`}
            fill="none"
            stroke={distStatus.color}
            strokeWidth="2.5"
            strokeLinecap="round"
          />

          <path
            d="M 124 76 A 58 58 0 0 0 102 120"
            fill="none"
            stroke={irL ? '#dc2626' : '#15803d'}
            strokeWidth={irL ? '5' : '3'}
            strokeOpacity={irL ? '0.92' : '0.45'}
            strokeLinecap="round"
          />
          <path
            d="M 216 76 A 58 58 0 0 1 238 120"
            fill="none"
            stroke={irR ? '#dc2626' : '#15803d'}
            strokeWidth={irR ? '5' : '3'}
            strokeOpacity={irR ? '0.92' : '0.45'}
            strokeLinecap="round"
          />

          <rect x="149" y="100" width="42" height="48" rx="10" fill="var(--bg-subtle)" stroke={distStatus.color} strokeWidth="2" />
          <polygon points="170,107 176,119 164,119" fill={distStatus.color} />
          <text x="170" y="135" fill="currentColor" fontSize="8.5" fontWeight="700" textAnchor="middle">
            ROVER
          </text>
        </svg>
      </div>

      <div className="bento-2">
        <div className="stat-tile stat-tile-tight">
          <span className="stat-name">Front ToF</span>
          <div className="stat-value-row">
            <span className="stat-med mono-num">{distText}</span>
            <span className="stat-unit">mm</span>
          </div>
          <span className={`pill ${distStatus.pill}`}>{distStatus.level}</span>
        </div>

        <div className="stat-tile stat-tile-tight">
          <span className="stat-name">Side IR Whiskers</span>
          <div className="ir-pair-row">
            <span className={`pill ${irL ? 'pill-alert' : 'pill-safe'}`}>L: {irL ? 'Near' : 'OK'}</span>
            <span className={`pill ${irR ? 'pill-alert' : 'pill-safe'}`}>R: {irR ? 'Near' : 'OK'}</span>
          </div>
          <span className="stat-name">{irL || irR ? 'Adjusting line' : 'Hallway centered'}</span>
        </div>
      </div>
    </div>
  );
}
