import { useContext } from 'react';
import AuthenticationOptionsContext from '../context/AuthenticationOptionsContext';

export default function useAuthenticationOptions() {
  const options = useContext(AuthenticationOptionsContext);
  if (!options) throw new Error('AuthenticationOptionsProvider is required');
  return options;
}
