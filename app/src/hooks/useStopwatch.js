import { useState, useRef, useCallback } from 'react';

export default function useStopwatch() {
  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(false);
  const [laps, setLaps] = useState([]);
  const intervalRef = useRef(null);
  const startTimeRef = useRef(0);
  const accumulatedRef = useRef(0);

  const start = useCallback(() => {
    if (running) return;
    setRunning(true);
    startTimeRef.current = Date.now();
    intervalRef.current = setInterval(() => {
      setElapsed(accumulatedRef.current + (Date.now() - startTimeRef.current));
    }, 37);
  }, [running]);

  const pause = useCallback(() => {
    if (!running) return;
    setRunning(false);
    accumulatedRef.current += Date.now() - startTimeRef.current;
    clearInterval(intervalRef.current);
  }, [running]);

  const lap = useCallback(() => {
    if (!running) return;
    const current = accumulatedRef.current + (Date.now() - startTimeRef.current);
    setLaps((prev) => [...prev, current]);
  }, [running]);

  const reset = useCallback(() => {
    setRunning(false);
    clearInterval(intervalRef.current);
    setElapsed(0);
    accumulatedRef.current = 0;
    setLaps([]);
  }, []);

  const formatTime = useCallback((ms) => {
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    const c = Math.floor((ms % 1000) / 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
  }, []);

  return { elapsed, running, laps, start, pause, lap, reset, formatTime };
}
