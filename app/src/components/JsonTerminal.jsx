import { useState } from 'react';

export default function JsonTerminal({ log }) {
  const [open, setOpen] = useState(false);

  const describeDir = (dir) => {
    if (dir === 'RX') return { cls: 'pill-safe', label: 'RX' };
    if (dir === 'TX') return { cls: 'pill-teal', label: 'TX' };
    if (dir === 'TX_SIM') return { cls: 'pill-cobalt', label: 'SIM' };
    if (dir === 'SYS') return { cls: 'pill-neutral', label: 'SYS' };
    return { cls: 'pill-alert', label: 'ERR' };
  };

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Telemetry Stream</div>
          <div className="card-caption">{log.length} packets buffered</div>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide' : 'Inspect'}
        </button>
      </div>

      {open && (
        <div className="log-list">
          {log.slice(0, 35).map((entry, index) => {
            const meta = describeDir(entry.dir);
            const timeText = entry.ts.split('T')[1].slice(0, 8);
            return (
              <div key={index} className="log-item">
                <div className="log-item-head">
                  <span className={`pill ${meta.cls}`}>{meta.label}</span>
                  <span className="timestamp-text mono-num">{timeText}</span>
                </div>
                <div className="log-payload-text mono-num">{JSON.stringify(entry.data)}</div>
              </div>
            );
          })}

          {log.length === 0 && (
            <div className="card-caption" style={{ padding: '10px 0', textAlign: 'center' }}>
              No packets received yet.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
