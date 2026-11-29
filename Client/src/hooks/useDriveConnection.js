import { useCallback } from 'react';
import api from '../api/client';
import useAsyncResource from './useAsyncResource';
import useDeploymentFeature from './useDeploymentFeature';

export const driveError = (error, fallback) => error.response?.data?.message || fallback;

export function useDriveConnection(canEdit) {
  const enabled = useDeploymentFeature('googleDriveUpload') && canEdit;
  const load = useCallback(async signal => enabled
    ? (await api.get('/drive-imports/connection', { signal })).data.connected
    : false, [enabled]);
  const state = useAsyncResource(load, false);
  return { enabled, connected: state.data, loading: state.loading, error: state.error, retry: state.retry };
}

export function queueDriveUpload(kind, file, options, onUploadProgress) {
  const body = new FormData();
  body.append('kind', kind);
  body.append('file', file);
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && value !== null && value !== '') body.append(key, String(value));
  }
  return api.post('/drive-imports/upload', body, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress
  });
}


