export type RunEndReason = 'crash' | 'edgeCatch' | 'quit';

export interface GameEvents {
  edgeCatch: { speed: number; time: number };
  land: { impactSpeed: number; time: number };
  takeoff: { time: number };
  runEnd: { reason: RunEndReason; time: number };
}

type Handler<T> = (payload: T) => void;

/** Typed synchronous event bus. Payload objects should be reused by emitters to avoid allocation. */
export class EventBus<E extends object = GameEvents> {
  private readonly handlers: { [K in keyof E]?: Handler<E[K]>[] } = {};
  on<K extends keyof E>(type: K, h: Handler<E[K]>): () => void {
    (this.handlers[type] ??= []).push(h);
    return () => {
      const list = this.handlers[type];
      if (list) list.splice(list.indexOf(h), 1);
    };
  }
  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const list = this.handlers[type];
    if (list) for (let i = 0; i < list.length; i++) list[i]!(payload);
  }
}
