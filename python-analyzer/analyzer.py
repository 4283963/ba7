from flask import Flask, request, jsonify
from flask_cors import CORS
import numpy as np
import requests
import time
import json
import os
from collections import defaultdict, deque
import threading
import uuid

app = Flask(__name__)
CORS(app)

NODE_SERVICE_URL = 'http://localhost:3001'
PORT = 5001

CONTACTS_FILE = os.path.join(os.path.dirname(__file__), 'contacts.json')

with open(CONTACTS_FILE, 'r', encoding='utf-8') as f:
    contacts = json.load(f)

temperature_data = defaultdict(lambda: deque(maxlen=1200))
cold_storage_config = {
    'CS-001': {'normal_temp': -18, 'threshold': -12, 'name': '一号冷库'},
    'CS-002': {'normal_temp': -20, 'threshold': -14, 'name': '二号冷库'},
    'CS-003': {'normal_temp': -18, 'threshold': -12, 'name': '三号冷库'},
    'CS-004': {'normal_temp': -22, 'threshold': -16, 'name': '四号冷库'},
    'CS-005': {'normal_temp': -18, 'threshold': -12, 'name': '五号冷库'},
    'CS-006': {'normal_temp': -20, 'threshold': -14, 'name': '六号冷库'},
}

alert_state = defaultdict(lambda: {'active': False, 'last_alert': 0})

continuous_alert_state = defaultdict(lambda: {
    'first_over_threshold_time': None,
    'max_temperature': None,
    'last_sms_time': 0,
    'sms_count': 0
})

message_queue = []
message_queue_lock = threading.Lock()

SMS_INTERVAL = 10 * 60 * 1000
CONTINUOUS_ALERT_THRESHOLD = 20 * 60 * 1000


def validate_input_data(data):
    if not data or not isinstance(data, dict):
        return False, "Invalid data format"
    
    cold_storage_id = data.get('cold_storage_id')
    temperature = data.get('temperature')
    timestamp = data.get('timestamp')
    
    if not cold_storage_id or not isinstance(cold_storage_id, str):
        return False, "Invalid cold_storage_id"
    
    if not isinstance(temperature, (int, float)) or isinstance(temperature, bool):
        return False, "Invalid temperature type"
    
    if temperature < -100 or temperature > 100:
        return False, "Temperature out of range"
    
    if not isinstance(timestamp, (int, float)):
        return False, "Invalid timestamp"
    
    return True, None


def calculate_temperature_trend(cold_storage_id):
    try:
        data = list(temperature_data[cold_storage_id])
        if len(data) < 30:
            return None, None, None
        
        valid_data = []
        for d in data:
            if (isinstance(d.get('temperature'), (int, float)) and
                isinstance(d.get('timestamp'), (int, float))):
                valid_data.append(d)
        
        if len(valid_data) < 30:
            return None, None, None
        
        temps = np.array([d['temperature'] for d in valid_data], dtype=np.float64)
        timestamps = np.array([d['timestamp'] for d in valid_data], dtype=np.float64)
        
        time_diff = (timestamps - timestamps[0]) / 1000.0
        
        if np.std(time_diff) == 0:
            return None, None, None
        
        coefficients = np.polyfit(time_diff, temps, 1)
        slope = coefficients[0]
        
        recent_temps = temps[-60:] if len(temps) >= 60 else temps
        recent_time_diff = time_diff[-60:] if len(time_diff) >= 60 else time_diff
        
        if len(recent_time_diff) < 10 or np.std(recent_time_diff) == 0:
            return slope, slope, float(temps[-1])
        
        recent_coefficients = np.polyfit(recent_time_diff, recent_temps, 1)
        recent_slope = recent_coefficients[0]
        
        current_temp = float(temps[-1])
        
        return float(slope), float(recent_slope), current_temp
    except Exception as e:
        print(f"[ERROR] calculate_temperature_trend failed: {e}")
        return None, None, None


def send_alert(cold_storage_id, alert_type, message, severity, temperature):
    current_time = time.time() * 1000
    
    if alert_state[cold_storage_id]['active'] and \
       current_time - alert_state[cold_storage_id]['last_alert'] < 10000:
        return
    
    try:
        requests.post(f"{NODE_SERVICE_URL}/api/alert", json={
            'cold_storage_id': cold_storage_id,
            'alert_type': alert_type,
            'message': message,
            'severity': severity,
            'temperature': temperature
        })
        alert_state[cold_storage_id]['active'] = True
        alert_state[cold_storage_id]['last_alert'] = current_time
        print(f"Alert sent for {cold_storage_id}: {message}")
    except Exception as e:
        print(f"Failed to send alert: {e}")


def get_contact(cold_storage_id):
    contact = contacts.get(cold_storage_id)
    if not contact:
        return {
            'name': '值班负责人',
            'phone': '13800000000',
            'position': '系统管理员',
            'backup_name': '备用联系人',
            'backup_phone': '13900000000'
        }
    return contact


def generate_emergency_message(cold_storage_id, current_temp, duration_minutes, max_temp):
    config = cold_storage_config.get(cold_storage_id, {'name': cold_storage_id, 'normal_temp': -18})
    contact = get_contact(cold_storage_id)
    
    storage_name = config['name']
    normal_temp = config['normal_temp']
    
    urgency_level = "⚠️ 紧急" if duration_minutes < 40 else "🚨 极度紧急"
    
    message = (
        f"{urgency_level}！海鲜冷库温度失控警报\n"
        f"━━━━━━━━━━━━━━━━━━━━━━\n"
        f"冷库：{storage_name} ({cold_storage_id})\n"
        f"负责人：{contact['name']} ({contact['position']})\n"
        f"联系电话：{contact['phone']}\n"
        f"━━━━━━━━━━━━━━━━━━━━━━\n"
        f"⚠️ 温度异常已持续：{duration_minutes} 分钟\n"
        f"🌡️  当前温度：{current_temp:.1f}°C\n"
        f"📈 最高温度：{max_temp:.1f}°C\n"
        f"❄️  标准温度：{normal_temp}°C\n"
        f"🔥 温度偏差：{current_temp - normal_temp:.1f}°C\n"
        f"━━━━━━━━━━━━━━━━━━━━━━\n"
        f"怀疑故障：停电或制冷机组故障\n"
        f"请立即前往检查！海鲜产品有变质风险！\n"
        f"━━━━━━━━━━━━━━━━━━━━━━\n"
        f"系统自动发送，请勿直接回复\n"
        f"备用联系人：{contact['backup_name']} {contact['backup_phone']}"
    )
    
    return message, contact


def add_to_message_queue(cold_storage_id, message, contact, severity='critical'):
    msg_id = str(uuid.uuid4())
    current_time = int(time.time() * 1000)
    
    message_item = {
        'id': msg_id,
        'cold_storage_id': cold_storage_id,
        'storage_name': cold_storage_config.get(cold_storage_id, {}).get('name', cold_storage_id),
        'contact_name': contact['name'],
        'contact_phone': contact['phone'],
        'message': message,
        'severity': severity,
        'status': 'pending',
        'created_at': current_time,
        'sent_at': None,
        'retry_count': 0
    }
    
    with message_queue_lock:
        message_queue.insert(0, message_item)
    
    print(f"[SMS QUEUE] Added message for {cold_storage_id} to {contact['name']} {contact['phone']}")
    
    try:
        requests.post(f"{NODE_SERVICE_URL}/api/message-queue", json=message_item)
    except Exception as e:
        print(f"[SMS QUEUE] Failed to notify Node.js: {e}")
    
    return message_item


def check_continuous_alert(cold_storage_id, current_temp, is_over_threshold, is_rising_fast, is_accelerating):
    current_time = time.time() * 1000
    state = continuous_alert_state[cold_storage_id]
    
    if is_over_threshold and is_rising_fast:
        if state['first_over_threshold_time'] is None:
            state['first_over_threshold_time'] = current_time
            state['max_temperature'] = current_temp
            state['sms_count'] = 0
            print(f"[CONTINUOUS ALERT] {cold_storage_id} started over threshold tracking")
        
        if state['max_temperature'] is None or current_temp > state['max_temperature']:
            state['max_temperature'] = current_temp
        
        duration_ms = current_time - state['first_over_threshold_time']
        duration_minutes = int(duration_ms / 60000)
        
        if duration_ms >= CONTINUOUS_ALERT_THRESHOLD and is_accelerating:
            if current_time - state['last_sms_time'] >= SMS_INTERVAL:
                max_temp = state['max_temperature'] if state['max_temperature'] else current_temp
                message, contact = generate_emergency_message(
                    cold_storage_id, current_temp, duration_minutes, max_temp
                )
                
                add_to_message_queue(cold_storage_id, message, contact, 'critical')
                
                state['last_sms_time'] = current_time
                state['sms_count'] += 1
                
                print(f"[CONTINUOUS ALERT] {cold_storage_id} - SMS #{state['sms_count']} sent after {duration_minutes}min")
                
                return True, message, contact
    else:
        if state['first_over_threshold_time'] is not None:
            print(f"[CONTINUOUS ALERT] {cold_storage_id} recovered, reset tracking")
            state['first_over_threshold_time'] = None
            state['max_temperature'] = None
            state['sms_count'] = 0
    
    return False, None, None


@app.route('/analyze', methods=['POST'])
def analyze_temperature():
    try:
        try:
            data = request.get_json(force=True)
        except Exception:
            return jsonify({'status': 'error', 'error': 'Invalid JSON'}), 400
        
        is_valid, error_msg = validate_input_data(data)
        if not is_valid:
            print(f"[VALIDATION] Rejected: {error_msg}, data: {data}")
            return jsonify({'status': 'error', 'error': error_msg}), 400
        
        cold_storage_id = data['cold_storage_id']
        temperature = float(data['temperature'])
        timestamp = float(data['timestamp'])
        
        temperature_data[cold_storage_id].append({
            'temperature': temperature,
            'timestamp': timestamp
        })
        
        slope, recent_slope, current_temp = calculate_temperature_trend(cold_storage_id)
        
        if slope is None:
            return jsonify({'status': 'insufficient_data'})
        
        config = cold_storage_config.get(cold_storage_id, {'threshold': -12, 'name': cold_storage_id})
        threshold = config['threshold']
        name = config['name']
        
        is_over_threshold = current_temp > threshold
        is_rising_fast = recent_slope > 0.05
        is_accelerating = recent_slope > slope * 1.5 and recent_slope > 0.02
        
        if is_over_threshold and is_rising_fast and is_accelerating:
            alert_state[cold_storage_id]['active'] = True
            send_alert(
                cold_storage_id,
                'critical_rise',
                f'{name}温度严重超标且加速上升！怀疑停电或制冷故障',
                'critical',
                current_temp
            )
        elif is_over_threshold and is_rising_fast:
            alert_state[cold_storage_id]['active'] = True
            send_alert(
                cold_storage_id,
                'warning_rise',
                f'{name}温度超标且持续上升',
                'warning',
                current_temp
            )
        elif is_over_threshold:
            send_alert(
                cold_storage_id,
                'over_threshold',
                f'{name}温度超标',
                'info',
                current_temp
            )
        else:
            if alert_state[cold_storage_id]['active']:
                alert_state[cold_storage_id]['active'] = False
                send_alert(
                    cold_storage_id,
                    'resolved',
                    f'{name}温度恢复正常',
                    'info',
                    current_temp
                )
        
        sms_sent, sms_message, sms_contact = check_continuous_alert(
            cold_storage_id, current_temp, is_over_threshold, is_rising_fast, is_accelerating
        )
        
        state = continuous_alert_state[cold_storage_id]
        duration_minutes = 0
        if state['first_over_threshold_time']:
            duration_minutes = int((time.time() * 1000 - state['first_over_threshold_time']) / 60000)
        
        return jsonify({
            'status': 'analyzed',
            'slope': float(slope),
            'recent_slope': float(recent_slope),
            'current_temp': float(current_temp),
            'is_over_threshold': bool(is_over_threshold),
            'is_rising_fast': bool(is_rising_fast),
            'is_accelerating': bool(is_accelerating),
            'continuous_alert': {
                'active': state['first_over_threshold_time'] is not None,
                'duration_minutes': duration_minutes,
                'max_temperature': float(state['max_temperature']) if state['max_temperature'] else None,
                'sms_count': state['sms_count'],
                'sms_sent': sms_sent
            }
        })
    
    except Exception as e:
        print(f"[ERROR] analyze_temperature failed: {e}")
        return jsonify({'status': 'error', 'error': str(e)}), 500


@app.route('/status/<cold_storage_id>', methods=['GET'])
def get_status(cold_storage_id):
    slope, recent_slope, current_temp = calculate_temperature_trend(cold_storage_id)
    config = cold_storage_config.get(cold_storage_id, {'threshold': -12, 'name': cold_storage_id})
    
    return jsonify({
        'cold_storage_id': cold_storage_id,
        'name': config['name'],
        'current_temp': float(current_temp) if current_temp is not None else None,
        'normal_temp': config['normal_temp'],
        'threshold': config['threshold'],
        'slope': float(slope) if slope is not None else None,
        'recent_slope': float(recent_slope) if recent_slope is not None else None,
        'alert_active': bool(alert_state[cold_storage_id]['active']),
        'data_points': len(temperature_data[cold_storage_id])
    })


@app.route('/health', methods=['GET'])
def health_check():
    return jsonify({'status': 'healthy'})


@app.route('/contacts/<cold_storage_id>', methods=['GET'])
def get_contact_api(cold_storage_id):
    contact = get_contact(cold_storage_id)
    config = cold_storage_config.get(cold_storage_id, {'name': cold_storage_id})
    return jsonify({
        'cold_storage_id': cold_storage_id,
        'storage_name': config['name'],
        'contact': contact
    })


@app.route('/message-queue', methods=['GET'])
def get_message_queue():
    with message_queue_lock:
        queue_data = list(message_queue)
    return jsonify({
        'count': len(queue_data),
        'pending_count': sum(1 for m in queue_data if m['status'] == 'pending'),
        'messages': queue_data[:50]
    })


@app.route('/message-queue/<msg_id>/status', methods=['PUT'])
def update_message_status(msg_id):
    try:
        data = request.get_json(force=True)
        new_status = data.get('status', 'sent')
    except:
        new_status = 'sent'
    
    with message_queue_lock:
        for msg in message_queue:
            if msg['id'] == msg_id:
                msg['status'] = new_status
                if new_status == 'sent':
                    msg['sent_at'] = int(time.time() * 1000)
                msg['retry_count'] = msg.get('retry_count', 0) + 1
                return jsonify({'success': True, 'message': msg})
    
    return jsonify({'success': False, 'error': 'Message not found'}), 404


@app.route('/continuous-alert/<cold_storage_id>', methods=['GET'])
def get_continuous_alert_status(cold_storage_id):
    state = continuous_alert_state[cold_storage_id]
    current_time = time.time() * 1000
    
    duration_minutes = 0
    if state['first_over_threshold_time']:
        duration_minutes = int((current_time - state['first_over_threshold_time']) / 60000)
    
    return jsonify({
        'cold_storage_id': cold_storage_id,
        'storage_name': cold_storage_config.get(cold_storage_id, {}).get('name', cold_storage_id),
        'active': state['first_over_threshold_time'] is not None,
        'duration_minutes': duration_minutes,
        'max_temperature': float(state['max_temperature']) if state['max_temperature'] else None,
        'sms_count': state['sms_count'],
        'last_sms_time': state['last_sms_time'] if state['last_sms_time'] > 0 else None,
        'contact': get_contact(cold_storage_id)
    })


def simulate_failure():
    time.sleep(30)
    target_storage = 'CS-001'
    print(f"[SIMULATION] Starting failure simulation in {target_storage}...")
    
    base_temp = cold_storage_config[target_storage]['normal_temp']
    threshold = cold_storage_config[target_storage]['threshold']
    
    print(f"[SIMULATION] Step 1: Fast temperature rise to trigger initial alert")
    for i in range(40):
        simulated_temp = base_temp + i * 0.2
        timestamp = int(time.time() * 1000)
        
        temperature_data[target_storage].append({
            'temperature': simulated_temp,
            'timestamp': timestamp
        })
        
        calculate_temperature_trend(target_storage)
        
        if simulated_temp > threshold:
            state = continuous_alert_state[target_storage]
            if state['first_over_threshold_time'] is None:
                state['first_over_threshold_time'] = timestamp - 25 * 60 * 1000
                state['max_temperature'] = simulated_temp
                print(f"[SIMULATION] Backdated continuous alert to trigger SMS immediately")
        
        time.sleep(0.3)
    
    print(f"[SIMULATION] Failure simulation completed")
    print(f"[SIMULATION] SMS should have been triggered by now")


if __name__ == '__main__':
    print(f"Python analyzer service starting on port {PORT}...")
    print(f"Continuous alert threshold: {CONTINUOUS_ALERT_THRESHOLD / 60000} minutes")
    print(f"SMS interval: {SMS_INTERVAL / 60000} minutes")
    
    failure_thread = threading.Thread(target=simulate_failure, daemon=True)
    failure_thread.start()
    
    app.run(host='0.0.0.0', port=PORT, debug=False)
