import { readFileSync } from 'node:fs';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const configPath = new URL('../../firebase-applet-config.json', import.meta.url);
const firebaseConfig = JSON.parse(readFileSync(configPath, 'utf8'));

if (!firebaseConfig?.projectId) {
  throw new Error('firebase-applet-config.json is missing required projectId.');
}

const app = getApps().length > 0
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });

export const adminAuth = getAuth(app);
export const adminDb = firebaseConfig.firestoreDatabaseId
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export { firebaseConfig };
