'use client';

import { useEffect, useState } from 'react';

export type PreviewParseResult<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'failed' };

type Settled<TInput, T> = { input: TInput; result: Exclude<PreviewParseResult<T>, { status: 'loading' }> };

/**
 * Runs an async parse when `input` changes. Parsers load lazily, so this reports `loading` until the
 * parser and the parse finish, and `failed` when it throws. `parse` must be a stable function.
 * A result for an earlier input is never returned for the current one.
 */
export function usePreviewParse<TInput, T>({
  input,
  parse,
}: {
  input: TInput;
  parse: (input: TInput) => Promise<T>;
}): PreviewParseResult<T> {
  const [settled, setSettled] = useState<Settled<TInput, T> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const settle = (result: Settled<TInput, T>['result']) => {
      if (!cancelled) setSettled({ input, result });
    };
    parse(input).then(
      value => {
        settle({ status: 'ready', value });
      },
      () => {
        settle({ status: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [input, parse]);

  return settled != null && Object.is(settled.input, input) ? settled.result : { status: 'loading' };
}
