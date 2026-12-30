import baseUrl from './baseUrl';
import { api } from './api';

function useAppContext() {
  let { data } = api.useAppInfo();

  const { config, currentUser, version, browserTabState } = data || {};

  if (!config) {
    return {};
  }

  baseUrl(config.baseUrl);

  return { config, currentUser, version, browserTabState };
}

export default useAppContext;
