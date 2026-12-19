/**
 * Preview voice for drum hits (Web Audio, synthesized, no samples): a rough kit so a drum part
 * can be checked by ear against the recording. Not the game's drum sound.
 *
 * A hit is a notes.json drum note: `piece`, `hihat`, `art`, `velocity` (docs/formats/notes-json.md).
 */

const noiseBuffers = new WeakMap();

/** One second of white noise per AudioContext. */
function noiseBuffer(context) {
  let buffer = noiseBuffers.get(context);
  if (!buffer) {
    buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(context, buffer);
  }
  return buffer;
}

/** Filtered noise burst with an exponential decay. */
function noise(context, out, t0, { type, frequency, q = 1, gain, decay }) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer(context);
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  const env = context.createGain();
  env.gain.setValueAtTime(gain, t0);
  env.gain.exponentialRampToValueAtTime(0.001, t0 + decay);
  source.connect(filter);
  filter.connect(env);
  env.connect(out);
  source.start(t0);
  source.stop(t0 + decay + 0.02);
}

/** Sine with a pitch drop and an exponential decay (kick, toms, snare body, ride / bell pings). */
function tone(context, out, t0, { from, to, sweep, gain, decay, type = 'sine' }) {
  const osc = context.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), t0 + sweep);
  const env = context.createGain();
  env.gain.setValueAtTime(gain, t0);
  env.gain.exponentialRampToValueAtTime(0.001, t0 + decay);
  osc.connect(env);
  env.connect(out);
  osc.start(t0);
  osc.stop(t0 + decay + 0.02);
}

const TOM_HZ = { tom1: 210, tom2: 150, tom3: 100 };
const HIHAT_DECAY = { closed: 0.05, half: 0.16, open: 0.4, pedal: 0.04 };

/**
 * Plays one drum hit at `when` (context time; now by default).
 *
 * @param {AudioContext} context
 * @param {AudioNode} destination
 * @param {{ piece: string, hihat?: string, art?: string, velocity?: number }} hit
 * @param {number} [volume] - 0..1
 * @param {number} [when] - context time
 */
export function playDrumHit(context, destination, hit, volume = 1, when = context.currentTime) {
  const t0 = when;
  const velocity = Number.isFinite(hit?.velocity) ? hit.velocity : 95;
  const level = volume * Math.pow(Math.max(1, Math.min(127, velocity)) / 127, 1.5);
  const out = context.createGain();
  out.gain.value = level;
  out.connect(destination);

  const choke = hit?.art === 'choke';
  switch (hit?.piece) {
    case 'kick':
      tone(context, out, t0, { from: 150, to: 45, sweep: 0.12, gain: 1.0, decay: 0.35 });
      break;
    case 'snare':
      if (hit.art === 'sidestick') {
        tone(context, out, t0, { from: 1700, to: 1500, sweep: 0.02, gain: 0.4, decay: 0.06, type: 'triangle' });
        break;
      }
      tone(context, out, t0, { from: 240, to: 170, sweep: 0.05, gain: 0.5, decay: 0.12 });
      noise(context, out, t0, { type: 'bandpass', frequency: 2500, q: 0.7, gain: hit.art === 'rimshot' ? 1.0 : 0.7, decay: 0.18 });
      break;
    case 'hihat':
      noise(context, out, t0, {
        type: 'highpass',
        frequency: 7000,
        gain: hit.hihat === 'pedal' ? 0.25 : 0.45,
        decay: HIHAT_DECAY[hit.hihat] ?? HIHAT_DECAY.closed,
      });
      break;
    case 'tom1':
    case 'tom2':
    case 'tom3': {
      const hz = TOM_HZ[hit.piece];
      tone(context, out, t0, { from: hz * 1.6, to: hz, sweep: 0.08, gain: 0.9, decay: 0.4 });
      break;
    }
    case 'crash':
      noise(context, out, t0, { type: 'highpass', frequency: 4500, gain: 0.5, decay: choke ? 0.15 : 1.4 });
      break;
    case 'ride':
      if (hit.art === 'bell') {
        tone(context, out, t0, { from: 1650, to: 1640, sweep: 0.5, gain: 0.25, decay: choke ? 0.15 : 0.9 });
        tone(context, out, t0, { from: 2480, to: 2470, sweep: 0.5, gain: 0.15, decay: choke ? 0.15 : 0.7 });
        break;
      }
      noise(context, out, t0, { type: 'bandpass', frequency: 6500, q: 1.5, gain: 0.35, decay: choke ? 0.15 : 0.8 });
      tone(context, out, t0, { from: 3300, to: 3290, sweep: 0.3, gain: 0.06, decay: choke ? 0.15 : 0.5 });
      break;
    default:
      break;
  }
}
