/** Sends a Blob and resolves with the byte count the server confirmed, not the browser's upload progress. */
export function sendPart(url, body, { signal, activity } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const request = new XMLHttpRequest(), abort = () => request.abort();
    const clean = () => signal?.removeEventListener('abort', abort);
    request.open('POST', url);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    if (activity) request.upload.onprogress = activity;
    request.onloadend = () => {
      clean();
      if (signal?.aborted) return reject(signal.reason);
      let answer;
      try { answer = JSON.parse(request.responseText); } catch { /* no answer from this server */ }
      if (request.status === 200 && Number.isInteger(answer?.received)) resolve(answer);
      else reject(Object.assign(Error(typeof answer === 'string' ? answer.replace(/\.$/, '') : 'No answer'), { status: request.status || undefined }));
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      request.send(body);
    } catch (error) {
      clean();
      reject(error);
    }
  });
}
