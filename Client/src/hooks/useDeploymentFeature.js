import { useCallback } from 'react';
import { useAuth } from '@common/client';
import useAuthenticationOptions from './useAuthenticationOptions';
import { isDeploymentFeatureAvailable } from '../utils/deploymentFeatures';

export function useDeploymentFeatures() {
  const options = useAuthenticationOptions();
  const { isAdmin } = useAuth();
  return useCallback(feature => isDeploymentFeatureAvailable(options, feature, isAdmin), [options, isAdmin]);
}

export default function useDeploymentFeature(feature) {
  return useDeploymentFeatures()(feature);
}
