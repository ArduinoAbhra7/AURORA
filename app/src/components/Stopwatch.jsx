export default function Stopwatch({ stopwatch }) {
  const { elapsed, running, laps, start, pause, lap, reset, formatTime } = stopwatch;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Activity Timer</div>
          <div className="card-caption">Track escort or walk duration</div>
        </div>
        <span className={`pill ${running ? 'pill-safe' : elapsed > 0 ? 'pill-caution' : 'pill-neutral'}`}>
          {running ? 'Running' : elapsed > 0 ? 'Paused' : 'Ready'}
        </span>
      </div>

      <div className="timer-display mono-num">{formatTime(elapsed)}</div>

      <div className="timer-btn-row">
        <button
          type="button"
          className={`btn btn-sm ${running ? 'btn-secondary' : 'btn-primary'}`}
          style={{ flex: 1 }}
          onClick={running ? pause : start}
        >
          {running ? 'Pause' : 'Start'}
        </button>

        <button
          type="button"
          className="btn btn-sm btn-secondary"
          style={{ flex: 1 }}
          onClick={lap}
          disabled={!running}
        >
          Split
        </button>

        <button
          type="button"
          className="btn btn-sm btn-secondary"
          style={{ flex: 1 }}
          onClick={reset}
          disabled={running && elapsed === 0}
        >
          Reset
        </button>
      </div>

      {laps.length > 0 && (
        <div className="lap-list">
          {laps.slice(-4).map((time, index) => {
            const lapNum = laps.length - 3 + index > 0 ? laps.length - 3 + index : index + 1;
            return (
              <span key={index} className="lap-chip mono-num">
                Split {lapNum}: {formatTime(time)}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
