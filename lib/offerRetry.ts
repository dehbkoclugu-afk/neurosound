// Retry read-only operations only. Never retry a purchase request.
export async function retryRead<T>(
  read: () => Promise<T>, timeoutMs = 4000, cancelled: () => boolean = () => false,
  retryResult?: (result: T) => boolean,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (cancelled()) throw Error('Cancelled');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([read(), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Read timeout')), timeoutMs);
      })]);
      if (attempt || !retryResult?.(result)) return result;
    } catch (error) {
      if (attempt || cancelled()) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}
