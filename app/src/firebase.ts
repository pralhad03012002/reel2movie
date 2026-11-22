// The single Firebase init; every module imports app, auth and db from here.
import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { firebaseConfig } from './firebase-config.js';

// Dev harness only (see app/dev/seed.mjs): `VITE_EMULATORS=1 npx vite`. Constant-folded away in the production build.
const emulators = import.meta.env.DEV && import.meta.env.VITE_EMULATORS;
export const app = initializeApp(emulators ? { ...firebaseConfig, projectId: 'demo-reelpicks' } : firebaseConfig); // the seed writes under demo-reelpicks, never the real project
export const auth = getAuth(app);
export const db = getFirestore(app);

if (emulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}
