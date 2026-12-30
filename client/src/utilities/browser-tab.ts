import { v4 as uuidv4 } from 'uuid';

// Generate a fresh ID for each document. Duplicated tabs can inherit
// sessionStorage, so it cannot identify an individual browser tab.
export const browserTabId = uuidv4();

export const browserTabChannel =
  typeof BroadcastChannel === 'undefined'
    ? undefined
    : new BroadcastChannel('ssms-web-browser-tab');
