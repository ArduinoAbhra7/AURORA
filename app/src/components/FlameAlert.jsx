import { useEffect, useRef, useState } from 'react';

export default function FlameAlert({ fire, flameRaw, lastUpdated }) {
  const [lastFireTime, setLastFireTime] = useState(null);
  const audioCtxRef = useRef(null);

  useEffect(() => {
    if (!fire) return;

    const timeStr = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setLastFireTime(timeStr);

    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      }
      const ctx = audioCtxRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(850, ctx.currentTime);
      osc.frequency.linearRampToValueAtTime(1400, ctx.currentTime + 0.15);
      osc.frequency.linearRampToValueAtTime(850, ctx.currentTime + 0.3);

      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.35);

      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch (_) {
      /* Audio not allowed or unavailable */
    }
  }, [fire]);

  const rawText =
    flameRaw !== null && flameRaw !== undefined ? `${flameRaw} ADC` : '-- ADC';

  return (
    <div className={`card ${fire ? 'card-urgent' : ''}`}>
      <div className="card-header">
        <div>
          <div className="card-title">Flame Sensor (GPIO 39)</div>
          <div className="card-caption">
            {fire
              ? `Heat/flame detected (${lastFireTime || lastUpdated || 'now'})`
              : `No flame • ${lastUpdated || 'Waiting'}`}
          </div>
        </div>
        <div className="metric-inline-val">
          <span className="pill pill-neutral mono-num">{rawText}</span>
          <span className={`pill ${fire ? 'pill-alert' : 'pill-safe'}`}>
            {fire ? 'Fire Alert' : 'Clear'}
          </span>
        </div>
      </div>
    </div>
  );
}
