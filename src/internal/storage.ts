import { Platform } from 'react-native';

import { deleteMemoValue, getMemoValue, setMemoValue } from './supported-platform-info';
import type { AvailableCapacityType } from './types';

type SyncNumberGetter = () => number;
type AsyncNumberGetter = () => Promise<number>;
type StorageTypeSyncGetter = (storageType?: AvailableCapacityType) => number;
type StorageTypeAsyncGetter = (storageType?: AvailableCapacityType) => Promise<number>;

const STORAGE_PLATFORMS = ['android', 'ios', 'windows', 'web'];
const UNAVAILABLE = -1;
const MAX_READ_ATTEMPTS = 2;

function isSupported() {
  return STORAGE_PLATFORMS.includes(Platform.OS);
}

function normalizeStorageValue(value: unknown, zeroIsUnavailable = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return UNAVAILABLE;
  }

  if (value < 0) {
    return UNAVAILABLE;
  }

  if (zeroIsUnavailable && value === 0) {
    return UNAVAILABLE;
  }

  return value;
}

function totalKey(namespace: string) {
  return `${namespace}Total:${Platform.OS}`;
}

function totalPromiseKey(namespace: string) {
  return `${namespace}TotalPromise:${Platform.OS}`;
}

function freeKey(namespace: string, storageType: AvailableCapacityType) {
  return `${namespace}Free:${Platform.OS}:${storageType}`;
}

function freePromiseKey(namespace: string, storageType: AvailableCapacityType) {
  return `${namespace}FreePromise:${Platform.OS}:${storageType}`;
}

async function readTotal(getter: AsyncNumberGetter, namespace: string): Promise<number> {
  if (!isSupported()) {
    return UNAVAILABLE;
  }

  const cached = getMemoValue<number>(totalKey(namespace));
  if (cached !== undefined) {
    return cached;
  }

  const pending = getMemoValue<Promise<number>>(totalPromiseKey(namespace));
  if (pending) {
    return pending;
  }

  const promise = Promise.resolve()
    .then(async () => {
      for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
        try {
          const value = normalizeStorageValue(await getter(), true);
          if (value !== UNAVAILABLE) {
            return value;
          }
        } catch {
          // Retry transient native failures once.
        }
      }
      return UNAVAILABLE;
    })
    .then((value) => {
      if (value !== UNAVAILABLE) {
        setMemoValue(totalKey(namespace), value);
      }
      return value;
    })
    .catch(() => UNAVAILABLE)
    .finally(() => deleteMemoValue(totalPromiseKey(namespace)));

  setMemoValue(totalPromiseKey(namespace), promise);
  return promise;
}

function readTotalSync(getter: SyncNumberGetter, namespace: string): number {
  if (!isSupported()) {
    return UNAVAILABLE;
  }

  const cached = getMemoValue<number>(totalKey(namespace));
  if (cached !== undefined) {
    return cached;
  }

  for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
    try {
      const value = normalizeStorageValue(getter(), true);
      if (value !== UNAVAILABLE) {
        setMemoValue(totalKey(namespace), value);
        return value;
      }
    } catch {
      // Retry transient native failures once.
    }
  }
  return UNAVAILABLE;
}

async function readFree(
  storageType: AvailableCapacityType,
  getter: StorageTypeAsyncGetter,
  totalGetter: AsyncNumberGetter,
  namespace: string
): Promise<number> {
  if (!isSupported()) {
    return UNAVAILABLE;
  }

  const cached = getMemoValue<number>(freeKey(namespace, storageType));
  if (cached !== undefined) {
    return cached;
  }

  const pending = getMemoValue<Promise<number>>(freePromiseKey(namespace, storageType));
  if (pending) {
    return pending;
  }

  const readFreeValue = async () => {
    for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
      try {
        const value = normalizeStorageValue(await getter(storageType), Platform.OS === 'ios');
        if (value !== UNAVAILABLE) {
          return value;
        }
      } catch {
        // Retry transient native failures once.
      }
    }
    return UNAVAILABLE;
  };

  const promise = Promise.all([readFreeValue(), readTotal(totalGetter, namespace)])
    .then(([rawFree, total]) => {
      let value = normalizeStorageValue(rawFree, Platform.OS === 'ios');
      if (value !== UNAVAILABLE && total !== UNAVAILABLE) {
        value = Math.min(value, total);
      }

      if (value !== UNAVAILABLE && total !== UNAVAILABLE) {
        setMemoValue(freeKey(namespace, storageType), value);
      }
      return value;
    })
    .catch(() => UNAVAILABLE)
    .finally(() => deleteMemoValue(freePromiseKey(namespace, storageType)));

  setMemoValue(freePromiseKey(namespace, storageType), promise);
  return promise;
}

function readFreeSync(
  storageType: AvailableCapacityType,
  getter: StorageTypeSyncGetter,
  totalGetter: SyncNumberGetter,
  namespace: string
): number {
  if (!isSupported()) {
    return UNAVAILABLE;
  }

  const cached = getMemoValue<number>(freeKey(namespace, storageType));
  if (cached !== undefined) {
    return cached;
  }

  const total = readTotalSync(totalGetter, namespace);
  let value = UNAVAILABLE;
  for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
    try {
      value = normalizeStorageValue(getter(storageType), Platform.OS === 'ios');
      if (value !== UNAVAILABLE) {
        break;
      }
    } catch {
      value = UNAVAILABLE;
    }
  }

  if (value !== UNAVAILABLE && total !== UNAVAILABLE) {
    value = Math.min(value, total);
  }

  if (value !== UNAVAILABLE && total !== UNAVAILABLE) {
    setMemoValue(freeKey(namespace, storageType), value);
  }
  return value;
}

export function createStorageGetters({
  getTotal,
  getTotalSync,
  getFree,
  getFreeSync,
  namespace = 'disk',
}: {
  getTotal: AsyncNumberGetter;
  getTotalSync: SyncNumberGetter;
  getFree: StorageTypeAsyncGetter;
  getFreeSync: StorageTypeSyncGetter;
  namespace?: string;
}): [StorageTypeAsyncGetter, StorageTypeSyncGetter] {
  return [
    (storageType: AvailableCapacityType = 'total') =>
      readFree(storageType, getFree, getTotal, namespace),
    (storageType: AvailableCapacityType = 'total') =>
      readFreeSync(storageType, getFreeSync, getTotalSync, namespace),
  ];
}

export function createTotalGetters({
  getTotal,
  getTotalSync,
  namespace = 'disk',
}: {
  getTotal: AsyncNumberGetter;
  getTotalSync: SyncNumberGetter;
  namespace?: string;
}): [AsyncNumberGetter, SyncNumberGetter] {
  return [() => readTotal(getTotal, namespace), () => readTotalSync(getTotalSync, namespace)];
}
