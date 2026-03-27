(function () {
    // Body may not exist yet if script is in head without defer
    const hideBody = () => {
        if (document.body) {
            document.body.style.display = 'none';
        } else {
            document.documentElement.style.visibility = 'hidden';
        }
    };
    hideBody();
    window.__adminGuardResolved = false;

    const state = {
        users: [],
        posts: [],
        reports: [],
        inquiries: [],
        plans: [],
        globalSettings: {
            registrationEnabled: true,
            announcement: '',
            announcementUpdatedAt: ''
        }
    };

    function encodeKey(key) {
        return btoa(unescape(encodeURIComponent(key)))
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/g, '');
    }

    function showAdminPage() {
        window.__adminGuardResolved = true;
        // In case we hid the whole document
        document.documentElement.style.visibility = 'visible';
        if (document.body) {
            document.body.style.display = 'block';
        }
    }

    function redirectToAdminLogin() {
        window.__adminGuardResolved = true;
        // Also reveal in case we're stuck, but we're redirecting anyway
        document.documentElement.style.visibility = 'visible';
        sessionStorage.removeItem('admin_access');
        sessionStorage.removeItem('admin_uid');
        window.location.href = 'login.html';
    }

    async function initAdminCore() {
        if (!window.OtaskSync || !window.OtaskSync.hasFirebaseConfig()) {
            redirectToAdminLogin();
            return;
        }

        try {
            await window.OtaskSync.init();
        } catch (err) {
            console.error('Admin Firebase init failed:', err);
            redirectToAdminLogin();
            return;
        }

        firebase.auth().onAuthStateChanged(async (user) => {
            if (!user) {
                redirectToAdminLogin();
                return;
            }

            // Real-time Permission Tracker
            firebase.database().ref(`otaskSync/profiles/${user.uid}`).on('value', (snap) => {
                const profile = snap.val() || {};
                if (profile.role !== 'super_admin') {
                    firebase.auth().signOut().then(redirectToAdminLogin);
                    return;
                }

                if (!window.__adminGuardResolved) {
                    sessionStorage.setItem('admin_access', 'true');
                    sessionStorage.setItem('admin_uid', user.uid);
                    showAdminPage();
                    renderSettingsPane();
                    bindRealtimeData();
                }
            }, (err) => {
                console.error('Guard listener failed:', err);
                redirectToAdminLogin();
            });
        });
    }

    async function adminLogout() {
        try {
            await firebase.auth().signOut();
        } catch (err) {
            console.error(err);
        }
        redirectToAdminLogin();
    }

    function decodeStorageBucket(bucket) {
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
    }

    function parseStoredJson(storageMap, key) {
        try {
            return JSON.parse(storageMap[key] || '[]');
        } catch {
            return [];
        }
    }

    function bindRealtimeData() {
        // Listen to shared data (posts, reports, etc.)
        const sharedRef = firebase.database().ref('otaskSync/sharedStorage');
        sharedRef.on('value', (snap) => {
            const storageMap = decodeStorageBucket(snap.val());
            state.posts = parseStoredJson(storageMap, 'all_posts');
            state.reports = parseStoredJson(storageMap, 'smartCoachReports');
            state.inquiries = parseStoredJson(storageMap, 'smartCoachAdminInquiries');
            state.plans = parseStoredJson(storageMap, 'smartCoachPlans');
            
            // Legacy/Fallback users from sharedStorage if profiles is empty (rare)
            const legacyUsers = parseStoredJson(storageMap, 'smartCoachUsers');
            if (state.users.length === 0) state.users = legacyUsers;

            renderOverview();
            renderPosts();
            renderReports();
            renderInquiries();
        });

        // Listen to individual profile nodes (Real Source of Truth for Registered Users)
        const profilesRef = firebase.database().ref('otaskSync/profiles');
        profilesRef.on('value', (snap) => {
            const profilesObj = snap.val() || {};
            // Convert the object map into an array for our existing logic
            state.users = Object.entries(profilesObj).map(([uid, data]) => ({
                id: uid,
                ...data
            }));
            
            // Sort by registration or role if needed
            state.users.sort((a,b) => (b.role === 'super_admin' ? 1 : -1));

            renderOverview();
            renderUsers();
        });

        const settingsRef = firebase.database().ref('otaskAdmin/globalSettings');
        settingsRef.on('value', (snap) => {
            state.globalSettings = {
                registrationEnabled: true,
                announcement: '',
                announcementUpdatedAt: '',
                ...(snap.val() || {})
            };
            syncSettingsPane();
            renderOverview();
        });
    }

    async function writeSharedJson(key, value) {
        await firebase.database().ref(`otaskSync/sharedStorage/${encodeKey(key)}`).set(JSON.stringify(value));
    }

    async function saveUsers() {
        await writeSharedJson('smartCoachUsers', state.users);
    }

    function renderOverview() {
        const statUsers = document.getElementById('statUsers');
        const statPosts = document.getElementById('statPosts');
        const statReports = document.getElementById('statReports');
        if (statUsers) statUsers.innerText = state.users.length;
        if (statPosts) statPosts.innerText = state.posts.length;
        if (statReports) statReports.innerText = state.reports.filter(r => r.status === 'pending').length;

        const recentActivity = document.getElementById('recentActivity');
        if (recentActivity) {
            const items = [
                `المستخدمون المسجلون: ${state.users.length}`,
                `البلاغات المعلقة: ${state.reports.filter(r => r.status === 'pending').length}`,
                `التسجيل ${state.globalSettings.registrationEnabled ? 'مفعل' : 'مغلق'}`,
                state.globalSettings.announcement ? 'يوجد تنبيه عام مفعل حالياً.' : 'لا يوجد تنبيه عام نشط.'
            ];
            recentActivity.innerHTML = items.map(item => `<div style="padding:10px 0; border-bottom:1px solid var(--border);">${item}</div>`).join('');
        }
    }

    function roleBadge(role) {
        if (role === 'super_admin') return 'badge-admin';
        if (role === 'coach') return 'badge-expert';
        return 'badge-user';
    }

    function renderUsers() {
        const list = document.getElementById('usersList');
        if (!list) return;

        list.innerHTML = state.users.map(u => {
            // No action buttons for other super admins in this view
            if (u.role === 'super_admin') {
                return `
                    <tr>
                        <td>
                            <div style="font-weight:700;">${u.name || 'مدرب النظام'} (أنت أو مسؤول)</div>
                            <div style="font-size:11px; color:var(--text-muted);">${u.email || ''}</div>
                        </td>
                        <td><span class="badge ${roleBadge(u.role)}">${u.role}</span></td>
                        <td>-</td>
                        <td>-</td>
                        <td>-</td>
                    </tr>
                `;
            }

            const isCoach = (u.role === 'coach' || u.role === 'teacher');
            const isOffering = Boolean(u.offering_services || u.coach_status);
            const verifiedBadge = u.verified ? '<span style="color:#4DC4FF; margin-right:5px; font-size:10px;">موثق ✅</span>' : '';
            const offeringBadge = isOffering ? '<span style="color:#10b981; margin-left:5px; font-size:10px; font-weight:800;">(تقديم خدمات 🚀)</span>' : '';
            const bannedLabel = u.banned ? '<span style="color:var(--danger); font-size:10px;">محظور 🚫</span>' : '';

            let actions = [];
            
            // Edit, Block, Delete are common for all members/coaches
            actions.push(`<button class="btn-action" style="color:var(--accent-blue);" onclick="openEditUserModal('${u.email}')">تعديل</button>`);
            actions.push(`<button class="btn-action" style="color:var(--danger);" onclick="toggleBanUser('${u.email}')">${u.banned ? 'فك الحظر' : 'حظر الحساب'}</button>`);
            actions.push(`<button class="btn-action btn-delete" onclick="deleteUserAccount('${u.email}')">حذف</button>`);

            if (isCoach && isOffering) {
                // Grant/Revoke Verification only for those who upgraded and want to offer services
                actions.push(`<button class="btn-action" style="color:var(--accent-blue);" onclick="toggleCoachRole('${u.email}')">سحب رتبة كوتش</button>`);
                actions.push(`<button class="btn-action" style="color:${u.verified ? 'var(--danger)' : 'var(--success)'}" onclick="toggleVerification('${u.email}')">${u.verified ? 'سحب التوثيق' : 'منح التوثيق'}</button>`);
            }

            return `
                <tr>
                    <td>
                        <div style="font-weight:700;">${u.name || 'مستخدم'} ${offeringBadge} ${verifiedBadge} ${bannedLabel}</div>
                        <div style="font-size:11px; color:var(--text-muted);">${u.email || ''}</div>
                    </td>
                    <td><span class="badge ${roleBadge(u.role)}">${u.role || 'member'}</span></td>
                    <td>${u.country || '-'}</td>
                    <td>${u.joinDate || '-'}</td>
                    <td style="display:flex; gap:5px; flex-wrap:wrap;">${actions.join('')}</td>
                </tr>
            `;
        }).join('');
    }

    async function toggleCoachRole(email) {
        const user = state.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase());
        if (!user || user.role === 'super_admin') return;
        user.role = (user.role === 'coach' || user.role === 'teacher') ? 'member' : 'coach';
        
        // Ensure offering services is true if making them a coach
        if (user.role === 'coach') {
            user.offering_services = true;
            user.coach_status = true;
        }

        await saveUsers();
        if (user.id) {
            await firebase.database().ref(`otaskSync/profiles/${user.id}`).update({ 
                role: user.role,
                offering_services: Boolean(user.offering_services),
                coach_status: Boolean(user.coach_status)
            });
        }
    }

    async function toggleVerification(email) {
        const user = state.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase());
        if (!user) return;
        user.verified = !user.verified;
        await saveUsers();
        if (user.id) {
            await firebase.database().ref(`otaskSync/profiles/${user.id}`).update({ verified: user.verified });
        }
    }

    async function toggleBanUser(email) {
        const user = state.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase());
        if (!user || user.role === 'super_admin') return;
        user.banned = !user.banned;
        await saveUsers();
        if (user.id) {
            await firebase.database().ref(`otaskSync/profiles/${user.id}`).update({ banned: user.banned });
        }
        alert(user.banned ? 'تم حظر المستخدم بنجاح.' : 'تم فك حظر المستخدم.');
    }

    async function deleteUserAccount(email) {
        if (!confirm('هل أنت متأكد من حذف هذا الحساب نهائياً من القوائم؟ لا يمكن التراجع.')) return;
        const index = state.users.findIndex(u => (u.email || '').toLowerCase() === email.toLowerCase());
        if (index === -1) return;
        const user = state.users[index];
        state.users.splice(index, 1);
        await saveUsers();
        if (user.id) {
            await firebase.database().ref(`otaskSync/profiles/${user.id}`).remove();
        }
        alert('تم حذف الحساب بنجاح.');
    }

    function openEditUserModal(email) {
        const user = state.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase());
        if (!user) return;
        document.getElementById('editUserEmail').value = user.email;
        document.getElementById('editUserName').value = user.name || '';
        document.getElementById('editUserModal').style.display = 'flex';
    }

    async function saveUserEdit() {
        const email = document.getElementById('editUserEmail').value;
        const name = document.getElementById('editUserName').value.trim();
        const user = state.users.find(u => (u.email || '').toLowerCase() === email.toLowerCase());
        if (!user) return;
        
        user.name = name;
        await saveUsers();
        if (user.id) {
            await firebase.database().ref(`otaskSync/profiles/${user.id}`).update({ name: name });
        }
        document.getElementById('editUserModal').style.display = 'none';
        alert('تم حفظ التعديلات بنجاح.');
    }

    async function adminPasswordReset() {
        const email = document.getElementById('editUserEmail').value;
        if (!email) return;
        if (!confirm('سيتم إرسال بريد إلكتروني للمستخدم لإعادة تعيين كلمة المرور. هل أنت متأكد؟')) return;
        
        try {
            await firebase.auth().sendPasswordResetEmail(email);
            alert('تم إرسال رابط إعادة تعيين كلمة المرور إلى: ' + email);
        } catch (err) {
            console.error(err);
            alert('فشل إرسال البريد: ' + err.message);
        }
    }

    function renderPosts() {
        const list = document.getElementById('postsList');
        if (!list) return;
        list.innerHTML = state.posts.map(p => `
            <tr>
                <td>${p.authorName || '-'}</td>
                <td style="max-width:300px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; cursor:pointer; color:var(--accent-blue);" onclick="openPreview('${p.id}')">${p.content || p.desc || '-'}</td>
                <td>${p.timestamp ? new Date(p.timestamp).toLocaleDateString('ar-EG') : '-'}</td>
                <td><button class="btn-action btn-delete" onclick="coreDeletePost('${p.id}')">إزالة</button></td>
            </tr>
        `).join('');
    }

    function openPreview(id) {
        const post = state.posts.find(x => String(x.id) === String(id)) || state.plans.find(x => String(x.id) === String(id));
        document.getElementById('previewTitle').innerText = post?.title || `محتوى بواسطة ${post?.authorName || '-'}`;
        document.getElementById('previewContent').innerText = post?.content || post?.desc || 'لا يوجد محتوى.';
        document.getElementById('previewModal').style.display = 'flex';
    }

    function closePreview() {
        document.getElementById('previewModal').style.display = 'none';
    }

    async function coreDeletePost(id) {
        state.posts = state.posts.filter(p => String(p.id) !== String(id));
        await writeSharedJson('all_posts', state.posts);
    }

    function renderReports() {
        const list = document.getElementById('reportsList');
        if (!list) return;
        const pending = state.reports.filter(r => r.status === 'pending');
        if (!pending.length) {
            list.innerHTML = '<div style="padding:40px; text-align:center; color:var(--text-muted);">لا توجد بلاغات حالياً.</div>';
            return;
        }

        list.innerHTML = pending.map(r => `
            <div class="report-item">
                <div class="report-dot"></div>
                <div style="flex:1;">
                    <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
                        <strong>مُبلِّغ: ${r.reporter || '-'}</strong>
                        <small>${r.timestamp ? new Date(r.timestamp).toLocaleString('ar-EG') : ''}</small>
                    </div>
                    <p style="font-size:14px; color:var(--text-muted); margin-bottom:10px;">${r.reason || r.messageText || '-'}</p>
                    <div style="display:flex; gap:10px; flex-wrap:wrap;">
                        <button class="btn-action" onclick="resolveReport('${r.id}')">إغلاق البلاغ</button>
                        ${r.targetId ? `<button class="btn-action" onclick="openPreview('${r.targetId}')">معاينة المحتوى</button>` : ''}
                    </div>
                </div>
            </div>
        `).join('');
    }

    async function resolveReport(id) {
        const report = state.reports.find(r => String(r.id) === String(id));
        if (!report) return;
        report.status = 'resolved';
        await writeSharedJson('smartCoachReports', state.reports);
    }

    function renderInquiries() {
        const list = document.getElementById('adminInquiriesList');
        if (!list) return;
        if (!state.inquiries.length) {
            list.innerHTML = '<div style="padding:40px; text-align:center; color:var(--text-muted);">لا توجد رسائل حالياً.</div>';
            return;
        }

        list.innerHTML = state.inquiries.map(inq => `
            <div class="report-item" style="border-bottom:1px solid var(--border);">
                <div style="flex:1; padding-right:10px;">
                    <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
                        <strong>من: ${inq.name || '-'} (${inq.email || '-'})</strong>
                        <small>${inq.date ? new Date(inq.date).toLocaleString('ar-EG') : ''}</small>
                    </div>
                    <p style="font-size:14px; color:var(--text-main); line-height:1.5;">${inq.message || '-'}</p>
                </div>
            </div>
        `).join('');
    }

    function renderSettingsPane() {
        const pane = document.getElementById('settingsPane');
        if (!pane) return;
        pane.innerHTML = `
            <div class="pane-header">
                <h2>الإعدادات العامة للموقع</h2>
            </div>
            <div class="glass-card" style="background: var(--bg-card); border: 1px solid var(--border); padding: 30px; border-radius: 16px;">
                <div class="form-group" style="max-width:100%;">
                    <label style="display:flex; align-items:center; gap:10px;">
                        <input type="checkbox" id="registrationEnabledToggle" style="width:auto;">
                        <span>السماح بتسجيل حسابات جديدة</span>
                    </label>
                </div>
                <div class="form-group" style="max-width:100%;">
                    <label>التنبيه العام الظاهر للمستخدمين</label>
                    <textarea id="globalAnnouncementInput" style="width:100%; min-height:120px; background:#fff; border:1px solid var(--border); border-radius:8px; color:var(--text-main); padding:15px; outline:none;"></textarea>
                </div>
                <button class="btn-save" onclick="saveGlobalSettings()">حفظ الإعدادات العامة</button>
                <p id="settingsMsg" style="margin-top:15px; font-size:13px;"></p>
            </div>
        `;
        syncSettingsPane();
    }

    function syncSettingsPane() {
        const toggle = document.getElementById('registrationEnabledToggle');
        const input = document.getElementById('globalAnnouncementInput');
        if (toggle) toggle.checked = state.globalSettings.registrationEnabled !== false;
        if (input && document.activeElement !== input) input.value = state.globalSettings.announcement || '';
    }

    async function saveGlobalSettings() {
        const toggle = document.getElementById('registrationEnabledToggle');
        const input = document.getElementById('globalAnnouncementInput');
        const nextSettings = {
            registrationEnabled: Boolean(toggle?.checked),
            announcement: input?.value.trim() || '',
            announcementUpdatedAt: new Date().toISOString()
        };
        await firebase.database().ref('otaskAdmin/globalSettings').set(nextSettings);
        const msg = document.getElementById('settingsMsg');
        if (msg) {
            msg.innerText = 'تم حفظ الإعدادات العامة بنجاح.';
            msg.style.color = 'var(--success)';
        }
    }

    async function sendBroadcast() {
        const field = document.getElementById('broadcastMsg');
        const text = field?.value.trim();
        if (!text) return;
        await firebase.database().ref('otaskAdmin/globalSettings').update({
            announcement: text,
            announcementUpdatedAt: new Date().toISOString()
        });
        if (field) field.value = '';
        const status = document.getElementById('broadcastStatus');
        if (status) {
            status.innerText = 'تم تحديث التنبيه العام للمستخدمين.';
            status.style.color = 'var(--success)';
        }
    }

    function switchPane(id, el) {
        document.querySelectorAll('.pane').forEach(p => p.classList.remove('active'));
        document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
        const targetPane = document.getElementById(id + 'Pane');
        if (targetPane) targetPane.classList.add('active');
        if (el) el.classList.add('active');
    }

    window.toggleCoachRole = toggleCoachRole;
    window.toggleVerification = toggleVerification;
    window.toggleBanUser = toggleBanUser;
    window.deleteUserAccount = deleteUserAccount;
    window.openEditUserModal = openEditUserModal;
    window.saveUserEdit = saveUserEdit;
    window.adminPasswordReset = adminPasswordReset;
    window.openPreview = openPreview;
    window.closePreview = closePreview;
    window.coreDeletePost = coreDeletePost;
    window.resolveReport = resolveReport;
    window.saveGlobalSettings = saveGlobalSettings;
    window.sendBroadcast = sendBroadcast;
    window.switchPane = switchPane;
    window.adminLogout = adminLogout;
    window.addEventListener('DOMContentLoaded', initAdminCore);
})();
