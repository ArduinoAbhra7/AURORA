import { useEffect, useRef, useState } from 'react';

export default function WristbandHUD({ fall, hr, spo2, aqi, lastUpdated, compact = false }) {
  const [lastFallTime, setLastFallTime] = useState(null);
  const audioCtxRef = useRef(null);

  useEffect(() => {
    if (!fall) return;

    const timeStr = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLastFallTime(timeStr);

    if (navigator.vibrate) {
      navigator.vibrate([300, 150, 300, 150, 600]);
    }

    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      }
      const ctx = audioCtxRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(600, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(1400, ctx.currentTime + 0.2);
      osc.frequency.linearRampToValueAtTime(600, ctx.currentTime + 0.4);

      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.5);

      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (_) {
      /* Audio not allowed or unavailable */
    }
  }, [fall]);

  const hrState =
    hr === 0
      ? { tone: 'neutral', fill: 'fill-teal', label: 'Waiting' }
      : hr > 110
        ? { tone: 'alert', fill: 'fill-alert', label: 'Elevated' }
        : hr < 50
          ? { tone: 'caution', fill: 'fill-caution', label: 'Low' }
          : { tone: 'safe', fill: 'fill-safe', label: 'Normal' };
  const hrPercent = hr > 0 ? Math.max(10, Math.min(100, ((hr - 40) / 110) * 100)) : 0;

  const spo2State =
    spo2 === 0
      ? { tone: 'neutral', fill: 'fill-cobalt', label: 'Waiting' }
      : spo2 >= 95
        ? { tone: 'safe', fill: 'fill-safe', label: 'Healthy' }
        : spo2 >= 90
          ? { tone: 'caution', fill: 'fill-caution', label: 'Fair' }
          : { tone: 'alert', fill: 'fill-alert', label: 'Low' };
  const spo2Percent = spo2 > 0 ? Math.max(10, Math.min(100, ((spo2 - 80) / 20) * 100)) : 0;

  // AQI threshold: <500 Good (Green), 500-1500 Moderate (Amber), >1500 Poor/Smoke (Red)
  const hasAqi = aqi !== null && aqi !== undefined && Number.isFinite(aqi);
  const aqiState = !hasAqi
    ? { tone: 'neutral', fill: 'fill-teal', label: 'Waiting' }
    : aqi < 500
      ? { tone: 'safe', fill: 'fill-safe', label: 'Good' }
      : aqi <= 1500
        ? { tone: 'caution', fill: 'fill-caution', label: 'Moderate' }
        : { tone: 'alert', fill: 'fill-alert', label: 'Poor / Smoke' };
  const aqiPercent = hasAqi ? Math.max(8, Math.min(100, (aqi / 2000) * 100)) : 0;

  if (compact) {
    return (
      <section className="section-block" aria-label="Wristband vitals and air quality">
        <div className="section-head">
          <span className="section-label">Wearable Band</span>
          <span className="timestamp-text mono-num">{lastUpdated || 'Live sync'}</span>
        </div>

        <div className="bento-2">
          <div className="stat-tile">
            <div className="stat-tile-top">
              <span className="stat-name">Heart Rate</span>
              <span className={`stat-dot dot-${hrState.tone}`} aria-hidden="true" />
            </div>
            <div className="stat-value-row">
              <span className="stat-big mono-num">{hr > 0 ? hr : '--'}</span>
              <span className="stat-unit">BPM</span>
            </div>
            <div className="stat-foot-row">
              <span className={`stat-tag tag-${hrState.tone}`}>{hrState.label}</span>
            </div>
          </div>

          <div className="stat-tile">
            <div className="stat-tile-top">
              <span className="stat-name">Blood Oxygen</span>
              <span className={`stat-dot dot-${spo2State.tone}`} aria-hidden="true" />
            </div>
            <div className="stat-value-row">
              <span className="stat-big mono-num">{spo2 > 0 ? spo2 : '--'}</span>
              <span className="stat-unit">% SpO2</span>
            </div>
            <div className="stat-foot-row">
              <span className={`stat-tag tag-${spo2State.tone}`}>{spo2State.label}</span>
            </div>
          </div>
        </div>

        <div className="aqi-strip">
          <div className="aqi-strip-top">
            <div>
              <span className="stat-name">Air Quality</span>
            </div>
            <div className="aqi-strip-right">
              <span className="aqi-val mono-num">{hasAqi ? aqi : '--'}</span>
              <span className="stat-unit">AQI</span>
              <span className={`pill pill-${aqiState.tone}`}>{aqiState.label}</span>
            </div>
          </div>
          <div className="progress-track" aria-hidden="true">
            <div className={`progress-fill ${aqiState.fill}`} style={{ width: `${aqiPercent}%` }} />
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="stack-md">
      <div className={`card ${fall ? 'card-urgent' : ''}`}>
        <div className="card-header">
          <div>
            <div className="card-title">Wristband SOS / Fall</div>
            <div className="card-caption">
              {fall
                ? `SOS active (${lastFallTime || lastUpdated || 'just now'})`
                : 'Orientation normal • Hold touch button 3s for SOS'}
            </div>
          </div>
          <span className={`pill ${fall ? 'pill-alert' : 'pill-safe'}`}>
            {fall ? 'SOS Active' : 'Normal'}
          </span>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">Vitals &amp; Air</div>
          <span className="timestamp-text mono-num">{lastUpdated || 'Waiting'}</span>
        </div>

        <div className="metric-list">
          <div className="metric-row">
            <div className="metric-row-top">
              <span className="metric-name">Heart Rate</span>
              <div className="metric-inline-val">
                <span className="metric-reading mono-num">
                  {hr > 0 ? hr : '--'}
                  <span className="metric-unit">BPM</span>
                </span>
                <span className={`pill pill-${hrState.tone}`}>{hrState.label}</span>
              </div>
            </div>
            <div className="progress-track" aria-hidden="true">
              <div className={`progress-fill ${hrState.fill}`} style={{ width: `${hrPercent}%` }} />
            </div>
          </div>

          <div className="metric-row">
            <div className="metric-row-top">
              <span className="metric-name">Blood Oxygen</span>
              <div className="metric-inline-val">
                <span className="metric-reading mono-num">
                  {spo2 > 0 ? spo2 : '--'}
                  <span className="metric-unit">% SpO2</span>
                </span>
                <span className={`pill pill-${spo2State.tone}`}>{spo2State.label}</span>
              </div>
            </div>
            <div className="progress-track" aria-hidden="true">
              <div className={`progress-fill ${spo2State.fill}`} style={{ width: `${spo2Percent}%` }} />
            </div>
          </div>

          <div className="metric-row">
            <div className="metric-row-top">
              <span className="metric-name">Air Quality</span>
              <div className="metric-inline-val">
                <span className="metric-reading mono-num">
                  {hasAqi ? aqi : '--'}
                  <span className="metric-unit">AQI</span>
                </span>
                <span className={`pill pill-${aqiState.tone}`}>{aqiState.label}</span>
              </div>
            </div>
            <div className="progress-track" aria-hidden="true">
              <div className={`progress-fill ${aqiState.fill}`} style={{ width: `${aqiPercent}%` }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
