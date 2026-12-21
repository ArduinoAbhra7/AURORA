export default function CollisionGuard({ guard, onGuard }) {
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">Automatic Collision Brake</div>
          <div className="card-caption">
            {guard
              ? 'Stops automatically within 130 mm of obstacles'
              : 'Safety stop paused (manual override active)'}
          </div>
        </div>

        <button
          type="button"
          className={`toggle-switch ${guard ? 'is-on' : 'is-off'}`}
          onClick={() => onGuard(!guard)}
          aria-pressed={guard}
        >
          {guard ? 'Protected' : 'Override'}
        </button>
      </div>
    </div>
  );
}
