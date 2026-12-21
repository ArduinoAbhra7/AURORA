import { useCallback, useEffect, useRef, useState } from 'react';
import auroraLogo from '../assets/aurora-logo.svg';
import {
  bindActiveWifi,
  connectToRoverWifi,
  getCurrentWifiStatus,
  isNativeAndroid,
  listenAppResume,
  openSystemWifiSettings,
  requestWifiPermission,
} from '../utils/roverWifi';

const ROVER_SSID = 'Aurora_AC621';
const ROVER_PASS = 'aurora721441';
const WS_CONNECT_TIMEOUT_MS = 5000;

export default function ConnectionScreen({ ws, onConnected, onEnterSimulator }) {
  const [wifiInfo, setWifiInfo] = useState({
    native: isNativeAndroid(),
    ssid: null,
    permissionGranted: true,
    locationEnabled: true,
    wifiEnabled: true,
  });
  const [phase, setPhase] = useState('READY'); // READY | CONNECTING_WIFI | OPENED_SETTINGS | WAITING_WS | ERROR
  const [errorMsg, setErrorMsg] = useState('');

  const wsTimeoutRef = useRef(null);
  const waitingSettingsReturnRef = useRef(false);
  const statusRef = useRef(ws.status);
  statusRef.current = ws.status;

  const clearWsTimeout = useCallback(() => {
    if (wsTimeoutRef.current) {
      clearTimeout(wsTimeoutRef.current);
      wsTimeoutRef.current = null;
    }
  }, []);

  const refreshWifiStatus = useCallback(async () => {
    const info = await getCurrentWifiStatus();
    setWifiInfo(info);
    return info;
  }, []);

  const startWsVerification = useCallback(async () => {
    clearWsTimeout();
    setErrorMsg('');
    setPhase('WAITING_WS');

    await bindActiveWifi();
    ws.connect();

    wsTimeoutRef.current = setTimeout(() => {
      if (statusRef.current !== 'CONNECTED') {
        setPhase('ERROR');
        setErrorMsg('CONNECTION FAILED. Ensure Rover is ON and Wi-Fi is connected.');
      }
    }, WS_CONNECT_TIMEOUT_MS);
  }, [clearWsTimeout, ws]);

  // Auto-enter demo when ?demo=1 is passed in web URL
  useEffect(() => {
    if (!wifiInfo.native && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('demo') === '1') {
        onEnterSimulator();
      }
    }
  }, [wifiInfo.native, onEnterSimulator]);

  // Initial permission request + periodic SSID polling
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      if (isNativeAndroid()) {
        await requestWifiPermission();
      }
      if (!cancelled) {
        await refreshWifiStatus();
      }
    };
    init();

    const pollId = setInterval(() => {
      if (!waitingSettingsReturnRef.current) {
        refreshWifiStatus();
      }
    }, 1500);

    const unlistenResume = listenAppResume(async () => {
      const info = await refreshWifiStatus();
      if (waitingSettingsReturnRef.current || info.ssid === ROVER_SSID) {
        waitingSettingsReturnRef.current = false;
        await startWsVerification();
      }
    });

    return () => {
      cancelled = true;
      clearInterval(pollId);
      unlistenResume();
      clearWsTimeout();
    };
  }, [clearWsTimeout, refreshWifiStatus, startWsVerification]);

  // Auto-transition when SSID == Aurora_AC621 OR WebSocket connects
  useEffect(() => {
    if (wifiInfo.ssid === ROVER_SSID) {
      clearWsTimeout();
      bindActiveWifi().finally(() => {
        if (ws.status === 'DISCONNECTED') {
          ws.connect();
        }
        onConnected();
      });
      return;
    }

    if (ws.status === 'CONNECTED') {
      clearWsTimeout();
      onConnected();
    }
  }, [clearWsTimeout, onConnected, wifiInfo.ssid, ws]);

  const handleConnectToRover = async () => {
    clearWsTimeout();
    setErrorMsg('');
    setPhase('CONNECTING_WIFI');

    const result = await connectToRoverWifi(ROVER_SSID, ROVER_PASS);

    if (result.connected) {
      await refreshWifiStatus();
      await startWsVerification();
      return;
    }

    if (result.openedSettings) {
      waitingSettingsReturnRef.current = true;
      setPhase('OPENED_SETTINGS');
      return;
    }

    await startWsVerification();
  };

  const handleOpenSettings = async () => {
    waitingSettingsReturnRef.current = true;
    setPhase('OPENED_SETTINGS');
    await openSystemWifiSettings();
  };

  const isRoverSsid = wifiInfo.ssid === ROVER_SSID;
  const displayedSsid = wifiInfo.ssid
    ? wifiInfo.ssid
    : wifiInfo.native
      ? !wifiInfo.permissionGranted
        ? 'Location permission needed'
        : !wifiInfo.locationEnabled
          ? 'Turn on Location to view Wi-Fi name'
          : 'Not connected to Wi-Fi'
      : 'Web browser preview';

  return (
    <div className="preflight-wrap">
      <div className="preflight-hero">
        <img src={auroraLogo} alt="AURORA Health and Protection" className="preflight-logo" />
        <h2 className="preflight-heading">ROVER CONNECTION</h2>
        <p className="preflight-copy">
          {wifiInfo.native
            ? 'Connect your phone to your AURORA safety companion to monitor vitals, air quality, and fall protection.'
            : 'Web Demo Mode: test the full AURORA companion interface with simulated rover and wearable data, or connect locally on Android.'}
        </p>
      </div>

      {!wifiInfo.native && (
        <button
          type="button"
          className="btn btn-primary btn-full"
          onClick={onEnterSimulator}
        >
          Launch Interactive Web Demo
        </button>
      )}

      {/* Step-by-step connection summary */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">Connection Checklist</span>
          <span className={`pill ${isRoverSsid ? 'pill-safe' : 'pill-neutral'}`}>
            {isRoverSsid ? 'Ready' : 'Setup required'}
          </span>
        </div>

        <div>
          <div className="check-row">
            <div>
              <div className="check-title">Current Wi-Fi Network</div>
              <div className="check-sub">{displayedSsid}</div>
            </div>
            <span className={`pill ${isRoverSsid ? 'pill-safe' : 'pill-caution'}`}>
              {isRoverSsid ? ROVER_SSID : 'Not matched'}
            </span>
          </div>

          <div className="check-row">
            <div>
              <div className="check-title">Live Health &amp; Safety Link</div>
              <div className="check-sub mono-num">{ws.url}</div>
            </div>
            <span className={`pill ${ws.status === 'CONNECTED' ? 'pill-safe' : 'pill-neutral'}`}>
              {ws.status === 'CONNECTED'
                ? 'Connected'
                : phase === 'WAITING_WS'
                  ? 'Checking...'
                  : 'Waiting'}
            </span>
          </div>
        </div>
      </div>

      {/* Troubleshooting & guidance banners */}
      {phase === 'CONNECTING_WIFI' && (
        <div className="card">
          <div className="card-title">Opening Wi-Fi prompt</div>
          <p className="card-caption">
            Confirm the Android prompt to join <strong>{ROVER_SSID}</strong>.
          </p>
        </div>
      )}

      {phase === 'OPENED_SETTINGS' && (
        <div className="card">
          <div className="card-title">Select {ROVER_SSID} in Settings</div>
          <p className="card-caption">
            Choose <strong>{ROVER_SSID}</strong> from your Wi-Fi list, then return to AURORA. If Android says &ldquo;No Internet&rdquo;, stay connected — AURORA works offline over local Wi-Fi.
          </p>
        </div>
      )}

      {phase === 'WAITING_WS' && (
        <div className="card">
          <div className="card-title">Verifying connection...</div>
          <p className="card-caption">
            Waiting for live sensor updates on {ws.url}. Even if Android notes &ldquo;No Internet&rdquo;, local monitoring stays active.
          </p>
        </div>
      )}

      {phase === 'ERROR' && (
        <div className="card" style={{ borderColor: 'var(--status-alert-border)', backgroundColor: 'var(--status-alert-soft)' }}>
          <div className="card-title" style={{ color: 'var(--status-alert)' }}>
            Connection could not be verified
          </div>
          <p className="card-caption" style={{ color: 'var(--status-alert)' }}>
            {errorMsg}
          </p>
        </div>
      )}

      {/* Primary Action Controls */}
      <div className="stack-sm">
        {!isRoverSsid && (
          <button
            type="button"
            className="btn btn-primary btn-full"
            onClick={phase === 'ERROR' ? startWsVerification : handleConnectToRover}
            disabled={phase === 'CONNECTING_WIFI' || phase === 'WAITING_WS'}
          >
            {phase === 'ERROR'
              ? 'Retry Connection'
              : phase === 'WAITING_WS'
                ? 'Connecting...'
                : '[ CONNECT TO ROVER ]'}
          </button>
        )}

        {phase === 'ERROR' && (
          <button
            type="button"
            className="btn btn-secondary btn-full"
            onClick={handleConnectToRover}
          >
            Reconnect Wi-Fi ({ROVER_SSID})
          </button>
        )}

        {wifiInfo.native && (
          <button
            type="button"
            className="btn btn-secondary btn-full"
            onClick={handleOpenSettings}
          >
            Open Phone Wi-Fi Settings
          </button>
        )}

        {wifiInfo.native && !wifiInfo.permissionGranted && (
          <button
            type="button"
            className="btn btn-secondary btn-full"
            onClick={async () => {
              await requestWifiPermission();
              await refreshWifiStatus();
            }}
          >
            Allow Wi-Fi Name Access
          </button>
        )}

        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={onEnterSimulator}
        >
          Preview with Sample Health Data
        </button>
      </div>
    </div>
  );
}
