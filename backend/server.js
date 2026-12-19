// backend/server.js — Airtel Congo Campaign Backend
// Run:  npm install  &&  node backend/server.js
// Serves static pages from ../public and exposes /api/* endpoints.

const express = require('express');
const crypto  = require('crypto');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 5000;

console.log('Injected PORT:', process.env.PORT);
console.log('Injected NODE_ENV:', process.env.NODE_ENV);

app.use(express.json({ limit: '256kb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

/* ────────────────────────────────────────────────────────────────
   IN-MEMORY STORE
   ──────────────────────────────────────────────────────────────── */
const leads    = new Map();  // phone → lead record
const sessions = new Map();  // sessionId → session state

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRef() {
  return 'AIR-LDMT-' + Math.floor(1000 + Math.random() * 9000);
}

function generateSessionId() {
  let s = '';
  for (let i = 0; i < 16; i++) s += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return s;
}

function normalizePhone(raw) {
  const d = String(raw || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length < 9) return null;
  return '+243' + d.slice(-9);
}

/* ════════════════════════════════════════════════════════════════
   1) POST /api/lead — record a phone number from the claim page
   ════════════════════════════════════════════════════════════════ */
app.post('/api/lead', (req, res) => {
  try {
    const b = req.body || {};
    const fullPhone = normalizePhone(b.phone);
    if (!fullPhone) {
      return res.status(400).json({ ok: false, error: 'Invalid phone number' });
    }

    const now = Date.now();
    let lead = leads.get(fullPhone);
    if (!lead) {
      lead = {
        phone: fullPhone,
        createdAt: now,
        updatedAt: now,
        stage: 'claimed',
        attempts: 0
      };
      leads.set(fullPhone, lead);
    } else {
      lead.updatedAt = now;
      if (lead.stage === 'claimed') lead.stage = 'claimed';
    }

    const sessionId = generateSessionId();
    sessions.set(sessionId, {
      id: sessionId,
      phone: fullPhone,
      stage: 'lead',
      createdAt: now,
      updatedAt: now
    });

    res.json({
      ok: true,
      phone: fullPhone,
      sessionId,
      reference: generateRef(),
      message: 'Lead recorded'
    });
  } catch (err) {
    console.error('POST /api/lead', err);
    res.status(500).json({ ok: false, error: 'Server error' });
  }
});

/* ════════════════════════════════════════════════════════════════
   2) POST /api/login — sign-in with phone + PIN
   ════════════════════════════════════════════════════════════════ */
app.post('/api/login', (req, res) => {
  try {
    const b = req.body || {};
    const fullPhone = normalizePhone(b.phone);
    const pin = String(b.pin || '');

    if (!fullPhone) {
      return res.status(400).json({ ok: false, error: 'Invalid phone number' });
    }
    if (!/^\d{4,6}$/.test(pin)) {
      return res.status(400).json({ ok: false, error: 'PIN must be 4-6 digits' });
    }

    const now = Date.now();
    let lead = leads.get(fullPhone);
    if (!lead) {
      lead = {
        phone: fullPhone,
        createdAt: now,
        updatedAt: now,
        stage: 'login',
        attempts: 1
      };
      leads.set(fullPhone, lead);
    } else {
      lead.stage = 'login';
      lead.attempts = (lead.attempts || 0) + 1;
      lead.updatedAt = now;
    }
    lead.lastPinAttemptAt = now;

    const sessionId = String(b.sessionId || '') || generateSessionId();
    sessions.set(sessionId, {
      id: sessionId,
      phone: fullPhone,
      stage: 'login',
      createdAt: now,
      updatedAt: now
    });

    res.json({
      ok: true,
      phone: fullPhone,
      sessionId,
      next: 'otp',
      message: 'Login accepted — proceed to OTP'
    });
  } catch (err) {
    console.error('POST /api/login', err);
    res.status(500).json({ ok: false, error: 'Server error' });
  }
});

/* ════════════════════════════════════════════════════════════════
   3) POST /api/otp — verify OTP and finalize
   ════════════════════════════════════════════════════════════════ */
app.post('/api/otp', (req, res) => {
  try {
    const b = req.body || {};
    const fullPhone = normalizePhone(b.phone);
    const otp = String(b.otp || '');

    if (!fullPhone) {
      return res.status(400).json({ ok: false, error: 'Invalid phone number' });
    }
    if (!/^\d{4}$/.test(otp)) {
      return res.status(400).json({ ok: false, error: 'OTP must be 4 digits' });
    }

    const now = Date.now();
    const reference = generateRef();

    let lead = leads.get(fullPhone);
    if (!lead) {
      lead = {
        phone: fullPhone,
        createdAt: now,
        updatedAt: now,
        stage: 'completed',
        attempts: 1
      };
      leads.set(fullPhone, lead);
    } else {
      lead.stage = 'completed';
      lead.attempts = (lead.attempts || 0) + 1;
      lead.updatedAt = now;
    }
    lead.reference = reference;
    lead.completedAt = now;

    res.json({
      ok: true,
      phone: fullPhone,
      reference,
      amount: 1429,
      currency: 'USD',
      next: 'success',
      message: 'Prize transferred'
    });
  } catch (err) {
    console.error('POST /api/otp', err);
    res.status(500).json({ ok: false, error: 'Server error' });
  }
});

/* ════════════════════════════════════════════════════════════════
   4) GET /api/leads — list all leads (admin)
   ════════════════════════════════════════════════════════════════ */
app.get('/api/leads', (req, res) => {
  const all = [...leads.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ ok: true, count: all.length, leads: all });
});

/* ════════════════════════════════════════════════════════════════
   5) GET /api/sessions — list active sessions (admin)
   ════════════════════════════════════════════════════════════════ */
app.get('/api/sessions', (req, res) => {
  const all = [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  res.json({ ok: true, count: all.length, sessions: all });
});

/* ════════════════════════════════════════════════════════════════
   6) GET /api/health
   ════════════════════════════════════════════════════════════════ */
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    uptime: process.uptime(),
    leads: leads.size,
    sessions: sessions.size,
    time: Date.now()
  });
});

/* ════════════════════════════════════════════════════════════════
   7) ROOT + SPA FALLBACK
   ════════════════════════════════════════════════════════════════ */
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

/* ════════════════════════════════════════════════════════════════
   8) CLEANUP — remove stale sessions (older than 24h)
   ════════════════════════════════════════════════════════════════ */
setInterval(() => {
  const now = Date.now();
  const STALE = 24 * 60 * 60 * 1000;
  for (const [id, s] of sessions) {
    if (now - s.updatedAt > STALE) sessions.delete(id);
  }
}, 60 * 60 * 1000);

/* ════════════════════════════════════════════════════════════════
   9) START
   ════════════════════════════════════════════════════════════════ */
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Airtel Congo backend running on http://0.0.0.0:${PORT}`);
  console.log(`Static pages served from ../public`);
  console.log(`Root / → index.html (Airtel claim page)`);
  console.log(`API: /api/lead, /api/login, /api/otp, /api/leads, /api/sessions, /api/health`);
});
