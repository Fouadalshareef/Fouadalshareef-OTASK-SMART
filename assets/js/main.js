if (!window.location.href.includes('login.html')) {
    document.body.style.display = 'none';
}

let currentUser = {};

function loadSupportScript(src) {
    return new Promise((resolve, reject) => {
        // Adjust src if we are in /cor/
        let adjustedSrc = src;
        if (window.location.pathname.includes('/cor/')) {
            adjustedSrc = '../' + src;
        }

        const existing = document.querySelector(`script[data-otask-support="${adjustedSrc}"]`);
        if (existing) {
            if (existing.dataset.loaded === 'true') {
                resolve();
                return;
            }
            existing.addEventListener('load', resolve, { once: true });
            existing.addEventListener('error', reject, { once: true });
            return;
        }

        const script = document.createElement('script');
        script.src = adjustedSrc;
        script.dataset.otaskSupport = adjustedSrc;
        script.onload = () => {
            script.dataset.loaded = 'true';
            resolve();
        };
        script.onerror = reject;
        document.head.appendChild(script);
    });
}

function updateCachedCurrentUser(nextUser) {
    currentUser = nextUser;
    localStorage.setItem('smartCoachUser', JSON.stringify(nextUser));
}

function syncUserIntoUsersCache(nextUser) {
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers') || '[]');
    const lookupEmail = (nextUser.email || '').toLowerCase();
    if (!lookupEmail) return;

    const index = allUsers.findIndex(u => (u.email || '').toLowerCase() === lookupEmail);
    if (index === -1) return;

    allUsers[index] = {
        ...allUsers[index],
        ...nextUser,
        email: lookupEmail
    };
    localStorage.setItem('smartCoachUsers', JSON.stringify(allUsers));
}

function refreshCurrentUserUi() {
    if (typeof initId === 'function') initId();
    if (typeof renderSidebar === 'function' && window.activePageGlobal) {
        renderSidebar(window.activePageGlobal);
    }
    if (typeof renderProfileData === 'function') renderProfileData();
    if (typeof prefillData === 'function') prefillData();
    if (typeof renderHomeFeed === 'function') renderHomeFeed();
}

(async function bootstrapCloudSync() {
    if (window.location.href.includes('login.html')) return;
    try {
        await loadSupportScript('assets/js/firebase-config.js');
        await loadSupportScript('assets/js/firebase-sync.js');
        
        if (window.OtaskSync && window.OtaskSync.hasFirebaseConfig()) {
            await window.OtaskSync.init();
            
            // --- The Authentication Guard ---
            firebase.auth().onAuthStateChanged(async (user) => {
                if (!user) {
                    console.log('No user detected, redirecting to login.');
                    window.location.href = 'login.html';
                    return;
                }

                if (window.__listenersBound) {
                    document.body.style.display = 'flex';
                    return;
                }
                window.__listenersBound = true;

                // Authorized - proceed with init
                document.body.style.display = 'flex';
                window.OtaskSync.enableAutoSync();

                const profileUid = user.uid;
                
                const updateProfile = (snap) => {
                    const profile = snap.val();
                    if (!profile) return;
                    const liveSession = JSON.parse(localStorage.getItem('smartCoachUser') || '{}');
                    const sessionData = { ...liveSession, ...profile, id: profileUid, 
                                          email: (profile.email || liveSession.email || '').toLowerCase() };
                    updateCachedCurrentUser(sessionData);
                    syncUserIntoUsersCache(sessionData);
                    refreshCurrentUserUi();
                };

                // Optimize: Get once for speed, then listen
                const profRef = firebase.database().ref(`otaskSync/profiles/${profileUid}`);
                profRef.once('value', updateProfile);
                profRef.on('value', updateProfile);

                const settingsRef = firebase.database().ref('otaskAdmin/globalSettings');
                const updateSettings = (snap) => {
                    const settings = snap.val() || {};
                    const announcement = (settings.announcement || '').trim();
                    let banner = document.getElementById('globalAdminBanner');
                    if (!announcement) { if (banner) banner.remove(); return; }
                    if (!banner) {
                        banner = document.createElement('div');
                        banner.id = 'globalAdminBanner';
                        banner.style.cssText = 'position:fixed; top:10px; left:50%; transform:translateX(-50%); z-index:99997; background:#eff6ff; color:#1e3a8a; border:1px solid #bfdbfe; border-radius:14px; padding:12px 18px; box-shadow:0 10px 25px rgba(148,163,184,0.18); max-width:min(680px, calc(100vw - 24px)); text-align:center; font-weight:700; line-height:1.5;';
                        document.body.appendChild(banner);
                    }
                    banner.innerText = announcement;
                };
                settingsRef.once('value', updateSettings);
                settingsRef.on('value', updateSettings);

                const sharedRef = firebase.database().ref('otaskSync/sharedStorage');
                const updateShared = (snap) => {
                    const data = snap.val() || {};
                    const decodeLabel = (str) => {
                        try { return decodeURIComponent(escape(atob(str.replace(/-/g, '+').replace(/_/g, '/')))); }
                        catch(e) { return null; }
                    };
                    window.__syncSuppressed = true;
                    try {
                        Object.entries(data).forEach(([enc, val]) => {
                            const key = decodeLabel(enc);
                            if (key && localStorage.getItem(key) !== val) localStorage.setItem(key, val);
                        });
                    } finally { window.__syncSuppressed = false; }
                    refreshCurrentUserUi();
                };
                sharedRef.once('value', updateShared);
                sharedRef.on('value', updateShared);
            });
        }
    } catch (err) {
        console.error('Cloud sync bootstrap failed:', err);
        // Fallback or alert
    }
})();

// --- Session & Global Data ---
currentUser = norm();

// --- Ban Check ---
if (currentUser.email) {
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
    const me = allUsers.find(u => u.email.toLowerCase() === currentUser.email.toLowerCase());
    if (me && me.banned) {
        if (!window.location.href.includes('banned.html')) {
            window.location.href = 'banned.html';
        }
    }
}

function norm() {
    const u = JSON.parse(localStorage.getItem('smartCoachUser') || '{}');
    if (u.email) u.email = u.email.toLowerCase();

    // Safety check for live ban
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
    const liveMe = allUsers.find(x => x.email.toLowerCase() === u.email);
    if (liveMe && liveMe.banned && !window.location.href.includes('banned.html')) {
        window.location.href = 'banned.html';
    }

    return u;
}

// --- Component Templates ---

const SIDEBAR_HTML = `
<div class="sidebar-overlay" onclick="toggleMobileSidebar()"></div>
<aside class="sidebar">
    <div class="user-profile-header" style="margin-top: 0px;" onclick="window.location.href='profile.html'">
        <div id="sidebarUserAvatar" class="user-avatar-global"></div>
        <div style="text-align: right;">
            <h3 id="sidebarUserName" style="font-weight: 700; color: var(--text-dark); font-size: 15px;">...</h3>
            <p id="sidebarUserRole" style="font-size: 11px; color: var(--m);">...</p>
        </div>
    </div>
    <nav id="dynamicNav"></nav>
</aside>`;

const HEADER_HTML = `
<header class="top-header" style="justify-content: space-between; padding: 0 40px; position: relative;">
    <!-- Right: Brand & Hamburger -->
    <div id="headerBrandWrap" style="display:flex; align-items:center; gap:10px;">
        <button class="icon-btn mobile-menu-btn" onclick="toggleMobileSidebar()" style="display: none; padding:4px;" title="القائمة الرئيسية">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>
        </button>
        <div id="headerBrand" class="brand" style="font-size: 22px; font-weight: 800; color: var(--primary-blue); cursor:pointer;" onclick="window.location.href='home.html';">OTASK SMART</div>
    </div>
    
    <!-- Center: Challenge Meta -->
    <div id="challengeMeta" style="display:none; align-items:center; gap:20px; border-right:1px solid #eee; padding-right:20px; margin: 0 auto 0 20px;"></div>

    <!-- Left: Icons & Actions -->
    <div id="headerActionsWrap" style="display:flex; align-items:center; gap:15px;">
        
        <!-- Search Action (Redirect to search page) -->
        <button class="icon-btn header-clean-icon" onclick="toggleSearch()" title="بحث">
            <img src="pic/Search.svg" style="width:24px; height:24px;">
        </button>

        <!-- Icons Row -->
        <div style="display:flex; align-items:center; gap:10px;">
            <div class="notification-container" style="position:relative;">
                <button class="icon-btn header-clean-icon" onclick="toggleMessages(event)" title="الرسائل">
                    <img src="pic/Messages.svg" style="width:24px; height:24px;">
                    <span class="notification-badge msg-badge" id="msgBadge" style="display: none;">0</span>
                </button>
                <div class="messages-dropdown" id="msgDropdown" style="left: 0; right: auto;">
                    <div class="notif-header"><span>الرسائل</span></div>
                    <div class="notif-list" id="msgList"></div>
                </div>
            </div>

            <div class="notification-container" style="position:relative;">
                <button class="icon-btn header-clean-icon" id="notifBtn" onclick="toggleNotifications(event)" title="الإشعارات">
                    <img src="pic/notifications.svg" style="width:24px; height:24px;">
                    <span class="notification-badge" id="notifBadge" style="display: none;">0</span>
                </button>
                <div class="notification-dropdown" id="notifDropdown" style="left:60px; right: auto; width: 350px;">
                    <div class="notif-header">
                        <span>الإشعارات</span>
                        <button onclick="clearAllNotifications()" style="background:none; border:none; color:var(--primary-blue); cursor:pointer;">الكل كمقروء</button>
                    </div>
                    <div class="notif-list" id="notifList"></div>
                </div>
            </div>
        </div>

    </div>
</header>
<style>
    .search-result-item {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 12px;
        border-radius: 12px;
        cursor: pointer;
        transition: 0.2s;
        border: 1px solid transparent;
    }
    .search-result-item:hover {
        background: #f0f7ff;
        border-color: #d0e7ff;
    }
</style>`;

// --- Global Click Handler ---
window.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-dots') && !e.target.closest('.engage-btn') && !e.target.closest('.share-menu') && !e.target.closest('.reactions-popup') && !e.target.closest('.c-like')) {
        document.querySelectorAll('.share-menu').forEach(m => m.style.display = 'none');
        document.querySelectorAll('.reactions-popup').forEach(m => m.style.display = 'none');
    }
    if (e.target.classList.contains('modal-overlay')) {
        e.target.style.display = 'none';
    }
});

// --- Dynamic Component Loader ---

function toggleMobileSidebar() {
    const sidebar = document.querySelector('.sidebar');
    const overlay = document.querySelector('.sidebar-overlay');
    if (sidebar) sidebar.classList.toggle('active');
    if (overlay) overlay.classList.toggle('active');
}

function loadComponents(activePage) {
    window.activePageGlobal = activePage;
    const hp = document.getElementById('header-placeholder');
    const sp = document.getElementById('sidebar-placeholder');
    if (hp) hp.innerHTML = HEADER_HTML;
    if (sp) sp.innerHTML = SIDEBAR_HTML;

    setTimeout(() => {
        initId();
        renderSidebar(activePage);
        renderNotifications();
        updatePageTitle(activePage);
        injectModals();
    }, 10);
}

function injectModals() {
    if (!document.getElementById('postModal')) {
        const modal = document.createElement('div');
        modal.id = 'postModal';
        modal.className = 'modal-overlay';
        modal.innerHTML = `
            <div class="modal-card" style="width: 500px; max-width:95%;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
                    <h3 style="margin:0;">إنشاء منشور</h3>
                    <button onclick="closePostModal()" style="background:none; border:none; font-size:24px; cursor:pointer;">&times;</button>
                </div>
                <div style="display:flex; gap:12px; align-items:center; margin-bottom:15px;">
                    <div id="modalUserAv" class="user-avatar-global" style="width:40px; height:40px;"></div>
                    <div>
                        <h4 id="modalUserName" style="margin:0; font-size:14px;">...</h4>
                        <select id="mAudience" class="p-audience" style="margin-top:2px; border:none; background:#f0f2f5; border-radius:8px; padding:2px 8px; font-size:11px;">
                            <option value="public">🌐 عام</option>
                            <option value="friends">👥 الأصدقاء</option>
                            <option value="me">🔒 أنا فقط</option>
                        </select>
                    </div>
                </div>
                <textarea id="mText" placeholder="بماذا تفكر اليوم؟" style="width:100%; border:none; font-size:18px; outline:none; resize:none; min-height:150px;"></textarea>
                <div id="mediaPreview" style="display:flex; gap:10px; margin-top:15px; overflow-x:auto;"></div>
                <div style="border:1px solid #ddd; border-radius:12px; padding:12px; display:flex; justify-content:space-between; align-items:center; margin-top:15px;">
                    <span style="font-weight:700; font-size:13px;">إضافة إلى منشورك</span>
                    <div style="display:flex; gap:10px;">
                        <button class="icon-btn" onclick="document.getElementById('postMediaInput').click()">🖼️</button>
                    </div>
                </div>
                <input type="file" id="postMediaInput" style="display:none;" accept="image/*,video/*" multiple onchange="handlePostMedia(this)">
                <button class="btn-glass" id="pubBtn" onclick="confirmPost()" style="width:100%; margin-top:20px; padding:12px; font-weight:800; font-size:15px;">نشر</button>
            </div>`;
        document.body.appendChild(modal);
    }

    // Photo Menu Modal
    if (!document.getElementById('photoMenuModal')) {
        const pm = document.createElement('div');
        pm.id = 'photoMenuModal';
        pm.className = 'modal-overlay';
        pm.innerHTML = `
            <div class="modal-card" style="width: 320px; text-align:center; padding:0;">
                <div style="padding:20px; border-bottom:1px solid #eee; cursor:pointer; font-weight:700;" onclick="triggerAvUpload()"> تحميل صورة من الجهاز</div>
                <div style="padding:20px; border-bottom:1px solid #eee; cursor:pointer; font-weight:700; color:#ef4444;" onclick="removeAvatar()"> إزالة الصورة الحالية</div>
                <div style="padding:15px; cursor:pointer; color:var(--m);" onclick="closePhotoMenu()">إلغاء</div>
                <input type="file" id="avInput" style="display:none;" accept="image/*" onchange="handleAvFile(this)">
            </div>`;
        document.body.appendChild(pm);
    }

    // Comments Modal
    if (!document.getElementById('commentsModal')) {
        const cm = document.createElement('div');
        cm.id = 'commentsModal';
        cm.className = 'modal-overlay';
        cm.style.alignItems = 'flex-end'; // Bottom sheet look
        cm.innerHTML = `
            <div class="comments-modal-content">
                
                <div class="comments-modal-body" id="modalCommentsList" style="padding:20px 25px;"></div>
                
                <div id="cMediaPreview" style="display:flex; gap:10px; padding:0 25px; margin-bottom:-30px; overflow-x:auto;"></div>

                <div class="comments-modal-footer" style="padding:10px 20px 25px 20px;">
                    <button class="icon-btn" onclick="document.getElementById('cMediaInput').click()">🖼️</button>
                    <div style="flex:1; display:flex; align-items:center; background:#f0f2f5; border-radius:25px; padding:0 15px;">
                        <input type="text" id="modalCommentInput" class="modal-comment-input" style="background:none; width:100%; border:none; padding:12px 0;" placeholder="اكتب تعليقاً باسمك...">
                        <span style="font-size:18px; cursor:pointer;" onclick="toggleEmojiPicker(event)">😊</span>
                    </div>
                    <button onclick="addModalComment()" style="background:none; border:none; color:var(--primary-blue); font-weight:800; font-size:15px; cursor:pointer; padding:0 5px;">نشر</button>
                </div>
                <input type="file" id="cMediaInput" style="display:none;" accept="image/*,video/*" multiple onchange="handleCommentMedia(this)">
            </div>`;
        document.body.appendChild(cm);
    }

    // Reactions List Modal
    if (!document.getElementById('reactsListModal')) {
        const rm = document.createElement('div');
        rm.id = 'reactsListModal';
        rm.className = 'modal-overlay';
        rm.innerHTML = `
            <div class="reactions-list-modal">
                <div class="comments-modal-header">
                    <h3 style="margin:0; font-size:16px;">التفاعلات</h3>
                    <button onclick="document.getElementById('reactsListModal').style.display='none'" style="background:none; border:none; font-size:24px; cursor:pointer;">&times;</button>
                </div>
                <div class="reactions-tabs" id="reactTabs"></div>
                <div id="reactUsersList" style="flex:1; overflow-y:auto; padding-top:10px;"></div>
            </div>`;
        document.body.appendChild(rm);
    }

    // Emoji Picker
    if (!document.getElementById('emojiPicker')) {
        const ep = document.createElement('div');
        ep.id = 'emojiPicker';
        ep.className = 'emoji-picker';
        ep.style.zIndex = '40000'; // Higher than comments modal
        const emojis = ['👍', '❤️', '😂', '😮', '😢', '😡', '🔥', '💪🏻', '👏', '🙌', '✨', '✅', '⭐', '🚀', '💯', '🙏', '🏆', '🎁', '📸', '🎥', '💡', '📍', '📅', '🔔'];
        ep.innerHTML = emojis.map(e => `<div class="emoji-item" onclick="addEmoji('${e}')">${e}</div>`).join('');
        document.body.appendChild(ep);
    }

    // Lightbox
    if (!document.getElementById('lightbox')) {
        const lb = document.createElement('div');
        lb.id = 'lightbox';
        lb.className = 'lightbox';
        lb.onclick = closeLightbox;
        lb.innerHTML = `<span class="lightbox-close">&times;</span><div class="lightbox-content" id="lbContent"></div>`;
        document.body.appendChild(lb);
    }

    // Profile Edit Modal
    if (!document.getElementById('profileModal')) {
        const pModal = document.createElement('div');
        pModal.id = 'profileModal';
        pModal.className = 'modal-overlay';
        pModal.innerHTML = `
            <div class="modal-card">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px;">
                    <h3 style="margin:0;">تعديل الملف والاعدادات</h3>
                    <button onclick="document.getElementById('profileModal').style.display='none'" style="background:none; border:none; font-size:24px; cursor:pointer;">&times;</button>
                </div>
                <div class="form-group">
                    <label>الاسم الكامل</label>
                    <input type="text" id="editName" placeholder="اسمك">
                </div>
                <div class="form-group">
                    <label>النبذة التعريفية</label>
                    <textarea id="editBio" placeholder="أخبرنا عنك..." style="min-height:80px;"></textarea>
                </div>
                <div class="form-group">
                    <label>التخصص / الدور</label>
                    <select id="editRole">
                        <option value="student">متدرب نشط</option>
                        <option value="teacher">أستاذ</option>
                        <option value="coach">مدرب معتمد</option>
                    </select>
                </div>
                <button class="btn-glass" onclick="saveProfile()" style="width:100%; margin-top:10px;">حفظ التغييرات</button>
            </div>`;
        document.body.appendChild(pModal);
    }
}

function openProfileModal() {
    injectModals();
    const user = norm();
    document.getElementById('editName').value = user.name || '';
    document.getElementById('editBio').value = user.bio || '';
    document.getElementById('editRole').value = user.role || 'student';
    document.getElementById('profileModal').style.display = 'flex';
}

function saveProfile() {
    const name = document.getElementById('editName').value.trim();
    const bio = document.getElementById('editBio').value.trim();
    const role = document.getElementById('editRole').value;

    if (!name) { alert('الاسم مطلوب'); return; }

    const user = norm();
    user.name = name;
    user.bio = bio;
    user.role = role;

    localStorage.setItem('smartCoachUser', JSON.stringify(user));

    // Update Global Users List
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
    const idx = allUsers.findIndex(u => u.email === user.email);
    if (idx > -1) {
        allUsers[idx].name = name;
        allUsers[idx].bio = bio;
        allUsers[idx].role = role;
        localStorage.setItem('smartCoachUsers', JSON.stringify(allUsers));
    }

    alert('تم تحديث الملف الشخصي بنجاح!');
    document.getElementById('profileModal').style.display = 'none';
    if (typeof renderProfileData === 'function') renderProfileData();
}

function openLightbox(src, type) {
    injectModals();
    const lb = document.getElementById('lightbox');
    const content = document.getElementById('lbContent');
    content.innerHTML = type === 'image'
        ? `<img src="${src}" style="max-width:100%; max-height:100%; border-radius:10px; box-shadow:0 0 50px rgba(0,0,0,0.5);">`
        : `<video src="${src}" controls autoplay style="max-width:100%; max-height:100%; border-radius:10px;"></video>`;
    lb.style.display = 'flex';
}
function closeLightbox() { document.getElementById('lightbox').style.display = 'none'; }

function toggleEmojiPicker(event) {
    const ep = document.getElementById('emojiPicker');
    if (!ep) return;
    const isVisible = (ep.style.display === 'grid');

    if (!isVisible && event) {
        const rect = event.currentTarget.getBoundingClientRect();
        ep.style.bottom = (window.innerHeight - rect.top + 10) + 'px';
        ep.style.left = rect.left + 'px';
        ep.style.display = 'grid';
    } else {
        ep.style.display = 'none';
    }
    if (event) event.stopPropagation();
}

function addEmoji(e) {
    const input = document.getElementById('modalCommentInput');
    const postInput = document.getElementById('mText');

    // Add to wherever the user was likely typing (default to comment input if modal is open)
    const target = (document.getElementById('commentsModal').style.display === 'flex') ? input : postInput;

    if (target) {
        target.value += e;
        target.focus();
    }
}

function openPostModal() {
    injectModals();
    const user = norm();
    const modal = document.getElementById('postModal');
    if (!modal) return;
    const av = document.getElementById('modalUserAv');
    const name = document.getElementById('modalUserName');
    setAvElement(av, user.name, user.avatar);
    name.innerText = user.name || 'مستخدم';
    document.getElementById('mediaPreview').innerHTML = '';
    window.postMediaData = [];
    modal.style.display = 'flex';
    document.getElementById('mText').focus();
}

function handlePostMedia(input) {
    const files = Array.from(input.files);
    const preview = document.getElementById('mediaPreview');
    files.forEach(file => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const type = file.type.startsWith('image') ? 'image' : 'video';
            window.postMediaData.push({ type, url: e.target.result });
            const item = document.createElement('div');
            item.style = 'position:relative; width:80px; height:80px; flex-shrink:0;';
            item.innerHTML = type === 'image'
                ? `<img src="${e.target.result}" style="width:100%; height:100%; object-fit:cover; border-radius:8px;">`
                : `<video src="${e.target.result}" style="width:100%; height:100%; object-fit:cover; border-radius:8px;"></video>`;
            preview.appendChild(item);
        };
        reader.readAsDataURL(file);
    });
}

function openPhotoMenu() {
    injectModals();
    document.getElementById('photoMenuModal').style.display = 'flex';
}
function closePhotoMenu() { document.getElementById('photoMenuModal').style.display = 'none'; }

function triggerAvUpload() { document.getElementById('avInput').click(); }

function handleAvFile(input) {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const url = e.target.result;
        updateUserAvatar(url);
    };
    reader.readAsDataURL(file);
}

function removeAvatar() {
    if (confirm('هل أنت متأكد من إزالة الصورة الشخصية؟')) {
        updateUserAvatar('');
    }
}

function updateUserAvatar(url) {
    const user = norm();
    user.avatar = url;
    localStorage.setItem('smartCoachUser', JSON.stringify(user));

    // Update in users list too
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
    const uIdx = allUsers.findIndex(u => u.email === user.email);
    if (uIdx > -1) {
        allUsers[uIdx].avatar = url;
        localStorage.setItem('smartCoachUsers', JSON.stringify(allUsers));
    }

    closePhotoMenu();
    initId(); // Refresh headers/sidebars
    if (typeof renderProfileData === 'function') renderProfileData();
    alert('تم تحديث الصورة الشخصية بنجاح!');
}

function closePostModal() { document.getElementById('postModal').style.display = 'none'; }

function confirmPost() {
    const text = document.getElementById('mText').value.trim();
    if (!text && (!window.postMediaData || window.postMediaData.length === 0)) return;
    const user = norm();
    const audience = document.getElementById('mAudience').value;
    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    posts.unshift({
        id: Date.now().toString(),
        authorName: user.name,
        authorEmail: user.email,
        authorAvatar: user.avatar,
        authorRole: user.role,
        content: text,
        media: window.postMediaData || [],
        audience: audience,
        timestamp: new Date().toISOString(),
        likes: [],
        reactions: {},
        comments: []
    });
    localStorage.setItem('all_posts', JSON.stringify(posts));
    document.getElementById('mText').value = '';
    window.postMediaData = [];
    closePostModal();
    if (typeof renderHomeFeed === 'function') renderHomeFeed();
}

// --- Unified Avatar Helper ---
function setAvElement(el, name, avatar) {
    if (!el) return;
    el.innerHTML = getAvatarContent(name, avatar);
    el.classList.add('user-avatar-global');
}

function getAvatarHTML(name, avatar, size = 40, email = '') {
    const style = `width:${size}px; height:${size}px; font-size:${size / 2.5}px; flex-shrink:0; cursor:pointer;`;
    const link = email ? `onclick="window.location.href='profile.html?email=${email}'"` : '';
    return `<div class="user-avatar-global" style="${style}" ${link}>${getAvatarContent(name, avatar)}</div>`;
}

const COACH_BADGE = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" style="vertical-align:middle; margin-right:4px;" viewBox="0 0 24 24">
    <path fill="#4DC4FF" d="M12 1.25C6.06294 1.25 1.25 6.06294 1.25 12C1.25 17.9371 6.06294 22.75 12 22.75C17.9371 22.75 22.75 17.9371 22.75 12C22.75 6.06294 17.9371 1.25 12 1.25Z"></path>
    <path fill="#ECEFF1" fill-rule="evenodd" d="M18.0303 7.96967C18.3232 8.26256 18.3232 8.73744 18.0303 9.03033L11.0303 16.0303C10.8897 16.171 10.6989 16.25 10.5 16.25C10.3011 16.25 10.1103 16.171 9.96967 16.0303L5.96967 12.0303C5.67678 11.7374 5.67678 11.2626 5.96967 10.9697C6.26256 10.6768 6.73744 10.6768 7.03033 10.9697L10.5 14.4393L16.9697 7.96967C17.2626 7.67678 17.7374 7.67678 18.0303 7.96967Z" clip-rule="evenodd"></path>
</svg>`;

function getCoachBadge(role, verified = false) {
    if (role === 'coach') {
        if (verified === true) {
            return `<span style="color:#4DC4FF; font-size:11px; margin-right:5px; vertical-align:middle; font-weight:700;">مدرب معتمد ${COACH_BADGE}</span>`;
        } else {
            return `<span style="color:var(--text-dark); font-size:11px; margin-right:5px; vertical-align:middle;">مدرب</span>`;
        }
    }
    return '';
}

function getAvatarContent(name, avatar) {
    if (avatar && avatar.length > 5) {
        return `<img src="${avatar}">`;
    }
    const color = 'linear-gradient(135deg, var(--primary-blue), var(--accent-purple))';
    return `<div class="initials-box" style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; background:${color}; color:white; font-weight:800;">${(name || '?').charAt(0).toUpperCase()}</div>`;
}

// --- Post Options Menu ---
function togglePostMenu(postId, event) {
    let menu = document.getElementById('globalPostMenu');
    if (!menu) {
        menu = document.createElement('div');
        menu.id = 'globalPostMenu';
        menu.className = 'social-popup-menu';
        document.body.appendChild(menu);
    }

    // Update content dynamically
    menu.innerHTML = `
        <div class="menu-item" onclick="deletePost('${postId}')"> <span>حذف المنشور</span></div>
        <div class="menu-item sub-menu-parent">
             <span>تغيير الجمهور ◀</span>
            <div class="sub-menu">
                <div class="menu-item" onclick="changeAudience('${postId}','public')"> عام</div>
                <div class="menu-item" onclick="changeAudience('${postId}','friends')"> الأصدقاء</div>
                <div class="menu-item" onclick="changeAudience('${postId}','private')"> أنا فقط</div>
            </div>
        </div>
        <div class="menu-item" onclick="handleReportPost('${postId}')" style="color:var(--danger);"> <span>⚠️ إبلاغ عن محتوى</span></div>
        <div class="menu-item" onclick="alert('Disabled')"> <span>تعطيل التعليقات</span></div>
    `;

    const isVisible = (menu.style.display === 'flex' && menu.dataset.activeId === postId);
    document.querySelectorAll('.social-popup-menu').forEach(m => m.style.display = 'none');

    if (!isVisible) {
        const rect = event.currentTarget.getBoundingClientRect();
        menu.style.top = (rect.bottom + 5) + 'px';
        menu.style.left = rect.left + 'px';
        menu.style.display = 'flex';
        menu.dataset.activeId = postId;
    } else {
        menu.dataset.activeId = '';
    }

    event.stopPropagation();
}

// Close menus on click outside
document.addEventListener('click', () => {
    document.querySelectorAll('.social-popup-menu').forEach(m => m.style.display = 'none');
    const ep = document.getElementById('emojiPicker');
    if (ep) ep.style.display = 'none';
});

function toggleSub(el, show) {
    const sub = el.querySelector('.sub-menu');
    if (sub) sub.style.display = show ? 'flex' : 'none';
}

function changeAudience(postId, aud) {
    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const post = posts.find(p => p.id === postId);
    if (post) {
        post.audience = aud;
        localStorage.setItem('all_posts', JSON.stringify(posts));
        if (typeof renderHomeFeed === 'function') renderHomeFeed();
    }
    document.querySelectorAll('.post-options-menu').forEach(m => m.style.display = 'none'); // Close menu after selection
}

// --- Reactions Engine ---
let longPressTimer;
let isReactionPopupOpen = false;
function onLikeMouseDown(postId, el, isComment = false, commentId = '') {
    longPressTimer = setTimeout(() => {
        showReactionsPopup(postId, el, isComment, commentId);
        isReactionPopupOpen = true;
    }, 400);
}
function onLikeMouseUp() {
    clearTimeout(longPressTimer);
}

let reactionSource = 'post'; // post or comment
let targetCommentId = '';

function showReactionsPopup(postId, el, isComment = false, commentId = '') {
    // Prevent duplicates: close all others first
    document.querySelectorAll('.reactions-popup').forEach(p => p.style.display = 'none');

    reactionSource = isComment ? 'comment' : 'post';
    targetCommentId = commentId;
    const popupId = `reactions-${isComment ? commentId : postId}`;
    let popup = document.getElementById(popupId);
    if (!popup) {
        popup = document.createElement('div');
        popup.id = popupId;
        popup.className = 'reactions-popup';
        popup.style.zIndex = '30000'; // Higher than modal
        popup.innerHTML = `
            <span onclick="setReaction('${postId}', 'like')">👍</span>
            <span onclick="setReaction('${postId}', 'love')">❤️</span>
            <span onclick="setReaction('${postId}', 'haha')">😂</span>
            <span onclick="setReaction('${postId}', 'sad')">😢</span>
            <span onclick="setReaction('${postId}', 'power')">💪🏻</span>
        `;
        document.body.appendChild(popup);
    }
    const rect = el.getBoundingClientRect();
    popup.style.top = (rect.top - 50 + window.scrollY) + 'px';
    popup.style.left = rect.left + 'px';
    popup.style.display = 'flex';
}

function setReaction(postId, type) {
    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
    let target = posts.find(p => p.id === postId);
    let isPlan = false;

    if (!target) {
        target = plans.find(p => p.id == postId);
        isPlan = true;
    }
    if (!target) return;

    const me = norm();

    if (reactionSource === 'comment') {
        const p_or_p = isPlan ? plans.find(p => p.id == postId) : posts.find(p => p.id === postId);
        let commentTarget = null;
        if (p_or_p.comments) {
            p_or_p.comments.forEach(c => {
                if (c.id === targetCommentId) commentTarget = c;
                if (c.replies) {
                    const rep = c.replies.find(r => r.id === targetCommentId);
                    if (rep) commentTarget = rep;
                }
            });
        }

        if (commentTarget) {
            if (!commentTarget.reactions) commentTarget.reactions = {};
            if (commentTarget.reactions[me.email] === type) delete commentTarget.reactions[me.email];
            else commentTarget.reactions[me.email] = type;
        }
    } else {
        if (!target.reactions) target.reactions = {};
        if (target.reactions[me.email] === type) delete target.reactions[me.email];
        else target.reactions[me.email] = type;
    }

    if (isPlan) localStorage.setItem('smartCoachPlans', JSON.stringify(plans));
    else localStorage.setItem('all_posts', JSON.stringify(posts));

    if (typeof renderHomeFeed === 'function') renderHomeFeed();
    if (typeof renderProfileData === 'function') renderProfileData();
    if (reactionSource === 'comment') renderComments(postId);

    document.querySelectorAll('.reactions-popup').forEach(p => p.style.display = 'none');
    isReactionPopupOpen = false;
}

// --- Join Plan Logic ---
function handleJoinPlan(authorEmail, planId) {
    const user = norm();
    if (!user.email) { alert('يرجى تسجيل الدخول أولاً'); return; }
    if (user.email === authorEmail) { alert('هذه خطتك الخاصة!'); return; }

    const rels = JSON.parse(localStorage.getItem(`smartCoachRelations_${user.email}`)) || { following: [], joined: null };

    // Auto-Join if not already joined
    if (rels.joined !== authorEmail) {
        if (typeof toggleJoin === 'function') {
            toggleJoin({ email: authorEmail });
            // Re-fetch relations after join
            rels.joined = authorEmail;
        } else {
            alert('يرجى الانتقال لصفحة المدرب والاشتراك كعضو أولاً.');
            return;
        }
    }

    // Register in Competition Arena
    if (typeof registerInCompetition === 'function') {
        registerInCompetition(authorEmail, user);
    }

    // Mark this plan as active for the user
    rels.activePlan = planId;
    localStorage.setItem(`smartCoachRelations_${user.email}`, JSON.stringify(rels));

    alert('🚀 تم تسجيلك بنجاح في المسابقة وبناء جدولك اليومي! اضغط موافق للذهاب لجدولك.');
    window.location.href = 'daily.html';
}

function registerInCompetition(authorEmail, user) {
    const racersKey = `smartCoachActiveRacers_${authorEmail}`;
    let racers = JSON.parse(localStorage.getItem(racersKey)) || [];

    if (!racers.find(r => r.email === user.email)) {
        racers.push({
            name: user.name,
            email: user.email,
            points: 0,
            squares: 0,
            days: 1,
            avatar: user.avatar,
            status: 'active'
        });
        localStorage.setItem(racersKey, JSON.stringify(racers));
    }
}
function initId() {
    const user = norm();
    const nameEl = document.getElementById('sidebarUserName');
    const avEl = document.getElementById('sidebarUserAvatar');
    const roleEl = document.getElementById('sidebarUserRole');

    if (nameEl) nameEl.innerText = user.name || 'مستخدم';
    setAvElement(avEl, user.name, user.avatar);

    if (roleEl) {
        if (user.role === 'coach') {
            if (user.verified) {
                roleEl.innerHTML = `
                    <div style="color:#4DC4FF; display:inline-flex; align-items:center; gap:5px; font-weight:700;">
                        مدرب معتمد
                        ${COACH_BADGE}
                    </div>`;
            } else {
                roleEl.innerHTML = `<span style="color:var(--text-dark);">مدرب</span>`;
            }
        }
        else if (user.role === 'teacher') {
            roleEl.innerHTML = `
            <span style="color:#4DC4FF; display:inline-flex; align-items:center; gap:5px;">
                أستاذ مختص
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                  <path fill="#4DC4FF" d="M12 1.25C6.06294 1.25 1.25 6.06294 1.25 12C1.25 17.9371 6.06294 22.75 12 22.75C17.9371 22.75 22.75 17.9371 22.75 12C22.75 6.06294 17.9371 1.25 12 1.25Z"></path>
                  <path fill="#4DC4FF" d="M18.0303 7.96967L11.0303 16.0303L5.96967 12.0303Z"></path>
                </svg>
            </span>`;
        }
        else {
            roleEl.innerHTML = '';
        }
    }

    // ✅ الآن داخل الدالة (مكانه الصحيح)
    const compAv = document.getElementById('compAvatar');
    if (compAv) setAvElement(compAv, user.name, user.avatar);
}
let activePostForComments = '';
window.activeReplyCommentId = null; // Global to track which comment is being replied to

function toggleComments(postId) {
    injectModals();
    activePostForComments = postId;
    const user = norm();
    const modal = document.getElementById('commentsModal');
    // Ensure modal appears even if it was previously open or hidden
    modal.style.display = 'flex';
    document.getElementById('modalCommentInput').value = '';
    document.getElementById('cMediaPreview').innerHTML = '';
    window.commentMediaData = [];
    window.activeReplyCommentId = null;
    window.expandedComments = new Set(); // Reset expansion state
    document.getElementById('modalCommentInput').placeholder = 'اكتب تعليقاً باسمك...';
    renderComments(postId);
    document.getElementById('modalCommentInput').onkeypress = (e) => { if (e.key === 'Enter') addModalComment(); };
}

function closeCommentsModal() {
    document.getElementById('commentsModal').style.display = 'none';
}

function setReplyTarget(commentId, author) {
    window.activeReplyCommentId = commentId;
    const input = document.getElementById('modalCommentInput');
    input.placeholder = `الرد على ${author}...`;
    input.focus();
}

function handleCommentMedia(input) {
    const files = Array.from(input.files);
    const preview = document.getElementById('cMediaPreview');
    files.forEach(file => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const type = file.type.startsWith('image') ? 'image' : 'video';
            if (!window.commentMediaData) window.commentMediaData = [];
            window.commentMediaData.push({ type, url: e.target.result });
            const item = document.createElement('div');
            item.style = 'position:relative; width:80px; height:80px; flex-shrink:0;';
            item.innerHTML = type === 'image'
                ? `<img src="${e.target.result}" style="width:100%; height:100%; object-fit:cover; border-radius:8px;">`
                : `<video src="${e.target.result}" style="width:100%; height:100%; object-fit:cover; border-radius:8px;"></video>`;
            preview.appendChild(item);
        };
        reader.readAsDataURL(file);
    });
}

function addModalComment() {
    const input = document.getElementById('modalCommentInput');
    const text = input.value.trim();
    if (!text && (!window.commentMediaData || window.commentMediaData.length === 0)) return;
    const user = norm();

    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];

    let targetParent = posts.find(p => p.id === activePostForComments);
    let isPlan = false;

    if (!targetParent) {
        targetParent = plans.find(p => p.id == activePostForComments);
        isPlan = true;
    }

    if (targetParent) {
        if (!targetParent.comments) targetParent.comments = [];

        const newComment = {
            id: Date.now().toString(),
            text: text,
            author: user.name || 'مستخدم',
            avatar: user.avatar,
            email: user.email,
            media: window.commentMediaData || [],
            timestamp: new Date(),
            replies: [],
            reactions: {}
        };

        if (window.activeReplyCommentId) {
            const parent = targetParent.comments.find(c => c.id === window.activeReplyCommentId);
            if (parent) {
                if (!parent.replies) parent.replies = [];
                parent.replies.push(newComment);
            }
            window.activeReplyCommentId = null;
        } else {
            targetParent.comments.push(newComment);
        }

        if (isPlan) localStorage.setItem('smartCoachPlans', JSON.stringify(plans));
        else localStorage.setItem('all_posts', JSON.stringify(posts));

        input.value = '';
        window.commentMediaData = [];
        document.getElementById('cMediaPreview').innerHTML = '';
        document.getElementById('modalCommentInput').placeholder = 'اكتب تعليقاً باسمك...';
        renderComments(activePostForComments);
        if (typeof renderHomeFeed === 'function') renderHomeFeed();
    }
}

function addComment(postId) {
    // Legacy support or quick add from elsewhere
    activePostForComments = postId;
    addModalComment();
}

function toggleReplies(commentId) {
    if (!window.expandedComments) window.expandedComments = new Set();
    if (window.expandedComments.has(commentId)) {
        window.expandedComments.delete(commentId);
    } else {
        window.expandedComments.add(commentId);
    }
    renderComments(activePostForComments);
}

function renderComments(postId) {
    const container = document.getElementById('modalCommentsList');
    if (!container) return;
    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
    let post = posts.find(p => p.id === postId);
    if (!post) post = plans.find(p => p.id == postId);
    if (!post) return;

    if (!post.comments || post.comments.length === 0) {
        container.innerHTML = `<div style="text-align:center; padding:50px 0; color:#65676b;">
            <div style="font-size:40px; margin-bottom:10px;">💬</div>
            <p style="font-weight:700;">لا يوجد تعليقات بعد</p>
            <p style="font-size:13px;">كن أول من يعلق على هذا المنشور</p>
        </div>`;
        return;
    }

    const me = norm();
    const reactIcons = { like: '👍', love: '❤️', haha: '😂', sad: '😢', power: '💪🏻' };

    const renderItem = (innerC, isReply = false) => {
        const reacts = innerC.reactions || {};
        const myReact = reacts[me.email];
        const reactCount = Object.keys(reacts).length;
        const uniqReacts = [...new Set(Object.values(reacts))]; // Get unique reaction types
        const comboHTML = uniqReacts.map(r => `<span class="reaction-tag">${reactIcons[r]}</span>`).join('');

        const summaryHTML = reactCount > 0 ? `
                <div style="display:flex; align-items:center; gap:8px; cursor:pointer;" onclick="showReactionsList('${postId}', '${innerC.id}')">
                    <div style="display:flex; flex-direction:row-reverse; align-items:center;">${comboHTML}</div>
                    <span style="color:var(--m); font-size:13px; font-weight:700;">${reactCount}</span>
                </div>` : '';

        const mediaHTML = innerC.media && innerC.media.length > 0 ? `
                <div style="display:flex; gap:5px; margin-top:8px; overflow-x:auto;">
                    ${innerC.media.map(m => m.type === 'image'
            ? `<img src="${m.url}" style="height:120px; border-radius:10px; cursor:zoom-in;" onclick="openLightbox('${m.url}', 'image')">`
            : `<video src="${m.url}" style="height:120px; border-radius:10px; cursor:zoom-in;" onclick="openLightbox('${m.url}', 'video')"></video>`).join('')}
                </div>
            ` : '';

        return `
                <div class="${isReply ? 'comment-item reply-item' : 'comment-item'}" style="${isReply ? 'margin-right:45px;' : ''}">
                    ${getAvatarHTML(innerC.author, innerC.avatar, isReply ? 28 : 35, innerC.email)}
                    <div style="flex:1;">
                        <div class="comment-bubble">
                            <h5 style="margin:0 0 3px 0; font-size:12px; font-weight:800; color:var(--text-dark); cursor:pointer;" onclick="window.location.href='profile.html?email=${innerC.email}'">${innerC.author || 'مستخدم'}</h5>
                            <p style="margin:0; font-size:13px; line-height:1.4;">${innerC.text}</p>
                            ${mediaHTML}
                        </div>
                        <div style="display:flex; gap:18px; margin-top:4px; padding:0 12px; font-size:11px; font-weight:700; color:#65676b; position:relative;">
                            <span class="c-like" style="cursor:pointer; color:${myReact ? 'var(--primary-blue)' : 'inherit'}" 
                                  onmousedown="onLikeMouseDown('${postId}', this, true, '${innerC.id}')"
                                  onmouseup="onLikeMouseUp()"
                                  onclick="handleCommentLike('${postId}', '${innerC.id}')">
                                  ${myReact ? 'أعجبني' : 'إعجاب'}
                            </span>
                            <span style="cursor:pointer;" onclick="setReplyTarget('${innerC.id}', '${innerC.author}')">رد</span>
                            <div style="position:absolute; bottom:20px; left:-10px;">${summaryHTML}</div>
                        </div>
                        ${!isReply && innerC.replies && innerC.replies.length > 0 ? (
                window.expandedComments && window.expandedComments.has(innerC.id) ?
                    innerC.replies.map(r => renderItem(r, true)).join('') :
                    `<div class="view-replies-btn" onclick="toggleReplies('${innerC.id}')">
                                <span style="font-size:16px;">⤵</span> عرض ${innerC.replies.length} من الردود...
                             </div>`
            ) : ''}
                    </div>
                </div>
            `;
    };

    container.innerHTML = post.comments.map(c => renderItem(c)).join('');
}

function handleCommentLike(postId, commentId) {
    if (isReactionPopupOpen) return;
    reactionSource = 'comment';
    targetCommentId = commentId;
    setReaction(postId, 'like');
}

function onLikeMouseDown(postId, el, isComment = false, commentId = '') {
    longPressTimer = setTimeout(() => {
        showReactionsPopup(postId, el, isComment, commentId);
        isReactionPopupOpen = true;
    }, 400);
}

function renderSidebar(activePage = '') {
    const nav = document.getElementById('dynamicNav');
    if (!nav) return;
    const user = norm();
    const badgeCount = getDailyBadgeCount();
    const badgeHTML = badgeCount > 0 ? `<span class="nav-badge" style="background:#ef4444; color:white; border-radius:50%; width:18px; height:18px; display:inline-flex; align-items:center; justify-content:center; font-size:10px; margin-right:8px;">${badgeCount}</span>` : '';

    let h = `<a href="home.html" class="nav-item ${activePage === 'home' ? 'active' : ''}">الصفحة الرئيسية</a>
             <a href="friends.html" class="nav-item ${activePage === 'friends' ? 'active' : ''}">الأصدقاء</a>`;

    // Admin tools (Members & Planning) - Coach only
    if (user.role === 'coach') {
        h += `<a href="trainees.html" class="nav-item ${activePage === 'members' ? 'active' : ''}">الأعضاء</a>
                  <a href="planning.html" class="nav-item ${activePage === 'plans' ? 'active' : ''}">إدارة التخطيط</a>`;
    }

    h += `<a href="Race.html" class="nav-item ${activePage === 'race' ? 'active' : ''}">ساحة المنافسة</a>
          <a href="daily.html" class="nav-item ${activePage === 'daily' ? 'active' : ''}">الجدول اليومي ${badgeHTML}</a>
          <a href="explore.html" class="nav-item ${activePage === 'explore' ? 'active' : ''}">دليل الكوادر التدريبية </a>
          <a href="#" class="nav-item logout" onclick="logout()" style="margin-top:20px;">تسجيل الخروج</a>`;
    nav.innerHTML = h;
}

function getDailyBadgeCount() {
    const me = norm();
    const rels = JSON.parse(localStorage.getItem(`smartCoachRelations_${me.email}`)) || {};
    if (!rels.activePlan) return 0;

    const plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
    const plan = plans.find(p => p.id == rels.activePlan);
    if (!plan || !plan.questions) return 0;

    const progressKey = `smartCoachProgress_${me.email}_${plan.id}`;
    const progressData = JSON.parse(localStorage.getItem(progressKey)) || { answers: {} };
    const today = new Date().toISOString().split('T')[0];
    const todayAnswers = progressData.answers[today] || {};

    const answeredCount = Object.keys(todayAnswers).length;
    const pendingCount = plan.questions.length - answeredCount;

    return Math.max(0, pendingCount);
}

function updateDailyBadge() {
    renderSidebar(window.activePageGlobal || '');
}

function handleLike(postId) {
    if (isReactionPopupOpen) return;
    setReaction(postId, 'like');
}

function deletePost(postId) {
    if (!confirm('حذف هذا المنشور؟')) return;
    let posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    posts = posts.filter(p => p.id !== postId);
    localStorage.setItem('all_posts', JSON.stringify(posts));
    if (typeof renderHomeFeed === 'function') renderHomeFeed();
}

function toggleShareMenu(postId) {
    const menuId = `share-menu-${postId}`;
    let menu = document.getElementById(menuId);
    if (!menu) {
        const bar = document.querySelector(`#post-${postId} .engagement-bar`);
        menu = document.createElement('div');
        menu.id = menuId;
        menu.className = 'share-menu glass-menu';
        menu.innerHTML = `
            <div class="share-menu-item" onclick="copyPostLink('${postId}')">🔗 نسخ الرابط</div>
            <div class="share-menu-item" onclick="handleInternalShare('${postId}')">📤 مشاركة في صفحتي</div>
        `;
        bar.style.position = 'relative';
        bar.appendChild(menu);
    }
    const isVisible = (menu.style.display === 'flex');
    document.querySelectorAll('.share-menu').forEach(m => m.style.display = 'none');
    menu.style.display = isVisible ? 'none' : 'flex';
}

function handleInternalShare(postId) {
    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
    const user = norm();

    let post = posts.find(p => p.id === postId);
    let isPlan = false;
    if (!post) {
        post = plans.find(p => p.id == postId);
        isPlan = true;
    }
    if (!post) return;

    // Track shares on the original post
    if (!post.shares) post.shares = [];
    if (!post.shares.includes(user.email)) post.shares.push(user.email);

    // Create the shared copy
    const sharedPost = {
        ...post,
        id: Date.now().toString(),
        authorName: user.name,
        authorEmail: user.email,
        authorAvatar: user.avatar,
        isShared: true,
        originalAuthor: post.authorName,
        originalAvatar: post.authorAvatar,
        reactions: {},
        comments: [],
        shares: []
    };

    posts.unshift(sharedPost);

    if (isPlan) localStorage.setItem('smartCoachPlans', JSON.stringify(plans));
    localStorage.setItem('all_posts', JSON.stringify(posts));

    alert('تمت المشاركة بنجاح!');
    if (typeof renderHomeFeed === 'function') renderHomeFeed();
}

async function logout() {
    try {
        if (window.OtaskSync && window.OtaskSync.hasFirebaseConfig()) {
            await window.OtaskSync.signOut();
        }
    } catch (err) {
        console.error('Firebase sign-out failed:', err);
    }
    localStorage.removeItem('smartCoachUser');
    window.location.href = 'login.html';
}

function toggleSearch() {
    window.location.href = 'search.html';
}


function updatePageTitle(activePage) {
    const titleEl = document.getElementById('pageTitle');
    if (titleEl) {
        const titles = {
            'home': 'الرئيسية 🏠',
            'profile': 'الملف الشخصي 👤',
            'settings': 'الإعدادات ⚙️',
            'explore': 'استكشاف المدربين 🔍',
            'plans': 'إدارة الخطط 🏆',
            'friends': 'الأصدقاء 👥',
            'daily': 'الجدول اليومي 📅'
        };

        if (activePage === 'race') {
            const savedTitle = localStorage.getItem('smartCoachRaceTitle') || 'تحدي اللياقة المباشر 🔥';
            titleEl.innerText = savedTitle;
        } else {
            titleEl.innerText = titles[activePage] || 'Smart Coach';
        }
    }
}
function toggleNotifications(event) {
    const nd = document.getElementById('notifDropdown');
    const md = document.getElementById('msgDropdown');
    if (!nd) return;
    if (md) md.style.display = 'none';
    const isVisible = (nd.style.display === 'flex');
    nd.style.display = isVisible ? 'none' : 'flex';
}

function getPosts() { return JSON.parse(localStorage.getItem('all_posts')) || []; }

// --- Notification System ---
function sendNotification(receiverEmail, type, data) {
    receiverEmail = receiverEmail.toLowerCase();
    const me = norm();
    if (receiverEmail === me.email.toLowerCase()) return;

    const key = `smartCoachNotifications_${receiverEmail}`;
    const notifs = JSON.parse(localStorage.getItem(key)) || [];

    notifs.unshift({
        id: Date.now(),
        type: type, // 'like', 'comment', 'friend_request', 'message'
        from: me.name,
        fromEmail: me.email,
        data: data,
        time: new Date().toISOString(),
        read: false
    });

    localStorage.setItem(key, JSON.stringify(notifs));
}

function updateNotifBadgeLocal(email) {
    // In a real app, this would be via websocket. 
    // Here we just update if it's the current user (for self-testing or refreshes)
}

function renderNotifications() {
    const me = norm();
    if (!me.email) return;
    const key = `smartCoachNotifications_${me.email.toLowerCase()}`;
    const notifs = JSON.parse(localStorage.getItem(key)) || [];
    const list = document.getElementById('notifList');
    const badge = document.getElementById('notifBadge');

    if (!list) return;

    const unreadCount = notifs.filter(n => !n.read).length;
    if (badge) {
        badge.innerText = unreadCount;
        badge.style.display = unreadCount > 0 ? 'flex' : 'none';
    }

    if (notifs.length === 0) {
        list.innerHTML = '<div style="padding:20px; text-align:center; color:#65676b;">لا توجد إشعارات</div>';
        return;
    }

    list.innerHTML = notifs.map(n => {
        let msg = '';
        let isFriendReq = n.type === 'friend_request';
        if (n.type === 'like') msg = `أعجب بـ ${n.data.postType === 'plan' ? 'خطتك' : 'منشورك'}`;
        if (n.type === 'comment') msg = `علق على ${n.data.postType === 'plan' ? 'خطتك' : 'منشورك'}`;
        if (n.type === 'friend_request') msg = `أرسل لك طلب صداقة`;
        if (n.type === 'message') msg = `أرسل لك رسالة خاصة`;
        if (n.type === 'friend_accepted') msg = `وافق على طلب الصداقة، أنتما أصدقاء الآن ✨`;

        return `
            <div class="notif-item ${n.read ? '' : 'unread'}" onclick="handleNotifClick('${n.id}', ${isFriendReq})">
                <div class="user-avatar-global" style="width:35px; height:35px;">${getAvatarContent(n.from, '')}</div>
                <div style="flex:1;">
                    <div style="font-size:12px; color:var(--text-dark);"><strong>${n.from}</strong> ${msg}</div>
                    <small style="color:var(--m); font-size:10px;">${new Date(n.time).toLocaleTimeString('ar-EG')}</small>
                    ${isFriendReq && !n.data.handled ? `
                        <div class="notif-actions">
                            <button class="btn-notif-action accept" onclick="acceptFriendRequest('${n.id}', event)">قبول</button>
                            <button class="btn-notif-action reject" onclick="rejectFriendRequest('${n.id}', event)">رفض</button>
                        </div>
                    ` : (isFriendReq && n.data.handled ? `<div style="font-size:10px; color:var(--success); margin-top:5px;">تمت العملية</div>` : '')}
                </div>
            </div>
        `;
    }).join('');
}

function handleNotifClick(id, isStatic) {
    if (!isStatic) markNotifRead(id);
}

function markNotifRead(id) {
    const me = norm();
    const key = `smartCoachNotifications_${me.email.toLowerCase()}`;
    const notifs = JSON.parse(localStorage.getItem(key)) || [];
    const n = notifs.find(x => x.id == id);
    if (n) n.read = true;
    localStorage.setItem(key, JSON.stringify(notifs));
    renderNotifications();
}

function clearAllNotifications() {
    const me = norm();
    const key = `smartCoachNotifications_${me.email.toLowerCase()}`;
    const notifs = JSON.parse(localStorage.getItem(key)) || [];
    notifs.forEach(n => n.read = true);
    localStorage.setItem(key, JSON.stringify(notifs));
    renderNotifications();
}

function acceptFriendRequest(id, event) {
    if (event) event.stopPropagation();
    const me = norm();
    const key = `smartCoachNotifications_${me.email.toLowerCase()}`;
    const notifs = JSON.parse(localStorage.getItem(key)) || [];
    const n = notifs.find(x => x.id == id);
    if (!n) return;

    const senderEmail = n.fromEmail.toLowerCase();

    // 1. Add to my friends
    const myFriendsKey = `smartCoachFriends_${me.email.toLowerCase()}`;
    let myFriends = JSON.parse(localStorage.getItem(myFriendsKey)) || [];
    if (!myFriends.includes(senderEmail)) myFriends.push(senderEmail);
    localStorage.setItem(myFriendsKey, JSON.stringify(myFriends));

    // 2. Add to sender's friends
    const targetFriendsKey = `smartCoachFriends_${senderEmail}`;
    let targetFriends = JSON.parse(localStorage.getItem(targetFriendsKey)) || [];
    if (!targetFriends.includes(me.email)) targetFriends.push(me.email);
    localStorage.setItem(targetFriendsKey, JSON.stringify(targetFriends));

    // 3. Mark handled
    n.data.handled = true;
    n.read = true;
    localStorage.setItem(key, JSON.stringify(notifs));
    renderNotifications();

    // 4. Notify sender
    sendNotification(senderEmail, 'friend_accepted', { acceptedBy: me.name });

    if (typeof renderFriendsLists === 'function') renderFriendsLists();
    alert(`أصبحت أنت و ${n.from} أصدقاء الآن!`);
}

function rejectFriendRequest(id, event) {
    if (event) event.stopPropagation();
    const me = norm();
    const key = `smartCoachNotifications_${me.email.toLowerCase()}`;
    const notifs = JSON.parse(localStorage.getItem(key)) || [];
    const n = notifs.find(x => x.id == id);
    if (n) {
        n.data.handled = true;
        n.read = true;
    }
    localStorage.setItem(key, JSON.stringify(notifs));
    renderNotifications();
}

// --- Messaging System ---
let activeChatEmail = '';

function toggleMessages(event) {
    if (event) event.stopPropagation();
    const nd = document.getElementById('notifDropdown');
    const md = document.getElementById('msgDropdown');
    if (!md) return;
    if (nd) nd.style.display = 'none';
    const isVisible = (md.style.display === 'flex');
    md.style.display = isVisible ? 'none' : 'flex';
    if (md.style.display === 'flex') renderMessagesDropdown();
}

function renderMessagesDropdown() {
    const me = norm();
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
    const list = document.getElementById('msgList');
    const badge = document.getElementById('msgBadge');

    // Find all chats involving me
    let totalUnread = 0;
    const chatUsers = allUsers.filter(u => u.email.toLowerCase() !== me.email.toLowerCase()).map(u => {
        const emails = [me.email.toLowerCase(), u.email.toLowerCase()].sort();
        const key = `smartCoachMessages_${emails.join('_')}`;
        const msgs = JSON.parse(localStorage.getItem(key)) || [];
        const lastMsg = msgs[msgs.length - 1];

        // Count unread (simulated by checking if last msg is from them and not yet seen by me)
        // For simplicity, we'll mark a chat as 'read' when opened
        const hasNew = lastMsg && lastMsg.from === u.email.toLowerCase(); // Check unread flag would be better
        if (hasNew) totalUnread++;

        return { user: u, last: lastMsg };
    }).filter(c => c.last); // Only show users we have a history with

    if (badge) {
        badge.innerText = totalUnread;
        badge.style.display = totalUnread > 0 ? 'flex' : 'none';
    }

    if (!list) return;

    if (chatUsers.length === 0) {
        list.innerHTML = '<div style="padding:20px; text-align:center; color:#65676b;">لا توجد محادثات</div>';
        return;
    }

    list.innerHTML = chatUsers.map(c => `
        <div class="msg-item" onclick="openChatWindow('${c.user.email}')">
            <div class="user-avatar-global" style="width:40px; height:40px;">${getAvatarContent(c.user.name, c.user.avatar)}</div>
            <div style="flex:1; overflow:hidden;">
                <div style="font-size:13px; font-weight:700; color:var(--text-dark);">${c.user.name}</div>
                <div style="font-size:11px; color:var(--m); white-space:nowrap; text-overflow:ellipsis;">${c.last ? c.last.text : 'بدأ المحادثة...'}</div>
            </div>
        </div>
    `).join('');
}

function openChatWindow(email = '') {
    email = email.toLowerCase();
    document.querySelectorAll('.messages-dropdown').forEach(d => d.style.display = 'none');

    let chat = document.getElementById('globalChat');
    if (!chat) {
        chat = document.createElement('div');
        chat.id = 'globalChat';
        chat.className = 'chat-window';
        document.body.appendChild(chat);
    }

    if (!email) {
        chat.style.display = (chat.style.display === 'flex' ? 'none' : 'flex');
        return;
    }

    activeChatEmail = email;
    const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
    const recipient = allUsers.find(u => u.email.toLowerCase() === email) || { name: 'مستخدم' };

    chat.innerHTML = `
        <div class="chat-header">
            <span>محادثة مع ${recipient.name}</span>
            <span style="cursor:pointer;" onclick="closeChatWindow()">&times;</span>
        </div>
        <div class="chat-body" id="chatBody"></div>
        <div class="chat-footer">
            <input type="text" id="chatInput" class="chat-input" placeholder="اكتب..." onkeypress="if(event.key==='Enter') sendMessageTo()">
            <button onclick="sendMessageTo()" style="background:none; border:none; color:var(--primary-blue); font-weight:800; cursor:pointer;">إرسال</button>
        </div>
    `;
    chat.style.display = 'flex';
    loadChatMessages();
}

function closeChatWindow() {
    document.getElementById('globalChat').style.display = 'none';
}

function sendMessageTo() {
    const input = document.getElementById('chatInput');
    const text = input.value.trim();
    if (!text) return;

    const me = norm();
    const emails = [me.email.toLowerCase(), activeChatEmail.toLowerCase()].sort();
    const key = `smartCoachMessages_${emails.join('_')}`;
    const msgs = JSON.parse(localStorage.getItem(key)) || [];

    msgs.push({
        from: me.email.toLowerCase(),
        text: text,
        time: new Date().toISOString()
    });

    localStorage.setItem(key, JSON.stringify(msgs));
    input.value = '';
    loadChatMessages();
    sendNotification(activeChatEmail, 'message', { text: text.substring(0, 20) });
}

function loadChatMessages() {
    const me = norm();
    const emails = [me.email.toLowerCase(), activeChatEmail.toLowerCase()].sort();
    const key = `smartCoachMessages_${emails.join('_')}`;
    const msgs = JSON.parse(localStorage.getItem(key)) || [];
    const body = document.getElementById('chatBody');
    if (!body) return;

    body.innerHTML = msgs.map(m => `
        <div class="chat-msg ${m.from === me.email.toLowerCase() ? 'me' : 'them'}">
            ${m.text}
            ${m.from !== me.email.toLowerCase() ? `<div style="font-size:9px; cursor:pointer; opacity:0.4; text-decoration:underline;" onclick="reportMessage('${m.text}', '${m.from}')">إبلاغ</div>` : ''}
        </div>
    `).join('');
    body.scrollTop = body.scrollHeight;
}

// Auto-Refresh Logic (Real-time Simulation)
setInterval(() => {
    if (document.getElementById('globalChat') && document.getElementById('globalChat').style.display === 'flex') {
        loadChatMessages();
    }
    renderNotifications();
    renderMessagesDropdown();
}, 2000);

// Global Close for Dropdowns
window.addEventListener('click', (e) => {
    const notifDropdown = document.getElementById('notifDropdown');
    const msgDropdown = document.getElementById('msgDropdown');
    if (notifDropdown && !e.target.closest('.notification-container')) {
        notifDropdown.style.display = 'none';
    }
    if (msgDropdown && !e.target.closest('.notification-container')) {
        msgDropdown.style.display = 'none';
    }
});

// --- Lightbox / Fullscreen Media ---
function openLightbox(url, type) {
    let overlay = document.getElementById('mediaLightbox');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'mediaLightbox';
        overlay.className = 'modal-overlay';
        overlay.style.backgroundColor = 'rgba(0,0,0,0.95)';
        overlay.style.display = 'none';
        overlay.onclick = (e) => { if (e.target === overlay) closeLightbox(); };
        document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
        <div style="position:relative; width:95%; height:95%; display:flex; align-items:center; justify-content:center;">
            <button onclick="closeLightbox()" style="position:absolute; top:20px; right:20px; background:white; border:none; border-radius:50%; width:40px; height:40px; font-size:24px; font-weight:800; cursor:pointer; z-index:1001;">&times;</button>
            ${type === 'image' ?
            `<img src="${url}" style="max-width:100%; max-height:100%; object-fit:contain; border-radius:10px; box-shadow:0 0 50px rgba(0,0,0,0.5);">` :
            `<video src="${url}" controls autoplay style="max-width:100%; max-height:100%; border-radius:10px;"></video>`
        }
        </div>
    `;
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
}

function closeLightbox() {
    const overlay = document.getElementById('mediaLightbox');
    if (overlay) overlay.style.display = 'none';
    document.body.style.overflow = '';
}

// --- Profile Cover Photo Logic ---
function uploadCoverPhoto() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (re) => {
            const data = re.target.result;
            const me = norm();
            const allUsers = JSON.parse(localStorage.getItem('smartCoachUsers')) || [];
            const user = allUsers.find(u => u.email === me.email);
            if (user) {
                user.coverPhoto = data;
                localStorage.setItem('smartCoachUsers', JSON.stringify(allUsers));
                // Update UI immediately if on profile page
                const cover = document.getElementById('profileCover');
                if (cover) cover.style.backgroundImage = `url(${data})`;
                alert('تم تحديث خلفية البروفايل بنجاح!');
            }
        };
        reader.readAsDataURL(file);
    };
    input.click();
}


function handleReportPost(postId) {
    const reason = prompt('لماذا تريد الإبلاغ عن هذا المنشور؟ (مثلاً: محتوى غير لائق، سب، إلخ)');
    if (!reason) return;

    const user = norm();
    const reports = JSON.parse(localStorage.getItem('smartCoachReports')) || [];

    // Find the target post to get the author's email
    const allPosts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const post = allPosts.find(p => p.id === postId);
    const targetUserEmail = post ? post.authorEmail : '';

    reports.unshift({
        id: Date.now().toString(),
        reporter: user.name || user.email,
        reporterEmail: user.email,
        targetId: postId,
        targetUserEmail: targetUserEmail,
        reason: reason,
        link: window.location.href + '#post-' + postId,
        status: 'pending',
        timestamp: new Date().toISOString()
    });

    localStorage.setItem('smartCoachReports', JSON.stringify(reports));
    alert('شكرًا لك. تم إرسال البلاغ للمراجعة.');
    document.querySelectorAll('.social-popup-menu').forEach(m => m.style.display = 'none');
}

function reportMessage(text, fromEmail) {
    const reason = prompt('بماذا تود الإبلاغ عن هذه الرسالة؟ (مثلاً: تنمر، محتوى غير لائق)');
    if (!reason) return;

    const me = norm();
    const reports = JSON.parse(localStorage.getItem('smartCoachReports')) || [];
    reports.unshift({
        id: 'msg-' + Date.now().toString(),
        type: 'message',
        messageText: text,
        reporter: me.name || me.email,
        reporterEmail: me.email,
        targetUserEmail: fromEmail,
        reason: reason,
        status: 'pending',
        timestamp: new Date().toISOString()
    });
    localStorage.setItem('smartCoachReports', JSON.stringify(reports));
    alert('شكرًا لك. تم إرسال البلاغ للإدارة.');
}

// ==========================================
// PWA (Progressive Web App) Support
// ==========================================

// 1. Dynamically append manifest to head (if not exists)
if (!document.querySelector('link[rel="manifest"]')) {
    const manifestLink = document.createElement('link');
    manifestLink.rel = 'manifest';
    manifestLink.href = './manifest.json';
    document.head.appendChild(manifestLink);
}

// 2. Register Service Worker
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('service-worker.js')
            .then(reg => console.log('✅ ServiceWorker registered: ', reg.scope))
            .catch(err => console.error('❌ ServiceWorker setup failed: ', err));
    });
}

// 3. Handle Custom Install Prompt (Popup)
let pwaInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
    // Prevent the mini-infobar from appearing on mobile
    e.preventDefault();
    pwaInstallPrompt = e;
    
    // Check if user dismissed it recently (24 hours = 86400000 ms)
    const lastDismissed = localStorage.getItem('otask_pwa_dismissed');
    if (lastDismissed) {
        const timePassed = Date.now() - parseInt(lastDismissed, 10);
        if (timePassed < 86400000) {
            return; // Don't show if dismissed within 24h
        }
    }

    // Also update settings button if it exists
    const installBtn = document.getElementById('btnInstallPWA');
    if (installBtn) installBtn.style.display = 'block';

    showCustomPWAPopup();
});

window.addEventListener('appinstalled', () => {
    console.log('PWA was installed');
    pwaInstallPrompt = null;
    hideCustomPWAPopup();
    localStorage.setItem('otask_pwa_installed', 'true');
});

function showCustomPWAPopup() {
    // Don't show if already installed
    if(localStorage.getItem('otask_pwa_installed') === 'true') return;

    let popup = document.getElementById('pwaInstallPopup');
    if (!popup) {
        popup = document.createElement('div');
        popup.id = 'pwaInstallPopup';
        popup.className = 'pwa-install-popup';
        popup.innerHTML = `
            <div class="pwa-popup-header">
                <div class="pwa-logo">
                    <!-- Icon placeholder -> matching standard system -->
                    <div style="width:34px; height:34px; background:linear-gradient(135deg, #6366f1, #8b5cf6); border-radius:10px; display:flex; align-items:center; justify-content:center; color:white; font-size:16px;">O</div>
                    <span>OTASK SMART</span>
                </div>
                <button class="pwa-close-btn" onclick="dismissCustomPWAPopup()">&times;</button>
            </div>
            <div class="pwa-popup-text">
                ثبّت التطبيق الآن للحصول على تجربة أسرع والعمل بدون إنترنت حتى أثناء تنقلك.
            </div>
            <button class="pwa-install-btn" onclick="installOTASKApp()">تثبيت الآن 📲</button>
        `;
        document.body.appendChild(popup);
    }
    
    // Show with a slight delay for smooth entry
    setTimeout(() => {
        popup.classList.add('show');
    }, 500);
}

function dismissCustomPWAPopup() {
    const popup = document.getElementById('pwaInstallPopup');
    if (popup) {
        popup.classList.remove('show');
        localStorage.setItem('otask_pwa_dismissed', Date.now().toString());
    }
}

function hideCustomPWAPopup() {
    const popup = document.getElementById('pwaInstallPopup');
    if (popup) {
        popup.classList.remove('show');
    }
}

function installOTASKApp() {
    if (!pwaInstallPrompt) {
        // Fallback if triggered from settings but already installed or not supported
        alert('حدث خطأ أو أن التطبيق مثبت مسبقاً على جهازك.');
        return;
    }
    
    // Hide the custom popup
    hideCustomPWAPopup();
    
    pwaInstallPrompt.prompt();
    pwaInstallPrompt.userChoice.then((choiceResult) => {
        if (choiceResult.outcome === 'accepted') {
            console.log('User accepted the install prompt');
            localStorage.setItem('otask_pwa_installed', 'true');
            const installBtn = document.getElementById('btnInstallPWA');
            if (installBtn) installBtn.style.display = 'none';
        } else {
            console.log('User dismissed the install prompt');
        }
        pwaInstallPrompt = null;
    });
}
