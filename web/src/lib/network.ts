// Only JSON endpoints use this transport. Include the body in the deadline:
// fetch resolves at headers, even if the response subsequently stalls.
export async function fetchWithDeadline(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const request = input instanceof Request ? input : undefined;
  const signal = init.signal ?? request?.signal;
  const method = (init.method ?? request?.method ?? 'GET').toUpperCase();
  const read = method === 'GET' || method === 'HEAD';
  const server = typeof window === 'undefined';
  const budgets = read ? (server ? [1200, 2000] : [2800, 5200]) : [server ? 10000 : 15000];
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(budgets[attempt]);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const retry = attempt + 1 < budgets.length;
    try {
      const response = await fetch(input, { ...init, signal: combined });
      if (retry && [408, 502, 503, 504].includes(response.status)) {
        await response.body?.cancel();
      } else {
        if (!response.body) return response;
        const bytes = await response.arrayBuffer();
        return new Response(bytes, response);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // The server may have committed a write before losing the connection.
      if (!retry) throw new Error(read ? 'Connection interrupted. Please refresh to try again.' :
        'Connection interrupted. Check the latest status before trying again.');
    }
    await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 100));
  }
}
