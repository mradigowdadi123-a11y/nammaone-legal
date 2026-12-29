/**
 * NammaOne Web App — Firebase Configuration
 *
 * Connects to the EXACT SAME Firebase project and named Firestore database
 * as the NammaOne Android app!
 *
 * To enable live Google Sign-In & real-time Cloud Firestore sync:
 * 1. Open Firebase Console -> Project "gen-lang-client-0996571074" -> Project Settings
 * 2. Under "Your apps" -> Web apps, copy your firebaseConfig values below.
 * 3. In Firebase Console -> Authentication -> Settings -> Authorized domains,
 *    add your website domain (e.g. mradigowdadi123-a11y.github.io).
 *
 * (Alternatively, click "Connect Firebase" inside the web app's Profile page
 *  to paste these values directly in your browser.)
 */
export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "gen-lang-client-0996571074.firebaseapp.com",
  projectId: "gen-lang-client-0996571074",
  storageBucket: "gen-lang-client-0996571074.firebasestorage.app",
  messagingSenderId: "",
  appId: "",
  databaseId: "ai-studio-android-nammaone-564a0969-060d-43e7-8405-7e31bfdca50b"
};
