import { useState, useEffect } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import io from 'socket.io-client';

const socket = io('http://localhost:3001');

function App() {
  const [coldStorages, setColdStorages] = useState([]);
  const [temperatures, setTemperatures] = useState({});
  const [alerts, setAlerts] = useState([]);
  const [selectedStorage, setSelectedStorage] = useState(null);
  const [historyData, setHistoryData] = useState([]);
  const [criticalAlerts, setCriticalAlerts] = useState({});
  const [messageQueue, setMessageQueue] = useState([]);
  const [continuousAlerts, setContinuousAlerts] = useState({});
  const [showMessagePanel, setShowMessagePanel] = useState(true);

  useEffect(() => {
    fetch('http://localhost:3001/api/cold-storages')
      .then(res => res.json())
      .then(data => {
        setColdStorages(data);
        if (data.length > 0) {
          setSelectedStorage(data[0].id);
        }
      });
  }, []);

  useEffect(() => {
    fetch('http://localhost:3001/api/message-queue')
      .then(res => res.json())
      .then(data => {
        setMessageQueue(data.messages || []);
      });
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      coldStorages.forEach(storage => {
        fetch(`http://localhost:3001/api/continuous-alert/${storage.id}`)
          .then(res => res.json())
          .then(data => {
            if (data.active) {
              setContinuousAlerts(prev => ({
                ...prev,
                [storage.id]: data
              }));
            } else {
              setContinuousAlerts(prev => {
                const newState = { ...prev };
                delete newState[storage.id];
                return newState;
              });
            }
          })
          .catch(() => {});
      });
    }, 5000);

    return () => clearInterval(interval);
  }, [coldStorages]);

  useEffect(() => {
    socket.on('temperatureUpdate', (data) => {
      setTemperatures(prev => ({
        ...prev,
        [data.cold_storage_id]: data.temperature
      }));
    });

    socket.on('alert', (alert) => {
      setAlerts(prev => [alert, ...prev.slice(0, 19)]);
      
      if (alert.severity === 'critical') {
        if (alert.alert_type !== 'resolved') {
          setCriticalAlerts(prev => ({
            ...prev,
            [alert.cold_storage_id]: true
          }));
        } else {
          setCriticalAlerts(prev => {
            const newState = { ...prev };
            delete newState[alert.cold_storage_id];
            return newState;
          });
        }
      }
    });

    socket.on('messageQueueUpdate', (data) => {
      if (data.action === 'new') {
        setMessageQueue(prev => [data.message, ...prev.slice(0, 49)]);
      } else if (data.action === 'update') {
        setMessageQueue(prev => prev.map(m => 
          m.id === data.message.id ? data.message : m
        ));
      }
    });

    return () => {
      socket.off('temperatureUpdate');
      socket.off('alert');
      socket.off('messageQueueUpdate');
    };
  }, []);

  useEffect(() => {
    if (selectedStorage) {
      fetch(`http://localhost:3001/api/temperature/${selectedStorage}`)
        .then(res => res.json())
        .then(data => {
          const formatted = data.map(d => ({
            ...d,
            time: new Date(d.timestamp).toLocaleTimeString(),
            temperature: d.temperature
          })).reverse();
          setHistoryData(formatted);
        });
    }
  }, [selectedStorage]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (selectedStorage) {
        fetch(`http://localhost:3001/api/temperature/${selectedStorage}`)
          .then(res => res.json())
          .then(data => {
            const formatted = data.map(d => ({
              ...d,
              time: new Date(d.timestamp).toLocaleTimeString(),
              temperature: d.temperature
            })).reverse();
            setHistoryData(formatted);
          });
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [selectedStorage]);

  const getStatusColor = (storage) => {
    if (criticalAlerts[storage.id]) return 'critical';
    const temp = temperatures[storage.id];
    if (temp === undefined) return 'normal';
    if (temp > storage.normalTemp + 5) return 'warning';
    return 'normal';
  };

  const pendingSmsCount = messageQueue.filter(m => m.status === 'pending').length;

  const markAsSent = (msgId) => {
    fetch(`http://localhost:3001/api/message-queue/${msgId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'sent' })
    }).catch(() => {});
  };

  return (
    <div className="dashboard">
      <header className="header">
        <h1>🦐 海鲜冷库温度监控大屏</h1>
        <div className="header-stats">
          <div className={`sms-badge ${pendingSmsCount > 0 ? 'flashing' : ''}`}>
            📱 待发短信: {pendingSmsCount}
          </div>
          <div className="time">{new Date().toLocaleString('zh-CN')}</div>
        </div>
      </header>

      <div className="main-content">
        <div className="left-panel">
          <h2>冷库状态监控</h2>
          <div className="cold-storage-grid">
            {coldStorages.map(storage => {
              const continuousAlert = continuousAlerts[storage.id];
              const isContinuous = continuousAlert && continuousAlert.active;
              
              return (
                <div
                  key={storage.id}
                  className={`cold-storage-card ${getStatusColor(storage)} ${criticalAlerts[storage.id] ? 'flashing' : ''}`}
                  onClick={() => setSelectedStorage(storage.id)}
                >
                  <div className="storage-name">{storage.name}</div>
                  <div className="storage-id">{storage.id}</div>
                  <div className="temperature">
                    {temperatures[storage.id] !== undefined
                      ? `${temperatures[storage.id].toFixed(1)}°C`
                      : '--'}
                  </div>
                  <div className="normal-temp">标准: {storage.normalTemp}°C</div>
                  {isContinuous && (
                    <div className="continuous-alert-badge flashing">
                      ⏰ {continuousAlert.duration_minutes}分钟 | 📱×{continuousAlert.sms_count}
                    </div>
                  )}
                  {isContinuous && continuousAlert.contact && (
                    <div className="contact-info">
                      👤 {continuousAlert.contact.name}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="status-legend">
            <span className="legend-item normal">正常</span>
            <span className="legend-item warning">偏高</span>
            <span className="legend-item critical flashing">严重警报</span>
          </div>
        </div>

        <div className="right-panel">
          <div className="chart-section">
            <h2>温度趋势图 - {coldStorages.find(s => s.id === selectedStorage)?.name || ''}</h2>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={historyData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="time" />
                <YAxis domain={['dataMin - 2', 'dataMax + 2']} />
                <Tooltip />
                <Line type="monotone" dataKey="temperature" stroke="#00d4ff" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="tabs">
            <button 
              className={`tab-btn ${!showMessagePanel ? 'active' : ''}`}
              onClick={() => setShowMessagePanel(false)}
            >
              🚨 警报信息 ({alerts.length})
            </button>
            <button 
              className={`tab-btn ${showMessagePanel ? 'active' : ''}`}
              onClick={() => setShowMessagePanel(true)}
            >
              📱 发信队列 ({messageQueue.length})
            </button>
          </div>

          {!showMessagePanel ? (
            <div className="alert-section">
              <div className="alert-list">
                {alerts.length === 0 ? (
                  <div className="no-alert">暂无警报</div>
                ) : (
                  alerts.map((alert, idx) => (
                    <div key={idx} className={`alert-item ${alert.severity}`}>
                      <div className="alert-icon">
                        {alert.severity === 'critical' && '🔴'}
                        {alert.severity === 'warning' && '🟡'}
                        {alert.severity === 'info' && '🔵'}
                      </div>
                      <div className="alert-message">{alert.message}</div>
                      <div className="alert-temp">{alert.temperature?.toFixed(1)}°C</div>
                      <div className="alert-time-text">{new Date(alert.timestamp).toLocaleTimeString()}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="message-queue-section">
              <div className="message-queue-list">
                {messageQueue.length === 0 ? (
                  <div className="no-alert">暂无短信</div>
                ) : (
                  messageQueue.map((msg, idx) => (
                    <div key={msg.id} className={`message-item ${msg.severity} ${msg.status}`}>
                      <div className="message-header">
                        <span className="message-status">
                          {msg.status === 'pending' ? '⏳ 待发送' : '✅ 已发送'}
                        </span>
                        <span className="message-time">
                          {new Date(msg.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                      <div className="message-title">
                        📱 {msg.contact_name} ({msg.contact_phone})
                      </div>
                      <div className="message-subtitle">
                        🏭 {msg.storage_name} ({msg.cold_storage_id})
                      </div>
                      <div className="message-content">
                        {msg.message.split('\n').slice(0, 5).map((line, i) => (
                          <div key={i}>{line}</div>
                        ))}
                      </div>
                      {msg.status === 'pending' && (
                        <button 
                          className="send-btn"
                          onClick={() => markAsSent(msg.id)}
                        >
                          标记为已发送
                        </button>
                      )}
                      {msg.sent_at && (
                        <div className="sent-time">
                          发送时间: {new Date(msg.sent_at).toLocaleTimeString()}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <style>{`
        * {
          margin: 0;
          padding: 0;
          box-sizing: border-box;
        }

        body {
          font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
          background: linear-gradient(135deg, #0a1628 0%, #1a2a4a 50%, #0d1f3c 100%);
          min-height: 100vh;
          color: #fff;
        }

        .dashboard {
          padding: 20px;
          min-height: 100vh;
        }

        .header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 20px 30px;
          background: rgba(0, 212, 255, 0.1);
          border: 1px solid rgba(0, 212, 255, 0.3);
          border-radius: 10px;
          margin-bottom: 20px;
        }

        .header h1 {
          font-size: 32px;
          background: linear-gradient(90deg, #00d4ff, #00ff88);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          text-shadow: 0 0 30px rgba(0, 212, 255, 0.5);
        }

        .header-stats {
          display: flex;
          align-items: center;
          gap: 20px;
        }

        .sms-badge {
          padding: 8px 16px;
          background: rgba(255, 170, 0, 0.2);
          border: 1px solid #ffaa00;
          border-radius: 20px;
          font-size: 14px;
          font-weight: bold;
          color: #ffaa00;
        }

        .sms-badge.flashing {
          animation: smsFlash 0.5s ease-in-out infinite alternate;
          background: rgba(255, 68, 68, 0.2);
          border-color: #ff4444;
          color: #ff4444;
        }

        @keyframes smsFlash {
          from { opacity: 0.7; }
          to { opacity: 1; }
        }

        .time {
          font-size: 18px;
          color: #00d4ff;
        }

        .main-content {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 20px;
        }

        .left-panel, .right-panel {
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid rgba(0, 212, 255, 0.2);
          border-radius: 10px;
          padding: 20px;
        }

        h2 {
          color: #00d4ff;
          margin-bottom: 20px;
          font-size: 20px;
          border-bottom: 1px solid rgba(0, 212, 255, 0.3);
          padding-bottom: 10px;
        }

        .cold-storage-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 15px;
          margin-bottom: 20px;
        }

        .cold-storage-card {
          background: rgba(0, 212, 255, 0.1);
          border: 2px solid #00d4ff;
          border-radius: 10px;
          padding: 20px;
          text-align: center;
          cursor: pointer;
          transition: all 0.3s ease;
          position: relative;
          overflow: hidden;
        }

        .cold-storage-card:hover {
          transform: translateY(-5px);
          box-shadow: 0 10px 30px rgba(0, 212, 255, 0.3);
        }

        .cold-storage-card.normal {
          border-color: #00ff88;
          background: rgba(0, 255, 136, 0.1);
        }

        .cold-storage-card.warning {
          border-color: #ffaa00;
          background: rgba(255, 170, 0, 0.1);
        }

        .cold-storage-card.critical {
          border-color: #ff4444;
          background: rgba(255, 68, 68, 0.2);
        }

        .cold-storage-card.flashing {
          animation: flash 0.5s ease-in-out infinite alternate;
        }

        @keyframes flash {
          from {
            box-shadow: 0 0 10px rgba(255, 68, 68, 0.5);
          }
          to {
            box-shadow: 0 0 30px rgba(255, 68, 68, 0.9);
          }
        }

        .storage-name {
          font-size: 18px;
          font-weight: bold;
          margin-bottom: 5px;
        }

        .storage-id {
          font-size: 12px;
          color: #888;
          margin-bottom: 10px;
        }

        .temperature {
          font-size: 32px;
          font-weight: bold;
          color: #00d4ff;
          margin-bottom: 5px;
        }

        .normal-temp {
          font-size: 12px;
          color: #666;
        }

        .continuous-alert-badge {
          position: absolute;
          top: 5px;
          right: 5px;
          background: rgba(255, 68, 68, 0.9);
          color: white;
          padding: 4px 8px;
          border-radius: 10px;
          font-size: 11px;
          font-weight: bold;
          white-space: nowrap;
        }

        .contact-info {
          margin-top: 5px;
          padding-top: 5px;
          border-top: 1px solid rgba(255, 68, 68, 0.3);
          font-size: 11px;
          color: #ff6b6b;
        }

        .status-legend {
          display: flex;
          gap: 15px;
          justify-content: center;
        }

        .legend-item {
          padding: 5px 15px;
          border-radius: 5px;
          font-size: 14px;
        }

        .legend-item.normal {
          background: rgba(0, 255, 136, 0.2);
          border: 1px solid #00ff88;
        }

        .legend-item.warning {
          background: rgba(255, 170, 0, 0.2);
          border: 1px solid #ffaa00;
        }

        .legend-item.critical {
          background: rgba(255, 68, 68, 0.2);
          border: 1px solid #ff4444;
        }

        .chart-section {
          margin-bottom: 20px;
        }

        .alert-section {
          max-height: 300px;
          overflow-y: auto;
        }

        .alert-list {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .no-alert {
          text-align: center;
          color: #666;
          padding: 40px;
        }

        .alert-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 12px;
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.05);
          border-left: 4px solid;
        }

        .alert-item.critical {
          border-left-color: #ff4444;
          background: rgba(255, 68, 68, 0.1);
        }

        .alert-item.warning {
          border-left-color: #ffaa00;
          background: rgba(255, 170, 0, 0.1);
        }

        .alert-item.info {
          border-left-color: #00d4ff;
        }

        .alert-message {
          flex: 1;
          font-size: 14px;
        }

        .alert-temp {
          font-weight: bold;
          color: #ff6b6b;
          min-width: 70px;
        }

        .alert-time-text {
          font-size: 12px;
          color: #666;
          min-width: 70px;
        }

        .tabs {
          display: flex;
          gap: 10px;
          margin-bottom: 15px;
        }

        .tab-btn {
          flex: 1;
          padding: 10px 15px;
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid rgba(0, 212, 255, 0.3);
          border-radius: 8px;
          color: #888;
          cursor: pointer;
          font-size: 14px;
          transition: all 0.3s ease;
        }

        .tab-btn.active {
          background: rgba(0, 212, 255, 0.2);
          border-color: #00d4ff;
          color: #00d4ff;
          font-weight: bold;
        }

        .message-queue-section {
          max-height: 300px;
          overflow-y: auto;
        }

        .message-queue-list {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }

        .message-item {
          padding: 15px;
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.05);
          border-left: 4px solid;
        }

        .message-item.critical {
          border-left-color: #ff4444;
          background: rgba(255, 68, 68, 0.1);
        }

        .message-item.warning {
          border-left-color: #ffaa00;
          background: rgba(255, 170, 0, 0.1);
        }

        .message-item.sent {
          opacity: 0.7;
        }

        .message-header {
          display: flex;
          justify-content: space-between;
          margin-bottom: 8px;
        }

        .message-status {
          font-size: 12px;
          font-weight: bold;
        }

        .message-item.pending .message-status {
          color: #ffaa00;
        }

        .message-item.sent .message-status {
          color: #00ff88;
        }

        .message-time {
          font-size: 12px;
          color: #666;
        }

        .message-title {
          font-weight: bold;
          margin-bottom: 4px;
          color: #00d4ff;
        }

        .message-subtitle {
          font-size: 13px;
          color: #aaa;
          margin-bottom: 8px;
        }

        .message-content {
          font-size: 12px;
          color: #ccc;
          line-height: 1.5;
          background: rgba(0, 0, 0, 0.2);
          padding: 8px;
          border-radius: 5px;
          margin-bottom: 10px;
          font-family: monospace;
        }

        .send-btn {
          width: 100%;
          padding: 8px;
          background: linear-gradient(90deg, #00d4ff, #00ff88);
          border: none;
          border-radius: 5px;
          color: #0a1628;
          font-weight: bold;
          cursor: pointer;
          transition: all 0.3s ease;
        }

        .send-btn:hover {
          transform: translateY(-2px);
          box-shadow: 0 5px 15px rgba(0, 212, 255, 0.3);
        }

        .sent-time {
          font-size: 11px;
          color: #00ff88;
          text-align: right;
          margin-top: 5px;
        }

        .flashing {
          animation: textFlash 0.5s ease-in-out infinite alternate;
        }

        @keyframes textFlash {
          from { opacity: 0.6; }
          to { opacity: 1; }
        }
      `}</style>
    </div>
  );
}

export default App;
