import Dexie from 'dexie';
import { cachedUser, localDbName, setCachedUser } from './auth';
import { syncNow } from './sync';

/** Sign out of Google on this device. Syncs first so nothing is lost; a
 *  non-owner's local database is then deleted (shared-device safety — it is
 *  all on the server). The owner's original database stays. */
export async function signOut(): Promise<void> {
  const user = cachedUser();
  let synced = true;
  try {
    await syncNow();
  } catch {
    synced = false;
  }
  if (!synced && !window.confirm('Could not sync. Sign out anyway? Changes made on this device since the last sync would be lost.')) {
    return;
  }
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Offline: the local sign-out below still hides the data on this device.
  }
  setCachedUser(null);
  if (user && !user.owner) await Dexie.delete(localDbName(user));
  window.location.replace('/');
}
