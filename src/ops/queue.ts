import { log } from "../core/log.ts";

/**
 * Nothing sends messages in this version, so every message is unknown. It is
 * retried, in case a newer version is still being rolled out, and then
 * Cloudflare moves it to the failed queue.
 */
export async function handleQueue(batch: MessageBatch, _env: Env): Promise<void> {
  for (const message of batch.messages) {
    log("error", "queue_unknown_message", { id: message.id, count: message.attempts });
    message.retry();
  }
}
