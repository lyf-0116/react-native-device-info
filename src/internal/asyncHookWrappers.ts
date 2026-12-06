import { useEffect, useRef, useState } from 'react';
import { NativeEventEmitter, NativeModules } from 'react-native';
import type { AsyncHookResult } from './types';

/**
 * simple hook wrapper for async functions for 'on-mount / componentDidMount' that only need to fired once
 * @param asyncGetter async function that 'gets' something
 * @param initialResult -1 | false | 'unknown'
 */
export function useOnMount<T>(asyncGetter: () => Promise<T>, initialResult: T): AsyncHookResult<T> {
  const [response, setResponse] = useState<AsyncHookResult<T>>({
    loading: true,
    result: initialResult,
  });
  const asyncGetterRef = useRef(asyncGetter);
  asyncGetterRef.current = asyncGetter;

  useEffect(() => {
    let active = true;
    // async function cuz react complains if useEffect's effect param is an async function
    const getAsync = async () => {
      const result = await asyncGetterRef.current();
      if (active) {
        setResponse({ loading: false, result });
      }
    };

    getAsync();
    return () => {
      active = false;
    };
  }, []);

  return response;
}

export const deviceInfoEmitter = new NativeEventEmitter(NativeModules.RNDeviceInfo);

export type EventValueMerger<T> = (current: T, event: unknown) => T;

export interface UseOnEventOptions<T> {
  mergeEvent?: boolean | EventValueMerger<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function mergeEventPatch<T>(current: T, patch: unknown): T {
  if (!isRecord(patch)) {
    return current;
  }

  const nextValue = { ...(current as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined) {
      delete nextValue[key];
    } else {
      nextValue[key] = value;
    }
  }

  return (nextValue as unknown) as T;
}

function mergeEventValue<T>(
  current: T,
  event: unknown,
  merger: UseOnEventOptions<T>['mergeEvent']
): T {
  if (merger === true) {
    return mergeEventPatch(current, event);
  }
  if (typeof merger === 'function') {
    return merger(current, event);
  }
  return event as T;
}

/**
 * simple hook wrapper for handling events
 * @param eventName
 * @param initialValueAsyncGetter
 * @param defaultValue
 */
export function useOnEvent<T>(
  eventName: string,
  initialValueAsyncGetter: () => Promise<T>,
  defaultValue: T,
  options: UseOnEventOptions<T> = {}
): AsyncHookResult<T> {
  const [response, setResponse] = useState<AsyncHookResult<T>>({
    loading: true,
    result: defaultValue,
  });
  const resultRef = useRef<T>(defaultValue);
  const loadingRef = useRef(true);
  const getterRef = useRef<() => Promise<T>>(initialValueAsyncGetter);
  const mergeEventRef = useRef(options.mergeEvent);
  const eventPatchesRef = useRef<unknown[]>([]);
  const hasEventRef = useRef(false);

  getterRef.current = initialValueAsyncGetter;
  mergeEventRef.current = options.mergeEvent;

  useEffect(() => {
    let active = true;
    eventPatchesRef.current = [];
    hasEventRef.current = false;

    const handleEvent = (event: unknown) => {
      if (!active) {
        return;
      }

      hasEventRef.current = true;
      eventPatchesRef.current.push(event);
      resultRef.current = mergeEventValue(resultRef.current, event, mergeEventRef.current);
      setResponse({ loading: loadingRef.current, result: resultRef.current });
    };

    const subscription = deviceInfoEmitter.addListener(eventName, handleEvent);

    const loadInitialValue = async () => {
      const initialValue = await getterRef.current();
      if (!active) {
        return;
      }

      loadingRef.current = false;

      if (!hasEventRef.current) {
        resultRef.current = initialValue;
        setResponse({ loading: false, result: initialValue });
        return;
      }

      const merger = mergeEventRef.current;
      if (merger) {
        let reconciledValue: T = initialValue;
        for (const event of eventPatchesRef.current) {
          reconciledValue = mergeEventValue(reconciledValue, event, merger);
        }
        resultRef.current = reconciledValue;
      }

      setResponse({ loading: false, result: resultRef.current });
    };

    loadInitialValue();

    return () => {
      active = false;
      subscription.remove();
    };
  }, [eventName]);

  return response;
}
