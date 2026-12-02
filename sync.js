import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, onSnapshot, setDoc, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { FIREBASE_CONFIG } from './firebase-config.js';

const $ = (id) => document.getElementById(id);
const S = window.DavaSync;
const toast = (m, t) => { if (window.toast) window.toast(m, t); };

if (!S || !FIREBASE_CONFIG || String(FIREBASE_CONFIG.apiKey).startsWith('ISI')) {
  console.info('Dava: konfigurasi Firebase belum diisi, aplikasi berjalan dalam mode lokal.');
} else {
  start();
}

function start() {
  const app = initializeApp(FIREBASE_CONFIG);
  const auth = getAuth(app);
  const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
  const SYNC_KEY = 'dava_synced_uid';
  let user = null, ref = null, unsub = null, ready = false, timer = null, inflight = 0;

  const LABEL = { ok: '☁️ Tersinkron', saving: '⏳ Menyimpan…', offline: '📴 Offline, disinkron nanti', error: '⚠️ Gagal sinkron' };
  const status = (k) => { $('cloudStatus').textContent = LABEL[k]; };
  const idle = () => status(navigator.onLine ? 'ok' : 'offline');
  window.addEventListener('offline', () => status('offline'));
  window.addEventListener('online', () => { if (user) (timer || inflight) ? status('saving') : idle(); });

  const ERR = {
    'auth/invalid-credential': 'Email atau kata sandi salah.',
    'auth/wrong-password': 'Email atau kata sandi salah.',
    'auth/user-not-found': 'Email belum terdaftar. Tekan Daftar akun baru.',
    'auth/email-already-in-use': 'Email sudah terdaftar. Tekan Masuk.',
    'auth/weak-password': 'Kata sandi minimal 6 karakter.',
    'auth/invalid-email': 'Format email tidak benar.',
    'auth/network-request-failed': 'Tidak ada koneksi internet.',
    'auth/too-many-requests': 'Terlalu banyak percobaan. Coba lagi beberapa menit.',
    'auth/operation-not-allowed': 'Login Email/Password belum diaktifkan di Firebase.'
  };
  const errText = (e) => ERR[e.code] || ('Terjadi kesalahan: ' + (e.code || e.message));

  function showLogin() { $('loginOverlay').style.display = 'flex'; $('cloudBar').style.display = 'none'; }
  function hideLogin() { $('loginOverlay').style.display = 'none'; $('cloudBar').style.display = 'flex'; }

  async function doAuth(create) {
    const email = $('loginEmail').value.trim(), pass = $('loginPass').value;
    if (!email || !pass) { $('loginMsg').textContent = 'Isi email dan kata sandi.'; return; }
    $('loginMsg').textContent = 'Memproses…';
    try {
      if (create) await createUserWithEmailAndPassword(auth, email, pass);
      else await signInWithEmailAndPassword(auth, email, pass);
      $('loginMsg').textContent = ''; $('loginPass').value = '';
    } catch (e) { $('loginMsg').textContent = errText(e); }
  }
  $('btnLogin').onclick = () => doAuth(false);
  $('btnRegister').onclick = () => doAuth(true);
  $('loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth(false); });
  $('btnReset').onclick = async () => {
    const email = $('loginEmail').value.trim();
    if (!email) { $('loginMsg').textContent = 'Isi email dulu, lalu tekan Lupa kata sandi.'; return; }
    try { await sendPasswordResetEmail(auth, email); $('loginMsg').textContent = 'Email atur ulang kata sandi sudah dikirim.'; }
    catch (e) { $('loginMsg').textContent = errText(e); }
  };
  $('cloudLogout').onclick = async () => {
    if (timer || inflight) { alert('Masih ada perubahan yang belum terkirim ke cloud. Tunggu sampai status Tersinkron, lalu coba lagi.'); return; }
    if (!confirm('Keluar dari akun? Data di browser ini akan dihapus, tetapi tetap aman di cloud.')) return;
    localStorage.removeItem(S.key); localStorage.removeItem(SYNC_KEY);
    await signOut(auth); location.reload();
  };

  function done() { ready = true; localStorage.setItem(SYNC_KEY, user.uid); idle(); }

  function onSnap(snap) {
    if (timer || inflight) return;            // perubahan lokal sedang dikirim, abaikan
    if (!snap.exists()) {                     // akun baru: unggah data perangkat ini
      if (snap.metadata.fromCache) return;
      ready = true; doPush(); return;
    }
    if (snap.metadata.hasPendingWrites) return;
    const remote = snap.data().json;
    if (remote === JSON.stringify(S.get())) { done(); return; }
    const first = localStorage.getItem(SYNC_KEY) !== user.uid;
    if (first && S.hasLocal()) {
      const useCloud = confirm('Data di perangkat ini BERBEDA dengan data di cloud.\n\nOK = pakai data CLOUD (data di perangkat ini diganti)\nBatal = pakai data PERANGKAT INI (data cloud diganti)');
      if (!useCloud) { ready = true; localStorage.setItem(SYNC_KEY, user.uid); doPush(); return; }
      localStorage.setItem('dava_backup_before_sync', JSON.stringify(S.get()));
    }
    try { S.set(JSON.parse(remote)); } catch (e) { toast('Data di cloud tidak terbaca', 'error'); return; }
    done();
  }

  async function doPush() {
    timer = null;
    if (!user || !ref) return;
    const json = JSON.stringify(S.get());
    if (json.length > 900000) toast('Data mendekati batas ukuran cloud (1 MB). Cadangkan data lalu bersihkan transaksi lama.', 'error');
    inflight++; status(navigator.onLine ? 'saving' : 'offline');
    try { await setDoc(ref, { json, updatedAt: serverTimestamp() }); localStorage.setItem(SYNC_KEY, user.uid); }
    catch (e) { inflight--; status('error'); toast('Gagal menyimpan ke cloud: ' + (e.code || e.message), 'error'); return; }
    inflight--; if (!timer && !inflight) idle();
  }

  window.cloudPush = () => {
    if (!user || !ready) return;
    clearTimeout(timer); status('saving'); timer = setTimeout(doPush, 600);
  };

  onAuthStateChanged(auth, (u) => {
    if (unsub) { unsub(); unsub = null; }
    ready = false; user = u;
    if (!u) { showLogin(); return; }
    hideLogin(); $('cloudBar').title = u.email || '';
    status(navigator.onLine ? 'saving' : 'offline');
    ref = doc(db, 'dava', u.uid);
    unsub = onSnapshot(ref, onSnap, (e) => { status('error'); toast('Gagal terhubung ke cloud: ' + e.code, 'error'); });
  });
}
