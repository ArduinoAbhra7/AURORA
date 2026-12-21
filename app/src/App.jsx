import { useState, useCallback, useEffect, useRef } from 'react';
import useWebSocket from './hooks/useWebSocket';
import useStopwatch from './hooks/useStopwatch';
import { exitAndroidApp, listenAppLifecycle } from './utils/roverWifi';
import {
  buildSosSpeechText,
  checkCallPermission,
  requestCallPermission,
  speakSosMessage,
  stopSosSpeech,
  triggerEmergencyCall,
} from './utils/sosCall';
import ConnectionScreen from './components/ConnectionScreen';
import HeaderBar from './components/HeaderBar';
import BottomNav from './components/BottomNav';
import DrivePad from './components/DrivePad';
import TurnMacros from './components/TurnMacros';
import ObstacleRadar from './components/ObstacleRadar';
import FlameAlert from './components/FlameAlert';
import WristbandHUD from './components/WristbandHUD';
import SpeedControl from './components/SpeedControl';
import CollisionGuard from './components/CollisionGuard';
import Stopwatch from './components/Stopwatch';
import JsonTerminal from './components/JsonTerminal';

const TAB_TITLES = {
  status: 'AURORA',
  health: 'Health Data',
  protection: 'Rover & Safety',
  profile: 'Device & ID',
};

const DEFAULT_MEDICAL_ID = {
  name: 'Alex Morgan',
  bloodGroup: 'O+',
  emergencyContact: '+1 (555) 014-8920',
  notes: 'No known drug allergies',
};

const DEFAULT_HELPLINE = {
  number: '+1 (555) 014-8920',
  autoCallEnabled: true,
  autoSpeakEnabled: true,
  speakDelaySec: 6,
  customMessage: '',
};

export default function App() {
  const ws = useWebSocket();
  const stopwatch = useStopwatch();

  const [preflightDone, setPreflightDone] = useState(false);
  const [activeTab, setActiveTab] = useState('status');
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('aurora_theme') === 'dark' ? 'dark' : 'light';
    } catch (_) {
      return 'light';
    }
  });

  const [mode, setMode] = useState('MANUAL');
  const [speed, setSpeed] = useState(172);
  const [guard, setGuard] = useState(true);

  const [lastUpdated, setLastUpdated] = useState(null);
  const firstRenderRef = useRef(true);
  const wasBackgroundedRef = useRef(false);
  const preflightDoneRef = useRef(preflightDone);
  preflightDoneRef.current = preflightDone;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const wsStatusRef = useRef(ws.status);
  wsStatusRef.current = ws.status;

  // Restore Wi-Fi Setup when returning from background offline or pressing back on Home
  useEffect(() => {
    return listenAppLifecycle({
      onBackground: () => {
        wasBackgroundedRef.current = true;
      },
      onForeground: () => {
        if (!wasBackgroundedRef.current) return;
        wasBackgroundedRef.current = false;
        if (preflightDoneRef.current && wsStatusRef.current !== 'CONNECTED') {
          ws.setDemoMode(false);
          setActiveTab('status');
          setPreflightDone(false);
        }
      },
      onBackButton: () => {
        if (!preflightDoneRef.current) {
          exitAndroidApp();
          return;
        }
        if (activeTabRef.current !== 'status') {
          setActiveTab('status');
          return;
        }
        ws.setDemoMode(false);
        setPreflightDone(false);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [medicalIdOpen, setMedicalIdOpen] = useState(false);
  const [editingMedicalId, setEditingMedicalId] = useState(false);
  const [medicalId, setMedicalId] = useState(() => {
    try {
      const saved = localStorage.getItem('aurora_medical_id');
      return saved ? { ...DEFAULT_MEDICAL_ID, ...JSON.parse(saved) } : DEFAULT_MEDICAL_ID;
    } catch (_) {
      return DEFAULT_MEDICAL_ID;
    }
  });

  const [helpline, setHelpline] = useState(() => {
    try {
      const saved = localStorage.getItem('aurora_helpline');
      return saved ? { ...DEFAULT_HELPLINE, ...JSON.parse(saved) } : DEFAULT_HELPLINE;
    } catch (_) {
      return DEFAULT_HELPLINE;
    }
  });
  const [callPermGranted, setCallPermGranted] = useState(false);
  const [sosCountdown, setSosCountdown] = useState(null);
  const [callNotice, setCallNotice] = useState('');
  const prevFallRef = useRef(false);
  const lastAutoCallAtRef = useRef(0);

  const updateHelpline = useCallback((patch) => {
    setHelpline((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem('aurora_helpline', JSON.stringify(next));
      } catch (_) {}
      return next;
    });
  }, []);

  useEffect(() => {
    checkCallPermission().then((res) => {
      setCallPermGranted(Boolean(res?.granted));
    });
  }, []);

  useEffect(() => {
    if (firstRenderRef.current) {
      firstRenderRef.current = false;
      return;
    }
    setLastUpdated(
      new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    );
  }, [ws.sensorData]);

  // If wearable fall triggers SOS, sync Rover mode back to MANUAL to match firmware stop
  useEffect(() => {
    if (ws.sensorData.fall && mode === 'AUTO') {
      setMode('MANUAL');
    }
  }, [ws.sensorData.fall, mode]);

  const launchHelplineCall = useCallback(async () => {
    const msg = buildSosSpeechText({
      medicalId,
      sensorData: ws.sensorData,
      customMessage: helpline.customMessage,
    });
    const res = await triggerEmergencyCall({
      number: helpline.number,
      message: msg,
      autoSpeak: helpline.autoSpeakEnabled,
      speakDelaySec: helpline.speakDelaySec,
    });
    if (res?.ok) {
      setCallNotice(
        res.dialedOnly
          ? `Opened dialer for ${res.number} (grant Phone permission for direct auto-call)`
          : `Calling ${res.number}${helpline.autoSpeakEnabled ? ` • voice alert in ${helpline.speakDelaySec}s` : ''}`,
      );
    } else {
      setCallNotice(res?.reason || 'Could not start call');
    }
  }, [helpline, medicalId, ws.sensorData]);

  // Trigger 5s safety countdown on live Band SOS/Fall (skipped in Demo mode)
  useEffect(() => {
    const isDemoActive = ws.demoMode || ws.status === 'DEMO';
    const isFall = Boolean(ws.sensorData.fall);
    const risingEdge = isFall && !prevFallRef.current;
    prevFallRef.current = isFall;

    if (!isFall) {
      setSosCountdown(null);
      stopSosSpeech();
      return;
    }

    if (
      risingEdge &&
      !isDemoActive &&
      helpline.autoCallEnabled &&
      helpline.number.trim() !== '' &&
      Date.now() - lastAutoCallAtRef.current > 30000
    ) {
      setSosCountdown(5);
    }
  }, [ws.sensorData.fall, ws.demoMode, ws.status, helpline.autoCallEnabled, helpline.number]);

  useEffect(() => {
    if (sosCountdown === null) return undefined;
    if (sosCountdown <= 0) {
      setSosCountdown(null);
      lastAutoCallAtRef.current = Date.now();
      launchHelplineCall();
      return undefined;
    }
    const timer = setTimeout(() => {
      setSosCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [sosCountdown, launchHelplineCall]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('aurora_theme', next);
      } catch (_) {}
      return next;
    });
  }, []);

  const handlePreflightComplete = useCallback(() => {
    setPreflightDone(true);
  }, []);

  const handleEnterSimulator = useCallback(() => {
    ws.setDemoMode(true);
    setPreflightDone(true);
  }, [ws]);

  const handleTogglePatrol = () => {
    if (navigator.vibrate) navigator.vibrate(25);
    if (mode === 'AUTO') {
      setMode('MANUAL');
      ws.send({ mode: 'MANUAL' });
      ws.send({ cmd: 'STOP' });
    } else {
      setMode('AUTO');
      ws.send({ mode: 'AUTO' });
    }
  };

  const handleManualSend = useCallback(
    (payload) => {
      if (payload?.cmd) {
        setMode('MANUAL');
      }
      ws.send(payload);
    },
    [ws],
  );

  const handleSpeed = (val) => {
    setSpeed(val);
    ws.send({ speed: val });
  };

  const handleGuard = (val) => {
    setGuard(val);
    ws.send({ guard: val });
  };

  const handleSaveMedicalId = (e) => {
    e.preventDefault();
    try {
      localStorage.setItem('aurora_medical_id', JSON.stringify(medicalId));
    } catch (_) {}
    setEditingMedicalId(false);
  };

  const isConnected = ws.status === 'CONNECTED';
  const isDemo = ws.demoMode || ws.status === 'DEMO';
  const isPatrol = mode === 'AUTO';
  const hasUrgentAlert =
    ws.sensorData.fall ||
    ws.sensorData.fire ||
    (ws.sensorData.aqi !== null && ws.sensorData.aqi > 1500);

  const distDisplay =
    ws.sensorData.dist > 0 && ws.sensorData.dist < 8190
      ? `${ws.sensorData.dist} mm`
      : '-- mm';

  const roverStateBadge =
    ws.sensorData.state === 'CRUISING'
      ? { cls: 'pill-safe', label: 'Patrol Active' }
      : ws.sensorData.state === 'SCANNING'
        ? { cls: 'pill-cobalt', label: 'Scanning Path' }
        : ws.sensorData.state === 'STOPPED'
          ? { cls: 'pill-alert', label: 'Brake Engaged' }
          : { cls: 'pill-neutral', label: 'Standby' };

  const bannerState = (() => {
    if (ws.sensorData.fall) {
      return {
        urgent: true,
        title: 'SOS / Fall Alert Active',
        sub: 'Rover halted. Auto-clears after 15s.',
      };
    }
    if (ws.sensorData.fire) {
      return {
        urgent: true,
        title: 'Fire / Heat Hazard',
        sub: 'Flame sensor triggered near rover.',
      };
    }
    if (!isConnected && !isDemo) {
      return {
        urgent: false,
        title: 'Rover Offline',
        sub: 'Reconnecting every 2 seconds…',
      };
    }
    return {
      urgent: false,
      title: isDemo ? 'Preview Mode' : 'Protection Active',
      sub: `${medicalId.name} • ${medicalId.bloodGroup}`,
    };
  })();

  if (!preflightDone) {
    return (
      <div className="app-viewport" data-theme={theme}>
        <div className="app-shell">
          <HeaderBar
            title="Rover Setup"
            ws={ws}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
          <ConnectionScreen
            ws={ws}
            onConnected={handlePreflightComplete}
            onEnterSimulator={handleEnterSimulator}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="app-viewport" data-theme={theme}>
      <div className="app-shell">
        <HeaderBar
          title={TAB_TITLES[activeTab]}
          ws={ws}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenSetup={() => {
            ws.setDemoMode(false);
            setPreflightDone(false);
          }}
          showLogo={activeTab === 'status'}
        />

        {!isConnected && !isDemo && (
          <div className="offline-strip" role="status" aria-live="polite">
            <span>Rover offline — auto-reconnecting</span>
            <button type="button" className="notice-link-btn" onClick={ws.connect}>
              Retry
            </button>
          </div>
        )}

        {sosCountdown !== null && (
          <div className="sos-call-bar" role="alert">
            <div className="sos-call-text">
              <strong>Auto-calling helpline in {sosCountdown}s</strong>
              <span className="mono-num">{helpline.number}</span>
            </div>
            <div className="sos-call-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  setSosCountdown(null);
                  lastAutoCallAtRef.current = Date.now();
                  launchHelplineCall();
                }}
              >
                Call Now
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => {
                  setSosCountdown(null);
                  stopSosSpeech();
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <main className="app-body">
          {/* ===== TAB 1: HOME (SECTIONED: STATUS + WEARABLE BAND + ESCORT ROVER) ===== */}
          {activeTab === 'status' && (
            <div className="stack-lg">
              {/* SECTION 1: SYSTEM STATUS */}
              <section className="section-block" aria-label="Safety summary">
                <div className={`status-banner ${bannerState.urgent ? 'is-urgent' : ''}`}>
                  <div className="status-banner-main">
                    <span
                      className={`status-indicator ${
                        bannerState.urgent
                          ? 'ind-alert'
                          : isConnected || isDemo
                            ? 'ind-safe'
                            : 'ind-warn'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="status-banner-text">
                      <div className="status-banner-title">{bannerState.title}</div>
                      <div className="status-banner-sub">{bannerState.sub}</div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        setActiveTab('profile');
                        setMedicalIdOpen(true);
                      }}
                    >
                      Medical ID
                    </button>
                  </div>

                  <div className="quick-chip-row">
                    <span className={`pill ${ws.sensorData.fall ? 'pill-alert' : 'pill-safe'}`}>
                      Band SOS: {ws.sensorData.fall ? 'TRIGGERED' : 'Safe'}
                    </span>
                    <span className={`pill ${ws.sensorData.fire ? 'pill-alert' : 'pill-safe'} mono-num`}>
                      Flame: {ws.sensorData.fire ? 'HAZARD' : 'Clear'}
                      {ws.sensorData.flameRaw !== null && ws.sensorData.flameRaw !== undefined
                        ? ` (${ws.sensorData.flameRaw})`
                        : ''}
                    </span>
                    {(ws.sensorData.fall || ws.sensorData.fire) && (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={launchHelplineCall}
                      >
                        Call Helpline
                      </button>
                    )}
                  </div>
                </div>
              </section>

              {/* SECTION 2: WEARABLE BAND */}
              <WristbandHUD
                fall={ws.sensorData.fall}
                hr={ws.sensorData.hr}
                spo2={ws.sensorData.spo2}
                aqi={ws.sensorData.aqi}
                lastUpdated={lastUpdated}
                compact
              />

              {/* SECTION 3: ESCORT ROVER */}
              <section className="section-block" aria-label="Escort rover controls">
                <div className="section-head">
                  <span className="section-label">Escort Rover</span>
                  <span className="timestamp-text mono-num">ToF {distDisplay}</span>
                </div>

                <div className="card">
                  {/* Live rover state row */}
                  <div className="rover-live-strip">
                    <span className={`pill ${roverStateBadge.cls}`}>{roverStateBadge.label}</span>
                    <span className="rover-ir-mini">
                      Side IR: L {ws.sensorData.irL ? 'Near' : 'OK'} · R{' '}
                      {ws.sensorData.irR ? 'Near' : 'OK'}
                    </span>
                  </div>

                  {/* LARGE PATROL MODE TOGGLE BUTTON */}
                  <button
                    type="button"
                    className={`patrol-hero-btn ${isPatrol ? 'is-patrolling' : ''}`}
                    onClick={handleTogglePatrol}
                    aria-pressed={isPatrol}
                  >
                    <div className="patrol-btn-icon" aria-hidden="true">
                      {isPatrol ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="6" width="12" height="12" rx="2" />
                        </svg>
                      ) : (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <polygon points="5 3 19 12 5 21 5 3" fill="currentColor" />
                        </svg>
                      )}
                    </div>
                    <div className="patrol-btn-text">
                      <span className="patrol-btn-title">
                        {isPatrol ? 'PATROL MODE ON — TAP TO STOP' : 'START PATROL MODE'}
                      </span>
                      <span className="patrol-btn-sub">
                        {isPatrol
                          ? 'Autonomous obstacle avoidance running'
                          : 'Auto navigate with 130 mm laser brake'}
                      </span>
                    </div>
                    <span className={`patrol-state-tag ${isPatrol ? 'is-on' : ''}`}>
                      {isPatrol ? 'AUTO' : 'OFF'}
                    </span>
                  </button>

                  {/* Hairline divider before Manual controls */}
                  <div className="section-divider">
                    <span>Manual Control</span>
                  </div>

                  <DrivePad send={handleManualSend} />
                  <TurnMacros send={handleManualSend} />
                </div>
              </section>
            </div>
          )}

          {/* ===== TAB 2: HEALTH DATA ===== */}
          {activeTab === 'health' && (
            <div className="stack-md">
              <WristbandHUD
                fall={ws.sensorData.fall}
                hr={ws.sensorData.hr}
                spo2={ws.sensorData.spo2}
                aqi={ws.sensorData.aqi}
                lastUpdated={lastUpdated}
                compact={false}
              />

              <div className="card">
                <div className="card-header">
                  <div className="card-title">Recent Readings</div>
                  <span className="timestamp-text mono-num">
                    {ws.log.filter((e) => e.dir === 'RX').length} saved
                  </span>
                </div>

                <div className="log-list">
                  {ws.log
                    .filter((entry) => entry.dir === 'RX')
                    .slice(0, 8)
                    .map((entry, idx) => {
                      const d = entry.data || {};
                      const timeText = entry.ts.split('T')[1].slice(0, 8);
                      return (
                        <div key={idx} className="log-item">
                          <div className="log-item-head">
                            <span className="metric-name mono-num" style={{ fontSize: '12px' }}>
                              {d.hr ?? '--'} BPM · {d.spo2 ?? '--'}% · AQI {d.aqi ?? '--'}
                            </span>
                            <span className="timestamp-text mono-num">{timeText}</span>
                          </div>
                          <div className="card-caption">
                            {d.fall ? 'SOS Active' : 'Normal'} · {d.dist ?? '--'} mm front
                          </div>
                        </div>
                      );
                    })}

                  {ws.log.filter((entry) => entry.dir === 'RX').length === 0 && (
                    <div className="card-caption" style={{ padding: '8px 0' }}>
                      Connect to Rover or turn on Sample Mode to record vitals.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ===== TAB 3: ROVER & SAFETY ===== */}
          {activeTab === 'protection' && (
            <div className="stack-md">
              <FlameAlert
                fire={ws.sensorData.fire}
                flameRaw={ws.sensorData.flameRaw}
                lastUpdated={lastUpdated}
              />
              <ObstacleRadar sensorData={ws.sensorData} lastUpdated={lastUpdated} />
              <CollisionGuard guard={guard} onGuard={handleGuard} />
              <SpeedControl speed={speed} onSpeed={handleSpeed} />
              <Stopwatch stopwatch={stopwatch} />
            </div>
          )}

          {/* ===== TAB 4: DEVICE & ID ===== */}
          {activeTab === 'profile' && (
            <div className="stack-md">
              {/* Editable Helpline & Auto-Speak Card */}
              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title">Emergency Helpline</div>
                    <div className="card-caption">
                      Auto-dials on Band SOS &amp; speaks alert on speakerphone
                    </div>
                  </div>
                  <span className={`pill ${helpline.autoCallEnabled ? 'pill-safe' : 'pill-neutral'}`}>
                    {helpline.autoCallEnabled ? 'Armed' : 'Off'}
                  </span>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="helpline-number">
                    Helpline Number (saved automatically)
                  </label>
                  <input
                    id="helpline-number"
                    type="tel"
                    className="text-input mono-num"
                    value={helpline.number}
                    onChange={(e) => updateHelpline({ number: e.target.value })}
                    placeholder="e.g. +919876543210 or 112"
                  />
                </div>

                <div className="check-row">
                  <div>
                    <div className="check-title">Auto-Call on Band SOS</div>
                    <div className="check-sub">5s cancel countdown before dialing</div>
                  </div>
                  <button
                    type="button"
                    className={`toggle-switch ${helpline.autoCallEnabled ? 'is-on' : 'is-off'}`}
                    onClick={() => updateHelpline({ autoCallEnabled: !helpline.autoCallEnabled })}
                  >
                    {helpline.autoCallEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="check-row">
                  <div>
                    <div className="check-title">Auto-Speak Alert on Call</div>
                    <div className="check-sub">Plays voice alert loudly on speakerphone</div>
                  </div>
                  <button
                    type="button"
                    className={`toggle-switch ${helpline.autoSpeakEnabled ? 'is-on' : 'is-off'}`}
                    onClick={() => updateHelpline({ autoSpeakEnabled: !helpline.autoSpeakEnabled })}
                  >
                    {helpline.autoSpeakEnabled ? 'On' : 'Off'}
                  </button>
                </div>

                {helpline.autoSpeakEnabled && (
                  <>
                    <div className="field-group">
                      <span className="field-label">Wait before speaking (ring/answer delay)</span>
                      <div className="timer-btn-row">
                        {[4, 6, 8, 10].map((sec) => (
                          <button
                            key={sec}
                            type="button"
                            className={`btn btn-sm ${
                              helpline.speakDelaySec === sec ? 'btn-primary' : 'btn-secondary'
                            }`}
                            style={{ flex: 1 }}
                            onClick={() => updateHelpline({ speakDelaySec: sec })}
                          >
                            {sec}s
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="field-group">
                      <label className="field-label" htmlFor="sos-custom-msg">
                        Custom Voice Message (leave blank for auto vitals + ID)
                      </label>
                      <input
                        id="sos-custom-msg"
                        type="text"
                        className="text-input"
                        value={helpline.customMessage}
                        onChange={(e) => updateHelpline({ customMessage: e.target.value })}
                        placeholder="Emergency alert! Please check on me immediately."
                      />
                    </div>
                  </>
                )}

                {!callPermGranted && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary btn-full"
                    onClick={async () => {
                      const res = await requestCallPermission();
                      setCallPermGranted(Boolean(res?.granted));
                    }}
                  >
                    Allow Direct Phone Call Permission
                  </button>
                )}

                <div className="timer-btn-row">
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() => {
                      const text = buildSosSpeechText({
                        medicalId,
                        sensorData: ws.sensorData,
                        customMessage: helpline.customMessage,
                      });
                      speakSosMessage(text);
                    }}
                  >
                    Test Voice
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    style={{ flex: 1 }}
                    onClick={launchHelplineCall}
                  >
                    Call Now
                  </button>
                </div>

                {callNotice && <div className="card-caption">{callNotice}</div>}
              </div>

              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title">Medical ID</div>
                    <div className="card-caption">{medicalId.name} • {medicalId.bloodGroup}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => setMedicalIdOpen(!medicalIdOpen)}
                  >
                    {medicalIdOpen ? 'Hide' : 'Open'}
                  </button>
                </div>

                {medicalIdOpen && !editingMedicalId && (
                  <div className="metric-list">
                    <div className="check-row">
                      <span className="check-sub">Name</span>
                      <span className="check-title">{medicalId.name}</span>
                    </div>
                    <div className="check-row">
                      <span className="check-sub">Blood group</span>
                      <span className="pill pill-teal">{medicalId.bloodGroup}</span>
                    </div>
                    <div className="check-row">
                      <span className="check-sub">Emergency contact</span>
                      <span className="check-title mono-num">{medicalId.emergencyContact}</span>
                    </div>
                    <div className="check-row">
                      <span className="check-sub">Notes</span>
                      <span className="check-title">{medicalId.notes}</span>
                    </div>
                    <div style={{ paddingTop: '10px' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary btn-full"
                        onClick={() => setEditingMedicalId(true)}
                      >
                        Edit Medical ID
                      </button>
                    </div>
                  </div>
                )}

                {medicalIdOpen && editingMedicalId && (
                  <form className="stack-sm" onSubmit={handleSaveMedicalId}>
                    <div className="field-group">
                      <label className="field-label" htmlFor="med-name">Full name</label>
                      <input
                        id="med-name"
                        className="text-input"
                        value={medicalId.name}
                        onChange={(e) => setMedicalId({ ...medicalId, name: e.target.value })}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="med-blood">Blood group</label>
                      <input
                        id="med-blood"
                        className="text-input"
                        value={medicalId.bloodGroup}
                        onChange={(e) => setMedicalId({ ...medicalId, bloodGroup: e.target.value })}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="med-contact">Emergency contact</label>
                      <input
                        id="med-contact"
                        className="text-input"
                        value={medicalId.emergencyContact}
                        onChange={(e) =>
                          setMedicalId({ ...medicalId, emergencyContact: e.target.value })
                        }
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="med-notes">Medical notes</label>
                      <input
                        id="med-notes"
                        className="text-input"
                        value={medicalId.notes}
                        onChange={(e) => setMedicalId({ ...medicalId, notes: e.target.value })}
                      />
                    </div>
                    <div className="timer-btn-row">
                      <button type="submit" className="btn btn-sm btn-primary" style={{ flex: 1 }}>
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        style={{ flex: 1 }}
                        onClick={() => setEditingMedicalId(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="card">
                <div className="card-header">
                  <div className="card-title">Rover Link</div>
                  <span className={`pill ${isConnected ? 'pill-safe' : 'pill-neutral'}`}>
                    {isConnected ? 'Online' : ws.status}
                  </span>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="ws-endpoint">WebSocket URL</label>
                  <input
                    id="ws-endpoint"
                    type="text"
                    className="text-input mono-num"
                    value={ws.url}
                    onChange={(e) => ws.setUrl(e.target.value)}
                    spellCheck={false}
                    placeholder="ws://192.168.4.1:81"
                  />
                </div>

                <div className="timer-btn-row">
                  <button
                    type="button"
                    className={`btn btn-sm ${isConnected ? 'btn-secondary' : 'btn-primary'}`}
                    style={{ flex: 1 }}
                    onClick={() => (isConnected ? ws.disconnect() : ws.connect())}
                    disabled={ws.demoMode}
                  >
                    {isConnected ? 'Disconnect' : 'Connect'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    style={{ flex: 1 }}
                    onClick={() => {
                      ws.setDemoMode(false);
                      setPreflightDone(false);
                    }}
                  >
                    Wi-Fi Setup
                  </button>
                </div>

                <div className="check-row">
                  <div>
                    <div className="check-title">Sample Data Mode</div>
                    <div className="check-sub">Test UI without hardware</div>
                  </div>
                  <button
                    type="button"
                    className={`toggle-switch ${ws.demoMode ? 'is-on' : 'is-off'}`}
                    onClick={() => ws.setDemoMode(!ws.demoMode)}
                  >
                    {ws.demoMode ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="check-row">
                  <span className="check-title">Ping</span>
                  <span className="check-title mono-num">
                    {ws.ping !== null ? `${ws.ping} ms` : '-- ms'}
                  </span>
                </div>
              </div>

              <div className="card">
                <div className="card-header">
                  <div>
                    <div className="card-title">Theme</div>
                    <div className="card-caption">{theme === 'light' ? 'Light' : 'Dark'} appearance</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={toggleTheme}
                  >
                    Use {theme === 'light' ? 'Dark' : 'Light'}
                  </button>
                </div>
              </div>

              <JsonTerminal log={ws.log} />
            </div>
          )}
        </main>

        <BottomNav
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          hasUrgentAlert={hasUrgentAlert}
        />
      </div>
    </div>
  );
}
