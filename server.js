const express = require('express');
const axios = require('axios');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const session = require('express-session');
const QRCode = require('qrcode');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const fs = require('fs');

const app = express();
const PORT = 1556;

// ============ Configuration ============
const cfg = {
    WEBHOOK: process.env.N8N_WEBHOOK_URL || 'https://n8n.ask-genie.info/webhook/aeon-chat',
    SECRET: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    ADMIN_EMAIL: process.env.ADMIN_EMAIL || 'admin@aeon.co.th',
    ADMIN_PASS: process.env.ADMIN_PASSWORD || 'AeonAdmin2026!',
    GMAIL_USER: process.env.GMAIL_USER || '',
    GMAIL_PASS: process.env.GMAIL_APP_PASSWORD || '',
    BASE_URL: process.env.BASE_URL || `http://localhost:${PORT}`,
    TOKEN_TTL: 24 // hours
};

// ============ JSON File Database ============
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'users.json');

function initDB() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(DB_FILE)) writeDB({ users: [] });
}
function readDB() {
    try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
    catch { return { users: [] }; }
}
function writeDB(d) { fs.writeFileSync(DB_FILE, JSON.stringify(d, null, 2), 'utf8'); }

// ============ Middleware ============
app.use(session({
    secret: cfg.SECRET, resave: false, saveUninitialized: false,
    cookie: { maxAge: 24 * 60 * 60 * 1000, httpOnly: true }
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

function requireAuth(req, res, next) {
    if (!req.session.user) return res.redirect('/login');
    next();
}
function requireAdminAPI(req, res, next) {
    if (!req.session.user || req.session.user.role !== 'admin')
        return res.status(401).json({ error: 'Unauthorized' });
    next();
}

// ============ Page Routes ============
app.get('/login', (req, res) => {
    if (req.session.user) return res.redirect('/');
    res.sendFile(path.join(__dirname, 'login.html'));
});
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'admin.html')));
app.get('/', requireAuth, (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/logout', (req, res) => { req.session.destroy(); res.redirect('/login'); });

// ============ Auth API ============
app.get('/api/auth/status', (req, res) => {
    res.json({ isLoggedIn: !!req.session.user, user: req.session.user || null });
});

app.post('/api/admin/login', (req, res) => {
    const { email, password } = req.body;
    if (email === cfg.ADMIN_EMAIL && password === cfg.ADMIN_PASS) {
        req.session.user = { email, role: 'admin', displayName: 'Admin' };
        return res.json({ success: true });
    }
    res.status(401).json({ error: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' });
});

app.get('/auth/verify/:token', (req, res) => {
    const db = readDB();
    const user = db.users.find(u => u.inviteToken === req.params.token);
    if (!user) return res.redirect('/login?error=invalid');
    if (new Date(user.tokenExpiresAt) < new Date()) return res.redirect('/login?error=expired');

    user.status = 'active';
    user.lastLogin = new Date().toISOString();
    writeDB(db);

    req.session.user = {
        id: user.id, email: user.email,
        displayName: user.displayName || user.email.split('@')[0], role: 'user'
    };
    res.redirect('/');
});

// ============ Admin API ============
app.get('/api/admin/users', requireAdminAPI, (req, res) => {
    const db = readDB();
    res.json(db.users.map(u => ({
        id: u.id, email: u.email, displayName: u.displayName,
        status: u.status, createdAt: u.createdAt,
        lastLogin: u.lastLogin, tokenExpiresAt: u.tokenExpiresAt
    })));
});

app.post('/api/admin/invite', requireAdminAPI, async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'กรุณากรอกอีเมล' });

    const token = crypto.randomBytes(32).toString('hex');
    const inviteUrl = `${cfg.BASE_URL}/auth/verify/${token}`;
    const expiresAt = new Date(Date.now() + cfg.TOKEN_TTL * 3600000).toISOString();

    const db = readDB();
    const idx = db.users.findIndex(u => u.email === email);
    const userData = {
        id: idx >= 0 ? db.users[idx].id : Date.now().toString(),
        email, displayName: email.split('@')[0], status: 'pending',
        inviteToken: token, tokenExpiresAt: expiresAt,
        createdAt: idx >= 0 ? db.users[idx].createdAt : new Date().toISOString(),
        lastLogin: idx >= 0 ? db.users[idx].lastLogin : null
    };
    if (idx >= 0) db.users[idx] = userData; else db.users.push(userData);
    writeDB(db);

    const qrDataUrl = await QRCode.toDataURL(inviteUrl, { width: 300, margin: 2 });

    // Send email
    let emailSent = false;
    if (cfg.GMAIL_USER && cfg.GMAIL_PASS) {
        try {
            const transporter = nodemailer.createTransport({
                service: 'gmail', auth: { user: cfg.GMAIL_USER, pass: cfg.GMAIL_PASS }
            });
            const qrBase64 = qrDataUrl.split(',')[1];
            await transporter.sendMail({
                from: `"AEON Chat System" <${cfg.GMAIL_USER}>`, to: email,
                subject: '🔐 คุณได้รับเชิญเข้าร่วม AEON Chat System',
                html: buildEmailHTML(inviteUrl),
                attachments: [{ filename: 'qrcode.png', content: Buffer.from(qrBase64, 'base64'), cid: 'qrcode' }]
            });
            emailSent = true;
        } catch (err) { console.error('Email error:', err.message); }
    }
    res.json({ success: true, emailSent, qrCode: qrDataUrl, inviteUrl, expiresAt });
});

app.post('/api/admin/revoke/:id', requireAdminAPI, (req, res) => {
    const db = readDB();
    db.users = db.users.filter(u => u.id !== req.params.id);
    writeDB(db);
    res.json({ success: true });
});

app.post('/api/admin/resend/:id', requireAdminAPI, async (req, res) => {
    const db = readDB();
    const user = db.users.find(u => u.id === req.params.id);
    if (!user) return res.status(404).json({ error: 'ไม่พบผู้ใช้' });

    const token = crypto.randomBytes(32).toString('hex');
    const inviteUrl = `${cfg.BASE_URL}/auth/verify/${token}`;
    user.inviteToken = token;
    user.tokenExpiresAt = new Date(Date.now() + cfg.TOKEN_TTL * 3600000).toISOString();
    user.status = 'pending';
    writeDB(db);

    const qrDataUrl = await QRCode.toDataURL(inviteUrl, { width: 300, margin: 2 });
    let emailSent = false;
    if (cfg.GMAIL_USER && cfg.GMAIL_PASS) {
        try {
            const transporter = nodemailer.createTransport({
                service: 'gmail', auth: { user: cfg.GMAIL_USER, pass: cfg.GMAIL_PASS }
            });
            const qrBase64 = qrDataUrl.split(',')[1];
            await transporter.sendMail({
                from: `"AEON Chat System" <${cfg.GMAIL_USER}>`, to: user.email,
                subject: '🔐 AEON Chat - ส่งคำเชิญใหม่',
                html: buildEmailHTML(inviteUrl),
                attachments: [{ filename: 'qrcode.png', content: Buffer.from(qrBase64, 'base64'), cid: 'qrcode' }]
            });
            emailSent = true;
        } catch (err) { console.error('Email error:', err.message); }
    }
    res.json({ success: true, emailSent, qrCode: qrDataUrl, inviteUrl });
});

// ============ Chat Route (Protected) ============
app.post('/chat', requireAuth, async (req, res) => {
    try {
        const { message, sessionId } = req.body;
        const payload = { chatInput: message, sessionId: sessionId || uuidv4() };
        const r = await axios.post(cfg.WEBHOOK, payload, {
            timeout: 60000, headers: { 'Content-Type': 'application/json' }
        });
        res.json({ output: r.data.response || 'ขออภัยค่ะ ฉันไม่ได้รับข้อมูลจากระบบ AEON AI', in_scope: r.data.in_scope });
    } catch (err) {
        console.error('Error:', err.message);
        res.status(500).json({ output: 'ระบบเชื่อมต่อขัดข้อง กรุณาลองใหม่ภายหลัง' });
    }
});

// ============ Email Template ============
function buildEmailHTML(url) {
    return `<div style="font-family:'Kanit',Arial,sans-serif;max-width:500px;margin:0 auto;background:#f8f9fa;padding:30px;border-radius:16px;">
    <div style="text-align:center;margin-bottom:24px;">
        <img src="https://www.aeon.co.th/aeon/application/common/images/fav/CI-Logo-512x512.png" alt="AEON" style="height:60px;">
    </div>
    <div style="background:white;padding:30px;border-radius:12px;box-shadow:0 2px 10px rgba(0,0,0,0.08);">
        <h2 style="color:#4B248B;text-align:center;margin-bottom:16px;">คุณได้รับเชิญเข้าร่วม<br>AEON Chat System</h2>
        <p style="color:#666;text-align:center;font-size:14px;">สแกน QR Code ด้านล่าง หรือคลิกลิงก์เพื่อเข้าสู่ระบบ</p>
        <div style="text-align:center;margin:24px 0;"><img src="cid:qrcode" alt="QR Code" style="width:200px;height:200px;"></div>
        <div style="text-align:center;">
            <a href="${url}" style="display:inline-block;background:#4B248B;color:white;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:bold;font-size:14px;">คลิกเพื่อเข้าสู่ระบบ</a>
        </div>
        <p style="color:#999;text-align:center;font-size:12px;margin-top:20px;">ลิงก์นี้จะหมดอายุใน 24 ชั่วโมง</p>
    </div></div>`;
}

// ============ Start ============
initDB();
app.listen(PORT, () => {
    console.log(`🚀 AEON System Online: http://localhost:${PORT}`);
    console.log(`👑 Admin: ${cfg.ADMIN_EMAIL}`);
    console.log(`📧 Gmail: ${cfg.GMAIL_USER || 'Not configured'}`);
});