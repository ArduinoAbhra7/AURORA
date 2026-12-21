export default function SpeedControl({ speed, onSpeed }) {
  const minPwm = 80;
  const maxPwm = 215;
  const clamped = Math.max(minPwm, Math.min(maxPwm, speed));
  const speedPct = Math.round(((clamped - minPwm) / (maxPwm - minPwm)) * 100);

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Rover Motor Speed</div>
          <div className="card-caption">{speedPct}% drive power</div>
        </div>
        <span className="pill pill-teal mono-num">{clamped} PWM</span>
      </div>

      <input
        type="range"
        min={minPwm}
        max={maxPwm}
        value={clamped}
        onChange={(e) => onSpeed(Number(e.target.value))}
        className="range-slider"
        aria-label="Rover motor speed"
      />

      <div className="slider-labels mono-num">
        <span>Gentle (80)</span>
        <span>Cruise (172)</span>
        <span>Fast (215)</span>
      </div>

      <div className="timer-btn-row">
        <button
          type="button"
          className={`btn btn-sm ${clamped === 125 ? 'btn-primary' : 'btn-secondary'}`}
          style={{ flex: 1 }}
          onClick={() => onSpeed(125)}
        >
          Gentle (125)
        </button>

        <button
          type="button"
          className={`btn btn-sm ${clamped === 172 ? 'btn-primary' : 'btn-secondary'}`}
          style={{ flex: 1 }}
          onClick={() => onSpeed(172)}
        >
          Cruise (172)
        </button>

        <button
          type="button"
          className={`btn btn-sm ${clamped === 215 ? 'btn-primary' : 'btn-secondary'}`}
          style={{ flex: 1 }}
          onClick={() => onSpeed(215)}
        >
          Fast (215)
        </button>
      </div>
    </div>
  );
}
