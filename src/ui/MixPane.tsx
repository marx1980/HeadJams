import { findSound } from '../library/sounds';
import { setEffects, setSwingTemplate, SWING_TEMPLATES, updateChannel, type Channel, type Project } from '../model/project';
import { SoundIcon, TrackTitle } from './SoundPicker';

const percent = (value: number) => `${Math.round(value * 100)}%`;
const panLabel = (pan: number) => Math.abs(pan) < 0.05 ? 'C' : `${pan < 0 ? 'L' : 'R'} ${Math.round(Math.abs(pan) * 100)}`;

/** Mix: volume, pan and room of every track, then swing and the effects on the whole mix. */
export function MixPane({ project, colors, onChange }: { project: Project; colors: string[]; onChange: (next: Project) => void }) {
  const set = (channel: Channel, patch: Partial<Channel>) => onChange(updateChannel(project, channel.id, patch));
  const effect = (label: string, key: keyof Project['effects'], min: number, max: number, step: number, value: string) => (
    <label>
      <span>{label}<output>{value}</output></span>
      <input aria-label={label} type="range" min={min} max={max} step={step} value={project.effects[key]}
        onChange={(event) => onChange(setEffects(project, { [key]: Number(event.target.value) }))} />
    </label>
  );
  const { effects } = project;
  return (
    <div className="mix">
      <section className="mix-tracks" aria-label="Tracks">
        {project.channels.map((channel, index) => (
          <div className="channel mix-track" key={channel.id} style={{ ['--color' as string]: colors[index % colors.length] }}>
            <div className="track-head">
              <span className="track-title"><SoundIcon sound={findSound(project, channel.soundId)} /><TrackTitle name={channel.name} /></span>
              <button aria-pressed={channel.solo} aria-label={`Solo ${channel.name}`} className={channel.solo ? 'on' : 'secondary'} onClick={() => set(channel, { solo: !channel.solo })}>S</button>
              <button aria-pressed={channel.mute} aria-label={`Mute ${channel.name}`} className={channel.mute ? 'on' : 'secondary'} onClick={() => set(channel, { mute: !channel.mute })}>M</button>
            </div>
            <div className="mix-sliders">
              <label>
                <span>Volume<output>{percent(channel.volume)}</output></span>
                <input type="range" aria-label={`Volume ${channel.name}`} min={0} max={1} step={0.05} value={channel.volume}
                  onChange={(event) => set(channel, { volume: Number(event.target.value) })} />
              </label>
              <label>
                <span>Pan<output>{panLabel(channel.pan)}</output></span>
                <input type="range" aria-label={`Pan ${channel.name}`} min={-1} max={1} step={0.1} value={channel.pan}
                  onChange={(event) => set(channel, { pan: Number(event.target.value) })} />
              </label>
              <label>
                <span>Room<output>{percent(channel.room ?? 0)}</output></span>
                <input type="range" aria-label={`Room ${channel.name}`} min={0} max={1} step={0.05} value={channel.room ?? 0}
                  onChange={(event) => set(channel, { room: Number(event.target.value) > 0 ? Number(event.target.value) : undefined })} />
              </label>
            </div>
          </div>
        ))}
      </section>
      <section className="panel effects-panel" aria-label="Whole mix">
        <h2>Whole mix</h2>
        <div className="effect-controls">
          <label className="wide">Swing
            <select aria-label="Swing template" value={project.swingTemplate}
              onChange={(event) => onChange(setSwingTemplate(project, event.target.value as Project['swingTemplate']))}>
              {SWING_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
            </select>
          </label>
          {effect('Reverb', 'reverb', 0, 1, 0.05, percent(effects.reverb))}
          {effect('Delay', 'delay', 0, 1, 0.05, percent(effects.delay))}
          {effect('Low EQ', 'eqLow', -12, 12, 1, `${effects.eqLow} dB`)}
          {effect('Mid EQ', 'eqMid', -12, 12, 1, `${effects.eqMid} dB`)}
          {effect('High EQ', 'eqHigh', -12, 12, 1, `${effects.eqHigh} dB`)}
          {effect('Filter cutoff', 'filterCutoff', 200, 20000, 100, effects.filterCutoff >= 1000 ? `${(effects.filterCutoff / 1000).toFixed(1)} kHz` : `${effects.filterCutoff} Hz`)}
        </div>
      </section>
    </div>
  );
}
