import { Icon } from './Icon';
import { HeaderTile } from './Popover';

/** First visit: what to begin with. Closing it leaves the empty grid. */
export function StartTile({ onHum, onTap, onExample, onClose }: { onHum: () => void; onTap: () => void; onExample: () => void; onClose: () => void }) {
  return (
    <HeaderTile label="Start" className="start-tile" onClose={onClose}>
      <div className="start-ways">
        <button id="start-hum" className="instrument-tile" onClick={onHum}><Icon name="sample" className="family-icon" /><span>Hum</span></button>
        <button id="start-tap" className="instrument-tile" onClick={onTap}><Icon name="drums" className="family-icon family-drums" /><span>Tap</span></button>
        <button id="start-example" className="instrument-tile" onClick={onExample}><Icon name="song" className="family-icon family-keys" /><span>Example song</span></button>
      </div>
    </HeaderTile>
  );
}
