// Elapsed simulation time. Survey clocks keep their separate 17:00 origin.
export function elapsedClock(seconds: number) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map(v => String(v).padStart(2, '0')).join(':')
}
