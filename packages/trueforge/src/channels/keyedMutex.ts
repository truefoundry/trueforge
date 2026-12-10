import { Mutex } from 'async-mutex';

/** In-process mutex per key. A key's mutex is dropped once nothing holds or waits on it. */
export class KeyedMutex {
  readonly #mutexes = new Map<string, Mutex>();

  async runExclusive<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const mutex = this.#mutexes.get(key) ?? new Mutex();
    this.#mutexes.set(key, mutex);
    try {
      return await mutex.runExclusive(fn);
    } finally {
      if (!mutex.isLocked()) {
        this.#mutexes.delete(key);
      }
    }
  }
}
