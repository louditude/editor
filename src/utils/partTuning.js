/** A preset name if every string matches in manifest order (thinnest first). */
export function matchingTuningPreset(presets, tuning, preferred) {
  const matches = (name) => {
    const preset = presets[name];
    return preset?.length === tuning?.length && preset?.every((midi, index) => midi === tuning[index]);
  };
  return matches(preferred) ? preferred : Object.keys(presets).reverse().find(matches);
}
