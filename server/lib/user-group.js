import { createHash } from 'node:crypto';

export const ADMINISTRATORS_GROUP = 'Administrators';
export const USERS_GROUP = 'Users';
export const BUILT_IN_GROUPS = [ADMINISTRATORS_GROUP, USERS_GROUP];

export function isValidGroupName(name) {
  return (
    typeof name === 'string' &&
    name.trim().length > 0 &&
    name.trim().length <= 80
  );
}

export function userGroupNameKey(name) {
  return createHash('sha256').update(name).digest('hex');
}
