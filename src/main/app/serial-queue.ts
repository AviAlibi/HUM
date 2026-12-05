export type SerialRunner = <T>(
  work: () => Promise<T>,
  onError?: (error: unknown) => void,
) => Promise<T>;

/**
 * Runs work one item at a time in submission order. A failed item does not
 * block later ones: its rejection reaches the caller and `onError` is notified.
 */
export function createSerialQueue(
  defaultOnError: (error: unknown) => void,
): SerialRunner {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>, onError = defaultOnError) => {
    const next = tail.then(work);
    tail = next.catch(onError);
    return next;
  };
}
