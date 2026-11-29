import type { AxiosError, AxiosInstance, AxiosRequestConfig, AxiosStatic } from 'axios';

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export function createSafeStorage(resolveStorage: () => Partial<StorageAdapter> | null | undefined): StorageAdapter;
export const browserStorage: StorageAdapter;
export function readStoredStringSet(key: string, storage?: StorageAdapter): Set<string>;
export function writeStoredStringSet(key: string, values: Iterable<unknown>, limit?: number, storage?: StorageAdapter): void;
export function preferenceKey(namespace: string, user: unknown, scope: unknown, page: string, field: string): string;
export function oneOf<T>(...values: T[]): (value: unknown) => value is T;
export const preferenceValidators: Record<'pageSize' | 'amount' | 'width' | 'page', (value: unknown) => boolean>;
export function readViewPreference<T>(storage: StorageAdapter, key: string, fallback: T, validate?: (value: unknown) => boolean, legacyKey?: string): T;
export function writeViewPreference<T>(storage: StorageAdapter, key: string, value: T): void;
export function startGuardedRequest<T>(load: (signal: AbortSignal) => T | PromiseLike<T>, onSuccess: (data: T) => void, onError: (error: unknown) => void): () => void;
export function apiErrorMessage(error: unknown, fallback: string): string;
export interface ApiClientOptions extends AxiosRequestConfig {
  loginPath?: string;
  publicPaths?: string[];
  onUnauthorized?: (error: AxiosError) => void;
  transport?: Pick<AxiosStatic, 'create'>;
  resolveLocation?: () => Pick<Location, 'pathname' | 'href'> | null | undefined;
}
export function createApiClient(options?: ApiClientOptions): AxiosInstance;
