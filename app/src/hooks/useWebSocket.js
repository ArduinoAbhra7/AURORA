import { useState, useRef, useCallback, useEffect } from 'react';

const RECONNECT_DELAY_MS = 2000;
const PING_INTERVAL_MS = 2000;
const CONNECT_TIMEOUT_MS = 3000;
const STALE_CONNECTION_MS = 7000;

const INITIAL_SENSOR_DATA = {
  irL: false,
  irR: false,
  dist: 999,
  fire: false,
  flameRaw: null,
  fall: false,
  hr: 0,
  spo2: 0,
  aqi: null,
  state: null,
  pong: null,
};

export default function useWebSocket() {
  const [url, setUrl] = useState('ws://192.168.4.1:81');
  const [status, setStatus] = useState('DISCONNECTED');
  const [ping, setPing] = useState(null);
  const [sensorData, setSensorData] = useState(INITIAL_SENSOR_DATA);
  const [demoMode, setDemoMode] = useState(false);
  const [log, setLog] = useState([]);

  const wsRef = useRef(null);
  const pingIntervalRef = useRef(null);
  const pendingPingRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const connectTimeoutRef = useRef(null);
  const demoIntervalRef = useRef(null);
  const lastActivityRef = useRef(0);
  const manualDisconnectRef = useRef(false);

  const statusRef = useRef(status);
  statusRef.current = status;

  const urlRef = useRef(url);
  urlRef.current = url;

  const demoModeRef = useRef(demoMode);
  demoModeRef.current = demoMode;

  const addLog = useCallback((direction, data) => {
    setLog((prev) => {
      const entry = { ts: new Date().toISOString(), dir: direction, data };
      return [entry, ...prev].slice(0, 200);
    });
  }, []);

  const clearTimers = useCallback(() => {
    if (pingIntervalRef.current) {
      clearInterval(pingIntervalRef.current);
      pingIntervalRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
  }, []);

  const closeActiveSocket = useCallback(() => {
    const oldWs = wsRef.current;
    if (oldWs) {
      wsRef.current = null;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onclose = null;
      oldWs.onerror = null;
      try {
        oldWs.close();
      } catch (_) {
        /* noop */
      }
    }
  }, []);

  const send = useCallback(
    (obj) => {
      const json = JSON.stringify(obj);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(json);
        addLog('TX', obj);
      } else if (statusRef.current === 'DEMO') {
        addLog('TX_SIM', obj);
      } else {
        addLog('TX_FAIL', obj);
      }
    },
    [addLog],
  );

  const connectInternalRef = useRef(null);

  const scheduleReconnect = useCallback(() => {
    if (demoModeRef.current || manualDisconnectRef.current) return;
    if (reconnectTimerRef.current) return;

    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      if (!demoModeRef.current && !manualDisconnectRef.current && connectInternalRef.current) {
        connectInternalRef.current();
      }
    }, RECONNECT_DELAY_MS);
  }, []);

  const connectInternal = useCallback(() => {
    if (demoModeRef.current) return;

    clearTimers();
    closeActiveSocket();

    const targetUrl = urlRef.current;
    setStatus('CONNECTING');

    let ws;
    try {
      ws = new WebSocket(targetUrl);
    } catch (_) {
      setStatus('DISCONNECTED');
      setPing(null);
      addLog('SYS', { event: 'ws_init_error', url: targetUrl });
      scheduleReconnect();
      return;
    }

    wsRef.current = ws;

    connectTimeoutRef.current = setTimeout(() => {
      if (wsRef.current === ws && ws.readyState === WebSocket.CONNECTING) {
        closeActiveSocket();
        setStatus('DISCONNECTED');
        setPing(null);
        addLog('SYS', { event: 'connect_timeout', url: targetUrl });
        scheduleReconnect();
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (wsRef.current !== ws) return;

      if (connectTimeoutRef.current) {
        clearTimeout(connectTimeoutRef.current);
        connectTimeoutRef.current = null;
      }

      lastActivityRef.current = Date.now();
      setStatus('CONNECTED');
      addLog('SYS', { event: 'connected', url: targetUrl });

      const sendPing = () => {
        if (wsRef.current !== ws || ws.readyState !== WebSocket.OPEN) return;

        // Recover if TCP link died silently while phone slept
        if (Date.now() - lastActivityRef.current > STALE_CONNECTION_MS) {
          addLog('SYS', { event: 'stale_link_reset' });
          clearTimers();
          closeActiveSocket();
          setStatus('DISCONNECTED');
          setPing(null);
          scheduleReconnect();
          return;
        }

        const now = Date.now();
        pendingPingRef.current = now;
        try {
          ws.send(JSON.stringify({ ping: now }));
        } catch (_) {
          /* noop */
        }
      };

      sendPing();
      pingIntervalRef.current = setInterval(sendPing, PING_INTERVAL_MS);
    };

    ws.onmessage = (e) => {
      if (wsRef.current !== ws) return;
      lastActivityRef.current = Date.now();

      try {
        const data = JSON.parse(e.data);
        addLog('RX', data);

        if (data.pong !== undefined) {
          if (pendingPingRef.current !== null) {
            setPing(Math.max(0, Date.now() - pendingPingRef.current));
            pendingPingRef.current = null;
          } else if (typeof data.pong === 'number' && data.pong > 1000000000000) {
            // Fallback if ESP32 echoes client epoch timestamp directly
            const delta = Date.now() - data.pong;
            if (delta >= 0 && delta < 5000) {
              setPing(delta);
            }
          }
        }

        setSensorData((prev) => ({
          irL: data.irL !== undefined ? Boolean(data.irL) : prev.irL,
          irR: data.irR !== undefined ? Boolean(data.irR) : prev.irR,
          dist:
            typeof data.dist === 'number' && !Number.isNaN(data.dist)
              ? data.dist
              : prev.dist,
          fire: data.fire !== undefined ? Boolean(data.fire) : prev.fire,
          flameRaw:
            data.flameRaw !== undefined &&
            data.flameRaw !== null &&
            Number.isFinite(Number(data.flameRaw))
              ? Math.trunc(Number(data.flameRaw))
              : prev.flameRaw,
          fall: data.fall !== undefined ? Boolean(data.fall) : prev.fall,
          hr:
            typeof data.hr === 'number' && !Number.isNaN(data.hr)
              ? data.hr
              : prev.hr,
          spo2:
            typeof data.spo2 === 'number' && !Number.isNaN(data.spo2)
              ? data.spo2
              : prev.spo2,
          aqi:
            data.aqi !== undefined && data.aqi !== null && Number.isFinite(Number(data.aqi))
              ? Math.trunc(Number(data.aqi))
              : prev.aqi,
          state:
            typeof data.state === 'string' && data.state.trim() !== ''
              ? data.state.trim().toUpperCase()
              : prev.state,
          pong: data.pong !== undefined ? data.pong : prev.pong,
        }));
      } catch (_) {
        addLog('RX_ERR', { raw: e.data });
      }
    };

    ws.onclose = () => {
      if (wsRef.current !== ws) return;
      clearTimers();
      wsRef.current = null;
      pendingPingRef.current = null;
      setStatus('DISCONNECTED');
      setPing(null);
      addLog('SYS', { event: 'disconnected' });
      scheduleReconnect();
    };

    ws.onerror = () => {
      if (wsRef.current !== ws) return;
      clearTimers();
      closeActiveSocket();
      pendingPingRef.current = null;
      setStatus('DISCONNECTED');
      setPing(null);
      addLog('SYS', { event: 'ws_error' });
      scheduleReconnect();
    };
  }, [addLog, clearTimers, closeActiveSocket, scheduleReconnect]);

  connectInternalRef.current = connectInternal;

  const disconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    clearTimers();
    closeActiveSocket();
    pendingPingRef.current = null;
    setStatus('DISCONNECTED');
    setPing(null);
  }, [clearTimers, closeActiveSocket]);

  const connect = useCallback(() => {
    manualDisconnectRef.current = false;
    connectInternal();
  }, [connectInternal]);

  /* ---- Auto-connect on boot and on Android wake / visibility resume ---- */
  useEffect(() => {
    if (!demoMode && !manualDisconnectRef.current) {
      connectInternal();
    }

    const handleResume = () => {
      if (
        document.visibilityState === 'visible' &&
        !demoModeRef.current &&
        !manualDisconnectRef.current
      ) {
        const active = wsRef.current;
        if (!active || active.readyState !== WebSocket.OPEN) {
          addLog('SYS', { event: 'wake_reconnect' });
          connectInternal();
        }
      }
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('online', handleResume);

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('online', handleResume);
      clearTimers();
      closeActiveSocket();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  /* ---- Demo-mode simulation ---- */
  useEffect(() => {
    if (demoMode) {
      clearTimers();
      closeActiveSocket();
      setStatus('DEMO');
      addLog('SYS', { event: 'demo_on' });

      const simStates = ['CRUISING', 'CRUISING', 'SCANNING', 'STOPPED'];
      const simAqiSamples = [145, 190, 240, 310, 275];
      let tick = 0;

      demoIntervalRef.current = setInterval(() => {
        const dist = Math.floor(50 + Math.random() * 500);
        const simState = dist < 130 ? 'STOPPED' : simStates[tick % simStates.length];
        const simAqi = simAqiSamples[tick % simAqiSamples.length];
        tick += 1;

        setSensorData({
          irL: Math.random() > 0.78,
          irR: Math.random() > 0.78,
          dist,
          fire: false,
          flameRaw: Math.floor(3450 + Math.random() * 420),
          fall: Math.random() > 0.97,
          hr: Math.floor(72 + Math.random() * 14),
          spo2: Math.floor(96 + Math.random() * 4),
          aqi: simAqi,
          state: simState,
          pong: Date.now(),
        });
        setPing(Math.floor(4 + Math.random() * 28));
      }, 800);
    } else {
      clearInterval(demoIntervalRef.current);
      if (statusRef.current === 'DEMO') {
        setStatus('DISCONNECTED');
        setPing(null);
        setSensorData(INITIAL_SENSOR_DATA);
        addLog('SYS', { event: 'demo_off' });
        manualDisconnectRef.current = false;
        connectInternal();
      }
    }
    return () => clearInterval(demoIntervalRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoMode]);

  return {
    url, setUrl,
    status, ping, sensorData,
    demoMode, setDemoMode,
    log, send,
    connect, disconnect,
  };
}
