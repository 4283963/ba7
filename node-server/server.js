const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const axios = require('axios');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "http://localhost:3000",
    methods: ["GET", "POST"]
  }
});

const PYTHON_SERVICE_URL = 'http://localhost:5001';
const PORT = 3001;

const db = new sqlite3.Database(':memory:');

db.serialize(() => {
  db.run(`CREATE TABLE temperature_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cold_storage_id TEXT,
    temperature REAL,
    timestamp INTEGER
  )`);
});

const coldStorages = [
  { id: 'CS-001', name: '一号冷库', normalTemp: -18 },
  { id: 'CS-002', name: '二号冷库', normalTemp: -20 },
  { id: 'CS-003', name: '三号冷库', normalTemp: -18 },
  { id: 'CS-004', name: '四号冷库', normalTemp: -22 },
  { id: 'CS-005', name: '五号冷库', normalTemp: -18 },
  { id: 'CS-006', name: '六号冷库', normalTemp: -20 },
];

const messageQueue = [];
const messageQueueLock = { locked: false };

const lockQueue = () => {
  while (messageQueueLock.locked) {}
  messageQueueLock.locked = true;
};

const unlockQueue = () => {
  messageQueueLock.locked = false;
};

app.get('/api/cold-storages', (req, res) => {
  res.json(coldStorages);
});

app.get('/api/temperature/:coldStorageId', (req, res) => {
  const { coldStorageId } = req.params;
  const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
  
  db.all(
    'SELECT temperature, timestamp FROM temperature_data WHERE cold_storage_id = ? AND timestamp > ? ORDER BY timestamp DESC',
    [coldStorageId, fiveMinutesAgo],
    (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json(rows);
    }
  );
});

const validateTemperatureData = (data) => {
  if (!data || typeof data !== 'object') {
    return { valid: false, error: 'Invalid data format' };
  }

  const { cold_storage_id, temperature } = data;

  if (!cold_storage_id || typeof cold_storage_id !== 'string' || cold_storage_id.trim() === '') {
    return { valid: false, error: 'Invalid cold_storage_id' };
  }

  if (typeof temperature !== 'number' || isNaN(temperature) || !isFinite(temperature)) {
    return { valid: false, error: 'Invalid temperature value' };
  }

  if (temperature < -100 || temperature > 100) {
    return { valid: false, error: 'Temperature out of reasonable range' };
  }

  return { valid: true };
};

app.post('/api/temperature', (req, res) => {
  const validation = validateTemperatureData(req.body);
  
  if (!validation.valid) {
    console.warn(`[VALIDATION] Rejected invalid data: ${validation.error}`, req.body);
    res.status(400).json({ error: validation.error });
    return;
  }

  const { cold_storage_id, temperature } = req.body;
  const timestamp = Date.now();

  db.run(
    'INSERT INTO temperature_data (cold_storage_id, temperature, timestamp) VALUES (?, ?, ?)',
    [cold_storage_id, temperature, timestamp],
    function(err) {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }

      axios.post(`${PYTHON_SERVICE_URL}/analyze`, {
        cold_storage_id,
        temperature,
        timestamp
      }).catch((error) => {
        console.warn(`[PYTHON] Failed to send data: ${error.message}`);
      });

      io.emit('temperatureUpdate', {
        cold_storage_id,
        temperature,
        timestamp
      });

      res.json({ success: true, id: this.lastID });
    }
  );
});

app.post('/api/alert', (req, res) => {
  const { cold_storage_id, alert_type, message, severity, temperature } = req.body;
  
  io.emit('alert', {
    cold_storage_id,
    alert_type,
    message,
    severity,
    temperature,
    timestamp: Date.now()
  });

  res.json({ success: true });
});

app.post('/api/message-queue', (req, res) => {
  const message = req.body;
  
  lockQueue();
  try {
    messageQueue.unshift(message);
    if (messageQueue.length > 100) {
      messageQueue.length = 100;
    }
  } finally {
    unlockQueue();
  }
  
  io.emit('messageQueueUpdate', {
    action: 'new',
    message: message
  });
  
  console.log(`[MESSAGE QUEUE] New message for ${message.cold_storage_id} to ${message.contact_name} ${message.contact_phone}`);
  
  res.json({ success: true });
});

app.get('/api/message-queue', (req, res) => {
  lockQueue();
  let queueData;
  try {
    queueData = [...messageQueue];
  } finally {
    unlockQueue();
  }
  
  res.json({
    count: queueData.length,
    pending_count: queueData.filter(m => m.status === 'pending').length,
    messages: queueData
  });
});

app.put('/api/message-queue/:id/status', (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  
  lockQueue();
  try {
    const message = messageQueue.find(m => m.id === id);
    if (message) {
      message.status = status || 'sent';
      if (message.status === 'sent') {
        message.sent_at = Date.now();
      }
      message.retry_count = (message.retry_count || 0) + 1;
      
      io.emit('messageQueueUpdate', {
        action: 'update',
        message: message
      });
      
      res.json({ success: true, message });
    } else {
      res.status(404).json({ success: false, error: 'Message not found' });
    }
  } finally {
    unlockQueue();
  }
});

app.get('/api/contacts/:coldStorageId', async (req, res) => {
  const { coldStorageId } = req.params;
  
  try {
    const response = await axios.get(`${PYTHON_SERVICE_URL}/contacts/${coldStorageId}`);
    res.json(response.data);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch contact' });
  }
});

app.get('/api/continuous-alert/:coldStorageId', async (req, res) => {
  const { coldStorageId } = req.params;
  
  try {
    const response = await axios.get(`${PYTHON_SERVICE_URL}/continuous-alert/${coldStorageId}`);
    res.json(response.data);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch alert status' });
  }
});

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

const deleteOldData = () => {
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  db.run('DELETE FROM temperature_data WHERE timestamp < ?', [oneHourAgo]);
};

setInterval(deleteOldData, 5 * 60 * 1000);

const simulateTemperatureData = () => {
  coldStorages.forEach(storage => {
    const baseTemp = storage.normalTemp;
    const randomVariation = (Math.random() - 0.5) * 4;
    const temperature = baseTemp + randomVariation;

    db.run(
      'INSERT INTO temperature_data (cold_storage_id, temperature, timestamp) VALUES (?, ?, ?)',
      [storage.id, temperature, Date.now()],
      function(err) {
        if (!err) {
          axios.post(`${PYTHON_SERVICE_URL}/analyze`, {
            cold_storage_id: storage.id,
            temperature,
            timestamp: Date.now()
          }).catch(() => {});

          io.emit('temperatureUpdate', {
            cold_storage_id: storage.id,
            temperature,
            timestamp: Date.now()
          });
        }
      }
    );
  });
};

setInterval(simulateTemperatureData, 1000);

server.listen(PORT, () => {
  console.log(`Node.js server running on port ${PORT}`);
  console.log(`Simulating temperature data every second...`);
});
