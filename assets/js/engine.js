/**
 * Smart Coach Core Engine (engine.js)
 * Handles race logic, plan persistence, and social relationships.
 */

// --- Race Engine Logic ---

/**
 * Gets the current competitors for a challenge.
 * @returns {Array} List of competitor objects.
 */
function getCompetitors() {
    const user = norm();
    const relations = JSON.parse(localStorage.getItem(`smartCoachRelations_${user.email}`)) || { joined: null };
    let coachEmail = '';

    const allCoaches = [
        { id: 'fouad@coach.com', email: 'fouad@coach.com', name: 'كابتن فؤاد' },
        { id: 'ahmed@coach.com', email: 'ahmed@coach.com', name: 'كابتن أحمد' },
        { id: 'sara@coach.com', email: 'sara@coach.com', name: 'كوتش سارة' },
        ...(JSON.parse(localStorage.getItem('smartCoachAllCoaches')) || [])
    ];

    if (user.role === 'coach') {
        coachEmail = user.email;
    } else {
        coachEmail = relations.joined;
    }

    if (!coachEmail) return [];

    const rs = JSON.parse(localStorage.getItem(`smartCoachActiveRacers_${coachEmail}`)) || [];
    const getRaceDay = (startDate) => {
        if (!startDate) return 1;
        const start = new Date(startDate);
        if (Number.isNaN(start.getTime())) return 1;
        const now = new Date();
        start.setHours(0, 0, 0, 0);
        now.setHours(0, 0, 0, 0);
        const diffDays = Math.floor((now - start) / 86400000);
        return Math.max(diffDays + 1, 1);
    };
    return rs.map((r, idx) => ({
        id: idx + 1,
        name: r.name,
        email: r.email,
        points: r.points || 0,
        squares: r.squares || 0,
        days: getRaceDay(r.startDate),
        progress: r.progress || 0,
        startDate: r.startDate || null,
        color: r.email === user.email ? 'var(--primary-blue)' : '#cbd5e0',
        avatar: r.avatar,
        status: r.status || 'active'
    })).sort((a,b) => b.progress - a.progress);
}

/**
 * Updates a racer's progress in the persistent storage.
 * @param {string} coachEmail - The coach's email who owns the race.
 * @param {string} racerEmail - The racer's email.
 * @param {object} updates - The progress updates (points, squares, status).
 */
function updateRacerProgress(coachEmail, racerEmail, updates) {
    const key = `smartCoachActiveRacers_${coachEmail}`;
    let racers = JSON.parse(localStorage.getItem(key)) || [];
    const r = racers.find(x => x.email === racerEmail);
    if (r) {
        Object.assign(r, updates);
        localStorage.setItem(key, JSON.stringify(racers));
    }
}

// --- Plan & Social Logic ---

/**
 * Saves a new training plan.
 * @param {object} plan - The plan object.
 */
function savePlan(plan) {
    let plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
    plans.unshift(plan);
    localStorage.setItem('smartCoachPlans', JSON.stringify(plans));
}

/**
 * Loads all available plans.
 * @returns {Array} List of plan objects.
 */
function loadAllPlans() {
    return JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
}

/**
 * Toggles a follow relationship with a coach.
 * @param {string} coachEmail - The coach's email.
 */
function toggleFollow(coachEmail) {
    const user = norm();
    const key = `smartCoachRelations_${user.email}`;
    let rels = JSON.parse(localStorage.getItem(key)) || { following: [], joined: null };
    
    if (!rels.following) rels.following = [];
    const idx = rels.following.indexOf(coachEmail);
    if (idx > -1) {
        rels.following.splice(idx, 1);
    } else {
        rels.following.push(coachEmail);
    }
    
    localStorage.setItem(key, JSON.stringify(rels));
}

/**
 * Toggles a join/subscription relationship with a coach's program.
 * @param {object} coach - The coach object {id, email, name}.
 */
function toggleJoin(coach) {
    const user = norm();
    const key = `smartCoachRelations_${user.email}`;
    let rels = JSON.parse(localStorage.getItem(key)) || { following: [], joined: null };
    
    const targetEmail = coach.email;

    if (rels.joined === targetEmail) {
        rels.joined = null;
        // Optional: remove from racers? usually we keep progress but maybe status: inactive
    } else {
        rels.joined = targetEmail;
        
        // Also ensure they are following if they join as member
        if (!rels.following) rels.following = [];
        if (!rels.following.includes(targetEmail)) {
            rels.following.push(targetEmail);
        }

        // Notify coach
        const nk = `smartCoachNotifications_${targetEmail}`;
        let ns = JSON.parse(localStorage.getItem(nk)) || [];
        ns.unshift({
            id: Date.now().toString(),
            text: `${user.name} أصبح عضواً في فريقك!`,
            timestamp: new Date().toISOString(),
            read: false
        });
        localStorage.setItem(nk, JSON.stringify(ns));
    }
    
    localStorage.setItem(key, JSON.stringify(rels));
}

/**
 * Explicitly joins an active competition for a specific coach.
 */
function joinCompetition(coachEmail) {
    const user = norm();
    if (!user.email) return;

    const rk = `smartCoachActiveRacers_${coachEmail}`;
    let racers = JSON.parse(localStorage.getItem(rk)) || [];
    
    if (!racers.find(x => x.email === user.email)) {
        racers.push({
            name: user.name,
            email: user.email,
            points: 0,
            squares: 0,
            days: 1,
            progress: 0,
            avatar: user.avatar,
            status: 'active',
            startDate: new Date().toISOString()
        });
        localStorage.setItem(rk, JSON.stringify(racers));
        
        // Notify coach
        const nk = `smartCoachNotifications_${coachEmail}`;
        let ns = JSON.parse(localStorage.getItem(nk)) || [];
        ns.unshift({
            id: Date.now().toString(),
            text: `انضم ${user.name} إلى مسابقتك الحالية!`,
            timestamp: new Date().toISOString(),
            read: false
        });
        localStorage.setItem(nk, JSON.stringify(ns));
        return true;
    }
    return false;
}

// --- Social Feed ---

/**
 * Loads the social feed (posts + plans), filtered by following status.
 * @returns {Array} List of feed objects.
 */
function loadSocialFeed() {
    const user = norm();
    if (!user.email) return [];
    
    const rels = JSON.parse(localStorage.getItem(`smartCoachRelations_${user.email.toLowerCase()}`)) || { following: [], joined: null };
    const following = rels.following || [];
    const friends = JSON.parse(localStorage.getItem(`smartCoachFriends_${user.email.toLowerCase()}`)) || [];
    
    const posts = JSON.parse(localStorage.getItem('all_posts')) || [];
    const plans = JSON.parse(localStorage.getItem('smartCoachPlans')) || [];
    
    const all = [
        ...posts.map(p => ({...p, type:'post', authorEmail: (p.authorEmail || '').toLowerCase()})), 
        ...plans.map(p => ({...p, type:'plan', authorEmail: (p.authorEmail || '').toLowerCase()}))
    ];
    
    const filtered = all.filter(item => {
        const author = item.authorEmail;
        if (author === user.email.toLowerCase()) return true;
        if (item.audience === 'public') return true;
        if (friends.includes(author)) return true;
        if (following.includes(author)) return true;
        return false;
    });

    return filtered.sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp));
}
