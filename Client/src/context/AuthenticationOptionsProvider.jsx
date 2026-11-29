import { useCallback, useMemo } from 'react';
import { useAsyncResource } from '@common/client';
import api from '../api/client';
import AuthenticationOptionsContext from './AuthenticationOptionsContext';

const defaults = { google: false, googleOnly: false, allowRegistration: false };

export default function AuthenticationOptionsProvider({ children }) {
  const load = useCallback(signal => api.get('/auth/options', { signal }).then(response => response.data), []);
  const { data, loading, error, retry } = useAsyncResource(load, defaults);
  const value = useMemo(() => ({ ...data, loading, unavailable: !!error, retry }), [data, loading, error, retry]);
  return <AuthenticationOptionsContext.Provider value={value}>{children}</AuthenticationOptionsContext.Provider>;
}
