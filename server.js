// 1. Load environment variables
require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const app = express();
app.use(express.json());
app.use(cors());
app.use(express.static(__dirname));

const mongoURI = process.env.MONGO_URI;

if (!mongoURI || !process.env.JWT_SECRET) {
    console.error('❌ FATAL ERROR: Missing environment variables.');
    process.exit(1); 
}

mongoose.connect(mongoURI)
    .then(() => console.log('✅ Connected to MongoDB Atlas'))
    .catch(err => console.error('❌ Connection error:', err));

// --- SCHEMAS ---

// 1. Student Schema
const studentSchema = new mongoose.Schema({
    studentNumber: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    firstName: String,
    lastName: String,
    email: String,
    isBlocked: { type: Boolean, default: false },
    hasBoardroomAccess: { type: Boolean, default: false }
});
const Student = mongoose.model('Student', studentSchema);

// 2. Booking Schema
const bookingSchema = new mongoose.Schema({
    room: String,
    date: String,
    endDate: String,
    start: String,
    end: String,
    recurrence: { type: String, enum: ['none', 'daily', 'weekly'], default: 'none' },
    studentNumber: String, // Owner
    firstName: String,
    lastName: String,
    email: String,
    invitedStudents: [{
        studentNumber: String,
        status: { type: String, enum: ['pending', 'accepted', 'declined'], default: 'pending' }
    }],
    timestamp: { type: Date, default: Date.now }
});
const Booking = mongoose.model('Booking', bookingSchema);

// --- MIDDLEWARE ---
const verifyToken = (req, res, next) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Access denied.' });
    try {
        const verified = jwt.verify(token, process.env.JWT_SECRET);
        req.user = verified; 
        next();
    } catch (err) {
        res.status(403).json({ error: 'Invalid token.' });
    }
};

const isAdmin = (req) => req.user && req.user.username === process.env.ADMIN_USER;

// --- ROUTES ---

// Login
app.post('/api/login', async (req, res) => {
    try {
        const { studentNumber, password } = req.body;
        const student = await Student.findOne({ studentNumber });
        if (!student) return res.status(400).json({ error: 'Student not found.' });

        if (student.isBlocked) return res.status(403).json({ error: 'Account blocked. Please contact an administrator.' });

        const validPass = await bcrypt.compare(password, student.password);
        if (!validPass) return res.status(400).json({ error: 'Invalid password.' });

        const token = jwt.sign(
            { 
                studentNumber: student.studentNumber, 
                firstName: student.firstName, 
                lastName: student.lastName, 
                email: student.email,
                hasBoardroomAccess: student.hasBoardroomAccess 
            }, 
            process.env.JWT_SECRET, 
            { expiresIn: '24h' }
        );

        res.json({ 
            token, 
            studentNumber: student.studentNumber,
            hasBoardroomAccess: student.hasBoardroomAccess, 
            student: { firstName: student.firstName, lastName: student.lastName } 
        });
    } catch (err) {
        res.status(500).json({ error: 'Login failed.' });
    }
});

// Register (OPEN REGISTRATION - Whitelist removed)
app.post('/api/register', async (req, res) => {
    try {
        const { studentNumber, password, firstName, lastName, email } = req.body;
        
        // Check if student number is already registered by another user
        const existing = await Student.findOne({ studentNumber });
        if (existing) return res.status(400).json({ error: 'Student number already registered.' });

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newStudent = new Student({
            studentNumber, password: hashedPassword, firstName, lastName, email
        });
        await newStudent.save();
        res.status(201).json({ message: 'Registration successful!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Registration failed.' });
    }
});

// Search Students
app.get('/api/students/search', verifyToken, async (req, res) => {
    try {
        const { q } = req.query;
        if (!q || q.length < 2) return res.json([]); 

        const students = await Student.find({
            studentNumber: { $ne: req.user.studentNumber }, // Exclude self
            $or: [
                { firstName: { $regex: q, $options: 'i' } },
                { lastName: { $regex: q, $options: 'i' } },
                { studentNumber: { $regex: q, $options: 'i' } }
            ]
        }).select('firstName lastName studentNumber -_id').limit(5);

        res.json(students);
    } catch (err) {
        res.status(500).json({ error: 'Search failed' });
    }
});

// Get My Bookings
app.get('/api/my-bookings', verifyToken, async (req, res) => {
    try {
        const bookings = await Booking.find({ 
            $or: [
                { studentNumber: req.user.studentNumber }, // I created it
                { 'invitedStudents.studentNumber': req.user.studentNumber } // I am invited
            ]
        }).sort({ date: 1, start: 1 });
        
        res.json(bookings);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch bookings.' });
    }
});

// Create Booking
app.post('/api/book', verifyToken, async (req, res) => {
    try {
        const { room, date, start, end, recurrence, invitedStudents } = req.body;
        
        // --- SECURITY CHECK START ---
        if (room.includes('Boardroom')) {
            // Re-fetch user to ensure permissions haven't been revoked since login
            const currentUser = await Student.findOne({ studentNumber: req.user.studentNumber });
            if (!currentUser || !currentUser.hasBoardroomAccess) {
                return res.status(403).json({ error: '⛔ Authorization Denied: You do not have access to book the Boardroom.' });
            }
        }
        // --- SECURITY CHECK END ---

        // Convert array of IDs to array of Objects with status
        const invites = (invitedStudents || []).map(num => ({
            studentNumber: num,
            status: 'pending'
        }));

        let bookingEndDate = date;
        if (recurrence !== 'none') {
            const endLimit = new Date(date);
            endLimit.setMonth(endLimit.getMonth() + 3); 
            bookingEndDate = endLimit.toISOString().split('T')[0];
        }

        const potentialConflicts = await Booking.find({
            room: room, start: { $lt: end }, end: { $gt: start }  
        });

        const newStart = new Date(date);
        const newEnd = new Date(bookingEndDate);
        const newDay = newStart.getDay();

        const isConflict = potentialConflicts.some(existing => {
            const exStart = new Date(existing.date);
            const exEnd = new Date(existing.endDate || existing.date);
            const rangesOverlap = (newStart <= exEnd && newEnd >= exStart);
            if (!rangesOverlap) return false;
            if (existing.recurrence === 'daily' || recurrence === 'daily') return true;
            if (existing.recurrence === 'weekly') return exStart.getDay() === newDay;
            if (recurrence === 'weekly') return newDay === exStart.getDay();
            return existing.date === date;
        });

        if (isConflict) return res.status(409).json({ error: 'Collision detected! This slot is taken.' });

        const newBooking = new Booking({ 
            ...req.body, 
            endDate: bookingEndDate,
            studentNumber: req.user.studentNumber,
            firstName: req.user.firstName,
            lastName: req.user.lastName,
            email: req.user.email,
            invitedStudents: invites
        });
        await newBooking.save();
        res.status(200).json({ message: 'Booking saved successfully!' });

    } catch (error) {
        res.status(500).json({ error: 'Failed to save booking' });
    }
});

// Respond to Invite (Accept/Decline)
app.patch('/api/bookings/:id/respond', verifyToken, async (req, res) => {
    try {
        const { status } = req.body; // 'accepted' or 'declined'
        const booking = await Booking.findById(req.params.id);
        
        if (!booking) return res.status(404).json({ error: 'Booking not found' });

        const invite = booking.invitedStudents.find(i => i.studentNumber === req.user.studentNumber);
        
        if (!invite) return res.status(403).json({ error: 'You are not invited to this booking.' });

        invite.status = status;
        await booking.save();

        res.json({ message: `Invitation ${status}` });
    } catch (err) {
        res.status(500).json({ error: 'Update failed' });
    }
});

// Delete Booking (Cancel) - Owner Only
app.delete('/api/bookings/:id', verifyToken, async (req, res) => {
    try {
        const booking = await Booking.findById(req.params.id);
        if (!booking) return res.status(404).json({ error: 'Booking not found' });

        if (req.user.username !== process.env.ADMIN_USER && req.user.studentNumber !== booking.studentNumber) {
            return res.status(403).json({ error: 'Unauthorized. Only the organizer can cancel this event.' });
        }

        await Booking.findByIdAndDelete(req.params.id);
        res.status(200).json({ message: 'Deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Delete failed' });
    }
});

// --- ADMIN ROUTES ---

app.get('/api/admin/users', verifyToken, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    try {
        const users = await Student.find({}, { password: 0 }); 
        res.json(users);
    } catch (err) { res.status(500).json({ error: 'Failed to fetch users' }); }
});

// Admin Add User
app.post('/api/admin/users', verifyToken, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    try {
        const { studentNumber, password, firstName, lastName, email, hasBoardroomAccess } = req.body;
        const existing = await Student.findOne({ studentNumber });
        if (existing) return res.status(400).json({ error: 'Student number exists.' });

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const newStudent = new Student({ 
            studentNumber, 
            password: hashedPassword, 
            firstName, 
            lastName, 
            email,
            hasBoardroomAccess: hasBoardroomAccess || false 
        });
        await newStudent.save();
        res.status(201).json({ message: 'User added.' });
    } catch (err) { res.status(500).json({ error: 'Failed to add user' }); }
});

app.delete('/api/admin/users/:id', verifyToken, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    try {
        await Student.findByIdAndDelete(req.params.id);
        res.json({ message: 'User deleted.' });
    } catch (err) { res.status(500).json({ error: 'Failed to delete user' }); }
});

app.patch('/api/admin/users/:id/block', verifyToken, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    try {
        const user = await Student.findById(req.params.id);
        user.isBlocked = !user.isBlocked; 
        await user.save();
        res.json({ message: user.isBlocked ? 'User blocked' : 'User unblocked' });
    } catch (err) { res.status(500).json({ error: 'Failed to update status' }); }
});

app.patch('/api/admin/users/:id/password', verifyToken, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    try {
        const { newPassword } = req.body;
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);
        await Student.findByIdAndUpdate(req.params.id, { password: hashedPassword });
        res.json({ message: 'Password updated.' });
    } catch (err) { res.status(500).json({ error: 'Failed to reset password' }); }
});

// Admin Toggle Boardroom Access
app.patch('/api/admin/users/:id/boardroom', verifyToken, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: 'Unauthorized' });
    try {
        const user = await Student.findById(req.params.id);
        if (!user) return res.status(404).json({ error: 'User not found' });
        
        user.hasBoardroomAccess = !user.hasBoardroomAccess; 
        await user.save();
        
        res.json({ message: user.hasBoardroomAccess ? 'Boardroom access granted' : 'Boardroom access revoked' });
    } catch (err) { res.status(500).json({ error: 'Failed to update access' }); }
});

app.get('/admin', (req, res) => { res.sendFile(path.join(__dirname, 'admin.html')); });

app.post('/api/admin/login', (req, res) => {
    const { username, password } = req.body;
    if (username === process.env.ADMIN_USER && password === process.env.ADMIN_PASS) {
        const token = jwt.sign({ username }, process.env.JWT_SECRET, { expiresIn: '2h' });
        res.status(200).json({ success: true, token: token });
    } else {
        res.status(401).json({ success: false, message: 'Invalid credentials' });
    }
});

app.get('/api/bookings/:roomName', async (req, res) => {
    try {
        const busySlots = await Booking.find({ room: req.params.roomName });
        res.status(200).json(busySlots);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch' });
    }
});

app.get('/api/admin/bookings', verifyToken, async (req, res) => {
    try {
        const allBookings = await Booking.find().sort({ date: 1, start: 1 });
        res.status(200).json(allBookings);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch' });
    }
});

app.listen(3000, () => console.log('🚀 Server running on port 3000'));