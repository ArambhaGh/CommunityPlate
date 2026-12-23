// A lost response to a write does not mean the write failed. Never replay it.
export async function fetchWithDeadline(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const request = input instanceof Request ? input : undefined;
  const signal = init.signal ?? request?.signal;
  const method = (init.method ?? request?.method ?? 'GET').toUpperCase();
  const read = method === 'GET' || method === 'HEAD';
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(read ? (attempt ? 8000 : 4500) : 15000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const response = await fetch(input, { ...init, signal: combined });
      if (!read || attempt || ![502,503,504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (!read || attempt) {
        throw new Error(read ? 'Connection interrupted. Please refresh to try again.' :
          'Connection interrupted. Check the latest status before trying again.');
      }
    }
    await new Promise(resolve => setTimeout(resolve, 180));
  }
}
