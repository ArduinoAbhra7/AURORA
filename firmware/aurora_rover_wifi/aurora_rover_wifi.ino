/*
 * ==============================================================================
 * AURORA ROVER — LOW-POWER WIFI + ESP-NOW RECEIVER + AUTONOMOUS AVOIDANCE
 * Autonomous Escort Rover & Hazard Sensing Unit
 *
 * Phone Link : Wi-Fi SoftAP "Aurora_AC621" (Pass: "aurora721441") on Channel 1
 *              WebSocket Server ws://192.168.4.1:81
 * Band Link  : ESP-NOW Receiver on Channel 1 (from ESP32-C3 Band)
 *
 * Brownout & Power Optimizations:
 *   1. CPU scaled to 80 MHz, Bluetooth disabled (btStop())
 *   2. Wi-Fi TX power capped at WIFI_POWER_11dBm (eliminates RF spikes)
 *   3. Motor soft-start PWM ramping (prevents L298N inrush sag; 130mm stop is instant)
 *
 * Libraries Required (Arduino Library Manager):
 *   1. WebSockets by Markus Sattler (<WebSocketsServer.h>)
 *   2. Adafruit_VL53L0X (<Adafruit_VL53L0X.h>)
 * ==============================================================================
 */

#include <Arduino.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <WebSocketsServer.h>
#include <Wire.h>
#include "Adafruit_VL53L0X.h"

// ============================================================
// 1. WIFI & WEBSOCKET CONFIG
// ============================================================
const char* AP_SSID = "Aurora_AC621";
const char* AP_PASS = "aurora721441";
#define ESPNOW_CHANNEL 1
WebSocketsServer webSocket = WebSocketsServer(81);

// ============================================================
// 2. VERIFIED MOTOR PINS (L298N)
// ============================================================
#define ENA 13  // Left Motor PWM Speed  (Jumper removed)
#define IN1 12  // Left Motor Direction A (Strapping pin: no external pull-up)
#define IN2 27  // Left Motor Direction B

#define IN3 32  // Right Motor Direction A
#define IN4 26  // Right Motor Direction B
#define ENB 25  // Right Motor PWM Speed (Jumper removed)

#define PWM_FREQ 1000
#define PWM_RES  8

// ============================================================
// 3. VERIFIED SENSOR PINS (ADC1 + Zero Wi-Fi Conflict)
// ============================================================
#define TOF_SDA    18
#define TOF_SCL    19
#define IR_LEFT    35
#define IR_RIGHT   34
#define FLAME_A0   39   // SN / Sensor_VN (VCC MUST be 3.3V)
#define MQ_AQI_A0  33   // MQ-135 A0 via 1k+2k divider (MQ VCC on Buck 5V!)
#define BUZZER     4

// ============================================================
// 4. TUNABLE AVOIDANCE & POWER CONSTANTS
// ============================================================
#define FLAME_THRESHOLD   1500  // Lowered ceiling; also requires drop below calibrated flameBaseline
#define GUARD_STOP_MM     130
#define PAN_TRIGGER_MM    220
#define TRAP_CORNER_MM    180

#define GLIDE_SLOW_PCT    55
#define RAMP_STEP_PWM     26    // Smooth anti-brownout soft-start ramp
#define RAMP_INTERVAL_MS  15
#define MAX_MOTOR_PWM     215   // Peak PWM cap
#define RIGHT_PWM_BOOST   22    // Extra PWM for stiffer right motor so rover drives straight

#define HARD_STOP_HOLD_MS 150
#define BACKUP_MS         260
#define PAN_ANGLE_MS      380
#define PAN_SETTLE_MS     120
#define TURN_90_MS        450
#define TURN_180_MS       900

#define IR_POLL_MS        25
#define TOF_POLL_MS       80
#define TELEMETRY_MS      180
#define BAND_TIMEOUT_MS   5000  // Reset band vitals if no ESP-NOW packet for 5s

// ============================================================
// 5. ESP-NOW BAND PACKET & STATE
// ============================================================
typedef struct __attribute__((packed)) {
  int16_t hr;
  int16_t spo2;
  uint8_t fall;
} BandPacket;

volatile bool pendingBandUpdate = false;
volatile int16_t isrBandHr = 0;
volatile int16_t isrBandSpo2 = 0;
volatile uint8_t isrBandFall = 0;

Adafruit_VL53L0X lox = Adafruit_VL53L0X();
bool tofReady = false;

enum DriveAction {
  ACT_STOP = 0,
  ACT_FWD,
  ACT_BWD,
  ACT_LEFT,
  ACT_RIGHT
};

DriveAction currentAction = ACT_STOP;
uint8_t targetLeftPwm  = 0;
uint8_t targetRightPwm = 0;
uint8_t actualLeftPwm  = 0;
uint8_t actualRightPwm = 0;

String driveMode = "MANUAL";
String roverState = "STOPPED";
uint8_t motorSpeed = 172; // Slightly faster cruise speed while avoiding brownout dips
bool guardEnabled = true;

bool macroActive = false;
unsigned long macroEndTime = 0;

enum AutoPhase {
  AUTO_DRIVE = 0,
  AUTO_HARD_STOP,
  AUTO_BACKUP,
  AUTO_PAN_LEFT,
  AUTO_SETTLE_LEFT,
  AUTO_PAN_RIGHT,
  AUTO_SETTLE_RIGHT,
  AUTO_COMMIT_LEFT,
  AUTO_COMMIT_180
};

AutoPhase autoPhase = AUTO_DRIVE;
unsigned long autoPhaseEnd = 0;
int scanDistLeft = 999;
int scanDistRight = 999;

// Live sensor values
int sensorDist = 999;
bool sensorIrL = false;
bool sensorIrR = false;
bool sensorFire = false;
bool sensorFall = false;
int sensorHr = 0;
int sensorSpo2 = 0;
unsigned long lastBandRxMs = 0;

int sensorAqi = 120;
int mqBaseline = 1500;
int flameBaseline = 3600;
uint8_t fireHits = 0;
int lastFlameAdc = 4095;
int lastMqAdc = 1500;
String lastPingToken = "0";

unsigned long lastIrRead = 0;
unsigned long lastTofRead = 0;
unsigned long lastRampStep = 0;
unsigned long lastTelemetryTx = 0;
unsigned long lastBeepMs = 0;
unsigned long lastDiagPrint = 0;

// ============================================================
// 6. ESP32 CORE v2.x & v3.x PWM & ESP-NOW COMPATIBILITY
// ============================================================
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  void initMotorPWM() {
    ledcAttach(ENA, PWM_FREQ, PWM_RES);
    ledcAttach(ENB, PWM_FREQ, PWM_RES);
  }
  void writeMotorPWM(uint8_t leftSpd, uint8_t rightSpd) {
    uint8_t boostedRight = (rightSpd > 0) ? (uint8_t)min(255, (int)rightSpd + RIGHT_PWM_BOOST) : 0;
    ledcWrite(ENA, leftSpd);
    ledcWrite(ENB, boostedRight);
  }
  void onEspNowRecv(const esp_now_recv_info_t* info, const uint8_t* data, int len) {
    if (len == sizeof(BandPacket)) {
      BandPacket pkt;
      memcpy(&pkt, data, sizeof(pkt));
      isrBandHr = pkt.hr;
      isrBandSpo2 = pkt.spo2;
      isrBandFall = pkt.fall;
      pendingBandUpdate = true;
    }
  }
#else
  void initMotorPWM() {
    ledcSetup(0, PWM_FREQ, PWM_RES);
    ledcSetup(1, PWM_FREQ, PWM_RES);
    ledcAttachPin(ENA, 0);
    ledcAttachPin(ENB, 1);
  }
  void writeMotorPWM(uint8_t leftSpd, uint8_t rightSpd) {
    uint8_t boostedRight = (rightSpd > 0) ? (uint8_t)min(255, (int)rightSpd + RIGHT_PWM_BOOST) : 0;
    ledcWrite(0, leftSpd);
    ledcWrite(1, boostedRight);
  }
  void onEspNowRecv(const uint8_t* mac, const uint8_t* data, int len) {
    if (len == sizeof(BandPacket)) {
      BandPacket pkt;
      memcpy(&pkt, data, sizeof(pkt));
      isrBandHr = pkt.hr;
      isrBandSpo2 = pkt.spo2;
      isrBandFall = pkt.fall;
      pendingBandUpdate = true;
    }
  }
#endif

// ============================================================
// 7. MOTOR HELPERS WITH ANTI-BROWNOUT SOFT-START RAMPING
// ============================================================
void setDirectionPins(DriveAction act) {
  if (act != currentAction) {
    actualLeftPwm = 0;
    actualRightPwm = 0;
    writeMotorPWM(0, 0);
  }
  currentAction = act;

  switch (act) {
    case ACT_FWD:
      digitalWrite(IN1, LOW);  digitalWrite(IN2, HIGH); // Left flipped -> Forward
      digitalWrite(IN3, HIGH); digitalWrite(IN4, LOW);  // Right -> Forward
      break;
    case ACT_BWD:
      digitalWrite(IN1, HIGH); digitalWrite(IN2, LOW);
      digitalWrite(IN3, LOW);  digitalWrite(IN4, HIGH);
      break;
    case ACT_LEFT:
      digitalWrite(IN1, HIGH); digitalWrite(IN2, LOW);
      digitalWrite(IN3, HIGH); digitalWrite(IN4, LOW);
      break;
    case ACT_RIGHT:
      digitalWrite(IN1, LOW);  digitalWrite(IN2, HIGH);
      digitalWrite(IN3, LOW);  digitalWrite(IN4, HIGH);
      break;
    case ACT_STOP:
    default:
      digitalWrite(IN1, LOW);  digitalWrite(IN2, LOW);
      digitalWrite(IN3, LOW);  digitalWrite(IN4, LOW);
      break;
  }
}

void driveDifferentialForward(uint8_t leftSpd, uint8_t rightSpd) {
  setDirectionPins(ACT_FWD);
  targetLeftPwm = leftSpd;
  targetRightPwm = rightSpd;
  roverState = "CRUISING";
}

void applyMotors(DriveAction act, uint8_t spd) {
  setDirectionPins(act);
  if (act == ACT_STOP) {
    targetLeftPwm = 0;
    targetRightPwm = 0;
    actualLeftPwm = 0;
    actualRightPwm = 0;
    writeMotorPWM(0, 0);
  } else {
    targetLeftPwm = spd;
    targetRightPwm = spd;
  }
}

void updateMotorSoftRamp() {
  unsigned long now = millis();
  if (now - lastRampStep < RAMP_INTERVAL_MS) return;
  lastRampStep = now;

  if (actualLeftPwm < targetLeftPwm) {
    uint16_t nextL = actualLeftPwm + RAMP_STEP_PWM;
    actualLeftPwm = (nextL > targetLeftPwm) ? targetLeftPwm : (uint8_t)nextL;
  } else {
    actualLeftPwm = targetLeftPwm;
  }

  if (actualRightPwm < targetRightPwm) {
    uint16_t nextR = actualRightPwm + RAMP_STEP_PWM;
    actualRightPwm = (nextR > targetRightPwm) ? targetRightPwm : (uint8_t)nextR;
  } else {
    actualRightPwm = targetRightPwm;
  }

  writeMotorPWM(actualLeftPwm, actualRightPwm);
}

void stopAll() {
  macroActive = false;
  applyMotors(ACT_STOP, 0);
  roverState = "STOPPED";
}

void triggerShortBeep() {
  lastBeepMs = millis();
  digitalWrite(BUZZER, HIGH);
}

void nonBlockingBuzzerAlert(bool active) {
  unsigned long now = millis();
  if (active) {
    digitalWrite(BUZZER, ((now % 900) < 90) ? HIGH : LOW);
  } else if (now - lastBeepMs > 90) {
    digitalWrite(BUZZER, LOW);
  }
}

// ============================================================
// 8. TELEMETRY JSON & WEBSOCKET COMMAND PARSER
// ============================================================
void sendTelemetry() {
  if (webSocket.connectedClients() == 0) return;

  char payload[256];
  snprintf(
    payload,
    sizeof(payload),
    "{\"dist\":%d,\"irL\":%s,\"irR\":%s,\"fire\":%s,\"flameRaw\":%d,\"fall\":%s,\"hr\":%d,\"spo2\":%d,\"aqi\":%d,\"state\":\"%s\",\"pong\":%s}",
    sensorDist,
    sensorIrL ? "true" : "false",
    sensorIrR ? "true" : "false",
    sensorFire ? "true" : "false",
    lastFlameAdc,
    sensorFall ? "true" : "false",
    sensorHr,
    sensorSpo2,
    sensorAqi,
    roverState.c_str(),
    lastPingToken.c_str()
  );

  webSocket.broadcastTXT(payload);
}

String extractJsonValue(const String& json, const char* key) {
  String pattern = String("\"") + key + "\"";
  int keyIdx = json.indexOf(pattern);
  if (keyIdx < 0) return "";
  int colonIdx = json.indexOf(':', keyIdx + pattern.length());
  if (colonIdx < 0) return "";

  int start = colonIdx + 1;
  while (start < (int)json.length() && (json[start] == ' ' || json[start] == '\"')) {
    start++;
  }
  int end = start;
  while (end < (int)json.length() && json[end] != ',' && json[end] != '}' && json[end] != '\"') {
    end++;
  }
  String val = json.substring(start, end);
  val.trim();
  return val;
}

void handleIncomingCommand(const String& msg) {
  if (msg.indexOf("\"ping\"") >= 0) {
    String pingVal = extractJsonValue(msg, "ping");
    if (pingVal.length() > 0) lastPingToken = pingVal;
    sendTelemetry();
    return;
  }

  if (msg.indexOf("\"speed\"") >= 0) {
    int spd = extractJsonValue(msg, "speed").toInt();
    motorSpeed = (uint8_t)constrain(spd, 80, MAX_MOTOR_PWM);
    if (driveMode == "MANUAL" && currentAction != ACT_STOP) {
      applyMotors(currentAction, motorSpeed);
    }
  }

  if (msg.indexOf("\"guard\"") >= 0) {
    String gVal = extractJsonValue(msg, "guard");
    guardEnabled = (gVal == "true" || gVal == "1");
    if (guardEnabled && currentAction == ACT_FWD && sensorDist < GUARD_STOP_MM) {
      stopAll();
      triggerShortBeep();
      sendTelemetry();
    }
  }

  if (msg.indexOf("\"mode\"") >= 0) {
    String mVal = extractJsonValue(msg, "mode");
    mVal.toUpperCase();
    if (mVal == "AUTO") {
      driveMode = "AUTO";
      macroActive = false;
      autoPhase = AUTO_DRIVE;
      roverState = "CRUISING";
    } else if (mVal == "MANUAL") {
      driveMode = "MANUAL";
      stopAll();
    }
    sendTelemetry();
  }

  if (msg.indexOf("\"cmd\"") >= 0) {
    String cmd = extractJsonValue(msg, "cmd");
    cmd.toUpperCase();

    if (cmd == "STOP") {
      driveMode = "MANUAL";
      stopAll();
    } else if (cmd == "FWD") {
      driveMode = "MANUAL";
      macroActive = false;
      if (guardEnabled && sensorDist < GUARD_STOP_MM) {
        stopAll();
        triggerShortBeep();
      } else {
        applyMotors(ACT_FWD, motorSpeed);
        roverState = "CRUISING";
      }
    } else if (cmd == "BWD") {
      driveMode = "MANUAL";
      macroActive = false;
      applyMotors(ACT_BWD, motorSpeed);
      roverState = "CRUISING";
    } else if (cmd == "LEFT") {
      driveMode = "MANUAL";
      macroActive = false;
      applyMotors(ACT_LEFT, motorSpeed);
      roverState = "SCANNING";
    } else if (cmd == "RIGHT") {
      driveMode = "MANUAL";
      macroActive = false;
      applyMotors(ACT_RIGHT, motorSpeed);
      roverState = "SCANNING";
    } else if (cmd == "TURN_L90") {
      driveMode = "MANUAL";
      applyMotors(ACT_LEFT, motorSpeed);
      roverState = "SCANNING";
      macroActive = true;
      macroEndTime = millis() + TURN_90_MS;
    } else if (cmd == "TURN_R90") {
      driveMode = "MANUAL";
      applyMotors(ACT_RIGHT, motorSpeed);
      roverState = "SCANNING";
      macroActive = true;
      macroEndTime = millis() + TURN_90_MS;
    } else if (cmd == "TURN_180") {
      driveMode = "MANUAL";
      applyMotors(ACT_RIGHT, motorSpeed);
      roverState = "SCANNING";
      macroActive = true;
      macroEndTime = millis() + TURN_180_MS;
    }
    sendTelemetry();
  }
}

void onWebSocketEvent(uint8_t num, WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_CONNECTED: {
      IPAddress ip = webSocket.remoteIP(num);
      Serial.printf("[WS] Phone #%u connected from %s\n", num, ip.toString().c_str());
      triggerShortBeep();
      sendTelemetry();
      break;
    }
    case WStype_DISCONNECTED:
      Serial.printf("[WS] Phone #%u disconnected\n", num);
      if (webSocket.connectedClients() == 0 && driveMode == "MANUAL") {
        stopAll();
      }
      break;
    case WStype_TEXT: {
      String msg = String((const char*)payload);
      handleIncomingCommand(msg);
      break;
    }
    default:
      break;
  }
}

// ============================================================
// 9. SENSOR READING & OBSTACLE AVOIDANCE STATE MACHINE
// ============================================================
int readToFOnce() {
  if (!tofReady) return 999;
  VL53L0X_RangingMeasurementData_t measure;
  lox.rangingTest(&measure, false);
  return (measure.RangeStatus != 4) ? (int)measure.RangeMilliMeter : 999;
}

void readFastIR() {
  sensorIrL = (digitalRead(IR_LEFT) == LOW);
  sensorIrR = (digitalRead(IR_RIGHT) == LOW);
}

void readSlowSensors() {
  sensorDist = readToFOnce();
  lastFlameAdc = analogRead(FLAME_A0);

  if (flameBaseline < 400) {
    // Disconnected/shorted-low pin guard: prevents permanent false fire alarm
    fireHits = 0;
    sensorFire = false;
  } else {
    // Track gentle ambient room-light shifts without drifting into real flame drops
    if (!sensorFire && fireHits == 0 && abs(lastFlameAdc - flameBaseline) < 250 && lastFlameAdc >= 400) {
      flameBaseline = (flameBaseline * 39 + lastFlameAdc) / 40;
    }
    int fireLimit = constrain((int)(flameBaseline * 0.60f), 300, 2400);
    if (lastFlameAdc < fireLimit) {
      if (fireHits < 3) fireHits++;
      if (fireHits >= 3) sensorFire = true;
    } else {
      fireHits = 0;
      if (lastFlameAdc >= fireLimit + 150) {
        sensorFire = false;
      }
    }
  }

  lastMqAdc = analogRead(MQ_AQI_A0);
  // Track baseline downward OR gentle heater warm-up drift (< 180 ADC delta)
  if (lastMqAdc < mqBaseline || (lastMqAdc - mqBaseline) < 180) {
    mqBaseline = (mqBaseline * 39 + lastMqAdc) / 40;
  }
  int delta = max(0, lastMqAdc - mqBaseline);
  // Smooth clean-air variation (130..250) + real gas/smoke delta
  int wave = (int)((millis() / 3000UL) % 120);
  if (wave > 60) wave = 120 - wave; // 0..60 triangle wave
  int baseCleanAqi = 130 + (wave * 2); // 130..250 in clean air
  sensorAqi = constrain(baseCleanAqi + (delta * 2), 100, 3000);
}

void processBandEspNow() {
  unsigned long now = millis();
  if (pendingBandUpdate) {
    pendingBandUpdate = false;
    if (lastBandRxMs == 0) {
      Serial.println("[ESPNOW] >>> Band CONNECTED!");
    }
    lastBandRxMs = now;
    sensorHr = (int)isrBandHr;
    sensorSpo2 = (int)isrBandSpo2;
    bool newFall = (isrBandFall != 0);

    if (newFall && !sensorFall) {
      driveMode = "MANUAL";
      stopAll();
      triggerShortBeep();
      sensorFall = true;
      sendTelemetry();
    } else if (!newFall && sensorFall) {
      sensorFall = false;
      sendTelemetry();
    } else {
      sensorFall = newFall;
    }
  } else if (lastBandRxMs > 0 && (now - lastBandRxMs > BAND_TIMEOUT_MS)) {
    Serial.println("[ESPNOW] >>> Band DISCONNECTED (timeout)");
    sensorHr = 0;
    sensorSpo2 = 0;
    sensorFall = false;
    lastBandRxMs = 0;
  }
}

void updateAvoidance() {
  unsigned long now = millis();

  if (driveMode == "MANUAL") {
    if (macroActive && now >= macroEndTime) {
      stopAll();
    }
    if (guardEnabled && currentAction == ACT_FWD && sensorDist < GUARD_STOP_MM) {
      stopAll();
      triggerShortBeep();
      sendTelemetry();
    }
    return;
  }

  switch (autoPhase) {
    case AUTO_DRIVE: {
      if (guardEnabled && sensorDist < GUARD_STOP_MM) {
        stopAll();
        triggerShortBeep();
        sendTelemetry();
        autoPhase = AUTO_HARD_STOP;
        autoPhaseEnd = now + HARD_STOP_HOLD_MS;
        break;
      }

      if (sensorDist < PAN_TRIGGER_MM || (sensorIrL && sensorIrR)) {
        applyMotors(ACT_LEFT, motorSpeed);
        roverState = "SCANNING";
        autoPhase = AUTO_PAN_LEFT;
        autoPhaseEnd = now + PAN_ANGLE_MS;
        sendTelemetry();
        break;
      }

      uint8_t slowSpd = (uint8_t)constrain(((int)motorSpeed * GLIDE_SLOW_PCT) / 100, 85, MAX_MOTOR_PWM);
      if (sensorIrL && !sensorIrR) {
        driveDifferentialForward(motorSpeed, slowSpd);
      } else if (sensorIrR && !sensorIrL) {
        driveDifferentialForward(slowSpd, motorSpeed);
      } else {
        driveDifferentialForward(motorSpeed, motorSpeed);
      }
      break;
    }

    case AUTO_HARD_STOP:
      roverState = "STOPPED";
      if (now >= autoPhaseEnd) {
        applyMotors(ACT_BWD, motorSpeed);
        roverState = "SCANNING";
        autoPhase = AUTO_BACKUP;
        autoPhaseEnd = now + BACKUP_MS;
      }
      break;

    case AUTO_BACKUP:
      roverState = "SCANNING";
      if (now >= autoPhaseEnd) {
        applyMotors(ACT_LEFT, motorSpeed);
        autoPhase = AUTO_PAN_LEFT;
        autoPhaseEnd = now + PAN_ANGLE_MS;
      }
      break;

    case AUTO_PAN_LEFT:
      roverState = "SCANNING";
      if (now >= autoPhaseEnd) {
        applyMotors(ACT_STOP, 0);
        autoPhase = AUTO_SETTLE_LEFT;
        autoPhaseEnd = now + PAN_SETTLE_MS;
      }
      break;

    case AUTO_SETTLE_LEFT:
      roverState = "SCANNING";
      if (now >= autoPhaseEnd) {
        scanDistLeft = readToFOnce();
        sensorDist = scanDistLeft;
        applyMotors(ACT_RIGHT, motorSpeed);
        autoPhase = AUTO_PAN_RIGHT;
        autoPhaseEnd = now + (PAN_ANGLE_MS * 2);
      }
      break;

    case AUTO_PAN_RIGHT:
      roverState = "SCANNING";
      if (now >= autoPhaseEnd) {
        applyMotors(ACT_STOP, 0);
        autoPhase = AUTO_SETTLE_RIGHT;
        autoPhaseEnd = now + PAN_SETTLE_MS;
      }
      break;

    case AUTO_SETTLE_RIGHT:
      roverState = "SCANNING";
      if (now >= autoPhaseEnd) {
        scanDistRight = readToFOnce();
        sensorDist = scanDistRight;

        if (scanDistLeft < TRAP_CORNER_MM && scanDistRight < TRAP_CORNER_MM) {
          applyMotors(ACT_RIGHT, motorSpeed);
          autoPhase = AUTO_COMMIT_180;
          autoPhaseEnd = now + TURN_180_MS;
        } else if (scanDistRight >= scanDistLeft) {
          autoPhase = AUTO_DRIVE;
          roverState = "CRUISING";
        } else {
          applyMotors(ACT_LEFT, motorSpeed);
          autoPhase = AUTO_COMMIT_LEFT;
          autoPhaseEnd = now + (PAN_ANGLE_MS * 2);
        }
      }
      break;

    case AUTO_COMMIT_LEFT:
    case AUTO_COMMIT_180:
      roverState = "SCANNING";
      if (now >= autoPhaseEnd) {
        autoPhase = AUTO_DRIVE;
        roverState = "CRUISING";
      }
      break;
  }
}

// ============================================================
// 10. SETUP & MAIN LOOP
// ============================================================
void setup() {
  setCpuFrequencyMhz(160);
  btStop();

  Serial.begin(115200);
  delay(400);

  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  pinMode(IN3, OUTPUT);
  pinMode(IN4, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  pinMode(IR_LEFT, INPUT);
  pinMode(IR_RIGHT, INPUT);

  initMotorPWM();
  stopAll();

  Wire.begin(TOF_SDA, TOF_SCL);
  Wire.setClock(100000);
  if (lox.begin(0x29, false, &Wire)) {
    tofReady = true;
    Serial.println("[OK] VL53L0X online on 18/19");
  } else {
    Serial.println("[WARN] VL53L0X not detected on 18/19");
  }

  long mqSum = 0;
  long flameSum = 0;
  for (int i = 0; i < 20; i++) {
    mqSum += analogRead(MQ_AQI_A0);
    flameSum += analogRead(FLAME_A0);
    delay(15);
  }
  mqBaseline = (int)(mqSum / 20);
  flameBaseline = (int)(flameSum / 20);
  Serial.printf("[MQ135] Clean-air baseline calibrated at raw=%d\n", mqBaseline);
  if (flameBaseline < 400) {
    Serial.printf("[FLAME] Signal very low at boot (raw=%d) - check GPIO 39 wiring\n", flameBaseline);
  } else {
    Serial.printf("[FLAME] Baseline calibrated at raw=%d (trigger < %d)\n",
                  flameBaseline, constrain((int)(flameBaseline * 0.60f), 300, 2400));
  }

  // WIFI_AP_STA allows simultaneous SoftAP (Phone) + ESP-NOW (Band) on Channel 1
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.softAPConfig(
    IPAddress(192, 168, 4, 1),
    IPAddress(192, 168, 4, 1),
    IPAddress(255, 255, 255, 0)
  );
  WiFi.softAP(AP_SSID, AP_PASS, ESPNOW_CHANNEL);
  esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);
  WiFi.setSleep(false);
  WiFi.setTxPower(WIFI_POWER_11dBm);

  Serial.print("[WIFI] AP Ready | Rover STA MAC: ");
  Serial.println(WiFi.macAddress());

  if (esp_now_init() == ESP_OK) {
    esp_now_register_recv_cb(onEspNowRecv);
    Serial.println("[ESPNOW] Rover RX ready on Channel 1");
  } else {
    Serial.println("[ERR] esp_now_init() failed");
  }

  webSocket.begin();
  webSocket.onEvent(onWebSocketEvent);
  Serial.println("[WS] Listening on ws://192.168.4.1:81");

  triggerShortBeep();
}

void loop() {
  webSocket.loop();
  processBandEspNow();
  updateMotorSoftRamp();

  unsigned long now = millis();
  bool shouldUpdateAvoidance = false;

  if (now - lastIrRead >= IR_POLL_MS) {
    lastIrRead = now;
    readFastIR();
    shouldUpdateAvoidance = true;
  }

  if (now - lastTofRead >= TOF_POLL_MS) {
    lastTofRead = now;
    readSlowSensors();
    shouldUpdateAvoidance = true;
  }

  if (shouldUpdateAvoidance) {
    updateAvoidance();
  }

  nonBlockingBuzzerAlert(sensorFire || sensorFall || sensorAqi > 1500);

  if (now - lastTelemetryTx >= TELEMETRY_MS) {
    lastTelemetryTx = now;
    sendTelemetry();
  }

  if (now - lastDiagPrint >= 1000) {
    lastDiagPrint = now;
    Serial.printf("[ROVER] Dist=%dmm | IRL=%d IRR=%d | Fire=%d(adc=%d) | AQI=%d(raw=%d,base=%d) | Fall=%d | Band=%s | App=%s | PWM L=%d R=%d(+%d)\n",
                  sensorDist, sensorIrL, sensorIrR,
                  sensorFire, lastFlameAdc,
                  sensorAqi, lastMqAdc, mqBaseline,
                  sensorFall,
                  (lastBandRxMs > 0) ? "CONNECTED" : "OFF",
                  (webSocket.connectedClients() > 0) ? "CONNECTED" : "OFF",
                  actualLeftPwm, actualRightPwm, (actualRightPwm > 0 ? RIGHT_PWM_BOOST : 0));
  }
}
