import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, sendEmailVerification, updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getDatabase, ref, get, set, update, remove, onValue, push
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyD3GndiTeuJubalOdedlNOh6tWmJuQqB6A",
  authDomain: "noxhub-a9845.firebaseapp.com",
  databaseURL: "https://noxhub-a9845-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "noxhub-a9845",
  storageBucket: "noxhub-a9845.firebasestorage.app",
  messagingSenderId: "450151184100",
  appId: "1:450151184100:web:c24b2f4b6bc87e445f1ef1",
  measurementId: "G-S7MDJ091L0"
};

const fbApp = initializeApp(firebaseConfig);
export const auth = getAuth(fbApp);
export const db = getDatabase(fbApp);
export { onAuthStateChanged };

export function isDenied(e) {
  const s = String((e && (e.code || e.message)) || '');
  return /permission[_ ]denied/i.test(s);
}

const AUTH_MSG = {
  'auth/invalid-email': 'Некорректный email',
  'auth/missing-password': 'Введите пароль',
  'auth/weak-password': 'Пароль слишком короткий (минимум 6 символов)',
  'auth/email-already-in-use': 'Этот email уже зарегистрирован',
  'auth/invalid-credential': 'Неверный email или пароль',
  'auth/user-not-found': 'Пользователь не найден',
  'auth/wrong-password': 'Неверный пароль',
  'auth/too-many-requests': 'Слишком много попыток, попробуйте позже',
  'auth/network-request-failed': 'Нет соединения с сетью',
  'auth/email-already-exists': 'Этот email уже используется',
  'auth/user-disabled': 'Аккаунт отключён администратором',
  'auth/operation-not-allowed': 'Этот способ входа отключён в настройках Firebase',
  'auth/popup-closed-by-user': 'Окно входа было закрыто'
};

export function fbErr(e) {
  if (isDenied(e)) return 'Доступ запрещён правилами базы (PERMISSION_DENIED)';
  return AUTH_MSG[e && e.code] || (e && e.message) || 'Неизвестная ошибка';
}

export async function dbGet(path) {
  const s = await get(ref(db, path));
  return s.exists() ? s.val() : null;
}
export const dbSet = (path, val) => set(ref(db, path), val);
export const dbUpdate = (path, val) => update(ref(db, path), val);
export const dbRemove = path => remove(ref(db, path));
export const dbListen = (path, cb, onErr) =>
  onValue(ref(db, path), s => cb(s.exists() ? s.val() : null), e => onErr && onErr(e));
export const newKey = path => push(ref(db, path)).key;

export async function canRead(path) {
  try { await get(ref(db, path)); return true; }
  catch (e) { if (isDenied(e)) return false; throw e; }
}

export const signIn = (email, pass) => signInWithEmailAndPassword(auth, email, pass);
export const signUp = (email, pass) => createUserWithEmailAndPassword(auth, email, pass);
export const signOutUser = () => signOut(auth);

/* ---- Подтверждение почты ---- */
export const emailVerified = u => !!u && u.emailVerified === true;
export async function sendVerify(u) {
  if (!u) throw new Error('Пользователь не авторизован');
  return sendEmailVerification(u);
}
export const setNick = (u, nick) => updateProfile(u, { displayName: nick });
export async function checkVerified(u) {
  if (!u) return false;
  await u.reload();
  const ok = auth.currentUser?.emailVerified === true || u.emailVerified === true;
  if (ok) { try { await (auth.currentUser || u).getIdToken(true); } catch (_) {} }
  return ok;
}
