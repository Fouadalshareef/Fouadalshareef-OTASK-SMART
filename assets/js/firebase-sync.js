(function () {
    const SDK_URLS = [
        'https://www.gstatic.com/firebasejs/10.12.5/firebase-app-compat.js',
        'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth-compat.js',
        'https://www.gstatic.com/firebasejs/10.12.5/firebase-database-compat.js'
    ];

    const SHARED_EXACT_KEYS = new Set([
        'all_posts',
        'smartCoachAdminCreds',
        'smartCoachAdminInquiries',
        'smartCoachPlans',
        'smartCoachProfileViews',
        'smartCoachRaceTitle',
        'smartCoachReports',
        'smartCoachUsers'
    ]);

    const SHARED_PREFIXES = [
        'smartCoachActiveRacers_',
        'smartCoachMessages_',
        'smartCoachRaceChat_'
    ];

    const SESSION_KEYS = new Set(['smartCoachUser']);
    const LOCAL_ONLY_PREFIXES = ['otask_pwa_'];

    const state = {
        initPromise: null,
        initialized: false,
        syncingSuppressed: false,
        localStoragePatched: false,
        auth: null,
        db: null
    };

    function hasFirebaseConfig() {
        const cfg = window.OTASK_FIREBASE_CONFIG || {};
        return Boolean(cfg.apiKey && cfg.authDomain && cfg.databaseURL && cfg.projectId && cfg.appId);
    }

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const existing = document.querySelector(`script[data-otask-src="${src}"]`);
            if (existing) {
                existing.addEventListener('load', resolve, { once: true });
                existing.addEventListener('error', reject, { once: true });
                if (existing.dataset.loaded === 'true') resolve();
                return;
            }

            const script = document.createElement('script');
            script.src = src;
            script.async = true;
            script.dataset.otaskSrc = src;
            script.onload = () => {
                script.dataset.loaded = 'true';
                resolve();
            };
            script.onerror = reject;
            document.head.appendChild(script);
        });
    }

    async function init() {
        if (!hasFirebaseConfig()) return false;
        if (state.initialized) return true;
        if (!state.initPromise) {
            state.initPromise = (async () => {
                for (const src of SDK_URLS) await loadScript(src);
                if (!window.firebase) throw new Error('Firebase SDK failed to load.');
                if (!firebase.apps.length) {
                    firebase.initializeApp(window.OTASK_FIREBASE_CONFIG);
                }
                state.auth = firebase.auth();
                state.db = firebase.database();
                state.initialized = true;
                return true;
            })();
        }
        return state.initPromise;
    }

    function encodeKey(key) {
        return btoa(unescape(encodeURIComponent(key)))
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');
    }

    function managedKeyType(key) {
        if (!key) return 'ignore';
        if (SESSION_KEYS.has(key)) return 'session';
        if (LOCAL_ONLY_PREFIXES.some(prefix => key.startsWith(prefix))) return 'local';
        if (SHARED_EXACT_KEYS.has(key) || SHARED_PREFIXES.some(prefix => key.startsWith(prefix))) return 'shared';
        if (key.startsWith('smartCoach')) return 'user';
        return 'ignore';
    }

    function getSessionUser() {
        try {
            return JSON.parse(localStorage.getItem('smartCoachUser') || '{}');
        } catch {
            return {};
        }
    }

    function getCurrentUid() {
        return state.auth && state.auth.currentUser ? state.auth.currentUser.uid : '';
    }

    function collectManagedLocalStorage() {
        const shared = {};
        const user = {};
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            const type = managedKeyType(key);
            if (type === 'shared') shared[key] = localStorage.getItem(key);
            if (type === 'user') user[key] = localStorage.getItem(key);
        }
        return { shared, user };
    }

    function remotePathForKey(uid, key) {
        const encodedKey = encodeKey(key);
        const type = managedKeyType(key);
        if (type === 'shared') return `otaskSync/sharedStorage/${encodedKey}`;
        if (type === 'user' && uid) return `otaskSync/userStorage/${uid}/${encodedKey}`;
        return '';
    }

    async function setRemoteKey(uid, key, value) {
        const path = remotePathForKey(uid, key);
        if (!path) return;
        if (value === null || value === undefined) {
            await state.db.ref(path).remove();
            return;
        }
        await state.db.ref(path).set(value);
    }

    async function fetchSnapshot(uid) {
        const [sharedSnap, userSnap] = await Promise.all([
            state.db.ref('otaskSync/sharedStorage').get(),
            uid ? state.db.ref(`otaskSync/userStorage/${uid}`).get() : Promise.resolve({ val: () => ({}) })
        ]);

        const decodeBucket = (bucket) => {
            const output = {};
            Object.entries(bucket || {}).forEach(([encoded, value]) => {
                try {
                    const key = decodeURIComponent(escape(atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))));
                    output[key] = value;
                } catch {
                    // Ignore malformed keys
                }
            });
            return output;
        };

        return {
            shared: decodeBucket(sharedSnap.val()),
            user: decodeBucket(userSnap.val())
        };
    }

    function clearManagedLocalStorage() {
        const preserved = new Set([...SESSION_KEYS]);
        const toRemove = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            const type = managedKeyType(key);
            if ((type === 'shared' || type === 'user') && !preserved.has(key)) {
                toRemove.push(key);
            }
        }
        toRemove.forEach(key => localStorage.removeItem(key));
    }

    function applySnapshotToLocal(snapshot) {
        state.syncingSuppressed = true;
        try {
            clearManagedLocalStorage();
            Object.entries(snapshot.shared || {}).forEach(([key, value]) => localStorage.setItem(key, value));
            Object.entries(snapshot.user || {}).forEach(([key, value]) => localStorage.setItem(key, value));
        } finally {
            state.syncingSuppressed = false;
        }
    }



    async function syncSmartCoachUsers(sessionProfile) {
        try {
            const ref = state.db.ref(`otaskSync/sharedStorage/${encodeKey('smartCoachUsers')}`);
            // Use transaction to avoid race conditions
            await ref.transaction((currentValue) => {
                let users = [];
                try {
                    users = JSON.parse(currentValue || '[]');
                } catch (e) {
                    users = [];
                }
                const index = users.findIndex(u => (u.email || '').toLowerCase() === sessionProfile.email.toLowerCase());
                const nextUser = {
                    ...(users[index] || {}),
                    id: sessionProfile.id,
                    name: sessionProfile.name,
                    email: sessionProfile.email.toLowerCase(),
                    role: sessionProfile.role || 'member',
                    avatar: sessionProfile.avatar || '',
                    verified: Boolean(sessionProfile.verified),
                    points: Number(sessionProfile.points || 0),
                    offering_services: Boolean(sessionProfile.offering_services),
                    coach_status: Boolean(sessionProfile.coach_status),
                    specialization: sessionProfile.specialization || '',
                    country: sessionProfile.country || '',
                    residence: sessionProfile.residence || '',
                    birthDate: sessionProfile.birthDate || '',
                    bio: sessionProfile.bio || '',
                    expertDescription: sessionProfile.expertDescription || '',
                    joinDate: sessionProfile.joinDate || (users[index] && users[index].joinDate) || new Date().toISOString().split('T')[0],
                    banned: Boolean(sessionProfile.banned)
                };
                if (index >= 0) users[index] = nextUser;
                else users.push(nextUser);
                return JSON.stringify(users);
            });
        } catch (err) {
            console.error('Shared users sync failed (non-critical):', err);
        }
    }

    async function saveProfile(profileData) {
        await init();
        const uid = getCurrentUid();
        if (!uid) throw new Error('No authenticated Firebase user.');

        const me = JSON.parse(localStorage.getItem('smartCoachUser') || '{}');
        const updated = {
            ...me,
            ...profileData,
            id: uid,
            email: (profileData.email || me.email || '').toLowerCase()
        };

        // Explicitly handle coach status fields if role changed
        if (updated.role === 'coach' || updated.role === 'teacher') {
            updated.offering_services = true;
            updated.coach_status = true;
        }

        state.syncingSuppressed = true;
        try {
            localStorage.setItem('smartCoachUser', JSON.stringify(updated));
        } finally {
            state.syncingSuppressed = false;
        }

        await state.db.ref(`otaskSync/profiles/${uid}`).update(updated);
        await syncSmartCoachUsers(updated);
        return updated;
    }

    async function bootstrapSession(sessionProfile, options = {}) {
        await init();
        const uid = getCurrentUid();
        if (!uid) throw new Error('No authenticated Firebase user.');

        const sessionData = {
            id: sessionProfile.id || uid,
            name: sessionProfile.name || sessionProfile.email.split('@')[0],
            email: sessionProfile.email.toLowerCase(),
            role: sessionProfile.role || 'member',
            avatar: sessionProfile.avatar || '',
            verified: Boolean(sessionProfile.verified),
            points: Number(sessionProfile.points || 0),
            offering_services: Boolean(sessionProfile.offering_services),
            coach_status: Boolean(sessionProfile.coach_status),
            country: sessionProfile.country || '',
            residence: sessionProfile.residence || '',
            specialization: sessionProfile.specialization || '',
            joinDate: sessionProfile.joinDate || new Date().toISOString().split('T')[0]
        };

        state.syncingSuppressed = true;
        try {
            localStorage.setItem('smartCoachUser', JSON.stringify(sessionData));
        } finally {
            state.syncingSuppressed = false;
        }

        await state.db.ref(`otaskSync/profiles/${uid}`).update(sessionData);
        await syncSmartCoachUsers(sessionData);

        const finalSnapshot = await fetchSnapshot(uid);
        applySnapshotToLocal(finalSnapshot);

        state.syncingSuppressed = true;
        try {
            localStorage.setItem('smartCoachUser', JSON.stringify(sessionData));
        } finally {
            state.syncingSuppressed = false;
        }

        enableAutoSync();
        return sessionData;
    }

    function enableAutoSync() {
        if (!state.initialized || state.localStoragePatched) return;
        const originalSetItem = localStorage.setItem.bind(localStorage);
        const originalRemoveItem = localStorage.removeItem.bind(localStorage);

        localStorage.setItem = function (key, value) {
            originalSetItem(key, value);
            if (state.syncingSuppressed || window.__syncSuppressed) return;
            const uid = getCurrentUid();
            if (!uid) return;
            const type = managedKeyType(key);
            if (type === 'shared' || type === 'user') {
                setRemoteKey(uid, key, value).catch(err => console.error('Firebase sync set failed:', err));
            }
        };

        localStorage.removeItem = function (key) {
            originalRemoveItem(key);
            if (state.syncingSuppressed) return;
            const uid = getCurrentUid();
            if (!uid) return;
            const type = managedKeyType(key);
            if (type === 'shared' || type === 'user') {
                setRemoteKey(uid, key, null).catch(err => console.error('Firebase sync remove failed:', err));
            }
        };

        state.localStoragePatched = true;
    }

    async function signIn(email, password) {
        await init();
        const credential = await state.auth.signInWithEmailAndPassword(email, password);
        const profileSnap = await state.db.ref(`otaskSync/profiles/${credential.user.uid}`).get();
        const profile = profileSnap.val() || {};
        return bootstrapSession({
            id: credential.user.uid,
            name: profile.name || credential.user.displayName || email.split('@')[0],
            email: credential.user.email || email,
            role: profile.role || 'member',
            avatar: profile.avatar || '',
            verified: Boolean(profile.verified),
            points: Number(profile.points || 0)
        });
    }

    async function register(name, email, password) {
        await init();
        const credential = await state.auth.createUserWithEmailAndPassword(email, password);
        if (name) await credential.user.updateProfile({ displayName: name });
        return bootstrapSession({
            id: credential.user.uid,
            name: name || email.split('@')[0],
            email: credential.user.email || email,
            role: 'member',
            avatar: '',
            verified: false,
            points: 0
        });
    }

    async function signInWithGoogle() {
        await init();
        const provider = new firebase.auth.GoogleAuthProvider();
        const credential = await state.auth.signInWithPopup(provider);
        const snap = await state.db.ref(`otaskSync/profiles/${credential.user.uid}`).get();
        const profile = snap.val() || {};
        return bootstrapSession({
            id: credential.user.uid,
            name: profile.name || credential.user.displayName || credential.user.email.split('@')[0],
            email: credential.user.email,
            role: profile.role || 'member',
            avatar: profile.avatar || credential.user.photoURL || '',
            verified: Boolean(profile.verified),
            points: Number(profile.points || 0)
        });
    }

    async function signInOrMigrateLegacy(email, password) {
        try {
            return await signIn(email, password);
        } catch (err) {
            const users = JSON.parse(localStorage.getItem('smartCoachUsers') || '[]');
            const legacyUser = users.find(u => (u.email || '').toLowerCase() === email.toLowerCase() && u.password === password);
            if (!legacyUser) throw err;

            const credential = await state.auth.createUserWithEmailAndPassword(email, password);
            if (legacyUser.name) await credential.user.updateProfile({ displayName: legacyUser.name });
            return bootstrapSession({
                id: credential.user.uid,
                name: legacyUser.name || email.split('@')[0],
                email,
                role: legacyUser.role || 'member',
                avatar: legacyUser.avatar || '',
                verified: Boolean(legacyUser.verified),
                points: Number(legacyUser.points || 0)
            });
        }
    }

    async function signOut() {
        if (!state.initialized) return;
        await state.auth.signOut();
    }

    window.OtaskSync = {
        init,
        hasFirebaseConfig,
        enableAutoSync,
        bootstrapSession,
        saveProfile,
        signIn,
        register,
        signInWithGoogle,
        signInOrMigrateLegacy,
        signOut
    };
})();
