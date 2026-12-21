import auroraLogo from '../assets/aurora-logo.svg';

export default function HeaderBar({
  title,
  ws,
  theme,
  onToggleTheme,
  onOpenSetup,
  showLogo = false,
}) {
  const isOnline = ws.status === 'CONNECTED';
  const isDemo = ws.demoMode || ws.status === 'DEMO';

  const statusText = isDemo
    ? 'Demo'
    : isOnline
      ? ws.ping !== null
        ? `${ws.ping} ms`
        : 'Online'
      : ws.status === 'CONNECTING'
        ? 'Linking…'
        : 'Offline';

  return (
    <header className="app-header">
      <div className="header-left">
        {showLogo && (
          <img src={auroraLogo} alt="AURORA" className="header-logo" />
        )}
        <div className="header-titles">
          <h1 className="header-screen-title">{title}</h1>
        </div>
      </div>

      <div className="header-actions">
        <span
          className={`header-conn-chip ${
            isDemo ? 'is-demo' : isOnline ? 'is-online' : 'is-offline'
          }`}
        >
          <span className="conn-dot" aria-hidden="true" />
          <span className="mono-num">{statusText}</span>
        </span>

        {onOpenSetup && (
          <button
            type="button"
            className="icon-pill-btn"
            onClick={onOpenSetup}
            title="Wi-Fi Setup"
          >
            Wi-Fi
          </button>
        )}

        <button
          type="button"
          className="icon-pill-btn"
          onClick={onToggleTheme}
          aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
          title={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
        >
          {theme === 'light' ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
          )}
        </button>
      </div>
    </header>
  );
}
