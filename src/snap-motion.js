// Sample throughout the gesture, including the approach to each snap zone.
function createSnapMotion(position, time = performance.now()) {
  const samples = [{ position, time }];
  return function sample(next, now = performance.now()) {
    samples.push({ position: next, time: now });
    while (samples.length > 1 && samples[1].time <= now - 100) samples.shift();
    return next - samples[0].position;
  };
}

function nearestSnapIndex(offset, pitch, netMotion = 0) {
  const index = offset / pitch;
  const lower = Math.floor(index);
  const nearMiddle = Math.abs(offset - (lower + 0.5) * pitch) <= pitch * 0.21;
  if (nearMiddle && Number.isFinite(netMotion) && Math.abs(netMotion) >= pitch * 0.03) {
    return netMotion > 0 ? lower + 1 : lower;
  }
  return Math.sign(index) * Math.round(Math.abs(index));
}

if (typeof module !== 'undefined') module.exports = { createSnapMotion, nearestSnapIndex };
