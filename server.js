const express = require('express');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = 1556;

const WEBHOOK = process.env.N8N_WEBHOOK_URL || 'https://n8n.ask-genie.info/webhook/aeon-chat';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.post('/chat', async (req, res) => {
    try {
        const { message, sessionId } = req.body;
        const r = await axios.post(WEBHOOK, { chatInput: message, sessionId }, {
            timeout: 60000,
            headers: { 'Content-Type': 'application/json' }
        });
        res.json({ output: r.data.response || 'ขออภัยค่ะ ฉันไม่ได้รับข้อมูลจากระบบ AEON AI', in_scope: r.data.in_scope });
    } catch (err) {
        console.error('Error:', err.message);
        res.status(500).json({ output: 'ระบบเชื่อมต่อขัดข้อง กรุณาลองใหม่ภายหลัง' });
    }
});

app.listen(PORT, () => console.log(`🚀 AEON Chat: http://localhost:${PORT}`));
