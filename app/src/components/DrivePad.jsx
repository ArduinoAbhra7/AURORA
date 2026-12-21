import { useCallback, useRef } from 'react';

export default function DrivePad({ send }) {
  const activePointers = useRef(new Map());

  const emitStopOrLast = useCallback(() => {
    if (activePointers.current.size === 0) {
      send({ cmd: 'STOP' });
    } else {
      const cmds = [...activePointers.current.values()];
      send({ cmd: cmds[cmds.length - 1] });
    }
  }, [send]);

  const handlePointerDown = useCallback(
    (cmd, e) => {
      e.preventDefault();
      try {
        e.target.setPointerCapture(e.pointerId);
      } catch (_) {}

      if (navigator.vibrate) navigator.vibrate(20);
      activePointers.current.set(e.pointerId, cmd);
      send({ cmd });
    },
    [send],
  );

  const handlePointerUp = useCallback(
    (e) => {
      e.preventDefault();
      activePointers.current.delete(e.pointerId);
      emitStopOrLast();
    },
    [emitStopOrLast],
  );

  return (
    <div className="escort-dpad-grid" role="group" aria-label="Escort movement controls">
      <button
        type="button"
        className="dpad-btn dpad-btn-fwd"
        onPointerDown={(e) => handlePointerDown('FWD', e)}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span className="dpad-arrow">▲</span>
        <span className="dpad-label">Forward</span>
      </button>

      <button
        type="button"
        className="dpad-btn dpad-btn-left"
        onPointerDown={(e) => handlePointerDown('LEFT', e)}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span className="dpad-arrow">◀</span>
        <span className="dpad-label">Left</span>
      </button>

      <button
        type="button"
        className="dpad-btn dpad-btn-stop"
        onPointerDown={(e) => handlePointerDown('STOP', e)}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span className="dpad-arrow">■</span>
        <span className="dpad-label">Stop</span>
      </button>

      <button
        type="button"
        className="dpad-btn dpad-btn-right"
        onPointerDown={(e) => handlePointerDown('RIGHT', e)}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span className="dpad-arrow">▶</span>
        <span className="dpad-label">Right</span>
      </button>

      <button
        type="button"
        className="dpad-btn dpad-btn-bwd"
        onPointerDown={(e) => handlePointerDown('BWD', e)}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <span className="dpad-label">Back</span>
        <span className="dpad-arrow">▼</span>
      </button>
    </div>
  );
}
