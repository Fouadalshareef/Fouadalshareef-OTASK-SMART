(function () {
    async function initAdminFirebase() {
        if (!window.OtaskSync || !window.OtaskSync.hasFirebaseConfig()) {
            throw new Error('Firebase config is missing for admin auth.');
        }
        await window.OtaskSync.init();
        return window.firebase;
    }

    async function validateSuperAdmin(user) {
        const snap = await firebase.database().ref(`otaskSync/profiles/${user.uid}`).get();
        const profile = snap.val() || {};
        return profile.role === 'super_admin';
    }

    async function login() {
        const email = (document.getElementById('username')?.value || '').trim().toLowerCase();
        const password = document.getElementById('password')?.value || '';
        const errorMsg = document.getElementById('errorMsg');
        if (errorMsg) errorMsg.style.display = 'none';

        if (!email || !password) {
            if (errorMsg) {
                errorMsg.innerText = 'يرجى إدخال البريد الإلكتروني وكلمة المرور.';
                errorMsg.style.display = 'block';
            }
            return;
        }

        try {
            await initAdminFirebase();
            const credential = await firebase.auth().signInWithEmailAndPassword(email, password);
            const isSuperAdmin = await validateSuperAdmin(credential.user);
            if (!isSuperAdmin) {
                await firebase.auth().signOut();
                throw new Error('NOT_SUPER_ADMIN');
            }

            sessionStorage.setItem('admin_access', 'true');
            sessionStorage.setItem('admin_uid', credential.user.uid);
            window.location.href = 'index.html';
        } catch (err) {
            console.error(err);
            if (errorMsg) {
                errorMsg.innerText = err.message === 'NOT_SUPER_ADMIN'
                    ? 'هذا الحساب لا يملك صلاحية Super Admin.'
                    : 'فشل تسجيل الدخول الإداري. تحقق من البريد وكلمة المرور.';
                errorMsg.style.display = 'block';
            }
        }
    }

    document.addEventListener('DOMContentLoaded', async () => {
        const label = document.querySelector('label');
        if (label) label.innerText = 'البريد الإلكتروني';

        try {
            await initAdminFirebase();
            firebase.auth().onAuthStateChanged(async (user) => {
                if (!user) return;
                if (await validateSuperAdmin(user)) {
                    sessionStorage.setItem('admin_access', 'true');
                    sessionStorage.setItem('admin_uid', user.uid);
                    window.location.href = 'index.html';
                }
            });
        } catch (err) {
            console.error('Admin auth bootstrap failed:', err);
        }
    });

    window.login = login;
})();
