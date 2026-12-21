export default function TurnMacros({ send }) {
  const triggerTurn = (cmd) => {
    if (navigator.vibrate) navigator.vibrate(30);
    send({ cmd });
  };

  return (
    <div className="turn-macro-row">
      <button type="button" className="turn-macro-btn" onClick={() => triggerTurn('TURN_L90')}>
        <span>↶</span>
        <span>Turn 90° L</span>
      </button>

      <button type="button" className="turn-macro-btn" onClick={() => triggerTurn('TURN_R90')}>
        <span>↷</span>
        <span>Turn 90° R</span>
      </button>

      <button type="button" className="turn-macro-btn" onClick={() => triggerTurn('TURN_180')}>
        <span>⟲</span>
        <span>Turn 180°</span>
      </button>
    </div>
  );
}
