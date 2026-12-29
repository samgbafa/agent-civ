// Test helper for the two origin fields Agent Civ emits in its SIWE challenge.
export function checkSignableMessage(message, origin) {
  const url = new URL(origin), lines = message.split('\n');
  const ok = (code) => ({ siwe: true, ok: !code, ...(code && { code }) });
  if (lines[0] !== `${url.host} wants you to sign in with your Ethereum account:`) return ok('domain-mismatch');
  const fields = lines.filter((line) => line.startsWith('URI: '));
  if (fields.length !== 1 || fields[0] !== `URI: ${url.origin}/`) return ok('uri-mismatch');
  return ok();
}
