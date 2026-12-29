// The form of every recording, on the device and on the server: 16 bits, little-endian, one channel.
export const RATE = 16_000; // samples a second
export const BYTES = 2; // for each of them
export const LONGEST = 900e6; // bytes in one recording, nearly eight hours. The page goes on in another one after that, and the server takes a little more

/** What makes a WAV file of `size` bytes of samples. */
export function wavHeader(size) {
  const head = new DataView(new ArrayBuffer(44)), word = (at, text) => [...text].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  word(0, "RIFF");
  head.setUint32(4, 36 + size, true);
  word(8, "WAVEfmt ");
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); // plain samples
  head.setUint16(22, 1, true); // channels
  head.setUint32(24, RATE, true);
  head.setUint32(28, RATE * BYTES, true);
  head.setUint16(32, BYTES, true);
  head.setUint16(34, BYTES * 8, true);
  word(36, "data");
  head.setUint32(40, size, true);
  return new Uint8Array(head.buffer);
}
/** 83 -> "1:23" */
export const clock = (seconds) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds) % 60).padStart(2, "0");
