// Shared by every rules test: a rules test env (own projectId per call, so test files can run in parallel) and per-uid clients.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

const rules = readFileSync(fileURLToPath(new URL('../firestore.rules', import.meta.url)), 'utf8');

// emulators:exec sets FIRESTORE_EMULATOR_HOST; the fallback is the port in ../firebase.json.
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');

export const env = () =>
  initializeTestEnvironment({
    projectId: `demo-reelpicks-${Math.random().toString(36).slice(2)}`,
    firestore: { rules, host, port: Number(port) },
  });

// Memoized: a batch and its doc refs must come from the same Firestore instance.
const clients = new Map();
const client = (testEnv, uid, make) => {
  const key = `${testEnv.projectId}/${uid}`;
  if (!clients.has(key)) clients.set(key, make().firestore());
  return clients.get(key);
};
export const as = (testEnv, uid) => client(testEnv, uid, () => testEnv.authenticatedContext(uid));
export const anon = (testEnv) => client(testEnv, '', () => testEnv.unauthenticatedContext());

// Seed documents bypassing the rules: seed(env, { 'users/a/friends/b': {...}, ... })
export const seed = (testEnv, docs) =>
  testEnv.withSecurityRulesDisabled(async (ctx) => {
    for (const [path, data] of Object.entries(docs)) await setDoc(doc(ctx.firestore(), path), data);
  });
