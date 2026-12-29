export async function handleQueue(batch: MessageBatch, _env: Env): Promise<void> {
  // Nothing sends messages yet. An unknown one is retried, then kept in the failed queue.
  batch.retryAll();
}
