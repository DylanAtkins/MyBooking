// --- THEME / DARK MODE LOGIC ---
function initTheme() {
    if (localStorage.theme === 'dark' || (!('theme' in localStorage) && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
        document.documentElement.classList.add('dark');
        updateThemeIcon(true);
    } else {
        document.documentElement.classList.remove('dark');
        updateThemeIcon(false);
    }
}

function toggleTheme() {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    updateThemeIcon(isDark);
}

function updateThemeIcon(isDark) {
    const themeIcon = document.getElementById('theme-icon');
    if (themeIcon) { themeIcon.innerText = isDark ? '☀️' : '🌙'; }
}

initTheme();

// --- POPUP SYSTEM (CUSTOM REPLACEMENTS) ---

function showAlert(title, message, isError = false) {
    const modal = document.getElementById('custom-alert-modal');
    const iconContainer = document.getElementById('alert-icon-container');
    const icon = document.getElementById('alert-icon');
    
    document.getElementById('alert-title').innerText = title;
    document.getElementById('alert-message').innerText = message;
    
    // Styling based on error vs success
    if (isError) {
        iconContainer.className = "w-16 h-16 rounded-full flex items-center justify-center mb-4 mx-auto bg-red-50 dark:bg-red-900/30 text-red-600 dark:text-red-400";
        icon.innerText = "❌";
    } else {
        iconContainer.className = "w-16 h-16 rounded-full flex items-center justify-center mb-4 mx-auto bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400";
        icon.innerText = "✅";
    }

    modal.classList.remove('hidden');
}

function closeAlert() {
    document.getElementById('custom-alert-modal').classList.add('hidden');
}

function showConfirm(message, callback) {
    document.getElementById('confirm-message').innerText = message;
    document.getElementById('custom-confirm-modal').classList.remove('hidden');
    
    // Remove old listeners to prevent multiple clicks firing old events
    const btn = document.getElementById('confirm-btn-action');
    const newBtn = btn.cloneNode(true);
    btn.parentNode.replaceChild(newBtn, btn);
    
    newBtn.addEventListener('click', () => {
        callback();
        closeConfirm();
    });
}

function closeConfirm() {
    document.getElementById('custom-confirm-modal').classList.add('hidden');
}

// --- DATA & STATE ---
const roomsData = {
    meeting: { title: "Meeting Rooms", list: ["Meeting Room 2", "3", "4", "5", "6"] },
    counselling: { title: "Counselling Rooms", list: ["Meeting Room 1", "7", "8"] },
    classroom: { title: "Classrooms", list: ["Classroom 1", "2", "3", "4", "5", "6", "7"] },
    boardroom: { title: "Boardroom", list: ["Boardroom"] } 
};

let selectedRoom = "";
let selectedStart = null;
let selectedEnd = null;
let selectedRecurrence = null; 
let currentBusySlots = [];
let invitedStudents = []; 
let searchDebounce; 
let pendingDeclineId = null; 

const SPINNER_HTML = `
    <div class="col-span-3 flex flex-col items-center justify-center py-8">
        <svg class="animate-spin h-8 w-8 text-blue-600 mb-2" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
        <p class="text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest">Loading...</p>
    </div>
`;

// --- AUTHENTICATION ---
function toggleAuth() {
    document.getElementById('login-form').classList.toggle('hidden');
    document.getElementById('register-form').classList.toggle('hidden');
    const title = document.getElementById('auth-title');
    title.innerText = title.innerText === "Student Login" ? "Student Registration" : "Student Login";
}

async function handleAuth(e, type) {
    e.preventDefault();
    const endpoint = type === 'login' ? '/api/login' : '/api/register';
    const body = type === 'login' 
        ? { studentNumber: document.getElementById('login-student-num').value, password: document.getElementById('login-password').value }
        : { 
            studentNumber: document.getElementById('reg-student-num').value, 
            password: document.getElementById('reg-password').value,
            firstName: document.getElementById('reg-first-name').value,
            lastName: document.getElementById('reg-last-name').value,
            email: document.getElementById('reg-email').value
          };

    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (res.ok) {
            if (type === 'register') {
                showAlert("Registration Successful", "You have been registered! Please login.");
                toggleAuth();
            } else {
                localStorage.setItem('studentToken', data.token);
                localStorage.setItem('studentName', `${data.student.firstName} ${data.student.lastName}`);
                localStorage.setItem('myStudentNumber', data.studentNumber);
                localStorage.setItem('hasBoardroomAccess', data.hasBoardroomAccess);
                
                checkAuth();
            }
        } else {
            showAlert("Authentication Failed", data.error, true);
        }
    } catch (err) { 
        showAlert("Connection Error", "Could not connect to the server.", true);
    }
}

function logout() {
    localStorage.removeItem('studentToken');
    localStorage.removeItem('studentName');
    localStorage.removeItem('myStudentNumber');
    localStorage.removeItem('hasBoardroomAccess'); 
    location.reload();
}

function checkAuth() {
    const token = localStorage.getItem('studentToken');
    if (token) {
        document.getElementById('auth-screen').classList.add('hidden');
        document.getElementById('main-app').classList.remove('hidden');
        document.getElementById('user-header').classList.remove('hidden');
        document.getElementById('user-greeting').innerText = `Welcome, ${localStorage.getItem('studentName')}`;

        const hasAccess = localStorage.getItem('hasBoardroomAccess') === 'true';
        const boardroomCard = document.getElementById('boardroom-card');
        if (hasAccess && boardroomCard) {
            boardroomCard.classList.remove('hidden');
        } else if (boardroomCard) {
            boardroomCard.classList.add('hidden');
        }

        loadMyBookings();
    }
}

// --- DECLINE CONFIRMATION MODAL LOGIC ---
function openDeclineModal(bookingId) {
    pendingDeclineId = bookingId;
    showConfirm("Are you sure you want to decline this invitation?", async () => {
        await respondToInvite(bookingId, 'declined');
    });
}

// --- BOOKING LIST LOGIC ---
async function loadMyBookings() {
    const token = localStorage.getItem('studentToken');
    const myNum = localStorage.getItem('myStudentNumber'); 
    const table = document.getElementById('my-bookings-table');
    const mobileContainer = document.getElementById('my-bookings-mobile');
    
    // Immediate visual feedback
    table.innerHTML = `<tr><td colspan="5" class="py-4 text-center text-slate-400">Loading...</td></tr>`;
    mobileContainer.innerHTML = `<div class="py-4 text-center text-slate-400">Loading...</div>`;

    try {
        // [FIX] Add timestamp to prevent browser caching of the GET request
        const res = await fetch(`/api/my-bookings?t=${new Date().getTime()}`, { 
            headers: { 'Authorization': `Bearer ${token}` } 
        });
        const bookings = await res.json();

        const activeBookings = bookings.filter(b => {
            const isOwner = b.studentNumber === myNum;
            if (isOwner) return true; 
            const myInvite = b.invitedStudents.find(i => i.studentNumber === myNum);
            if (myInvite && myInvite.status === 'declined') return false; 
            return true;
        });

        if (activeBookings.length === 0) {
            const emptyHtml = '<p class="py-4 text-center text-slate-400 italic">No active bookings.</p>';
            table.innerHTML = `<tr><td colspan="5">${emptyHtml}</td></tr>`;
            mobileContainer.innerHTML = emptyHtml;
            return;
        }

        table.innerHTML = '';
        mobileContainer.innerHTML = '';

        activeBookings.forEach(b => {
            const isOwner = b.studentNumber === myNum;
            let statusBadge = '';
            let actionHtml = '';

            if (isOwner) {
                statusBadge = `<span class="px-2 py-1 bg-blue-100 text-blue-700 text-[10px] font-bold rounded-lg uppercase">Organizer</span>`;
                actionHtml = `<button onclick="deleteMyBooking('${b._id}')" class="text-xs font-bold text-red-500 bg-red-50 px-3 py-1 rounded-lg">Cancel Event</button>`;
            } else {
                const myInvite = b.invitedStudents.find(i => i.studentNumber === myNum);
                const status = myInvite ? myInvite.status : 'unknown';
                
                if (status === 'accepted') {
                    statusBadge = `<span class="px-2 py-1 bg-green-100 text-green-700 text-[10px] font-bold rounded-lg uppercase">Accepted</span>`;
                    actionHtml = `
                        <div class="relative inline-block text-left group">
                            <button class="flex items-center justify-center p-2 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-full transition-colors focus:outline-none">
                                <svg class="w-5 h-5 text-slate-500" fill="currentColor" viewBox="0 0 20 20"><path d="M10 6a2 2 0 110-4 2 2 0 010 4zM10 12a2 2 0 110-4 2 2 0 010 4zM10 18a2 2 0 110-4 2 2 0 010 4z" /></svg>
                            </button>
                            <div class="hidden group-hover:block group-focus-within:block absolute right-0 w-32 bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 rounded-xl shadow-xl z-50 overflow-hidden">
                                <button onclick="openDeclineModal('${b._id}')" class="w-full text-left px-4 py-3 text-xs font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors">Cancel Attendance</button>
                            </div>
                        </div>
                    `;
                } else {
                    statusBadge = `<span class="px-2 py-1 bg-yellow-100 text-yellow-700 text-[10px] font-bold rounded-lg uppercase">Pending</span>`;
                    actionHtml = `
                        <div class="flex flex-col md:flex-row gap-2 w-full">
                            <button onclick="respondToInvite('${b._id}', 'accepted')" class="flex-1 py-3 md:py-1 px-4 bg-green-600 text-white md:bg-green-100 md:text-green-700 font-bold rounded-xl md:rounded-lg text-sm md:text-xs shadow-sm md:shadow-none">Accept</button>
                            <button onclick="openDeclineModal('${b._id}')" class="flex-1 py-3 md:py-1 px-4 bg-red-50 text-red-600 font-bold rounded-xl md:rounded-lg text-sm md:text-xs border border-red-100">Decline</button>
                        </div>
                    `;
                }
            }

            table.innerHTML += `
                <tr class="border-b border-slate-50 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">
                    <td class="py-4 font-semibold text-slate-800 dark:text-slate-100">${b.room}<div class="text-[10px] text-slate-400 font-normal mt-0.5">${isOwner ? 'Organizer' : 'Invited by ' + b.firstName}</div></td>
                    <td class="py-4 text-slate-600 dark:text-slate-300">${b.date}</td>
                    <td class="py-4 text-sm text-slate-600 dark:text-slate-300">${b.start} - ${b.end}</td>
                    <td class="py-4">${statusBadge}</td>
                    <td class="py-4 text-right">${actionHtml}</td>
                </tr>
            `;

            mobileContainer.innerHTML += `
                <div class="p-5 bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm">
                    <div class="flex justify-between items-center ${statusBadge.includes('Pending') ? 'mb-4' : ''}">
                        <div>
                            <h3 class="font-bold text-slate-900 dark:text-white text-lg">${b.room}</h3>
                            <p class="text-xs text-slate-500">${b.date} • ${b.start} - ${b.end}</p>
                        </div>
                        <div class="flex items-center gap-2">
                            ${statusBadge}
                            ${(statusBadge.includes('Accepted') || isOwner) ? actionHtml : ''}
                        </div>
                    </div>
                    ${statusBadge.includes('Pending') ? `<div class="w-full">${actionHtml}</div>` : ''}
                </div>
            `;
        });
    } catch (e) { table.innerHTML = 'Error.'; mobileContainer.innerHTML = 'Error.'; }
}

async function respondToInvite(bookingId, status) {
    const token = localStorage.getItem('studentToken');
    try {
        const res = await fetch(`/api/bookings/${bookingId}/respond`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ status })
        });
        if (res.ok) {
            loadMyBookings(); 
            if(status === 'accepted') showAlert("Accepted", "You have joined the booking!");
        } else {
            showAlert("Action Failed", "Could not update your status.", true);
        }
    } catch (e) { showAlert("Network Error", "Please check your internet connection.", true); }
}

async function deleteMyBooking(id) {
    showConfirm("Permanently cancel this booking for everyone?", async () => {
        const token = localStorage.getItem('studentToken');
        await fetch(`/api/bookings/${id}`, { method: 'DELETE', headers: { 'Authorization': `Bearer ${token}` } });
        loadMyBookings();
    });
}

window.onload = checkAuth;

// --- BOOKING & SEARCH LOGIC ---

function smoothScrollTo(elementId) {
    const el = document.getElementById(elementId);
    if(el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function updateStepHighlight(stepIndex) {
    const labels = document.querySelectorAll('#booking-modal label');
    labels.forEach((label, index) => {
        if (index === stepIndex) {
            label.classList.remove('text-slate-400', 'dark:text-slate-500');
            label.classList.add('text-blue-600', 'dark:text-blue-400');
        } else {
            label.classList.add('text-slate-400', 'dark:text-slate-500');
            label.classList.remove('text-blue-600', 'dark:text-blue-400');
        }
    });
}

function renderRooms(cat) {
    const data = roomsData[cat];
    const grid = document.getElementById('rooms-grid');
    document.getElementById('main-heading').innerText = data.title;
    grid.innerHTML = '';
    
    data.list.forEach(name => {
        let displayName;
        if (cat === 'boardroom' || name.includes(" ")) {
            displayName = name;
        } else {
            displayName = `${data.title.slice(0,-1)} ${name}`;
        }

        grid.innerHTML += `
            <div onclick="openModal('${displayName}')" class="bg-white dark:bg-slate-800 w-full max-w-[240px] p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 cursor-pointer transition-all group flex flex-col items-center text-center">
                <h3 class="font-bold text-slate-800 dark:text-white mb-1">${displayName}</h3>
                <p class="text-xs text-slate-400 dark:text-slate-500 uppercase font-bold tracking-tight group-hover:text-blue-600 dark:group-hover:text-blue-400">Book Space</p>
            </div>`;
    });
    document.getElementById('category-view').classList.add('hidden');
    document.getElementById('room-selection-view').classList.remove('hidden');
}

async function openModal(name) {
    selectedRoom = name;
    selectedRecurrence = null; 
    
    // [FIX] Reset confirm button state in case it was left disabled
    const confirmBtn = document.getElementById('confirm-btn');
    if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerText = "Confirm Booking";
    }

    document.querySelectorAll('.rec-btn').forEach(b => {
        b.classList.remove('bg-blue-600', 'text-white', 'border-blue-600', 'shadow-inner');
        b.classList.add('bg-white', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-200', 'border-slate-200', 'dark:border-slate-600');
    });

    document.getElementById('modal-title').innerText = `Book ${name}`;
    document.getElementById('booking-modal').classList.remove('hidden');
    document.getElementById('booking-date').valueAsDate = new Date();
    
    updateStepHighlight(0); 
    
    setTimeout(() => {
        const dateInput = document.getElementById('booking-date');
        if (dateInput) dateInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);

    await refreshAvailability(false);
}

async function refreshAvailability(shouldScroll = true) {
    const startGrid = document.getElementById('start-time-grid');
    const endGrid = document.getElementById('end-time-grid');
    const selectedDateStr = document.getElementById('booking-date').value;
    const selectedDate = new Date(selectedDateStr);
    const dayOfWeek = selectedDate.getDay();

    if (dayOfWeek === 0 || dayOfWeek === 6) {
        startGrid.innerHTML = `<div class="col-span-3 text-center py-4 text-red-500 font-bold text-sm">Weekday Bookings Only</div>`;
        endGrid.innerHTML = '';
        return;
    }

    startGrid.innerHTML = SPINNER_HTML;
    endGrid.innerHTML = '';

    try {
        const response = await fetch(`/api/bookings/${selectedRoom}`);
        const allFetched = await response.json();
        currentBusySlots = allFetched.filter(b => {
            const bStart = new Date(b.date);
            const bEnd = new Date(b.endDate || b.date);
            const inRange = (selectedDate >= bStart && selectedDate <= bEnd);
            if (!inRange) return false;
            if (b.recurrence === 'daily') return true;
            if (b.recurrence === 'weekly') return bStart.getDay() === dayOfWeek;
            return b.date === selectedDateStr;
        });
    } catch (e) { currentBusySlots = []; }
    
    generateStartTimes();

    if (shouldScroll) {
        updateStepHighlight(1);
        smoothScrollTo('start-time-grid');
    }
}

function generateStartTimes() {
    const grid = document.getElementById('start-time-grid');
    grid.innerHTML = '';
    const isFriday = new Date(document.getElementById('booking-date').value).getDay() === 5;
    const maxHour = isFriday ? 15 : 16; 
    for (let h = 8; h <= maxHour; h++) {
        ['00', '30'].forEach(m => {
            const time = `${h.toString().padStart(2, '0')}:${m}`;
            if (isFriday && h === 15 && m === '30') return;
            const isBusy = currentBusySlots.some(b => time >= b.start && time < b.end);
            grid.innerHTML += `<button type="button" onclick="selectStart('${time}', this)" class="start-btn py-3 text-sm font-bold rounded-xl border ${isBusy ? 'bg-slate-100 dark:bg-slate-700 text-slate-300 dark:text-slate-600 cursor-not-allowed border-slate-100 dark:border-slate-600' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:border-blue-400 dark:hover:border-blue-500'}" ${isBusy ? 'disabled' : ''}>${time}</button>`;
        });
    }
}

function selectStart(time, btn) {
    selectedStart = time;
    selectedEnd = null;
    updateHighlight('.start-btn', btn);
    
    const endSection = document.getElementById('end-time-section');
    endSection.classList.remove('opacity-40', 'pointer-events-none');
    generateEndTimes(time);

    updateStepHighlight(2);
    smoothScrollTo('end-time-section');
}

function generateEndTimes(startTime) {
    const grid = document.getElementById('end-time-grid');
    grid.innerHTML = '';
    const closingTime = new Date(document.getElementById('booking-date').value).getDay() === 5 ? 16*60 : 17*60;
    const [h, m] = startTime.split(':').map(Number);
    const startMins = h * 60 + m;
    for (let i = 1; i <= 4; i++) {
        const endMins = startMins + (i * 30);
        if (endMins > closingTime) break;
        const time = `${Math.floor(endMins / 60).toString().padStart(2, '0')}:${(endMins % 60).toString().padStart(2, '0')}`;
        const causesOverlap = currentBusySlots.some(b => time > b.start && startTime < b.start);
        if (!causesOverlap) {
            grid.innerHTML += `<button type="button" onclick="selectEnd('${time}', this)" class="end-btn py-3 text-sm font-bold rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-400 dark:hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-all">${time}</button>`;
        }
    }
}

function selectEnd(time, btn) { 
    selectedEnd = time; 
    updateHighlight('.end-btn', btn); 
    
    updateStepHighlight(3);
    const recurrenceContainer = document.getElementById('rec-none').parentNode;
    recurrenceContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function setRecurrence(type, btn) { 
    selectedRecurrence = type; 
    updateHighlight('.rec-btn', btn); 

    updateStepHighlight(4);
    smoothScrollTo('invite-search');
}

function updateHighlight(selector, btn) {
    document.querySelectorAll(selector).forEach(b => {
        b.classList.remove('bg-blue-600', 'text-white', 'border-blue-600', 'shadow-inner');
        b.classList.add('bg-white', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-200', 'border-slate-200', 'dark:border-slate-600');
    });
    btn.classList.add('bg-blue-600', 'text-white', 'border-blue-600', 'shadow-inner');
    btn.classList.remove('bg-white', 'dark:bg-slate-800', 'text-slate-700', 'dark:text-slate-200', 'border-slate-200', 'dark:border-slate-600');
}

async function handleSearch(query) {
    const resultsDiv = document.getElementById('search-results');
    clearTimeout(searchDebounce);
    if (query.length < 2) { resultsDiv.classList.add('hidden'); return; }
    searchDebounce = setTimeout(async () => {
        const token = localStorage.getItem('studentToken');
        try {
            const res = await fetch(`/api/students/search?q=${query}`, { headers: { 'Authorization': `Bearer ${token}` } });
            const students = await res.json();
            renderSearchResults(students);
        } catch (e) { console.error(e); }
    }, 300);
}

function renderSearchResults(students) {
    const resultsDiv = document.getElementById('search-results');
    resultsDiv.innerHTML = '';
    
    if (students.length === 0) resultsDiv.innerHTML = `<div class="p-3 text-xs text-slate-400 text-center">No students found</div>`;
    else {
        students.forEach(s => {
            if (invitedStudents.some(invite => invite.studentNumber === s.studentNumber)) return;
            const div = document.createElement('div');
            div.className = "p-3 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer border-b border-slate-50 dark:border-slate-700 last:border-0 flex justify-between items-center group";
            div.innerHTML = `<div><div class="text-sm font-bold text-slate-700 dark:text-slate-200">${s.firstName} ${s.lastName}</div><div class="text-xs text-slate-400 dark:text-slate-500">${s.studentNumber}</div></div><span class="text-blue-600 dark:text-blue-400 text-xs font-bold opacity-0 group-hover:opacity-100 transition-opacity">Add +</span>`;
            div.onclick = () => addInvitee(s);
            resultsDiv.appendChild(div);
        });
    }

    resultsDiv.classList.remove('hidden');
    resultsDiv.classList.add('z-50'); 
    resultsDiv.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function addInvitee(student) {
    invitedStudents.push(student);
    document.getElementById('invite-search').value = '';
    document.getElementById('search-results').classList.add('hidden');
    renderInvitedList();
}

function removeInvitee(studentNumber) {
    invitedStudents = invitedStudents.filter(s => s.studentNumber !== studentNumber);
    renderInvitedList();
}

function renderInvitedList() {
    const list = document.getElementById('invited-list');
    list.innerHTML = '';
    invitedStudents.forEach(s => {
        list.innerHTML += `<div class="flex items-center gap-2 px-3 py-1 bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 rounded-full text-xs font-bold border border-blue-100 dark:border-transparent"><span>${s.firstName} ${s.lastName}</span><button onclick="removeInvitee('${s.studentNumber}')" class="hover:text-red-500 transition-colors">×</button></div>`;
    });
}

async function confirmBooking() {
    const btn = document.getElementById('confirm-btn');
    const token = localStorage.getItem('studentToken'); 
    
    if (!selectedStart || !selectedEnd) return showAlert("Missing Information", "Please select start and end times.", true);
    if (!selectedRecurrence) return showAlert("Missing Information", "Please select a recurrence option (None, Daily, or Weekly).", true);

    const formData = { room: selectedRoom, date: document.getElementById('booking-date').value, start: selectedStart, end: selectedEnd, recurrence: selectedRecurrence, invitedStudents: invitedStudents.map(s => s.studentNumber) };
    btn.disabled = true; btn.innerText = "Processing...";
    try {
        const response = await fetch('/api/book', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify(formData) });
        const data = await response.json();
        if (response.ok) { 
            closeModal(); 
            showAlert("Booking Confirmed!", "Your booking has been successfully saved.");
            // [FIX] Await the reload to ensure UI updates before anything else happens
            await loadMyBookings(); 
        } else { 
            showAlert("Booking Failed", data.error || "Error saving booking", true);
            btn.disabled = false; 
            btn.innerText = "Confirm Booking"; 
        }
    } catch (e) { 
        showAlert("Connection Error", "Could not connect to the server.", true);
        btn.disabled = false; 
        btn.innerText = "Confirm Booking"; 
    }
}

function showCategories() {
    document.getElementById('category-view').classList.remove('hidden');
    document.getElementById('room-selection-view').classList.add('hidden');
    document.getElementById('main-heading').innerText = "Book a Space";
}

function closeModal() {
    document.getElementById('booking-modal').classList.add('hidden');
    selectedStart = null; selectedEnd = null; selectedRecurrence = null; 
    invitedStudents = [];
    document.getElementById('invite-search').value = '';
    document.getElementById('invited-list').innerHTML = '';
    document.getElementById('search-results').classList.add('hidden');
}

// --- AVATAR ANIMATION LOGIC ---

function initAvatarAnimation() {
    const studentInput = document.getElementById('login-student-num');
    const passwordInput = document.getElementById('login-password');
    const handsGroup = document.getElementById('yeti-hands');
    const pupils = [document.getElementById('eye-pupil-left'), document.getElementById('eye-pupil-right')];
    const mouth = document.getElementById('yeti-mouth');

    if (!studentInput || !passwordInput) return;

    // 1. WATCH USERNAME (EYE TRACKING)
    studentInput.addEventListener('input', (e) => {
        const val = e.target.value.length;
        // Limit movement range so eyes don't disappear
        const maxMove = 6; 
        const percentage = Math.min(val / 20, 1); // Track first 20 chars
        const moveX = (percentage * maxMove * 2) - maxMove; // -6 to +6
        
        pupils.forEach(pupil => {
            // Keep original Y, move X
            pupil.setAttribute('transform', `translate(${moveX}, 0)`);
        });
    });

    studentInput.addEventListener('focus', () => {
        // Look happy when typing username
        mouth.setAttribute('d', 'M 50 70 Q 60 80 70 70'); // Smile
    });

    // 2. WATCH PASSWORD (COVER EYES)
    passwordInput.addEventListener('focus', () => {
        // Hands go UP (0 because initial transform is handled via CSS or cleared here)
        handsGroup.style.transform = 'translateY(0px)';
        
        // Mouth goes straight/nervous
        mouth.setAttribute('d', 'M 55 75 Q 60 75 65 75');
    });

    passwordInput.addEventListener('blur', () => {
        // Hands go DOWN
        handsGroup.style.transform = 'translateY(120px)';
        
        // Reset mouth
        mouth.setAttribute('d', 'M 50 70 Q 60 80 70 70');
    });
}

// Initialize on load
document.addEventListener('DOMContentLoaded', initAvatarAnimation);
// Re-run whenever auth screen is toggled (in case DOM resets)
const originalToggleAuth = toggleAuth;
toggleAuth = function() {
    originalToggleAuth();
    setTimeout(initAvatarAnimation, 100);
}