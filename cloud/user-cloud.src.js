// UserCloud: reusable sign-in + per-user cloud save for small single-page apps
// (Modlist, The Way, ...). Built on Firebase Auth (email/password),
// Cloud Firestore Lite (one document per user) and, optionally, Analytics.
//
// Data model: users/{uid} = { appId, schema, data: <JSON string>, updatedAt, device }
// Saves are read-merge-write inside a transaction, so two devices editing at
// once never overwrite each other. The app supplies the merge function;
// mergeById() below covers the common "lists of items with ids" case.
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut as fbSignOut, deleteUser, reauthenticateWithCredential,
  EmailAuthProvider, browserLocalPersistence, indexedDBLocalPersistence, initializeAuth
} from 'firebase/auth';
import { getFirestore, doc, getDoc, deleteDoc, runTransaction, serverTimestamp } from 'firebase/firestore/lite';
import { initializeAnalytics, isSupported as analyticsSupported, logEvent as fbLogEvent, setAnalyticsCollectionEnabled } from 'firebase/analytics';

const FRIENDLY_ERRORS = {
  'auth/invalid-email': 'That email address doesn\'t look right.',
  'auth/missing-password': 'Enter a password.',
  'auth/weak-password': 'Use a password with at least 6 characters.',
  'auth/email-already-in-use': 'There\'s already an account with that email. Try signing in instead.',
  'auth/invalid-credential': 'Email or password is incorrect.',
  'auth/wrong-password': 'Email or password is incorrect.',
  'auth/user-not-found': 'Email or password is incorrect.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection. Check your signal and try again.',
  'auth/requires-recent-login': 'For your security, enter your password again.',
  'unavailable': 'No connection right now. Your changes are kept on this device and will sync later.',
  'permission-denied': 'The cloud refused this save (security rules). Sign out and back in.',
};
export function friendlyError(e) {
  const code = (e && e.code) || '';
  return FRIENDLY_ERRORS[code] || FRIENDLY_ERRORS[code.replace(/^firestore\//, '')] || (e && e.message) || 'Something went wrong.';
}

// Merge two app states made of id-keyed item lists.
// Each item carries updatedAt (ISO string); deletions are recorded in state.deleted = { id: ISO }.
// The newer edit wins per item, and a deletion wins over any edit made before it.
export function mergeById(a, b, collections) {
  a = a || {}; b = b || {};
  const out = Object.assign({}, b, a); // non-collection fields: prefer a (local)
  const deleted = Object.assign({}, b.deleted || {});
  for (const [id, t] of Object.entries(a.deleted || {})) if (!deleted[id] || t > deleted[id]) deleted[id] = t;
  for (const key of collections) {
    const map = new Map();
    for (const item of (b[key] || [])) map.set(item.id, item);
    for (const item of (a[key] || [])) {
      const other = map.get(item.id);
      if (!other || (item.updatedAt || '') >= (other.updatedAt || '')) map.set(item.id, item);
    }
    out[key] = Array.from(map.values()).filter(it => !(deleted[it.id] && deleted[it.id] >= (it.updatedAt || '')));
  }
  out.deleted = deleted;
  return out;
}

export function createUserCloud(opts) {
  const { firebaseConfig, appId, schema = 1, analytics = true } = opts;
  const app = initializeApp(firebaseConfig);
  let auth;
  try { auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }); }
  catch (e) { auth = getAuth(app); }
  const db = getFirestore(app);
  const deviceId = (() => {
    try { let d = localStorage.getItem('usercloud.device'); if (!d) { d = Math.random().toString(36).slice(2, 10); localStorage.setItem('usercloud.device', d); } return d; }
    catch (e) { return 'unknown'; }
  })();

  let ga = null;
  const analyticsReady = (analytics && firebaseConfig.measurementId)
    ? analyticsSupported().then(ok => {
        if (!ok) return null;
        ga = initializeAnalytics(app, { config: { allow_google_signals: false, allow_ad_personalization_signals: false } });
        return ga;
      }).catch(() => null)
    : Promise.resolve(null);

  const ref = uid => doc(db, 'users', uid);
  const decode = snap => {
    if (!snap.exists()) return null;
    const d = snap.data();
    try { return { data: JSON.parse(d.data || 'null'), appId: d.appId, schema: d.schema }; } catch (e) { return null; }
  };

  return {
    deviceId,
    get user() { return auth.currentUser; },
    onUser(cb) { return onAuthStateChanged(auth, u => cb(u ? { uid: u.uid, email: u.email } : null)); },
    signUp: (email, pw) => createUserWithEmailAndPassword(auth, email.trim(), pw),
    signIn: (email, pw) => signInWithEmailAndPassword(auth, email.trim(), pw),
    resetPassword: email => sendPasswordResetEmail(auth, email.trim()),
    signOut: () => fbSignOut(auth),

    // Read the signed-in user's saved data (null if none yet).
    async load() {
      const u = auth.currentUser; if (!u) throw new Error('Not signed in');
      return decode(await getDoc(ref(u.uid)));
    },

    // Merge local data into the cloud copy and save. merge(local, remoteOrNull) -> merged.
    // Returns the merged data so the app can adopt it.
    async save(local, merge) {
      const u = auth.currentUser; if (!u) throw new Error('Not signed in');
      return runTransaction(db, async tx => {
        const snap = await tx.get(ref(u.uid));
        const remote = decode(snap);
        const merged = merge(local, remote ? remote.data : null);
        tx.set(ref(u.uid), { appId, schema, data: JSON.stringify(merged), updatedAt: serverTimestamp(), device: deviceId });
        return merged;
      });
    },

    // Permanently delete the user's cloud data and account. Needs the password
    // because Firebase requires a recent sign-in to delete an account.
    async deleteAccount(password) {
      const u = auth.currentUser; if (!u) throw new Error('Not signed in');
      if (password) await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password));
      await deleteDoc(ref(u.uid));
      await deleteUser(u);
    },

    logEvent(name, params) { analyticsReady.then(a => { if (a) try { fbLogEvent(a, name, params || {}); } catch (e) {} }); },
    setAnalyticsEnabled(on) { analyticsReady.then(a => { if (a) setAnalyticsCollectionEnabled(a, !!on); }); },
  };
}

// Expose for plain <script> pages.
if (typeof window !== 'undefined') {
  window.UserCloud = { createUserCloud, mergeById, friendlyError };
  window.dispatchEvent(new Event('usercloud-ready'));
}
