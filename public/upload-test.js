import { bytes } from './files.js';
import { sendPart } from './upload-part.js';

const result = document.querySelector('#result'), again = document.querySelector('button');

async function measure() {
  again.disabled = true;
  result.textContent = 'Measuring upload speed…';
  const signal = AbortSignal.timeout(10_000), start = performance.now();
  let received = 0, last = start, size = 256, data = new Blob([new Uint8Array(size)]);
  try {
    while (!signal.aborted) {
      const at = performance.now();
      const answer = await sendPart('/api/upload/probe', data.slice(0, size), { signal });
      if (answer.received !== size) break;
      received += answer.received;
      last = performance.now();
      // Start small enough for a very slow line, then keep about a second in each part.
      size = Math.max(256, Math.min(8_000_000, Math.round(size * 1000 / Math.max(1, last - at))));
      if (size > data.size) data = new Blob([new Uint8Array(size)]);
    }
  } catch {
    // Use the acknowledged sample, even if the last part ran out of time.
  } finally {
    again.disabled = false;
  }
  result.textContent = received
    ? `This browser sent ${bytes(Math.round(received * 1000 / (last - start)))}/s to Agent Civ just now.`
    : 'Agent Civ did not confirm any test bytes; try again.';
}

again.addEventListener('click', measure);
measure();
